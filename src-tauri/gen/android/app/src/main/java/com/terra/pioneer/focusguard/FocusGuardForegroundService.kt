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
import android.os.Handler
import android.os.HandlerThread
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
        private const val POLL_INTERVAL_MS = 450L
        private const val CLOUD_POLL_INTERVAL_MS = 3_000L
        private const val COOLDOWN_MS = 5 * 60 * 1000L
        private const val MAX_REMOTE_FOCUS_AGE_MS = 24 * 60 * 60 * 1000L
        private const val RETURN_GRACE_MS = 3_000L
        private const val RESUME_GRACE_MS = 2_000L
        private const val OVERLAY_LAUNCHER_SETTLE_MS = 1_800L
        private const val WAKE_LOCK_TIMEOUT_MS = 30 * 60 * 1000L

        const val ACTION_START = "com.terra.pioneer.focusguard.START"
        const val ACTION_UPDATE = "com.terra.pioneer.focusguard.UPDATE"
        const val ACTION_STOP_LOCAL = "com.terra.pioneer.focusguard.STOP_LOCAL"
        const val ACTION_SYNC_CLOUD_CONFIG = "com.terra.pioneer.focusguard.SYNC_CLOUD_CONFIG"
        const val ACTION_STOP_ALL = "com.terra.pioneer.focusguard.STOP_ALL"
        const val ACTION_ACCESSIBILITY_WAKE = "com.terra.pioneer.focusguard.ACCESSIBILITY_WAKE"

        const val EXTRA_ANCHOR_TITLE = "anchor_title"
        const val EXTRA_BLOCKED_PACKAGES = "blocked_packages"
        const val EXTRA_FROM_CLOUD_WAKEUP = "terra_from_cloud_wakeup"
        const val EXTRA_REALTIME_PACKAGE = "terra_realtime_package"

        private const val KEY_BLOCKED_PKGS = "blocked_packages_json"
        private const val KEY_GUARD_ENABLED = "guard_enabled"
        private const val KEY_ALWAYS_ON = "always_on_android"
        private const val KEY_LOCAL_FOCUS = "local_focus_active"
        private const val KEY_LOCAL_ANCHOR = "local_anchor_title"
        private const val KEY_REMOTE_FOCUS = "remote_focus_active"
        private const val KEY_REMOTE_ANCHOR = "remote_anchor_title"
        private const val KEY_REMOTE_STARTED_AT = "remote_started_at"
        private const val KEY_LAST_WOKEN_STARTED_AT = "last_woken_remote_started_at"
        private const val KEY_LOCAL_ENDED_AT_MS = "local_focus_ended_at_ms"
        private const val KEY_LOCAL_ENDED_REMOTE_STARTED_AT = "local_ended_remote_started_at"
        private const val LOCAL_END_STALE_CLOUD_GRACE_MS = 25_000L
        private const val KEY_SUPA_URL = "supa_url"
        private const val KEY_SUPA_ANON = "supa_anon"
        private const val KEY_SUPA_ACCESS = "supa_access"
        private const val KEY_SUPA_REFRESH = "supa_refresh"
        private const val KEY_SUPA_PREV_REFRESH = "supa_prev_refresh"
        private const val KEY_SUPA_REFRESHED_BY_NATIVE = "supa_refreshed_by_native"
        private const val KEY_SUPA_TOKEN_UPDATED_AT = "supa_token_updated_at"
        private const val KEY_SUPA_UID = "supa_uid"
        private const val NATIVE_REFRESH_COOLDOWN_MS = 20_000L

        private val tokenSyncLock = Any()

        @Volatile
        private var lastNativeRefreshAttemptElapsedMs: Long = 0L

        @Volatile
        private var localEndedGraceUntilElapsedMs: Long = 0L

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

        @Volatile
        var isTerraInForeground: Boolean = false
            private set

        @Volatile
        private var activeInstance: FocusGuardForegroundService? = null

        /** 供 FeedCurtainManager 查询：专注 10 秒呼吸全屏遮罩是否正显示在屏幕上，避免两层悬浮窗重叠 */
        fun isFocusBreathingShowing(): Boolean =
            activeInstance?.overlayController?.isActuallyShowing() == true

        private val cooldownMap = ConcurrentHashMap<String, Long>()

        /** 不会替代真正前台 App 的系统瞬态层（输入法、通知栏、截屏录屏、杂志锁屏、权限弹窗、管家进程等） */
        fun isTransientOverlayOrIme(pkg: String): Boolean {
            val lower = pkg.lowercase(Locale.US)
            return lower == "android" ||
                lower == "com.android.systemui" ||
                lower == "com.huawei.systemmanager" ||
                lower == "com.huawei.powergenie" ||
                lower == "com.huawei.aod" ||
                lower == "com.hihonor.aod" ||
                lower == "com.huawei.magazine" ||
                lower == "com.hihonor.magazine" ||
                lower == "com.huawei.hiassistant" ||
                lower == "com.huawei.vassistant" ||
                lower == "com.android.permissioncontroller" ||
                lower == "com.google.android.permissioncontroller" ||
                lower.contains("screenshot") ||
                lower.contains("screenrecorder") ||
                lower.contains("smartscreenshot") ||
                lower.contains("inputmethod") ||
                lower.contains(".ime") ||
                lower.contains("keyguard") ||
                lower.contains("spellchecker")
        }

        /**
         * 辅助恢复目标 App 最近一次处于前台的 Activity 类名：
         * 解决锁屏解锁、多任务热切回或重启后无障碍未收到新 TYPE_WINDOW_STATE_CHANGED 时
         * 微信视频号 / 小红书视频流 / B站竖屏播放器类名丢失的问题。
         */
        fun resolveLatestActivityClassForPackage(context: Context, targetPkg: String): String {
            if (targetPkg.isBlank()) return ""
            return try {
                val usm = context.applicationContext.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
                    ?: return ""
                val now = System.currentTimeMillis()
                val events = usm.queryEvents(now - 15 * 60 * 1000L, now)
                val ev = UsageEvents.Event()
                var latestCls = ""
                var latestTs = 0L
                while (events.hasNextEvent()) {
                    events.getNextEvent(ev)
                    if (ev.packageName != targetPkg) continue
                    @Suppress("DEPRECATION")
                    if (ev.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
                        ev.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
                    ) {
                        val cls = ev.className.orEmpty()
                        if (cls.isNotBlank() && ev.timeStamp >= latestTs) {
                            latestTs = ev.timeStamp
                            latestCls = cls
                        }
                    }
                }
                latestCls
            } catch (_: Throwable) {
                ""
            }
        }

        /** 真正的桌面 Launcher（用户按 Home 返回桌面时应重置触发锁） */
        fun isLauncherPackage(pkg: String): Boolean {
            val lower = pkg.lowercase(Locale.US)
            return lower == "com.ohos.sceneboard" ||
                lower == "com.huawei.android.launcher" ||
                lower.contains("launcher")
        }

        /** 由 MainActivity.onResume / onPause 同步调用，提供 100% 精确的进程内前台状态 */
        fun onTerraForegroundChanged(inForeground: Boolean) {
            isTerraInForeground = inForeground
            val svc = activeInstance ?: return
            if (inForeground) {
                svc.handleTerraEnteredForeground()
            } else {
                svc.scheduleBurstChecks(longArrayOf(250L, 750L, 1_500L))
            }
        }

        /** 由 TerraGuardAccessibilityService 在窗口包名变更瞬间（0ms 延迟）调用 */
        fun onRealtimePackageEvent(context: Context, pkg: String) {
            val appCtx = context.applicationContext
            // Terra 自身包名（包括悬浮窗自身）由 MainActivity.onResume 精确通知，严禁被无障碍事件误判为退出拦截导致闪烁！
            if (pkg == appCtx.packageName) {
                return
            }
            lastObservedPackage = pkg
            val svc = activeInstance
            if (isLauncherPackage(pkg)) {
                svc?.handleReturnToSafeApp(pkg, fromAccessibility = true)
                return
            }
            if (svc != null) {
                svc.evaluatePackageFromRealtime(pkg)
                return
            }
            // 服务意外被系统杀掉时，若持久化配置显示当前正在布防且打开了干扰软件，立刻拉起服务并拦截！
            val p = prefs(appCtx)
            val guardEnabled = p.getBoolean(KEY_GUARD_ENABLED, true)
            val shieldShouldBeActive = guardEnabled && (
                p.getBoolean(KEY_LOCAL_FOCUS, false) ||
                    p.getBoolean(KEY_REMOTE_FOCUS, false) ||
                    p.getBoolean(KEY_ALWAYS_ON, false)
                )
            if (shieldShouldBeActive && loadBlockedPackages(appCtx).contains(pkg)) {
                val intent = Intent(appCtx, FocusGuardForegroundService::class.java).apply {
                    action = ACTION_ACCESSIBILITY_WAKE
                    putExtra(EXTRA_REALTIME_PACKAGE, pkg)
                }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        appCtx.startForegroundService(intent)
                    } else {
                        appCtx.startService(intent)
                    }
                } catch (t: Throwable) {
                    Log.w(TAG, "Failed to wake guard service from accessibility", t)
                }
            }
        }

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
            var localFocusJustEnded = false
            synchronized(tokenSyncLock) {
                val prevLocalFocus = p.getBoolean(KEY_LOCAL_FOCUS, false)
                val prevRemoteStartedAt = p.getString(KEY_REMOTE_STARTED_AT, "").orEmpty()
                localFocusJustEnded = prevLocalFocus && !localFocusActive

                val ed = p.edit()
                    .putBoolean(KEY_GUARD_ENABLED, guardEnabled)
                    .putBoolean(KEY_ALWAYS_ON, alwaysOnAndroid)
                    .putBoolean(KEY_LOCAL_FOCUS, localFocusActive)
                    .putString(KEY_LOCAL_ANCHOR, localAnchorTitle.ifBlank { "当前专注探索任务" })

                if (localFocusActive) {
                    // 开启新一轮本地专注：重置“刚结束专注”防抖窗口
                    localEndedGraceUntilElapsedMs = 0L
                    ed.putLong(KEY_LOCAL_ENDED_AT_MS, 0L)
                        .putString(KEY_LOCAL_ENDED_REMOTE_STARTED_AT, "")
                } else if (localFocusJustEnded) {
                    // 关键修复：结束专注瞬间同步清除本机与云端专注残留态，并开启 25 秒陈旧云端快照防回弹保护，
                    // 彻底解决结束专注后几秒到十几秒内打开 QQ / 微信仍误弹半透明呼吸遮罩的问题！
                    val nowWallMs = System.currentTimeMillis()
                    localEndedGraceUntilElapsedMs = SystemClock.elapsedRealtime() + LOCAL_END_STALE_CLOUD_GRACE_MS
                    isLocalFocusActive = false
                    isRemoteFocusActive = false
                    isShieldActive = guardEnabled && alwaysOnAndroid
                    ed.putBoolean(KEY_REMOTE_FOCUS, false)
                        .putString(KEY_REMOTE_ANCHOR, "")
                        .putString(KEY_REMOTE_STARTED_AT, "")
                        .putLong(KEY_LOCAL_ENDED_AT_MS, nowWallMs)
                        .putString(KEY_LOCAL_ENDED_REMOTE_STARTED_AT, prevRemoteStartedAt)
                }

                if (hasCloud) {
                    val incomingRefresh = refreshToken.trim()
                    val prevConsumed = p.getString(KEY_SUPA_PREV_REFRESH, "").orEmpty()
                    val nativeRefreshed = p.getBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, false)
                    val isStaleWebViewToken =
                        nativeRefreshed && prevConsumed.isNotEmpty() && incomingRefresh == prevConsumed

                    ed.putString(KEY_SUPA_URL, supabaseUrl.trim().trimEnd('/'))
                        .putString(KEY_SUPA_ANON, supabaseAnonKey.trim())
                        .putString(KEY_SUPA_UID, userId.trim())
                    if (!isStaleWebViewToken) {
                        ed.putString(KEY_SUPA_ACCESS, accessToken.trim())
                            .putString(KEY_SUPA_REFRESH, incomingRefresh)
                            .putBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, false)
                            .putLong(KEY_SUPA_TOKEN_UPDATED_AT, System.currentTimeMillis())
                    }
                } else {
                    // 仅在显式退出登录时清空云端凭证与远端专注态
                    ed.putString(KEY_SUPA_URL, "")
                        .putString(KEY_SUPA_ANON, "")
                        .putString(KEY_SUPA_ACCESS, "")
                        .putString(KEY_SUPA_REFRESH, "")
                        .putString(KEY_SUPA_PREV_REFRESH, "")
                        .putBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, false)
                        .putLong(KEY_SUPA_TOKEN_UPDATED_AT, 0L)
                        .putString(KEY_SUPA_UID, "")
                        .putBoolean(KEY_REMOTE_FOCUS, false)
                        .putString(KEY_REMOTE_ANCHOR, "")
                        .putString(KEY_REMOTE_STARTED_AT, "")
                }
                ed.commit()
            }

            if (localFocusJustEnded) {
                activeInstance?.dismissForFocusEnded()
            }

            val shouldRun = guardEnabled && (localFocusActive || alwaysOnAndroid || hasCloud)
            if (shouldRun) {
                sendServiceAction(
                    appCtx,
                    if (localFocusJustEnded) ACTION_STOP_LOCAL else ACTION_SYNC_CLOUD_CONFIG,
                )
            } else {
                stopAll(appCtx)
            }
        }

        /** 若后台服务在 WebView 休眠期间轮换过 Supabase refresh_token，同步回传给 WebView 防止旧 token 复用导致退出登录 */
        fun getNativeRefreshedAuthJson(context: Context): String {
            synchronized(tokenSyncLock) {
                val p = prefs(context.applicationContext)
                if (!p.getBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, false)) {
                    return ""
                }
                val access = p.getString(KEY_SUPA_ACCESS, "").orEmpty()
                val refresh = p.getString(KEY_SUPA_REFRESH, "").orEmpty()
                if (access.isBlank() || refresh.isBlank()) {
                    return ""
                }
                return JSONObject().apply {
                    put("accessToken", access)
                    put("refreshToken", refresh)
                    put("updatedAtMs", p.getLong(KEY_SUPA_TOKEN_UPDATED_AT, 0L))
                }.toString()
            }
        }

        /** WebView 侧完成登录、token 刷新或合入原生新 token 后，实时同步回原生存储（自动拦截旧 refresh_token 反向覆盖） */
        fun updateTokensFromWebView(context: Context, accessToken: String, refreshToken: String) {
            val cleanAccess = accessToken.trim()
            val cleanRefresh = refreshToken.trim()
            if (cleanAccess.isBlank() || cleanRefresh.isBlank()) return
            synchronized(tokenSyncLock) {
                val p = prefs(context.applicationContext)
                val prevConsumed = p.getString(KEY_SUPA_PREV_REFRESH, "").orEmpty()
                val nativeRefreshed = p.getBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, false)
                if (nativeRefreshed && prevConsumed.isNotEmpty() && cleanRefresh == prevConsumed) {
                    return
                }
                p.edit()
                    .putString(KEY_SUPA_ACCESS, cleanAccess)
                    .putString(KEY_SUPA_REFRESH, cleanRefresh)
                    .putBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, false)
                    .putLong(KEY_SUPA_TOKEN_UPDATED_AT, System.currentTimeMillis())
                    .commit()
            }
        }

        /** 本地专注结束：立刻同步撤防并清除云端旧专注态，若有云端联动或常驻护航则平滑回落待命 */
        fun stopLocalFocus(context: Context) {
            val appCtx = context.applicationContext
            val p = prefs(appCtx)
            val prevRemoteStartedAt = p.getString(KEY_REMOTE_STARTED_AT, "").orEmpty()
            val guardEnabled = p.getBoolean(KEY_GUARD_ENABLED, true)
            val alwaysOn = p.getBoolean(KEY_ALWAYS_ON, false)
            localEndedGraceUntilElapsedMs = SystemClock.elapsedRealtime() + LOCAL_END_STALE_CLOUD_GRACE_MS
            isLocalFocusActive = false
            isRemoteFocusActive = false
            isShieldActive = guardEnabled && alwaysOn
            p.edit()
                .putBoolean(KEY_LOCAL_FOCUS, false)
                .putBoolean(KEY_REMOTE_FOCUS, false)
                .putString(KEY_REMOTE_ANCHOR, "")
                .putString(KEY_REMOTE_STARTED_AT, "")
                .putLong(KEY_LOCAL_ENDED_AT_MS, System.currentTimeMillis())
                .putString(KEY_LOCAL_ENDED_REMOTE_STARTED_AT, prevRemoteStartedAt)
                .commit()

            activeInstance?.dismissForFocusEnded()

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

    private var pollThread: HandlerThread? = null
    private var pollHandler: Handler? = null
    private var cloudScheduler: ScheduledExecutorService? = null
    private var cloudTask: ScheduledFuture<*>? = null
    private var overlayController: BreathingOverlayController? = null
    private var screenOnWakeLock: PowerManager.WakeLock? = null
    private var lastWakeLockRenewElapsedMs: Long = 0L

    @Volatile
    private var lastTriggeredPackage: String? = null

    @Volatile
    private var lastKnownForegroundPkg: String? = null

    @Volatile
    private var lastNotificationText: String = ""

    @Volatile
    private var suppressUntilElapsedMs: Long = 0L

    @Volatile
    private var lastOverlayShownElapsedMs: Long = 0L

    @Volatile
    private var snapshotTableAvailable: Boolean? = null

    @Volatile
    private var unlockedBlueprintsNameMissing: Boolean = false

    private val burstToken = Any()
    private val periodicPollRunnable = object : Runnable {
        override fun run() {
            if (!isRunning) return
            try {
                syncWakeLockState()
                inspectForegroundApp()
            } catch (t: Throwable) {
                Log.w(TAG, "inspectForegroundApp error", t)
            } finally {
                if (isRunning) {
                    pollHandler?.postDelayed(this, POLL_INTERVAL_MS)
                }
            }
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    // 锁屏立刻释放亮屏保活锁、取消排队任务并清理残留悬浮窗与触发标记
                    releaseWakeLock()
                    pollHandler?.removeCallbacksAndMessages(burstToken)
                    lastTriggeredPackage = null
                    overlayController?.dismiss()
                    FeedCurtainManager.onScreenOff()
                }
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    syncWakeLockState()
                    // 若 Terra 已在前台，仅同步云端状态，绝不重置触发态或误触发遮罩
                    cloudScheduler?.execute {
                        try {
                            pollRemoteFocusFromSupabase()
                        } catch (t: Throwable) {
                            Log.w(TAG, "Wake cloud poll error", t)
                        }
                    }
                    if (isTerraInForeground) {
                        overlayController?.dismiss()
                        lastTriggeredPackage = null
                        return
                    }
                    // 仅在遮罩尚未展示时清除触发标记，并用合并后的快速突发巡检覆盖解锁→点开 QQ 的前 3.5 秒
                    if (overlayController?.isActuallyShowing() != true) {
                        lastTriggeredPackage = null
                    }
                    scheduleBurstChecks(longArrayOf(150L, 600L, 1_200L, 2_200L, 3_500L))
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        overlayController = BreathingOverlayController(applicationContext)
        pollThread = HandlerThread("terra-focus-guard-poller").apply {
            isDaemon = true
            start()
        }
        pollHandler = Handler(pollThread!!.looper)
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
                    releaseWakeLock()
                }
                promoteOrUpdateForeground()
                startLoops()
                syncWakeLockState()
                return START_STICKY
            }
            ACTION_ACCESSIBILITY_WAKE -> {
                reloadPersistedState()
                promoteOrUpdateForeground()
                startLoops()
                syncWakeLockState()
                val realtimePkg = intent.getStringExtra(EXTRA_REALTIME_PACKAGE)
                if (!realtimePkg.isNullOrBlank()) {
                    evaluatePackageFromRealtime(realtimePkg)
                }
                return START_STICKY
            }
            ACTION_START, ACTION_UPDATE, ACTION_SYNC_CLOUD_CONFIG, null -> {
                reloadPersistedState()
                if (intent?.action == ACTION_START) {
                    cooldownMap.clear()
                    lastTriggeredPackage = null
                }
                if (isTerraInForeground) {
                    overlayController?.dismiss()
                }
                promoteOrUpdateForeground()
                startLoops()
                syncWakeLockState()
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
        if (activeInstance === this) {
            activeInstance = null
        }
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Throwable) {
        }
        stopGuardingInternal()
        pollHandler?.removeCallbacksAndMessages(null)
        pollHandler = null
        try {
            pollThread?.quitSafely()
        } catch (_: Throwable) {
        }
        pollThread = null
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
        pollHandler?.let { handler ->
            handler.removeCallbacks(periodicPollRunnable)
            handler.postDelayed(periodicPollRunnable, 200L)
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

    private fun dismissForFocusEnded() {
        cooldownMap.clear()
        lastTriggeredPackage = null
        pollHandler?.removeCallbacksAndMessages(burstToken)
        cancelWakeupNotification()
        if (!isShieldActive) {
            overlayController?.dismiss()
            releaseWakeLock()
        }
    }

    private fun handleTerraEnteredForeground() {
        suppressUntilElapsedMs = SystemClock.elapsedRealtime() + RESUME_GRACE_MS
        lastTriggeredPackage = null
        lastKnownForegroundPkg = packageName
        lastObservedPackage = packageName
        pollHandler?.removeCallbacksAndMessages(burstToken)
        overlayController?.dismiss()
        FeedCurtainManager.onLeftTargetApps(packageName)
        syncWakeLockState()
    }

    private fun handleReturnToSafeApp(pkg: String, fromAccessibility: Boolean = false) {
        // 若悬浮窗刚刚弹出不到 1.8 秒（冷启动 QQ/微信 期间桌面收起动画常在 0.8~1.3 秒补发事件），
        // 忽略桌面 Launcher 事件，彻底避免「先弹 1s → 消失 → 1s 后又弹」的问题
        if (isLauncherPackage(pkg) &&
            overlayController?.isActuallyShowing() == true &&
            (SystemClock.elapsedRealtime() - lastOverlayShownElapsedMs) < OVERLAY_LAUNCHER_SETTLE_MS
        ) {
            return
        }
        lastTriggeredPackage = null
        lastKnownForegroundPkg = pkg
        lastObservedPackage = pkg
        if (pkg == packageName) {
            suppressUntilElapsedMs = maxOf(
                suppressUntilElapsedMs,
                SystemClock.elapsedRealtime() + RESUME_GRACE_MS,
            )
        }
        overlayController?.dismiss()
    }

    private fun evaluatePackageFromRealtime(pkg: String) {
        pollHandler?.post {
            if (!isRunning || !isShieldActive) return@post
            try {
                syncWakeLockState()
                evaluateForegroundPackage(pkg, fromAccessibility = true)
            } catch (t: Throwable) {
                Log.w(TAG, "evaluatePackageFromRealtime error", t)
            }
        }
    }

    private fun scheduleBurstChecks(delaysMs: LongArray) {
        val handler = pollHandler ?: return
        if (!isRunning) return
        // 合并重复亮屏/解锁广播，避免解冻瞬间并发堆积多次巡检
        handler.removeCallbacksAndMessages(burstToken)
        val nowUptime = SystemClock.uptimeMillis()
        for (delay in delaysMs) {
            handler.postAtTime(
                {
                    if (!isRunning) return@postAtTime
                    try {
                        inspectForegroundApp()
                    } catch (t: Throwable) {
                        Log.w(TAG, "Burst inspectForegroundApp error", t)
                    }
                },
                burstToken,
                nowUptime + delay,
            )
        }
    }

    private fun isScreenInteractive(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isInteractive
    }

    /**
     * 仅在「正在布防 + 屏幕处于点亮状态」时持有轻量 PARTIAL_WAKE_LOCK，锁屏瞬间立即释放：
     * - 亮屏时 CPU 本就唤醒，几乎 0 额外耗电；
     * - 能有效阻止华为 HarmonyOS / EMUI PowerGenie 在用户使用手机期间冻结后台护航进程。
     */
    private fun syncWakeLockState() {
        val shouldHold = isRunning && isShieldActive && isScreenInteractive()
        if (!shouldHold) {
            releaseWakeLock()
            return
        }
        try {
            val now = SystemClock.elapsedRealtime()
            val wl = screenOnWakeLock ?: run {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
                pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "terra:focus_guard_active").apply {
                    setReferenceCounted(false)
                }.also { screenOnWakeLock = it }
            }
            if (!wl.isHeld || (now - lastWakeLockRenewElapsedMs) > 10 * 60 * 1000L) {
                wl.acquire(WAKE_LOCK_TIMEOUT_MS)
                lastWakeLockRenewElapsedMs = now
            }
        } catch (t: Throwable) {
            Log.w(TAG, "syncWakeLockState warning", t)
        }
    }

    private fun releaseWakeLock() {
        try {
            screenOnWakeLock?.let { wl ->
                if (wl.isHeld) {
                    wl.release()
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun stopGuardingInternal() {
        isRunning = false
        isShieldActive = false
        pollHandler?.removeCallbacks(periodicPollRunnable)
        pollHandler?.removeCallbacksAndMessages(burstToken)
        cloudTask?.cancel(true)
        cloudTask = null
        releaseWakeLock()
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
     * 原生后台极速轮询 Supabase 专注态：
     * 1. 优先通过 PostgREST JSON 路径仅读取 terra_world_snapshots 的 ~300B 专注字段（彻底消除旧库 unlocked_blueprints 缺 name 列的 42703 报错）；
     * 2. 仅当 terra_world_snapshots 表不存在时才回退读取 unlocked_blueprints（并在遇到 42703 缺列时立即熔断不再重复请求）。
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

        fun getWithAutoRefresh(endpoint: String): Pair<Int, String> {
            var r = httpGetJson(endpoint, anonKey, accessToken)
            if (r.first == 401 && refreshToken.isNotBlank()) {
                // Terra 正在前台时，由 WebView 内的 @supabase/supabase-js 独占刷新，彻底杜绝双端并发消耗单次 refresh_token！
                if (isTerraInForeground) {
                    return r
                }
                val nextToken = synchronized(tokenSyncLock) {
                    val latestAccess = p.getString(KEY_SUPA_ACCESS, "").orEmpty()
                    val latestRefresh = p.getString(KEY_SUPA_REFRESH, "").orEmpty()
                    // 若刚刚已有 WebView 或另一线程更新了新 accessToken，先直接用新 token 重试
                    if (latestAccess.isNotBlank() && latestAccess != accessToken) {
                        latestAccess
                    } else {
                        val nowElapsed = SystemClock.elapsedRealtime()
                        if (latestRefresh.isBlank() ||
                            (nowElapsed - lastNativeRefreshAttemptElapsedMs) < NATIVE_REFRESH_COOLDOWN_MS
                        ) {
                            ""
                        } else {
                            lastNativeRefreshAttemptElapsedMs = nowElapsed
                            val refreshed = refreshSupabaseToken(supaUrl, anonKey, latestRefresh)
                            if (refreshed != null) {
                                p.edit()
                                    .putString(KEY_SUPA_PREV_REFRESH, latestRefresh)
                                    .putString(KEY_SUPA_ACCESS, refreshed.first)
                                    .putString(KEY_SUPA_REFRESH, refreshed.second)
                                    .putBoolean(KEY_SUPA_REFRESHED_BY_NATIVE, true)
                                    .putLong(KEY_SUPA_TOKEN_UPDATED_AT, System.currentTimeMillis())
                                    .commit()
                                Log.i(TAG, "Rotated Supabase token in background; queued sync back to WebView")
                                refreshed.first
                            } else {
                                ""
                            }
                        }
                    }
                }
                if (nextToken.isNotBlank()) {
                    accessToken = nextToken
                    r = httpGetJson(endpoint, anonKey, accessToken)
                }
            }
            return r
        }

        var activeFocus: JSONObject? = null
        var fetchedOk = false

        // 优先通道：terra_world_snapshots 的 JSON 路径裁剪查询（同步专注态 + 智能提醒列表，零 42703 风险）
        if (snapshotTableAvailable != false) {
            val snapEndpoint =
                "$supaUrl/rest/v1/terra_world_snapshots?user_id=eq.$encUid&select=active_focus:snapshot_json-%3EactiveFocusSession,reminders:snapshot_json-%3EsmartReminders,updated_at&limit=1"
            val snapResp = getWithAutoRefresh(snapEndpoint)
            if (snapResp.first in 200..299 && snapResp.second.isNotBlank()) {
                snapshotTableAvailable = true
                fetchedOk = true
                try {
                    val rows = JSONArray(snapResp.second)
                    if (rows.length() > 0) {
                        val row = rows.optJSONObject(0)
                        if (row != null) {
                            if (!row.isNull("active_focus")) {
                                activeFocus = row.optJSONObject("active_focus")
                            } else if (!row.isNull("activeFocusSession")) {
                                activeFocus = row.optJSONObject("activeFocusSession")
                            }
                            if (!row.isNull("reminders")) {
                                val remArr = row.optJSONArray("reminders")
                                if (remArr != null) {
                                    TerraReminderManager.saveAndReschedule(applicationContext, remArr.toString())
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            } else if (
                snapResp.first == 404 ||
                snapResp.second.contains("42P01") ||
                snapResp.second.contains("PGRST205")
            ) {
                snapshotTableAvailable = false
            } else {
                lastCloudPollStatus = "网络异常 (HTTP ${snapResp.first})"
                return
            }
        }

        // 回退通道：仅在无 terra_world_snapshots 表的 11 表旧库模式下查询 unlocked_blueprints，遇 42703 缺列立刻熔断
        if (!fetchedOk && !unlockedBlueprintsNameMissing) {
            val focusEndpoint =
                "$supaUrl/rest/v1/unlocked_blueprints?user_id=eq.$encUid&module_code=eq.__terra_focus_v1__&select=name&limit=1"
            val resp = getWithAutoRefresh(focusEndpoint)
            if (resp.second.contains("42703") || resp.second.contains("PGRST204")) {
                unlockedBlueprintsNameMissing = true
                lastCloudPollStatus = "待命中 (已跳过旧表)"
                return
            }
            if (resp.first !in 200..299 || resp.second.isBlank()) {
                lastCloudPollStatus = "网络异常 (HTTP ${resp.first})"
                return
            }
            fetchedOk = true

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

            if (!parsedFocusRow) {
                val legacyEndpoint =
                    "$supaUrl/rest/v1/unlocked_blueprints?user_id=eq.$encUid&module_code=eq.__terra_ext_v1__&select=name&limit=1"
                val legacyResp = getWithAutoRefresh(legacyEndpoint)
                if (legacyResp.second.contains("42703") || legacyResp.second.contains("PGRST204")) {
                    unlockedBlueprintsNameMissing = true
                } else if (legacyResp.first in 200..299 && legacyResp.second.isNotBlank()) {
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
        }
        if (!fetchedOk) {
            return
        }

        // 兜底检查已到期的智能提醒，确保在极端省电 ROM 下仍能准时推送手机通知
        try {
            TerraReminderManager.fireDueRemindersIfAny(applicationContext)
        } catch (_: Throwable) {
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
        val localEndedAtWallMs = p.getLong(KEY_LOCAL_ENDED_AT_MS, 0L)
        val localEndedRemoteStartedAt = p.getString(KEY_LOCAL_ENDED_REMOTE_STARTED_AT, "").orEmpty()

        // 防回弹护盾：若本机刚刚结束专注，云端清零写入尚未完成前拉到的仍是“旧专注会话”（startedAt 早于结束时刻），
        // 绝不重新开启 isRemoteFocusActive，彻底杜绝结束专注后 10 余秒内打开 QQ/微信误弹呼吸遮罩！
        val isStaleEndedSession = isRemoteActiveNow && (
            (localEndedRemoteStartedAt.isNotEmpty() && remoteStartedAt == localEndedRemoteStartedAt) ||
                (localEndedAtWallMs > 0L && startedMs in 1L..(localEndedAtWallMs + 3_000L)) ||
                (SystemClock.elapsedRealtime() < localEndedGraceUntilElapsedMs &&
                    (startedMs <= 0L || startedMs <= localEndedAtWallMs + 3_000L))
            )

        if (isRemoteActiveNow && !isStaleEndedSession) {
            val cleanAnchor = remoteAnchor.ifBlank { "跨端专注探索中" }
            p.edit()
                .putBoolean(KEY_REMOTE_FOCUS, true)
                .putString(KEY_REMOTE_ANCHOR, cleanAnchor)
                .putString(KEY_REMOTE_STARTED_AT, remoteStartedAt)
                .apply()
            reloadPersistedState()
            syncWakeLockState()
            updateNotificationIfChanged()

            // 新的一轮电脑端专注：只在首次发现该 startedAt 时执行自动唤起，避免反复打扰
            if (remoteStartedAt != lastWokenStartedAt) {
                p.edit().putString(KEY_LAST_WOKEN_STARTED_AT, remoteStartedAt).apply()
                cooldownMap.clear()
                lastTriggeredPackage = null
                Log.i(TAG, "Detected PC active focus session: '$cleanAnchor' ($remoteStartedAt)")
                showRemoteFocusWakeupNotification(cleanAnchor)
                val currentTop = resolveCurrentForegroundPackage()
                if (!isTerraInForeground && currentTop != packageName && hasOverlayPermission() && !isDeviceLocked()) {
                    bringTerraToFront(fromCloudWakeup = true)
                }
            }
        } else if (isStaleEndedSession) {
            lastCloudPollStatus = "已结束专注 · 等待云端同步 ($timeFmt)"
            if (wasRemoteActive) {
                p.edit()
                    .putBoolean(KEY_REMOTE_FOCUS, false)
                    .putString(KEY_REMOTE_ANCHOR, "")
                    .putString(KEY_REMOTE_STARTED_AT, "")
                    .apply()
                reloadPersistedState()
                if (!isShieldActive) {
                    overlayController?.dismiss()
                    releaseWakeLock()
                }
                updateNotificationIfChanged()
            }
        } else {
            if (localEndedRemoteStartedAt.isNotEmpty()) {
                p.edit().putString(KEY_LOCAL_ENDED_REMOTE_STARTED_AT, "").apply()
            }
            if (wasRemoteActive) {
                p.edit()
                    .putBoolean(KEY_REMOTE_FOCUS, false)
                    .putString(KEY_REMOTE_ANCHOR, "")
                    .putString(KEY_REMOTE_STARTED_AT, "")
                    .apply()
                cancelWakeupNotification()
                reloadPersistedState()
                syncWakeLockState()
                if (!isShieldActive) {
                    overlayController?.dismiss()
                }
                updateNotificationIfChanged()
                Log.i(TAG, "Remote PC focus session ended; returned to standby")
            }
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
            if (overlayController?.isActuallyShowing() == true) {
                overlayController?.dismiss()
            }
            return
        }
        // 最高优先级真理源：只要 Terra Activity 本身正在前台，立刻撤掉遮罩并严禁触发，彻底杜绝 UsageStats 滞后在 Terra 内误弹！
        if (isTerraInForeground) {
            lastTriggeredPackage = null
            lastObservedPackage = packageName
            lastKnownForegroundPkg = packageName
            if (overlayController?.isActuallyShowing() == true) {
                overlayController?.dismiss()
            }
            return
        }
        if (isDeviceLocked()) {
            lastTriggeredPackage = null
            if (overlayController?.isActuallyShowing() == true) {
                overlayController?.dismiss()
            }
            return
        }

        // 当呼吸遮罩正在屏幕上展示时：
        // 若无障碍服务已连接，不再因为无障碍事件超过 2.5s 无新切换就回退到滞后的 UsageEvents！
        // （否则用户安安静静看 10s 呼吸窗时，UsageEvents 滞后返回旧的桌面 Launcher 会误把遮罩关掉，1 秒后又重新弹出）
        // 真正按 Home 或切回 Terra 会由无障碍实时事件或 MainActivity.onResume() 立刻收起。
        if (overlayController?.isActuallyShowing() == true && TerraGuardAccessibilityService.isConnected) {
            return
        }

        // 若无障碍服务已连接且刚刚上报过新鲜前台窗口（<= 2.5 秒），优先采用 0ms 实时真相，避免 UsageStats 滞后
        val nowElapsed = SystemClock.elapsedRealtime()
        val a11yPkg = TerraGuardAccessibilityService.lastEventPackage
        val a11yAgeMs = nowElapsed - TerraGuardAccessibilityService.lastEventElapsedMs
        if (TerraGuardAccessibilityService.isConnected && !a11yPkg.isNullOrBlank() && a11yAgeMs in 0L..2_500L) {
            evaluateForegroundPackage(a11yPkg, fromAccessibility = true)
            return
        }

        if (!hasUsageStatsPermission()) {
            if (!TerraGuardAccessibilityService.isConnected) {
                lastGuardDebugNote = "缺少「使用情况访问权限」或「无障碍」"
            }
            return
        }

        val topPackage = resolveCurrentForegroundPackage() ?: return
        evaluateForegroundPackage(topPackage, fromAccessibility = false)
    }

    private fun evaluateForegroundPackage(topPackage: String, fromAccessibility: Boolean) {
        if (!isShieldActive) {
            return
        }
        if (isTerraInForeground) {
            lastTriggeredPackage = null
            lastObservedPackage = packageName
            if (overlayController?.isActuallyShowing() == true) {
                overlayController?.dismiss()
            }
            return
        }
        if (isDeviceLocked()) {
            lastTriggeredPackage = null
            if (overlayController?.isActuallyShowing() == true) {
                overlayController?.dismiss()
            }
            return
        }

        lastObservedPackage = topPackage

        // 若呼吸遮罩当前正在展示（或已排队挂载），检查用户是否已真正切回 Terra（进程内前台态）或按 Home 回到桌面，若是则自动收起
        if (overlayController?.isActuallyShowing() == true) {
            val settled = (SystemClock.elapsedRealtime() - lastOverlayShownElapsedMs) >= OVERLAY_LAUNCHER_SETTLE_MS
            if (isTerraInForeground || (settled && isLauncherPackage(topPackage))) {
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

        // 点击「回到工作台」或刚切回 Terra 后的宽限期内，屏蔽滞后的 UsageStats 旧事件，防止连续误弹
        val nowElapsed = SystemClock.elapsedRealtime()
        if (!fromAccessibility && nowElapsed < suppressUntilElapsedMs) {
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

        val sourceTag = if (fromAccessibility) "无障碍极速" else "使用情况"
        lastTriggeredPackage = topPackage
        lastOverlayShownElapsedMs = SystemClock.elapsedRealtime()
        lastGuardDebugNote = "已拦截 $friendlyName ($sourceTag)"
        Log.i(TAG, "Intercepted blocked package ($sourceTag): $topPackage ($friendlyName)")

        overlayController?.show(
            anchorTitle = currentAnchorTitle,
            targetLabel = friendlyName,
            onReturnToWorkbench = {
                // 给予 3 秒切回宽限期，避免在 MainActivity 完成恢复且 UsageEvents 刷新前再次读取到旧的干扰包名
                suppressUntilElapsedMs = SystemClock.elapsedRealtime() + RETURN_GRACE_MS
                lastTriggeredPackage = null
                FeedCurtainManager.onFocusBreathingOverlayStateChanged(false)
                bringTerraToFront(fromCloudWakeup = false)
            },
            onProceedAnyway = {
                cooldownMap[topPackage] = System.currentTimeMillis() + COOLDOWN_MS
                // 专注期点击「仍要进入」后，立刻让防推荐流帷幕接管，避免在放行 5 分钟内滑进推荐流！
                FeedCurtainManager.onFocusBreathingOverlayStateChanged(false)
            },
            onShowFailed = {
                // 悬浮窗添加失败时立刻释放触发锁并发出高优兜底通知，绝不静默卡死
                lastTriggeredPackage = null
                lastGuardDebugNote = "悬浮窗拉起受阻（已回退通知提醒 $friendlyName）"
                FeedCurtainManager.onFocusBreathingOverlayStateChanged(false)
                showInterceptFallbackNotification(friendlyName)
            },
            shouldAbortBeforeAttach = {
                isTerraInForeground || !isShieldActive || isDeviceLocked()
            },
        )
        // 专注全屏呼吸窗拉起时，暂时让防推荐流帷幕退让，绝不叠窗
        FeedCurtainManager.onFocusBreathingOverlayStateChanged(true)
    }

    /**
     * 精准解析当前前台包名（彻底修复多 Activity 应用内部跳转 & 长停留盲区，深度适配 HarmonyOS / Android 12+）：
     * 1. 查询 300 秒窗口内的 UsageEvents，按 `packageName/className` 粒度维护当前活跃 Activity 集合，
     *    彻底避免 B站/抖音/微信/QQ 内切页面时旧 Activity 的 ACTIVITY_STOPPED 晚到 500ms 误将整个 App 判为后台；
     * 2. 严格剔除输入法/SystemUI/权限弹窗等瞬态系统覆层（避免掩盖真正的前台干扰应用），同时保留桌面 Launcher 切换；
     * 3. 锁屏后再解锁若无新 RESUMED 事件，不盲目回退到 24h 旧记录误判，避免锁屏前的旧应用记录污染当前前台。
     */
    private fun resolveCurrentForegroundPackage(): String? {
        val usm = getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
            ?: return lastKnownForegroundPkg
        val now = System.currentTimeMillis()

        val events = usm.queryEvents(now - 300_000L, now)
        val event = UsageEvents.Event()
        val activeActivities = HashMap<String, Pair<String, Long>>()
        var latestResumedPkg: String? = null
        var latestResumedTs = 0L
        var latestScreenOffTs = 0L

        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val pkg = event.packageName ?: continue
            if (event.eventType == UsageEvents.Event.SCREEN_NON_INTERACTIVE ||
                event.eventType == UsageEvents.Event.KEYGUARD_SHOWN
            ) {
                if (event.timeStamp >= latestScreenOffTs) {
                    latestScreenOffTs = event.timeStamp
                }
                activeActivities.clear()
                continue
            }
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

        // 2. 次选 300 秒内且发生在最近一次锁屏之后的最后一次 RESUMED 包名
        if (latestResumedPkg != null && latestResumedTs >= latestScreenOffTs) {
            lastKnownForegroundPkg = latestResumedPkg
            return latestResumedPkg
        }

        // 3. 长停留兜底：仅当最近未锁屏或已知不在安全界面时结合 24h INTERVAL_DAILY 校验
        if (latestScreenOffTs > 0L && latestResumedTs < latestScreenOffTs) {
            return lastKnownForegroundPkg
        }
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
