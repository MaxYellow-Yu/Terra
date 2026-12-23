package com.terra.pioneer.focusguard

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews
import com.terra.pioneer.MainActivity
import com.terra.pioneer.R
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 《拓荒 / Terra》Android 2×2 桌面小组件（当日安排任务 + 一键点击任务直接进入专注）。
 */
class TodayTasksWidgetProvider : AppWidgetProvider() {

    companion object {
        private const val PREFS_NAME = "terra_today_widget_v1"
        private const val KEY_DATE_YMD = "widget_date_ymd"
        private const val KEY_TASKS_JSON = "widget_tasks_json"

        const val EXTRA_WIDGET_LAUNCH_FOCUS = "terra_widget_launch_focus"
        const val EXTRA_WIDGET_TASK_TYPE = "terra_widget_task_type"
        const val EXTRA_WIDGET_TASK_ID = "terra_widget_task_id"
        const val EXTRA_WIDGET_TASK_TITLE = "terra_widget_task_title"

        fun todayYmdLocal(): String {
            return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        }

        fun loadStoredTasksJson(context: Context): Pair<String, JSONArray> {
            val p = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val savedDate = p.getString(KEY_DATE_YMD, "").orEmpty()
            val raw = p.getString(KEY_TASKS_JSON, "[]").orEmpty()
            val arr = try {
                JSONArray(raw)
            } catch (_: Throwable) {
                JSONArray()
            }
            return Pair(savedDate, arr)
        }

        /** 由前端在任务/排序变更时实时同步，并立即刷新所有桌面 2×2 小组件实例 */
        fun saveTasksAndRefresh(context: Context, dateYmd: String?, tasksJson: String?) {
            val appCtx = context.applicationContext
            val cleanDate = dateYmd?.takeIf { it.isNotBlank() } ?: todayYmdLocal()
            val cleanJson = tasksJson?.takeIf { it.isNotBlank() } ?: "[]"
            val validArr = try {
                JSONArray(cleanJson)
            } catch (_: Throwable) {
                JSONArray()
            }
            appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_DATE_YMD, cleanDate)
                .putString(KEY_TASKS_JSON, validArr.toString())
                .apply()

            refreshAllWidgets(appCtx)
        }

        fun refreshAllWidgets(context: Context) {
            val appCtx = context.applicationContext
            val mgr = AppWidgetManager.getInstance(appCtx)
            val comp = ComponentName(appCtx, TodayTasksWidgetProvider::class.java)
            val ids = mgr.getAppWidgetIds(comp)
            if (ids.isEmpty()) return
            for (id in ids) {
                updateSingleWidget(appCtx, mgr, id)
            }
            mgr.notifyAppWidgetViewDataChanged(ids, R.id.widget_task_list)
        }

        fun updateSingleWidget(context: Context, mgr: AppWidgetManager, appWidgetId: Int) {
            val views = RemoteViews(context.packageName, R.layout.widget_today_tasks)
            val (savedDate, tasksArr) = loadStoredTasksJson(context)
            val today = todayYmdLocal()
            val isStaleDate = savedDate.isNotBlank() && savedDate != today
            val displayCount = if (isStaleDate) 0 else tasksArr.length()

            val shortDate = if (today.length >= 10) today.substring(5) else today
            views.setTextViewText(R.id.widget_title, "✦ 今日 $shortDate")
            views.setTextViewText(
                R.id.widget_count_badge,
                if (isStaleDate) "待刷新" else "${displayCount}项",
            )
            views.setTextViewText(
                R.id.widget_empty_view,
                if (isStaleDate) "新的一天已开启\n点此打开 Terra 同步今日日程" else "今日暂无安排任务\n点此打开 Terra 排期",
            )

            // 点击顶栏或空态打开 Terra 主界面
            val openAppIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val openAppPiFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val openAppPi = PendingIntent.getActivity(
                context,
                33000 + appWidgetId,
                openAppIntent,
                openAppPiFlags,
            )
            views.setOnClickPendingIntent(R.id.widget_header, openAppPi)
            views.setOnClickPendingIntent(R.id.widget_empty_view, openAppPi)

            // 绑定可滚动列表 RemoteViewsService
            val svcIntent = Intent(context, TodayTasksWidgetService::class.java).apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                data = Uri.parse(toUri(Intent.URI_INTENT_SCHEME))
            }
            @Suppress("DEPRECATION")
            views.setRemoteAdapter(R.id.widget_task_list, svcIntent)
            views.setEmptyView(R.id.widget_task_list, R.id.widget_empty_view)

            // 为列表项配置 PendingIntent 模板（Android 12+ 必须 FLAG_MUTABLE 才能透传 fillInIntent 参数！）
            val itemTemplateIntent = Intent(context, MainActivity::class.java).apply {
                action = "com.terra.pioneer.ACTION_WIDGET_LAUNCH_FOCUS"
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val templateFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val templatePi = PendingIntent.getActivity(
                context,
                33500 + appWidgetId,
                itemTemplateIntent,
                templateFlags,
            )
            views.setPendingIntentTemplate(R.id.widget_task_list, templatePi)

            mgr.updateAppWidget(appWidgetId, views)
        }
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (appWidgetId in appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId)
        }
        appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetIds, R.id.widget_task_list)
    }
}
