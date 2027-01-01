import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CalendarDays,
  Castle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  FileText,
  Flame,
  Gift,
  GripVertical,
  History,
  Layers,
  MapPin,
  ScrollText,
  Sparkles,
  X,
} from 'lucide-react';
import { formatResourceCostShort } from '@/db/buildingCatalog';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BOUNTY_DIFFICULTY_META,
  getEffectiveBountyKind,
  STUDY_PLAN_SUBKIND_META,
  type BountyDifficulty,
  type BountyKind,
  type WorldNodeType,
} from '@/types/world';
import {
  formatYmdFriendlyHeader,
  formatYmdShortLabel,
  getStudyPlanProgress,
  getTaskRolledOverDates,
  isTaskRolledOver,
  isTaskScheduledOnDate,
  isValidBountyRecord,
  shiftYmdDate,
  sortBountiesByUrgency,
  type EvaluatedBountyUrgency,
} from '@/utils/bountyUrgency';
import {
  applyCustomTaskOrder,
  getScheduleScopeKey,
  makeBountyTaskKey,
  makeNodeTaskKey,
  mergeDraggedSubsetOrder,
} from '@/utils/scheduleOrder';
import type { WorldNode } from '@/types/world';

interface BountyOverviewModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const DARK_DIFF_BADGE: Readonly<Record<BountyDifficulty, string>> = {
  easy: 'border-emerald-400/35 bg-emerald-500/18 text-emerald-200',
  medium: 'border-sky-400/35 bg-sky-500/18 text-sky-200',
  hard: 'border-amber-400/40 bg-amber-500/20 text-amber-200',
  epic: 'border-purple-400/40 bg-purple-500/20 text-purple-200',
};

const NODE_TYPE_LABELS: Readonly<Record<WorldNodeType, string>> = {
  beacon: '灯塔',
  city: '城市',
  wonder: '奇观',
};

/**
 * 全局赏金任务总览弹窗（展示全部三大类赏金：章节作业 / 通用作业 / 复习·学习·预习计划）：
 * - 按「紧急日期 = 截止日期 - x」（史诗 1 个月 / 困难 1 周 / 中等 2 天 / 简单 0 天）升序排列全部任务；
 * - 已过紧急日期的待完成任务自动置顶并标注醒目「紧急」标识；
 * - 支持多节点子任务勾选/定位/专注、一键开启沉浸专注、完成领奖或直达主城「悬赏公会」发布新任务。
 */
