import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  ScrollText,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BOUNTY_DIFFICULTY_META,
  getEffectiveBountyKind,
  STUDY_PLAN_SUBKIND_META,
  type BountyDifficulty,
} from '@/types/world';
import {
  formatYmdFriendlyHeader,
  formatYmdShortLabel,
  getBountyDeadlineYmd,
  getBountySchedulableBounds,
  isDateSchedulableForBounty,
  isValidBountyRecord,
  shiftYmdDate,
  sortBountiesByUrgency,
} from '@/utils/bountyUrgency';

interface BountyPlannerPanelProps {
  readonly onCloseModal: () => void;
}

const WEEKDAYS_MON_FIRST = ['一', '二', '三', '四', '五', '六', '日'] as const;

const DARK_DIFF_BADGE: Readonly<Record<BountyDifficulty, string>> = {
  easy: 'border-emerald-400/35 bg-emerald-500/18 text-emerald-200',
  medium: 'border-sky-400/35 bg-sky-500/18 text-sky-200',
  hard: 'border-amber-400/40 bg-amber-500/20 text-amber-200',
  epic: 'border-purple-400/40 bg-purple-500/20 text-purple-200',
};

function buildMonthGrid(year: number, monthIndex0: number): (string | null)[] {
  const firstDay = new Date(year, monthIndex0, 1);
  // 周一为 0，周日为 6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push(null);
  }
  const mm = String(monthIndex0 + 1).padStart(2, '0');
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push(`${year}-${mm}-${String(d).padStart(2, '0')}`);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function parseYearMonth(ymd: string): { readonly year: number; readonly month: number } {
  const parts = ymd.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }
  return { year: y, month: m - 1 };
}

function listDatesBetweenInclusive(startYmd: string, endYmd: string, maxCount = 31): string[] {
  if (endYmd < startYmd) return [];
  const out: string[] = [];
  let cursor = startYmd;
  while (cursor <= endYmd && out.length < maxCount) {
    out.push(cursor);
    cursor = shiftYmdDate(cursor, 1);
  }
  return out;
}

/**
 * 「星历日程司」主城核心建筑面板：
 * - 初始建成、可移动、不可拆除；
 * - 将待办赏金任务多选安排至某些天完成（严格限制只能选择 今日 ～ 截止日期 含首尾）；
 * - 提供「按赏金排期」与「按日日程表」双视角。
 */
