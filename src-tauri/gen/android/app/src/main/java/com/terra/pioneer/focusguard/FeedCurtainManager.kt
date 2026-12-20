package com.terra.pioneer.focusguard

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import com.terra.pioneer.MainActivity
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * 《拓荒 / Terra》「防推荐流帷幕」核心状态机与调度中心：
 *
 * - 专注期与非专注期全天候生效（仅在专注 10 秒全屏呼吸遮罩正在显示时自动退让避免叠窗，退出后立刻接管）；
 * - 2A 策略：放行到期瞬间主动重判当前页——首页推荐流落局部 10 秒呼吸帷幕，竖屏短视频流落全屏 10 秒呼吸帷幕 + 暂停静音；
 *   若正在看单条普通长视频/图文笔记则不打断当前这一条，待退回推荐页或上滑切下一条推荐视频时立刻落 10 秒呼吸帷幕；
 * - 3A 策略：微信视频号落 100% 不透明全屏帷幕 + 自动静音，主按钮「返回微信聊天」（自动 BACK），
 *   次按钮「临时看这条（3 分钟）」，到期后立刻落全屏 10 秒呼吸帷幕。
 */
object FeedCurtainManager {

    private const val TAG = "TerraFeedCurtain"
    private const val PREFS_NAME = "terra_feed_curtain_prefs_v1"

    private const val KEY_ENABLED = "fc_enabled"
    private const val KEY_BLOCK_XHS = "fc_block_xhs"
    private const val KEY_BLOCK_BILI = "fc_block_bili"
    private const val KEY_BLOCK_WECHAT = "fc_block_wechat_channels"
    private const val KEY_PASS_MINUTES = "fc_pass_minutes"
    private const val KEY_WECHAT_PASS_MINUTES = "fc_wechat_pass_minutes"
    private const val KEY_SAMPLED_BG_PREFIX = "fc_sampled_bg_"

    // 彻底离开目标 App 超过 60 秒后，重置“到期需 10 秒呼吸”标记，下一次新打开展示常规帷幕
    private const val BREATHING_RESET_AWAY_MS = 60_000L
    // 刚点完「返回微信聊天 / 收工退出」后的短暂退出缓冲，避免 BACK 动画 450ms 内再次闪回帷幕
    private const val EXIT_BACK_GRACE_MS = 650L

    data class Config(
        val enabled: Boolean = true,
        val blockXhs: Boolean = true,
        val blockBilibili: Boolean = true,
        val blockWeChatChannels: Boolean = true,
        val passDurationMinutes: Int = 10,
        val weChatPassMinutes: Int = 3,
    )

    private class AppPassState {
        var passExpiresAtElapsedMs: Long = 0L
        var passExpiredNeedsBreathing: Boolean = false
        var leftAppAtElapsedMs: Long = 0L
        var exitGraceUntilElapsedMs: Long = 0L
        var lastSurface: FeedCurtainDetector.SurfaceType = FeedCurtainDetector.SurfaceType.SAFE
        var pendingExpiryRunnable: Runnable? = null

        // 视频流“首条放行 · 任意下滑切下一条即醒帘”会话状态
        var inVideoSession: Boolean = false
        var currentVideoFingerprint: String = ""
        var currentVideoScrollIndex: Int = -1
        var lastVideoScrollY: Int = -1
        var videoEntryGraceUntilElapsedMs: Long = 0L
        var videoSwipeBlocked: Boolean = false
        var lastOverlaySheetOpen: Boolean = false