export function BountyOverviewModal({ open, onClose }: BountyOverviewModalProps) {
  const bounties = useWorldStore((s) => s.bounties);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);
  const scheduleTaskOrder = useWorldStore((s) => s.scheduleTaskOrder);
  const setScheduleTaskOrder = useWorldStore((s) => s.setScheduleTaskOrder);

  const enterContinent = useWorldStore((s) => s.enterContinent);
  const selectNode = useWorldStore((s) => s.selectNode);
  const requestCameraFlyTo = useWorldStore((s) => s.requestCameraFlyTo);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const startBountyFocusSession = useWorldStore((s) => s.startBountyFocusSession);
  const startCustomSubtaskFocusSession = useWorldStore(
    (s) => s.startCustomSubtaskFocusSession,
  );
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);
  const startPlacingChapter = useWorldStore((s) => s.startPlacingChapter);
  const toggleStudyPlanSubtask = useWorldStore((s) => s.toggleStudyPlanSubtask);
  const toggleCustomBountySubtask = useWorldStore((s) => s.toggleCustomBountySubtask);
  const completeAndClaimBounty = useWorldStore((s) => s.completeAndClaimBounty);
  const completeScheduledNode = useWorldStore((s) => s.completeScheduledNode);
  const claimBountyLoot = useWorldStore((s) => s.claimBountyLoot);
  const openBountyGuild = useWorldStore((s) => s.openBountyGuild);
  const openBountyPlanner = useWorldStore((s) => s.openBountyPlanner);

  const todayYmd = getLocalDateString();
  const [scopeMode, setScopeMode] = useState<'day' | 'all'>('day');
  const [selectedDateYmd, setSelectedDateYmd] = useState<string>(todayYmd);
  const [filter, setFilter] = useState<'active' | 'urgent' | 'completed'>('active');
  const [kindFilter, setKindFilter] = useState<'all' | 'world_node' | BountyKind>('all');

  // 桌面鼠标 + 手机触控通用拖拽排序状态（基于 Pointer Events + 专用抓手 touch-action:none，零滚动冲突）
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dragFromIdx, setDragFromIdx] = useState<number>(-1);
  const [dragOverIdx, setDragOverIdx] = useState<number>(-1);
  const [dragDeltaY, setDragDeltaY] = useState<number>(0);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const dragStartYRef = useRef<number>(0);
  const dragFromIdxRef = useRef<number>(-1);
  const dragOverIdxRef = useRef<number>(-1);
  const activePointerIdRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const lastPointerClientYRef = useRef<number>(0);

  // 每次打开赏金界面默认切回「当日安排的赏金任务」
  useEffect(() => {
    if (open) {
      setScopeMode('day');
      setSelectedDateYmd(getLocalDateString());
      setFilter('active');
    }
  }, [open]);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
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
  const activeChapters = useMemo(
    () => chapters.filter((ch) => !ch.isDeleted && activeContinentIds.has(ch.continentId)),
    [chapters, activeContinentIds],
  );
  const activeChapterIds = useMemo(
    () => new Set(activeChapters.map((ch) => ch.id)),
    [activeChapters],
  );

  const sorted = useMemo(() => {
    const validBounties = bounties.filter((b) =>
      isValidBountyRecord(b, activeContinentIds, activeNodeIds, activeChapterIds),
    );
    return sortBountiesByUrgency(validBounties);
  }, [bounties, activeContinentIds, activeNodeIds, activeChapterIds]);

  // 汇总每个日期的待办赏金 + 待点亮排期节点数量（今日自动囊括动态顺延任务，不改写其原定日期）
  const scheduledActiveCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of sorted) {
      if (item.bounty.status !== 'active') continue;
      for (const d of item.bounty.scheduledDates ?? []) {
        map.set(d, (map.get(d) ?? 0) + 1);
      }
      if (isTaskRolledOver(item.bounty.scheduledDates, false, todayYmd)) {
        map.set(todayYmd, (map.get(todayYmd) ?? 0) + 1);
      }
    }
    for (const node of activeNodes) {
      if (node.status === 'lit') continue;
      for (const d of node.scheduledDates ?? []) {
        map.set(d, (map.get(d) ?? 0) + 1);
      }
      if (isTaskRolledOver(node.scheduledDates, false, todayYmd)) {
        map.set(todayYmd, (map.get(todayYmd) ?? 0) + 1);
      }
    }
    return map;
  }, [sorted, activeNodes, todayYmd]);

  const scheduledNodesAll = useMemo(
    () => activeNodes.filter((n) => Boolean(n.scheduledDates && n.scheduledDates.length > 0)),
    [activeNodes],
  );

  // 快捷日期胶囊：今日、明日、后天 + 后续已有排期的最近 5 个日期
  const quickDateChips = useMemo(() => {
    const base = [todayYmd, shiftYmdDate(todayYmd, 1), shiftYmdDate(todayYmd, 2)];
    const extra = Array.from(scheduledActiveCountByDate.keys())
      .filter((d) => d > base[2]!)
      .sort()
      .slice(0, 5);
    return [...base, ...extra];
  }, [todayYmd, scheduledActiveCountByDate]);

  if (!open) {
    return null;
  }

  const scopedSorted =
    scopeMode === 'day'
      ? sorted.filter((item) =>
          isTaskScheduledOnDate(
            item.bounty.scheduledDates,
            item.bounty.status === 'completed',
            selectedDateYmd,
            todayYmd,
          ),
        )
      : sorted;

  const scopedNodes =
    scopeMode === 'day'
      ? scheduledNodesAll.filter((n) =>
          isTaskScheduledOnDate(
            n.scheduledDates,
            n.status === 'lit',
            selectedDateYmd,
            todayYmd,
          ),
        )
      : scheduledNodesAll;

  const activeList = scopedSorted.filter((item) => item.bounty.status === 'active');
  const urgentList = activeList.filter(
    (item) =>
      item.isUrgent || isTaskRolledOver(item.bounty.scheduledDates, false, todayYmd),
  );
  const completedList = scopedSorted.filter((item) => item.bounty.status === 'completed');

  const activeNodeTasks = scopedNodes.filter((n) => n.status !== 'lit');
  const completedNodeTasks = scopedNodes.filter((n) => n.status === 'lit');

  const todayActiveCount = scheduledActiveCountByDate.get(todayYmd) ?? 0;
  const allActiveCount =
    sorted.filter((item) => item.bounty.status === 'active').length +
    scheduledNodesAll.filter((n) => n.status !== 'lit').length;

  const visibleItems =
    kindFilter === 'world_node'
      ? []
      : (
          filter === 'urgent'
            ? urgentList
            : filter === 'completed'
              ? completedList
              : activeList
        ).filter(
          (item) => kindFilter === 'all' || getEffectiveBountyKind(item.bounty) === kindFilter,
        );

  const visibleNodes =
    kindFilter !== 'all' && kindFilter !== 'world_node'
      ? []
      : filter === 'urgent'
        ? activeNodeTasks.filter((n) => isTaskRolledOver(n.scheduledDates, false, todayYmd))
        : filter === 'completed'
          ? completedNodeTasks
          : activeNodeTasks;

  type UnifiedTaskEntry =
    | { readonly key: string; readonly kind: 'node'; readonly node: WorldNode }
    | { readonly key: string; readonly kind: 'bounty'; readonly entry: EvaluatedBountyUrgency };

  const currentScopeKey = getScheduleScopeKey(scopeMode, selectedDateYmd);
  const savedScopeOrder = scheduleTaskOrder?.[currentScopeKey];

  // 当前视角下全部任务的默认键序列（用于筛选子集拖拽时无损回填）
  const fullScopeKeys: string[] = [
    ...scopedNodes.map((n) => makeNodeTaskKey(n.id)),
    ...scopedSorted.map((item) => makeBountyTaskKey(item.bounty.id)),
  ];

  // 合并城邦/灯塔/奇观与赏金为统一可拖拽排序列表
  const rawUnifiedVisible: UnifiedTaskEntry[] = [
    ...visibleNodes.map((node) => ({
      key: makeNodeTaskKey(node.id),
      kind: 'node' as const,
      node,
    })),
    ...visibleItems.map((entry) => ({
      key: makeBountyTaskKey(entry.bounty.id),
      kind: 'bounty' as const,
      entry,
    })),
  ];

  const orderedVisibleEntries = applyCustomTaskOrder(rawUnifiedVisible, savedScopeOrder);
  const visibleOrderedKeys = orderedVisibleEntries.map((item) => item.key);

  const stopAutoScroll = () => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  };

  const computeTargetDropIndex = (clientY: number): number => {
    let bestIdx = dragOverIdxRef.current >= 0 ? dragOverIdxRef.current : dragFromIdxRef.current;
    for (let i = 0; i < visibleOrderedKeys.length; i += 1) {
      const el = itemRefs.current.get(visibleOrderedKeys[i]!);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        return i;
      }
      bestIdx = i;
    }
    return bestIdx;
  };

  const startEdgeAutoScroll = () => {
    stopAutoScroll();
    const step = () => {
      const container = listScrollRef.current;
      if (!container || activePointerIdRef.current === null) {
        autoScrollRafRef.current = null;
        return;
      }
      const rect = container.getBoundingClientRect();
      const y = lastPointerClientYRef.current;
      const edgeZone = 56;
      if (y < rect.top + edgeZone) {
        const speed = Math.max(3, Math.round(((rect.top + edgeZone - y) / edgeZone) * 12));
        container.scrollTop -= speed;
        const nextIdx = computeTargetDropIndex(y);
        if (nextIdx !== dragOverIdxRef.current) {
          dragOverIdxRef.current = nextIdx;
          setDragOverIdx(nextIdx);
        }
      } else if (y > rect.bottom - edgeZone) {
        const speed = Math.max(3, Math.round(((y - (rect.bottom - edgeZone)) / edgeZone) * 12));
        container.scrollTop += speed;
        const nextIdx = computeTargetDropIndex(y);
        if (nextIdx !== dragOverIdxRef.current) {
          dragOverIdxRef.current = nextIdx;
          setDragOverIdx(nextIdx);
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(step);
    };
    autoScrollRafRef.current = requestAnimationFrame(step);
  };

  const handleGripPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    taskKey: string,
    index: number,
  ) => {
    if (orderedVisibleEntries.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(14);
      } catch {
        // ignore
      }
    }
    activePointerIdRef.current = e.pointerId;
    dragStartYRef.current = e.clientY;
    lastPointerClientYRef.current = e.clientY;
    dragFromIdxRef.current = index;
    dragOverIdxRef.current = index;
    setDraggingKey(taskKey);
    setDragFromIdx(index);
    setDragOverIdx(index);
    setDragDeltaY(0);
    startEdgeAutoScroll();
  };

  const handleGripPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    lastPointerClientYRef.current = e.clientY;
    setDragDeltaY(e.clientY - dragStartYRef.current);
    const nextIdx = computeTargetDropIndex(e.clientY);
    if (nextIdx !== dragOverIdxRef.current) {
      dragOverIdxRef.current = nextIdx;
      setDragOverIdx(nextIdx);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(6);
        } catch {
          // ignore
        }
      }
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, commit: boolean) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    stopAutoScroll();
    const fromIdx = dragFromIdxRef.current;
    const toIdx = dragOverIdxRef.current;
    activePointerIdRef.current = null;
    dragFromIdxRef.current = -1;
    dragOverIdxRef.current = -1;
    setDraggingKey(null);
    setDragFromIdx(-1);
    setDragOverIdx(-1);
    setDragDeltaY(0);

    if (commit && fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
      const nextFullKeys = mergeDraggedSubsetOrder(
        fullScopeKeys,
        savedScopeOrder,
        visibleOrderedKeys,
        fromIdx,
        toIdx,
      );
      setScheduleTaskOrder(currentScopeKey, nextFullKeys);
    }
  };

  const resolveContext = (bountyId: string) => {
    const bounty = bounties.find((b) => b.id === bountyId);
    if (!bounty) {
      return { continent: null, chapter: null, cityNode: null };
    }
    const chapter = bounty.chapterId
      ? activeChapters.find((ch) => ch.id === bounty.chapterId) ?? null
      : null;
    const cityNode =
      (bounty.cityNodeId
        ? activeNodes.find((n) => n.id === bounty.cityNodeId) ?? null
        : null) ??
      (chapter?.placedNodeId
        ? activeNodes.find((n) => n.id === chapter.placedNodeId) ?? null
        : null);
    const continentId =
      bounty.continentId ?? cityNode?.continentId ?? chapter?.continentId ?? null;
    const continent = continentId
      ? activeContinents.find((c) => c.id === continentId) ?? null
      : null;
    return { continent, chapter, cityNode };
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/76 p-2 backdrop-blur-md sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="全类型赏金总览"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1120]/96 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.84)]">
        {/* 顶栏 */}
        <header className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/12 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#38BDF8]">
              <CalendarDays className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-wide text-white">
                星历日程总览
              </h2>
              <p className="truncate text-[10.5px] text-[#94A3B8] sm:text-[11px]">
                聚合每日排期、城邦/灯塔/奇观与赏金任务 · 过去未完成且后续无排期将高亮显示顺延（保留原定日期）
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                openBountyPlanner();
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/16 px-2.5 py-1.5 text-[11px] font-semibold text-[#E0F2FE] transition hover:bg-[#38BDF8]/28"
            >
              <CalendarDays className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>日程司</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                openBountyGuild();
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/18 px-2.5 py-1.5 text-[11px] font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/30"
            >
              <ScrollText className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span>悬赏公会</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭赏金总览"
              className="rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 查看视角切换（默认当日安排 / 任意一天 / 全部赏金任务） + 统计概览 + 类型筛选栏 */}
        <div className="space-y-2.5 border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 px-4 py-3 sm:px-5">
          {/* 视角切换栏：按日安排 vs 全部赏金 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-[#F4EFE6]/14 bg-[#0D1528] p-0.5">
              <button
                type="button"
                onClick={() => setScopeMode('day')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                  scopeMode === 'day'
                    ? 'bg-[#38BDF8] text-[#070B16]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                <span>按日安排</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                    scopeMode === 'day'
                      ? 'bg-[#070B16]/20 text-[#070B16]'
                      : 'bg-[#F4EFE6]/10 text-[#CBD5E1]'
                  }`}
                >
                  {selectedDateYmd === todayYmd
                    ? `今日 ${todayActiveCount}`
                    : activeList.length + activeNodeTasks.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('all')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                  scopeMode === 'all'
                    ? 'bg-[#F59E0B] text-[#070B16]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <ScrollText className="h-3.5 w-3.5" />
                <span>全部任务</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                    scopeMode === 'all'
                      ? 'bg-[#070B16]/20 text-[#070B16]'
                      : 'bg-[#F4EFE6]/10 text-[#CBD5E1]'
                  }`}
                >
                  {allActiveCount}
                </span>
              </button>
            </div>

            {scopeMode === 'day' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedDateYmd(shiftYmdDate(selectedDateYmd, -1))}
                  aria-label="前一天"
                  className="rounded-lg border border-[#F4EFE6]/14 bg-[#10182B] p-1.5 text-[#CBD5E1] transition hover:bg-[#1A2540] hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <label className="relative inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#38BDF8]/35 bg-[#0F1B33] px-2.5 py-1 text-[11px] font-semibold text-[#E0F2FE]">
                  <Calendar className="h-3 w-3 text-[#38BDF8]" />
                  <span>{formatYmdFriendlyHeader(selectedDateYmd, todayYmd)}</span>
                  <input
                    type="date"
                    value={selectedDateYmd}
                    onChange={(e) => {
                      if (e.target.value) {
                        setSelectedDateYmd(e.target.value);
                      }
                    }}
                    aria-label="选择查看日期"
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedDateYmd(shiftYmdDate(selectedDateYmd, 1))}
                  aria-label="后一天"
                  className="rounded-lg border border-[#F4EFE6]/14 bg-[#10182B] p-1.5 text-[#CBD5E1] transition hover:bg-[#1A2540] hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                {selectedDateYmd !== todayYmd && (
                  <button
                    type="button"
                    onClick={() => setSelectedDateYmd(todayYmd)}
                    className="rounded-lg bg-[#38BDF8]/18 px-2 py-1 text-[10.5px] font-semibold text-[#BAE6FD] hover:bg-[#38BDF8]/30"
                  >
                    回今日
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 按日视角快捷日期胶囊 */}
          {scopeMode === 'day' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {quickDateChips.map((d) => {
                const cnt = scheduledActiveCountByDate.get(d) ?? 0;
                const active = d === selectedDateYmd;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDateYmd(d)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                      active
                        ? 'bg-[#38BDF8]/24 text-[#E0F2FE] ring-1 ring-[#38BDF8]/50'
                        : 'bg-[#10182B] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <span>{formatYmdShortLabel(d, todayYmd)}</span>
                    {cnt > 0 && (
                      <span
                        className={`rounded-full px-1 font-mono text-[9.5px] ${
                          active
                            ? 'bg-[#38BDF8]/35 text-white'
                            : 'bg-[#F59E0B]/20 text-[#FDE68A]'
                        }`}
                      >
                        {cnt}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setFilter('urgent')}
              className={`flex flex-col items-start rounded-2xl border px-3 py-2 text-left transition ${
                filter === 'urgent'
                  ? 'border-red-400/55 bg-red-500/18'
                  : 'border-red-400/20 bg-red-950/25 hover:border-red-400/40'
              }`}
            >
              <span className="flex items-center gap-1 text-[10.5px] font-medium text-red-200/85">
                <AlertTriangle className="h-3 w-3 text-red-400" />
                紧急 / 顺延
              </span>
              <span className="mt-0.5 font-mono text-lg font-bold text-red-300">
                {urgentList.length +
                  activeNodeTasks.filter((n) => isTaskRolledOver(n.scheduledDates, false, todayYmd))
                    .length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('active')}
              className={`flex flex-col items-start rounded-2xl border px-3 py-2 text-left transition ${
                filter === 'active'
                  ? 'border-[#F59E0B]/55 bg-[#F59E0B]/16'
                  : 'border-[#F4EFE6]/12 bg-[#11192E]/70 hover:border-[#F59E0B]/35'
              }`}
            >
              <span className="flex items-center gap-1 text-[10.5px] font-medium text-[#FDE68A]/85">
                <Clock className="h-3 w-3 text-[#F59E0B]" />
                {scopeMode === 'day' ? '当日待办' : '全部待办'}
              </span>
              <span className="mt-0.5 font-mono text-lg font-bold text-[#FEF3C7]">
                {activeList.length + activeNodeTasks.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('completed')}
              className={`flex flex-col items-start rounded-2xl border px-3 py-2 text-left transition ${
                filter === 'completed'
                  ? 'border-emerald-400/55 bg-emerald-500/16'
                  : 'border-[#F4EFE6]/12 bg-[#11192E]/70 hover:border-emerald-400/35'
              }`}
            >
              <span className="flex items-center gap-1 text-[10.5px] font-medium text-emerald-200/85">
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                已完成
              </span>
              <span className="mt-0.5 font-mono text-lg font-bold text-emerald-300">
                {completedList.length + completedNodeTasks.length}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: '全部类型' },
                { id: 'world_node', label: '城邦 · 灯塔 · 奇观' },
                { id: 'chapter_homework', label: '章节作业' },
                { id: 'general_homework', label: '通用作业' },
                { id: 'study_plan', label: '复习 / 学习 / 预习' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setKindFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[10.5px] font-medium transition ${
                  kindFilter === tab.id
                    ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                    : 'bg-[#11192E]/70 text-[#94A3B8] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* 日程任务列表（统一支持桌面鼠标 + 手机触控抓手拖拽排序，今日顺序自动同步手机桌面 2x2 小组件） */}
        <div
          ref={listScrollRef}
          className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5 sm:p-5"
        >
          {orderedVisibleEntries.length >= 2 && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/8 bg-[#0D1528]/70 px-3 py-1.5 text-[10.5px] text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5">
                <GripVertical className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>
                  按住任务左侧 <strong className="text-[#E2E8F0]">⋮⋮ 手柄</strong> 上下拖拽可自由排序（手机/电脑通用，其余区域正常滑动）
                </span>
              </span>
              {savedScopeOrder && savedScopeOrder.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScheduleTaskOrder(currentScopeKey, [])}
                  className="shrink-0 text-[10px] text-[#7DD3FC] hover:text-white"
                >
                  恢复默认排序
                </button>
              )}
            </div>
          )}

          {orderedVisibleEntries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0F1729]/60 px-4 py-10 text-center text-xs text-[#94A3B8]">
              {scopeMode === 'day' ? (
                <div className="space-y-3">
                  <div>
                    {formatYmdFriendlyHeader(selectedDateYmd, todayYmd)} 暂未安排
                    {filter === 'urgent'
                      ? '紧急或顺延'
                      : filter === 'completed'
                        ? '已完成'
                        : '待办'}
                    日程任务。
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        openBountyPlanner();
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#38BDF8] px-3 py-1.5 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#7DD3FC]"
                    >
                      <CalendarDays className="h-3.5 w-3.5" />
                      前往星历日程司排期
                    </button>
                    <button
                      type="button"
                      onClick={() => setScopeMode('all')}
                      className="inline-flex items-center gap-1 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/16 px-3 py-1.5 text-[11px] font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/28"
                    >
                      <ScrollText className="h-3.5 w-3.5 text-[#F59E0B]" />
                      查看全部任务 ({allActiveCount})
                    </button>
                  </div>
                </div>
              ) : filter === 'urgent' ? (
                '太棒了！当前没有任何紧急或顺延待办任务。'
              ) : filter === 'completed' ? (
                '暂无已完成的日程任务。'
              ) : (
                '暂无待办任务，可前往「星历日程司」排期城邦/灯塔/奇观，或去「悬赏公会」发布新赏金。'
              )}
            </div>
          ) : (
            <>
              {orderedVisibleEntries.map((unifiedItem, itemIdx) => {
                const isDraggingThis = draggingKey === unifiedItem.key;
                const showDropTop =
                  draggingKey !== null &&
                  !isDraggingThis &&
                  dragOverIdx === itemIdx &&
                  dragFromIdx > itemIdx;
                const showDropBottom =
                  draggingKey !== null &&
                  !isDraggingThis &&
                  dragOverIdx === itemIdx &&
                  dragFromIdx < itemIdx;

                const gripButton =
                  orderedVisibleEntries.length >= 2 ? (
                    <button
                      type="button"
                      aria-label="按住拖拽调整任务排序"
                      title="按住上下拖拽调整顺序"
                      style={{ touchAction: 'none' }}
                      onPointerDown={(e) => handleGripPointerDown(e, unifiedItem.key, itemIdx)}
                      onPointerMove={handleGripPointerMove}
                      onPointerUp={(e) => finishDrag(e, true)}
                      onPointerCancel={(e) => finishDrag(e, false)}
                      className={`flex h-9 w-7 shrink-0 cursor-grab select-none items-center justify-center rounded-xl border transition active:cursor-grabbing ${
                        isDraggingThis
                          ? 'border-[#38BDF8] bg-[#38BDF8]/25 text-[#E0F2FE]'
                          : 'border-[#F4EFE6]/10 bg-[#070B16]/65 text-[#64748B] hover:border-[#38BDF8]/40 hover:text-[#BAE6FD]'
                      }`}
                    >
                      <GripVertical className="h-4 w-4" />
                    </button>
                  ) : null;

                const setRef = (el: HTMLElement | null) => {
                  if (el) itemRefs.current.set(unifiedItem.key, el);
                  else itemRefs.current.delete(unifiedItem.key);
                };

                const dragWrapperClass = isDraggingThis
                  ? 'relative z-20 scale-[1.015] opacity-92 ring-2 ring-[#38BDF8] shadow-[0_18px_40px_rgba(56,189,248,0.28)]'
                  : '';

                if (unifiedItem.kind === 'node') {
                  const node = unifiedItem.node;
                  const isLit = node.status === 'lit';
                  const rolledFromDates = getTaskRolledOverDates(
                    node.scheduledDates,
                    isLit,
                    todayYmd,
                  );
                  const isRolledOver =
                    rolledFromDates.length > 0 &&
                    (scopeMode === 'all' || selectedDateYmd === todayYmd);
                  const continent = activeContinents.find((c) => c.id === node.continentId) ?? null;
                  const rewardStardust = node.nodeType === 'wonder' ? 32 : 18;
                  return (
                    <div key={unifiedItem.key} ref={setRef} className="relative">
                      {showDropTop && (
                        <div className="mb-1.5 h-1 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
                      )}
                      <article
                        style={
                          isDraggingThis
                            ? {
                                transform: `translateY(${Math.max(-160, Math.min(160, dragDeltaY * 0.25))}px)`,
                              }
                            : undefined
                        }
                        className={`rounded-2xl border p-3.5 transition ${dragWrapperClass} ${
                          isRolledOver
                            ? 'border-fuchsia-400/60 bg-gradient-to-r from-fuchsia-950/65 via-[#2a1236]/94 to-[#16122c]/92 shadow-[0_0_24px_rgba(217,70,239,0.2)]'
                            : isLit
                              ? 'border-[#F4EFE6]/10 bg-[#0F1729]/60 opacity-80'
                              : 'border-[#38BDF8]/30 bg-[#0E1A30]/90 hover:border-[#38BDF8]/55'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {gripButton}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {isRolledOver && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/60 bg-fuchsia-500/28 px-2 py-0.5 text-[10px] font-bold text-fuchsia-100">
                                      <History className="h-2.5 w-2.5" />
                                      顺延自 {formatYmdShortLabel(rolledFromDates[rolledFromDates.length - 1]!, todayYmd)}
                                    </span>
                                  )}
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/18 px-2 py-0.5 text-[10px] font-semibold text-[#BAE6FD]">
                                    <Castle className="h-2.5 w-2.5" />
                                    {NODE_TYPE_LABELS[node.nodeType]}探索
                                  </span>
                                  {continent && (
                                    <span className="inline-flex items-center gap-1 text-[10.5px] text-[#94A3B8]">
                                      <Compass className="h-3 w-3 text-[#38BDF8]" />
                                      {continent.name}
                                    </span>
                                  )}
                                  {node.totalFocusSeconds >= 60 && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#BAE6FD]">
                                      <Clock className="h-2.5 w-2.5 text-[#38BDF8]" />
                                      已专注 {Math.round(node.totalFocusSeconds / 60)}m
                                    </span>
                                  )}
                                </div>

                                <h3
                                  className={`mt-1.5 text-sm font-bold leading-snug ${
                                    isLit ? 'text-[#94A3B8] line-through' : 'text-white'
                                  }`}
                                >
                                  {node.title}
                                </h3>
                                {node.description && (
                                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">{node.description}</p>
                                )}
                              </div>

                              <div
                                className={`shrink-0 rounded-xl border px-2.5 py-1 text-[10.5px] font-semibold ${
                                  isLit
                                    ? 'border-emerald-400/35 bg-emerald-500/14 text-emerald-300'
                                    : 'border-[#F59E0B]/35 bg-[#F59E0B]/14 text-[#FDE68A]'
                                }`}
                              >
                                {isLit ? '已点亮' : `点亮奖励 +${rewardStardust} 星尘`}
                              </div>
                            </div>

                            {node.scheduledDates && node.scheduledDates.length > 0 && (
                              <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px]">
                                <span className="inline-flex items-center gap-1 text-[#7DD3FC]">
                                  <CalendarDays className="h-3 w-3" />
                                  排期：
                                </span>
                                {node.scheduledDates.map((d) => (
                                  <span
                                    key={d}
                                    className={`rounded-md px-1.5 py-0.5 font-mono font-medium ${
                                      d === todayYmd
                                        ? 'bg-[#38BDF8]/25 text-[#E0F2FE]'
                                        : 'bg-[#F59E0B]/16 text-[#FDE68A]'
                                    }`}
                                  >
                                    {formatYmdShortLabel(d, todayYmd)}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F4EFE6]/10 pt-2.5 text-[11px]">
                              <span className="text-[10.5px] text-[#94A3B8]">
                                完成后将点亮该{NODE_TYPE_LABELS[node.nodeType]}并领取点亮奖励
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    enterContinent(node.continentId);
                                    selectNode(node.id);
                                    requestCameraFlyTo(node.x, node.y, { zoom: 1.05 });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] transition hover:bg-[#F4EFE6]/14 hover:text-white"
                                >
                                  <MapPin className="h-3 w-3 text-[#38BDF8]" />
                                  定位
                                </button>
                                {!isLit && (
                                  <button
                                    type="button"
                                    onClick={() => completeScheduledNode(node.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-2.5 py-1 text-[11px] font-bold text-[#070B16] transition hover:bg-emerald-300"
                                  >
                                    <Sparkles className="h-3 w-3" />
                                    完成并点亮
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    startFocusSession(node.id);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
                                >
                                  <Flame className="h-3 w-3" />
                                  专注探索
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </article>
                      {showDropBottom && (
                        <div className="mt-1.5 h-1 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
                      )}
                    </div>
                  );
                }

                const entry = unifiedItem.entry;
                const { bounty, difficulty, isUrgent, isOverdue } = entry;
                const kind = getEffectiveBountyKind(bounty);
                const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];
                const { continent, chapter, cityNode } = resolveContext(bounty.id);
                const isCompleted = bounty.status === 'completed';
                const rolledFromDates = getTaskRolledOverDates(
                  bounty.scheduledDates,
                  isCompleted,
                  todayYmd,
                );
                const isRolledOver =
                  rolledFromDates.length > 0 &&
                  (scopeMode === 'all' || selectedDateYmd === todayYmd);
                const planProgress = getStudyPlanProgress(bounty, activeNodes);
                const allSubtasksDone =
                  planProgress.total > 0 && planProgress.done >= planProgress.total;

                return (
                  <div key={unifiedItem.key} ref={setRef} className="relative">
                    {showDropTop && (
                      <div className="mb-1.5 h-1 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
                    )}
                    <article
                      style={
                        isDraggingThis
                          ? {
                              transform: `translateY(${Math.max(-160, Math.min(160, dragDeltaY * 0.25))}px)`,
                            }
                          : undefined
                      }
                      className={`rounded-2xl border p-3.5 transition ${dragWrapperClass} ${
                        isRolledOver
                          ? 'border-fuchsia-400/60 bg-gradient-to-r from-fuchsia-950/65 via-[#2a1236]/94 to-[#16122c]/92 shadow-[0_0_24px_rgba(217,70,239,0.2)]'
                          : isUrgent
                            ? 'border-red-400/45 bg-gradient-to-r from-red-950/48 via-[#181223]/92 to-[#101729]/90 shadow-[0_0_24px_rgba(239,68,68,0.16)]'
                            : isCompleted
                              ? 'border-[#F4EFE6]/10 bg-[#0F1729]/60 opacity-80'
                              : 'border-[#F4EFE6]/14 bg-[#10182B]/85 hover:border-[#F59E0B]/35'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        {gripButton}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isRolledOver && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-400/60 bg-fuchsia-500/28 px-2 py-0.5 text-[10px] font-bold text-fuchsia-100">
                                    <History className="h-2.5 w-2.5" />
                                    顺延自 {formatYmdShortLabel(rolledFromDates[rolledFromDates.length - 1]!, todayYmd)}
                                  </span>
                                )}
                                {isUrgent && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-red-400/55 bg-red-500/25 px-2 py-0.5 text-[10px] font-bold text-red-100">
                                    <AlertTriangle className="h-2.5 w-2.5 text-red-300" />
                                    {isOverdue ? '已逾期 · 紧急' : '紧急'}
                                  </span>
                                )}
                                {kind === 'general_homework' ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-500/18 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
                                    <FileText className="h-2.5 w-2.5" />
                                    通用作业
                                  </span>
                                ) : kind === 'study_plan' ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-teal-400/40 bg-teal-500/18 px-2 py-0.5 text-[10px] font-semibold text-teal-200">
                                    <Layers className="h-2.5 w-2.5" />
                                    {STUDY_PLAN_SUBKIND_META[bounty.studySubKind ?? 'study'].label}计划
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FDE68A]">
                                    <Castle className="h-2.5 w-2.5" />
                                    章节作业
                                  </span>
                                )}
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${DARK_DIFF_BADGE[difficulty]}`}
                                >
                                  {diffMeta.label} · {entry.offsetLabel}
                                </span>
                                {(bounty.totalFocusSeconds ?? 0) >= 60 && (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#BAE6FD]"
                                    title={`已在此任务上累计专注 ${Math.round((bounty.totalFocusSeconds ?? 0) / 60)} 分钟（${bounty.focusSessionsCount ?? 1} 次）`}
                                  >
                                    <Clock className="h-2.5 w-2.5 text-[#38BDF8]" />
                                    已专注 {Math.round((bounty.totalFocusSeconds ?? 0) / 60)}m
                                  </span>
                                )}
                                {continent && (
                                  <span className="inline-flex items-center gap-1 text-[10.5px] text-[#94A3B8]">
                                    <Compass className="h-3 w-3 text-[#38BDF8]" />
                                    {continent.name}
                                    {kind === 'chapter_homework' && (chapter || cityNode)
                                      ? ` › ${cityNode?.title ?? chapter?.title}`
                                      : ''}
                                  </span>
                                )}
                              </div>

                              <h3
                                className={`mt-1.5 text-sm font-bold leading-snug ${
                                  isCompleted ? 'text-[#94A3B8] line-through' : 'text-white'
                                }`}
                              >
                                {bounty.title}
                              </h3>
                              {bounty.description && (
                                <p className="mt-0.5 text-[11px] text-[#94A3B8]">{bounty.description}</p>
                              )}
                            </div>

                            <div
                              className={`shrink-0 rounded-xl border px-2.5 py-1 text-right text-[10.5px] font-semibold ${
                                isUrgent
                                  ? 'border-red-400/40 bg-red-500/18 text-red-200'
                                  : isCompleted
                                    ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                                    : 'border-[#38BDF8]/30 bg-[#38BDF8]/12 text-[#BAE6FD]'
                              }`}
                            >
                              {entry.statusSummary}
                            </div>
                          </div>

                          {/* 学习计划子任务节点进度 */}
                          {planProgress && planProgress.total > 0 && (
                            <div className="mt-2.5 space-y-1.5 rounded-xl border border-teal-400/20 bg-[#08111F]/90 p-2.5">
                              <div className="flex items-center justify-between text-[10.5px]">
                                <span className="flex items-center gap-1 font-semibold text-teal-200">
                                  <BookOpen className="h-3 w-3 text-teal-400" />
                                  子任务进度：{planProgress.done}/{planProgress.total}
                                </span>
                                <span className="font-mono text-teal-300">
                                  {Math.round((planProgress.done / planProgress.total) * 100)}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0F1B2E]">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-teal-400 to-[#38BDF8] transition-all"
                                  style={{
                                    width: `${Math.round((planProgress.done / planProgress.total) * 100)}%`,
                                  }}
                                />
                              </div>
                              <div className="space-y-1 pt-0.5">
                                {planProgress.targetNodes.map((node) => {
                                  const done = planProgress.doneNodeIds.has(node.id);
                                  return (
                                    <div
                                      key={node.id}
                                      className="flex items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0C1628] px-2 py-1 text-[11px]"
                                    >
                                      <button
                                        type="button"
                                        disabled={isCompleted}
                                        onClick={() => toggleStudyPlanSubtask(bounty.id, node.id)}
                                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                      >
                                        <span
                                          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                            done
                                              ? 'border-teal-400 bg-teal-400 text-[#070B16]'
                                              : 'border-[#F4EFE6]/30'
                                          }`}
                                        >
                                          {done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                                        </span>
                                        <span className="shrink-0 rounded bg-[#F4EFE6]/8 px-1 py-0.5 text-[9px] text-[#FDE68A]">
                                          {NODE_TYPE_LABELS[node.nodeType]}
                                        </span>
                                        <span
                                          className={`truncate ${
                                            done ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                                          }`}
                                        >
                                          {node.title}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onClose();
                                          enterContinent(node.continentId);
                                          selectNode(node.id);
                                          requestCameraFlyTo(node.x, node.y, { zoom: 1.05 });
                                        }}
                                        className="shrink-0 rounded-md border border-[#F4EFE6]/12 px-1.5 py-0.5 text-[10px] text-[#7DD3FC] hover:bg-[#38BDF8]/18"
                                      >
                                        定位
                                      </button>
                                      {!isCompleted && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onClose();
                                            startFocusSession(node.id, bounty.id);
                                          }}
                                          className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[#F59E0B]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
                                        >
                                          <Flame className="h-2.5 w-2.5 text-[#F59E0B]" />
                                          专注
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                                {planProgress.customSubtasks.map((sub) => (
                                  <div
                                    key={sub.id}
                                    className="flex items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0C1628] px-2 py-1 text-[11px]"
                                  >
                                    <button
                                      type="button"
                                      disabled={isCompleted}
                                      onClick={() => toggleCustomBountySubtask(bounty.id, sub.id)}
                                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                    >
                                      <span
                                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                          sub.completed
                                            ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                                            : 'border-[#F4EFE6]/30'
                                        }`}
                                      >
                                        {sub.completed && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                                      </span>
                                      <span className="shrink-0 rounded bg-[#38BDF8]/14 px-1 py-0.5 text-[9px] text-[#7DD3FC]">
                                        自建
                                      </span>
                                      <span
                                        className={`truncate ${
                                          sub.completed ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                                        }`}
                                      >
                                        {sub.title}
                                      </span>
                                    </button>
                                    {!isCompleted && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onClose();
                                          startCustomSubtaskFocusSession(bounty.id, sub.id);
                                        }}
                                        className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[#F59E0B]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
                                      >
                                        <Flame className="h-2.5 w-2.5 text-[#F59E0B]" />
                                        专注
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* 排期日期胶囊展示 */}
                          {bounty.scheduledDates && bounty.scheduledDates.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px]">
                              <span className="inline-flex items-center gap-1 text-[#7DD3FC]">
                                <CalendarDays className="h-3 w-3" />
                                排期：
                              </span>
                              {bounty.scheduledDates.map((d) => (
                                <span
                                  key={d}
                                  className={`rounded-md px-1.5 py-0.5 font-mono font-medium ${
                                    d === todayYmd
                                      ? 'bg-[#38BDF8]/25 text-[#E0F2FE]'
                                      : 'bg-[#F59E0B]/16 text-[#FDE68A]'
                                  }`}
                                >
                                  {formatYmdShortLabel(d, todayYmd)}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* 日期与奖励明细行 */}
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F4EFE6]/10 pt-2.5 text-[11px]">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#CBD5E1]">
                              <span className="inline-flex items-center gap-1">
                                <AlertTriangle
                                  className={`h-3 w-3 ${
                                    isUrgent ? 'text-red-400' : 'text-[#F59E0B]'
                                  }`}
                                />
                                <span className="text-[#94A3B8]">紧急日</span>
                                <span className="font-mono font-semibold">
                                  {entry.urgencyDateText}
                                </span>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3 w-3 text-[#38BDF8]" />
                                <span className="text-[#94A3B8]">截止</span>
                                <span className="font-mono">{entry.deadlineDateText}</span>
                              </span>
                              <span className="text-[10.5px] text-[#94A3B8]">
                                奖励 {formatResourceCostShort(bounty.rewardPreview ?? diffMeta.reward)}
                              </span>
                            </div>

                            {/* 快捷动作按钮 */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              {kind === 'chapter_homework' && cityNode && continent && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    enterContinent(continent.id);
                                    selectNode(cityNode.id);
                                    requestCameraFlyTo(cityNode.x, cityNode.y, { zoom: 1.05 });
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] transition hover:bg-[#F4EFE6]/14 hover:text-white"
                                >
                                  <MapPin className="h-3 w-3 text-[#38BDF8]" />
                                  前往城邦
                                </button>
                              )}

                              {kind === 'chapter_homework' && !cityNode && continent && chapter && !isCompleted && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    startPlacingChapter(continent.id, chapter.id);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/22 px-2.5 py-1 text-[11px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
                                >
                                  <MapPin className="h-3 w-3" />
                                  去大陆安放城市
                                </button>
                              )}

                              {isCompleted ? (
                                !bounty.lootClaimed ? (
                                  <button
                                    type="button"
                                    onClick={() => claimBountyLoot(bounty.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8] px-2.5 py-1 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#7DD3FC]"
                                  >
                                    <Gift className="h-3 w-3" />
                                    领取盲盒
                                  </button>
                                ) : null
                              ) : (
                                <>
                                  {isRolledOver && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        openResidentDialogue({
                                          action: 'rollover',
                                          targetBountyId: bounty.id,
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/55 bg-fuchsia-500/24 px-2.5 py-1 text-[11px] font-semibold text-fuchsia-100 transition hover:bg-fuchsia-500/38"
                                      title="让伴读居民把这个顺延任务拆成 15 分钟微步骤，一键写回子任务"
                                    >
                                      <Sparkles className="h-3 w-3 text-fuchsia-300" />
                                      请居民拆小
                                    </button>
                                  )}
                                  {allSubtasksDone && (
                                    <button
                                      type="button"
                                      onClick={() => completeAndClaimBounty(bounty.id)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-2.5 py-1 text-[11px] font-semibold text-[#070B16] transition hover:bg-emerald-300"
                                    >
                                      <Sparkles className="h-3 w-3" />
                                      领取悬赏
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      startBountyFocusSession(bounty.id);
                                    }}
                                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                      isUrgent
                                        ? 'bg-red-500 text-white hover:bg-red-400'
                                        : 'bg-[#F59E0B] text-[#070B16] hover:bg-[#FBBF24]'
                                    }`}
                                  >
                                    <Flame className="h-3 w-3" />
                                    立即专注
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                    {showDropBottom && (
                      <div className="mt-1.5 h-1 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
