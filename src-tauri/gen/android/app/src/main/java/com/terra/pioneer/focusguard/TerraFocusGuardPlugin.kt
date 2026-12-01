package com.terra.pioneer.focusguard

import android.app.Activity
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.Settings
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.ConcurrentHashMap

@InvokeArg
class StartAndroidGuardArgs {
    var anchorTitle: String = ""
    var blockedPackages: List<String> = emptyList()
}

/**
 * 《拓荒 / Terra》Android 原生专注防干扰 Tauri v2 Kotlin 插件：
 * - 基于 UsageStatsManager 监测前台切换的应用包名；
 * - 命中预设娱乐/社交干扰包名时，通过 SYSTEM_ALERT_WINDOW 弹出全屏置顶半透明「10 秒呼吸减速带」悬浮窗；
 * - 完整提供权限状态查询与一键跳转系统授权页（Usage Access + 悬浮窗权限）。
 */
@TauriPlugin
class TerraFocusGuardPlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        private const val POLL_INTERVAL_MS = 1200L
        private const val COOLDOWN_MS = 5 * 60 * 1000L // 选择“仍要进入”后 5 分钟自主冷却

        val DEFAULT_BLOCKED_PACKAGES = setOf(
            "tv.danmaku.bili",              // Bilibili
            "com.ss.android.ugc.aweme",     // 抖音
            "com.xingin.xhs",               // 小红书
            "com.zhihu.android",            // 知乎
            "com.sina.weibo",               // 微博
            "com.google.android.youtube",   // YouTube
            "com.tencent.mm",               // 微信
            "com.tencent.mobileqq",         // QQ
            "com.miHoYo.Yuanshen",          // 原神
            "com.tencent.tmgp.sgame",       // 王者荣耀
        )
    }

    private val handler = Handler(Looper.getMainLooper())
    private val overlayController by lazy { BreathingOverlayController(activity) }
    private val cooldownMap = ConcurrentHashMap<String, Long>()

    @Volatile
    private var isGuarding = false
    private var currentAnchorTitle = ""
    private var blockedPackages: Set<String> = DEFAULT_BLOCKED_PACKAGES
    private var lastDetectedPackage: String? = null

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!isGuarding) return
            try {
                inspectForegroundApp()
            } catch (_: Throwable) {
                // 静默兜底，防止权限回收导致崩溃
            }
            if (isGuarding) {
                handler.postDelayed(this, POLL_INTERVAL_MS)
            }
        }
    }

    @Command
    override fun checkPermissions(invoke: Invoke) {
        val result = JSObject().apply {
            put("usageStatsGranted", hasUsageStatsPermission())
            put("overlayGranted", Settings.canDrawOverlays(activity))
            put("platform", "android")
        }
        invoke.resolve(result)
    }

    @Command
    fun requestUsageStatsPermission(invoke: Invoke) {
        val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
        invoke.resolve()
    }

    @Command
    fun requestOverlayPermission(invoke: Invoke) {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:${activity.packageName}"),
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
        invoke.resolve()
    }

    @Command
    fun startFocusGuard(invoke: Invoke) {
        val args = invoke.parseArgs(StartAndroidGuardArgs::class.java)
        currentAnchorTitle = args.anchorTitle.ifBlank { "当前专注探索任务" }
        blockedPackages = if (args.blockedPackages.isNotEmpty()) {
            args.blockedPackages.toSet()
        } else {
            DEFAULT_BLOCKED_PACKAGES
        }
        isGuarding = true
        lastDetectedPackage = null
        handler.removeCallbacks(pollRunnable)
        handler.post(pollRunnable)

        val result = JSObject().apply {
            put("active", true)
            put("usageStatsGranted", hasUsageStatsPermission())
            put("overlayGranted", Settings.canDrawOverlays(activity))
        }
        invoke.resolve(result)
    }

    @Command
    fun stopFocusGuard(invoke: Invoke) {
        isGuarding = false
        lastDetectedPackage = null
        cooldownMap.clear()
        handler.removeCallbacks(pollRunnable)
        overlayController.dismiss()
        invoke.resolve()
    }

    private fun hasUsageStatsPermission(): Boolean {
        val appOps = activity.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
            ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                activity.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                activity.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    private fun inspectForegroundApp() {
        if (!hasUsageStatsPermission() || !Settings.canDrawOverlays(activity)) {
            return
        }
        val usm = activity.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
            ?: return

        val now = System.currentTimeMillis()
        val events = usm.queryEvents(now - 5000L, now)
        val event = UsageEvents.Event()
        var topPackage: String? = null

        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
                event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
            ) {
                topPackage = event.packageName
            }
        }

        val pkg = topPackage ?: return
        if (pkg == activity.packageName || pkg == lastDetectedPackage) {
            return
        }
        lastDetectedPackage = pkg

        if (!blockedPackages.contains(pkg)) {
            return
        }

        val cooldownUntil = cooldownMap[pkg] ?: 0L
        if (now < cooldownUntil) {
            return
        }

        // 触发前端事件记录，同时唤起系统级 10 秒呼吸减速带悬浮窗
        val payload = JSObject().apply {
            put("processName", pkg)
            put("windowTitle", pkg)
            put("anchorTitle", currentAnchorTitle)
            put("targetKey", "pkg:$pkg")
            put("platform", "android")
        }
        trigger("distractionDetected", payload)

        overlayController.show(
            anchorTitle = currentAnchorTitle,
            targetLabel = pkg,
            onReturnToWorkbench = {
                lastDetectedPackage = null
                val launch = activity.packageManager.getLaunchIntentForPackage(activity.packageName)
                launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                if (launch != null) {
                    activity.startActivity(launch)
                }
            },
            onProceedAnyway = {
                cooldownMap[pkg] = System.currentTimeMillis() + COOLDOWN_MS
            },
        )
    }
}