        fun resetVideoSession() {
            inVideoSession = false
            currentVideoFingerprint = ""
            currentVideoScrollIndex = -1
            lastVideoScrollY = -1
            videoEntryGraceUntilElapsedMs = 0L
            videoSwipeBlocked = false
            lastOverlaySheetOpen = false
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val passStates = ConcurrentHashMap<String, AppPassState>()
    private val sampledBgColors = ConcurrentHashMap<String, Int>()
    private val controllerLock = Any()

    @Volatile
    private var lastRenderedResult: FeedCurtainDetector.DetectionResult? = null

    @Volatile
    private var lastRenderedRequireBreathing: Boolean = false

    @Volatile
    private var overlayController: FeedCurtainOverlayController? = null

    @Volatile
    private var cachedConfig: Config? = null

    @Volatile
    var lastStatusNote: String = "待命中"
        private set

    @Volatile
    private var activeAppKey: String? = null

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun getOrCreateController(context: Context): FeedCurtainOverlayController {
        overlayController?.let { return it }
        synchronized(controllerLock) {
            overlayController?.let { return it }
            return FeedCurtainOverlayController(context.applicationContext).also {
                overlayController = it
            }
        }
    }

    private fun stateOf(appKey: String): AppPassState =
        passStates.getOrPut(appKey) { AppPassState() }

    fun getConfig(context: Context): Config {
        cachedConfig?.let { return it }
        val p = prefs(context)
        val cfg = Config(
            enabled = p.getBoolean(KEY_ENABLED, true),
            blockXhs = p.getBoolean(KEY_BLOCK_XHS, true),
            blockBilibili = p.getBoolean(KEY_BLOCK_BILI, true),
            blockWeChatChannels = p.getBoolean(KEY_BLOCK_WECHAT, true),
            passDurationMinutes = p.getInt(KEY_PASS_MINUTES, 10).coerceIn(1, 30),
            weChatPassMinutes = p.getInt(KEY_WECHAT_PASS_MINUTES, 3).coerceIn(1, 15),
        )
        cachedConfig = cfg
        return cfg
    }

    fun updateConfigFromJson(context: Context, jsonStr: String?): Boolean {
        if (jsonStr.isNullOrBlank()) return false
        return try {
            val obj = JSONObject(jsonStr)
            val prev = getConfig(context)
            val next = Config(
                enabled = obj.optBoolean("enabled", prev.enabled),
                blockXhs = obj.optBoolean("blockXhs", prev.blockXhs),
                blockBilibili = obj.optBoolean("blockBilibili", prev.blockBilibili),
                blockWeChatChannels = obj.optBoolean("blockWeChatChannels", prev.blockWeChatChannels),
                passDurationMinutes = obj.optInt("passDurationMinutes", prev.passDurationMinutes).coerceIn(1, 30),
                weChatPassMinutes = obj.optInt("weChatPassMinutes", prev.weChatPassMinutes).coerceIn(1, 15),
            )
            cachedConfig = next
            prefs(context).edit()
                .putBoolean(KEY_ENABLED, next.enabled)
                .putBoolean(KEY_BLOCK_XHS, next.blockXhs)
                .putBoolean(KEY_BLOCK_BILI, next.blockBilibili)
                .putBoolean(KEY_BLOCK_WECHAT, next.blockWeChatChannels)
                .putInt(KEY_PASS_MINUTES, next.passDurationMinutes)
                .putInt(KEY_WECHAT_PASS_MINUTES, next.weChatPassMinutes)
                .apply()

            if (!next.enabled) {
                dismissCurtain("防推荐流帷幕已暂停")
            } else {
                TerraGuardAccessibilityService.requestImmediateReevaluation()
            }
            Log.i(TAG, "Updated feed curtain config: $next")
            true
        } catch (t: Throwable) {
            Log.w(TAG, "updateConfigFromJson error", t)
            false
        }
    }

    fun isPackageEnabled(context: Context, pkg: String): Boolean {
        val cfg = getConfig(context)
        if (!cfg.enabled) return false
        return when (pkg) {
            FeedCurtainDetector.PKG_XHS -> cfg.blockXhs
            FeedCurtainDetector.PKG_BILI -> cfg.blockBilibili
            FeedCurtainDetector.PKG_WECHAT -> cfg.blockWeChatChannels
            else -> false
        }
    }

    fun isAnyEnabled(context: Context): Boolean {
        val cfg = getConfig(context)
        return cfg.enabled && (cfg.blockXhs || cfg.blockBilibili || cfg.blockWeChatChannels)
    }

    fun getStatusSummaryJson(context: Context): String {
        val cfg = getConfig(context)
        val now = SystemClock.elapsedRealtime()
        val activePasses = JSONObject()
        for ((key, st) in passStates) {
            val remMs = (st.passExpiresAtElapsedMs - now).coerceAtLeast(0L)
            if (remMs > 0L) {
                activePasses.put(key, ((remMs + 999L) / 1000L).toInt())
            }
        }
        return JSONObject().apply {
            put("enabled", cfg.enabled)
            put("blockXhs", cfg.blockXhs)
            put("blockBilibili", cfg.blockBilibili)
            put("blockWeChatChannels", cfg.blockWeChatChannels)
            put("passDurationMinutes", cfg.passDurationMinutes)
            put("weChatPassMinutes", cfg.weChatPassMinutes)
            put("curtainShowing", overlayController?.isShowing == true)
            put("canReadWindowContent", TerraGuardAccessibilityService.canReadWindowContent)
            put("lastStatusNote", lastStatusNote)
            put("activePassesSec", activePasses)
        }.toString()
    }

    /** 专注防干扰全屏遮罩弹出或用户锁屏/切去其他 App 时调用 */
    fun onFocusBreathingOverlayStateChanged(isFocusOverlayShowing: Boolean) {
        if (isFocusOverlayShowing) {
            overlayController?.dismiss()
        } else {
            TerraGuardAccessibilityService.requestImmediateReevaluation()
        }
    }

    fun onLeftTargetApps(newPackage: String?) {
        val now = SystemClock.elapsedRealtime()
        activeAppKey?.let { prevKey ->
            val prevState = stateOf(prevKey)
            prevState.leftAppAtElapsedMs = now
            prevState.resetVideoSession()
        }
        activeAppKey = null
        if (overlayController?.isShowing == true) {
            overlayController?.dismiss()
        }
        if (newPackage != null) {
            lastStatusNote = "待命中"
        }
    }

    fun onScreenOff() {
        val now = SystemClock.elapsedRealtime()
        activeAppKey?.let { prevKey ->
            val prevState = stateOf(prevKey)
            prevState.leftAppAtElapsedMs = now
            prevState.resetVideoSession()
        }
        activeAppKey = null
        overlayController?.dismiss()
    }

    /**
     * 全屏竖屏视频流滚动事件钩子（来自无障碍 TYPE_VIEW_SCROLLED）：
     * - 放行期内：仅同步最新视频索引，不打断浏览；
     * - 非放行期 / 放行已到期：只要在全屏视频容器内发生真实切条（fromIndex 变更、ViewPager 切页或大幅度垂直翻页），
     *   立刻唤醒全屏帷幕 + 自动静音暂停（到期时附带 10 秒呼吸光环倒计时）！
     */
    fun onFullscreenVideoScrolled(
        context: Context,
        pkg: String,
        fromIndex: Int,
        isViewPager: Boolean,
        scrollY: Int,
        scrollDeltaY: Int,
        screenH: Int,
    ) {
        if (!isPackageEnabled(context, pkg)) return
        val appKey = FeedCurtainDetector.appKeyForPackage(pkg) ?: return
        val st = stateOf(appKey)
        val now = SystemClock.elapsedRealtime()

        // 放行到期补偿检查
        if (st.passExpiresAtElapsedMs in 1L..now) {
            st.passExpiresAtElapsedMs = 0L
            st.passExpiredNeedsBreathing = true
        }

        if (st.lastOverlaySheetOpen) return
        if (FocusGuardForegroundService.isFocusBreathingShowing() || FocusGuardForegroundService.isTerraInForeground) {
            return
        }
        if (now < st.exitGraceUntilElapsedMs) return

        val inTrackableVideo = st.inVideoSession &&
            (st.lastSurface == FeedCurtainDetector.SurfaceType.SHORT_VIDEO ||
                st.lastSurface == FeedCurtainDetector.SurfaceType.SINGLE_CONTENT)
        if (!inTrackableVideo) return

        // 刚进入第 1 条视频的 1.1 秒首帧加载期：仅记录初始索引与滚动位置，不误判为下滑切条
        if (now < st.videoEntryGraceUntilElapsedMs) {
            if (fromIndex >= 0) {
                st.currentVideoScrollIndex = fromIndex
            }
            if (scrollY >= 0) {
                st.lastVideoScrollY = scrollY
            }
            return
        }

        val indexChanged = when {
            fromIndex >= 0 && st.currentVideoScrollIndex >= 0 -> fromIndex != st.currentVideoScrollIndex
            fromIndex > 0 && st.currentVideoScrollIndex < 0 -> true
            else -> false
        }
        val effectiveDeltaY = when {
            scrollDeltaY != 0 -> scrollDeltaY
            scrollY >= 0 && st.lastVideoScrollY >= 0 -> scrollY - st.lastVideoScrollY
            else -> 0
        }
        val bigVerticalSwipe = kotlin.math.abs(effectiveDeltaY) >= (screenH * 0.16f).toInt()
        val switchedItem = indexChanged || isViewPager || bigVerticalSwipe

        if (fromIndex >= 0) {
            st.currentVideoScrollIndex = fromIndex
        }
        if (scrollY >= 0) {
            st.lastVideoScrollY = scrollY
        }
        if (!switchedItem) return

        // 在娱乐放行期内：允许自由刷下一条视频
        if (st.passExpiresAtElapsedMs > now) {
            return
        }

        // 单条普通长视频（非竖屏短视频流）只在放行到期后才拦切下一条；竖屏短视频流任何时候切下一条都立刻醒帘！
        if (st.lastSurface == FeedCurtainDetector.SurfaceType.SINGLE_CONTENT && !st.passExpiredNeedsBreathing) {
            return
        }

        triggerNextVideoCurtain(
            context.applicationContext,
            appKey,
            st,
            reason = "fullscreen scroll (idx=$fromIndex, vp=$isViewPager, sy=$scrollY, dy=$effectiveDeltaY)",
        )
    }

    private fun triggerNextVideoCurtain(
        context: Context,
        appKey: String,
        st: AppPassState,
        reason: String,
    ) {
        if (!hasOverlayPermission(context)) {
            lastStatusNote = "缺少悬浮窗权限，帷幕无法展开"
            return
        }
        st.videoSwipeBlocked = true
        val needBreathing = st.passExpiredNeedsBreathing
        val label = if (appKey == FeedCurtainDetector.APP_KEY_BILI) "B站下一条视频" else "小红书下一条视频"
        Log.i(TAG, "Next-video switch detected in $appKey ($reason), breathing=$needBreathing")
        showCurtainForResult(
            context = context,
            result = FeedCurtainDetector.DetectionResult(
                appKey = appKey,
                surface = FeedCurtainDetector.SurfaceType.SHORT_VIDEO,
                pauseAudio = true,
                surfaceLabel = label,
                debugReason = reason,
            ),
            requireBreathing = needBreathing,
        )
    }

    /** 对比两条视频的文本身份指纹：只要作者/标题/文案 token 重合度极低，即确认切换到了另一条视频（免疫点赞/暂停/进度条变化） */
    private fun isDifferentVideoFingerprint(prevFp: String, nextFp: String): Boolean {
        if (prevFp.isBlank() || nextFp.isBlank()) return false
        if (prevFp == nextFp) return false
        val prevSet = prevFp.split('|').filter { it.length >= 3 }.toSet()
        val nextSet = nextFp.split('|').filter { it.length >= 3 }.toSet()
        if (prevSet.isEmpty() || nextSet.isEmpty()) return false
        val overlap = prevSet.count { it in nextSet }
        val minSize = minOf(prevSet.size, nextSet.size)
        // 至少有 2 个以上特征词时要求重合率 < 25%，防止局部展开/收起误判
        return overlap == 0 || (minSize >= 3 && overlap.toFloat() / minSize.toFloat() < 0.25f)
    }

    fun onDetectionResult(context: Context, result: FeedCurtainDetector.DetectionResult) {
        val appCtx = context.applicationContext
        val cfg = getConfig(appCtx)
        if (!cfg.enabled || result.appKey.isEmpty()) {
            dismissCurtain("防推荐流帷幕未启用")
            return
        }

        // 若 Terra 自身在前台，或专注防干扰 10 秒呼吸窗正在展示，帷幕自动退让绝不叠窗
        if (FocusGuardForegroundService.isTerraInForeground || FocusGuardForegroundService.isFocusBreathingShowing()) {
            overlayController?.dismiss()
            return
        }

        if (!hasOverlayPermission(appCtx)) {
            lastStatusNote = "缺少悬浮窗权限，帷幕无法展开"
            return
        }

        val now = SystemClock.elapsedRealtime()
        val st = stateOf(result.appKey)

        // 若之前彻底离开该 App 超过 60 秒且未在放行期内，清理历史到期呼吸状态
        if (activeAppKey != result.appKey) {
            activeAppKey?.let { prevKey ->
                if (prevKey != result.appKey) {
                    stateOf(prevKey).leftAppAtElapsedMs = now
                }
            }
            if (st.leftAppAtElapsedMs > 0L &&
                (now - st.leftAppAtElapsedMs) > BREATHING_RESET_AWAY_MS &&
                st.passExpiresAtElapsedMs <= now
            ) {
                st.passExpiredNeedsBreathing = false
            }
            st.leftAppAtElapsedMs = 0L
            activeAppKey = result.appKey
        }

        st.lastSurface = result.surface
        st.lastOverlaySheetOpen = result.hasOverlaySheetOpen

        // 检查放行是否刚好到期（防止极端休眠下 Handler 延迟）
        if (st.passExpiresAtElapsedMs in 1L..now) {
            st.passExpiresAtElapsedMs = 0L
            st.passExpiredNeedsBreathing = true
        }

        // 1. 明确安全区（搜索 / 关注 / 动态 / 消息 / 收藏 / 微信聊天）-> 退出视频会话并 0ms 撤帘
        if (result.surface == FeedCurtainDetector.SurfaceType.SAFE) {
            st.resetVideoSession()
            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            lastStatusNote = "安全区放行（${result.debugReason.ifBlank { result.appKey }}）"
            return
        }

        // 2. 刚点完「返回微信聊天 / 收工退出」的 650ms 退出动画宽限期
        if (now < st.exitGraceUntilElapsedMs) {
            overlayController?.dismiss()
            return
        }

        // 3. 竖屏短视频流（小红书 DetailFeedActivity / B站 Story / 竖屏播放页，含从搜索/关注点进来的短视频）：
        //    - 首条放行，绝不打断你主动点开的那一条（放行到期时也不打断当前正在看的那一条）；
        //    - 非放行期或放行到期后，一旦下滑/切换到下一条视频，立刻唤醒 100% 实色全屏帷幕（到期附带 10 秒呼吸）！
        if (result.surface == FeedCurtainDetector.SurfaceType.SHORT_VIDEO) {
            // 放行期内：畅刷，同时持续更新当前视频指纹，确保到点那一秒精准锁定“当前这条”
            if (st.passExpiresAtElapsedMs > now) {
                st.inVideoSession = true
                st.videoSwipeBlocked = false
                if (!result.hasOverlaySheetOpen && result.videoFingerprint.isNotEmpty()) {
                    st.currentVideoFingerprint = result.videoFingerprint
                }
                if (overlayController?.isShowing == true) {
                    overlayController?.dismiss()
                }
                val remSec = ((st.passExpiresAtElapsedMs - now + 999L) / 1000L).toInt()
                lastStatusNote = "有意识放行中（${result.surfaceLabel} · 剩余 ${remSec / 60}分${remSec % 60}秒）"
                return
            }

            // 已在切下一条时触发拦截：保持全屏帷幕直到用户退出或重新申请放行
            if (st.videoSwipeBlocked) {
                showCurtainForResult(appCtx, result, requireBreathing = st.passExpiredNeedsBreathing)
                return
            }

            // 首次进入视频流（如从搜索/关注点开某条短视频）：记录首条基线，给予 1.1 秒首帧加载缓冲，放行这一条！
            if (!st.inVideoSession) {
                st.inVideoSession = true
                st.videoSwipeBlocked = false
                st.currentVideoFingerprint = result.videoFingerprint
                st.currentVideoScrollIndex = -1
                st.videoEntryGraceUntilElapsedMs = now + 1_100L
                if (overlayController?.isShowing == true) {
                    overlayController?.dismiss()
                }
                lastStatusNote = "单条视频放行（下滑切下一条将唤醒帷幕）"
                return
            }

            // 首帧加载缓冲期内：静默补全初始视频指纹
            if (now < st.videoEntryGraceUntilElapsedMs) {
                if (!result.hasOverlaySheetOpen && result.videoFingerprint.length > st.currentVideoFingerprint.length) {
                    st.currentVideoFingerprint = result.videoFingerprint
                }
                return
            }

            // 评论区/分享弹窗展开时：忽略文本变动
            if (result.hasOverlaySheetOpen) {
                return
            }

            // 通用指纹校验（兼容 Compose 竖屏翻页等不发 RecyclerView 索引事件的播放器）：
            if (st.currentVideoFingerprint.isEmpty()) {
                if (result.videoFingerprint.isNotEmpty()) {
                    st.currentVideoFingerprint = result.videoFingerprint
                }
            } else if (isDifferentVideoFingerprint(st.currentVideoFingerprint, result.videoFingerprint)) {
                st.currentVideoFingerprint = result.videoFingerprint
                triggerNextVideoCurtain(appCtx, result.appKey, st, reason = "video fingerprint changed")
                return
            }

            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            lastStatusNote = if (st.passExpiredNeedsBreathing) {
                "放行已到期 · 看完当前条，切下一条即拉 10 秒呼吸帘"
            } else {
                "当前单条视频放行（下滑切下一条即醒帘）"
            }
            return
        }

        // 4. 普通横屏长视频 / 单篇小红书图文笔记（SINGLE_CONTENT）：
        //    - 平时不打断；若娱乐放行到期时正在看该条，也不打断当前这一条，
        //      但如果用户在到期后直接点击切换到了另一条视频（指纹彻底变更），则拉起 10 秒呼吸帷幕！
        if (result.surface == FeedCurtainDetector.SurfaceType.SINGLE_CONTENT) {
            if (st.passExpiresAtElapsedMs > now) {
                st.inVideoSession = true
                st.videoSwipeBlocked = false
                if (!result.hasOverlaySheetOpen && result.videoFingerprint.isNotEmpty()) {
                    st.currentVideoFingerprint = result.videoFingerprint
                }
                if (overlayController?.isShowing == true) {
                    overlayController?.dismiss()
                }
                val remSec = ((st.passExpiresAtElapsedMs - now + 999L) / 1000L).toInt()
                lastStatusNote = "有意识放行中（${result.surfaceLabel} · 剩余 ${remSec / 60}分${remSec % 60}秒）"
                return
            }

            if (st.videoSwipeBlocked && st.passExpiredNeedsBreathing) {
                showCurtainForResult(
                    appCtx,
                    result.copy(surface = FeedCurtainDetector.SurfaceType.SHORT_VIDEO, pauseAudio = true),
                    requireBreathing = true,
                )
                return
            }

            if (!st.inVideoSession) {
                st.inVideoSession = true
                st.videoSwipeBlocked = false
                st.currentVideoFingerprint = result.videoFingerprint
                st.videoEntryGraceUntilElapsedMs = now + 1_100L
            } else if (now < st.videoEntryGraceUntilElapsedMs) {
                if (!result.hasOverlaySheetOpen && result.videoFingerprint.length > st.currentVideoFingerprint.length) {
                    st.currentVideoFingerprint = result.videoFingerprint
                }
            } else if (st.passExpiredNeedsBreathing && !result.hasOverlaySheetOpen) {
                if (st.currentVideoFingerprint.isEmpty()) {
                    if (result.videoFingerprint.isNotEmpty()) {
                        st.currentVideoFingerprint = result.videoFingerprint
                    }
                } else if (isDifferentVideoFingerprint(st.currentVideoFingerprint, result.videoFingerprint)) {
                    st.currentVideoFingerprint = result.videoFingerprint
                    triggerNextVideoCurtain(appCtx, result.appKey, st, reason = "long video switched after pass expiry")
                    return
                }
            }

            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            lastStatusNote = if (st.passExpiredNeedsBreathing) {
                "放行已到期 · 看完当前条，退出或切下一条即拉 10 秒呼吸帘"
            } else {
                "单条内容放行（${result.surfaceLabel}）"
            }
            return
        }

        // 5. 首页推荐流（HOME_FEED）或微信视频号（WECHAT_CHANNELS）：已离开视频流会话
        st.resetVideoSession()

        // 仍在放行倒计时内 -> 保持撤帘
        if (st.passExpiresAtElapsedMs > now) {
            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            val remSec = ((st.passExpiresAtElapsedMs - now + 999L) / 1000L).toInt()
            lastStatusNote = "有意识放行中（${result.surfaceLabel} · 剩余 ${remSec / 60}分${remSec % 60}秒）"
            return
        }

        // 6. 需要拉帘（普通首次拦截 OR 放行到期后的 10 秒呼吸帷幕）
        val needBreathing = st.passExpiredNeedsBreathing
        showCurtainForResult(appCtx, result, requireBreathing = needBreathing)
    }

    fun onSampledAppBackgroundColor(context: Context, appKey: String, sampledColor: Int) {
        val opaqueColor = Color.rgb(Color.red(sampledColor), Color.green(sampledColor), Color.blue(sampledColor))
        val prev = getCachedSampledBgColor(context, appKey)
        if (prev != null && colorDistance(prev, opaqueColor) <= 6) {
            return
        }
        sampledBgColors[appKey] = opaqueColor
        prefs(context).edit().putInt(KEY_SAMPLED_BG_PREFIX + appKey, opaqueColor).apply()
        Log.i(TAG, "Updated sampled native bg for $appKey -> #${Integer.toHexString(opaqueColor and 0xFFFFFF)}")

        val activeResult = lastRenderedResult
        if (overlayController?.isShowing == true &&
            activeResult != null &&
            activeResult.appKey == appKey
        ) {
            showCurtainForResult(context.applicationContext, activeResult, lastRenderedRequireBreathing)
        }
    }

    private fun getCachedSampledBgColor(context: Context, appKey: String): Int? {
        sampledBgColors[appKey]?.let { return it }
        val key = KEY_SAMPLED_BG_PREFIX + appKey
        val p = prefs(context)
        if (!p.contains(key)) return null
        return p.getInt(key, 0).also { sampledBgColors[appKey] = it }
    }

    private fun colorDistance(c1: Int, c2: Int): Int {
        return kotlin.math.abs(Color.red(c1) - Color.red(c2)) +
            kotlin.math.abs(Color.green(c1) - Color.green(c2)) +
            kotlin.math.abs(Color.blue(c1) - Color.blue(c2))
    }

    private fun isLightColor(color: Int): Boolean {
        val luma = 0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)
        return luma >= 140.0
    }

