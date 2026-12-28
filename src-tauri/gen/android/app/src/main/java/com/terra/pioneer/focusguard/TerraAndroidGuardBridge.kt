package com.terra.pioneer.focusguard

import android.app.Activity
import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.util.Log
import android.view.WindowManager
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject

/**
 * 《拓荒 / Terra》Android 原生防干扰与权限桥接（注入 Tauri WebView 的 JavascriptInterface）。
 *
 * 完整支持：
 * 1. checkPermissions() / getGuardStatus()：读取 UsageStats、悬浮窗、电池优化豁免与前台护航服务运行状态；
 * 2. requestUsageStatsPermission() / requestOverlayPermission() / requestIgnoreBatteryOptimizations()；
 * 3. startFocusGuard() / updateFocusGuardRules() / stopFocusGuard()：通过 FocusGuardForegroundService 后台保活拦截；
 * 4. getInstalledApps()：读取本机桌面可启动应用列表（名称 + 包名），供用户一键勾选屏蔽；
 * 5. previewBreathingOverlay()：真机预览原生 SYSTEM_ALERT_WINDOW 10 秒呼吸遮罩。
 */
class TerraAndroidGuardBridge(private val activity: Activity) {

    companion object {
        private const val TAG = "TerraGuardBridge"

        val DEFAULT_BLOCKED_PACKAGES = setOf(
            "tv.danmaku.bili",
            "com.ss.android.ugc.aweme",
            "com.xingin.xhs",
            "com.zhihu.android",
            "com.sina.weibo",
            "com.google.android.youtube",
            "com.tencent.mm",
            "com.tencent.mobileqq",
            "com.miHoYo.Yuanshen",
            "com.tencent.tmgp.sgame",
        )
    }

    private val overlayController by lazy { BreathingOverlayController(activity.applicationContext) }

    @Volatile
    private var keepScreenOnEnabled: Boolean = false

    @Volatile
    private var pendingWidgetFocusJson: String = ""

    fun setPendingWidgetFocus(taskType: String, taskId: String, taskTitle: String) {
        pendingWidgetFocusJson = JSONObject().apply {
            put("taskType", taskType)
            put("taskId", taskId)
            put("taskTitle", taskTitle)
        }.toString()
    }

    @JavascriptInterface
    fun checkPermissions(): String {
        val obj = JSONObject().apply {
            put("usageStatsGranted", hasUsageStatsPermission())
            put("overlayGranted", hasOverlayPermission())
            put("notificationsGranted", TerraReminderManager.hasNotificationPermission(activity.applicationContext))
            put("batteryOptimizationIgnored", isIgnoringBatteryOptimizations())
            put("accessibilityEnabled", TerraGuardAccessibilityService.isServiceEnabled(activity.applicationContext))
            put("guardRunning", FocusGuardForegroundService.isRunning)
            put("shieldActive", FocusGuardForegroundService.isShieldActive)
            put("localFocusActive", FocusGuardForegroundService.isLocalFocusActive)
            put("remoteFocusActive", FocusGuardForegroundService.isRemoteFocusActive)
            put("blockedCount", FocusGuardForegroundService.blockedPackages.size)
            put("lastObservedPackage", FocusGuardForegroundService.lastObservedPackage ?: "")
            put("lastCloudPollStatus", FocusGuardForegroundService.lastCloudPollStatus)
            put("lastGuardDebugNote", FocusGuardForegroundService.lastGuardDebugNote)
            put("feedCurtainCanReadContent", TerraGuardAccessibilityService.canReadWindowContent)
            put("feedCurtainStatusNote", FeedCurtainManager.lastStatusNote)
            put("recordAudioGranted", LectureListenService.hasRecordPermission(activity.applicationContext))
            put("lectureListenRunning", LectureListenService.isRunning)
            put("platform", "android")
        }
        return obj.toString()
    }

