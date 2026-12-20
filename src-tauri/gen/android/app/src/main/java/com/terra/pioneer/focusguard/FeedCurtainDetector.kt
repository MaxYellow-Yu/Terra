package com.terra.pioneer.focusguard

import android.content.Context
import android.graphics.Rect
import android.os.Build
import android.util.TypedValue
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import java.util.ArrayDeque
import java.util.Locale

/**
 * 《拓荒 / Terra》精准推荐流页面与坐标识别引擎（仅对小红书 / B站 / 微信视频号生效）：
 *
 * - 微信视频号（com.tencent.mm）：0ms 仅凭 Activity 类名识别 `.plugin.finder.` 组件，
 *   绝不遍历微信聊天/支付/朋友圈节点树；
 * - 哔哩哔哩（tv.danmaku.bili）：精准区分「首页-推荐/热门/直播」（局部坐标帷幕）、
 *   「Story 竖屏短视频流」（全屏帷幕）与「动态/搜索/我的/普通长视频」（安全放行）；
 * - 小红书（com.xingin.xhs）：精准区分「首页-发现/附近」与「视频/热门底栏」（局部坐标帷幕）、
 *   「全屏短视频下滑流」（全屏帷幕）与「关注/搜索/消息/我/单篇图文笔记」（安全放行）。
 */
object FeedCurtainDetector {

    const val PKG_XHS = "com.xingin.xhs"
    const val PKG_BILI = "tv.danmaku.bili"
    const val PKG_WECHAT = "com.tencent.mm"

    const val APP_KEY_XHS = "xhs"
    const val APP_KEY_BILI = "bili"
    const val APP_KEY_WECHAT_CHANNELS = "wechat_channels"

    enum class SurfaceType {
        SAFE,
        SINGLE_CONTENT,
        HOME_FEED,
        SHORT_VIDEO,
        WECHAT_CHANNELS,
    }

    data class DetectionResult(
        val appKey: String,
        val surface: SurfaceType,
        val bounds: Rect? = null,
        val pauseAudio: Boolean = false,
        val surfaceLabel: String = "",
        val debugReason: String = "",
    )

    private const val MAX_TRAVERSE_NODES = 340

    fun isTargetPackage(pkg: String): Boolean =
        pkg == PKG_XHS || pkg == PKG_BILI || pkg == PKG_WECHAT

    fun appKeyForPackage(pkg: String): String? = when (pkg) {
        PKG_XHS -> APP_KEY_XHS
        PKG_BILI -> APP_KEY_BILI
        PKG_WECHAT -> APP_KEY_WECHAT_CHANNELS
        else -> null
    }

    fun inspect(
        context: Context,
        pkg: String,
        activityClassName: String,
        root: AccessibilityNodeInfo?,
    ): DetectionResult {
        return when (pkg) {
            PKG_WECHAT -> inspectWeChat(activityClassName)
            PKG_BILI -> inspectBilibili(context, activityClassName, root)
            PKG_XHS -> inspectXiaohongshu(context, activityClassName, root)
            else -> DetectionResult(appKey = "", surface = SurfaceType.SAFE)
        }
    }

    // ==================== 1. 微信视频号（0ms 类名识别，零聊天树遍历） ====================

    private fun inspectWeChat(activityClassName: String): DetectionResult {
        val lower = activityClassName.lowercase(Locale.US)
        val isFinder = lower.contains(".plugin.finder.") ||
            lower.contains("finderhome") ||
            lower.contains("finderfeed") ||
            lower.contains("findersharefeed") ||
            lower.contains("finderlive") ||
            lower.contains("findertopic") ||
            lower.contains("findertimeline") ||
            lower.contains("findermsgfeed") ||
            lower.contains("finderprofileui") ||
            lower.contains("findermegavideo")

        return if (isFinder) {
            DetectionResult(
                appKey = APP_KEY_WECHAT_CHANNELS,
                surface = SurfaceType.WECHAT_CHANNELS,
                pauseAudio = true,
                surfaceLabel = "微信视频号",
                debugReason = "WeChat Finder activity: $activityClassName",
            )
        } else {
            DetectionResult(
                appKey = APP_KEY_WECHAT_CHANNELS,
                surface = SurfaceType.SAFE,
                debugReason = "WeChat non-finder: $activityClassName",
            )
        }
    }

