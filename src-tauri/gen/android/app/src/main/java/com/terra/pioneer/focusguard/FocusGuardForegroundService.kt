package com.terra.pioneer.focusguard

import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.Process
import android.provider.Settings
import android.util.Log
import com.terra.pioneer.MainActivity
import com.terra.pioneer.R
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * 《拓荒 / Terra》Android 前台护航服务（ForegroundService）：
 * - 通过前台服务常驻保活，解决切到其他 App 后 Activity Handler 被系统冻结导致无法拦截的问题；
 * - 使用 600ms 高频独立线程轮询 UsageStatsManager（60s 事件窗口 + queryUsageStats 兜底），精准识别前台切换包名；
 * - 命中屏蔽列表时立刻唤起 SYSTEM_ALERT_WINDOW 全屏「10 秒呼吸减速带」遮罩，提供「回到工作台」与「仍要进入（5 分钟冷却）」。
 */
class FocusGuardForegroundService : Service() {

    companion object {
        private const val TAG = "TerraGuardService"
        private const val CHANNEL_ID = "terra_focus_guard_channel"
        private const val NOTIFICATION_ID = 20261
        private const val POLL_INTERVAL_MS = 600L
        private const val COOLDOWN_MS = 5 * 60 * 1000L

        const val ACTION_START = "com.terra.pioneer.focusguard.START"
        const val ACTION_UPDATE = "com.terra.pioneer.focusguard.UPDATE"
        const val ACTION_STOP = "com.terra.pioneer.focusguard.STOP"
        const val EXTRA_ANCHOR_TITLE = "anchor_title"
        const val EXTRA_BLOCKED_PACKAGES = "blocked_packages"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var currentAnchorTitle: String = "当前专注探索任务"
            private set

        @Volatile
        var blockedPackages: Set<String> = TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            private set

        @Volatile
        var lastObservedPackage: String? = null
            private set

        private val cooldownMap = ConcurrentHashMap<String, Long>()

        fun startOrUpdate(context: Context, anchorTitle: String, packages: Set<String>) {
            val appCtx = context.applicationContext
            val cleanAnchor = anchorTitle.ifBlank { "当前专注探索任务" }
            val cleanPkgs = if (packages.isNotEmpty()) packages else TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            currentAnchorTitle = cleanAnchor
            blockedPackages = cleanPkgs

            val intent = Intent(appCtx, FocusGuardForegroundService::class.java).apply {
                action = if (isRunning) ACTION_UPDATE else ACTION_START
                putExtra(EXTRA_ANCHOR_TITLE, cleanAnchor)
                putStringArrayListExtra(EXTRA_BLOCKED_PACKAGES, ArrayList(cleanPkgs))
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(intent)
                } else {
                    appCtx.startService(intent)
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to start foreground guard service", t)
            }
        }

        fun updateRulesIfRunning(context: Context, packages: Set<String>) {
            blockedPackages = if (packages.isNotEmpty()) packages else TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            if (isRunning) {
                startOrUpdate(context, currentAnchorTitle, blockedPackages)
            }
        }

        fun stop(context: Context) {
            val appCtx = context.applicationContext
            isRunning = false
            cooldownMap.clear()
            lastObservedPackage = null
            try {
                val intent = Intent(appCtx, FocusGuardForegroundService::class.java).apply {
                    action = ACTION_STOP
                }
                appCtx.stopService(intent)
            } catch (t: Throwable) {
                Log.w(TAG, "stopService warning", t)
            }
        }
    }

    private var scheduler: ScheduledExecutorService? = null
    private var pollTask: ScheduledFuture<*>? = null
    private var overlayController: BreathingOverlayController? = null

    @Volatile
    private var lastTriggeredPackage: String? = null

