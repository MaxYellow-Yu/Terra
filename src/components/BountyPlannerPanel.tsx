import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CalendarCheck2,
  CalendarDays,
  Castle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Flame,
  History,
  MapPin,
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
  type WorldNodeType,
} from '@/types/world';
import {
  formatYmdFriendlyHeader,
  formatYmdShortLabel,
  getBountyDeadlineYmd,
  getBountySchedulableBounds,
  getTaskRolledOverDates,
  isDateSchedulableForBounty,
  isTaskRolledOver,
  isTaskScheduledOnDate,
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

const NODE_TYPE_META: Readonly<
  Record<WorldNodeType, { readonly label: string; readonly cls: string }>
> = {
  city: {
    label: '城邦',
    cls: 'border-amber-400/40 bg-amber-500/18 text-amber-200',
  },
  beacon: {
    label: '灯塔',
    cls: 'border-sky-400/40 bg-sky-500/18 text-sky-200',
  },
  wonder: {
    label: '奇观',
    cls: 'border-purple-400/45 bg-purple-500/20 text-purple-200',
  },
};

function buildMonthGrid(year: number, monthIndex0: number): (string | null)[] {
  const firstDay = new Date(year, monthIndex0, 1);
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
 * - 支持对「赏金任务」及任意「城邦 / 灯塔 / 奇观」进行多日排期；
 * - 排期当日未完成时次日自动顺延，并以特殊紫红底色高亮提醒；
 * - 完成城邦/灯塔/奇观排期任务可直接点亮对应建筑并领取点亮奖励。
 */
export function BountyPlannerPanel({ onCloseModal }: BountyPlannerPanelProps) {
  const bounties = useWorldStore((s) => s.bounties);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);

  const toggleBountyScheduledDate = useWorldStore((s) => s.toggleBountyScheduledDate);
  const setBountyScheduledDates = useWorldStore((s) => s.setBountyScheduledDates);
  const toggleNodeScheduledDate = useWorldStore((s) => s.toggleNodeScheduledDate);
  const setNodeScheduledDates = useWorldStore((s) => s.setNodeScheduledDates);
  const completeScheduledNode = useWorldStore((s) => s.completeScheduledNode);
  const startBountyFocusSession = useWorldStore((s) => s.startBountyFocusSession);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const selectNode = useWorldStore((s) => s.selectNode);
  const requestCameraFlyTo = useWorldStore((s) => s.requestCameraFlyTo);
  const openBountyGuild = useWorldStore((s) => s.openBountyGuild);
  const plannerFocusBountyId = useWorldStore((s) => s.plannerFocusBountyId);
  const plannerReturnToGuild = useWorldStore((s) => s.plannerReturnToGuild);

  const todayYmd = getLocalDateString();
  const initialYm = parseYearMonth(todayYmd);

  const [tab, setTab] = useState<'assign' | 'calendar'>('assign');
  const [targetSource, setTargetSource] = useState<'bounty' | 'node'>('bounty');
  const [listFilter, setListFilter] = useState<'all' | 'unscheduled' | 'scheduled'>('all');
  const [nodeTypeFilter, setNodeTypeFilter] = useState<'all' | WorldNodeType>('all');
  const [nodeContinentFilter, setNodeContinentFilter] = useState<string>('all');
  const [nodeLitFilter, setNodeLitFilter] = useState<'unlit' | 'all'>('unlit');
  const [selectedBountyId, setSelectedBountyId] = useState<string>('');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('');
  const [calYear, setCalYear] = useState<number>(initialYm.year);
  const [calMonth, setCalMonth] = useState<number>(initialYm.month);
  const [inspectDateYmd, setInspectDateYmd] = useState<string>(todayYmd);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );
  const continentNameMap = useMemo(
    () => new Map(activeContinents.map((c) => [c.id, c.name])),
    [activeContinents],
  );
  const activeContinentIds = useMemo(
    () => new Set(activeContinents.map((c) => c.id)),
    [activeContinents],
  );
  const activeNodes = useMemo(
    () => nodes.filter((n) => !n.isDeleted && activeContinentIds.has(n.continentId)),
    [nodes, activeContinentIds],
  );
  const activeNodeIds = useMemo(
    () => new Set(activeNodes.map((n) => n.id)),
    [activeNodes],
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

  const filteredNodes = useMemo(() => {
    return activeNodes
      .filter((n) => {
        if (nodeLitFilter === 'unlit' && n.status === 'lit') return false;
        if (nodeTypeFilter !== 'all' && n.nodeType !== nodeTypeFilter) return false;
        if (nodeContinentFilter !== 'all' && n.continentId !== nodeContinentFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const aScheduled = (a.scheduledDates?.length ?? 0) > 0 ? 0 : 1;
        const bScheduled = (b.scheduledDates?.length ?? 0) > 0 ? 0 : 1;
        if (aScheduled !== bScheduled) return aScheduled - bScheduled;
        if (a.status !== b.status) return a.status === 'lit' ? 1 : -1;
        return a.title.localeCompare(b.title, 'zh-CN');
      });
  }, [activeNodes, nodeLitFilter, nodeTypeFilter, nodeContinentFilter]);

  // 当从悬赏大厅一键携带特定任务跳转日程司时，自动切至「按任务排期 → 赏金任务」并选中该任务
  useEffect(() => {
    if (!plannerFocusBountyId) return;
    setTab('assign');
    setTargetSource('bounty');
    setListFilter('all');
    setSelectedBountyId(plannerFocusBountyId);
    const target = activeEvaluated.find((e) => e.bounty.id === plannerFocusBountyId);
    const firstDate =
      target?.bounty.scheduledDates?.find((d) => d >= todayYmd) ?? todayYmd;
    const ym = parseYearMonth(firstDate);
    setCalYear(ym.year);
    setCalMonth(ym.month);
  }, [plannerFocusBountyId, activeEvaluated, todayYmd]);

  const effectiveSelectedBountyId = useMemo(() => {
    if (filteredBounties.some((e) => e.bounty.id === selectedBountyId)) {
      return selectedBountyId;
    }
    return filteredBounties[0]?.bounty.id ?? activeEvaluated[0]?.bounty.id ?? '';
  }, [filteredBounties, activeEvaluated, selectedBountyId]);

  const effectiveSelectedNodeId = useMemo(() => {
    if (filteredNodes.some((n) => n.id === selectedNodeId)) {
      return selectedNodeId;
    }
    return filteredNodes[0]?.id ?? activeNodes[0]?.id ?? '';
  }, [filteredNodes, activeNodes, selectedNodeId]);

  useEffect(() => {
    if (effectiveSelectedBountyId && effectiveSelectedBountyId !== selectedBountyId) {
      setSelectedBountyId(effectiveSelectedBountyId);
    }
  }, [effectiveSelectedBountyId, selectedBountyId]);

  useEffect(() => {
    if (effectiveSelectedNodeId && effectiveSelectedNodeId !== selectedNodeId) {
      setSelectedNodeId(effectiveSelectedNodeId);
    }
  }, [effectiveSelectedNodeId, selectedNodeId]);

  const selectedEntry = useMemo(
    () => activeEvaluated.find((e) => e.bounty.id === effectiveSelectedBountyId) ?? null,
    [activeEvaluated, effectiveSelectedBountyId],
  );
  const selectedNode = useMemo(
    () => activeNodes.find((n) => n.id === effectiveSelectedNodeId) ?? null,
    [activeNodes, effectiveSelectedNodeId],
  );

  // 统计每天安排了多少个活跃赏金 + 节点探索任务（今日同时计入动态顺延任务，不改写原定日期）
  const scheduledCountByDate = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of activeEvaluated) {
      for (const d of entry.bounty.scheduledDates ?? []) {
        counts.set(d, (counts.get(d) ?? 0) + 1);
      }
      if (isTaskRolledOver(entry.bounty.scheduledDates, false, todayYmd)) {
        counts.set(todayYmd, (counts.get(todayYmd) ?? 0) + 1);
      }
    }
    for (const node of activeNodes) {
      if (node.status === 'lit') continue;
      for (const d of node.scheduledDates ?? []) {
        counts.set(d, (counts.get(d) ?? 0) + 1);
      }
      if (isTaskRolledOver(node.scheduledDates, false, todayYmd)) {
        counts.set(todayYmd, (counts.get(todayYmd) ?? 0) + 1);
      }
    }
    return counts;
  }, [activeEvaluated, activeNodes, todayYmd]);

  const todayScheduledCount = scheduledCountByDate.get(todayYmd) ?? 0;
  const unscheduledBountyCount = useMemo(
    () =>
      activeEvaluated.filter(
        (e) => !(e.bounty.scheduledDates && e.bounty.scheduledDates.some((d) => d >= todayYmd)),
      ).length,
    [activeEvaluated, todayYmd],
  );
  const scheduledUnlitNodeCount = useMemo(
    () =>
      activeNodes.filter(
        (n) => n.status !== 'lit' && Boolean(n.scheduledDates && n.scheduledDates.length > 0),
      ).length,
    [activeNodes],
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
      activeEvaluated.filter((e) =>
        isTaskScheduledOnDate(e.bounty.scheduledDates, false, inspectDateYmd, todayYmd),
      ),
    [activeEvaluated, inspectDateYmd, todayYmd],
  );
  const inspectDayNodes = useMemo(
    () =>
      activeNodes.filter((n) =>
        isTaskScheduledOnDate(n.scheduledDates, n.status === 'lit', inspectDateYmd, todayYmd),
      ),
    [activeNodes, inspectDateYmd, todayYmd],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-xs">
      {/* 顶部摘要 + 双视图切换 */}
      <div className="space-y-2.5 border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2.5 py-1 text-[11px] font-semibold text-[#BAE6FD]">
              <CalendarCheck2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              今日待办 {todayScheduledCount} 项
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/12 px-2.5 py-1 text-[11px] font-semibold text-[#FDE68A]">
              <Clock className="h-3.5 w-3.5 text-[#F59E0B]" />
              赏金待排 {unscheduledBountyCount} · 节点已排 {scheduledUnlitNodeCount}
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
                按任务排期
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
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                plannerReturnToGuild
                  ? 'border-[#F59E0B]/70 bg-gradient-to-r from-[#D97706] to-[#F59E0B] text-[#1A120B] shadow-[0_0_16px_rgba(245,158,11,0.35)] hover:brightness-110'
                  : 'border-[#F59E0B]/35 bg-[#F59E0B]/14 text-[#FEF3C7] hover:bg-[#F59E0B]/25'
              }`}
            >
              {plannerReturnToGuild ? (
                <>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>返回悬赏大厅</span>
                </>
              ) : (
                <>
                  <ScrollText className="h-3 w-3 text-[#F59E0B]" />
                  <span>悬赏大厅</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 主内容区 */}
      {tab === 'assign' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#F4EFE6]/10 overflow-y-auto md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:divide-x md:divide-y-0 md:overflow-hidden">
          {/* 左侧：赏金任务 / 城邦·灯塔·奇观 列表 */}
          <div className="flex min-h-0 flex-col md:overflow-hidden">
            {/* 排期对象大类切换 */}
            <div className="flex items-center gap-1.5 border-b border-[#F4EFE6]/10 bg-[#0A1020]/70 px-3.5 py-2 sm:px-4">
              <button
                type="button"
                onClick={() => setTargetSource('bounty')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-[11px] font-bold transition ${
                  targetSource === 'bounty'
                    ? 'bg-[#F59E0B]/22 text-[#FEF3C7] ring-1 ring-[#F59E0B]/50'
                    : 'bg-[#10182B] text-[#94A3B8] hover:text-white'
                }`}
              >
                <ScrollText className="h-3.5 w-3.5 text-[#F59E0B]" />
                赏金任务 ({activeEvaluated.length})
              </button>
              <button
                type="button"
                onClick={() => setTargetSource('node')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-[11px] font-bold transition ${
                  targetSource === 'node'
                    ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/50'
                    : 'bg-[#10182B] text-[#94A3B8] hover:text-white'
                }`}
              >
                <Castle className="h-3.5 w-3.5 text-[#38BDF8]" />
                城邦·灯塔·奇观 ({activeNodes.filter((n) => n.status !== 'lit').length})
              </button>
            </div>

            {targetSource === 'bounty' ? (
              <>
                <div className="flex items-center gap-1.5 border-b border-[#F4EFE6]/8 px-3.5 py-2 sm:px-4">
                  {(
                    [
                      { id: 'all', label: `全部 (${activeEvaluated.length})` },
                      { id: 'unscheduled', label: `未排期 (${unscheduledBountyCount})` },
                      {
                        id: 'scheduled',
                        label: `已排期 (${activeEvaluated.length - unscheduledBountyCount})`,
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
                      该筛选下暂无待办赏金任务
                    </div>
                  ) : (
                    filteredBounties.map((entry) => {
                      const { bounty, difficulty, isUrgent } = entry;
                      const isSelected = bounty.id === effectiveSelectedBountyId;
                      const scheduled = bounty.scheduledDates ?? [];
                      const isRolledOver = isTaskRolledOver(bounty.scheduledDates, false, todayYmd);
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
                              : isRolledOver
                                ? 'border-fuchsia-400/50 bg-gradient-to-r from-fuchsia-950/55 via-[#261233]/90 to-[#14142b]/90 hover:border-fuchsia-300/75'
                                : 'border-[#F4EFE6]/12 bg-[#0E1629]/85 hover:border-[#F4EFE6]/28'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1">
                                {isRolledOver && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-100">
                                    <History className="h-2.5 w-2.5" />
                                    顺延
                                  </span>
                                )}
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
              </>
            ) : (
              <>
                {/* 城邦 / 灯塔 / 奇观筛选栏 */}
                <div className="space-y-1.5 border-b border-[#F4EFE6]/8 px-3.5 py-2 sm:px-4">
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'all', label: '全部类型' },
                        { id: 'city', label: '城邦' },
                        { id: 'beacon', label: '灯塔' },
                        { id: 'wonder', label: '奇观' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setNodeTypeFilter(f.id)}
                        className={`rounded-lg px-2 py-1 text-[10px] font-medium transition ${
                          nodeTypeFilter === f.id
                            ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                            : 'bg-[#10182B] text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setNodeLitFilter((prev) => (prev === 'unlit' ? 'all' : 'unlit'))
                      }
                      className={`ml-auto rounded-lg px-2 py-1 text-[10px] font-medium transition ${
                        nodeLitFilter === 'unlit'
                          ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/35'
                          : 'bg-[#10182B] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {nodeLitFilter === 'unlit' ? '仅未点亮' : '含已点亮'}
                    </button>
                  </div>
                  {activeContinents.length > 1 && (
                    <select
                      value={nodeContinentFilter}
                      onChange={(e) => setNodeContinentFilter(e.target.value)}
                      className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#0D1528] px-2.5 py-1 text-[10.5px] text-[#E2E8F0] outline-none"
                    >
                      <option value="all">全部大陆（{activeContinents.length}）</option>
                      {activeContinents.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3.5 sm:p-4">
                  {filteredNodes.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#0D1528]/60 px-3 py-6 text-center text-[11px] text-[#94A3B8]">
                      当前筛选下暂无城邦、灯塔或奇观节点
                    </div>
                  ) : (
                    filteredNodes.map((node) => {
                      const isSelected = node.id === effectiveSelectedNodeId;
                      const scheduled = node.scheduledDates ?? [];
                      const isRolledOver = isTaskRolledOver(
                        node.scheduledDates,
                        node.status === 'lit',
                        todayYmd,
                      );
                      const typeMeta = NODE_TYPE_META[node.nodeType];
                      const cName = continentNameMap.get(node.continentId) ?? '未知大陆';

                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => {
                            setSelectedNodeId(node.id);
                            const firstTarget =
                              scheduled.find((d) => d >= todayYmd) ?? todayYmd;
                            const ym = parseYearMonth(firstTarget);
                            setCalYear(ym.year);
                            setCalMonth(ym.month);
                          }}
                          className={`w-full rounded-2xl border p-3 text-left transition ${
                            isSelected
                              ? 'border-[#38BDF8]/75 bg-[#12223C] shadow-[0_0_20px_rgba(56,189,248,0.18)]'
                              : isRolledOver
                                ? 'border-fuchsia-400/50 bg-gradient-to-r from-fuchsia-950/55 via-[#261233]/90 to-[#14142b]/90 hover:border-fuchsia-300/75'
                                : 'border-[#F4EFE6]/12 bg-[#0E1629]/85 hover:border-[#F4EFE6]/28'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1">
                                {isRolledOver && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-100">
                                    <History className="h-2.5 w-2.5" />
                                    顺延
                                  </span>
                                )}
                                <span
                                  className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${typeMeta.cls}`}
                                >
                                  {typeMeta.label}
                                </span>
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-[#94A3B8]">
                                  <Compass className="h-2.5 w-2.5 text-[#38BDF8]" />
                                  {cName}
                                </span>
                              </div>
                              <div className="mt-1 truncate text-xs font-bold text-white">
                                {node.title}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                node.status === 'lit'
                                  ? 'bg-emerald-500/18 text-emerald-200'
                                  : 'bg-[#F59E0B]/16 text-[#FDE68A]'
                              }`}
                            >
                              {node.status === 'lit'
                                ? '已点亮'
                                : `+${node.nodeType === 'wonder' ? 32 : 18}星尘`}
                            </span>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1">
                            {scheduled.length === 0 ? (
                              <span className="text-[10px] text-[#64748B]">尚未安排探索日期</span>
                            ) : (
                              scheduled.slice(0, 5).map((d) => (
                                <span
                                  key={d}
                                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                    d === todayYmd
                                      ? 'bg-[#38BDF8]/25 text-[#BAE6FD]'
                                      : 'bg-[#F59E0B]/20 text-[#FDE68A]'
                                  }`}
                                >
                                  {formatYmdShortLabel(d, todayYmd)}
                                </span>
                              ))
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>

          {/* 右侧：多选日历排期器（同时支持赏金 & 城邦/灯塔/奇观） */}
          {targetSource === 'bounty' && selectedEntry ? (() => {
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
              bounds.canSchedule &&
              bounds.maxDate !== null &&
              spanDates.length > 0 &&
              spanDates.length <= 14;

            return (
              <div className="flex min-h-0 flex-col overflow-y-auto bg-[#090F1E]/75 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-medium text-[#F59E0B]">
                      正在排期赏金（过期未完成且后续无排期将显示顺延，保留原定日期）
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
          })() : targetSource === 'node' && selectedNode ? (() => {
            const typeMeta = NODE_TYPE_META[selectedNode.nodeType];
            const selectedDates = selectedNode.scheduledDates ?? [];
            const selectedSet = new Set(selectedDates);
            const cName = continentNameMap.get(selectedNode.continentId) ?? '未知大陆';
            const rewardStardust = selectedNode.nodeType === 'wonder' ? 32 : 18;

            return (
              <div className="flex min-h-0 flex-col overflow-y-auto bg-[#090F1E]/75 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[#38BDF8]">
                      <span>正在排期{typeMeta.label}（{cName}）</span>
                    </div>
                    <h3 className="mt-0.5 text-sm font-bold text-white">{selectedNode.title}</h3>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {selectedNode.status !== 'lit' && (
                      <button
                        type="button"
                        onClick={() => completeScheduledNode(selectedNode.id)}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-400 px-2.5 py-1.5 text-[11px] font-bold text-[#070B16] transition hover:bg-emerald-300"
                      >
                        <Sparkles className="h-3 w-3" />
                        完成点亮 (+{rewardStardust}星尘)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onCloseModal();
                        startFocusSession(selectedNode.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#F59E0B] px-2.5 py-1.5 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
                    >
                      <Flame className="h-3 w-3" />
                      专注探索
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-3 py-2 text-[11px] text-[#BAE6FD]">
                  完成该{typeMeta.label}排期后将自动<strong>点亮该建筑</strong>并领取{' '}
                  <strong className="text-[#FDE68A]">+{rewardStardust} 灵感星尘</strong> 奖励；过期未点亮且后续无排期将在今日高亮显示顺延（保留原定日期）。
                </div>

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
                      return <div key={`n-empty-${idx}`} className="h-10" />;
                    }
                    const dayNum = Number(cellYmd.slice(8, 10));
                    const isSelected = selectedSet.has(cellYmd);
                    const allowed = cellYmd >= todayYmd;
                    const isToday = cellYmd === todayYmd;
                    const totalThatDay = scheduledCountByDate.get(cellYmd) ?? 0;
                    const clickable = allowed || isSelected;

                    return (
                      <button
                        key={cellYmd}
                        type="button"
                        disabled={!clickable}
                        onClick={() => toggleNodeScheduledDate(selectedNode.id, cellYmd)}
                        className={`relative flex h-10 flex-col items-center justify-center rounded-xl border text-xs transition ${
                          isSelected
                            ? 'border-[#38BDF8] bg-[#38BDF8] font-bold text-[#070B16] shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                            : allowed
                              ? isToday
                                ? 'border-[#38BDF8]/65 bg-[#38BDF8]/16 font-semibold text-white hover:bg-[#38BDF8]/28'
                                : 'border-[#F4EFE6]/14 bg-[#10182B] text-[#E2E8F0] hover:border-[#38BDF8]/55 hover:bg-[#192440]'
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
                          {!isToday && totalThatDay > 0 && (
                            <span
                              className={`h-1 w-1 rounded-full ${
                                isSelected ? 'bg-[#070B16]' : 'bg-[#38BDF8]/70'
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

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {!selectedSet.has(todayYmd) && (
                    <button
                      type="button"
                      onClick={() => toggleNodeScheduledDate(selectedNode.id, todayYmd)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#BAE6FD] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/30"
                    >
                      <Sparkles className="h-3 w-3" />
                      安排今天
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModal();
                      enterContinent(selectedNode.continentId);
                      selectNode(selectedNode.id);
                      requestCameraFlyTo(selectedNode.x, selectedNode.y, { zoom: 1.05 });
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] text-[#E2E8F0] transition hover:bg-[#F4EFE6]/14"
                  >
                    <MapPin className="h-3 w-3 text-[#38BDF8]" />
                    定位建筑
                  </button>
                  {selectedDates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setNodeScheduledDates(selectedNode.id, [])}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] text-[#94A3B8] transition hover:bg-red-500/18 hover:text-red-200"
                    >
                      <Trash2 className="h-3 w-3" />
                      清空排期
                    </button>
                  )}
                </div>

                <div className="mt-3 rounded-xl border border-[#F4EFE6]/10 bg-[#0D1528]/80 p-3">
                  <div className="flex items-center justify-between text-[10.5px] text-[#94A3B8]">
                    <span>已安排日期（{selectedDates.length} 天）</span>
                    <span>点击胶囊可快速移除</span>
                  </div>
                  {selectedDates.length === 0 ? (
                    <p className="mt-1.5 text-[11px] text-[#64748B]">
                      点击上方日期即可为该{typeMeta.label}安排探索排期（可多选）。
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedDates.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleNodeScheduledDate(selectedNode.id, d)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/16 px-2 py-1 font-mono text-[10.5px] font-semibold text-[#E0F2FE] transition hover:bg-red-500/20 hover:text-red-200"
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
          })() : (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-[#94A3B8]">
              请选择左侧的赏金任务或城邦/灯塔/奇观以安排日期
            </div>
          )}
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
                  共安排 {inspectDayBounties.length + inspectDayNodes.length} 项任务（赏金{' '}
                  {inspectDayBounties.length} · 节点 {inspectDayNodes.length}）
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

            {inspectDayBounties.length === 0 && inspectDayNodes.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-[#F4EFE6]/14 bg-[#0D1528]/60 px-4 py-8 text-center text-[11px] text-[#94A3B8]">
                这一天还没有安排任务，可切换到「按任务排期」为赏金或城邦/灯塔/奇观勾选此日期。
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {/* 当日城邦 / 灯塔 / 奇观排期 */}
                {inspectDayNodes.map((node) => {
                  const typeMeta = NODE_TYPE_META[node.nodeType];
                  const isLit = node.status === 'lit';
                  const rolledFromDates = getTaskRolledOverDates(
                    node.scheduledDates,
                    isLit,
                    todayYmd,
                  );
                  const isRolledOver =
                    inspectDateYmd === todayYmd && rolledFromDates.length > 0;
                  const cName = continentNameMap.get(node.continentId) ?? '未知大陆';
                  return (
                    <div
                      key={node.id}
                      className={`flex items-center justify-between gap-2 rounded-2xl border p-3 ${
                        isRolledOver
                          ? 'border-fuchsia-400/60 bg-gradient-to-r from-fuchsia-950/65 via-[#2a1236]/92 to-[#17122b]/92'
                          : isLit
                            ? 'border-emerald-400/25 bg-[#0F1A2B]/65 opacity-80'
                            : 'border-[#38BDF8]/25 bg-[#101A2F]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1">
                          {isRolledOver && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-100">
                              <History className="h-2.5 w-2.5" />
                              顺延自 {formatYmdShortLabel(rolledFromDates[rolledFromDates.length - 1]!, todayYmd)}
                            </span>
                          )}
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${typeMeta.cls}`}
                          >
                            {typeMeta.label}
                          </span>
                          <span className="text-[10px] text-[#94A3B8]">{cName}</span>
                        </div>
                        <div
                          className={`mt-1 truncate text-xs font-bold ${
                            isLit ? 'text-[#94A3B8] line-through' : 'text-white'
                          }`}
                        >
                          {node.title}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!isLit && (
                          <button
                            type="button"
                            onClick={() => completeScheduledNode(node.id)}
                            className="inline-flex items-center gap-0.5 rounded-lg bg-emerald-400 px-2 py-1 text-[10.5px] font-bold text-[#070B16] hover:bg-emerald-300"
                          >
                            <Sparkles className="h-3 w-3" />
                            点亮
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onCloseModal();
                            startFocusSession(node.id);
                          }}
                          className="inline-flex items-center gap-0.5 rounded-lg bg-[#F59E0B] px-2 py-1 text-[10.5px] font-semibold text-[#070B16] hover:bg-[#FBBF24]"
                        >
                          <Flame className="h-3 w-3" />
                          专注
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* 当日赏金排期 */}
                {inspectDayBounties.map((entry) => {
                  const { bounty, difficulty, isUrgent } = entry;
                  const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];
                  const rolledFromDates = getTaskRolledOverDates(
                    bounty.scheduledDates,
                    false,
                    todayYmd,
                  );
                  const isRolledOver =
                    inspectDateYmd === todayYmd && rolledFromDates.length > 0;
                  return (
                    <div
                      key={bounty.id}
                      className={`flex items-center justify-between gap-2 rounded-2xl border p-3 ${
                        isRolledOver
                          ? 'border-fuchsia-400/60 bg-gradient-to-r from-fuchsia-950/65 via-[#2a1236]/92 to-[#17122b]/92'
                          : 'border-[#F4EFE6]/12 bg-[#10182B]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1">
                          {isRolledOver && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-100">
                              <History className="h-2.5 w-2.5" />
                              顺延自 {formatYmdShortLabel(rolledFromDates[rolledFromDates.length - 1]!, todayYmd)}
                            </span>
                          )}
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
                      <button
                        type="button"
                        onClick={() => {
                          onCloseModal();
                          startBountyFocusSession(bounty.id);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F59E0B] px-2.5 py-1.5 text-[10.5px] font-semibold text-[#070B16] hover:bg-[#FBBF24]"
                      >
                        <Flame className="h-3 w-3" />
                        专注
                      </button>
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