    // ==================== 2. 哔哩哔哩（首页局部精准裁剪 + Story 竖屏全屏拦截） ====================

    private fun inspectBilibili(
        context: Context,
        activityClassName: String,
        root: AccessibilityNodeInfo?,
    ): DetectionResult {
        val lowerCls = activityClassName.lowercase(Locale.US)

        // 明确安全的子页面（搜索、动态详情、收藏、历史、个人空间、消息、设置等）
        if (lowerCls.contains("search") ||
            lowerCls.contains("login") ||
            lowerCls.contains("setting") ||
            lowerCls.contains("whisper") ||
            lowerCls.contains("message") ||
            lowerCls.contains("space") ||
            lowerCls.contains("history") ||
            lowerCls.contains("favorite") ||
            lowerCls.contains("download") ||
            lowerCls.contains("offline") ||
            lowerCls.contains("comment") ||
            lowerCls.contains("mall") ||
            lowerCls.contains("webview") ||
            lowerCls.contains("publish") ||
            lowerCls.contains("camera") ||
            lowerCls.contains("scan")
        ) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili safe activity")
        }

        // 明确的竖屏短视频下滑流 Activity（Story 模式 / 竖屏短视频）
        if (lowerCls.contains("story") ||
            lowerCls.contains("shortvideo") ||
            lowerCls.contains("verticalvideo") ||
            lowerCls.contains("verticalfeed") ||
            lowerCls.contains("pegasusstory")
        ) {
            return DetectionResult(
                appKey = APP_KEY_BILI,
                surface = SurfaceType.SHORT_VIDEO,
                pauseAudio = true,
                surfaceLabel = "B站竖屏短视频流",
                debugReason = "Bili story activity: $activityClassName",
            )
        }

