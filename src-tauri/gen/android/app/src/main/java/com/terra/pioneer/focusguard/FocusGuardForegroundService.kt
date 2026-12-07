package com.terra.pioneer.focusguard

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.AppOpsManager
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import com.terra.pioneer.MainActivity
import com.terra.pioneer.R
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * 《拓荒 / Terra》Android 前台护航与跨端专注联动服务（ForegroundService）：
 *
 * 1. 配置持久化至 SharedPreferences，系统后台回收重启（START_STICKY / null intent）后自动恢复屏蔽名单与云端凭证；
 * 2. 监听锁屏/亮屏/解锁广播，锁屏自动重置触发状态、解锁瞬间立刻复检，解决后台切换或亮屏直入娱乐软件漏拦问题；
 * 3. 双重前台应用识别（120 秒 UsageEvents 追踪 resumed vs paused 状态 + queryUsageStats 兜底），兼容 HarmonyOS / EMUI；
 * 4. 冷却到期自动重新布防（5 分钟后若仍停留在干扰软件中再次温柔提醒）；
 * 5. 原生后台直连 Supabase 轻量轮询（每 10 秒，仅亮屏时执行，JWT 过期自动 refresh），
 *    即使手机未打开 Terra，只要电脑端开始专注，服务立即自动布防防干扰并唤起专注页面与高优通知！
 */
class FocusGuardForegroundService : Service() {

