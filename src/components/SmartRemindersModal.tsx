import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Check,
  Clock,
  MessageSquareHeart,
  Pencil,
  Plus,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getLocalDateString } from '@/db/mockStore';
import {
  checkAndroidGuardPermissions,
  detectRuntimePlatform,
  requestAndroidNotificationPermission,
  sendAndroidTestReminderNotification,
  syncAndroidSmartReminders,
} from '@/native/focusGuardBridge';
import {
  formatReminderNextTrigger,
  formatReminderRuleSummary,
} from '@/services/reminderScheduler';
import { useWorldStore } from '@/store/useWorldStore';
import type { SmartReminder, SmartReminderKind } from '@/types/world';

const EMPTY_REMINDERS: readonly SmartReminder[] = [];

const WEEKDAYS: readonly { readonly day: number; readonly label: string }[] = [
  { day: 1, label: '一' },
  { day: 2, label: '二' },
  { day: 3, label: '三' },
  { day: 4, label: '四' },
  { day: 5, label: '五' },
  { day: 6, label: '六' },
  { day: 0, label: '日' },
];

const LEAD_PRESETS: readonly number[] = [5, 10, 15, 30, 60];

interface DraftFormState {
  readonly kind: SmartReminderKind;
  readonly title: string;
  readonly note: string;
  readonly dailyTime: string;
  readonly repeatWeekdays: readonly number[];
  readonly deadlineDate: string;
  readonly deadlineTime: string;
  readonly intervalHours: number;
  readonly eventDate: string;
  readonly eventStartTime: string;
  readonly eventEndTime: string;
  readonly leadMinutes: readonly number[];
}

function buildDefaultDraft(kind: SmartReminderKind = 'daily'): DraftFormState {
  const today = getLocalDateString();
  return {
    kind,
    title: '',
    note: '',
    dailyTime: '22:00',
    repeatWeekdays: [],
    deadlineDate: today,
    deadlineTime: '23:59',
    intervalHours: 12,
    eventDate: today,
    eventStartTime: '14:00',
    eventEndTime: '15:00',
    leadMinutes: [30, 10],
  };
}

function reminderToDraft(r: SmartReminder): DraftFormState {
  const today = getLocalDateString();
  const [ddlDate, ddlTime] = (r.deadlineAt ?? `${today}T23:59`).replace(' ', 'T').split('T');
  const [evDate, evStart] = (r.eventStartAt ?? `${today}T14:00`).replace(' ', 'T').split('T');
  const evEnd = r.eventEndAt ? r.eventEndAt.replace(' ', 'T').split('T')[1]?.slice(0, 5) ?? '' : '';
  return {
    kind: r.kind,
    title: r.title,
    note: r.note ?? '',
    dailyTime: r.dailyTime ?? '22:00',
    repeatWeekdays: r.repeatWeekdays ?? [],
    deadlineDate: ddlDate || today,
    deadlineTime: (ddlTime || '23:59').slice(0, 5),
    intervalHours: r.intervalHours ?? 12,
    eventDate: evDate || today,
    eventStartTime: (evStart || '14:00').slice(0, 5),
    eventEndTime: evEnd,
    leadMinutes: r.leadMinutes && r.leadMinutes.length > 0 ? r.leadMinutes : [30, 10],
  };
}

export function SmartRemindersModal() {
  const isOpen = useWorldStore((s) => s.smartRemindersModalOpen);
  if (!isOpen) return null;
  return <SmartRemindersModalInner />;
}

/** 供「设置 → 智能提醒」分栏直接内嵌渲染的完整提醒面板 */
export function SmartRemindersPanel({
  onRequestClose,
}: {
  readonly onRequestClose?: () => void;
} = {}) {
  return <SmartRemindersModalInner embedded onRequestClose={onRequestClose} />;
}

