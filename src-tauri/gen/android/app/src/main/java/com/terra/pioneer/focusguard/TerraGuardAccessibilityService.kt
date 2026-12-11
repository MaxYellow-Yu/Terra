package com.terra.pioneer.focusguard

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent

/**
 * 《拓荒 / Terra》轻量无障碍极速防干扰服务（仅监听 TYPE_WINDOW_STATE_CHANGED，不读取任何屏幕内容）：
 *
 * 解决华为 HarmonyOS / EMUI 等系统在锁屏后冻结后台轮询进程导致「打开 QQ/B站 不触发防干扰」的核心痛点：
 * 1. 由系统 system_server 直接绑定并实时推送前台窗口包名变更（0 延迟、免轮询、免后台冻结）；
 * 2. 切回 Terra 或桌面瞬间立即同步给护航服务，自动撤掉悬浮窗并避免 UsageStats 延迟造成误弹；
 * 3. 未开启此权限时，FocusGuardForegroundService 仍会使用增强版 UsageStats 兜底工作。
 */
class TerraGuardAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "TerraGuardA11y"

        @Volatile
        var isConnected: Boolean = false
            private set

        @Volatile
        var lastEventPackage: String? = null
            private set

        @Volatile
        var lastEventElapsedMs: Long = 0L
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
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        isConnected = true
        try {
            serviceInfo = (serviceInfo ?: AccessibilityServiceInfo()).apply {
                eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
                notificationTimeout = 80L
                flags = AccessibilityServiceInfo.DEFAULT
            }
        } catch (t: Throwable) {
            Log.w(TAG, "configure serviceInfo warning", t)
        }
        Log.i(TAG, "TerraGuardAccessibilityService connected")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null || event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            return
        }
        val pkg = event.packageName?.toString()?.trim().orEmpty()
        if (pkg.isEmpty()) return

        // 关键修复：绝对不要把 Terra 自身的悬浮窗（TYPE_APPLICATION_OVERLAY）当成「用户切回 Terra」来关闭遮罩！
        // 真正切回 Terra 主界面会由 MainActivity.onResume() 进程内同步通知 onTerraForegroundChanged(true)，
        // 若这里把自身悬浮窗的 TYPE_WINDOW_STATE_CHANGED 转发出去，会导致 遮罩弹出→自撤→微信重弹→自撤 的高频闪烁死循环！
        if (pkg == applicationContext.packageName) {
            return
        }

        // 过滤输入法、系统通知栏、悬浮窗自身、锁屏等瞬态窗口，避免覆盖真实前台应用
        if (FocusGuardForegroundService.isTransientOverlayOrIme(pkg)) {
            return
        }

        val cls = event.className?.toString().orEmpty()
        // 关键修复：从华为/鸿蒙桌面（或桌面文件夹）点开 QQ/微信 后约 0.8~1.3 秒，
        // 桌面常常会延迟补发一条非全屏的文件夹收起/动画窗口事件（如 FrameLayout/PopupWindow），
        // 若当成「用户按 Home 回到桌面」就会导致遮罩 1 秒后消失、随后 QQ 渲染完又重新弹出！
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

        val nowElapsed = android.os.SystemClock.elapsedRealtime()
        lastEventPackage = pkg
        lastEventElapsedMs = nowElapsed

        FocusGuardForegroundService.onRealtimePackageEvent(applicationContext, pkg)
    }

    override fun onInterrupt() {
        // 不朗读/不播报任何反馈，无需中断逻辑
    }

    override fun onDestroy() {
        isConnected = false
        Log.i(TAG, "TerraGuardAccessibilityService destroyed")
        super.onDestroy()
    }
}