    companion object {
        private const val TAG = "TerraGuardService"
        private const val PREFS_NAME = "terra_focus_guard_prefs_v2"
        private const val CHANNEL_ID = "terra_focus_guard_channel"
        private const val WAKEUP_CHANNEL_ID = "terra_remote_focus_wakeup_channel"
        private const val NOTIFICATION_ID = 20261
        private const val WAKEUP_NOTIFICATION_ID = 20262
        private const val INTERCEPT_FALLBACK_NOTIFICATION_ID = 20263
        private const val POLL_INTERVAL_MS = 500L
        private const val CLOUD_POLL_INTERVAL_MS = 3_000L
        private const val COOLDOWN_MS = 5 * 60 * 1000L
        private const val MAX_REMOTE_FOCUS_AGE_MS = 24 * 60 * 60 * 1000L

        const val ACTION_START = "com.terra.pioneer.focusguard.START"
        const val ACTION_UPDATE = "com.terra.pioneer.focusguard.UPDATE"
        const val ACTION_STOP_LOCAL = "com.terra.pioneer.focusguard.STOP_LOCAL"
        const val ACTION_SYNC_CLOUD_CONFIG = "com.terra.pioneer.focusguard.SYNC_CLOUD_CONFIG"
        const val ACTION_STOP_ALL = "com.terra.pioneer.focusguard.STOP_ALL"

        const val EXTRA_ANCHOR_TITLE = "anchor_title"
        const val EXTRA_BLOCKED_PACKAGES = "blocked_packages"
        const val EXTRA_FROM_CLOUD_WAKEUP = "terra_from_cloud_wakeup"

        private const val KEY_BLOCKED_PKGS = "blocked_packages_json"
        private const val KEY_GUARD_ENABLED = "guard_enabled"
        private const val KEY_ALWAYS_ON = "always_on_android"
        private const val KEY_LOCAL_FOCUS = "local_focus_active"
        private const val KEY_LOCAL_ANCHOR = "local_anchor_title"
        private const val KEY_REMOTE_FOCUS = "remote_focus_active"
        private const val KEY_REMOTE_ANCHOR = "remote_anchor_title"
        private const val KEY_REMOTE_STARTED_AT = "remote_started_at"
        private const val KEY_LAST_WOKEN_STARTED_AT = "last_woken_remote_started_at"
        private const val KEY_SUPA_URL = "supa_url"
        private const val KEY_SUPA_ANON = "supa_anon"
        private const val KEY_SUPA_ACCESS = "supa_access"
        private const val KEY_SUPA_REFRESH = "supa_refresh"
        private const val KEY_SUPA_UID = "supa_uid"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var isShieldActive: Boolean = false
            private set

        @Volatile
        var isLocalFocusActive: Boolean = false
            private set

        @Volatile
        var isRemoteFocusActive: Boolean = false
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

        @Volatile
        var lastCloudPollStatus: String = "等待首次同步"
            private set

        @Volatile
        var lastGuardDebugNote: String = "待命中"
            private set

        private val cooldownMap = ConcurrentHashMap<String, Long>()

        private fun prefs(context: Context): SharedPreferences =
            context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        fun saveBlockedPackages(context: Context, packages: Set<String>) {
            val clean = if (packages.isNotEmpty()) packages else TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            blockedPackages = clean
            val arr = JSONArray()
            clean.forEach { arr.put(it) }
            prefs(context).edit().putString(KEY_BLOCKED_PKGS, arr.toString()).apply()
        }

        fun loadBlockedPackages(context: Context): Set<String> {
            val raw = prefs(context).getString(KEY_BLOCKED_PKGS, null)
            if (raw.isNullOrBlank()) return TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            return try {
                val arr = JSONArray(raw)
                val out = LinkedHashSet<String>()
                for (i in 0 until arr.length()) {
                    val p = arr.optString(i).trim()
                    if (p.isNotEmpty()) out.add(p)
                }
                if (out.isNotEmpty()) out else TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            } catch (_: Throwable) {
                TerraAndroidGuardBridge.DEFAULT_BLOCKED_PACKAGES
            }
        }

        fun startOrUpdate(context: Context, anchorTitle: String, packages: Set<String>) {
            val appCtx = context.applicationContext
            val cleanAnchor = anchorTitle.ifBlank { "当前专注探索任务" }
            saveBlockedPackages(appCtx, packages)
            currentAnchorTitle = cleanAnchor
            prefs(appCtx).edit()
                .putBoolean(KEY_LOCAL_FOCUS, true)
                .putBoolean(KEY_GUARD_ENABLED, true)
                .putString(KEY_LOCAL_ANCHOR, cleanAnchor)
                .apply()

            sendServiceAction(appCtx, if (isRunning) ACTION_UPDATE else ACTION_START)
        }

        fun updateRulesIfRunning(context: Context, packages: Set<String>) {
            val appCtx = context.applicationContext
            saveBlockedPackages(appCtx, packages)
            if (isRunning) {
                sendServiceAction(appCtx, ACTION_UPDATE)
            }
        }

        fun configureCloudSync(
            context: Context,
            supabaseUrl: String,
            supabaseAnonKey: String,
            accessToken: String,
            refreshToken: String,
            userId: String,
            packages: Set<String>,
            guardEnabled: Boolean,
            alwaysOnAndroid: Boolean,
            localFocusActive: Boolean,
            localAnchorTitle: String,
        ) {
            val appCtx = context.applicationContext
            if (packages.isNotEmpty()) {
                saveBlockedPackages(appCtx, packages)
            }
            val hasCloud = supabaseUrl.isNotBlank() && supabaseAnonKey.isNotBlank() &&
                accessToken.isNotBlank() && userId.isNotBlank()
            val p = prefs(appCtx)
            val ed = p.edit()
                .putBoolean(KEY_GUARD_ENABLED, guardEnabled)
                .putBoolean(KEY_ALWAYS_ON, alwaysOnAndroid)
                .putBoolean(KEY_LOCAL_FOCUS, localFocusActive)
                .putString(KEY_LOCAL_ANCHOR, localAnchorTitle.ifBlank { "当前专注探索任务" })
            if (hasCloud) {
                ed.putString(KEY_SUPA_URL, supabaseUrl.trim().trimEnd('/'))
                    .putString(KEY_SUPA_ANON, supabaseAnonKey.trim())
                    .putString(KEY_SUPA_ACCESS, accessToken.trim())
                    .putString(KEY_SUPA_REFRESH, refreshToken.trim())
                    .putString(KEY_SUPA_UID, userId.trim())
            } else {
                // 仅在显式退出登录时清空云端凭证与远端专注态
                ed.putString(KEY_SUPA_URL, "")
                    .putString(KEY_SUPA_ANON, "")
                    .putString(KEY_SUPA_ACCESS, "")
                    .putString(KEY_SUPA_REFRESH, "")
                    .putString(KEY_SUPA_UID, "")
                    .putBoolean(KEY_REMOTE_FOCUS, false)
                    .putString(KEY_REMOTE_ANCHOR, "")
                    .putString(KEY_REMOTE_STARTED_AT, "")
            }
            ed.apply()

            val shouldRun = guardEnabled && (localFocusActive || alwaysOnAndroid || hasCloud)
            if (shouldRun) {
                sendServiceAction(appCtx, ACTION_SYNC_CLOUD_CONFIG)
            } else {
                stopAll(appCtx)
            }
        }

        /** 本地专注结束：若有云端联动或常驻护航，则平滑回落待命而非直接杀死服务 */
        fun stopLocalFocus(context: Context) {
            val appCtx = context.applicationContext
            val p = prefs(appCtx)
            p.edit().putBoolean(KEY_LOCAL_FOCUS, false).apply()

            val guardEnabled = p.getBoolean(KEY_GUARD_ENABLED, true)
            val alwaysOn = p.getBoolean(KEY_ALWAYS_ON, false)
            val hasCloud = !p.getString(KEY_SUPA_ACCESS, null).isNullOrBlank() &&
                !p.getString(KEY_SUPA_UID, null).isNullOrBlank()
            if (guardEnabled && (alwaysOn || hasCloud)) {
                sendServiceAction(appCtx, ACTION_STOP_LOCAL)
            } else {
                stopAll(appCtx)
            }
        }

        fun stopAll(context: Context) {
            val appCtx = context.applicationContext
            isRunning = false
            isShieldActive = false
            cooldownMap.clear()
            lastObservedPackage = null
            prefs(appCtx).edit()
                .putBoolean(KEY_LOCAL_FOCUS, false)
                .putBoolean(KEY_REMOTE_FOCUS, false)
                .apply()
            try {
                val intent = Intent(appCtx, FocusGuardForegroundService::class.java).apply {
                    action = ACTION_STOP_ALL
                }
                appCtx.stopService(intent)
            } catch (t: Throwable) {
                Log.w(TAG, "stopService warning", t)
            }
        }

        private fun sendServiceAction(appCtx: Context, actionName: String) {
            val intent = Intent(appCtx, FocusGuardForegroundService::class.java).apply {
                action = actionName
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(intent)
                } else {
                    appCtx.startService(intent)
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to start/update foreground guard service ($actionName)", t)
            }
        }
    }