function SmartRemindersModalInner({
  embedded = false,
  onRequestClose,
}: {
  readonly embedded?: boolean;
  readonly onRequestClose?: () => void;
} = {}) {
  const reminders = useWorldStore((s) => s.smartReminders ?? EMPTY_REMINDERS);
  const setOpen = useWorldStore((s) => s.setSmartRemindersModalOpen);
  const addSmartReminder = useWorldStore((s) => s.addSmartReminder);
  const updateSmartReminder = useWorldStore((s) => s.updateSmartReminder);
  const deleteSmartReminder = useWorldStore((s) => s.deleteSmartReminder);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);

  const platform = useMemo(() => detectRuntimePlatform(), []);
  const [notifGranted, setNotifGranted] = useState<boolean>(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [editorMode, setEditorMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftFormState>(() => buildDefaultDraft('daily'));
  const [filterKind, setFilterKind] = useState<'all' | SmartReminderKind>('all');

  useEffect(() => {
    if (platform !== 'android') return;
    void checkAndroidGuardPermissions().then((res) => {
      setNotifGranted(res.notificationsGranted !== false);
    });
  }, [platform]);

  const showNotice = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => {
      setStatusMsg((prev) => (prev === msg ? null : prev));
    }, 3600);
  };

  const filteredReminders = useMemo(() => {
    if (filterKind === 'all') return reminders;
    return reminders.filter((r) => r.kind === filterKind);
  }, [reminders, filterKind]);

  const handleOpenCreate = (kind: SmartReminderKind = 'daily') => {
    setEditingId(null);
    setDraft(buildDefaultDraft(kind));
    setEditorMode('create');
  };

  const handleOpenEdit = (r: SmartReminder) => {
    setEditingId(r.id);
    setDraft(reminderToDraft(r));
    setEditorMode('edit');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.title.trim();
    if (!title) {
      showNotice('请填写提醒事项标题');
      return;
    }

    const payload = {
      title,
      note: draft.note.trim() || undefined,
      kind: draft.kind,
      dailyTime: draft.kind === 'daily' ? draft.dailyTime : undefined,
      repeatWeekdays: draft.kind === 'daily' ? draft.repeatWeekdays : undefined,
      deadlineAt:
        draft.kind === 'deadline'
          ? `${draft.deadlineDate}T${draft.deadlineTime || '23:59'}`
          : undefined,
      intervalHours: draft.kind === 'deadline' ? draft.intervalHours : undefined,
      eventStartAt:
        draft.kind === 'event'
          ? `${draft.eventDate}T${draft.eventStartTime || '14:00'}`
          : undefined,
      eventEndAt:
        draft.kind === 'event' && draft.eventEndTime
          ? `${draft.eventDate}T${draft.eventEndTime}`
          : undefined,
      leadMinutes: draft.kind === 'event' ? draft.leadMinutes : undefined,
    };

    if (editorMode === 'edit' && editingId) {
      updateSmartReminder(editingId, payload);
      showNotice(`已更新提醒「${title}」，将自动同步至手机推送`);
    } else {
      addSmartReminder({ ...payload, enabled: true, createdBy: 'user' });
      showNotice(`已新增提醒「${title}」，到点将在手机上发消息提醒你`);
    }

    setEditorMode('closed');
    setEditingId(null);
  };

  const toggleWeekday = (day: number) => {
    setDraft((prev) => {
      const exists = prev.repeatWeekdays.includes(day);
      return {
        ...prev,
        repeatWeekdays: exists
          ? prev.repeatWeekdays.filter((d) => d !== day)
          : [...prev.repeatWeekdays, day],
      };
    });
  };

  const toggleLeadMinute = (min: number) => {
    setDraft((prev) => {
      const exists = prev.leadMinutes.includes(min);
      const next = exists
        ? prev.leadMinutes.filter((m) => m !== min)
        : [...prev.leadMinutes, min];
      return {
        ...prev,
        leadMinutes: next.length > 0 ? next : [min],
      };
    });
  };

  const handleTestPush = () => {
    syncAndroidSmartReminders(JSON.stringify(reminders));
    const ok = sendAndroidTestReminderNotification();
    if (ok) {
      showNotice('已发送测试提醒到手机通知栏！如果没看到，请点上方开启通知权限');
    } else {
      showNotice('测试通知仅在 Android 手机端触发；PC 端修改的提醒会自动云同步到手机');
    }
  };

  const closeHost = () => {
    setOpen(false);
    onRequestClose?.();
  };

  const panelBody = (
    <>
      {!embedded && (
        <header className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/12 bg-[#080E1C] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#F59E0B]">
              <BellRing className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-wide text-white">
                手机智能提醒中心
              </h2>
              <p className="truncate text-[10.5px] text-[#94A3B8]">
                支持每日定时 / 截止前低频提醒 / 会议前提醒 · 手动或让 AI 自动增删改
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                closeHost();
                openResidentDialogue({ action: 'reminder' });
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/16 px-2.5 py-1.5 text-[11px] font-semibold text-[#E0F2FE] transition hover:bg-[#38BDF8]/28"
            >
              <MessageSquareHeart className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>让 AI 管理</span>
            </button>
            <button
              type="button"
              onClick={closeHost}
              aria-label="关闭提醒中心"
              className="rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
      )}

        {/* 平台通知状态与快捷工具栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F4EFE6]/10 bg-[#091022]/85 px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
            <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
            {platform === 'android' ? (
              notifGranted ? (
                <span className="text-emerald-300">手机系统通知通道已就绪</span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void requestAndroidNotificationPermission().then((r) => showNotice(r.message))
                  }
                  className="font-semibold text-amber-300 underline decoration-amber-400/60 underline-offset-2"
                >
                  未授予通知权限 · 点此立即开启
                </button>
              )
            ) : (
              <span>已开启多端云同步：在此增删改后将自动同步至手机推送消息</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {embedded && (
              <button
                type="button"
                onClick={() => {
                  closeHost();
                  openResidentDialogue({ action: 'reminder' });
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/16 px-2.5 py-1 text-[10.5px] font-semibold text-[#E0F2FE] transition hover:bg-[#38BDF8]/28"
              >
                <MessageSquareHeart className="h-3 w-3 text-[#38BDF8]" />
                <span>让 AI 管理</span>
              </button>
            )}
            {platform === 'android' && (
              <button
                type="button"
                onClick={handleTestPush}
                className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-white/5 px-2.5 py-1 text-[10.5px] font-semibold text-[#E2E8F0] hover:bg-white/10"
              >
                <Send className="h-3 w-3 text-[#38BDF8]" />
                <span>发测试通知</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenCreate('daily')}
              className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-[#F59E0B] to-amber-400 px-3 py-1 text-[11px] font-bold text-[#070B16] shadow transition hover:brightness-110"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增提醒</span>
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="border-b border-emerald-400/30 bg-emerald-500/14 px-4 py-1.5 text-[11px] font-medium text-emerald-200 sm:px-5">
            {statusMsg}
          </div>
        )}

        {/* 主体区域 */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5 sm:px-5">
          {/* 手动新增 / 编辑表单 */}
          {editorMode !== 'closed' && (
            <form
              onSubmit={handleSave}
              className="space-y-3 rounded-2xl border border-[#38BDF8]/40 bg-[#0E172E]/95 p-3.5 shadow-lg"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">
                  {editorMode === 'edit' ? '编辑提醒事项' : '新增手机提醒'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditorMode('closed');
                    setEditingId(null);
                  }}
                  className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* 三大类型切换 */}
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'daily', label: '⏰ 每日定时', sub: '如每晚10点洗澡' },
                    { id: 'deadline', label: '📌 截止前低频', sub: '如DDL前隔12h提醒' },
                    { id: 'event', label: '🗓️ 会议/时段前', sub: '如开会前30/10分' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, kind: item.id }))}
                    className={`rounded-xl border px-2 py-2 text-left transition ${
                      draft.kind === item.id
                        ? 'border-[#38BDF8]/70 bg-[#38BDF8]/18 text-white'
                        : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <div className="text-[11px] font-bold">{item.label}</div>
                    <div className="mt-0.5 text-[9.5px] opacity-80">{item.sub}</div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">提醒标题 *</span>
                  <input
                    type="text"
                    required
                    value={draft.title}
                    onChange={(e) => setDraft((p) => ({ ...p, title: e.target.value }))}
                    placeholder={
                      draft.kind === 'daily'
                        ? '例如：去洗澡 / 吃维生素'
                        : draft.kind === 'deadline'
                          ? '例如：提交竞赛报名材料'
                          : '例如：项目进度例会'
                    }
                    className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">补充备注（可选）</span>
                  <input
                    type="text"
                    value={draft.note}
                    onChange={(e) => setDraft((p) => ({ ...p, note: e.target.value }))}
                    placeholder="会议室号 / 报名链接说明等"
                    className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>
              </div>

              {/* 按类型展示专属时间配置 */}
              {draft.kind === 'daily' && (
                <div className="space-y-2.5 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1E] p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-[11px] text-[#CBD5E1]">
                      <Clock className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>每天时刻</span>
                      <input
                        type="time"
                        value={draft.dailyTime}
                        onChange={(e) => setDraft((p) => ({ ...p, dailyTime: e.target.value }))}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10.5px] text-[#94A3B8]">
                      重复星期（不勾选默认每天都提醒）：
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAYS.map((w) => {
                        const active = draft.repeatWeekdays.includes(w.day);
                        return (
                          <button
                            key={w.day}
                            type="button"
                            onClick={() => toggleWeekday(w.day)}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                              active
                                ? 'border-[#38BDF8] bg-[#38BDF8]/25 text-white'
                                : 'border-[#F4EFE6]/12 bg-[#0D1528] text-[#94A3B8] hover:text-white'
                            }`}
                          >
                            周{w.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {draft.kind === 'deadline' && (
                <div className="space-y-2.5 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1E] p-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                      <span>截止日期</span>
                      <input
                        type="date"
                        value={draft.deadlineDate}
                        onChange={(e) => setDraft((p) => ({ ...p, deadlineDate: e.target.value }))}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                      <span>截止时刻</span>
                      <input
                        type="time"
                        value={draft.deadlineTime}
                        onChange={(e) => setDraft((p) => ({ ...p, deadlineTime: e.target.value }))}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, deadlineTime: '23:59' }))}
                      className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-1 text-[10.5px] font-semibold text-[#FDE68A] hover:bg-[#F59E0B]/25"
                    >
                      设为 24点前 (23:59)
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                    <span>低频提醒间隔：</span>
                    {[6, 12, 24].map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, intervalHours: h }))}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          draft.intervalHours === h
                            ? 'border-[#F59E0B] bg-[#F59E0B]/25 text-[#FEF3C7]'
                            : 'border-[#F4EFE6]/12 bg-[#0D1528] text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        每 {h} 小时
                      </button>
                    ))}
                    <span className="text-[10px] text-[#94A3B8]">（自动避开 23:00–08:00 夜间）</span>
                  </div>
                </div>
              )}

              {draft.kind === 'event' && (
                <div className="space-y-2.5 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1E] p-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                      <span>日期</span>
                      <input
                        type="date"
                        value={draft.eventDate}
                        onChange={(e) => setDraft((p) => ({ ...p, eventDate: e.target.value }))}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                      <span>开始</span>
                      <input
                        type="time"
                        value={draft.eventStartTime}
                        onChange={(e) => setDraft((p) => ({ ...p, eventStartTime: e.target.value }))}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                      <span>结束(可选)</span>
                      <input
                        type="time"
                        value={draft.eventEndTime}
                        onChange={(e) => setDraft((p) => ({ ...p, eventEndTime: e.target.value }))}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#CBD5E1]">
                    <span>会议前提前提醒（可多选）：</span>
                    {LEAD_PRESETS.map((m) => {
                      const active = draft.leadMinutes.includes(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleLeadMinute(m)}
                          className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                            active
                              ? 'border-emerald-400 bg-emerald-500/22 text-emerald-100'
                              : 'border-[#F4EFE6]/12 bg-[#0D1528] text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          {m === 60 ? '1 小时' : `${m} 分钟`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditorMode('closed');
                    setEditingId(null);
                  }}
                  className="rounded-xl border border-[#F4EFE6]/14 bg-white/5 px-3 py-1.5 text-xs text-[#CBD5E1] hover:bg-white/10"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-xl bg-[#38BDF8] px-4 py-1.5 text-xs font-bold text-[#070B16] hover:bg-[#7DD3FC]"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{editorMode === 'edit' ? '保存修改' : '确认添加'}</span>
                </button>
              </div>
            </form>
          )}

          {/* 分类筛选胶囊 */}
          {reminders.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `全部 (${reminders.length})` },
                  {
                    id: 'daily',
                    label: `⏰ 每日定时 (${reminders.filter((r) => r.kind === 'daily').length})`,
                  },
                  {
                    id: 'deadline',
                    label: `📌 截止低频 (${reminders.filter((r) => r.kind === 'deadline').length})`,
                  },
                  {
                    id: 'event',
                    label: `🗓️ 会议日程 (${reminders.filter((r) => r.kind === 'event').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterKind(tab.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    filterKind === tab.id
                      ? 'border-[#38BDF8]/70 bg-[#38BDF8]/20 text-white'
                      : 'border-[#F4EFE6]/12 bg-[#0F172A] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {/* 提醒列表（默认空态，零预设项） */}
          {filteredReminders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0D1528]/70 px-5 py-8 text-center">
              <Bell className="mx-auto h-7 w-7 text-[#64748B]" />
              <div className="mt-2 text-sm font-bold text-white">
                {reminders.length === 0 ? '还没有任何提醒事件' : '该分类下暂无提醒'}
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[#94A3B8]">
                点击上方「新增提醒」手动创建，或者直接在「伴读对话」里对居民说：
                <br />
                “每天晚上10点提醒我洗澡” / “12.20 24点前提醒我交报名” / “明天15点有个会提醒我”
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredReminders.map((r) => {
                const nextLabel = formatReminderNextTrigger(r);
                const ruleLabel = formatReminderRuleSummary(r);
                const kindBadge =
                  r.kind === 'daily'
                    ? 'border-sky-400/40 bg-sky-500/15 text-sky-200'
                    : r.kind === 'deadline'
                      ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                      : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200';
                const kindText =
                  r.kind === 'daily'
                    ? '每日定时'
                    : r.kind === 'deadline'
                      ? '截止低频'
                      : '会议前提醒';

                return (
                  <div
                    key={r.id}
                    className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border p-3 transition ${
                      r.enabled
                        ? 'border-[#F4EFE6]/14 bg-[#10192E]/90'
                        : 'border-[#F4EFE6]/8 bg-[#0C1324]/60 opacity-65'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${kindBadge}`}>
                          {kindText}
                        </span>
                        {r.createdBy === 'ai' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full border border-violet-400/40 bg-violet-500/16 px-1.5 py-0.5 text-[9.5px] font-semibold text-violet-200">
                            <Sparkles className="h-2.5 w-2.5" /> AI 创建
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-[10.5px] text-[#7DD3FC]">
                          <CalendarClock className="h-3 w-3" />
                          下次推送：{nextLabel}
                        </span>
                      </div>

                      <div className="mt-1 text-sm font-bold text-white">{r.title}</div>
                      <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                        {ruleLabel}
                        {r.note ? ` · ${r.note}` : ''}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateSmartReminder(r.id, { enabled: !r.enabled })}
                        title={r.enabled ? '暂停此提醒' : '恢复开启此提醒'}
                        className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                          r.enabled
                            ? 'border-emerald-400/40 bg-emerald-500/16 text-emerald-200 hover:bg-emerald-500/26'
                            : 'border-[#F4EFE6]/14 bg-white/5 text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {r.enabled ? (
                          <span className="inline-flex items-center gap-1">
                            <Bell className="h-3 w-3" /> 开启
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <BellOff className="h-3 w-3" /> 已暂停
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEdit(r)}
                        title="修改提醒"
                        className="rounded-xl border border-[#F4EFE6]/14 bg-white/5 p-1.5 text-[#CBD5E1] hover:bg-white/12 hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          deleteSmartReminder(r.id);
                          showNotice(`已删除提醒「${r.title}」`);
                        }}
                        title="删除提醒"
                        className="rounded-xl border border-rose-400/25 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/22"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
    </>
  );

  if (embedded) {
    return <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{panelBody}</div>;
  }

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-[65] flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="智能提醒管理"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1120]/97 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.86)]">
        {panelBody}
      </div>
    </div>
  );
}
