package com.terra.pioneer.focusguard

import android.content.Context
import android.graphics.Rect
import android.media.AudioManager
import android.os.Build
import android.util.TypedValue
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import java.util.ArrayDeque
import java.util.Locale

/**
 * 《拓荒 / Terra》精准推荐流页面与像素级边界识别引擎（仅对小红书 / B站 / 微信视频号生效）：
 *
 * - 微信视频号（com.tencent.mm）：0ms 仅凭 Activity 类名识别 `.plugin.finder.` 组件，
 *   绝不遍历微信聊天/支付/朋友圈节点树；
 * - 哔哩哔哩（tv.danmaku.bili）：向上追溯真实顶栏 Tab 条与底栏导航容器边界，
 *   彻底免疫“13 跳过”开屏/横幅广告与悬浮“回到顶部”按钮干扰，0 像素漏缝；
 * - 小红书（com.xingin.xhs）：向上追溯真实顶栏与底栏容器分割线，消除上下漏缝。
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
        val videoFingerprint: String = "",
        val hasOverlaySheetOpen: Boolean = false,
    )

    private const val MAX_TRAVERSE_NODES = 380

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

    // ==================== 2. 哔哩哔哩（精确容器边界，免疫“跳过/回到顶部”） ====================

    private fun inspectBilibili(
        context: Context,
        activityClassName: String,
        root: AccessibilityNodeInfo?,
    ): DetectionResult {
        val lowerCls = activityClassName.lowercase(Locale.US)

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

        if (lowerCls.contains("story") ||
            lowerCls.contains("shortvideo") ||
            lowerCls.contains("verticalvideo") ||
            lowerCls.contains("verticalfeed") ||
            lowerCls.contains("pegasusstory")
        ) {
            val (screenW, screenH) = getScreenSize(context)
            val snap = if (root != null) scanTree(root, screenW, screenH) else null
            return DetectionResult(
                appKey = APP_KEY_BILI,
                surface = SurfaceType.SHORT_VIDEO,
                pauseAudio = true,
                surfaceLabel = "B站竖屏短视频流",
                debugReason = "Bili story activity: $activityClassName",
                videoFingerprint = snap?.buildVideoFingerprint().orEmpty(),
                hasOverlaySheetOpen = snap?.hasOverlaySheetOpen == true,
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

        val isBiliComposeVertex = lowerCls.contains("vertexactivity")
        val isPlayerActivity = isBiliComposeVertex ||
            lowerCls.contains("videodetail") ||
            lowerCls.contains("unitedbizdetails") ||
            lowerCls.contains("playeractivity") ||
            lowerCls.contains("bangumidetail") ||
            lowerCls.contains("ogvdetail")

        if (isPlayerActivity) {
            val hasLongVideoTabs = snapshot.anyTextMatches("简介") && snapshot.anyTextMatches("评论")
            // 排除 B站新版 VertexActivity 承载的图文动态/专栏帖子（实机控件树特征）：
            // 1. 底部常驻独立评论栏（如「点我发评论」「发一条友善的评论」且不含「弹幕」），在任何滚动深度均位于 BFS 前 25 个节点内；
            // 2. 顶部导航栏右上角出现「转发」图标（竖屏短视频的转发按钮位于右下侧边栏而非顶栏）；
            // 3. 即使后台音乐/B站音频处于播放态（isMusicActive=true），只要命中上述图文固定栏特征即强制归类为图文帖子！
            val isExplicitGraphicPost = !snapshot.hasStoryResourceId &&
                !snapshot.hasFullscreenVideoPlayControl &&
                (
                    snapshot.hasGraphicBottomCommentBar ||
                        snapshot.hasGraphicTopShareBar ||
                        (!snapshot.hasVideoPlayerControls && (snapshot.hasGraphicPostMarkers || snapshot.hasOverlaySheetOpen))
                    )

            val isVideoPlayingNow = try {
                val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                am?.isMusicActive == true
            } catch (_: Throwable) {
                false
            }

            // 只有明确非图文帖子、非长视频详情，且具备真实视频播放信号时，才判为竖屏短视频流！
            val isStoryOrVerticalStream = !hasLongVideoTabs && !isExplicitGraphicPost && (
                snapshot.hasStoryResourceId ||
                    snapshot.hasFullscreenVideoPlayControl ||
                    snapshot.hasVideoPlayerControls ||
                    (isBiliComposeVertex && snapshot.hasFullscreenVerticalPager && (snapshot.hasRightSideActionStack || isVideoPlayingNow))
                )
            // 若在 B站普通长视频页选中了「评论」Tab 或展开了评论抽屉，标记为评论浏览态，绝不因刷评论误触帷幕
            val commentSheetOrTabActive = snapshot.hasOverlaySheetOpen || snapshot.isBiliCommentTabSelected
            val fp = if (isStoryOrVerticalStream) {
                snapshot.buildVideoFingerprint()
            } else {
                snapshot.buildUpperVideoFingerprint()
            }
            return if (isStoryOrVerticalStream) {
                DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "B站竖屏短视频流",
                    debugReason = "Bili vertical/story player ($activityClassName)",
                    videoFingerprint = fp,
                    hasOverlaySheetOpen = commentSheetOrTabActive,
                )
            } else {
                DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SINGLE_CONTENT,
                    surfaceLabel = if (isExplicitGraphicPost) "B站图文动态" else "B站单条视频",
                    debugReason = if (isExplicitGraphicPost) "Bili graphic post ($activityClassName)" else "Bili normal long-form video (2A safe)",
                    videoFingerprint = fp,
                    hasOverlaySheetOpen = commentSheetOrTabActive,
                )
            }
        }

        // 严格只采信贴近屏幕底部的真实底栏 Tab（bounds.bottom >= 0.91*screenH），彻底过滤悬浮的“回到顶部”按钮！
        val bottomTabs = snapshot.bottomItems.filter { item ->
            item.label in BILI_BOTTOM_LABELS && item.bounds.bottom >= (screenH * 0.91f).toInt()
        }
        if (bottomTabs.size < 2) {
            val isFallbackGraphicPost = !snapshot.hasStoryResourceId &&
                !snapshot.hasFullscreenVideoPlayControl &&
                (snapshot.hasGraphicBottomCommentBar || snapshot.hasGraphicTopShareBar || snapshot.hasGraphicPostMarkers)
            if (isFallbackGraphicPost) {
                return DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SINGLE_CONTENT,
                    surfaceLabel = "B站图文动态",
                    debugReason = "Bili graphic post via tree fallback",
                    videoFingerprint = snapshot.buildUpperVideoFingerprint(),
                    hasOverlaySheetOpen = snapshot.hasOverlaySheetOpen,
                )
            }
            if (snapshot.hasFullscreenVerticalPager &&
                (snapshot.hasStoryResourceId || snapshot.hasFullscreenVideoPlayControl || snapshot.hasVideoPlayerControls || snapshot.hasRightSideActionStack)
            ) {
                return DetectionResult(
                    appKey = APP_KEY_BILI,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "B站竖屏短视频流",
                    debugReason = "Bili story detected via tree",
                    videoFingerprint = snapshot.buildVideoFingerprint(),
                    hasOverlaySheetOpen = snapshot.hasOverlaySheetOpen,
                )
            }
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili no bottom nav")
        }

        val nonHomeSelected = bottomTabs.any { it.label !in BILI_BOTTOM_HOME_LABELS && it.selected }
        if (nonHomeSelected) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili non-home bottom tab")
        }
        val homeTab = bottomTabs.firstOrNull { it.label in BILI_BOTTOM_HOME_LABELS }
        val isHomeSelected = homeTab?.selected == true ||
            (homeTab != null && bottomTabs.none { it.selected } && lowerCls.contains("main"))
        if (!isHomeSelected) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili home not selected")
        }

        // 顶部 Tab 行严格限定在屏幕上方 20% 内（绝不把下方“13 跳过”广告条算进顶栏！）
        val topTabs = snapshot.topItems.filter {
            it.bounds.top < (screenH * 0.18f).toInt() &&
                (it.label in BILI_TOP_FEED_LABELS || it.label in BILI_TOP_SAFE_LABELS)
        }
        val selectedRecTab = topTabs.firstOrNull { it.label in BILI_TOP_FEED_LABELS && it.selected }
        val selectedSafeTab = topTabs.firstOrNull { it.label in BILI_TOP_SAFE_LABELS && it.selected }

        if (selectedSafeTab != null && selectedRecTab == null) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili safe top tab: ${selectedSafeTab.label}")
        }

        val hasAnyRecTabVisible = topTabs.any { it.label in BILI_TOP_FEED_LABELS }
        val shouldShieldFeed = selectedRecTab != null ||
            (hasAnyRecTabVisible && selectedSafeTab == null)

        if (!shouldShieldFeed) {
            return DetectionResult(APP_KEY_BILI, SurfaceType.SAFE, debugReason = "Bili no rec tab active")
        }

        // 直接使用顶栏 Tab 容器真实下沿 & 底栏导航容器真实上沿，完全不受“跳过”广告条和“回到顶部”浮窗影响！
        val topHeaderBottom = computeBiliTopTabBarBottom(context, topTabs, screenW, screenH)
        val bottomBarTop = computeBottomNavContainerTop(
            context = context,
            bottomTabs = bottomTabs,
            screenW = screenW,
            screenH = screenH,
            extraInsetDp = 7,
        )
        val bounds = computeFlushPartialBounds(
            context = context,
            screenW = screenW,
            screenH = screenH,
            topEdgeY = topHeaderBottom - 2,
            bottomEdgeY = bottomBarTop,
            minTopRatio = 0.12f,
            maxTopRatio = 0.21f,
        )

        val tabName = selectedRecTab?.label ?: "推荐"
        return DetectionResult(
            appKey = APP_KEY_BILI,
            surface = SurfaceType.HOME_FEED,
            bounds = bounds,
            pauseAudio = false,
            surfaceLabel = "B站首页 · $tabName",
            debugReason = "Bili home ($tabName) bounds=$bounds",
        )
    }

    // ==================== 3. 小红书（精确容器分割线，消除上下漏缝） ====================

    private fun inspectXiaohongshu(
        context: Context,
        activityClassName: String,
        root: AccessibilityNodeInfo?,
    ): DetectionResult {
        val lowerCls = activityClassName.lowercase(Locale.US)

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
            val (screenW, screenH) = getScreenSize(context)
            val snap = if (root != null) scanTree(root, screenW, screenH) else null
            return DetectionResult(
                appKey = APP_KEY_XHS,
                surface = SurfaceType.SHORT_VIDEO,
                pauseAudio = true,
                surfaceLabel = "小红书全屏短视频流",
                debugReason = "XHS short-video activity: $activityClassName",
                videoFingerprint = snap?.buildVideoFingerprint().orEmpty(),
                hasOverlaySheetOpen = snap?.hasOverlaySheetOpen == true,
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

        // 小红书 9.58+ 严格区分两类详情 Activity：
        // 1. com.xingin.matrix.notedetail.NoteDetailActivity -> 纯单篇图文笔记（永远为 SINGLE_CONTENT，任意快滑绝不触发拦截！）
        // 2. com.xingin.matrix.detail.activity.DetailFeedActivity（xhsdiscover://video_feed）-> 竖屏短视频下滑流（SHORT_VIDEO）
        val isXhsGraphicNoteActivity = lowerCls.contains("notedetail") || lowerCls.contains("noteactivity")
        if (isXhsGraphicNoteActivity) {
            return DetectionResult(
                appKey = APP_KEY_XHS,
                surface = SurfaceType.SINGLE_CONTENT,
                surfaceLabel = "小红书图文笔记",
                debugReason = "XHS graphic note ($activityClassName)",
                videoFingerprint = snapshot.buildUpperVideoFingerprint(),
                hasOverlaySheetOpen = snapshot.hasOverlaySheetOpen,
            )
        }

        val isXhsVideoFeedActivity = lowerCls.contains("detailfeed")
        val isDetailActivity = isXhsVideoFeedActivity || lowerCls.contains("matrixnote")

        if (isDetailActivity) {
            val isVerticalVideoFeed = isXhsVideoFeedActivity ||
                snapshot.hasVideoFeedResourceId ||
                (snapshot.hasFullscreenVerticalPager && snapshot.hasFullscreenVideoPlayControl)
            val fp = snapshot.buildVideoFingerprint()
            return if (isVerticalVideoFeed) {
                DetectionResult(
                    appKey = APP_KEY_XHS,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "小红书竖屏短视频流",
                    debugReason = "XHS vertical video feed ($activityClassName)",
                    videoFingerprint = fp,
                    hasOverlaySheetOpen = snapshot.hasOverlaySheetOpen,
                )
            } else {
                DetectionResult(
                    appKey = APP_KEY_XHS,
                    surface = SurfaceType.SINGLE_CONTENT,
                    surfaceLabel = "小红书单篇笔记",
                    debugReason = "XHS single note detail (2A safe)",
                    videoFingerprint = fp,
                    hasOverlaySheetOpen = snapshot.hasOverlaySheetOpen,
                )
            }
        }

        val bottomTabs = snapshot.bottomItems.filter { item ->
            item.label in XHS_BOTTOM_LABELS && item.bounds.bottom >= (screenH * 0.91f).toInt()
        }
        if (bottomTabs.size < 2) {
            // 兜底：即使未抓到 Activity 类名变化（例如冷切回小红书直接停在视频流页），只要命中全屏滚动容器 + 全屏暂停/播放视频层，仍精准拦截！
            if (snapshot.hasFullscreenVerticalPager &&
                (snapshot.hasVideoFeedResourceId || snapshot.hasFullscreenVideoPlayControl)
            ) {
                return DetectionResult(
                    appKey = APP_KEY_XHS,
                    surface = SurfaceType.SHORT_VIDEO,
                    pauseAudio = true,
                    surfaceLabel = "小红书竖屏短视频流",
                    debugReason = "XHS video feed via fullscreen player tree",
                    videoFingerprint = snapshot.buildVideoFingerprint(),
                    hasOverlaySheetOpen = snapshot.hasOverlaySheetOpen,
                )
            }
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS no bottom nav")
        }

        val safeBottomSelected = bottomTabs.any { it.label in XHS_BOTTOM_SAFE_LABELS && it.selected }
        if (safeBottomSelected) {
            return DetectionResult(APP_KEY_XHS, SurfaceType.SAFE, debugReason = "XHS safe bottom tab")
        }

        val bottomBarTop = computeXhsBottomBarTop(
            context = context,
            bottomTabs = bottomTabs,
            screenW = screenW,
            screenH = screenH,
        )

        val videoBottomTab = bottomTabs.firstOrNull { (it.label == "热门" || it.label == "视频") && it.selected }
        if (videoBottomTab != null) {
            val topSafeY = getStatusBarHeightApprox(context) + dp(context, 44)
            val bounds = computeFlushPartialBounds(
                context = context,
                screenW = screenW,
                screenH = screenH,
                topEdgeY = topSafeY,
                bottomEdgeY = bottomBarTop,
                minTopRatio = 0.08f,
                maxTopRatio = 0.16f,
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

        val topPrimaryTabs = snapshot.topItems.filter {
            it.bounds.top < (screenH * 0.14f).toInt() &&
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

        // 直接贴合顶栏主容器底边线（紧贴“关注/发现/同城”下方分割线，0 缝隙）
        val primaryRowBottom = computeXhsTopHeaderBottom(context, topPrimaryTabs, screenW, screenH)
        val bounds = computeFlushPartialBounds(
            context = context,
            screenW = screenW,
            screenH = screenH,
            topEdgeY = primaryRowBottom,
            bottomEdgeY = bottomBarTop,
            minTopRatio = 0.08f,
            maxTopRatio = 0.15f,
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

    // ==================== 辅助扫描与像素级容器几何计算 ====================

    private val BILI_BOTTOM_HOME_LABELS = setOf("首页", "回到顶部", "刷新")
    private val BILI_BOTTOM_LABELS = setOf("首页", "回到顶部", "刷新", "关注", "动态", "会员购", "我的", "消息", "发布")
    private val BILI_TOP_FEED_LABELS = setOf("推荐", "热门", "直播", "精选")
    private val BILI_TOP_SAFE_LABELS = setOf("追番", "动画", "影视", "课堂", "关注", "新征程", "游戏", "知识")

    private val XHS_BOTTOM_LABELS = setOf("首页", "热门", "视频", "购物", "市集", "消息", "我", "我的")
    private val XHS_BOTTOM_SAFE_LABELS = setOf("购物", "市集", "消息", "我", "我的")

    private data class TabItem(
        val label: String,
        val bounds: Rect,
        val selected: Boolean,
        val barContainerBounds: Rect?,
    )

    private class TreeSnapshot {
        val topItems = mutableListOf<TabItem>()
        val bottomItems = mutableListOf<TabItem>()
        val allShortTexts = HashSet<String>()
        val identityTokens = LinkedHashSet<String>()
        val upperIdentityTokens = LinkedHashSet<String>()
        var hasFocusedEditText = false
        var hasStoryResourceId = false
        var hasVideoFeedResourceId = false
        var hasFullscreenVerticalPager = false
        var hasFullscreenVideoPlayControl = false
        var hasVideoPlayerControls = false
        var hasGraphicPostMarkers = false
        var hasGraphicBottomCommentBar = false
        var hasGraphicTopShareBar = false
        var hasTopNoteAuthorBar = false
        var hasOverlaySheetOpen = false
        var isBiliCommentTabSelected = false
        var rightEdgeActionCount = 0

        val hasRightSideActionStack: Boolean
            get() = rightEdgeActionCount >= 3

        fun anyTextMatches(label: String): Boolean = allShortTexts.contains(label)

        fun buildVideoFingerprint(): String {
            if (identityTokens.isEmpty()) return ""
            return identityTokens.take(6).joinToString("|")
        }

        fun buildUpperVideoFingerprint(): String {
            if (upperIdentityTokens.isEmpty()) return ""
            return upperIdentityTokens.take(5).joinToString("|")
        }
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
                    // 同时兼容原生 RecyclerView/ViewPager 与 Jetpack Compose VerticalPager（node.isScrollable）
                    val isScrollContainer = node.isScrollable ||
                        cls.contains("RecyclerView", ignoreCase = true) ||
                        cls.contains("ViewPager", ignoreCase = true)
                    if (isScrollContainer && rectW >= screenW * 0.85f && rectH >= screenH * 0.78f) {
                        snapshot.hasFullscreenVerticalPager = true
                    }

                    // 识别小红书/B站竖屏视频全屏播放层（例如小红书 DetailFeedActivity 内的全屏 content-desc="暂停"/"播放"）
                    if (rectW >= screenW * 0.80f &&
                        rectH >= screenH * 0.65f &&
                        (rawDesc == "暂停" || rawDesc == "播放" || rawDesc.contains("暂停播放") || rawDesc.contains("继续播放"))
                    ) {
                        snapshot.hasFullscreenVideoPlayControl = true
                    }

                    // 识别 B站竖屏/全屏视频播放器特有控件（弹幕/倍速/清屏/投屏/竖屏进度条等），图文动态帖子中绝不存在这些控件
                    if (rawText == "发弹幕" || rawText == "点我发弹幕" || rawText == "清屏" || rawText == "倍速" ||
                        rawText == "全屏观看" || rawText == "听视频" ||
                        rawDesc.contains("发弹幕") || rawDesc.contains("弹幕开关") ||
                        rawDesc.contains("清屏") || rawDesc.contains("倍速") ||
                        rawDesc.contains("投屏") || rawDesc.contains("全屏观看") ||
                        rawDesc == "暂停" || rawDesc == "播放"
                    ) {
                        snapshot.hasVideoPlayerControls = true
                    }

                    // 识别 B站图文动态 / 专栏帖子常驻固定栏特征（位于滚动列表外部，无论下滑多深都稳定存在）：
                    // 1. 底部常驻「点我发评论 / 写评论 / 发一条友善的评论」输入栏（竖屏短视频底栏为「点我发弹幕」）
                    if (tmpRect.top >= screenH * 0.88f &&
                        !rawText.contains("弹幕") &&
                        (
                            rawText == "点我发评论" ||
                                rawText.contains("发评论") ||
                                rawText.contains("写评论") ||
                                rawText.contains("友善的评论") ||
                                rawText.contains("善语结善缘")
                            )
                    ) {
                        snapshot.hasGraphicBottomCommentBar = true
                    }

                    // 2. 顶部导航栏右上角「转发」按钮（实机 bounds=[994,138][1148,306]，竖屏短视频的转发位于右下侧边栏）
                    if (tmpRect.top <= screenH * 0.16f &&
                        tmpRect.left >= screenW * 0.65f &&
                        rawDesc == "转发"
                    ) {
                        snapshot.hasGraphicTopShareBar = true
                    }

                    // 3. 正文内动态详情 / 专栏 / 编辑时间特征
                    if (rawText == "动态详情" || rawText == "图文" || rawText == "专栏" ||
                        rawText.startsWith("编辑于") || rawText.startsWith("发布于") ||
                        rawText.contains("人赞过") || rawText.contains("赞了") ||
                        rawDesc == "动态详情"
                    ) {
                        snapshot.hasGraphicPostMarkers = true
                    }

                    if (tmpRect.left >= screenW * 0.78f &&
                        tmpRect.top >= screenH * 0.35f &&
                        tmpRect.bottom <= screenH * 0.90f &&
                        rectW <= screenW * 0.24f &&
                        rectH <= screenH * 0.14f &&
                        (node.isClickable || rawDesc.contains("赞") || rawDesc.contains("评") || rawDesc.contains("收藏") || rawDesc.contains("分享"))
                    ) {
                        snapshot.rightEdgeActionCount += 1
                    }

                    if (tmpRect.top < screenH * 0.14f &&
                        rectW < screenW * 0.35f &&
                        (rawText == "关注" || rawDesc.contains("返回")) &&
                        resId.contains("note")
                    ) {
                        snapshot.hasTopNoteAuthorBar = true
                    }

                    // 检测评论区/分享抽屉是否展开（展开期间滚动评论区绝不误判为切换下一条视频！）
                    if (isCommentOrSheetMarker(rawText, rawDesc)) {
                        snapshot.hasOverlaySheetOpen = true
                    }

                    // 检测 B站视频详情页的「评论」Tab 是否处于选中态
                    if (rawText == "评论" &&
                        tmpRect.top in (screenH * 0.20f).toInt()..(screenH * 0.55f).toInt() &&
                        isNodeOrAncestorSelected(node, rawDesc)
                    ) {
                        snapshot.isBiliCommentTabSelected = true
                    }

                    // 采集视频身份指纹（作者名/标题/文案），用于精准判断“是否切换到了下一条视频”，免疫点赞/暂停/进度条变化
                    if (rawText.length in 3..80 &&
                        tmpRect.top >= (screenH * 0.12f).toInt() &&
                        tmpRect.bottom <= (screenH * 0.94f).toInt() &&
                        !isTransientVideoUiText(rawText)
                    ) {
                        val token = rawText.take(36)
                        snapshot.identityTokens.add(token)
                        if (tmpRect.bottom <= (screenH * 0.56f).toInt()) {
                            snapshot.upperIdentityTokens.add(token)
                        }
                    }

                    val label = normalizeShortLabel(rawText, rawDesc)
                    if (label.isNotEmpty()) {
                        snapshot.allShortTexts.add(label)
                        val selected = isNodeOrAncestorSelected(node, rawDesc)

                        if (tmpRect.top >= screenH * 0.82f && rectH <= screenH * 0.14f) {
                            val containerBounds = findEnclosingBarContainer(
                                node = node,
                                screenW = screenW,
                                screenH = screenH,
                                isBottomBar = true,
                            )
                            snapshot.bottomItems.add(
                                TabItem(label, Rect(tmpRect), selected, containerBounds),
                            )
                        } else if (tmpRect.top >= 0 && tmpRect.bottom <= screenH * 0.20f && rectH <= screenH * 0.10f) {
                            val containerBounds = findEnclosingBarContainer(
                                node = node,
                                screenW = screenW,
                                screenH = screenH,
                                isBottomBar = false,
                            )
                            snapshot.topItems.add(
                                TabItem(label, Rect(tmpRect), selected, containerBounds),
                            )
                        }
                    }
                }

                val childCount = node.childCount
                for (i in 0 until childCount) {
                    val child = node.getChild(i) ?: continue
                    queue.add(child)
                }
            } catch (_: Throwable) {
            }
        }

        return snapshot
    }

    /**
     * 沿着 Tab 文字节点向上回溯 1~4 层，精准定位整个顶部栏/底部导航栏的横向条状容器（宽 >= 65% 屏宽，高度合理）：
     * 这样读到的 `top`/`bottom` 正好落在分割线像素上，彻底消除因为读到内部 TextView 而产生的上下缝隙！
     */
    private fun findEnclosingBarContainer(
        node: AccessibilityNodeInfo,
        screenW: Int,
        screenH: Int,
        isBottomBar: Boolean,
    ): Rect? {
        var cur = try {
            node.parent
        } catch (_: Throwable) {
            null
        }
        var best: Rect? = null
        val r = Rect()
        var depth = 0
        while (cur != null && depth < 5) {
            try {
                cur.getBoundsInScreen(r)
                val w = r.width()
                val h = r.height()
                if (isBottomBar) {
                    if (w >= (screenW * 0.85f).toInt() &&
                        h in (screenH * 0.035f).toInt()..(screenH * 0.115f).toInt() &&
                        r.bottom >= (screenH * 0.94f).toInt() &&
                        r.top >= (screenH * 0.87f).toInt()
                    ) {
                        // 取最外层仍然符合底栏高度限制的容器（包含底栏顶部内边距与分割线）
                        best = Rect(r)
                    }
                } else {
                    if (w >= (screenW * 0.60f).toInt() &&
                        h in (screenH * 0.025f).toInt()..(screenH * 0.12f).toInt() &&
                        r.bottom <= (screenH * 0.19f).toInt()
                    ) {
                        best = Rect(r)
                    }
                }
                cur = cur.parent
            } catch (_: Throwable) {
                break
            }
            depth += 1
        }
        return best
    }

    private fun computeBiliTopTabBarBottom(
        context: Context,
        topTabs: List<TabItem>,
        screenW: Int,
        screenH: Int,
    ): Int {
        // 优先取顶栏 Tab 条容器的真实下沿（正好贴合“推荐”下方粉色滑块与白色分割线，绝不包含下方“跳过”广告！）
        val containerBottom = topTabs
            .mapNotNull { it.barContainerBounds }
            .filter { it.width() >= (screenW * 0.60f).toInt() && it.bottom <= (screenH * 0.185f).toInt() }
            .maxOfOrNull { it.bottom }
        if (containerBottom != null && containerBottom > (screenH * 0.11f).toInt()) {
            return containerBottom
        }
        val tabMaxBottom = topTabs.maxOfOrNull { it.bounds.bottom } ?: (screenH * 0.14f).toInt()
        // 回退时补足 Tab 文字下方粉色指示条与底边距（约 10dp），贴齐分割线
        return tabMaxBottom + dp(context, 10)
    }

    private fun computeXhsTopHeaderBottom(
        context: Context,
        primaryTabs: List<TabItem>,
        screenW: Int,
        screenH: Int,
    ): Int {
        val tabMaxBottom = primaryTabs.maxOfOrNull { it.bounds.bottom } ?: (screenH * 0.10f).toInt()
        // 至少保留“发现”文字下方 3dp（完整露出红色下划线），再紧贴顶栏分割线上移 4dp 消除顶部细缝
        val safeMinBelowUnderline = tabMaxBottom + dp(context, 3)
        val containerBottom = primaryTabs
            .mapNotNull { it.barContainerBounds }
            .filter { it.width() >= (screenW * 0.70f).toInt() && it.bottom <= (screenH * 0.135f).toInt() }
            .maxOfOrNull { it.bottom }
        if (containerBottom != null && containerBottom > (screenH * 0.075f).toInt()) {
            return (containerBottom - dp(context, 4)).coerceAtLeast(safeMinBelowUnderline)
        }
        return (tabMaxBottom + dp(context, 4)).coerceAtLeast(safeMinBelowUnderline)
    }

    /**
     * 小红书专用底栏贴齐算法：
     * 无论底栏节点拿到的是纯文字（y≈2716..2780）还是满高单元格（y≈2674..2832），
     * 它们的垂直中心 centerY 都稳定落在底栏正中（约 2750px），而纯黑底栏顶边位于 centerY 上方约 21dp，
     * 红「+」号位于 centerY 上方约 19dp，文字位于 centerY 上方约 10dp。
     * 直接锚定到 centerY - 19dp，即可稳定覆盖至纯黑底栏顶边内侧 ~4~6px，彻底消除白缝且绝不压「+」号与文字！
     */
    private fun computeXhsBottomBarTop(
        context: Context,
        bottomTabs: List<TabItem>,
        screenW: Int,
        screenH: Int,
    ): Int {
        val regularTabs = bottomTabs.filter { it.label != "发布" && it.label != "+" }
        val refTabs = if (regularTabs.isNotEmpty()) regularTabs else bottomTabs
        val avgCenterY = refTabs.map { it.bounds.centerY() }.average().toInt()
        // 基于底栏文字垂直中心向上退 20dp（560dpi 下约 70px），落入纯黑底栏顶边内侧 ~6px，0 缝隙且稳居「+」号与文字上方
        val centerAnchoredEdge = avgCenterY - dp(context, 20)

        val containerTop = bottomTabs
            .mapNotNull { it.barContainerBounds }
            .filter {
                it.width() >= (screenW * 0.85f).toInt() &&
                    it.bottom >= (screenH * 0.94f).toInt() &&
                    it.top >= (screenH * 0.88f).toInt()
            }
            .minOfOrNull { it.top }

        val candidate = if (containerTop != null) {
            maxOf(containerTop + dp(context, 9), centerAnchoredEdge)
        } else {
            centerAnchoredEdge
        }
        // 绝对安全下限：封顶于文字中心上方 19dp，绝不压到中间红色「+」号按钮或文字
        val absoluteSafeMax = avgCenterY - dp(context, 19)
        return candidate.coerceAtMost(absoluteSafeMax)
    }

    private fun isCommentOrSheetMarker(rawText: String, rawDesc: String): Boolean {
        if (rawText.contains("条评论") || rawText.contains("条回复")) return true
        if (rawText == "全部评论" ||
            rawText == "热门评论" ||
            rawText == "按热度" ||
            rawText == "按时间" ||
            rawText == "展开更多回复" ||
            rawText == "作者赞过" ||
            rawText == "作者回复过" ||
            rawText == "分享给" ||
            rawText == "分享至" ||
            rawText == "发送给朋友" ||
            rawText.startsWith("展开") && rawText.endsWith("条回复") ||
            rawText.startsWith("有爱评论") ||
            rawText.startsWith("善语结善缘") ||
            rawText.startsWith("爱评论的人") ||
            rawText.startsWith("回复 ") ||
            rawText.startsWith("回复@") ||
            rawText.contains("发一条友善的评论")
        ) {
            return true
        }
        if (rawDesc.contains("关闭评论") || rawDesc.contains("收起评论")) {
            return true
        }
        return false
    }

    private fun computeBottomNavContainerTop(
        context: Context,
        bottomTabs: List<TabItem>,
        screenW: Int,
        screenH: Int,
        extraInsetDp: Int = 7,
        allowTallTabTopFlush: Boolean = false,
    ): Int {
        // 排除中间凸起的“+/发布”按钮，取左右常规 Tab 节点作为安全下限，绝不遮挡底栏文字或图标
        val regularTabs = bottomTabs.filter { it.label != "发布" && it.label != "+" }
        val refTabs = if (regularTabs.isNotEmpty()) regularTabs else bottomTabs
        val minTabContentTop = refTabs.minOfOrNull { it.bounds.top } ?: (screenH - dp(context, 48))
        val minTabHeight = refTabs.minOfOrNull { it.bounds.height() } ?: 0

        // 小红书底栏的「首页/市集/消息/我」节点本身是满高 Tab 单元格（约 45dp 高、文字垂直居中，顶部有约 12dp 纯黑内边距）；
        // 若对其 top 再减 3dp 会导致底栏上方留出约 10px 细缝；允许贴齐单元格顶边 +3dp 即可 0 缝贴合纯黑底栏且远离文字！
        val safeMaxBottomEdge = if (allowTallTabTopFlush && minTabHeight >= dp(context, 30)) {
            minTabContentTop + dp(context, 3)
        } else {
            minTabContentTop - dp(context, 3)
        }

        // 底栏外层容器通常包含中间“+”号凸起或顶部阴影（高出可见底栏约 6~9dp），
        // 向下补偿 extraInsetDp 并严格封顶于 safeMaxBottomEdge，做到 0px 贴合底栏分割线且绝不压字
        val containerTop = bottomTabs
            .mapNotNull { it.barContainerBounds }
            .filter {
                it.width() >= (screenW * 0.85f).toInt() &&
                    it.bottom >= (screenH * 0.94f).toInt() &&
                    it.top >= (screenH * 0.88f).toInt()
            }
            .minOfOrNull { it.top }
        if (containerTop != null) {
            return (containerTop + dp(context, extraInsetDp)).coerceAtMost(safeMaxBottomEdge)
        }
        return safeMaxBottomEdge
    }

    private fun computeFlushPartialBounds(
        context: Context,
        screenW: Int,
        screenH: Int,
        topEdgeY: Int,
        bottomEdgeY: Int,
        minTopRatio: Float,
        maxTopRatio: Float,
    ): Rect {
        val minTop = maxOf(getStatusBarHeightApprox(context) + dp(context, 40), (screenH * minTopRatio).toInt())
        val maxTop = (screenH * maxTopRatio).toInt()
        val minBottom = (screenH * 0.85f).toInt()
        val maxBottom = screenH - dp(context, 36)

        val clampedTop = topEdgeY.coerceIn(minTop, maxTop)
        val clampedBottom = (bottomEdgeY + 2).coerceIn(minBottom, maxBottom)

        return if (clampedBottom - clampedTop >= (screenH * 0.45f).toInt()) {
            Rect(0, clampedTop, screenW, clampedBottom)
        } else {
            Rect(0, minTop, screenW, maxBottom)
        }
    }

    private val IGNORED_VIDEO_UI_TEXTS = setOf(
        "暂停", "播放", "关注", "已关注", "互相关注", "回关", "点赞", "收藏", "评论", "分享", "转发",
        "说点什么...", "发一条友善的评论", "发弹幕", "弹幕", "倍速", "清屏", "全屏", "投屏",
        "简介", "详情", "合集", "相关推荐", "展开", "收起", "全文", "原声", "作者", "置顶",
        "直播中", "广告", "跳过", "关闭", "取消", "确定", "发送", "回复", "热评", "最新",
    )

    private val TIME_OR_COUNT_REGEX =
        Regex("""^(\d{1,2}:\d{2}(:\d{2})?(\s*/\s*\d{1,2}:\d{2}(:\d{2})?)?|\d+(\.\d+)?[万千亿kKwWmM+]?|\d+%|\d+(\.\d+)?[xX倍])$""")

    private fun isTransientVideoUiText(text: String): Boolean {
        val trimmed = text.trim()
        if (trimmed.isEmpty() || trimmed in IGNORED_VIDEO_UI_TEXTS) return true
        if (TIME_OR_COUNT_REGEX.matches(trimmed)) return true
        if (trimmed.startsWith("说点什么") || trimmed.startsWith("发一条") || trimmed.startsWith("评论 ")) {
            return true
        }
        return false
    }

    private fun normalizeShortLabel(rawText: String, rawDesc: String): String {
        val candidate = when {
            rawText.isNotEmpty() && rawText.length <= 12 -> rawText
            rawDesc.isNotEmpty() && rawDesc.length <= 16 -> rawDesc
            else -> return ""
        }
        val clean = candidate
            .substringBefore('，')
            .substringBefore(',')
            .substringBefore(' ')
            .trim()
        return if (clean.length in 1..6) clean else ""
    }

    @Suppress("DEPRECATION")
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