    private fun adjustBrightness(color: Int, delta: Int): Int {
        val r = (Color.red(color) + delta).coerceIn(0, 255)
        val g = (Color.green(color) + delta).coerceIn(0, 255)
        val b = (Color.blue(color) + delta).coerceIn(0, 255)
        return Color.rgb(r, g, b)
    }

    private fun withAlpha(color: Int, alpha: Int): Int =
        Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

    private fun isSystemNightMode(context: Context): Boolean {
        val uiMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        return uiMode == Configuration.UI_MODE_NIGHT_YES
    }

    private fun resolveNativeTheme(
        context: Context,
        appKey: String,
        surface: FeedCurtainDetector.SurfaceType,
    ): FeedCurtainOverlayController.CurtainTheme {
        val isFullscreenVideo = surface == FeedCurtainDetector.SurfaceType.SHORT_VIDEO ||
            surface == FeedCurtainDetector.SurfaceType.WECHAT_CHANNELS

        // 决定原生底色：全屏短视频/视频号天然为深色播放器；首页局部帷幕优先使用实时像素采样色，无缝融合顶底栏！
        val canvasColor = if (isFullscreenVideo) {
            when (appKey) {
                FeedCurtainDetector.APP_KEY_WECHAT_CHANNELS -> Color.parseColor("#111111")
                FeedCurtainDetector.APP_KEY_XHS -> Color.parseColor("#141318")
                else -> Color.parseColor("#121316")
            }
        } else {
            val sampled = getCachedSampledBgColor(context, appKey)
            if (sampled != null) {
                sampled
            } else {
                val night = isSystemNightMode(context)
                when (appKey) {
                    FeedCurtainDetector.APP_KEY_BILI ->
                        if (night) Color.parseColor("#17181A") else Color.parseColor("#FFFFFF")
                    FeedCurtainDetector.APP_KEY_XHS ->
                        if (night) Color.parseColor("#19181E") else Color.parseColor("#FFFFFF")
                    else ->
                        if (night) Color.parseColor("#111111") else Color.parseColor("#FFFFFF")
                }
            }
        }

        val accentColor = when (appKey) {
            FeedCurtainDetector.APP_KEY_BILI -> Color.parseColor("#FB7299")
            FeedCurtainDetector.APP_KEY_XHS -> Color.parseColor("#FF2442")
            FeedCurtainDetector.APP_KEY_WECHAT_CHANNELS -> Color.parseColor("#07C160")
            else -> Color.parseColor("#38BDF8")
        }

        val light = isLightColor(canvasColor)
        return if (light) {
            // 浅色原生融合主题（例如 B站白底 / 小红书浅色底）
            val subtleSurface = if (canvasColor == Color.WHITE) {
                Color.parseColor("#F1F2F4")
            } else {
                adjustBrightness(canvasColor, -14)
            }
            FeedCurtainOverlayController.CurtainTheme(
                canvasColor = canvasColor,
                badgeBgColor = withAlpha(accentColor, 26),
                badgeTextColor = accentColor,
                titleColor = Color.parseColor("#18191C"),
                subtitleColor = Color.parseColor("#61666D"),
                primaryBtnBgColor = accentColor,
                primaryBtnTextColor = Color.WHITE,
                secondaryBtnBgColor = subtleSurface,
                secondaryBtnTextColor = Color.parseColor("#4E535B"),
                secondaryBtnStrokeColor = Color.TRANSPARENT,
                tertiaryTextColor = Color.parseColor("#61666D"),
                ringStrokeColor = accentColor,
                ringHaloColor = withAlpha(accentColor, 38),
                countdownTextColor = Color.parseColor("#18191C"),
            )
        } else {
            // 深色原生融合主题（例如 小红书 #19181E 深炭黑 / B站深色 / 微信视频号纯黑）
            val liftedSurface = adjustBrightness(canvasColor, 18)
            FeedCurtainOverlayController.CurtainTheme(
                canvasColor = canvasColor,
                badgeBgColor = liftedSurface,
                badgeTextColor = accentColor,
                titleColor = Color.parseColor("#F2F2F5"),
                subtitleColor = Color.parseColor("#8E8E98"),
                primaryBtnBgColor = accentColor,
                primaryBtnTextColor = Color.WHITE,
                secondaryBtnBgColor = liftedSurface,
                secondaryBtnTextColor = Color.parseColor("#CFCFD6"),
                secondaryBtnStrokeColor = Color.TRANSPARENT,
                tertiaryTextColor = Color.parseColor("#9A9AA4"),
                ringStrokeColor = accentColor,
                ringHaloColor = withAlpha(accentColor, 46),
                countdownTextColor = Color.parseColor("#F2F2F5"),
            )
        }
    }