    override fun onCreate() {
        super.onCreate()
        overlayController = BreathingOverlayController(applicationContext)
        scheduler = Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "terra-focus-guard-poller").apply { isDaemon = true }
        }
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopGuardingInternal()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START, ACTION_UPDATE, null -> {
                intent?.getStringExtra(EXTRA_ANCHOR_TITLE)?.takeIf { it.isNotBlank() }?.let {
                    currentAnchorTitle = it
                }
                intent?.getStringArrayListExtra(EXTRA_BLOCKED_PACKAGES)?.let { list ->
                    val cleaned = list.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
                    if (cleaned.isNotEmpty()) {
                        blockedPackages = cleaned
                    }
                }
                if (intent?.action == ACTION_START) {
                    cooldownMap.clear()
                    lastTriggeredPackage = null
                }
                promoteToForeground()
                startPollingLoop()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopGuardingInternal()
        scheduler?.shutdownNow()
        scheduler = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun promoteToForeground() {
        val notification = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "startForeground failed, retrying legacy", t)
            try {
                startForeground(NOTIFICATION_ID, notification)
            } catch (inner: Throwable) {
                Log.e(TAG, "legacy startForeground also failed", inner)
            }
        }
    }

    private fun startPollingLoop() {
        isRunning = true
        pollTask?.cancel(false)
        pollTask = scheduler?.scheduleWithFixedDelay(
            {
                if (!isRunning) return@scheduleWithFixedDelay
                try {
                    inspectForegroundApp()
                } catch (t: Throwable) {
                    Log.w(TAG, "inspectForegroundApp error", t)
                }
            },
            250L,
            POLL_INTERVAL_MS,
            TimeUnit.MILLISECONDS,
        )
        Log.i(
            TAG,
            "Focus guard active: anchor='$currentAnchorTitle', blocked=${blockedPackages.size} pkgs",
        )
    }

    private fun stopGuardingInternal() {
        isRunning = false
        pollTask?.cancel(true)
        pollTask = null
        lastTriggeredPackage = null
        cooldownMap.clear()
        overlayController?.dismiss()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Throwable) {
        }
    }

    private fun inspectForegroundApp() {
        if (!hasUsageStatsPermission() || !hasOverlayPermission()) {
            return
        }
        if (overlayController?.isShowing == true) {
            return
        }

        val topPackage = resolveCurrentForegroundPackage() ?: return
        lastObservedPackage = topPackage

        // 回到拓荒本体或系统桌面时，重置上次触发标记，确保用户再次误点娱乐软件时能立刻拦截
        if (topPackage == packageName || isSystemLauncherOrUi(topPackage)) {
            lastTriggeredPackage = null
            return
        }

        if (!blockedPackages.contains(topPackage)) {
            lastTriggeredPackage = null
            return
        }

        if (topPackage == lastTriggeredPackage) {
            return
        }

        val now = System.currentTimeMillis()
        val cooldownUntil = cooldownMap[topPackage] ?: 0L
        if (now < cooldownUntil) {
            return
        }

        lastTriggeredPackage = topPackage
        val friendlyName = resolveAppLabel(topPackage)
        Log.i(TAG, "Intercepted blocked package: $topPackage ($friendlyName)")

        overlayController?.show(
            anchorTitle = currentAnchorTitle,
            targetLabel = friendlyName,
            onReturnToWorkbench = {
                lastTriggeredPackage = null
                bringTerraToFront()
            },
            onProceedAnyway = {
                cooldownMap[topPackage] = System.currentTimeMillis() + COOLDOWN_MS
            },
        )
    }

    /**
     * 双重策略精准解析当前前台包名（适配原生 Android 与 Huawei HarmonyOS / EMUI）：
     * 1. 优先查询 60 秒窗口内的 UsageEvents，追踪最后一次 ACTIVITY_RESUMED / MOVE_TO_FOREGROUND；
     * 2. 若超过 60 秒无新事件，回退读取 queryUsageStats 最近使用的应用。
     */
    private fun resolveCurrentForegroundPackage(): String? {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
            ?: return null
        val now = System.currentTimeMillis()

        // 策略 1：60 秒窗口 UsageEvents（精确捕获每次前台切换）
        val events = usm.queryEvents(now - 60_000L, now)
        val event = UsageEvents.Event()
        var latestResumedPkg: String? = null
        var latestResumedTs = 0L
        val lastPausedMap = HashMap<String, Long>()

        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val pkg = event.packageName ?: continue
            when (event.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED,
                UsageEvents.Event.MOVE_TO_FOREGROUND,
                -> {
                    if (event.timeStamp >= latestResumedTs) {
                        latestResumedTs = event.timeStamp
                        latestResumedPkg = pkg
                    }
                }
                UsageEvents.Event.ACTIVITY_PAUSED,
                UsageEvents.Event.MOVE_TO_BACKGROUND,
                -> {
                    val prev = lastPausedMap[pkg] ?: 0L
                    if (event.timeStamp > prev) {
                        lastPausedMap[pkg] = event.timeStamp
                    }
                }
            }
        }

        if (latestResumedPkg != null) {
            return latestResumedPkg
        }

        // 策略 2：兜底 queryUsageStats（用户在某应用内停留超过 60 秒且未产生新事件）
        val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 120_000L, now)
        if (!stats.isNullOrEmpty()) {
            val mostRecent = stats
                .filter { it.lastTimeUsed > now - 120_000L }
                .maxByOrNull { it.lastTimeUsed }
            if (mostRecent != null) {
                return mostRecent.packageName
            }
        }
        return null
    }

    private fun isSystemLauncherOrUi(pkg: String): Boolean {
        return pkg == "com.android.systemui" ||
            pkg.contains("launcher", ignoreCase = true) ||
            pkg.contains("inputmethod", ignoreCase = true)
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val appInfo = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(appInfo).toString().ifBlank { pkg }
        } catch (_: Throwable) {
            pkg
        }
    }

    private fun bringTerraToFront() {
        try {
            val intent = Intent(applicationContext, MainActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP,
                )
            }
            startActivity(intent)
        } catch (t: Throwable) {
            Log.w(TAG, "Direct MainActivity launch failed, falling back to Home", t)
            try {
                val home = Intent(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(home)
            } catch (_: Throwable) {
            }
        }
    }

    private fun hasOverlayPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(this)
        } else {
            true
        }
    }

    private fun hasUsageStatsPermission(): Boolean {
        val appOps = getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
            ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            @Suppress("DEPRECATION")
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "专注防干扰护航",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "专注期间监测前台干扰应用并弹出 10 秒呼吸减速带"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pendingIntent = PendingIntent.getActivity(this, 0, launchIntent, piFlags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        return builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("拓荒 · Terra 防干扰护航中")
            .setContentText("正在专注：$currentAnchorTitle · 已布防 ${blockedPackages.size} 个应用")
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .build()
    }
}