    @JavascriptInterface
    fun requestUsageStatsPermission(): String {
        Log.i(TAG, "requestUsageStatsPermission invoked")
        val pkgUri = Uri.parse("package:${activity.packageName}")
        val candidates = listOf(
            Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, pkgUri),
            Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri),
        )
        return launchFirstAvailableIntent(candidates, "usage_stats")
    }

    @JavascriptInterface
    fun requestOverlayPermission(): String {
        Log.i(TAG, "requestOverlayPermission invoked")
        val pkgUri = Uri.parse("package:${activity.packageName}")
        val candidates = listOf(
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri),
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri),
        )
        return launchFirstAvailableIntent(candidates, "overlay")
    }

    @JavascriptInterface
    fun requestIgnoreBatteryOptimizations(): String {
        Log.i(TAG, "requestIgnoreBatteryOptimizations invoked")
        val pkgUri = Uri.parse("package:${activity.packageName}")
        val candidates = mutableListOf<Intent>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            candidates.add(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri))
            candidates.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
        candidates.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri))
        return launchFirstAvailableIntent(candidates, "battery_opt")
    }

    @JavascriptInterface
    fun requestAccessibilityPermission(): String {
        Log.i(TAG, "requestAccessibilityPermission invoked")
        val pkgUri = Uri.parse("package:${activity.packageName}")
        val candidates = listOf(
            Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri),
        )
        return launchFirstAvailableIntent(candidates, "accessibility")
    }

    @JavascriptInterface
    fun requestAutoStartSettings(): String {
        Log.i(TAG, "requestAutoStartSettings invoked")
        val pkgUri = Uri.parse("package:${activity.packageName}")
        val candidates = listOf(
            Intent().setClassName(
                "com.huawei.systemmanager",
                "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            ),
            Intent().setClassName(
                "com.huawei.systemmanager",
                "com.huawei.systemmanager.optimize.bootstart.BootStartActivity",
            ),
            Intent().setClassName(
                "com.hihonor.systemmanager",
                "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
            ),
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri),
        )
        return launchFirstAvailableIntent(candidates, "auto_start")
    }

    @JavascriptInterface
    fun startFocusGuard(anchorTitle: String?, blockedPackagesJson: String?): String {
        val title = anchorTitle?.takeIf { it.isNotBlank() } ?: "当前专注探索任务"
        val parsed = parsePackageSet(blockedPackagesJson)
        val pkgs = if (parsed.isNotEmpty()) parsed else DEFAULT_BLOCKED_PACKAGES
        FocusGuardForegroundService.startOrUpdate(activity.applicationContext, title, pkgs)

        return JSONObject().apply {
            put("active", true)
            put("usageStatsGranted", hasUsageStatsPermission())
            put("overlayGranted", hasOverlayPermission())
            put("blockedCount", pkgs.size)
        }.toString()
    }

    @JavascriptInterface
    fun updateFocusGuardRules(blockedPackagesJson: String?): String {
        val parsed = parsePackageSet(blockedPackagesJson)
        val pkgs = if (parsed.isNotEmpty()) parsed else DEFAULT_BLOCKED_PACKAGES
        FocusGuardForegroundService.updateRulesIfRunning(activity.applicationContext, pkgs)
        return "ok"
    }

    @JavascriptInterface
    fun stopFocusGuard(): String {
        FocusGuardForegroundService.stopLocalFocus(activity.applicationContext)
        overlayController.dismiss()
        return "ok"
    }

    @JavascriptInterface
    fun getNativeRefreshedAuthTokens(): String {
        return try {
            FocusGuardForegroundService.getNativeRefreshedAuthJson(activity.applicationContext)
        } catch (t: Throwable) {
            Log.w(TAG, "getNativeRefreshedAuthTokens error", t)
            ""
        }
    }

    @JavascriptInterface
    fun syncWebViewAuthTokens(accessToken: String?, refreshToken: String?): String {
        return try {
            FocusGuardForegroundService.updateTokensFromWebView(
                activity.applicationContext,
                accessToken.orEmpty(),
                refreshToken.orEmpty(),
            )
            "ok"
        } catch (t: Throwable) {
            Log.w(TAG, "syncWebViewAuthTokens error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun configureCloudFocusSync(configJson: String?): String {
        if (configJson.isNullOrBlank()) return "empty"
        return try {
            val obj = JSONObject(configJson)
            val supaUrl = obj.optString("supabaseUrl", "")
            val supaAnon = obj.optString("supabaseAnonKey", "")
            val accessToken = obj.optString("accessToken", "")
            val refreshToken = obj.optString("refreshToken", "")
            val userId = obj.optString("userId", "")
            val guardEnabled = obj.optBoolean("guardEnabled", true)
            val alwaysOn = obj.optBoolean("alwaysOnAndroid", false)
            val localFocus = obj.optBoolean("localFocusActive", false)
            val localAnchor = obj.optString("localAnchorTitle", "当前专注探索任务")
            val pkgsArr = obj.optJSONArray("blockedPackages")
            val pkgs = if (pkgsArr != null) {
                buildSet {
                    for (i in 0 until pkgsArr.length()) {
                        val p = pkgsArr.optString(i).trim()
                        if (p.isNotEmpty()) add(p)
                    }
                }
            } else {
                emptySet()
            }
            FocusGuardForegroundService.configureCloudSync(
                context = activity.applicationContext,
                supabaseUrl = supaUrl,
                supabaseAnonKey = supaAnon,
                accessToken = accessToken,
                refreshToken = refreshToken,
                userId = userId,
                packages = pkgs,
                guardEnabled = guardEnabled,
                alwaysOnAndroid = alwaysOn,
                localFocusActive = localFocus,
                localAnchorTitle = localAnchor,
            )
            "ok"
        } catch (t: Throwable) {
            Log.w(TAG, "configureCloudFocusSync error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun syncSmartReminders(remindersJson: String?): String {
        return try {
            val count = TerraReminderManager.saveAndReschedule(activity.applicationContext, remindersJson)
            "ok:$count"
        } catch (t: Throwable) {
            Log.w(TAG, "syncSmartReminders error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun postSystemNotification(title: String?, body: String?, dedupeKey: String?): String {
        return try {
            val ok = TerraReminderManager.postInstantNotification(
                activity.applicationContext,
                title.orEmpty(),
                body.orEmpty(),
                dedupeKey?.takeIf { it.isNotBlank() } ?: "instant:${System.currentTimeMillis()}",
            )
            if (ok) "ok" else "failed"
        } catch (t: Throwable) {
            Log.w(TAG, "postSystemNotification error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun syncTavernEmptyAlert(triggerAtMs: Long, title: String?, body: String?): String {
        return try {
            TerraReminderManager.syncTavernEmptyAlert(
                activity.applicationContext,
                triggerAtMs,
                title?.takeIf { it.isNotBlank() } ?: "🍽️ 暖灯小馆存粮已耗尽",
                body?.takeIf { it.isNotBlank() }
                    ?: "餐台上的食物已被居民吃光啦！长时间吃不到食物会降低幸福度，快回主城补充美食吧。",
            )
            "ok"
        } catch (t: Throwable) {
            Log.w(TAG, "syncTavernEmptyAlert error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun sendTestReminderNotification(): String {
        return try {
            if (TerraReminderManager.sendTestNotification(activity.applicationContext)) "ok" else "failed"
        } catch (t: Throwable) {
            Log.w(TAG, "sendTestReminderNotification error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun requestNotificationPermission(): String {
        Log.i(TAG, "requestNotificationPermission invoked")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !TerraReminderManager.hasNotificationPermission(activity.applicationContext)
        ) {
            activity.runOnUiThread {
                try {
                    activity.requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 20270)
                } catch (_: Throwable) {
                }
            }
        }
        val pkgUri = Uri.parse("package:${activity.packageName}")
        val candidates = mutableListOf<Intent>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            candidates.add(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                },
            )
        }
        candidates.add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri))
        return launchFirstAvailableIntent(candidates, "notifications")
    }

    @JavascriptInterface
    fun getInstalledApps(): String {
        return try {
            val pm = activity.packageManager
            val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
                addCategory(Intent.CATEGORY_LAUNCHER)
            }
            val resolved = pm.queryIntentActivities(mainIntent, 0)
            val seen = HashSet<String>()
            data class AppItem(val pkg: String, val label: String, val isUserApp: Boolean)
            val items = mutableListOf<AppItem>()

            for (ri in resolved) {
                val pkg = ri.activityInfo?.packageName ?: continue
                if (pkg == activity.packageName || !seen.add(pkg)) continue
                val label = try {
                    ri.loadLabel(pm).toString().ifBlank { pkg }
                } catch (_: Throwable) {
                    pkg
                }
                val flags = ri.activityInfo?.applicationInfo?.flags ?: 0
                val isUserApp = (flags and ApplicationInfo.FLAG_SYSTEM) == 0 ||
                    (flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
                items.add(AppItem(pkg, label, isUserApp))
            }

            // 第三方娱乐/社交应用优先排在前面，其次按名称排序
            items.sortWith(
                compareByDescending<AppItem> { DEFAULT_BLOCKED_PACKAGES.contains(it.pkg) }
                    .thenByDescending { it.isUserApp }
                    .thenBy { it.label.lowercase() },
            )

            val arr = JSONArray()
            for (item in items) {
                arr.put(
                    JSONObject().apply {
                        put("packageName", item.pkg)
                        put("label", item.label)
                        put("isUserApp", item.isUserApp)
                    },
                )
            }
            arr.toString()
        } catch (t: Throwable) {
            Log.w(TAG, "getInstalledApps error", t)
            "[]"
        }
    }

    @JavascriptInterface
    fun updateFeedCurtainConfig(configJson: String?): String {
        return try {
            if (FeedCurtainManager.updateConfigFromJson(activity.applicationContext, configJson)) {
                "ok"
            } else {
                "invalid"
            }
        } catch (t: Throwable) {
            Log.w(TAG, "updateFeedCurtainConfig error", t)
            "error"
        }
    }

    @JavascriptInterface
    fun getFeedCurtainStatus(): String {
        return try {
            FeedCurtainManager.getStatusSummaryJson(activity.applicationContext)
        } catch (t: Throwable) {
            Log.w(TAG, "getFeedCurtainStatus error", t)
            "{}"
        }
    }

    @JavascriptInterface
    fun previewFeedCurtainBreathing(): String {
        if (!hasOverlayPermission()) {
            return "no_overlay_permission"
        }
        return if (FeedCurtainManager.previewExpiredBreathingCurtain(activity.applicationContext)) {
            "shown"
        } else {
            "failed"
        }
    }

    @JavascriptInterface
    fun previewBreathingOverlay(anchorTitle: String?, targetLabel: String?): String {
        if (!hasOverlayPermission()) {
            return "no_overlay_permission"
        }
        val title = anchorTitle?.takeIf { it.isNotBlank() } ?: FocusGuardForegroundService.currentAnchorTitle
        val target = targetLabel?.takeIf { it.isNotBlank() } ?: "哔哩哔哩 - 推荐视频"
        overlayController.show(
            anchorTitle = title,
            targetLabel = target,
            onReturnToWorkbench = {
                bringAppToFront()
            },
            onProceedAnyway = {},
        )
        return "shown"
    }

    @JavascriptInterface
    fun setKeepScreenOn(enabled: Boolean): String {
        keepScreenOnEnabled = enabled
        activity.runOnUiThread {
            try {
                if (enabled) {
                    activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "setKeepScreenOn($enabled) error", t)
            }
        }
        return if (enabled) "on" else "off"
    }

    // ==================== 水课代听（Android 原生息屏后台录音 + 震动通知） ====================

    @JavascriptInterface
    fun hasRecordAudioPermission(): Boolean {
        return LectureListenService.hasRecordPermission(activity.applicationContext)
    }

    @JavascriptInterface
    fun requestRecordAudioPermission(): String {
        if (LectureListenService.hasRecordPermission(activity.applicationContext)) {
            return "granted"
        }
        activity.runOnUiThread {
            try {
                androidx.core.app.ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(android.Manifest.permission.RECORD_AUDIO),
                    20272,
                )
            } catch (t: Throwable) {
                Log.w(TAG, "requestRecordAudioPermission warning", t)
            }
        }
        return "requested"
    }

    @JavascriptInterface
    fun startLectureListen(configJson: String?): String {
        if (!LectureListenService.hasRecordPermission(activity.applicationContext)) {
            return "no_record_permission"
        }
        return try {
            val intent = Intent(activity.applicationContext, LectureListenService::class.java).apply {
                action = LectureListenService.ACTION_START
                putExtra(LectureListenService.EXTRA_CONFIG_JSON, configJson.orEmpty())
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.applicationContext.startForegroundService(intent)
            } else {
                activity.applicationContext.startService(intent)
            }
            "ok"
        } catch (t: Throwable) {
            Log.e(TAG, "startLectureListen failed", t)
            "error:${t.message ?: t.javaClass.simpleName}"
        }
    }

    @JavascriptInterface
    fun pauseLectureListen(paused: Boolean): String {
        return try {
            val intent = Intent(activity.applicationContext, LectureListenService::class.java).apply {
                action = LectureListenService.ACTION_PAUSE
                putExtra(LectureListenService.EXTRA_PAUSED, paused)
            }
            activity.applicationContext.startService(intent)
            "ok"
        } catch (t: Throwable) {
            "error:${t.message}"
        }
    }

    @JavascriptInterface
    fun stopLectureListen(): String {
        val snapBeforeStop = LectureListenService.getSnapshotJson()
        try {
            val intent = Intent(activity.applicationContext, LectureListenService::class.java).apply {
                action = LectureListenService.ACTION_STOP
            }
            activity.applicationContext.startService(intent)
        } catch (t: Throwable) {
            Log.w(TAG, "stopLectureListen warning", t)
        }
        return snapBeforeStop
    }

    @JavascriptInterface
    fun getLectureListenSnapshot(): String {
        return LectureListenService.getSnapshotJson()
    }

    @JavascriptInterface
    fun postLectureAlertNotification(title: String?, body: String?, urgent: Boolean): String {
        return try {
            LectureListenService.postSilentVibrateAlert(
                context = activity.applicationContext,
                title = title?.ifBlank { "⚡ 课堂重点提醒" } ?: "⚡ 课堂重点提醒",
                body = body.orEmpty(),
                urgent = urgent,
            )
            "ok"
        } catch (t: Throwable) {
            "error:${t.message}"
        }
    }

    // ==================== 2×2 桌面小组件：同步当日任务 + 一键专注消费 ====================

    @JavascriptInterface
    fun syncTodayTasksWidget(dateYmd: String?, tasksJson: String?): String {
        return try {
            TodayTasksWidgetProvider.saveTasksAndRefresh(
                activity.applicationContext,
                dateYmd,
                tasksJson,
            )
            "ok"
        } catch (t: Throwable) {
            Log.w(TAG, "syncTodayTasksWidget error", t)
            "error:${t.message}"
        }
    }

    @JavascriptInterface
    fun consumePendingWidgetFocus(): String {
        val current = pendingWidgetFocusJson
        pendingWidgetFocusJson = ""
        return current
    }

    fun reapplyKeepScreenOnIfNeeded() {
        if (keepScreenOnEnabled) {
            activity.runOnUiThread {
                try {
                    activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } catch (_: Throwable) {
                }
            }
        }
    }

    fun dispose() {
        keepScreenOnEnabled = false
        activity.runOnUiThread {
            try {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } catch (_: Throwable) {
            }
        }
        overlayController.dismiss()
    }

    private fun launchFirstAvailableIntent(candidates: List<Intent>, tag: String): String {
        val resultRef = arrayOf("ok")
        val latch = java.util.concurrent.CountDownLatch(1)
        activity.runOnUiThread {
            var launched = false
            var lastError: String? = null
            for (intent in candidates) {
                try {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    activity.startActivity(intent)
                    launched = true
                    Log.i(TAG, "Opened system settings for $tag via ${intent.action} (${intent.data})")
                    break
                } catch (t: Throwable) {
                    lastError = t.message ?: t.javaClass.simpleName
                    Log.w(TAG, "Intent failed for $tag: ${intent.action} -> $lastError")
                }
            }
            if (!launched) {
                resultRef[0] = "error:${lastError ?: "no_settings_activity"}"
            }
            latch.countDown()
        }
        try {
            latch.await(1500, java.util.concurrent.TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
        }
        return resultRef[0]
    }

    private fun hasOverlayPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(activity)
        } else {
            true
        }
    }

    private fun isIgnoringBatteryOptimizations(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return pm.isIgnoringBatteryOptimizations(activity.packageName)
    }

    private fun hasUsageStatsPermission(): Boolean {
        val appOps = activity.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
            ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            @Suppress("DEPRECATION")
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

    private fun parsePackageSet(json: String?): Set<String> {
        if (json.isNullOrBlank()) return emptySet()
        return try {
            val arr = JSONArray(json)
            buildSet {
                for (i in 0 until arr.length()) {
                    val pkg = arr.optString(i).trim()
                    if (pkg.isNotEmpty()) add(pkg)
                }
            }
        } catch (_: Throwable) {
            emptySet()
        }
    }

    private fun bringAppToFront() {
        val launch = activity.packageManager.getLaunchIntentForPackage(activity.packageName)
        launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        if (launch != null) {
            activity.startActivity(launch)
        }
    }
}
