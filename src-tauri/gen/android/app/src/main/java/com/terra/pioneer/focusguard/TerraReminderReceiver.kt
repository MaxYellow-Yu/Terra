package com.terra.pioneer.focusguard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.util.Log

/**
 * 接收 AlarmManager 闹钟唤醒并立即触发到期的智能提醒通知。
 */
class TerraReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val appCtx = context.applicationContext
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val wl = try {
            pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Terra:ReminderWake")?.apply {
                setReferenceCounted(false)
                acquire(10_000L)
            }
        } catch (_: Throwable) {
            null
        }
        try {
            Log.i("TerraReminderReceiver", "Alarm wakeup received: ${intent?.action}")
            if (intent?.action == TerraReminderManager.ACTION_FIRE_TAVERN_EMPTY) {
                TerraReminderManager.fireTavernEmptyAlarmIfDue(appCtx)
            } else {
                TerraReminderManager.fireDueRemindersIfAny(appCtx)
            }
        } finally {
            try {
                if (wl?.isHeld == true) wl.release()
            } catch (_: Throwable) {
            }
        }
    }
}

/**
 * 手机重启、App 覆盖安装或时区变化后，自动重新注册智能提醒闹钟。
 */
class TerraReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val appCtx = context.applicationContext
        Log.i("TerraReminderBoot", "Rescheduling reminders & syncing guard after ${intent?.action}")
        TerraReminderManager.rescheduleAll(appCtx)
        // 开机或覆盖安装后，若无障碍服务已连接则顺带触发一次帷幕复检
        TerraGuardAccessibilityService.requestImmediateReevaluation()
    }
}