        if (root == null) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili null root")
        }

        val (screenW, screenH) = getScreenSize(context)
        val snapshot = scanTree(root, screenW, screenH)

        if (snapshot.hasFocusedEditText) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili input focused")
        }

        // 视频播放详情页：区分「普通长视频（2A 放行）」与「内嵌竖屏 Story 流（全屏遮蔽）」
        val isPlayerActivity = lowerCls.contains("videodetail") ||
            lowerCls.contains("unitedbizdetails") ||
            lowerCls.contains("playeractivity") ||
            lowerCls.contains("bangumidetail") ||
            lowerCls.contains("ogvdetail")

        if (isPlayerActivity) {
            val hasLongVideoTabs = snapshot.anyTextMatches("简介") && snapshot.anyTextMatches("评论")
            val hasStoryMarkers = snapshot.hasStoryResourceId ||
                (!hasLongVideoTabs && snapshot.hasFullscreenVerticalPager && snapshot.hasRightSideActionStack)
            return if (hasStoryMarkers) {
                DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "B站竖屏短视频流",
                    debugReason = "Bili embedded story player",
                )
            } else {
                DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SINGLE_CONTENT,
                    surfaceLabel = "B站单条视频",
                    debugReason = "Bili normal long-form video (2A safe)",
                )
            }
        }

        // 首页底部导航栏检测（必须明确看到底栏且「首页」选中，否则绝不误遮）
        val bottomTabs = snapshot.bottomItems.filter { item ->
            item.label in BILI_BOTTOM_LABELS
        }
        if (bottomTabs.size < 2) {
            // 如果没有底栏但检测到全屏竖屏 Story 特征，仍按竖屏短视频拦截
            if (snapshot.hasStoryResourceId && snapshot.hasFullscreenVerticalPager) {
                return DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "B站竖屏短视频流",
                    debugReason = "Bili story detected via tree",
                )
            }
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili no bottom nav")
        }

        val nonHomeSelected = bottomTabs.any { it.label != "首页" && it.selected }
        if (nonHomeSelected) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili non-home bottom tab")
        }
        val homeTab = bottomTabs.firstOrNull { it.label == "首页" }
        val isHomeSelected = homeTab?.selected == true ||
            (homeTab != null && bottomTabs.none { it.selected } && lowerCls.contains("main"))
        if (!isHomeSelected) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili home not selected")
        }

        // 首页顶部 Tab 检测（推荐 / 热门 / 直播 为推荐流；追番 / 动画 / 影视 / 关注 等为安全区）
        val topTabs = snapshot.topItems.filter { it.label in BILI_TOP_FEED_LABELS || it.label in BILI_TOP_SAFE_LABELS }
        val selectedRecTab = topTabs.firstOrNull { it.label in BILI_TOP_FEED_LABELS && it.selected }
        val selectedSafeTab = topTabs.firstOrNull { it.label in BILI_TOP_SAFE_LABELS && it.selected }

        if (selectedSafeTab != null && selectedRecTab == null) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili safe top tab: ${selectedSafeTab.label}")
        }

        val hasAnyRecTabVisible = topTabs.any { it.label in BILI_TOP_FEED_LABELS }
        val shouldShieldFeed = selectedRecTab != null ||
            (hasAnyRecTabVisible && selectedSafeTab == null && snapshot.mainFeedBounds != null)

        if (!shouldShieldFeed) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili no rec tab active")
        }

        val bottomBarTop = bottomTabs.minOf { it.bounds.top }
        val topHeaderBottom = computeBiliHeaderBottom(snapshot, topTabs, screenH)
        val bounds = computeSafePartialBounds(
            context = context,
            screenW = screenW,
            screenH = screenH,
            topHeaderBottom = topHeaderBottom,
            bottomBarTop = bottomBarTop,
            feedContainerBounds = snapshot.mainFeedBounds,
        )

        val tabName = selectedRecTab?.label ?: "推荐"
        return DetectionResult(
            appKey = APP_KEY_BILI,
            surface = SurfaceType.HOME_FEED,
            bounds = bounds,
            pauseAudio = false,
            surfaceLabel = "B站首页 · $tabName",
            debugReason = "Bili home feed ($tabName) bounds=$bounds",
        )
    }

    // ==================== 3. 小红书（首页发现局部裁剪 + 视频底栏/全屏视频流拦截） ====================

    private fun inspectXiaohongshu(
        context: Context,
        activityClassName: String,
        root: AccessibilityNodeInfo?,
    ): DetectionResult {
        val lowerCls = activityClassName.lowercase(Locale.US)

        // 明确安全的子页面（搜索、消息、聊天、个人主页、收藏、发布、设置、商城等）
        if (lowerCls.contains("search") ||
            lowerCls.contains("login") ||
            lowerCls.contains("setting") ||
            lowerCls.contains("message") ||
            lowerCls.contains("chat") ||
            lowerCls.contains("profile") ||
            lowerCls.contains("mine") ||
            lowerCls.contains("publish") ||
            lowerCls.contains("camera") ||
            lowerCls.contains("album") ||
            lowerCls.contains("comment") ||
            lowerCls.contains("webview") ||
            lowerCls.contains("shop") ||
            lowerCls.contains("order") ||
            lowerCls.contains("cart") ||
            lowerCls.contains("mall") ||
            lowerCls.contains("follow") ||
            lowerCls.contains("scan")
        ) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS safe activity")
        }

        // 明确的全屏短视频下滑流 Activity
        if (lowerCls.contains("videofeed") ||
            lowerCls.contains("portraitfeed") ||
            lowerCls.contains("shortvideo") ||
            lowerCls.contains("fullscreenvideo") ||
            lowerCls.contains("redvideo") ||
            lowerCls.contains("feedvideo") ||
            lowerCls.contains("liveaudience") ||
            lowerCls.contains("liveroom") ||
            lowerCls.contains("notevideo")
        ) {
            return DetectionResult(
                appKey = APP_KEY_XHS,
                surface = SurfaceType.SHORT_VIDEO,
                pauseAudio = true,
                surfaceLabel = "小红书全屏短视频流",
                debugReason = "XHS short-video activity: $activityClassName",
            )
        }

        if (root == null) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS null root")
        }

        val (screenW, screenH) = getScreenSize(context)
        val snapshot = scanTree(root, screenW, screenH)

        if (snapshot.hasFocusedEditText) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS input focused")
        }

        // 笔记详情页：区分「单篇图文笔记（2A 放行）」与「全屏视频下滑流（全屏拦截）」
        val isDetailActivity = lowerCls.contains("notedetail") ||
            lowerCls.contains("matrixnote") ||
            lowerCls.contains("detailfeed") ||
            lowerCls.contains("noteactivity")

        if (isDetailActivity) {
            val isVerticalVideoFeed = snapshot.hasVideoFeedResourceId ||
                (snapshot.hasFullscreenVerticalPager && snapshot.hasRightSideActionStack && !snapshot.hasTopNoteAuthorBar)
            return if (isVerticalVideoFeed) {
                DetectionResult(
                    appKey = APP_KEY_XHS,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "小红书竖屏视频流",
                    debugReason = "XHS vertical video detail",
                )
            } else {
                DetectionResult(
                    appKey = APP_KEY_XHS,
                    surface = SurfaceType.SINGLE_CONTENT,
                    surfaceLabel = "小红书单篇笔记",
                    debugReason = "XHS single note detail (2A safe)",
                )
            }
        }

        // 首页底部导航栏检测
        val bottomTabs = snapshot.bottomItems.filter { item ->
            item.label in XHS_BOTTOM_LABELS
        }
        if (bottomTabs.size < 2) {
            if (snapshot.hasVideoFeedResourceId && snapshot.hasFullscreenVerticalPager) {
                return DetectionResult(
                    appKey = APP_KEY_XHS,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "小红书竖屏短视频流",
                    debugReason = "XHS video feed via tree",
                )
            }
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS no bottom nav")
        }

        // 消息 / 我 / 市集 / 购物底栏 -> 完全安全
        val safeBottomSelected = bottomTabs.any { it.label in XHS_BOTTOM_SAFE_LABELS && it.selected }
        if (safeBottomSelected) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS safe bottom tab")
        }

        val bottomBarTop = bottomTabs.minOf { it.bounds.top }

        // 小红书底栏「热门 / 视频」Tab（自带全屏短视频流）-> 局部遮盖顶底之间 + 暂停音频，底栏仍可随时切回「我/消息」
        val videoBottomTab = bottomTabs.firstOrNull { (it.label == "热门" || it.label == "视频") && it.selected }
        if (videoBottomTab != null) {
            val topSafeY = (getStatusBarHeightApprox(context) + dp(context, 48))
            val bounds = computeSafePartialBounds(
                context = context,
                screenW = screenW,
                screenH = screenH,
                topHeaderBottom = topSafeY,
                bottomBarTop = bottomBarTop,
                feedContainerBounds = null,
            )
            return DetectionResult(
                appKey = APP_KEY_XHS,
                surface = SurfaceType.HOME_FEED,
                bounds = bounds,
                pauseAudio = true,
                surfaceLabel = "小红书 · ${videoBottomTab.label}视频流",
                debugReason = "XHS video bottom tab bounds=$bounds",
            )
        }

        val homeTab = bottomTabs.firstOrNull { it.label == "首页" }
        val isHomeSelected = homeTab?.selected == true ||
            (homeTab != null && bottomTabs.none { it.selected } && lowerCls.contains("index"))
        if (!isHomeSelected) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS home not selected")
        }

        // 首页顶部主 Tab（关注 / 发现 / 附近 / 同城）
        val topPrimaryTabs = snapshot.topItems.filter {
            it.bounds.top < screenH * 0.17f &&
                (it.label == "关注" || it.label == "发现" || it.label == "附近" || it.label == "同城" || it.label == "探索")
        }
        val followTab = topPrimaryTabs.firstOrNull { it.label == "关注" }
        if (followTab?.selected == true) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS follow tab selected")
        }

        val discoverTab = topPrimaryTabs.firstOrNull {
            it.label == "发现" || it.label == "附近" || it.label == "同城" || it.label == "探索"
        }
        val selectedRecTab = topPrimaryTabs.firstOrNull {
            it.label != "关注" && it.selected
        }

        val shouldShield = selectedRecTab != null ||
            (discoverTab != null && followTab?.selected != true)

        if (!shouldShield) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS discover tab not active")
        }

        // 只保留主顶部栏（≡ / 关注 / 发现 / 附近 / 🔍搜索按钮）完全外露，将下方推荐频道条和双列瀑布流彻底遮蔽
        val primaryRowBottom = computeXhsPrimaryHeaderBottom(context, snapshot, topPrimaryTabs, screenH)
        val bounds = computeSafePartialBounds(
            context = context,
            screenW = screenW,
            screenH = screenH,
            topHeaderBottom = primaryRowBottom,
            bottomBarTop = bottomBarTop,
            feedContainerBounds = null,
        )

        val tabLabel = selectedRecTab?.label ?: discoverTab?.label ?: "发现"
        return DetectionResult(
            appKey = APP_KEY_XHS,
            surface = SurfaceType.HOME_FEED,
            bounds = bounds,
            pauseAudio = false,
            surfaceLabel = "小红书首页 · $tabLabel",
            debugReason = "XHS home ($tabLabel) bounds=$bounds",
        )
    }

    // ==================== 辅助扫描与几何计算 ====================

    private val BILI_BOTTOM_LABELS = setOf("首页", "动态", "会员购", "我的", "消息", "发布")
    private val BILI_TOP_FEED_LABELS = setOf("推荐", "热门", "直播", "精选")
    private val BILI_TOP_SAFE_LABELS = setOf("追番", "动画", "影视", "课堂", "关注", "新征程", "游戏", "知识")

    private val XHS_BOTTOM_LABELS = setOf("首页", "热门", "视频", "购物", "市集", "消息", "我", "我的")
    private val XHS_BOTTOM_SAFE_LABELS = setOf("购物", "市集", "消息", "我", "我的")

    private data class TabItem(
        val label: String,
        val bounds: Rect,
        val selected: Boolean,
    )

    private class TreeSnapshot {
        val topItems = mutableListOf<TabItem>()
        val bottomItems = mutableListOf<TabItem>()
        val allShortTexts = HashSet<String>()
        var hasFocusedEditText = false
        var hasStoryResourceId = false
        var hasVideoFeedResourceId = false
        var hasFullscreenVerticalPager = false
        var hasTopNoteAuthorBar = false
        var rightEdgeActionCount = 0
        var topBandWidgetMaxBottom = 0
        var mainFeedBounds: Rect? = null

        val hasRightSideActionStack: Boolean
            get() = rightEdgeActionCount >= 3

        fun anyTextMatches(label: String): Boolean = allShortTexts.contains(label)
    }

    private fun scanTree(
        root: AccessibilityNodeInfo,
        screenW: Int,
        screenH: Int,
    ): TreeSnapshot {
        val snapshot = TreeSnapshot()
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var visited = 0
        val tmpRect = Rect()

        while (queue.isNotEmpty() && visited < MAX_TRAVERSE_NODES) {
            val node = queue.poll() ?: break
            visited += 1

            try {
                if (!node.isVisibleToUser) {
                    continue
                }
                val cls = node.className?.toString().orEmpty()
                val resId = node.viewIdResourceName?.lowercase(Locale.US).orEmpty()
                val rawText = node.text?.toString()?.trim().orEmpty()
                val rawDesc = node.contentDescription?.toString()?.trim().orEmpty()

                if (cls.contains("EditText", ignoreCase = true) && node.isFocused) {
                    snapshot.hasFocusedEditText = true
                }

                if (resId.contains("story_pager") ||
                    resId.contains("story_video") ||
                    resId.contains("story_container") ||
                    resId.contains("story_like") ||
                    resId.contains("story_comment") ||
                    resId.contains("pegasus_story")
                ) {
                    snapshot.hasStoryResourceId = true
                }
                if (resId.contains("video_feed") ||
                    resId.contains("portrait_feed") ||
                    resId.contains("short_video") ||
                    resId.contains("vertical_video")
                ) {
                    snapshot.hasVideoFeedResourceId = true
                }

                node.getBoundsInScreen(tmpRect)
                val rectW = tmpRect.width()
                val rectH = tmpRect.height()

                if (rectW > 0 && rectH > 0) {
                    val isScrollContainer = cls.contains("RecyclerView", ignoreCase = true) ||
                        cls.contains("ViewPager", ignoreCase = true)

                    if (isScrollContainer && rectW >= screenW * 0.85f) {
                        if (rectH >= screenH * 0.82f) {
                            snapshot.hasFullscreenVerticalPager = true
                        } else if (rectH >= screenH * 0.45f && tmpRect.top >= screenH * 0.08f) {
                            val existing = snapshot.mainFeedBounds
                            if (existing == null || rectH > existing.height()) {
                                snapshot.mainFeedBounds = Rect(tmpRect)
                            }
                        }
                    }

                    // 检测短视频右侧竖排点赞/评论/收藏/分享按钮栏
                    if (tmpRect.left >= screenW * 0.78f &&
                        tmpRect.top >= screenH * 0.35f &&
                        tmpRect.bottom <= screenH * 0.90f &&
                        rectW <= screenW * 0.24f &&
                        rectH <= screenH * 0.14f &&
                        (node.isClickable || rawDesc.contains("赞") || rawDesc.contains("评") || rawDesc.contains("收藏") || rawDesc.contains("分享"))
                    ) {
                        snapshot.rightEdgeActionCount += 1
                    }

                    // 检测小红书单篇图文笔记顶栏（常见包含“关注”按钮且位于顶部非发现 Tab 行）
                    if (tmpRect.top < screenH * 0.14f &&
                        rectW < screenW * 0.35f &&
                        (rawText == "关注" || rawDesc.contains("返回")) &&
                        resId.contains("note")
                    ) {
                        snapshot.hasTopNoteAuthorBar = true
                    }

                    // 记录顶部小组件下沿（搜索框 / Tab 行）
                    if (tmpRect.top >= 0 &&
                        tmpRect.bottom <= (screenH * 0.24f).toInt() &&
                        rectH in 16..(screenH * 0.10f).toInt() &&
                        (node.isClickable || rawText.isNotEmpty() || rawDesc.contains("搜索"))
                    ) {
                        if (tmpRect.bottom > snapshot.topBandWidgetMaxBottom) {
                            snapshot.topBandWidgetMaxBottom = tmpRect.bottom
                        }
                    }

                    val label = normalizeShortLabel(rawText, rawDesc)
                    if (label.isNotEmpty()) {
                        snapshot.allShortTexts.add(label)
                        val selected = isNodeOrAncestorSelected(node, rawDesc)

                        if (tmpRect.top >= screenH * 0.80f && rectH <= screenH * 0.16f) {
                            snapshot.bottomItems.add(TabItem(label, Rect(tmpRect), selected))
                        } else if (tmpRect.top >= 0 && tmpRect.bottom <= screenH * 0.27f && rectH <= screenH * 0.14f) {
                            snapshot.topItems.add(TabItem(label, Rect(tmpRect), selected))
                        }
                    }
                }

                val childCount = node.childCount
                for (i in 0 until childCount) {
                    val child = node.getChild(i) ?: continue
                    queue.add(child)
                }
            } catch (_: Throwable) {
                // 忽略已失效节点
            }
        }

        return snapshot
    }

    private fun normalizeShortLabel(rawText: String, rawDesc: String): String {
        val candidate = when {
            rawText.isNotEmpty() && rawText.length <= 12 -> rawText
            rawDesc.isNotEmpty() && rawDesc.length <= 16 -> rawDesc
            else -> return ""
        }
        // 清理常见的无障碍后缀如 "首页，已选中"、"推荐 按钮"、"发现, 1/3"
        val clean = candidate
            .substringBefore('，')
            .substringBefore(',')
            .substringBefore(' ')
            .trim()
        return if (clean.length in 1..6) clean else ""
    }

    private fun isNodeOrAncestorSelected(node: AccessibilityNodeInfo, rawDesc: String): Boolean {
        if (node.isSelected || node.isChecked) return true
        if (rawDesc.contains("已选中") || rawDesc.contains("选中") || rawDesc.contains("selected", ignoreCase = true)) {
            return true
        }
        var parent = try {
            node.parent
        } catch (_: Throwable) {
            null
        }
        var depth = 0
        while (parent != null && depth < 2) {
            if (parent.isSelected || parent.isChecked) return true
            val pDesc = parent.contentDescription?.toString().orEmpty()
            if (pDesc.contains("已选中") || pDesc.contains("selected", ignoreCase = true)) return true
            parent = try {
                parent.parent
            } catch (_: Throwable) {
                null
            }
            depth += 1
        }
        return false
    }

    private fun computeBiliHeaderBottom(
        snapshot: TreeSnapshot,
        topTabs: List<TabItem>,
        screenH: Int,
    ): Int {
        val tabMaxBottom = topTabs.maxOfOrNull { it.bounds.bottom } ?: 0
        val candidate = maxOf(tabMaxBottom, snapshot.topBandWidgetMaxBottom)
        return if (candidate > 0) candidate else (screenH * 0.16f).toInt()
    }

    private fun computeXhsPrimaryHeaderBottom(
        context: Context,
        snapshot: TreeSnapshot,
        primaryTabs: List<TabItem>,
        screenH: Int,
    ): Int {
        val tabMaxBottom = primaryTabs.maxOfOrNull { it.bounds.bottom } ?: 0
        val tabMinTop = primaryTabs.minOfOrNull { it.bounds.top } ?: 0
        val tolerance = dp(context, 14)
        // 包含同一行的搜索放大镜图标（如果有略高的下沿），但不把下方“推荐/穿搭/美食”二级推荐条算作安全头栏
        val sameRowBottom = snapshot.topItems
            .filter { it.bounds.top in (tabMinTop - tolerance)..(tabMaxBottom + tolerance) }
            .maxOfOrNull { it.bounds.bottom } ?: tabMaxBottom
        val candidate = maxOf(tabMaxBottom, sameRowBottom)
        return if (candidate > 0) candidate + dp(context, 4) else (screenH * 0.12f).toInt()
    }

    private fun computeSafePartialBounds(
        context: Context,
        screenW: Int,
        screenH: Int,
        topHeaderBottom: Int,
        bottomBarTop: Int,
        feedContainerBounds: Rect?,
    ): Rect {
        val pad = dp(context, 2)
        val rawTop = if (feedContainerBounds != null) {
            maxOf(topHeaderBottom, feedContainerBounds.top) + pad
        } else {
            topHeaderBottom + pad
        }
        val rawBottom = if (feedContainerBounds != null) {
            minOf(bottomBarTop, feedContainerBounds.bottom) - pad
        } else {
            bottomBarTop - pad
        }

        val minTop = maxOf(getStatusBarHeightApprox(context) + dp(context, 44), (screenH * 0.10f).toInt())
        val maxTop = (screenH * 0.30f).toInt()
        val minBottom = (screenH * 0.72f).toInt()
        val maxBottom = screenH - dp(context, 48)

        val clampedTop = rawTop.coerceIn(minTop, maxTop)
        val clampedBottom = rawBottom.coerceIn(minBottom, maxBottom)

        return if (clampedBottom - clampedTop >= (screenH * 0.35f).toInt()) {
            Rect(0, clampedTop, screenW, clampedBottom)
        } else {
            Rect(0, minTop, screenW, maxBottom)
        }
    }

    private fun getScreenSize(context: Context): Pair<Int, Int> {
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        if (wm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val b = wm.maximumWindowMetrics.bounds
            if (b.width() > 0 && b.height() > 0) {
                return Pair(b.width(), b.height())
            }
        }
        val dm = context.resources.displayMetrics
        return Pair(dm.widthPixels.coerceAtLeast(720), dm.heightPixels.coerceAtLeast(1280))
    }

    private fun getStatusBarHeightApprox(context: Context): Int {
        val resId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
        if (resId > 0) {
            return context.resources.getDimensionPixelSize(resId)
        }
        return dp(context, 32)
    }

    private fun dp(context: Context, value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()
}