    /** 供设置页面预览到期后的 10 秒呼吸帷幕效果 */
    fun previewExpiredBreathingCurtain(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (!hasOverlayPermission(appCtx)) return false
        val cfg = getConfig(appCtx)
        val controller = getOrCreateController(appCtx)
        val theme = resolveNativeTheme(
            appCtx,
            FeedCurtainDetector.APP_KEY_BILI,
            FeedCurtainDetector.SurfaceType.SHORT_VIDEO,
        )
        controller.showOrUpdate(
            FeedCurtainOverlayController.ShowSpec(
                appKey = "preview",
                mode = FeedCurtainOverlayController.CurtainMode.FULLSCREEN_SHORT_VIDEO,
                bounds = null,
                theme = theme,
                badgeText = "放行时间已到 · 10 秒呼吸缓冲",
                titleText = "本次 ${cfg.passDurationMinutes} 分钟放行已结束",
                subtitleText = "这是防推荐流帷幕到期后的真实拦截效果 · 先深呼吸 10 秒再决定下一步",
                primaryButtonText = "收工 · 返回拓荒",
                secondaryButtonText = "再放行 ${cfg.passDurationMinutes} 分钟",
                requireBreathing = true,
                pauseAudio = false,
                onPrimaryAction = { controller.dismiss() },
                onSecondaryAction = { controller.dismiss() },
            ),
        )
        return true
    }

