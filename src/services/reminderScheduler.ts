import type { SmartReminder } from '@/types/world';

/** 将 "YYYY-MM-DDTHH:mm" / "YYYY-MM-DD HH:mm" / "YYYY-MM-DDT24:00" 解析为本地毫秒时间戳 */
export function parseLocalDateTimeMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(' ', 'T');
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T(\d{1,2}):(\d{1,2}))?/.exec(cleaned);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  let hour = m[4] !== undefined ? Number(m[4]) : 23;
  let minute = m[5] !== undefined ? Number(m[5]) : 59;
  if (hour >= 24) {
    hour = 23;
    minute = 59;
  }
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function adjustOutOfQuietHours(triggerMs: number, ddlMs: number): number {
  if (ddlMs - triggerMs <= 3 * 3600_000) return triggerMs;
  const d = new Date(triggerMs);
  const h = d.getHours();
  if (h >= 23) {
    d.setHours(21, 30, 0, 0);
    return d.getTime();
  }
  if (h < 8) {
    d.setHours(9, 0, 0, 0);
    const shifted = d.getTime();
    return shifted < ddlMs - 30 * 60_000 ? shifted : triggerMs;
  }
  return triggerMs;
}

/** 计算单条提醒的下一次触发时间戳（与 Android 原生 TerraReminderManager 算法保持一致） */
export function computeNextReminderTriggerMs(
  reminder: SmartReminder,
  nowMs: number = Date.now(),
): number | null {
  if (!reminder.enabled) return null;

  if (reminder.kind === 'daily') {
    const parts = (reminder.dailyTime ?? '22:00').split(':');
    const hour = Math.max(0, Math.min(23, Number(parts[0]) || 0));
    const minute = Math.max(0, Math.min(59, Number(parts[1]) || 0));
    const weekdays = reminder.repeatWeekdays ?? [];
    for (let offset = 0; offset <= 7; offset += 1) {
      const d = new Date(nowMs);
      d.setDate(d.getDate() + offset);
      d.setHours(hour, minute, 0, 0);
      if (weekdays.length > 0 && !weekdays.includes(d.getDay())) continue;
      if (d.getTime() > nowMs) {
        return d.getTime();
      }
    }
    return null;
  }

  if (reminder.kind === 'deadline') {
    const ddlMs = parseLocalDateTimeMs(reminder.deadlineAt);
    if (!ddlMs || ddlMs <= nowMs) return null;
    const intervalHours = Math.max(2, Math.min(72, Math.round(reminder.intervalHours ?? 12)));
    const intervalMs = intervalHours * 3600_000;
    const candidates: number[] = [];
    const twoH = ddlMs - 2 * 3600_000;
    const thirtyM = ddlMs - 30 * 60_000;
    if (twoH > nowMs) candidates.push(twoH);
    else if (thirtyM > nowMs) candidates.push(thirtyM);

    for (let step = 1; step <= 20; step += 1) {
      let t = ddlMs - step * intervalMs;
      if (t < nowMs - 24 * 3600_000) break;
      t = adjustOutOfQuietHours(t, ddlMs);
      if (t < ddlMs - 20 * 60_000 && t > nowMs) {
        candidates.push(t);
      }
    }
    candidates.sort((a, b) => a - b);
    const deduped: number[] = [];
    for (const t of candidates) {
      if (deduped.length === 0 || t - deduped[deduped.length - 1]! >= 90 * 60_000) {
        deduped.push(t);
      }
    }
    return deduped[0] ?? null;
  }

  if (reminder.kind === 'event') {
    const startMs = parseLocalDateTimeMs(reminder.eventStartAt);
    if (!startMs || startMs <= nowMs) return null;
    const leads =
      reminder.leadMinutes && reminder.leadMinutes.length > 0
        ? [...reminder.leadMinutes].sort((a, b) => b - a)
        : [30, 10];
    for (const lead of leads) {
      const t = startMs - lead * 60_000;
      if (t > nowMs) return t;
    }
    return null;
  }

  return null;
}

export function formatReminderNextTrigger(
  reminder: SmartReminder,
  nowMs: number = Date.now(),
): string {
  if (!reminder.enabled) return '已暂停';
  const nextMs = computeNextReminderTriggerMs(reminder, nowMs);
  if (!nextMs) {
    if (reminder.kind === 'deadline') return '已过截止时间';
    if (reminder.kind === 'event') return '活动已开始或已过期';
    return '暂无下次触发';
  }
  const d = new Date(nextMs);
  const now = new Date(nowMs);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tmr = new Date(nowMs);
  tmr.setDate(tmr.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tmr.getFullYear() &&
    d.getMonth() === tmr.getMonth() &&
    d.getDate() === tmr.getDate();
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (sameDay) return `今天 ${hhmm}`;
  if (isTomorrow) return `明天 ${hhmm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
}

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const;

export function formatReminderRuleSummary(reminder: SmartReminder): string {
  if (reminder.kind === 'daily') {
    const wd = reminder.repeatWeekdays ?? [];
    const dayStr =
      wd.length === 0 || wd.length === 7
        ? '每天'
        : `每周${wd.map((d) => WEEKDAY_NAMES[d] ?? '').join('、')}`;
    return `${dayStr} ${reminder.dailyTime ?? '22:00'}`;
  }
  if (reminder.kind === 'deadline') {
    const ddl = (reminder.deadlineAt ?? '').replace('T', ' ');
    return `截止 ${ddl || '未设'} · 每 ${reminder.intervalHours ?? 12}h 低频提醒`;
  }
  const start = (reminder.eventStartAt ?? '').replace('T', ' ');
  const endPart = reminder.eventEndAt
    ? ` - ${reminder.eventEndAt.slice(11, 16) || reminder.eventEndAt}`
    : '';
  const leads = (reminder.leadMinutes ?? [30, 10]).join('/');
  return `${start}${endPart} · 提前 ${leads} 分钟`;
}
