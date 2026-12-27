package com.terra.pioneer.focusguard

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi
import com.terra.pioneer.MainActivity

/**
 * 《拓荒 / Terra》Android 下拉通知栏快捷磁贴（Quick Settings Tile）：
 * 无需先找图标或挑任务，像开手电筒一样下拉点一下立刻盲开 5 分钟无压自由专注。
 */
@RequiresApi(Build.VERSION_CODES.N)
class QuickBlindFocusTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        refreshTileState()
    }

    override fun onClick() {
        super.onClick()
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            action = "com.terra.pioneer.ACTION_QUICK_BLIND_FOCUS"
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

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val pi = PendingIntent.getActivity(
                    this,
                    34101,
                    launchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                startActivityAndCollapse(pi)
            } else {
                @Suppress("DEPRECATION")
                startActivityAndCollapse(launchIntent)
            }
        } catch (_: Throwable) {
            startActivity(launchIntent)
        }
    }

    private fun refreshTileState() {
        val tile = qsTile ?: return
        val focusing = FocusGuardForegroundService.isLocalFocusActive
        tile.label = if (focusing) "拓荒·专注中" else "拓荒·一键专注"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = if (focusing) "点此返回结算" else "盲开自由专注"
        }
        tile.state = if (focusing) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.updateTile()
    }
}