    private fun showCurtainForResult(
        context: Context,
        result: FeedCurtainDetector.DetectionResult,
        requireBreathing: Boolean,
    ) {
        val cfg = getConfig(context)
        val controller = getOrCreateController(context)
        val appKey = result.appKey
        lastRenderedResult = result
        lastRenderedRequireBreathing = requireBreathing

        val theme = resolveNativeTheme(context, appKey, result.surface)
        val passMins = if (appKey == FeedCurtainDetector.APP_KEY_WECHAT_CHANNELS) {
            cfg.weChatPassMinutes
        } else {
            cfg.passDurationMinutes
        }

        val spec = when (result.surface) {
            FeedCurtainDetector.SurfaceType.WECHAT_CHANNELS -> {
                FeedCurtainOverlayController.ShowSpec(
                    appKey = appKey,
                    mode = FeedCurtainOverlayController.CurtainMode.FULLSCREEN_WECHAT_CHANNELS,
                    bounds = null,
                    theme = theme,
                    badgeText = if (requireBreathing) {
                        "视频号临时放行已到 · 10 秒呼吸缓冲"
                    } else {
                        "微信视频号已隔绝 · TERRA"
                    },
                    titleText = if (requireBreathing) {
                        "临时查看的 ${passMins} 分钟已结束"
                    } else {
                        "微信视频号已遮蔽"
                    },
                    subtitleText = if (requireBreathing) {
                        "先跟着光环深呼吸 10 秒，再决定返回微信聊天或继续查看"
                    } else {
                        "微信聊天、朋友圈与支付不受任何影响"
                    },
                    primaryButtonText = "返回微信聊天",
                    secondaryButtonText = if (requireBreathing) {
                        "临时再看 ${passMins} 分钟"
                    } else {
                        "临时看这条（${passMins} 分钟）"
                    },
                    tertiaryButtonText = "回到拓荒 Terra",
                    requireBreathing = requireBreathing,
                    pauseAudio = true,
                    onPrimaryAction = {
                        stateOf(appKey).exitGraceUntilElapsedMs =
                            SystemClock.elapsedRealtime() + EXIT_BACK_GRACE_MS
                        if (!TerraGuardAccessibilityService.performBackAction()) {
                            bringTerraToFront(context)
                        }
                    },
                    onSecondaryAction = {
                        grantTemporaryPass(context, appKey, passMins)
                    },
                    onTertiaryAction = {
                        bringTerraToFront(context)
                    },
                )
            }

            FeedCurtainDetector.SurfaceType.SHORT_VIDEO -> {
                FeedCurtainOverlayController.ShowSpec(
                    appKey = appKey,
                    mode = FeedCurtainOverlayController.CurtainMode.FULLSCREEN_SHORT_VIDEO,
                    bounds = null,
                    theme = theme,
                    badgeText = if (requireBreathing) {
                        "放行时间已到 · 10 秒呼吸缓冲"
                    } else {
                        "竖屏短视频已隔绝 · TERRA"
                    },
                    titleText = if (requireBreathing) {
                        "本次 ${passMins} 分钟放行已结束"
                    } else {
                        "已拦截下滑切下一条视频"
                    },
                    subtitleText = if (requireBreathing) {
                        "已自动暂停播放 · 跟着光环深呼吸 10 秒，清醒决定下一步"
                    } else {
                        "已暂停连续刷短视频 · 可退回搜索/关注，或有意识地逛一会儿"
                    },
                    primaryButtonText = "收工退出（返回上一页）",
                    secondaryButtonText = if (requireBreathing) {
                        "再放行 ${passMins} 分钟"
                    } else {
                        "有意识逛 ${passMins} 分钟"
                    },
                    tertiaryButtonText = "回到拓荒 Terra",
                    requireBreathing = requireBreathing,
                    pauseAudio = true,
                    onPrimaryAction = {
                        stateOf(appKey).exitGraceUntilElapsedMs =
                            SystemClock.elapsedRealtime() + EXIT_BACK_GRACE_MS
                        if (!TerraGuardAccessibilityService.performBackAction()) {
                            bringTerraToFront(context)
                        }
                    },
                    onSecondaryAction = {
                        grantTemporaryPass(context, appKey, passMins)
                    },
                    onTertiaryAction = {
                        bringTerraToFront(context)
                    },
                )
            }

            else -> {
                val isXhs = appKey == FeedCurtainDetector.APP_KEY_XHS
                val navHint = if (isXhs) {
                    "顶部搜索栏、「关注」与底部「消息 / 我」均可正常使用"
                } else {
                    "顶部搜索栏与底部「关注 / 我的」均可正常使用"
                }
                FeedCurtainOverlayController.ShowSpec(
                    appKey = appKey,
                    mode = FeedCurtainOverlayController.CurtainMode.PARTIAL_FEED,
                    bounds = result.bounds,
                    theme = theme,
                    badgeText = if (requireBreathing) {
                        "放行时间已到 · 10 秒呼吸缓冲"
                    } else {
                        "纯净无推荐模式 · TERRA"
                    },
                    titleText = if (requireBreathing) {
                        "本次 ${passMins} 分钟放行已结束"
                    } else {
                        "${result.surfaceLabel.ifBlank { "首页推荐" }}已隐藏"
                    },
                    subtitleText = if (requireBreathing) {
                        "跟着光环深呼吸 10 秒 · $navHint"
                    } else {
                        navHint
                    },
                    primaryButtonText = "收工 · 回到拓荒",
                    secondaryButtonText = if (requireBreathing) {
                        "再放行 ${passMins} 分钟"
                    } else {
                        "有意识逛 ${passMins} 分钟"
                    },
                    requireBreathing = requireBreathing,
                    pauseAudio = result.pauseAudio,
                    onPrimaryAction = {
                        bringTerraToFront(context)
                    },
                    onSecondaryAction = {
                        grantTemporaryPass(context, appKey, passMins)
                    },
                )
            }
        }

        lastStatusNote = if (requireBreathing) {
            "到期 10 秒呼吸遮蔽：${result.surfaceLabel}"
        } else {
            "已遮蔽：${result.surfaceLabel}"
        }
        controller.showOrUpdate(spec)
    }

