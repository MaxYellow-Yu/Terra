package com.terra.pioneer.focusguard

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.lang.ref.WeakReference
import java.util.concurrent.ConcurrentHashMap

/**
 * 《拓荒 / Terra》极速无障碍防干扰与防推荐流帷幕服务：
 *
 * 1. 专注防干扰：监听 TYPE_WINDOW_STATE_CHANGED，0ms 同步前台包名给 FocusGuardForegroundService，
 *    彻底解决华为 HarmonyOS / EMUI 锁屏冻结轮询问题；
 * 2. 防推荐流帷幕（仅对小红书 / B站 / 微信视频号生效，其他所有 App 零节点读取）：
 *    - 微信视频号：仅凭 Activity 类名 0ms 识别 `.plugin.finder.`，零聊天树遍历；
 *    - 小红书 / B站：按需读取当前窗口 Tab 与推荐流容器坐标，实现 100% 不透明精准局部遮蔽（搜索栏/底栏完全可点）
 *      及全屏竖屏短视频拦截；放行到期时支持无交互主动重判并触发 10 秒呼吸帷幕。
 */
class TerraGuardAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "TerraGuardA11y"
        private const val CONTENT_EVAL_THROTTLE_MS = 140L
        private const val COLOR_SAMPLE_COOLDOWN_MS = 4_000L

        @Volatile
        private var serviceRef: WeakReference<TerraGuardAccessibilityService>? = null

        @Volatile
        var isConnected: Boolean = false
            private set

        @Volatile
        var canReadWindowContent: Boolean = false
            private set

        @Volatile
        var lastEventPackage: String? = null
            private set

        @Volatile
        var lastEventElapsedMs: Long = 0L
            private set

        @Volatile
        var lastActivityClassName: String = ""
            private set

        fun isServiceEnabled(context: Context): Boolean {
            if (isConnected) return true
            return try {
                val expected = ComponentName(context, TerraGuardAccessibilityService::class.java)
                val enabledServices = Settings.Secure.getString(
                    context.contentResolver,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                ) ?: return false
                enabledServices
                    .split(':')
                    .mapNotNull { ComponentName.unflattenFromString(it.trim()) }
                    .any { it == expected }
            } catch (_: Throwable) {
                false
            }
        }

        /** 执行全局返回键（用于微信视频号「返回微信聊天」与竖屏短视频「收工退出」） */
        fun performBackAction(): Boolean {
            val svc = serviceRef?.get() ?: return false
            return try {
                svc.performGlobalAction(GLOBAL_ACTION_BACK)
            } catch (t: Throwable) {
                Log.w(TAG, "performBackAction failed", t)
                false
            }
        }

        /** 放行倒计时到期或配置变更时，即使无用户交互也主动立即重判当前前台页面 */
        fun requestImmediateReevaluation() {
            val svc = serviceRef?.get() ?: return
            svc.scheduleFeedEvaluation(immediate = true)
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val lastColorSampleMs = ConcurrentHashMap<String, Long>()
    private val burstEvalToken = Any()
    private var lastEvalScheduledElapsedMs: Long = 0L
    private var lastWindowsChangedEvalMs: Long = 0L

    @Volatile
    private var isColorSampleInFlight: Boolean = false

    @Volatile
    private var trackedPackage: String = ""

    @Volatile
    private var trackedActivityClass: String = ""

    private val evalRunnable = Runnable {
        evaluateCurrentFeedSurface()
    }

    private val screenOffReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    mainHandler.removeCallbacksAndMessages(burstEvalToken)
                    FeedCurtainManager.onScreenOff()
                }
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    // 华为/鸿蒙人脸与指纹解锁瞬间窗口层尚未解冻完毕，安排 4 点短脉冲复检跨过解锁过渡动画！
                    scheduleBurstReevaluation(longArrayOf(160L, 520L, 1_100L, 2_200L))
                }
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        serviceRef = WeakReference(this)
        isConnected = true
        try {
            val info = serviceInfo ?: AccessibilityServiceInfo()
            info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED or
                AccessibilityEvent.TYPE_WINDOWS_CHANGED or
                AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED or
                AccessibilityEvent.TYPE_VIEW_SELECTED or
                AccessibilityEvent.TYPE_VIEW_SCROLLED
            info.feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            info.notificationTimeout = 100L
            info.flags = AccessibilityServiceInfo.DEFAULT or
                AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS or
                AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
            serviceInfo = info
            canReadWindowContent = (info.capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_RETRIEVE_WINDOW_CONTENT) != 0
        } catch (t: Throwable) {
            Log.w(TAG, "configure serviceInfo warning", t)
            canReadWindowContent = true
        }

        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenOffReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(screenOffReceiver, filter)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "register screen receiver warning", t)
        }

        // 重启开机或系统重新绑定无障碍后，主动巡检一次当前顶层窗口，确保 0 手动干预即刻恢复生效
        scheduleBurstReevaluation(longArrayOf(400L, 1_500L))
        Log.i(TAG, "TerraGuardAccessibilityService connected (canReadWindowContent=$canReadWindowContent)")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return

        // 窗口栈增删变化（如截屏预览消失、多任务收起露回原 App、锁屏层撤掉）：
        // 即使底层小红书/B站画面完全静止不发任何事件，也会立即触发真实顶层窗口复检！
        if (event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
            handleWindowsChanged()
            return
        }

        val pkg = event.packageName?.toString()?.trim().orEmpty()
        if (pkg.isEmpty()) return

        // 严禁把 Terra 自身的悬浮窗（呼吸遮罩 / 推荐流帷幕）当成前台切换事件，避免闪烁死循环！
        if (pkg == applicationContext.packageName) {
            return
        }

        // 过滤输入法、系统通知栏、截屏录屏浮窗、权限弹窗、管家进程等瞬态系统覆层：
        // 绝不清除 trackedPackage，同时预约一次轻量补检确保浮窗消失后帷幕自动恢复
        if (FocusGuardForegroundService.isTransientOverlayOrIme(pkg)) {
            if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
                FeedCurtainManager.isAnyEnabled(applicationContext)
            ) {
                scheduleBurstReevaluation(longArrayOf(650L, 1_600L))
            }
            return
        }

        when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> handleWindowStateChanged(event, pkg)
            AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED,
            AccessibilityEvent.TYPE_VIEW_SELECTED,
            -> handleContentOrSelectionChanged(pkg)
            AccessibilityEvent.TYPE_VIEW_SCROLLED -> handleViewScrolled(event, pkg)
        }
    }

    private fun handleWindowsChanged() {
        if (!FeedCurtainManager.isAnyEnabled(applicationContext)) return
        val now = SystemClock.elapsedRealtime()
        if ((now - lastWindowsChangedEvalMs) < 180L) return
        lastWindowsChangedEvalMs = now
        scheduleFeedEvaluation(immediate = false, delayOverrideMs = 120L)
    }

    private fun scheduleBurstReevaluation(delaysMs: LongArray) {
        mainHandler.removeCallbacksAndMessages(burstEvalToken)
        val baseUptime = SystemClock.uptimeMillis()
        for (delay in delaysMs) {
            mainHandler.postAtTime(
                { evaluateCurrentFeedSurface() },
                burstEvalToken,
                baseUptime + delay,
            )
        }
    }

    private fun handleWindowStateChanged(event: AccessibilityEvent, pkg: String) {
        val cls = event.className?.toString().orEmpty()

        // 过滤华为/鸿蒙桌面文件夹收起瞬态事件
        if (FocusGuardForegroundService.isLauncherPackage(pkg)) {
            val isTransientLauncherView =
                cls.startsWith("android.widget.") ||
                    cls.startsWith("android.view.") ||
                    cls.contains("Popup", ignoreCase = true) ||
                    cls.contains("Dialog", ignoreCase = true) ||
                    cls.contains("Folder", ignoreCase = true)
            val isRealHomeActivity =
                cls.contains("Launcher", ignoreCase = true) ||
                    cls.contains("Home", ignoreCase = true) ||
                    cls.contains("SceneBoard", ignoreCase = true)
            if (isTransientLauncherView || (!event.isFullScreen && !isRealHomeActivity)) {
                return
            }
        }

        val nowElapsed = SystemClock.elapsedRealtime()
        lastEventPackage = pkg
        lastEventElapsedMs = nowElapsed

        // 1. 保持原有专注防干扰 0ms 包名事件逻辑完全一致
        FocusGuardForegroundService.onRealtimePackageEvent(applicationContext, pkg)

        // 2. 更新当前前台追踪状态（过滤非 Activity 的轻量 View 类名，避免冲掉真实 Activity）
        val isLikelyActivityClass = cls.isNotEmpty() &&
            !cls.startsWith("android.widget.") &&
            !cls.startsWith("android.view.") &&
            !cls.startsWith("androidx.") &&
            !cls.contains("PopupWindow", ignoreCase = true) &&
            !cls.contains("Toast", ignoreCase = true)

        if (pkg != trackedPackage) {
            trackedPackage = pkg
            trackedActivityClass = if (isLikelyActivityClass) cls else ""
        } else if (isLikelyActivityClass) {
            trackedActivityClass = cls
        }
        lastActivityClassName = trackedActivityClass

        // 3. 若切离三大目标 App，立刻撤掉防推荐流帷幕
        if (!FeedCurtainDetector.isTargetPackage(pkg) || !FeedCurtainManager.isPackageEnabled(applicationContext, pkg)) {
            mainHandler.removeCallbacks(evalRunnable)
            FeedCurtainManager.onLeftTargetApps(pkg)
            return
        }

        // 4. 微信视频号仅凭 Activity 类名即可 0ms 判定；小红书/B站延迟 40ms 等窗口首帧稳定后判定
        if (pkg == FeedCurtainDetector.PKG_WECHAT) {
            val result = FeedCurtainDetector.inspect(applicationContext, pkg, trackedActivityClass, null)
            FeedCurtainManager.onDetectionResult(applicationContext, result)
        } else {
            scheduleFeedEvaluation(immediate = false, delayOverrideMs = 40L)
        }
    }

    private fun handleContentOrSelectionChanged(pkg: String) {
        // 严格只对已启用的小红书 / B站进行轻量防抖布局检测（微信聊天与所有其他 App 零遍历！）
        if (pkg != FeedCurtainDetector.PKG_XHS && pkg != FeedCurtainDetector.PKG_BILI) {
            return
        }
        if (!FeedCurtainManager.isPackageEnabled(applicationContext, pkg)) {
            return
        }
        if (trackedPackage != pkg) {
            trackedPackage = pkg
        }
        scheduleFeedEvaluation(immediate = false)
    }

    private fun handleViewScrolled(event: AccessibilityEvent, pkg: String) {
        if (pkg != FeedCurtainDetector.PKG_XHS && pkg != FeedCurtainDetector.PKG_BILI) {
            return
        }
        if (!FeedCurtainManager.isPackageEnabled(applicationContext, pkg)) {
            return
        }
        val cls = event.className?.toString().orEmpty()
        val isViewPager = cls.contains("ViewPager", ignoreCase = true)
        val isRecyclerView = cls.contains("RecyclerView", ignoreCase = true)
        // 兼容 Jetpack Compose VerticalPager（如 B站 kntr.common.compose.launcher.VertexActivity，类名为 android.view.View / ViewGroup）
        val isComposeScrollable = cls.startsWith("android.view.View")

        if (isViewPager || isRecyclerView || isComposeScrollable) {
            val dm = resources.displayMetrics
            val screenW = dm.widthPixels.coerceAtLeast(720)
            val screenH = dm.heightPixels.coerceAtLeast(1280)
            var isFullscreenScroll = false
            try {
                val src = event.source
                if (src != null) {
                    val r = Rect()
                    src.getBoundsInScreen(r)
                    // 关键防评论误触：真正的全屏竖屏视频翻页容器一定从屏幕最顶端开始（top <= 8%）且占满全屏高度（>= 85%）；
                    // 无论评论区抽屉拉得多高，评论列表的 top 都在屏幕 15%~35% 以下，绝不会命中！
                    isFullscreenScroll = r.top <= (screenH * 0.08f).toInt() &&
                        r.width() >= (screenW * 0.85f).toInt() &&
                        r.height() >= (screenH * 0.85f).toInt()
                }
            } catch (_: Throwable) {
            }

            if (isFullscreenScroll) {
                val deltaX = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    event.scrollDeltaX
                } else {
                    0
                }
                val deltaY = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    event.scrollDeltaY
                } else {
                    0
                }
                // 过滤纯横向滑动（例如图文笔记顶部左右划图），仅响应竖向切下一条视频
                if (kotlin.math.abs(deltaX) > 24 && kotlin.math.abs(deltaX) > kotlin.math.abs(deltaY)) {
                    return
                }
                FeedCurtainManager.onFullscreenVideoScrolled(
                    context = applicationContext,
                    pkg = pkg,
                    fromIndex = event.fromIndex,
                    isViewPager = isViewPager,
                    scrollY = event.scrollY,
                    scrollDeltaY = deltaY,
                    screenH = screenH,
                )
            }
        }
        scheduleFeedEvaluation(immediate = false)
    }

    private fun scheduleFeedEvaluation(immediate: Boolean, delayOverrideMs: Long? = null) {
        val now = SystemClock.elapsedRealtime()
        if (immediate) {
            mainHandler.removeCallbacks(evalRunnable)
            lastEvalScheduledElapsedMs = now
            mainHandler.post(evalRunnable)
            return
        }
        val delay = delayOverrideMs ?: CONTENT_EVAL_THROTTLE_MS
        if ((now - lastEvalScheduledElapsedMs) < delay && delayOverrideMs == null) {
            return
        }
        lastEvalScheduledElapsedMs = now
        mainHandler.removeCallbacks(evalRunnable)
        mainHandler.postDelayed(evalRunnable, delay)
    }

    private fun isDeviceLockedOrScreenOff(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && !pm.isInteractive) return true
        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        return km?.isKeyguardLocked == true
    }

    /**
     * 实时反查屏幕上最顶层的真实应用窗口（TYPE_APPLICATION），彻底摆脱对过期 trackedPackage 的依赖：
     * 解决截屏浮窗消失、多任务切回原 App、锁屏解锁或重启开机后画面静止不发事件导致帷幕无法唤起的核心问题！
     */
    private fun resolveTopApplicationWindow(): Pair<String, AccessibilityNodeInfo?> {
        val selfPkg = applicationContext.packageName
        var bestPkg = ""
        var bestRoot: AccessibilityNodeInfo? = null
        var bestScore = Int.MIN_VALUE

        try {
            val winList = windows
            if (!winList.isNullOrEmpty()) {
                for (w in winList) {
                    if (w.type != AccessibilityWindowInfo.TYPE_APPLICATION) continue
                    val root = w.root ?: continue
                    val wPkg = root.packageName?.toString()?.trim().orEmpty()
                    if (wPkg.isEmpty() || wPkg == selfPkg) continue
                    if (FocusGuardForegroundService.isTransientOverlayOrIme(wPkg)) continue

                    // 层级越高、带焦点或激活态的应用窗口得分越高
                    val score = w.layer * 10 +
                        (if (w.isFocused) 1000 else 0) +
                        (if (w.isActive) 500 else 0)
                    if (score > bestScore) {
                        bestScore = score
                        bestPkg = wPkg
                        bestRoot = root
                    }
                }
            }
        } catch (_: Throwable) {
        }

        if (bestPkg.isNotEmpty()) {
            return Pair(bestPkg, bestRoot)
        }

        // 回退读取 rootInActiveWindow
        try {
            val active = rootInActiveWindow
            val aPkg = active?.packageName?.toString()?.trim().orEmpty()
            if (aPkg.isNotEmpty() && aPkg != selfPkg && !FocusGuardForegroundService.isTransientOverlayOrIme(aPkg)) {
                return Pair(aPkg, active)
            }
        } catch (_: Throwable) {
        }

        return Pair(trackedPackage, null)
    }

    private fun evaluateCurrentFeedSurface() {
        if (isDeviceLockedOrScreenOff()) {
            FeedCurtainManager.onScreenOff()
            return
        }

        val (resolvedPkg, resolvedRoot) = resolveTopApplicationWindow()
        val pkg = resolvedPkg.ifEmpty { trackedPackage }
        if (pkg.isEmpty() || !FeedCurtainDetector.isTargetPackage(pkg)) {
            if (pkg.isNotEmpty() && pkg != trackedPackage) {
                trackedPackage = pkg
                trackedActivityClass = ""
            }
            FeedCurtainManager.onLeftTargetApps(pkg.ifBlank { null })
            return
        }

        // 若实时窗口反查发现已回到目标 App（如多任务热切回/解锁/重启），自动同步包名并补回丢失的 Activity 类名
        val pkgSwitched = pkg != trackedPackage
        if (pkgSwitched) {
            trackedPackage = pkg
            trackedActivityClass = ""
        }
        if (trackedActivityClass.isEmpty()) {
            val recoveredCls = FocusGuardForegroundService.resolveLatestActivityClassForPackage(
                applicationContext,
                pkg,
            )
            if (recoveredCls.isNotEmpty()) {
                trackedActivityClass = recoveredCls
                lastActivityClassName = recoveredCls
            }
        }

        if (!FeedCurtainManager.isPackageEnabled(applicationContext, pkg)) {
            FeedCurtainManager.onLeftTargetApps(pkg)
            return
        }

        if (pkg == FeedCurtainDetector.PKG_WECHAT) {
            val result = FeedCurtainDetector.inspect(applicationContext, pkg, trackedActivityClass, null)
            FeedCurtainManager.onDetectionResult(applicationContext, result)
            return
        }

        val root = resolvedRoot ?: findTargetRootNode(pkg)
        if (root != null) {
            canReadWindowContent = true
        }
        try {
            val result = FeedCurtainDetector.inspect(applicationContext, pkg, trackedActivityClass, root)
            FeedCurtainManager.onDetectionResult(applicationContext, result)
            if (result.surface == FeedCurtainDetector.SurfaceType.HOME_FEED && result.bounds != null) {
                sampleAppHeaderColorIfNeeded(result.appKey, result.bounds.top)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "evaluateCurrentFeedSurface error for $pkg", t)
        }
    }

    /**
     * 轻量实时采样宿主 App 顶栏背景色（Android 11+ takeScreenshot）：
     * 仅读取顶栏分割线上方约 4dp 处的 7 个水平采样点的中位数 RGB，
     * 避开文字、红点与图标，使推荐流帷幕与宿主 App 浅色/深色主题 100% 无缝融为一体。
     */
    private fun sampleAppHeaderColorIfNeeded(appKey: String, headerBottomY: Int) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
        if (headerBottomY <= 20) return
        val now = SystemClock.elapsedRealtime()
        val last = lastColorSampleMs[appKey] ?: 0L
        if (isColorSampleInFlight || (now - last) < COLOR_SAMPLE_COOLDOWN_MS) return

        isColorSampleInFlight = true
        lastColorSampleMs[appKey] = now

        try {
            takeScreenshot(
                Display.DEFAULT_DISPLAY,
                mainExecutor,
                object : TakeScreenshotCallback {
                    override fun onSuccess(screenshot: ScreenshotResult) {
                        var hwBmp: Bitmap? = null
                        var swBmp: Bitmap? = null
                        val hb = screenshot.hardwareBuffer
                        try {
                            hwBmp = Bitmap.wrapHardwareBuffer(hb, screenshot.colorSpace) ?: return
                            swBmp = hwBmp.copy(Bitmap.Config.ARGB_8888, false) ?: return
                            val w = swBmp.width
                            val h = swBmp.height
                            if (w < 32 || h < 64) return

                            val padPx = TypedValue.applyDimension(
                                TypedValue.COMPLEX_UNIT_DIP,
                                4f,
                                resources.displayMetrics,
                            ).toInt().coerceAtLeast(6)
                            val sampleY = (headerBottomY - padPx).coerceIn(8, h - 8)
                            val xFracs = floatArrayOf(0.03f, 0.08f, 0.16f, 0.50f, 0.84f, 0.92f, 0.97f)
                            val reds = IntArray(xFracs.size)
                            val greens = IntArray(xFracs.size)
                            val blues = IntArray(xFracs.size)
                            for (i in xFracs.indices) {
                                val sx = (w * xFracs[i]).toInt().coerceIn(2, w - 3)
                                val px = swBmp.getPixel(sx, sampleY)
                                reds[i] = Color.red(px)
                                greens[i] = Color.green(px)
                                blues[i] = Color.blue(px)
                            }
                            reds.sort()
                            greens.sort()
                            blues.sort()
                            val mid = xFracs.size / 2
                            val sampled = Color.rgb(reds[mid], greens[mid], blues[mid])
                            FeedCurtainManager.onSampledAppBackgroundColor(
                                applicationContext,
                                appKey,
                                sampled,
                            )
                        } catch (t: Throwable) {
                            Log.w(TAG, "sampleAppHeaderColor parse error", t)
                        } finally {
                            try {
                                swBmp?.recycle()
                            } catch (_: Throwable) {
                            }
                            try {
                                hwBmp?.recycle()
                            } catch (_: Throwable) {
                            }
                            try {
                                hb.close()
                            } catch (_: Throwable) {
                            }
                            isColorSampleInFlight = false
                        }
                    }

                    override fun onFailure(errorCode: Int) {
                        isColorSampleInFlight = false
                        Log.d(TAG, "takeScreenshot unavailable (code=$errorCode), using fallback theme")
                    }
                },
            )
        } catch (t: Throwable) {
            isColorSampleInFlight = false
            Log.w(TAG, "sampleAppHeaderColor invoke error", t)
        }
    }

    /**
     * 当局部帷幕悬浮窗盖在屏幕上时，rootInActiveWindow 有时会指向悬浮窗自身或返回 null，
     * 因此优先在 windows 列表中精确定位目标 App（小红书/B站）的 APPLICATION 窗口根节点！
     */
    private fun findTargetRootNode(targetPkg: String): AccessibilityNodeInfo? {
        try {
            val active = rootInActiveWindow
            if (active != null && active.packageName?.toString() == targetPkg) {
                return active
            }
        } catch (_: Throwable) {
        }
        try {
            val winList = windows
            if (!winList.isNullOrEmpty()) {
                for (w in winList) {
                    val r = w.root ?: continue
                    if (r.packageName?.toString() == targetPkg) {
                        return r
                    }
                }
            }
        } catch (_: Throwable) {
        }
        return null
    }

    override fun onInterrupt() {
        // 不朗读/不播报任何反馈
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        try {
            unregisterReceiver(screenOffReceiver)
        } catch (_: Throwable) {
        }
        FeedCurtainManager.onLeftTargetApps(null)
        if (serviceRef?.get() === this) {
            serviceRef = null
        }
        isConnected = false
        canReadWindowContent = false
        Log.i(TAG, "TerraGuardAccessibilityService destroyed")
        super.onDestroy()
    }
}
