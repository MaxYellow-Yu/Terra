package com.terra.pioneer.focusguard

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import com.terra.pioneer.MainActivity
import com.terra.pioneer.R

/**
 * 《拓荒 / Terra》Android 1×1 一键自由专注桌面微件：
 * 点一下跳过全部选任务流程，直接以「5 分钟无压起飞」盲开专注，干完再多选归档。
 */
class QuickFocusWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        for (appWidgetId in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_quick_focus)
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                action = "com.terra.pioneer.ACTION_WIDGET_BLIND_FOCUS"
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_LAUNCH_FOCUS, true)
                putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_TYPE, "blind")
                putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_ID, "blind_quick")
                putExtra(
                    TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_TITLE,
                    "自由探索 · 先干 5 分钟试试",
                )
            }
            val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pi = PendingIntent.getActivity(
                context,
                34200 + appWidgetId,
                launchIntent,
                piFlags,
            )
            views.setOnClickPendingIntent(R.id.widget_quick_focus_root, pi)
            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
