package com.terra.pioneer.focusguard

import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.terra.pioneer.R
import org.json.JSONObject

/**
 * 为 2×2「今日任务」桌面小组件提供可滚动列表数据与单行一键专注点击事件。
 */
class TodayTasksWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory {
        return TodayTasksRemoteViewsFactory(applicationContext)
    }
}

private class TodayTasksRemoteViewsFactory(
    private val context: Context,
) : RemoteViewsService.RemoteViewsFactory {

    private val items = ArrayList<JSONObject>()

    override fun onCreate() {
        loadItems()
    }

    override fun onDataSetChanged() {
        loadItems()
    }

    private fun loadItems() {
        items.clear()
        val (savedDate, arr) = TodayTasksWidgetProvider.loadStoredTasksJson(context)
        val today = TodayTasksWidgetProvider.todayYmdLocal()
        if (savedDate.isNotBlank() && savedDate != today) {
            return
        }
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            items.add(obj)
        }
    }

    override fun onDestroy() {
        items.clear()
    }

    override fun getCount(): Int = items.size

    override fun getViewAt(position: Int): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_today_task_item)
        if (position < 0 || position >= items.size) return views

        val obj = items[position]
        val taskType = obj.optString("taskType", "bounty")
        val taskId = obj.optString("taskId", "")
        val title = obj.optString("title", "未命名任务")
        val subtitle = obj.optString("subtitle", "")
        val isUrgent = obj.optBoolean("isUrgent", false)
        val isRolledOver = obj.optBoolean("isRolledOver", false)

        val prefix = when {
            isRolledOver -> "↺ "
            isUrgent -> "⚡ "
            taskType == "node" -> "✦ "
            else -> ""
        }
        views.setTextViewText(R.id.widget_item_title, "$prefix$title")
        views.setTextViewText(R.id.widget_item_subtitle, subtitle.ifBlank { if (taskType == "node") "探索节点" else "今日赏金" })
        views.setInt(
            R.id.widget_item_root,
            "setBackgroundResource",
            if (isRolledOver || isUrgent) R.drawable.widget_task_row_urgent_bg else R.drawable.widget_task_row_bg,
        )

        val fillInIntent = Intent().apply {
            putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_LAUNCH_FOCUS, true)
            putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_TYPE, taskType)
            putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_ID, taskId)
            putExtra(TodayTasksWidgetProvider.EXTRA_WIDGET_TASK_TITLE, title)
        }
        views.setOnClickFillInIntent(R.id.widget_item_root, fillInIntent)
        return views
    }

    override fun getLoadingView(): RemoteViews? = null

    override fun getViewTypeCount(): Int = 1

    override fun getItemId(position: Int): Long = position.toLong()

    override fun hasStableIds(): Boolean = false
}
