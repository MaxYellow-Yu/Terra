import type { CityBounty, Continent, CourseChapter, WorldNode } from '@/types/world';
import {
  isTaskRolledOver,
  isTaskScheduledOnDate,
  isValidBountyRecord,
  sortBountiesByUrgency,
  type EvaluatedBountyUrgency,
} from './bountyUrgency';

export type ScheduleTaskKey = `bounty:${string}` | `node:${string}`;

export function makeBountyTaskKey(bountyId: string): ScheduleTaskKey {
  return `bounty:${bountyId}`;
}

export function makeNodeTaskKey(nodeId: string): ScheduleTaskKey {
  return `node:${nodeId}`;
}

export function getScheduleScopeKey(scopeMode: 'day' | 'all', dateYmd: string): string {
  return scopeMode === 'day' ? `day:${dateYmd}` : 'all';
}

/** 按用户自定义拖拽顺序排列任务列表（未记录过顺序的新项按默认顺序跟在后方） */
export function applyCustomTaskOrder<T extends { readonly key: string }>(
  items: readonly T[],
  savedOrder: readonly string[] | undefined,
): T[] {
  if (!savedOrder || savedOrder.length === 0) {
    return [...items];
  }
  const rankMap = new Map<string, number>();
  savedOrder.forEach((k, idx) => {
    if (!rankMap.has(k)) {
      rankMap.set(k, idx);
    }
  });
  return items
    .map((item, origIdx) => ({
      item,
      origIdx,
      rank: rankMap.has(item.key) ? rankMap.get(item.key)! : Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.origIdx - b.origIdx;
    })
    .map((x) => x.item);
}

/** 将一次拖拽移动合并回完整的 scope 排序键列表（即使当前处于筛选子集视图，也不丢失被隐藏的项） */
export function mergeDraggedSubsetOrder(
  fullDefaultKeys: readonly string[],
  existingSavedOrder: readonly string[] | undefined,
  visibleKeys: readonly string[],
  fromVisibleIndex: number,
  toVisibleIndex: number,
): string[] {
  if (
    fromVisibleIndex === toVisibleIndex ||
    fromVisibleIndex < 0 ||
    toVisibleIndex < 0 ||
    fromVisibleIndex >= visibleKeys.length ||
    toVisibleIndex >= visibleKeys.length
  ) {
    return applyCustomTaskOrder(
      fullDefaultKeys.map((key) => ({ key })),
      existingSavedOrder,
    ).map((x) => x.key);
  }

  const baseFull = applyCustomTaskOrder(
    fullDefaultKeys.map((key) => ({ key })),
    existingSavedOrder,
  ).map((x) => x.key);

  const nextVisible = [...visibleKeys];
  const [moved] = nextVisible.splice(fromVisibleIndex, 1);
  if (!moved) return baseFull;
  nextVisible.splice(toVisibleIndex, 0, moved);

  // 把新的 visible 顺序原地回填到 baseFull 对应的槽位中，确保隐藏项相对位置完全稳定
  const visibleSet = new Set(visibleKeys);
  let cursor = 0;
  return baseFull.map((k) => {
    if (visibleSet.has(k)) {
      const replacement = nextVisible[cursor];
      cursor += 1;
      return replacement ?? k;
    }
    return k;
  });
}

export interface TodayWidgetTaskItem {
  readonly taskKey: ScheduleTaskKey;
  readonly taskType: 'bounty' | 'node';
  readonly taskId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly isUrgent: boolean;
  readonly isRolledOver: boolean;
}

/** 构造当日安排任务列表（严格遵循「按日安排」自定义拖拽顺序，供 Android 2x2 桌面小组件直接渲染与一键专注） */
export function buildOrderedTodayWidgetTasks(params: {
  readonly todayYmd: string;
  readonly continents: readonly Continent[];
  readonly chapters: readonly CourseChapter[];
  readonly nodes: readonly WorldNode[];
  readonly bounties: readonly CityBounty[];
  readonly scheduleTaskOrder?: Readonly<Record<string, readonly string[]>>;
}): TodayWidgetTaskItem[] {
  const { todayYmd, continents, chapters, nodes, bounties, scheduleTaskOrder } = params;
  const activeContinents = continents.filter((c) => !c.isDeleted);
  const activeContinentIds = new Set(activeContinents.map((c) => c.id));
  const continentNameMap = new Map(activeContinents.map((c) => [c.id, c.name]));

  const activeNodes = nodes.filter(
    (n) => !n.isDeleted && activeContinentIds.has(n.continentId),
  );
  const activeNodeIds = new Set(activeNodes.map((n) => n.id));
  const activeChapterIds = new Set(
    chapters
      .filter((ch) => !ch.isDeleted && activeContinentIds.has(ch.continentId))
      .map((ch) => ch.id),
  );

  const todayNodes = activeNodes.filter(
    (n) =>
      n.status !== 'lit' &&
      isTaskScheduledOnDate(n.scheduledDates, false, todayYmd, todayYmd),
  );

  const validBounties = bounties.filter(
    (b) =>
      b.status === 'active' &&
      isTaskScheduledOnDate(b.scheduledDates, false, todayYmd, todayYmd) &&
      isValidBountyRecord(b, activeContinentIds, activeNodeIds, activeChapterIds),
  );
  const evaluatedBounties: EvaluatedBountyUrgency[] = sortBountiesByUrgency(validBounties);

  const nodeTypeLabels: Record<WorldNode['nodeType'], string> = {
    city: '城邦',
    beacon: '灯塔',
    wonder: '奇观',
  };

  const combined: { readonly key: ScheduleTaskKey; readonly payload: TodayWidgetTaskItem }[] = [
    ...todayNodes.map((n) => {
      const key = makeNodeTaskKey(n.id);
      const isRolledOver = isTaskRolledOver(n.scheduledDates, false, todayYmd);
      const cName = continentNameMap.get(n.continentId) ?? '';
      return {
        key,
        payload: {
          taskKey: key,
          taskType: 'node' as const,
          taskId: n.id,
          title: n.title,
          subtitle: `${nodeTypeLabels[n.nodeType]}${cName ? ` · ${cName}` : ''}`,
          isUrgent: isRolledOver,
          isRolledOver,
        },
      };
    }),
    ...evaluatedBounties.map((entry) => {
      const key = makeBountyTaskKey(entry.bounty.id);
      const isRolledOver = isTaskRolledOver(entry.bounty.scheduledDates, false, todayYmd);
      const cName = entry.bounty.continentId
        ? continentNameMap.get(entry.bounty.continentId) ?? ''
        : '';
      return {
        key,
        payload: {
          taskKey: key,
          taskType: 'bounty' as const,
          taskId: entry.bounty.id,
          title: entry.bounty.title,
          subtitle: `${entry.statusSummary}${cName ? ` · ${cName}` : ''}`,
          isUrgent: entry.isUrgent,
          isRolledOver,
        },
      };
    }),
  ];

  const savedOrder = scheduleTaskOrder?.[getScheduleScopeKey('day', todayYmd)];
  return applyCustomTaskOrder(combined, savedOrder).map((x) => x.payload);
}
