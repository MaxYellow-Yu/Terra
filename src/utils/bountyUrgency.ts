import {
  getEffectiveBountyKind,
  type BountyDifficulty,
  type CityBounty,
  type WorldNode,
} from '@/types/world';

const DIFFICULTY_RANK: Readonly<Record<BountyDifficulty, number>> = {
  epic: 4,
  hard: 3,
  medium: 2,
  easy: 1,
};

export const BOUNTY_URGENCY_OFFSET_LABELS: Readonly<Record<BountyDifficulty, string>> = {
  epic: '提前 1 个月',
  hard: '提前 1 周',
  medium: '提前 2 天',
  easy: '截止当日',
};

export interface EvaluatedBountyUrgency {
  readonly bounty: CityBounty;
  readonly difficulty: BountyDifficulty;
  readonly deadlineDate: Date | null;
  readonly urgencyDate: Date | null;
  /** 仅进行中且已过紧急日期的任务列为「紧急」 */
  readonly isUrgent: boolean;
  /** 仅进行中且已过截止日期的任务 */
  readonly isOverdue: boolean;
  readonly daysUntilUrgency: number | null;
  readonly daysUntilDeadline: number | null;
  readonly offsetLabel: string;
  readonly urgencyDateText: string;
  readonly deadlineDateText: string;
  readonly statusSummary: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function formatYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 依据任务难度计算紧急日期（截止日期 - x）：
 * - 史诗（epic）：提前 1 个月
 * - 困难（hard）：提前 1 周（7 天）
 * - 中等（medium）：提前 2 天
 * - 简单（easy）：提前 0 天
 */
export function computeUrgencyDate(
  deadlineIso: string | null,
  difficulty: BountyDifficulty,
): Date | null {
  if (!deadlineIso) {
    return null;
  }
  const deadline = new Date(deadlineIso);
  if (Number.isNaN(deadline.getTime())) {
    return null;
  }
  const urgent = new Date(deadline.getTime());
  if (difficulty === 'epic') {
    urgent.setMonth(urgent.getMonth() - 1);
  } else if (difficulty === 'hard') {
    urgent.setDate(urgent.getDate() - 7);
  } else if (difficulty === 'medium') {
    urgent.setDate(urgent.getDate() - 2);
  }
  return urgent;
}

export function evaluateBountyUrgency(
  bounty: CityBounty,
  nowMs: number = Date.now(),
): EvaluatedBountyUrgency {
  const difficulty: BountyDifficulty = bounty.difficulty ?? 'medium';
  const parsedDeadline = bounty.deadline ? new Date(bounty.deadline) : null;
  const deadlineDate =
    parsedDeadline && !Number.isNaN(parsedDeadline.getTime()) ? parsedDeadline : null;
  const urgencyDate = computeUrgencyDate(bounty.deadline, difficulty);

  const isActive = bounty.status === 'active';
  const isOverdue = Boolean(isActive && deadlineDate && nowMs > deadlineDate.getTime());
  const isUrgent = Boolean(isActive && urgencyDate && nowMs >= urgencyDate.getTime());

  const daysUntilUrgency = urgencyDate
    ? Math.ceil((urgencyDate.getTime() - nowMs) / MS_PER_DAY)
    : null;
  const daysUntilDeadline = deadlineDate
    ? Math.ceil((deadlineDate.getTime() - nowMs) / MS_PER_DAY)
    : null;

  let statusSummary = '无截止日期';
  if (!isActive) {
    statusSummary = bounty.lootClaimed ? '已完成' : '已完成 · 待领盲盒';
  } else if (isOverdue && daysUntilDeadline !== null) {
    statusSummary = `已逾期 ${Math.max(1, Math.abs(daysUntilDeadline))} 天`;
  } else if (isUrgent && daysUntilDeadline !== null) {
    statusSummary =
      daysUntilDeadline <= 0
        ? '紧急 · 今日截止'
        : `紧急 · 距截止 ${daysUntilDeadline} 天`;
  } else if (daysUntilUrgency !== null) {
    statusSummary = `${daysUntilUrgency} 天后进入紧急期`;
  }

  return {
    bounty,
    difficulty,
    deadlineDate,
    urgencyDate,
    isUrgent,
    isOverdue,
    daysUntilUrgency,
    daysUntilDeadline,
    offsetLabel: BOUNTY_URGENCY_OFFSET_LABELS[difficulty],
    urgencyDateText: urgencyDate ? formatYmd(urgencyDate) : '—',
    deadlineDateText: deadlineDate ? formatYmd(deadlineDate) : '无截止',
    statusSummary,
  };
}

/**
 * 将所有有效作业按紧急日期升序排列：
 * 1. 待完成任务优先于已完成任务；
 * 2. 有紧急日期的任务按紧急日期越早越靠前（已过紧急日期者自动排在最前面）；
 * 3. 同日按难度（史诗 > 困难 > 中等 > 简单）及截止日期先后排序。
 */
export function sortBountiesByUrgency(
  bounties: readonly CityBounty[],
  nowMs: number = Date.now(),
): EvaluatedBountyUrgency[] {
  return bounties
    .filter((b) => !b.isDeleted)
    .map((b) => evaluateBountyUrgency(b, nowMs))
    .sort((a, b) => {
      if (a.bounty.status !== b.bounty.status) {
        return a.bounty.status === 'active' ? -1 : 1;
      }

      const aUrg = a.urgencyDate ? a.urgencyDate.getTime() : Number.POSITIVE_INFINITY;
      const bUrg = b.urgencyDate ? b.urgencyDate.getTime() : Number.POSITIVE_INFINITY;
      if (aUrg !== bUrg) {
        return aUrg - bUrg;
      }

      const diffDelta = DIFFICULTY_RANK[b.difficulty] - DIFFICULTY_RANK[a.difficulty];
      if (diffDelta !== 0) {
        return diffDelta;
      }

      const aDl = a.deadlineDate ? a.deadlineDate.getTime() : Number.POSITIVE_INFINITY;
      const bDl = b.deadlineDate ? b.deadlineDate.getTime() : Number.POSITIVE_INFINITY;
      return aDl - bDl;
    });
}

export interface CityBountyBubbleSummary {
  readonly activeCount: number;
  readonly urgentCount: number;
  readonly hasUrgent: boolean;
}

/** 判断学习计划（复习 / 学习 / 预习）的某一个目标节点子任务是否已完成 */
export function isStudyPlanSubtaskDone(
  bounty: CityBounty,
  nodeId: string,
  nodesById: ReadonlyMap<string, WorldNode>,
): boolean {
  if (bounty.completedSubtaskNodeIds?.includes(nodeId)) {
    return true;
  }
  // 复习类子任务常指向已点亮节点，仅在明确完成复习专注或手动勾选后视为完成；
  // 学习/预习类子任务在节点被点亮时即自动视为完成。
  if (bounty.studySubKind !== 'review') {
    const node = nodesById.get(nodeId);
    if (node && !node.isDeleted && node.status === 'lit') {
      return true;
    }
  }
  return false;
}

/** 计算学习计划类赏金的有效子任务进度 */
export function getStudyPlanProgress(
  bounty: CityBounty,
  nodes: readonly WorldNode[],
): {
  readonly done: number;
  readonly total: number;
  readonly targetNodes: readonly WorldNode[];
  readonly doneNodeIds: ReadonlySet<string>;
} {
  const nodesById = new Map<string, WorldNode>();
  for (const n of nodes) {
    if (!n.isDeleted) {
      nodesById.set(n.id, n);
    }
  }
  const targetNodes: WorldNode[] = [];
  const doneNodeIds = new Set<string>();
  const seen = new Set<string>();
  for (const nid of bounty.targetNodeIds ?? []) {
    if (seen.has(nid)) continue;
    seen.add(nid);
    const node = nodesById.get(nid);
    if (!node) continue;
    targetNodes.push(node);
    if (isStudyPlanSubtaskDone(bounty, nid, nodesById)) {
      doneNodeIds.add(nid);
    }
  }
  return {
    done: doneNodeIds.size,
    total: targetNodes.length,
    targetNodes,
    doneNodeIds,
  };
}

/** 校验赏金是否有效（兼容三类赏金，排除已删除大陆或孤立章节） */
export function isValidBountyRecord(
  bounty: CityBounty,
  activeContinentIds: ReadonlySet<string>,
  activeNodeIds: ReadonlySet<string>,
  activeChapterIds: ReadonlySet<string>,
): boolean {
  if (bounty.isDeleted) {
    return false;
  }
  const kind = getEffectiveBountyKind(bounty);
  if (kind === 'general_homework' || kind === 'study_plan') {
    return !bounty.continentId || activeContinentIds.has(bounty.continentId);
  }
  return (
    (Boolean(bounty.cityNodeId) && activeNodeIds.has(bounty.cityNodeId)) ||
    (Boolean(bounty.chapterId) && activeChapterIds.has(bounty.chapterId!))
  );
}

/** 汇总指定节点当前待完成的赏金任务与紧急状态（供地图气泡框使用） */
export function getCityBountyBubbleSummary(
  node: WorldNode,
  bounties: readonly CityBounty[],
  nowMs: number = Date.now(),
): CityBountyBubbleSummary {
  const nodesById = new Map<string, WorldNode>([[node.id, node]]);
  const matched = bounties.filter((b) => {
    if (b.isDeleted || b.status !== 'active') return false;
    const kind = getEffectiveBountyKind(b);
    if (kind === 'study_plan') {
      return (
        Boolean(b.targetNodeIds?.includes(node.id)) &&
        !isStudyPlanSubtaskDone(b, node.id, nodesById)
      );
    }
    return (
      b.cityNodeId === node.id ||
      (Boolean(node.chapterId) && b.chapterId === node.chapterId)
    );
  });
  if (matched.length === 0) {
    return { activeCount: 0, urgentCount: 0, hasUrgent: false };
  }
  let urgentCount = 0;
  for (const bounty of matched) {
    if (evaluateBountyUrgency(bounty, nowMs).isUrgent) {
      urgentCount += 1;
    }
  }
  return {
    activeCount: matched.length,
    urgentCount,
    hasUrgent: urgentCount > 0,
  };
}