    private fun grantTemporaryPass(context: Context, appKey: String, minutes: Int) {
        val durationMs = minutes.coerceAtLeast(1) * 60_000L
        val st = stateOf(appKey)
        st.pendingExpiryRunnable?.let { mainHandler.removeCallbacks(it) }
        st.passExpiresAtElapsedMs = SystemClock.elapsedRealtime() + durationMs
        st.passExpiredNeedsBreathing = false
        st.videoSwipeBlocked = false
        overlayController?.dismiss()

        val expiryTask = Runnable {
            checkAndTriggerPassExpiry(appKey)
        }
        st.pendingExpiryRunnable = expiryTask
        // 主定时 + 5 秒间隔 elapsedRealtime 心跳兜底，防止视频播放或息屏导致 uptimeMillis 漂移漏触发
        mainHandler.postDelayed(expiryTask, durationMs)
        scheduleExpiryHeartbeat(appKey)
        lastStatusNote = "已放行 $minutes 分钟（$appKey）"
        Log.i(TAG, "Granted ${minutes}m pass for $appKey")
    }

    private fun scheduleExpiryHeartbeat(appKey: String) {
        val st = stateOf(appKey)
        val now = SystemClock.elapsedRealtime()
        if (st.passExpiresAtElapsedMs <= now) {
            checkAndTriggerPassExpiry(appKey)
            return
        }
        val remaining = st.passExpiresAtElapsedMs - now
        val nextDelay = remaining.coerceAtMost(5_000L).coerceAtLeast(250L)
        mainHandler.postDelayed({
            val cur = stateOf(appKey)
            if (cur.passExpiresAtElapsedMs <= 0L) return@postDelayed
            if (SystemClock.elapsedRealtime() >= cur.passExpiresAtElapsedMs) {
                checkAndTriggerPassExpiry(appKey)
            } else {
                scheduleExpiryHeartbeat(appKey)
            }
        }, nextDelay)
    }

