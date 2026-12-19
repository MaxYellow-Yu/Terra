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
            TerraReminderManager.fireDueRemindersIfAny(appCtx)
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
        Log.i("TerraReminderBoot", "Rescheduling reminders after ${intent?.action}")
        TerraReminderManager.rescheduleAll(context.applicationContext)
    }
}
