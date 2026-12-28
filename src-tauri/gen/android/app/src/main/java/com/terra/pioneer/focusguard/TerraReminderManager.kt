package com.terra.pioneer.focusguard

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.terra.pioneer.MainActivity
import com.terra.pioneer.R
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

/**
 * 《拓荒 / Terra》Android 原生智能提醒调度与通知中心：
 *
 * 支持三类提醒并自动通过 AlarmManager + 后台护航服务双重保障推送高优系统通知：
 * 1. daily（每日定时提醒）：按 HH:mm 与可选星期每天触发，触发后自动续约下一次；
 * 2. deadline（截止前低频提醒）：在 DDL 之前按间隔（默认 12h，自动避开夜间 23:00-08:00）低频温柔提醒，临近 2h/30m 最后一次提醒；
 * 3. event（会议/日程前提醒）：在 eventStartAt 之前按 leadMinutes（默认提前 30 分钟、10 分钟）依次提醒。
 */
object TerraReminderManager {
    private const val TAG = "TerraReminderMgr"
    private const val PREFS_NAME = "terra_smart_reminders_v1"
    private const val KEY_REMINDERS_JSON = "reminders_json"
    private const val KEY_FIRED_KEYS = "fired_keys_v1"
    private const val KEY_TAVERN_EMPTY_AT_MS = "tavern_empty_at_ms"
    private const val KEY_TAVERN_EMPTY_TITLE = "tavern_empty_title"
    private const val KEY_TAVERN_EMPTY_BODY = "tavern_empty_body"

    const val CHANNEL_ID = "terra_smart_reminders_channel"
    const val ACTION_FIRE_REMINDER = "com.terra.pioneer.focusguard.FIRE_SMART_REMINDER"
    const val ACTION_FIRE_TAVERN_EMPTY = "com.terra.pioneer.focusguard.FIRE_TAVERN_EMPTY"
    private const val ALARM_REQUEST_CODE = 20269
    private const val TAVERN_ALARM_REQUEST_CODE = 20270
    private const val BASE_NOTIFICATION_ID = 31000
    private const val DUE_WINDOW_PAST_MS = 12 * 60 * 1000L
    private const val DUE_WINDOW_FUTURE_MS = 20 * 1000L

    private val lock = Any()

    data class TriggerSlot(
        val reminderId: String,
        val triggerKey: String,
        val triggerAtMs: Long,
        val notifTitle: String,
        val notifBody: String,
    )

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun hasNotificationPermission(context: Context): Boolean {
        val appCtx = context.applicationContext
        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !nm.areNotificationsEnabled()) {
            return false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(
                appCtx,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
        }
        return true
    }