    private var scheduler: ScheduledExecutorService? = null
    private var cloudScheduler: ScheduledExecutorService? = null
    private var pollTask: ScheduledFuture<*>? = null
    private var cloudTask: ScheduledFuture<*>? = null
    private var overlayController: BreathingOverlayController? = null

    @Volatile
    private var lastTriggeredPackage: String? = null

    @Volatile
    private var lastKnownForegroundPkg: String? = null

    @Volatile
    private var lastNotificationText: String = ""

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    // 锁屏后清理残留悬浮窗与触发标记，确保解锁直入娱乐软件时能第一时间重新拦截
                    lastTriggeredPackage = null
                    overlayController?.dismiss()
                }
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    lastTriggeredPackage = null
                    cloudScheduler?.execute {
                        try {
                            pollRemoteFocusFromSupabase()
                        } catch (t: Throwable) {
                            Log.w(TAG, "Wake cloud poll error", t)
                        }
                    }
                    scheduler?.execute {
                        try {
                            inspectForegroundApp()
                        } catch (_: Throwable) {
                        }
                    }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        overlayController = BreathingOverlayController(applicationContext)
        scheduler = Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "terra-focus-guard-poller").apply { isDaemon = true }
        }
        cloudScheduler = Executors.newSingleThreadScheduledExecutor { r ->
            Thread(r, "terra-cloud-focus-watcher").apply { isDaemon = true }
        }
        ensureNotificationChannels()
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(screenReceiver, filter)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "registerReceiver warning", t)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_ALL -> {
                stopGuardingInternal()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_STOP_LOCAL -> {
                reloadPersistedState()
                cooldownMap.clear()
                lastTriggeredPackage = null
                if (!isShieldActive) {
                    overlayController?.dismiss()
                }
                promoteOrUpdateForeground()
                startLoops()
                return START_STICKY
            }
            ACTION_START, ACTION_UPDATE, ACTION_SYNC_CLOUD_CONFIG, null -> {
                reloadPersistedState()
                if (intent?.action == ACTION_START) {
                    cooldownMap.clear()
                    lastTriggeredPackage = null
                }
                promoteOrUpdateForeground()
                startLoops()
                if (intent?.action == ACTION_SYNC_CLOUD_CONFIG || intent == null) {
                    cloudScheduler?.execute {
                        try {
                            pollRemoteFocusFromSupabase()
                        } catch (t: Throwable) {
                            Log.w(TAG, "Immediate cloud poll error", t)
                        }
                    }
                }
            }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        val p = prefs(applicationContext)
        val guardEnabled = p.getBoolean(KEY_GUARD_ENABLED, true)
        val localFocus = p.getBoolean(KEY_LOCAL_FOCUS, false)
        val remoteFocus = p.getBoolean(KEY_REMOTE_FOCUS, false)
        val alwaysOn = p.getBoolean(KEY_ALWAYS_ON, false)
        val hasCloud = !p.getString(KEY_SUPA_ACCESS, null).isNullOrBlank() &&
            !p.getString(KEY_SUPA_UID, null).isNullOrBlank()
        if (guardEnabled && (localFocus || remoteFocus || alwaysOn || hasCloud)) {
            try {
                val restartIntent = Intent(applicationContext, FocusGuardForegroundService::class.java).apply {
                    action = ACTION_SYNC_CLOUD_CONFIG
                }
                val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                } else {
                    PendingIntent.FLAG_ONE_SHOT
                }
                val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    PendingIntent.getForegroundService(applicationContext, 20269, restartIntent, piFlags)
                } else {
                    PendingIntent.getService(applicationContext, 20269, restartIntent, piFlags)
                }
                val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                am?.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 1_500L, pi)
                Log.i(TAG, "Scheduled service revival after task swipe")
            } catch (t: Throwable) {
                Log.w(TAG, "onTaskRemoved restart schedule failed", t)
            }
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Throwable) {
        }
        stopGuardingInternal()
        scheduler?.shutdownNow()
        scheduler = null
        cloudScheduler?.shutdownNow()
        cloudScheduler = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun reloadPersistedState() {
        val p = prefs(applicationContext)
        blockedPackages = loadBlockedPackages(applicationContext)
        val guardEnabled = p.getBoolean(KEY_GUARD_ENABLED, true)
        val localFocus = p.getBoolean(KEY_LOCAL_FOCUS, false)
        val remoteFocus = p.getBoolean(KEY_REMOTE_FOCUS, false)
        val alwaysOn = p.getBoolean(KEY_ALWAYS_ON, false)
        val localAnchor = p.getString(KEY_LOCAL_ANCHOR, null)?.takeIf { it.isNotBlank() }
        val remoteAnchor = p.getString(KEY_REMOTE_ANCHOR, null)?.takeIf { it.isNotBlank() }

        isLocalFocusActive = localFocus
        isRemoteFocusActive = remoteFocus
        isShieldActive = guardEnabled && (localFocus || remoteFocus || alwaysOn)
        currentAnchorTitle = when {
            localFocus && localAnchor != null -> localAnchor
            remoteFocus && remoteAnchor != null -> remoteAnchor
            localAnchor != null -> localAnchor
            else -> "当前专注探索任务"
        }
        lastGuardDebugNote = when {
            !guardEnabled -> "防干扰总开关已关闭"
            isShieldActive -> "已布防 (${if (localFocus) "本机专注" else if (remoteFocus) "云端专注" else "常驻护航"})"
            else -> "云端专注监听待命中"
        }
    }

    private fun promoteOrUpdateForeground() {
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

    private fun updateNotificationIfChanged() {
        val p = prefs(applicationContext)
        val remoteFocus = p.getBoolean(KEY_REMOTE_FOCUS, false)
        val localFocus = p.getBoolean(KEY_LOCAL_FOCUS, false)
        val key = "$isShieldActive|$localFocus|$remoteFocus|$currentAnchorTitle|${blockedPackages.size}"
        if (key == lastNotificationText) return
        lastNotificationText = key
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        try {
            nm.notify(NOTIFICATION_ID, buildNotification())
        } catch (_: Throwable) {
        }
    }

    private fun startLoops() {
        isRunning = true
        if (pollTask == null || pollTask?.isCancelled == true || pollTask?.isDone == true) {
            pollTask = scheduler?.scheduleWithFixedDelay(
                {
                    if (!isRunning) return@scheduleWithFixedDelay
                    try {
                        inspectForegroundApp()
                    } catch (t: Throwable) {
                        Log.w(TAG, "inspectForegroundApp error", t)
                    }
                },
                200L,
                POLL_INTERVAL_MS,
                TimeUnit.MILLISECONDS,
            )
        }
        if (cloudTask == null || cloudTask?.isCancelled == true || cloudTask?.isDone == true) {
            cloudTask = cloudScheduler?.scheduleWithFixedDelay(
                {
                    if (!isRunning) return@scheduleWithFixedDelay
                    try {
                        pollRemoteFocusFromSupabase()
                    } catch (t: Throwable) {
                        Log.w(TAG, "pollRemoteFocusFromSupabase error", t)
                    }
                },
                2_000L,
                CLOUD_POLL_INTERVAL_MS,
                TimeUnit.MILLISECONDS,
            )
        }
    }

    private fun stopGuardingInternal() {
        isRunning = false
        isShieldActive = false
        pollTask?.cancel(true)
        pollTask = null
        cloudTask?.cancel(true)
        cloudTask = null
        lastTriggeredPackage = null
        cooldownMap.clear()
        overlayController?.dismiss()
        cancelWakeupNotification()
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

    /**
     * 原生后台极速轮询 Supabase 300B 独立专注实时行 `__terra_focus_v1__`（兼容回退 `__terra_ext_v1__`）：
     * 亮屏时每 3 秒检查一次，无论 PC 使用快照表还是 11 表模式，手机后台都能毫秒级同步专注并自动布防！
     */
    private fun pollRemoteFocusFromSupabase() {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && !pm.isInteractive) {
            return
        }

        val p = prefs(applicationContext)
        val supaUrl = p.getString(KEY_SUPA_URL, null)?.takeIf { it.isNotBlank() } ?: run {
            lastCloudPollStatus = "未登录云同步"
            return
        }
        val anonKey = p.getString(KEY_SUPA_ANON, null)?.takeIf { it.isNotBlank() } ?: return
        var accessToken = p.getString(KEY_SUPA_ACCESS, null)?.takeIf { it.isNotBlank() } ?: return
        val refreshToken = p.getString(KEY_SUPA_REFRESH, null).orEmpty()
        val userId = p.getString(KEY_SUPA_UID, null)?.takeIf { it.isNotBlank() } ?: return

        val encUid = URLEncoder.encode(userId, "UTF-8")
        val focusEndpoint =
            "$supaUrl/rest/v1/unlocked_blueprints?user_id=eq.$encUid&module_code=eq.__terra_focus_v1__&select=name&limit=1"

        var resp = httpGetJson(focusEndpoint, anonKey, accessToken)
        if (resp.first == 401 && refreshToken.isNotBlank()) {
            val refreshed = refreshSupabaseToken(supaUrl, anonKey, refreshToken)
            if (refreshed != null) {
                accessToken = refreshed.first
                p.edit()
                    .putString(KEY_SUPA_ACCESS, refreshed.first)
                    .putString(KEY_SUPA_REFRESH, refreshed.second)
                    .apply()
                resp = httpGetJson(focusEndpoint, anonKey, accessToken)
            }
        }
        if (resp.first !in 200..299 || resp.second.isBlank()) {
            lastCloudPollStatus = "网络异常 (HTTP ${resp.first})"
            return
        }

        var activeFocus: JSONObject? = null
        var parsedFocusRow = false

        try {
            val rows = JSONArray(resp.second)
            if (rows.length() > 0) {
                val rawName = rows.optJSONObject(0)?.optString("name", "").orEmpty()
                if (rawName.isNotBlank()) {
                    val envObj = JSONObject(rawName)
                    parsedFocusRow = true
                    if (!envObj.isNull("session")) {
                        activeFocus = envObj.optJSONObject("session")
                    }
                }
            }
        } catch (_: Throwable) {
        }

        // 兼容旧版尚未写入 __terra_focus_v1__ 的账号：回退读取 __terra_ext_v1__
        if (!parsedFocusRow) {
            val legacyEndpoint =
                "$supaUrl/rest/v1/unlocked_blueprints?user_id=eq.$encUid&module_code=eq.__terra_ext_v1__&select=name&limit=1"
            val legacyResp = httpGetJson(legacyEndpoint, anonKey, accessToken)
            if (legacyResp.first in 200..299 && legacyResp.second.isNotBlank()) {
                try {
                    val rows = JSONArray(legacyResp.second)
                    val extraName = if (rows.length() > 0) rows.optJSONObject(0)?.optString("name", "") else ""
                    if (!extraName.isNullOrBlank()) {
                        val extraObj = JSONObject(extraName)
                        if (!extraObj.isNull("activeFocusSession")) {
                            activeFocus = extraObj.optJSONObject("activeFocusSession")
                        }
                    }
                } catch (_: Throwable) {
                }
            }
        }

        val remotePhase = activeFocus?.optString("phase", "") ?: ""
        val remoteStartedAt = activeFocus?.optString("startedAt", "") ?: ""
        val remoteAnchor = activeFocus?.optString("anchorTitle", "") ?: ""
        val hasTarget = activeFocus != null && (
            !activeFocus.optString("nodeId", "").isNullOrBlank() ||
                !activeFocus.optString("habitId", "").isNullOrBlank() ||
                !activeFocus.optString("bountyId", "").isNullOrBlank() ||
                remoteAnchor.isNotBlank()
            )
        val startedMs = parseIsoTimestampMs(remoteStartedAt)
        val isFresh = startedMs > 0L && (System.currentTimeMillis() - startedMs) <= MAX_REMOTE_FOCUS_AGE_MS
        val isRemoteActiveNow = (remotePhase == "takeoff" || remotePhase == "cruise") && hasTarget && isFresh

        val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.CHINA).format(java.util.Date())
        lastCloudPollStatus = if (isRemoteActiveNow) {
            "云端专注中 ($timeFmt)"
        } else {
            "在线待命 ($timeFmt)"
        }

        val wasRemoteActive = p.getBoolean(KEY_REMOTE_FOCUS, false)
        val lastWokenStartedAt = p.getString(KEY_LAST_WOKEN_STARTED_AT, "").orEmpty()

        if (isRemoteActiveNow) {
            val cleanAnchor = remoteAnchor.ifBlank { "跨端专注探索中" }
            p.edit()
                .putBoolean(KEY_REMOTE_FOCUS, true)
                .putString(KEY_REMOTE_ANCHOR, cleanAnchor)
                .putString(KEY_REMOTE_STARTED_AT, remoteStartedAt)
                .apply()
            reloadPersistedState()
            updateNotificationIfChanged()

            // 新的一轮电脑端专注：只在首次发现该 startedAt 时执行自动唤起，避免反复打扰
            if (remoteStartedAt != lastWokenStartedAt) {
                p.edit().putString(KEY_LAST_WOKEN_STARTED_AT, remoteStartedAt).apply()
                cooldownMap.clear()
                lastTriggeredPackage = null
                Log.i(TAG, "Detected PC active focus session: '$cleanAnchor' ($remoteStartedAt)")
                showRemoteFocusWakeupNotification(cleanAnchor)
                val currentTop = resolveCurrentForegroundPackage()
                if (currentTop != packageName && hasOverlayPermission() && !isDeviceLocked()) {
                    bringTerraToFront(fromCloudWakeup = true)
                }
            }
        } else if (wasRemoteActive) {
            p.edit()
                .putBoolean(KEY_REMOTE_FOCUS, false)
                .putString(KEY_REMOTE_ANCHOR, "")
                .putString(KEY_REMOTE_STARTED_AT, "")
                .apply()
            cancelWakeupNotification()
            reloadPersistedState()
            if (!isShieldActive) {
                overlayController?.dismiss()
            }
            updateNotificationIfChanged()
            Log.i(TAG, "Remote PC focus session ended; returned to standby")
        }
    }

    private fun httpGetJson(urlStr: String, anonKey: String, accessToken: String): Pair<Int, String> {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 6_000
                readTimeout = 6_000
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
                setRequestProperty("Accept", "application/json")
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let { BufferedReader(InputStreamReader(it)).use { br -> br.readText() } } ?: ""
            Pair(code, body)
        } catch (t: Throwable) {
            Log.w(TAG, "httpGetJson failed: ${t.message}")
            Pair(-1, "")
        } finally {
            conn?.disconnect()
        }
    }

    private fun refreshSupabaseToken(
        supaUrl: String,
        anonKey: String,
        refreshToken: String,
    ): Pair<String, String>? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$supaUrl/auth/v1/token?grant_type=refresh_token").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 6_000
                readTimeout = 6_000
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject().put("refresh_token", refreshToken).toString()
            OutputStreamWriter(conn.outputStream).use { it.write(payload) }
            if (conn.responseCode !in 200..299) return null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val nextAccess = json.optString("access_token", "")
            val nextRefresh = json.optString("refresh_token", refreshToken)
            if (nextAccess.isBlank()) null else Pair(nextAccess, nextRefresh)
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun parseIsoTimestampMs(iso: String): Long {
        if (iso.isBlank()) return 0L
        val formats = arrayOf(
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
        )
        for (pattern in formats) {
            try {
                val sdf = SimpleDateFormat(pattern, Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("UTC")
                }
                val parsed = sdf.parse(iso)
                if (parsed != null) return parsed.time
            } catch (_: Throwable) {
            }
        }
        return 0L
    }

    private fun isDeviceLocked(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && !pm.isInteractive) return true
        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        return km?.isKeyguardLocked == true
    }

    private fun inspectForegroundApp() {
        if (!isShieldActive) {
            return
        }
        if (isDeviceLocked()) {
            lastTriggeredPackage = null
            if (overlayController?.isActuallyShowing() == true) {
                overlayController?.dismiss()
            }
            return
        }
        if (!hasUsageStatsPermission()) {
            lastGuardDebugNote = "缺少「使用情况访问权限」"
            return
        }

        val topPackage = resolveCurrentForegroundPackage() ?: return
        lastObservedPackage = topPackage

        // 若呼吸遮罩当前正在展示，检查用户是否已按 Home 回到桌面或切回 Terra，若是则自动收起
        if (overlayController?.isActuallyShowing() == true) {
            if (topPackage == packageName || isLauncherPackage(topPackage)) {
                overlayController?.dismiss()
                lastTriggeredPackage = null
            }
            return
        }

        // 回到拓荒本体或系统桌面时，重置上次触发标记，确保再次点开娱乐软件立刻拦截
        if (topPackage == packageName || isLauncherPackage(topPackage)) {
            lastTriggeredPackage = null
            return
        }

        if (!blockedPackages.contains(topPackage)) {
            lastTriggeredPackage = null
            return
        }

        val now = System.currentTimeMillis()
        val cooldownUntil = cooldownMap[topPackage] ?: 0L
        if (cooldownUntil > 0L) {
            if (now < cooldownUntil) {
                return
            }
            // 5 分钟冷静宽限期已过：清除冷却并重置触发态，若用户仍沉迷在干扰 App 中则再次温和提醒！
            cooldownMap.remove(topPackage)
            lastTriggeredPackage = null
        }

        if (topPackage == lastTriggeredPackage) {
            return
        }

        val friendlyName = resolveAppLabel(topPackage)
        if (!hasOverlayPermission()) {
            lastTriggeredPackage = topPackage
            lastGuardDebugNote = "拦截 $friendlyName（缺少悬浮窗权限，已发通知提醒）"
            showInterceptFallbackNotification(friendlyName)
            return
        }

        lastTriggeredPackage = topPackage
        lastGuardDebugNote = "已拦截 $friendlyName ($topPackage)"
        Log.i(TAG, "Intercepted blocked package: $topPackage ($friendlyName)")

        overlayController?.show(
            anchorTitle = currentAnchorTitle,
            targetLabel = friendlyName,
            onReturnToWorkbench = {
                lastTriggeredPackage = null
                bringTerraToFront(fromCloudWakeup = false)
            },
            onProceedAnyway = {
                cooldownMap[topPackage] = System.currentTimeMillis() + COOLDOWN_MS
            },
            onShowFailed = {
                // 悬浮窗添加失败时立刻释放触发锁并发出高优兜底通知，绝不静默卡死
                lastTriggeredPackage = null
                lastGuardDebugNote = "悬浮窗拉起受阻（已回退通知提醒 $friendlyName）"
                showInterceptFallbackNotification(friendlyName)
            },
        )
    }

    /**
     * 精准解析当前前台包名（彻底修复多 Activity 应用内部跳转 & 长停留盲区，深度适配 HarmonyOS / Android 12+）：
     * 1. 查询 180 秒窗口内的 UsageEvents，按 `packageName/className` 粒度维护当前活跃 Activity 集合，
     *    彻底避免 B站/抖音/微信 内切页面时旧 Activity 的 ACTIVITY_STOPPED 晚到 500ms 误将整个 App 判为后台；
     * 2. 严格剔除输入法/SystemUI/权限弹窗等瞬态系统覆层（避免掩盖真正的前台干扰应用），同时保留桌面 Launcher 切换；
     * 3. 超过 180 秒无新切换事件时，使用 24 小时 `INTERVAL_DAILY` UsageStats 与内存记忆双重兜底（修复 3 分钟短窗口返回空数组的系统坑）。
     */
    private fun resolveCurrentForegroundPackage(): String? {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
            ?: return lastKnownForegroundPkg
        val now = System.currentTimeMillis()

        val events = usm.queryEvents(now - 180_000L, now)
        val event = UsageEvents.Event()
        val activeActivities = HashMap<String, Pair<String, Long>>()
        var latestResumedPkg: String? = null
        var latestResumedTs = 0L

        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val pkg = event.packageName ?: continue
            if (isTransientOverlayOrIme(pkg)) {
                continue
            }
            val cls = event.className ?: ""
            val actKey = "$pkg/$cls"
            when (event.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED,
                UsageEvents.Event.MOVE_TO_FOREGROUND,
                -> {
                    activeActivities[actKey] = Pair(pkg, event.timeStamp)
                    if (event.timeStamp >= latestResumedTs) {
                        latestResumedTs = event.timeStamp
                        latestResumedPkg = pkg
                    }
                }
                UsageEvents.Event.ACTIVITY_PAUSED,
                UsageEvents.Event.MOVE_TO_BACKGROUND,
                UsageEvents.Event.ACTIVITY_STOPPED,
                -> {
                    val prev = activeActivities[actKey]
                    if (prev != null && event.timeStamp >= prev.second) {
                        activeActivities.remove(actKey)
                    }
                }
            }
        }

        // 1. 优先取仍处于 RESUMED 状态的最新 Activity 所属包名
        var topActivePkg: String? = null
        var topActiveTs = 0L
        for ((_, pair) in activeActivities) {
            if (pair.second >= topActiveTs) {
                topActiveTs = pair.second
                topActivePkg = pair.first
            }
        }
        if (topActivePkg != null) {
            lastKnownForegroundPkg = topActivePkg
            return topActivePkg
        }

        // 2. 次选 180 秒内最后一次 RESUMED 的非系统瞬态包名
        if (latestResumedPkg != null) {
            lastKnownForegroundPkg = latestResumedPkg
            return latestResumedPkg
        }

        // 3. 长停留兜底：若内存中已有上一次识别的前台 App，结合 24h INTERVAL_DAILY 校验
        val dailyStats = usm.queryUsageStats(
            UsageStatsManager.INTERVAL_DAILY,
            now - 24 * 60 * 60 * 1000L,
            now,
        )
        if (!dailyStats.isNullOrEmpty()) {
            val mostRecent = dailyStats
                .filter { it.lastTimeUsed > 0L && !isTransientOverlayOrIme(it.packageName) }
                .maxByOrNull { it.lastTimeUsed }
            if (mostRecent != null) {
                lastKnownForegroundPkg = mostRecent.packageName
                return mostRecent.packageName
            }
        }

        return lastKnownForegroundPkg
    }

    /** 不会替代真正前台 App 的系统瞬态层（输入法、通知栏、权限弹窗、管家进程等） */
    private fun isTransientOverlayOrIme(pkg: String): Boolean {
        val lower = pkg.lowercase(Locale.US)
        return lower == "android" ||
            lower == "com.android.systemui" ||
            lower == "com.huawei.systemmanager" ||
            lower == "com.huawei.powergenie" ||
            lower == "com.android.permissioncontroller" ||
            lower == "com.google.android.permissioncontroller" ||
            lower.contains("inputmethod") ||
            lower.contains(".ime") ||
            lower.contains("keyguard") ||
            lower.contains("spellchecker")
    }

    /** 真正的桌面 Launcher（用户按 Home 返回桌面时应重置触发锁） */
    private fun isLauncherPackage(pkg: String): Boolean {
        val lower = pkg.lowercase(Locale.US)
        return lower == "com.ohos.sceneboard" ||
            lower == "com.huawei.android.launcher" ||
            lower.contains("launcher")
    }

    private fun showInterceptFallbackNotification(targetLabel: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT,
            )
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pendingIntent = PendingIntent.getActivity(this, 102, launchIntent, piFlags)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, WAKEUP_CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val notif = builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("专注提醒：正在打开 $targetLabel")
            .setContentText("当前专注「$currentAnchorTitle」，点此立即回到工作台")
            .setContentIntent(pendingIntent)
            .setFullScreenIntent(pendingIntent, true)
            .setAutoCancel(true)
            .build()
        try {
            nm.notify(INTERCEPT_FALLBACK_NOTIFICATION_ID, notif)
        } catch (_: Throwable) {
        }
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val appInfo = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(appInfo).toString().ifBlank { pkg }
        } catch (_: Throwable) {
            pkg
        }
    }

    private fun bringTerraToFront(fromCloudWakeup: Boolean) {
        try {
            val intent = Intent(applicationContext, MainActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP,
                )
                putExtra(EXTRA_FROM_CLOUD_WAKEUP, fromCloudWakeup)
            }
            startActivity(intent)
        } catch (t: Throwable) {
            Log.w(TAG, "Direct MainActivity launch failed, trying moveTaskToFront", t)
            try {
                val am = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                am?.appTasks?.firstOrNull()?.moveToFront()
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

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "专注防干扰护航",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "专注期间监测前台干扰应用并在后台同步跨端专注状态"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)

            val wakeupChannel = NotificationChannel(
                WAKEUP_CHANNEL_ID,
                "跨端专注自动唤起",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "电脑端开启专注时在手机端第一时间弹出提醒并唤起专注页面"
                setShowBadge(true)
            }
            nm.createNotificationChannel(wakeupChannel)
        }
    }

    private fun showRemoteFocusWakeupNotification(anchorTitle: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT,
            )
            putExtra(EXTRA_FROM_CLOUD_WAKEUP, true)
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pendingIntent = PendingIntent.getActivity(this, 101, launchIntent, piFlags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, WAKEUP_CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val notif = builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("电脑端已开启专注 · 手机已自动布防")
            .setContentText("正在专注：$anchorTitle（点击进入专注页面）")
            .setContentIntent(pendingIntent)
            .setFullScreenIntent(pendingIntent, true)
            .setAutoCancel(true)
            .build()

        try {
            nm.notify(WAKEUP_NOTIFICATION_ID, notif)
        } catch (t: Throwable) {
            Log.w(TAG, "Failed to post wakeup notification", t)
        }
    }

    private fun cancelWakeupNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        try {
            nm.cancel(WAKEUP_NOTIFICATION_ID)
        } catch (_: Throwable) {
        }
    }

    private fun buildNotification(): Notification {
        val p = prefs(applicationContext)
        val remoteFocus = p.getBoolean(KEY_REMOTE_FOCUS, false)
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            if (remoteFocus) {
                putExtra(EXTRA_FROM_CLOUD_WAKEUP, true)
            }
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

        val title = when {
            remoteFocus -> "拓荒 · 跨端专注护航中"
            isShieldActive -> "拓荒 · Terra 防干扰护航中"
            else -> "拓荒 · 跨端专注联动待命"
        }
        val text = when {
            isShieldActive -> "正在专注：$currentAnchorTitle · 已布防 ${blockedPackages.size} 个应用"
            else -> "电脑端开启专注后将自动同步并布防"
        }

        return builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .build()
    }
}
