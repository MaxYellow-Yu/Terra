package com.terra.pioneer.focusguard

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.lang.ref.WeakReference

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
    private var lastEvalScheduledElapsedMs: Long = 0L

    @Volatile
    private var trackedPackage: String = ""

    @Volatile
    private var trackedActivityClass: String = ""

    private val evalRunnable = Runnable {
        evaluateCurrentFeedSurface()
    }

    private val screenOffReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_SCREEN_OFF) {
                FeedCurtainManager.onScreenOff()
            } else if (intent?.action == Intent.ACTION_USER_PRESENT) {
                scheduleFeedEvaluation(immediate = false)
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

        Log.i(TAG, "TerraGuardAccessibilityService connected (canReadWindowContent=$canReadWindowContent)")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString()?.trim().orEmpty()
        if (pkg.isEmpty()) return

        // 严禁把 Terra 自身的悬浮窗（呼吸遮罩 / 推荐流帷幕）当成前台切换事件，避免闪烁死循环！
        if (pkg == applicationContext.packageName) {
            return
        }

        // 过滤输入法、系统通知栏、权限弹窗、管家进程等瞬态系统覆层
        if (FocusGuardForegroundService.isTransientOverlayOrIme(pkg)) {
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
        // 2A 策略：若在视频/笔记详情页中触发 ViewPager 切页滚动，通知 FeedCurtainManager 检查是否放行已到期
        if (cls.contains("ViewPager", ignoreCase = true)) {
            FeedCurtainManager.onVerticalSwipeInContent(applicationContext, pkg)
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

    private fun evaluateCurrentFeedSurface() {
        val pkg = trackedPackage
        if (pkg.isEmpty() || !FeedCurtainDetector.isTargetPackage(pkg)) {
            FeedCurtainManager.onLeftTargetApps(pkg.ifBlank { null })
            return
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

        val root = findTargetRootNode(pkg)
        if (root != null) {
            canReadWindowContent = true
        }
        try {
            val result = FeedCurtainDetector.inspect(applicationContext, pkg, trackedActivityClass, root)
            FeedCurtainManager.onDetectionResult(applicationContext, result)
        } catch (t: Throwable) {
            Log.w(TAG, "evaluateCurrentFeedSurface error for $pkg", t)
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
