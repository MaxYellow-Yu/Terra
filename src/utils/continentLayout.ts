import type { Continent } from '@/types/world';

export interface OverviewPoint {
  readonly x: number;
  readonly y: number;
}

const HOMELAND_CENTER: OverviewPoint = { x: 0, y: 16 };
/** 母港中央避让椭圆半轴（母港浮岛宽约 405px、高约 260px） */
const HOMELAND_CLEAR_RX = 335;
const HOMELAND_CLEAR_RY = 225;

/** 任意两座知识大陆浮岛中心之间的最小椭圆间距（浮岛宽 236px + 底部铭牌高 ~45px） */
const ISLAND_CLEAR_RX = 276;
const ISLAND_CLEAR_RY = 220;

function collidesWithHomeland(pt: OverviewPoint): boolean {
  const dx = (pt.x - HOMELAND_CENTER.x) / HOMELAND_CLEAR_RX;
  const dy = (pt.y - HOMELAND_CENTER.y) / HOMELAND_CLEAR_RY;
  return dx * dx + dy * dy < 1;
}

function collidesWithIsland(a: OverviewPoint, b: OverviewPoint): boolean {
  const dx = (a.x - b.x) / ISLAND_CLEAR_RX;
  const dy = (a.y - b.y) / ISLAND_CLEAR_RY;
  return dx * dx + dy * dy < 1;
}

function isSpotClear(
  candidate: OverviewPoint,
  occupied: readonly OverviewPoint[],
): boolean {
  if (collidesWithHomeland(candidate)) {
    return false;
  }
  return occupied.every((pt) => !collidesWithIsland(candidate, pt));
}

/**
 * 生成围绕 Homeland 母港逐层向外扩展的星海轨道候选坐标点，
 * 保证无论用户创建多少座大陆（含同文明/同群系大陆，或删除后重建），都能均匀排布且绝不重叠。
 */
function buildCandidateOrbitSlots(minSlots: number): OverviewPoint[] {
  const slots: OverviewPoint[] = [
    // 内环 6 个黄金观赏位（宽裕间距，避免任何浮岛与铭牌遮挡）
    { x: -375, y: -155 },
    { x: 375, y: -155 },
    { x: -375, y: 175 },
    { x: 375, y: 175 },
    { x: 0, y: -285 },
    { x: 0, y: 315 },
  ];

  // 外环逐圈动态扩展（每圈椭圆半径增加 300×220，槽位数递增）
  let ring = 1;
  while (slots.length < minSlots) {
    const rx = 375 + ring * 305;
    const ry = 265 + ring * 215;
    const count = 8 + ring * 4;
    const phase = ring % 2 === 1 ? Math.PI / count : 0;

    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 - Math.PI / 2 + phase;
      slots.push({
        x: Math.round(Math.cos(angle) * rx),
        y: Math.round(HOMELAND_CENTER.y + Math.sin(angle) * ry),
      });
    }
    ring += 1;
  }

  return slots;
}

/**
 * 为新创建的知识大陆挑选一个绝对不与母港或任意已有大陆重合的星海坐标。
 */
export function pickNonOverlappingContinentAnchor(
  existingContinents: readonly Pick<Continent, 'worldAnchor' | 'isDeleted'>[],
): OverviewPoint {
  const occupied: OverviewPoint[] = existingContinents
    .filter((c) => !c.isDeleted)
    .map((c) => c.worldAnchor);

  const candidates = buildCandidateOrbitSlots(occupied.length + 24);
  for (const slot of candidates) {
    if (isSpotClear(slot, occupied)) {
      return slot;
    }
  }

  // 极端兜底：外圈安全坐标
  const fallbackIndex = occupied.length + 1;
  return {
    x: Math.round(Math.cos(fallbackIndex * 0.7) * (900 + fallbackIndex * 60)),
    y: Math.round(Math.sin(fallbackIndex * 0.7) * (620 + fallbackIndex * 45)),
  };
}

/**
 * 在星海总览渲染时对全部活跃大陆执行实时防重合校验：
 * - 原本位置与母港及已排布大陆无冲突的大陆，保持原位不变；
 * - 若历史存档中存在两座大陆坐标相同或过近（例如同类型大陆或删改后重建的大陆重叠），
 *   自动将其分配至最近的无冲突星海轨道位，彻底杜绝视觉重合。
 */
export function resolveOverviewContinentPositions(
  activeContinents: readonly Continent[],
): Map<string, OverviewPoint> {
  const resolved = new Map<string, OverviewPoint>();
  const occupied: OverviewPoint[] = [];
  const candidates = buildCandidateOrbitSlots(activeContinents.length + 24);

  for (const continent of activeContinents) {
    const raw = continent.worldAnchor;
    const rawValid =
      typeof raw?.x === 'number' &&
      typeof raw?.y === 'number' &&
      Number.isFinite(raw.x) &&
      Number.isFinite(raw.y) &&
      isSpotClear(raw, occupied);

    if (rawValid) {
      resolved.set(continent.id, raw);
      occupied.push(raw);
      continue;
    }

    // 冲突时寻找距离其原坐标最近的空闲轨道位
    const refX = Number.isFinite(raw?.x) ? raw.x : 0;
    const refY = Number.isFinite(raw?.y) ? raw.y : 0;
    let bestSlot: OverviewPoint | null = null;
    let bestDistSq = Infinity;

    for (const slot of candidates) {
      if (!isSpotClear(slot, occupied)) continue;
      const dx = slot.x - refX;
      const dy = slot.y - refY;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestSlot = slot;
      }
    }

    const picked = bestSlot ?? {
      x: 375 + occupied.length * 300,
      y: 0,
    };
    resolved.set(continent.id, picked);
    occupied.push(picked);
  }

  return resolved;
}