export function BountyPlannerPanel({ onCloseModal }: BountyPlannerPanelProps) {
  const bounties = useWorldStore((s) => s.bounties);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);

  const toggleBountyScheduledDate = useWorldStore((s) => s.toggleBountyScheduledDate);
  const setBountyScheduledDates = useWorldStore((s) => s.setBountyScheduledDates);
  const startBountyFocusSession = useWorldStore((s) => s.startBountyFocusSession);
  const openBountyGuild = useWorldStore((s) => s.openBountyGuild);

  const todayYmd = getLocalDateString();
  const initialYm = parseYearMonth(todayYmd);

  const [tab, setTab] = useState<'assign' | 'calendar'>('assign');
  const [listFilter, setListFilter] = useState<'all' | 'unscheduled' | 'scheduled'>('all');
  const [selectedBountyId, setSelectedBountyId] = useState<string>('');
  const [calYear, setCalYear] = useState<number>(initialYm.year);
  const [calMonth, setCalMonth] = useState<number>(initialYm.month);
  const [inspectDateYmd, setInspectDateYmd] = useState<string>(todayYmd);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );
  const activeContinentIds = useMemo(
    () => new Set(activeContinents.map((c) => c.id)),
    [activeContinents],
  );
  const activeNodeIds = useMemo(
    () =>
      new Set(
        nodes
          .filter((n) => !n.isDeleted && activeContinentIds.has(n.continentId))
          .map((n) => n.id),
      ),
    [nodes, activeContinentIds],
  );
  const activeChapterIds = useMemo(
    () =>
      new Set(
        chapters
          .filter((ch) => !ch.isDeleted && activeContinentIds.has(ch.continentId))
          .map((ch) => ch.id),
      ),
    [chapters, activeContinentIds],
  );

  const activeEvaluated = useMemo(() => {
    const valid = bounties.filter(
      (b) =>
        b.status === 'active' &&
        isValidBountyRecord(b, activeContinentIds, activeNodeIds, activeChapterIds),
    );
    return sortBountiesByUrgency(valid);
  }, [bounties, activeContinentIds, activeNodeIds, activeChapterIds]);

  const filteredBounties = useMemo(() => {
    if (listFilter === 'unscheduled') {
      return activeEvaluated.filter(
        (e) => !(e.bounty.scheduledDates && e.bounty.scheduledDates.some((d) => d >= todayYmd)),
      );
    }
    if (listFilter === 'scheduled') {
      return activeEvaluated.filter(
        (e) => Boolean(e.bounty.scheduledDates && e.bounty.scheduledDates.some((d) => d >= todayYmd)),
      );
    }
    return activeEvaluated;
  }, [activeEvaluated, listFilter, todayYmd]);

  const effectiveSelectedId = useMemo(() => {
    if (filteredBounties.some((e) => e.bounty.id === selectedBountyId)) {
      return selectedBountyId;
    }
    return filteredBounties[0]?.bounty.id ?? activeEvaluated[0]?.bounty.id ?? '';
  }, [filteredBounties, activeEvaluated, selectedBountyId]);

  useEffect(() => {
    if (effectiveSelectedId && effectiveSelectedId !== selectedBountyId) {
      setSelectedBountyId(effectiveSelectedId);
    }
  }, [effectiveSelectedId, selectedBountyId]);

  const selectedEntry = useMemo(
    () => activeEvaluated.find((e) => e.bounty.id === effectiveSelectedId) ?? null,
    [activeEvaluated, effectiveSelectedId],
  );

  // 统计每天安排了多少个活跃赏金（含已完成用于日历参考）
  const scheduledCountByDate = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of activeEvaluated) {
      for (const d of entry.bounty.scheduledDates ?? []) {
        counts.set(d, (counts.get(d) ?? 0) + 1);
      }
    }
    return counts;
  }, [activeEvaluated]);

  const todayScheduledCount = scheduledCountByDate.get(todayYmd) ?? 0;
  const unscheduledCount = useMemo(
    () =>
      activeEvaluated.filter(
        (e) => !(e.bounty.scheduledDates && e.bounty.scheduledDates.some((d) => d >= todayYmd)),
      ).length,
    [activeEvaluated, todayYmd],
  );

  const monthCells = useMemo(() => buildMonthGrid(calYear, calMonth), [calYear, calMonth]);

  const stepMonth = (delta: number) => {
    const dt = new Date(calYear, calMonth + delta, 1);
    setCalYear(dt.getFullYear());
    setCalMonth(dt.getMonth());
  };

  const jumpToTodayMonth = () => {
    const ym = parseYearMonth(todayYmd);
    setCalYear(ym.year);
    setCalMonth(ym.month);
  };

  const inspectDayBounties = useMemo(
    () =>
      activeEvaluated.filter((e) => e.bounty.scheduledDates?.includes(inspectDateYmd)),
    [activeEvaluated, inspectDateYmd],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-xs">
      {/* 顶部摘要 + 双视图切换 */}
      <div className="space-y-2.5 border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2.5 py-1 text-[11px] font-semibold text-[#BAE6FD]">
              <CalendarCheck2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              今日已安排 {todayScheduledCount} 项
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/12 px-2.5 py-1 text-[11px] font-semibold text-[#FDE68A]">
              <Clock className="h-3.5 w-3.5 text-[#F59E0B]" />
              待排期 {unscheduledCount} / {activeEvaluated.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-xl border border-[#F4EFE6]/14 bg-[#0D1528] p-0.5">
              <button
                type="button"
                onClick={() => setTab('assign')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  tab === 'assign'
                    ? 'bg-[#F59E0B] text-[#070B16]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Calendar className="h-3 w-3" />
                按赏金排期
              </button>
              <button
                type="button"
                onClick={() => setTab('calendar')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                  tab === 'calendar'
                    ? 'bg-[#38BDF8] text-[#070B16]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <CalendarDays className="h-3 w-3" />
                按日日程表
              </button>
            </div>
            <button
              type="button"
              onClick={() => openBountyGuild()}
              className="inline-flex items-center gap-1 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-2.5 py-1.5 text-[11px] font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/25"
            >
              <ScrollText className="h-3 w-3 text-[#F59E0B]" />
              悬赏公会
            </button>
          </div>
        </div>
      </div>

      {/* 主内容区 */}
      {activeEvaluated.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/12 text-[#F59E0B]">
            <CalendarDays className="h-6 w-6" />
          </div>
          <div className="text-sm font-semibold text-white">当前没有待办赏金任务</div>
          <p className="max-w-sm text-[11.5px] leading-relaxed text-[#94A3B8]">
            先前往「悬赏公会」发布作业或学习计划，再回到星历日程司把它们分配到合适的日期吧。
          </p>
          <button
            type="button"
            onClick={() => openBountyGuild()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
          >
            <ScrollText className="h-3.5 w-3.5" />
            前往悬赏公会
          </button>
        </div>
      ) : tab === 'assign' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#F4EFE6]/10 overflow-y-auto md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:divide-x md:divide-y-0 md:overflow-hidden">
          {/* 左侧：待办赏金列表 */}
          <div className="flex min-h-0 flex-col md:overflow-hidden">
            <div className="flex items-center gap-1.5 border-b border-[#F4EFE6]/8 px-3.5 py-2.5 sm:px-4">
              {(
                [
                  { id: 'all', label: `全部 (${activeEvaluated.length})` },
                  { id: 'unscheduled', label: `未排期 (${unscheduledCount})` },
                  {
                    id: 'scheduled',
                    label: `已排期 (${activeEvaluated.length - unscheduledCount})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setListFilter(f.id)}
                  className={`rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                    listFilter === f.id
                      ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                      : 'bg-[#10182B] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3.5 sm:p-4">
              {filteredBounties.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#0D1528]/60 px-3 py-6 text-center text-[11px] text-[#94A3B8]">
                  该筛选下暂无赏金任务
                </div>
              ) : (
                filteredBounties.map((entry) => {
                  const { bounty, difficulty, isUrgent } = entry;
                  const isSelected = bounty.id === effectiveSelectedId;
                  const scheduled = bounty.scheduledDates ?? [];
                  const kind = getEffectiveBountyKind(bounty);
                  const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];

                  return (
                    <button
                      key={bounty.id}
                      type="button"
                      onClick={() => {
                        setSelectedBountyId(bounty.id);
                        const firstTarget =
                          scheduled.find((d) => d >= todayYmd) ?? todayYmd;
                        const ym = parseYearMonth(firstTarget);
                        setCalYear(ym.year);
                        setCalMonth(ym.month);
                      }}
                      className={`w-full rounded-2xl border p-3 text-left transition ${
                        isSelected
                          ? 'border-[#F59E0B]/70 bg-[#17213B] shadow-[0_0_20px_rgba(245,158,11,0.16)]'
                          : 'border-[#F4EFE6]/12 bg-[#0E1629]/85 hover:border-[#F4EFE6]/28'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            {isUrgent && (
                              <span className="rounded-full bg-red-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-red-200">
                                紧急
                              </span>
                            )}
                            <span
                              className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${DARK_DIFF_BADGE[difficulty]}`}
                            >
                              {diffMeta.label}
                            </span>
                            <span className="text-[10px] text-[#94A3B8]">
                              {kind === 'study_plan'
                                ? `${STUDY_PLAN_SUBKIND_META[bounty.studySubKind ?? 'study'].label}计划`
                                : kind === 'general_homework'
                                  ? '通用作业'
                                  : '章节作业'}
                            </span>
                          </div>
                          <div className="mt-1 truncate text-xs font-bold text-white">
                            {bounty.title}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-[#94A3B8]">
                          截 {entry.deadlineDateText}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        {scheduled.length === 0 ? (
                          <span className="text-[10px] text-[#64748B]">尚未安排执行日期</span>
                        ) : (
                          <>
                            {scheduled.slice(0, 5).map((d) => (
                              <span
                                key={d}
                                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                  d === todayYmd
                                    ? 'bg-[#38BDF8]/25 text-[#BAE6FD]'
                                    : d < todayYmd
                                      ? 'bg-[#F4EFE6]/8 text-[#64748B]'
                                      : 'bg-[#F59E0B]/20 text-[#FDE68A]'
                                }`}
                              >
                                {formatYmdShortLabel(d, todayYmd)}
                              </span>
                            ))}
                            {scheduled.length > 5 && (
                              <span className="text-[10px] text-[#94A3B8]">
                                +{scheduled.length - 5}天
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 右侧：当前选中赏金的多选日历排期器 */}
          {selectedEntry && (() => {
            const { bounty } = selectedEntry;
            const bounds = getBountySchedulableBounds(bounty, todayYmd);
            const deadlineYmd = getBountyDeadlineYmd(bounty.deadline);
            const selectedDates = bounty.scheduledDates ?? [];
            const selectedSet = new Set(selectedDates);
            const spanDates =
              bounds.canSchedule && bounds.maxDate
                ? listDatesBetweenInclusive(bounds.minDate, bounds.maxDate, 15)
                : [];
            const canSelectAllSpan =
              bounds.canSchedule && bounds.maxDate !== null && spanDates.length > 0 && spanDates.length <= 14;

            return (
              <div className="flex min-h-0 flex-col overflow-y-auto bg-[#090F1E]/75 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-medium text-[#38BDF8]">
                      正在排期（支持多选日期）
                    </div>
                    <h3 className="mt-0.5 text-sm font-bold text-white">{bounty.title}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModal();
                      startBountyFocusSession(bounty.id);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#F59E0B] px-2.5 py-1.5 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
                  >
                    <Flame className="h-3 w-3" />
                    立即专注
                  </button>
                </div>

                {/* 可选范围提示条 */}
                <div
                  className={`mt-2.5 rounded-xl border px-3 py-2 text-[11px] ${
                    bounds.canSchedule
                      ? 'border-[#38BDF8]/25 bg-[#38BDF8]/10 text-[#BAE6FD]'
                      : 'border-red-400/35 bg-red-500/14 text-red-200'
                  }`}
                >
                  {bounds.canSchedule ? (
                    bounds.maxDate ? (
                      <span>
                        可选范围：<strong className="font-mono text-white">{bounds.minDate}</strong>（今日）至{' '}
                        <strong className="font-mono text-white">{bounds.maxDate}</strong>（截止日），均包含。
                      </span>
                    ) : (
                      <span>
                        该赏金未设截止日，可多选 <strong className="font-mono text-white">{bounds.minDate}</strong>（今日）及之后任意日期。
                      </span>
                    )
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-300" />
                      {bounds.reason}
                    </span>
                  )}
                </div>

                {/* 月历导航 */}
                <div className="mt-3.5 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => stepMonth(-1)}
                    aria-label="上个月"
                    className="rounded-lg border border-[#F4EFE6]/14 bg-[#10182B] p-1.5 text-[#CBD5E1] transition hover:bg-[#1A2540] hover:text-white"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-white">
                      {calYear} 年 {calMonth + 1} 月
                    </span>
                    <button
                      type="button"
                      onClick={jumpToTodayMonth}
                      className="rounded-md bg-[#F4EFE6]/8 px-2 py-0.5 text-[10px] text-[#7DD3FC] transition hover:bg-[#38BDF8]/20"
                    >
                      本月
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => stepMonth(1)}
                    aria-label="下个月"
                    className="rounded-lg border border-[#F4EFE6]/14 bg-[#10182B] p-1.5 text-[#CBD5E1] transition hover:bg-[#1A2540] hover:text-white"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {/* 星期标题 */}
                <div className="mt-2.5 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-[#64748B]">
                  {WEEKDAYS_MON_FIRST.map((w) => (
                    <div key={w} className="py-1">
                      周{w}
                    </div>
                  ))}
                </div>

                {/* 日历多选网格 */}
                <div className="grid grid-cols-7 gap-1.5">
                  {monthCells.map((cellYmd, idx) => {
                    if (!cellYmd) {
                      return <div key={`empty-${idx}`} className="h-10" />;
                    }
                    const dayNum = Number(cellYmd.slice(8, 10));
                    const isSelected = selectedSet.has(cellYmd);
                    const allowed = isDateSchedulableForBounty(bounty, cellYmd, todayYmd);
                    const isToday = cellYmd === todayYmd;
                    const isDeadline = cellYmd === deadlineYmd;
                    const totalThatDay = scheduledCountByDate.get(cellYmd) ?? 0;
                    const clickable = allowed || isSelected;

                    return (
                      <button
                        key={cellYmd}
                        type="button"
                        disabled={!clickable}
                        onClick={() => toggleBountyScheduledDate(bounty.id, cellYmd)}
                        title={
                          allowed
                            ? isSelected
                              ? `取消 ${cellYmd} 排期`
                              : `安排至 ${cellYmd}`
                            : isSelected
                              ? `取消历史排期 ${cellYmd}`
                              : '超出今日至截止日范围，不可选择'
                        }
                        className={`relative flex h-10 flex-col items-center justify-center rounded-xl border text-xs transition ${
                          isSelected
                            ? 'border-[#F59E0B] bg-[#F59E0B] font-bold text-[#070B16] shadow-[0_0_12px_rgba(245,158,11,0.4)]'
                            : allowed
                              ? isToday
                                ? 'border-[#38BDF8]/65 bg-[#38BDF8]/16 font-semibold text-white hover:bg-[#38BDF8]/28'
                                : 'border-[#F4EFE6]/14 bg-[#10182B] text-[#E2E8F0] hover:border-[#F59E0B]/55 hover:bg-[#192440]'
                              : 'cursor-not-allowed border-transparent bg-[#0A101E]/60 text-[#334155]'
                        }`}
                      >
                        <span className="leading-none">{dayNum}</span>
                        <div className="mt-0.5 flex items-center gap-0.5">
                          {isToday && (
                            <span
                              className={`text-[8.5px] font-bold leading-none ${
                                isSelected ? 'text-[#070B16]' : 'text-[#38BDF8]'
                              }`}
                            >
                              今
                            </span>
                          )}
                          {isDeadline && (
                            <span
                              className={`text-[8.5px] font-bold leading-none ${
                                isSelected ? 'text-[#070B16]' : 'text-red-400'
                              }`}
                            >
                              截
                            </span>
                          )}
                          {!isToday && !isDeadline && totalThatDay > 0 && (
                            <span
                              className={`h-1 w-1 rounded-full ${
                                isSelected ? 'bg-[#070B16]' : 'bg-[#F59E0B]/70'
                              }`}
                            />
                          )}
                        </div>
                        {isSelected && (
                          <Check className="absolute right-1 top-1 h-2.5 w-2.5 stroke-[3] text-[#070B16]" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 快捷排期按钮 */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {bounds.canSchedule && !selectedSet.has(todayYmd) && (
                    <button
                      type="button"
                      onClick={() => toggleBountyScheduledDate(bounty.id, todayYmd)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#BAE6FD] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/30"
                    >
                      <Sparkles className="h-3 w-3" />
                      安排今天
                    </button>
                  )}
                  {canSelectAllSpan && (
                    <button
                      type="button"
                      onClick={() => setBountyScheduledDates(bounty.id, spanDates)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/14 px-2.5 py-1.5 text-[11px] font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/25"
                    >
                      <CalendarCheck2 className="h-3 w-3" />
                      全选今日～截止日 ({spanDates.length}天)
                    </button>
                  )}
                  {selectedDates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setBountyScheduledDates(bounty.id, [])}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] text-[#94A3B8] transition hover:bg-red-500/18 hover:text-red-200"
                    >
                      <Trash2 className="h-3 w-3" />
                      清空排期
                    </button>
                  )}
                </div>

                {/* 已选日期胶囊清单 */}
                <div className="mt-3 rounded-xl border border-[#F4EFE6]/10 bg-[#0D1528]/80 p-3">
                  <div className="flex items-center justify-between text-[10.5px] text-[#94A3B8]">
                    <span>已安排日期（{selectedDates.length} 天）</span>
                    <span>点击胶囊可快速移除</span>
                  </div>
                  {selectedDates.length === 0 ? (
                    <p className="mt-1.5 text-[11px] text-[#64748B]">
                      点击上方高亮日期即可为该赏金安排执行日程（可多选）。
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedDates.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleBountyScheduledDate(bounty.id, d)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/16 px-2 py-1 font-mono text-[10.5px] font-semibold text-[#FEF3C7] transition hover:bg-red-500/20 hover:text-red-200"
                        >
                          <span>
                            {formatYmdShortLabel(d, todayYmd)} ({d.slice(5)})
                          </span>
                          <X className="h-2.5 w-2.5" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      ) : (
        /* ==================== 按日日程表视图 ==================== */
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#F4EFE6]/10 overflow-y-auto md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:divide-x md:divide-y-0 md:overflow-hidden">
          <div className="flex flex-col overflow-y-auto p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                aria-label="上个月"
                className="rounded-lg border border-[#F4EFE6]/14 bg-[#10182B] p-1.5 text-[#CBD5E1] transition hover:bg-[#1A2540] hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-white">
                  {calYear} 年 {calMonth + 1} 月
                </span>
                <button
                  type="button"
                  onClick={() => {
                    jumpToTodayMonth();
                    setInspectDateYmd(todayYmd);
                  }}
                  className="rounded-md bg-[#F4EFE6]/8 px-2 py-0.5 text-[10px] text-[#7DD3FC] transition hover:bg-[#38BDF8]/20"
                >
                  今天
                </button>
              </div>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                aria-label="下个月"
                className="rounded-lg border border-[#F4EFE6]/14 bg-[#10182B] p-1.5 text-[#CBD5E1] transition hover:bg-[#1A2540] hover:text-white"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-[#64748B]">
              {WEEKDAYS_MON_FIRST.map((w) => (
                <div key={w} className="py-1">
                  周{w}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {monthCells.map((cellYmd, idx) => {
                if (!cellYmd) {
                  return <div key={`cal-empty-${idx}`} className="h-11" />;
                }
                const dayNum = Number(cellYmd.slice(8, 10));
                const count = scheduledCountByDate.get(cellYmd) ?? 0;
                const isInspected = cellYmd === inspectDateYmd;
                const isToday = cellYmd === todayYmd;

                return (
                  <button
                    key={cellYmd}
                    type="button"
                    onClick={() => setInspectDateYmd(cellYmd)}
                    className={`flex h-11 flex-col items-center justify-center rounded-xl border text-xs transition ${
                      isInspected
                        ? 'border-[#38BDF8] bg-[#38BDF8]/25 font-bold text-white shadow-[0_0_12px_rgba(56,189,248,0.35)]'
                        : isToday
                          ? 'border-[#38BDF8]/50 bg-[#101D34] text-[#BAE6FD]'
                          : count > 0
                            ? 'border-[#F59E0B]/35 bg-[#191D2E] text-[#FEF3C7] hover:border-[#F59E0B]/60'
                            : 'border-[#F4EFE6]/10 bg-[#0D1528] text-[#94A3B8] hover:border-[#F4EFE6]/25'
                    }`}
                  >
                    <span className="leading-none">{dayNum}</span>
                    {count > 0 && (
                      <span className="mt-0.5 rounded-full bg-[#F59E0B]/25 px-1.5 text-[9px] font-bold text-[#FDE68A]">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex min-h-0 flex-col overflow-y-auto bg-[#090F1E]/75 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/10 pb-2.5">
              <div>
                <div className="text-xs font-bold text-white">
                  {formatYmdFriendlyHeader(inspectDateYmd, todayYmd)}
                </div>
                <div className="text-[10.5px] text-[#94A3B8]">
                  共安排 {inspectDayBounties.length} 项待办赏金任务
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTab('assign')}
                className="rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-2.5 py-1 text-[10.5px] font-semibold text-[#FEF3C7] hover:bg-[#F59E0B]/25"
              >
                去安排任务
              </button>
            </div>

            {inspectDayBounties.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-[#F4EFE6]/14 bg-[#0D1528]/60 px-4 py-8 text-center text-[11px] text-[#94A3B8]">
                这一天还没有安排赏金任务，可切换到「按赏金排期」勾选此日期。
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {inspectDayBounties.map((entry) => {
                  const { bounty, difficulty, isUrgent } = entry;
                  const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];
                  return (
                    <div
                      key={bounty.id}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-[#F4EFE6]/12 bg-[#10182B] p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1">
                          {isUrgent && (
                            <span className="rounded-full bg-red-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-red-200">
                              紧急
                            </span>
                          )}
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${DARK_DIFF_BADGE[difficulty]}`}
                          >
                            {diffMeta.label}
                          </span>
                          <span className="font-mono text-[10px] text-[#94A3B8]">
                            截 {entry.deadlineDateText}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-xs font-bold text-white">
                          {bounty.title}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleBountyScheduledDate(bounty.id, inspectDateYmd)}
                          title="从当日移除"
                          className="rounded-lg border border-[#F4EFE6]/14 px-2 py-1 text-[10.5px] text-[#94A3B8] hover:border-red-400/40 hover:bg-red-500/18 hover:text-red-200"
                        >
                          移出
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseModal();
                            startBountyFocusSession(bounty.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[10.5px] font-semibold text-[#070B16] hover:bg-[#FBBF24]"
                        >
                          <Flame className="h-3 w-3" />
                          专注
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