    private fun checkAndTriggerPassExpiry(appKey: String) {
        val current = stateOf(appKey)
        val now = SystemClock.elapsedRealtime()
        if (current.passExpiresAtElapsedMs in 1L..now) {
            current.pendingExpiryRunnable?.let { mainHandler.removeCallbacks(it) }
            current.pendingExpiryRunnable = null
            current.passExpiresAtElapsedMs = 0L
            current.passExpiredNeedsBreathing = true
            lastStatusNote = "放行已到期，正在重新落帘（10秒呼吸）"
            Log.i(TAG, "Pass expired for $appKey -> triggering immediate re-evaluation with 10s breathing")
            // 关键：哪怕用户停在竖屏短视频页一动不动，也主动触发当前页重判！
            TerraGuardAccessibilityService.requestImmediateReevaluation()
        }
    }

    private fun dismissCurtain(note: String) {
        overlayController?.dismiss()
        lastStatusNote = note
    }

    private fun hasOverlayPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else {
            true
        }
    }

    private fun bringTerraToFront(context: Context) {
        try {
            val intent = Intent(context.applicationContext, MainActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP,
                )
            }
            context.applicationContext.startActivity(intent)
        } catch (t: Throwable) {
            Log.w(TAG, "bringTerraToFront failed", t)
        }
    }
}