    fun ensureNotificationChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(
            CHANNEL_ID,
            "拓荒 · 智能提醒消息",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "每日定时、截止前低频提醒与会议日程前通知"
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 260L, 140L, 260L)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setShowBadge(true)
        }
        nm.createNotificationChannel(ch)
    }

    /** 保存最新提醒列表（若内容无变化则跳过），立即触发到期检查并重建下一次闹钟 */
    fun saveAndReschedule(context: Context, remindersJson: String?): Int {
        val appCtx = context.applicationContext
        val cleanJson = if (remindersJson.isNullOrBlank()) "[]" else remindersJson.trim()
        // 校验是否为合法 JSONArray
        val parsedArray = try {
            JSONArray(cleanJson)
        } catch (t: Throwable) {
            Log.w(TAG, "Invalid remindersJson ignored: ${t.message}")
            return 0
        }
        synchronized(lock) {
            val p = prefs(appCtx)
            val prev = p.getString(KEY_REMINDERS_JSON, null)
            if (prev != cleanJson) {
                p.edit().putString(KEY_REMINDERS_JSON, cleanJson).apply()
                Log.i(TAG, "Saved ${parsedArray.length()} smart reminders")
            }
        }
        fireDueRemindersIfAny(appCtx)
        return parsedArray.length()
    }

    fun rescheduleAll(context: Context) {
        fireDueRemindersIfAny(context.applicationContext)
        fireTavernEmptyAlarmIfDue(context.applicationContext)
    }

    /** 立即推送一条高优系统通知（如暖灯小馆食物刚被耗尽） */
    fun postInstantNotification(
        context: Context,
        title: String,
        body: String,
        dedupeKey: String,
    ): Boolean {
        val appCtx = context.applicationContext
        val slot = TriggerSlot(
            reminderId = dedupeKey,
            triggerKey = dedupeKey,
            triggerAtMs = System.currentTimeMillis(),
            notifTitle = title.ifBlank { "🍽️ 暖灯小馆存粮已耗尽" },
            notifBody = body.ifBlank { "餐台食物已被居民吃光啦，快回主城补充美食吧！" },
        )
        return postReminderNotification(appCtx, slot)
    }

    /**
     * 预测并预约「暖灯小馆食物耗尽」系统闹钟通知：
     * - triggerAtMs <= 0：取消预约（例如已补货无耗尽风险或尚未建成小馆）；
     * - triggerAtMs > now：持久化并注册 AlarmManager，即便彻底关闭 Terra 也能在餐台见底瞬间准时推送通知！
     */
    fun syncTavernEmptyAlert(
        context: Context,
        triggerAtMs: Long,
        title: String,
        body: String,
    ) {
        val appCtx = context.applicationContext
        synchronized(lock) {
            val p = prefs(appCtx)
            if (triggerAtMs <= 0L) {
                p.edit()
                    .remove(KEY_TAVERN_EMPTY_AT_MS)
                    .remove(KEY_TAVERN_EMPTY_TITLE)
                    .remove(KEY_TAVERN_EMPTY_BODY)
                    .apply()
                cancelTavernEmptyAlarm(appCtx)
                return
            }
            p.edit()
                .putLong(KEY_TAVERN_EMPTY_AT_MS, triggerAtMs)
                .putString(KEY_TAVERN_EMPTY_TITLE, title)
                .putString(KEY_TAVERN_EMPTY_BODY, body)
                .apply()
            val nowMs = System.currentTimeMillis()
            if (triggerAtMs <= nowMs + 5_000L) {
                postInstantNotification(
                    appCtx,
                    title,
                    body,
                    "tavern_empty:$triggerAtMs",
                )
                p.edit().remove(KEY_TAVERN_EMPTY_AT_MS).apply()
                cancelTavernEmptyAlarm(appCtx)
            } else {
                scheduleTavernEmptyAlarm(appCtx, triggerAtMs)
            }
        }
    }

    fun fireTavernEmptyAlarmIfDue(context: Context) {
        val appCtx = context.applicationContext
        synchronized(lock) {
            val p = prefs(appCtx)
            val triggerAtMs = p.getLong(KEY_TAVERN_EMPTY_AT_MS, 0L)
            if (triggerAtMs <= 0L) return
            val title = p.getString(KEY_TAVERN_EMPTY_TITLE, "🍽️ 暖灯小馆存粮已耗尽").orEmpty()
            val body = p.getString(
                KEY_TAVERN_EMPTY_BODY,
                "餐台上的美食已被居民吃光啦！长时间吃不到食物会降低幸福度，快回主城做饭补货吧。",
            ).orEmpty()
            val nowMs = System.currentTimeMillis()
            if (triggerAtMs <= nowMs + 30_000L) {
                postInstantNotification(
                    appCtx,
                    title,
                    body,
                    "tavern_empty:$triggerAtMs",
                )
                p.edit().remove(KEY_TAVERN_EMPTY_AT_MS).apply()
                cancelTavernEmptyAlarm(appCtx)
            } else {
                scheduleTavernEmptyAlarm(appCtx, triggerAtMs)
            }
        }
    }

    private fun buildTavernAlarmPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, TerraReminderReceiver::class.java).apply {
            action = ACTION_FIRE_TAVERN_EMPTY
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getBroadcast(context, TAVERN_ALARM_REQUEST_CODE, intent, flags)
    }

    private fun scheduleTavernEmptyAlarm(context: Context, triggerAtMs: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = buildTavernAlarmPendingIntent(context)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                val showIntent = Intent(context, MainActivity::class.java)
                val showPi = PendingIntent.getActivity(
                    context,
                    TAVERN_ALARM_REQUEST_CODE + 1,
                    showIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAtMs, showPi), pi)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            }
            Log.i(TAG, "Scheduled tavern-empty alarm at $triggerAtMs (in ${(triggerAtMs - System.currentTimeMillis()) / 1000}s)")
        } catch (t: Throwable) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
                }
            } catch (t2: Throwable) {
                Log.w(TAG, "Failed to schedule tavern-empty alarm: ${t2.message}")
            }
        }
    }

    private fun cancelTavernEmptyAlarm(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        try {
            am.cancel(buildTavernAlarmPendingIntent(context))
        } catch (_: Throwable) {
        }
    }

    /** 检查并发送当前已到期的提醒（带去重防重复触发），同时为最近一条未来提醒注册系统 AlarmManager */
    fun fireDueRemindersIfAny(context: Context) {
        val appCtx = context.applicationContext
        val nowMs = System.currentTimeMillis()
        synchronized(lock) {
            val p = prefs(appCtx)
            val raw = p.getString(KEY_REMINDERS_JSON, "[]").orEmpty()
            val arr = try {
                JSONArray(raw)
            } catch (_: Throwable) {
                return
            }

            val firedSet = loadFiredKeys(p).toMutableSet()
            var firedChanged = false
            var earliestNextTriggerMs = Long.MAX_VALUE

            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                if (!obj.optBoolean("enabled", true)) continue

                val slots = computeUpcomingAndDueSlots(obj, nowMs)
                for (slot in slots) {
                    if (firedSet.contains(slot.triggerKey)) continue
                    val delta = slot.triggerAtMs - nowMs
                    if (delta in -DUE_WINDOW_PAST_MS..DUE_WINDOW_FUTURE_MS) {
                        postReminderNotification(appCtx, slot)
                        firedSet.add(slot.triggerKey)
                        firedChanged = true
                    } else if (delta > DUE_WINDOW_FUTURE_MS && slot.triggerAtMs < earliestNextTriggerMs) {
                        earliestNextTriggerMs = slot.triggerAtMs
                    }
                }
            }

            if (firedChanged) {
                saveFiredKeys(p, firedSet)
            }

            if (earliestNextTriggerMs < Long.MAX_VALUE) {
                scheduleNextAlarm(appCtx, earliestNextTriggerMs)
            } else {
                cancelNextAlarm(appCtx)
            }
        }
    }

    fun sendTestNotification(context: Context): Boolean {
        val appCtx = context.applicationContext
        ensureNotificationChannel(appCtx)
        val slot = TriggerSlot(
            reminderId = "test",
            triggerKey = "test:${System.currentTimeMillis()}",
            triggerAtMs = System.currentTimeMillis(),
            notifTitle = "🔔 Terra 智能提醒测试",
            notifBody = "通知通道已畅通！之后你的每日定时、截止前低频提醒与会议提醒都将准时推送到这里。",
        )
        return postReminderNotification(appCtx, slot)
    }

    private fun postReminderNotification(context: Context, slot: TriggerSlot): Boolean {
        return try {
            ensureNotificationChannel(context)
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return false

            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
            val contentPi = PendingIntent.getActivity(
                context,
                (slot.triggerKey.hashCode() and 0x7FFF),
                launchIntent,
                pendingFlags,
            )

            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context)
            }

            val notification = builder
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(slot.notifTitle)
                .setContentText(slot.notifBody)
                .setStyle(Notification.BigTextStyle().bigText(slot.notifBody))
                .setAutoCancel(true)
                .setContentIntent(contentPi)
                .setWhen(System.currentTimeMillis())
                .setShowWhen(true)
                .apply {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                        @Suppress("DEPRECATION")
                        setPriority(Notification.PRIORITY_HIGH)
                        @Suppress("DEPRECATION")
                        setDefaults(Notification.DEFAULT_ALL)
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        setVisibility(Notification.VISIBILITY_PUBLIC)
                        setCategory(Notification.CATEGORY_REMINDER)
                    }
                }
                .build()

            val notifId = BASE_NOTIFICATION_ID + (slot.triggerKey.hashCode() and 0x0FFF)
            nm.notify(notifId, notification)
            Log.i(TAG, "Posted reminder notification: ${slot.notifTitle} | ${slot.notifBody}")
            true
        } catch (t: Throwable) {
            Log.w(TAG, "Failed to post reminder notification: ${t.message}")
            false
        }
    }

    private fun scheduleNextAlarm(context: Context, triggerAtMs: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = buildAlarmPendingIntent(context)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                val showIntent = Intent(context, MainActivity::class.java)
                val showPi = PendingIntent.getActivity(
                    context,
                    ALARM_REQUEST_CODE + 1,
                    showIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                // setAlarmClock 在华为/鸿蒙 Doze 模式下最稳定，且不强制依赖特殊精确闹钟授权
                am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAtMs, showPi), pi)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
            }
            Log.i(TAG, "Scheduled next reminder alarm at $triggerAtMs (in ${(triggerAtMs - System.currentTimeMillis()) / 1000}s)")
        } catch (t: Throwable) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
                }
            } catch (t2: Throwable) {
                Log.w(TAG, "Failed to schedule alarm: ${t2.message}")
            }
        }
    }

    private fun cancelNextAlarm(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        try {
            am.cancel(buildAlarmPendingIntent(context))
        } catch (_: Throwable) {
        }
    }

    private fun buildAlarmPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, TerraReminderReceiver::class.java).apply {
            action = ACTION_FIRE_REMINDER
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getBroadcast(context, ALARM_REQUEST_CODE, intent, flags)
    }

    private fun computeUpcomingAndDueSlots(obj: JSONObject, nowMs: Long): List<TriggerSlot> {
        val id = obj.optString("id", "")
        val title = obj.optString("title", "提醒事项").ifBlank { "提醒事项" }
        val note = obj.optString("note", "").trim()
        val kind = obj.optString("kind", "daily")
        if (id.isBlank()) return emptyList()

        return when (kind) {
            "daily" -> computeDailySlots(id, title, note, obj, nowMs)
            "deadline" -> computeDeadlineSlots(id, title, note, obj, nowMs)
            "event" -> computeEventSlots(id, title, note, obj, nowMs)
            else -> emptyList()
        }
    }

    private fun computeDailySlots(
        id: String,
        title: String,
        note: String,
        obj: JSONObject,
        nowMs: Long,
    ): List<TriggerSlot> {
        val timeStr = obj.optString("dailyTime", "22:00").trim()
        val parts = timeStr.split(":")
        val hour = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 22
        val minute = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0

        val weekdaysArr = obj.optJSONArray("repeatWeekdays")
        val weekdays = HashSet<Int>()
        if (weekdaysArr != null) {
            for (i in 0 until weekdaysArr.length()) {
                val wd = weekdaysArr.optInt(i, -1)
                if (wd in 0..6) weekdays.add(wd)
            }
        }

        val out = mutableListOf<TriggerSlot>()
        val baseCal = Calendar.getInstance().apply { timeInMillis = nowMs }
        // 检查今天及未来 7 天，找到今天可能刚到期(<=12分钟前)以及下一次未来触发
        for (dayOffset in 0..7) {
            val c = (baseCal.clone() as Calendar).apply {
                add(Calendar.DAY_OF_YEAR, dayOffset)
                set(Calendar.HOUR_OF_DAY, hour)
                set(Calendar.MINUTE, minute)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            val jsWeekday = c.get(Calendar.DAY_OF_WEEK) - 1 // Calendar.SUNDAY=1 -> 0
            if (weekdays.isNotEmpty() && !weekdays.contains(jsWeekday)) continue

            val tMs = c.timeInMillis
            if (tMs >= nowMs - DUE_WINDOW_PAST_MS) {
                val ymd = String.format(
                    Locale.US,
                    "%04d-%02d-%02d",
                    c.get(Calendar.YEAR),
                    c.get(Calendar.MONTH) + 1,
                    c.get(Calendar.DAY_OF_MONTH),
                )
                val hhmm = String.format(Locale.US, "%02d:%02d", hour, minute)
                val body = if (note.isNotBlank()) {
                    "每日定时（$hhmm）· $note"
                } else {
                    "每日 $hhmm 定时提醒，记得按时完成哦！"
                }
                out.add(
                    TriggerSlot(
                        reminderId = id,
                        triggerKey = "daily:$id:$ymd:$hhmm",
                        triggerAtMs = tMs,
                        notifTitle = "⏰ $title",
                        notifBody = body,
                    ),
                )
                if (tMs > nowMs + DUE_WINDOW_FUTURE_MS) break
            }
        }
        return out
    }

    private fun computeDeadlineSlots(
        id: String,
        title: String,
        note: String,
        obj: JSONObject,
        nowMs: Long,
    ): List<TriggerSlot> {
        val ddlRaw = obj.optString("deadlineAt", "").trim()
        val ddlMs = parseLocalDateTimeMs(ddlRaw) ?: return emptyList()
        if (ddlMs <= nowMs - DUE_WINDOW_PAST_MS) return emptyList()

        val intervalHours = obj.optInt("intervalHours", 12).coerceIn(2, 72)
        val intervalMs = intervalHours * 3600_000L

        val candidates = ArrayList<Long>()
        // 临近截止的最后提醒：提前 2 小时（若剩余不足 2 小时但超过 30 分钟则提前 30 分钟）
        val finalTwoHours = ddlMs - 2 * 3600_000L
        val finalThirtyMin = ddlMs - 30 * 60_000L
        if (finalTwoHours > nowMs - DUE_WINDOW_PAST_MS) {
            candidates.add(finalTwoHours)
        } else if (finalThirtyMin > nowMs - DUE_WINDOW_PAST_MS) {
            candidates.add(finalThirtyMin)
        }

        // 从截止时间往前按 intervalHours 生成最多 20 次低频提醒点，并避开夜间 23:00-08:00
        var step = 1
        while (step <= 20) {
            var t = ddlMs - step * intervalMs
            if (t < nowMs - 24 * 3600_000L) break
            t = adjustOutOfQuietHours(t, ddlMs)
            if (t < ddlMs - 20 * 60_000L && t >= nowMs - DUE_WINDOW_PAST_MS) {
                candidates.add(t)
            }
            step += 1
        }

        candidates.sort()
        val deduped = ArrayList<Long>()
        for (t in candidates) {
            if (deduped.isEmpty() || (t - deduped.last()) >= 90 * 60_000L) {
                deduped.add(t)
            }
        }

        val ddlLabel = formatShortDateTime(ddlMs)
        return deduped.map { tMs ->
            val remainStr = formatRemaining(ddlMs - tMs)
            val body = buildString {
                append("截止 $ddlLabel（还剩 $remainStr）")
                if (note.isNotBlank()) append(" · $note")
            }
            TriggerSlot(
                reminderId = id,
                triggerKey = "ddl:$id:${tMs / 60_000L}",
                triggerAtMs = tMs,
                notifTitle = "📌 截止提醒：$title",
                notifBody = body,
            )
        }
    }

    private fun computeEventSlots(
        id: String,
        title: String,
        note: String,
        obj: JSONObject,
        nowMs: Long,
    ): List<TriggerSlot> {
        val startRaw = obj.optString("eventStartAt", "").trim()
        val startMs = parseLocalDateTimeMs(startRaw) ?: return emptyList()
        if (startMs <= nowMs - DUE_WINDOW_PAST_MS) return emptyList()

        val endRaw = obj.optString("eventEndAt", "").trim()
        val endMs = if (endRaw.isNotBlank()) parseLocalDateTimeMs(endRaw) else null

        val leads = ArrayList<Int>()
        val leadsArr = obj.optJSONArray("leadMinutes")
        if (leadsArr != null && leadsArr.length() > 0) {
            for (i in 0 until leadsArr.length()) {
                val m = leadsArr.optInt(i, -1)
                if (m in 1..1440) leads.add(m)
            }
        }
        if (leads.isEmpty()) {
            leads.add(30)
            leads.add(10)
        }
        leads.sortDescending()

        val startLabel = formatShortTime(startMs)
        val rangeLabel = if (endMs != null) "$startLabel-${formatShortTime(endMs)}" else startLabel

        val out = mutableListOf<TriggerSlot>()
        for (leadMin in leads.distinct()) {
            val tMs = startMs - leadMin * 60_000L
            if (tMs >= nowMs - DUE_WINDOW_PAST_MS) {
                val leadText = if (leadMin >= 60 && leadMin % 60 == 0) {
                    "${leadMin / 60} 小时后"
                } else {
                    "$leadMin 分钟后"
                }
                val body = buildString {
                    append("$leadText（$rangeLabel）开始")
                    if (note.isNotBlank()) append(" · $note")
                }
                out.add(
                    TriggerSlot(
                        reminderId = id,
                        triggerKey = "evt:$id:$leadMin:${tMs / 60_000L}",
                        triggerAtMs = tMs,
                        notifTitle = "🗓️ 会议/日程提醒：$title",
                        notifBody = body,
                    ),
                )
            }
        }
        return out
    }

    /** 若低频提醒点落在深夜 23:00-08:00 且距 DDL 超过 3 小时，自动前移至前晚 21:30，避免凌晨吵醒 */
    private fun adjustOutOfQuietHours(triggerMs: Long, ddlMs: Long): Long {
        if (ddlMs - triggerMs <= 3 * 3600_000L) return triggerMs
        val c = Calendar.getInstance().apply { timeInMillis = triggerMs }
        val h = c.get(Calendar.HOUR_OF_DAY)
        if (h >= 23) {
            c.set(Calendar.HOUR_OF_DAY, 21)
            c.set(Calendar.MINUTE, 30)
            c.set(Calendar.SECOND, 0)
            return c.timeInMillis
        }
        if (h < 8) {
            c.set(Calendar.HOUR_OF_DAY, 9)
            c.set(Calendar.MINUTE, 0)
            c.set(Calendar.SECOND, 0)
            val shifted = c.timeInMillis
            return if (shifted < ddlMs - 30 * 60_000L) shifted else triggerMs
        }
        return triggerMs
    }

    /** 解析本地日期时间（支持 "YYYY-MM-DDTHH:mm" / "YYYY-MM-DD HH:mm" / "YYYY-MM-DDT24:00"） */
    fun parseLocalDateTimeMs(raw: String): Long? {
        if (raw.isBlank()) return null
        val cleaned = raw.trim().replace(' ', 'T')
        val regex = Regex("""^(\d{4})-(\d{1,2})-(\d{1,2})(?:T(\d{1,2}):(\d{1,2}))?""")
        val m = regex.find(cleaned) ?: return null
        val year = m.groupValues[1].toIntOrNull() ?: return null
        val month = m.groupValues[2].toIntOrNull() ?: return null
        val day = m.groupValues[3].toIntOrNull() ?: return null
        var hour = m.groupValues[4].toIntOrNull() ?: 23
        var minute = m.groupValues[5].toIntOrNull() ?: 59
        if (hour >= 24) {
            hour = 23
            minute = 59
        }
        val cal = Calendar.getInstance().apply {
            set(Calendar.YEAR, year)
            set(Calendar.MONTH, (month - 1).coerceIn(0, 11))
            set(Calendar.DAY_OF_MONTH, day.coerceIn(1, 31))
            set(Calendar.HOUR_OF_DAY, hour.coerceIn(0, 23))
            set(Calendar.MINUTE, minute.coerceIn(0, 59))
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        return cal.timeInMillis
    }

    private fun formatShortDateTime(ms: Long): String {
        val c = Calendar.getInstance().apply { timeInMillis = ms }
        return String.format(
            Locale.US,
            "%02d-%02d %02d:%02d",
            c.get(Calendar.MONTH) + 1,
            c.get(Calendar.DAY_OF_MONTH),
            c.get(Calendar.HOUR_OF_DAY),
            c.get(Calendar.MINUTE),
        )
    }

    private fun formatShortTime(ms: Long): String {
        val c = Calendar.getInstance().apply { timeInMillis = ms }
        return String.format(
            Locale.US,
            "%02d:%02d",
            c.get(Calendar.HOUR_OF_DAY),
            c.get(Calendar.MINUTE),
        )
    }

    private fun formatRemaining(diffMs: Long): String {
        val totalMin = (diffMs / 60_000L).coerceAtLeast(1L)
        val days = totalMin / (24 * 60)
        val hours = (totalMin % (24 * 60)) / 60
        val mins = totalMin % 60
        return when {
            days > 0 -> "${days}天${if (hours > 0) "${hours}小时" else ""}"
            hours > 0 -> "${hours}小时${if (mins > 0) "${mins}分" else ""}"
            else -> "${mins}分钟"
        }
    }

    private fun loadFiredKeys(p: SharedPreferences): List<String> {
        val raw = p.getString(KEY_FIRED_KEYS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i)
                    if (v.isNotBlank()) add(v)
                }
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun saveFiredKeys(p: SharedPreferences, keys: Set<String>) {
        val trimmed = keys.toList().takeLast(200)
        val arr = JSONArray()
        trimmed.forEach { arr.put(it) }
        p.edit().putString(KEY_FIRED_KEYS, arr.toString()).apply()
    }
}
