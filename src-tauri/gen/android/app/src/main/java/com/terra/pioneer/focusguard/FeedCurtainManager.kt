package com.terra.pioneer.focusguard

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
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
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val passStates = ConcurrentHashMap<String, AppPassState>()
    private val controllerLock = Any()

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
            stateOf(prevKey).leftAppAtElapsedMs = now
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
            stateOf(prevKey).leftAppAtElapsedMs = now
        }
        activeAppKey = null
        overlayController?.dismiss()
    }

    /**
     * 2A 补充钩子：当放行已到期（passExpiredNeedsBreathing == true）且用户在单条视频/图文详情页里
     * 触发了垂直整页上滑（企图刷下一条推荐内容），立刻触发全屏 10 秒呼吸帷幕！
     */
    fun onVerticalSwipeInContent(context: Context, pkg: String) {
        if (!isPackageEnabled(context, pkg)) return
        val appKey = FeedCurtainDetector.appKeyForPackage(pkg) ?: return
        val st = stateOf(appKey)
        val now = SystemClock.elapsedRealtime()
        if (st.passExpiresAtElapsedMs > now) return
        if (!st.passExpiredNeedsBreathing) return
        if (st.lastSurface != FeedCurtainDetector.SurfaceType.SINGLE_CONTENT) return
        if (FocusGuardForegroundService.isFocusBreathingShowing() || FocusGuardForegroundService.isTerraInForeground) {
            return
        }

        Log.i(TAG, "2A vertical swipe detected after pass expiry in $appKey; dropping fullscreen breathing curtain")
        val label = if (appKey == FeedCurtainDetector.APP_KEY_BILI) "B站推荐视频流" else "小红书推荐流"
        showCurtainForResult(
            context = context,
            result = FeedCurtainDetector.DetectionResult(
                appKey = appKey,
                surface = FeedCurtainDetector.SurfaceType.SHORT_VIDEO,
                pauseAudio = true,
                surfaceLabel = label,
                debugReason = "2A swipe after pass expiry",
            ),
            requireBreathing = true,
        )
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

        // 检查放行是否刚好到期（防止极端休眠下 Handler 延迟）
        if (st.passExpiresAtElapsedMs in 1L..now) {
            st.passExpiresAtElapsedMs = 0L
            st.passExpiredNeedsBreathing = true
        }

        // 1. 明确安全区（搜索 / 关注 / 动态 / 消息 / 收藏 / 微信聊天）-> 0ms 撤帘
        if (result.surface == FeedCurtainDetector.SurfaceType.SAFE) {
            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            lastStatusNote = "安全区放行（${result.debugReason.ifBlank { result.appKey }}）"
            return
        }

        // 2. 2A 策略：单条普通长视频 / 单篇小红书图文笔记 -> 不打断当前这一条
        if (result.surface == FeedCurtainDetector.SurfaceType.SINGLE_CONTENT) {
            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            lastStatusNote = if (st.passExpiredNeedsBreathing) {
                "2A 保留当前单条内容（退出或下滑即拉 10 秒呼吸帘）"
            } else {
                "单条内容放行（${result.surfaceLabel}）"
            }
            return
        }

        // 3. 刚点完「返回微信聊天 / 收工退出」的 650ms 退出动画宽限期
        if (now < st.exitGraceUntilElapsedMs) {
            overlayController?.dismiss()
            return
        }

        // 4. 仍在放行倒计时内 -> 保持撤帘
        if (st.passExpiresAtElapsedMs > now) {
            if (overlayController?.isShowing == true) {
                overlayController?.dismiss()
            }
            val remSec = ((st.passExpiresAtElapsedMs - now + 999L) / 1000L).toInt()
            lastStatusNote = "有意识放行中（${result.surfaceLabel} · 剩余 ${remSec / 60}分${remSec % 60}秒）"
            return
        }

        // 5. 需要拉帘（普通首次拦截 OR 放行到期后的 10 秒呼吸帷幕）
        val needBreathing = st.passExpiredNeedsBreathing
        showCurtainForResult(appCtx, result, requireBreathing = needBreathing)
    }

    /** 供设置页面预览到期后的 10 秒呼吸帷幕效果 */
    fun previewExpiredBreathingCurtain(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (!hasOverlayPermission(appCtx)) return false
        val cfg = getConfig(appCtx)
        val controller = getOrCreateController(appCtx)
        controller.showOrUpdate(
            FeedCurtainOverlayController.ShowSpec(
                appKey = "preview",
                mode = FeedCurtainOverlayController.CurtainMode.FULLSCREEN_SHORT_VIDEO,
                bounds = null,
                badgeText = "✦ 放行时间已到 · 10 秒呼吸缓冲",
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
                    badgeText = if (requireBreathing) {
                        "✦ 视频号临时放行已到 · 10 秒呼吸缓冲"
                    } else {
                        "✦ 微信视频号帷幕 · TERRA"
                    },
                    titleText = if (requireBreathing) {
                        "临时查看的 ${passMins} 分钟已结束"
                    } else {
                        "微信视频号已遮蔽"
                    },
                    subtitleText = if (requireBreathing) {
                        "先跟着光环深呼吸 10 秒，再决定返回微信聊天或继续查看"
                    } else {
                        "微信聊天、朋友圈与支付不受任何影响 · 视频号信息流已自动隔绝"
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
                    badgeText = if (requireBreathing) {
                        "✦ 放行时间已到 · 10 秒呼吸缓冲"
                    } else {
                        "✦ 竖屏短视频帷幕 · TERRA"
                    },
                    titleText = if (requireBreathing) {
                        "本次 ${passMins} 分钟放行已结束"
                    } else {
                        "${result.surfaceLabel.ifBlank { "竖屏短视频流" }}已遮蔽"
                    },
                    subtitleText = if (requireBreathing) {
                        "已自动暂停播放 · 跟着光环深呼吸 10 秒，清醒决定下一步"
                    } else {
                        "无限下滑短视频流已暂停 · 你可以退出去搜索想看的内容，或有意识地逛一会儿"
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
                // HOME_FEED: 100% 不透明局部帷幕，精准只遮中间推荐流，顶部搜索/Tab 与底部导航栏完全可点
                val isXhs = appKey == FeedCurtainDetector.APP_KEY_XHS
                val navHint = if (isXhs) {
                    "顶部搜索栏、「关注」与底部「消息 / 我」均可正常点击"
                } else {
                    "顶部搜索栏与底部「动态 / 我的」均可正常点击"
                }
                FeedCurtainOverlayController.ShowSpec(
                    appKey = appKey,
                    mode = FeedCurtainOverlayController.CurtainMode.PARTIAL_FEED,
                    bounds = result.bounds,
                    badgeText = if (requireBreathing) {
                        "✦ 放行时间已到 · 10 秒呼吸缓冲"
                    } else {
                        "✦ 推荐流帷幕 · TERRA"
                    },
                    titleText = if (requireBreathing) {
                        "本次 ${passMins} 分钟放行已结束"
                    } else {
                        "${result.surfaceLabel.ifBlank { "首页推荐" }}已遮蔽"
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
        overlayController?.dismiss()

        val expiryTask = Runnable {
            val current = stateOf(appKey)
            val now = SystemClock.elapsedRealtime()
            if (current.passExpiresAtElapsedMs in 1L..now) {
                current.passExpiresAtElapsedMs = 0L
                current.passExpiredNeedsBreathing = true
                lastStatusNote = "放行已到期，正在重新落帘（10秒呼吸）"
                Log.i(TAG, "Pass expired for $appKey -> triggering immediate re-evaluation with 10s breathing")
                // 关键：哪怕用户停在竖屏短视频页一动不动，也主动触发当前页重判！
                TerraGuardAccessibilityService.requestImmediateReevaluation()
            }
        }
        st.pendingExpiryRunnable = expiryTask
        mainHandler.postDelayed(expiryTask, durationMs)
        lastStatusNote = "已放行 $minutes 分钟（$appKey）"
        Log.i(TAG, "Granted ${minutes}m pass for $appKey")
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
