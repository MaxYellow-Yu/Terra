import type { HomelandBuilding, HomelandLink } from '@/types/world';

/** 4 邻域基本方向位掩码 */
export const DIR_N = 1 << 0; // (0, -1)
export const DIR_E = 1 << 1; // (+1, 0)
export const DIR_S = 1 << 2; // (0, +1)
export const DIR_W = 1 << 3; // (-1, 0)

/** 8 邻域斜向扩展位掩码 */
export const DIR_NE = 1 << 4; // (+1, -1)
export const DIR_SE = 1 << 5; // (+1, +1)
export const DIR_SW = 1 << 6; // (-1, +1)
export const DIR_NW = 1 << 7; // (-1, -1)

export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

export interface FreeformConnectionEdge {
  readonly linkId: string;
  readonly a: HomelandBuilding;
  readonly b: HomelandBuilding;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

export interface FreeformConnectionResult {
  readonly edges: readonly FreeformConnectionEdge[];
  readonly neighborsById: ReadonlyMap<string, readonly HomelandBuilding[]>;
}

const LEGACY_ISO_TILE_W = 52;
const LEGACY_ISO_TILE_H = 26;
const LEGACY_GRID_ORIGIN_X = 8;
const LEGACY_GRID_ORIGIN_Y = -26;

/**
 * 获取建筑在世界连续坐标系中的落位坐标（兼容新版自由放置 `x/y` 与旧版网格坐标）。
 */
export function getBuildingWorldPosition(building: HomelandBuilding): WorldPoint {
  if (typeof building.x === 'number' && typeof building.y === 'number') {
    return { x: building.x, y: building.y };
  }
  if (Math.abs(building.gridX) <= 18 && Math.abs(building.gridY) <= 18) {
    return {
      x: LEGACY_GRID_ORIGIN_X + (building.gridX - building.gridY) * (LEGACY_ISO_TILE_W * 0.5),
      y: LEGACY_GRID_ORIGIN_Y + (building.gridX + building.gridY) * (LEGACY_ISO_TILE_H * 0.5),
    };
  }
  return { x: building.gridX, y: building.gridY };
}

/**
 * 基于显式持久化的 `HomelandLink` 列表构建道路或城墙连接网络（不再进行任何自动近邻连接）。
 */
export function buildExplicitConnections(
  items: readonly HomelandBuilding[],
  links: readonly HomelandLink[],
  kind: 'road' | 'wall',
): FreeformConnectionResult {
  const byId = new Map<string, HomelandBuilding>();
  const neighborsById = new Map<string, HomelandBuilding[]>();

  for (const item of items) {
    if (!item.isDeleted && item.moduleType === kind) {
      byId.set(item.id, item);
      neighborsById.set(item.id, []);
    }
  }

  const edges: FreeformConnectionEdge[] = [];
  for (const link of links) {
    if (link.kind !== kind) continue;
    const a = byId.get(link.fromId);
    const b = byId.get(link.toId);
    if (!a || !b || a.id === b.id) continue;

    const posA = getBuildingWorldPosition(a);
    const posB = getBuildingWorldPosition(b);
    edges.push({
      linkId: link.id,
      a,
      b,
      ax: posA.x,
      ay: posA.y,
      bx: posB.x,
      by: posB.y,
    });
    neighborsById.get(a.id)?.push(b);
    neighborsById.get(b.id)?.push(a);
  }

  return { edges, neighborsById };
}

/** 点 P 到线段 AB 的最短欧氏距离 */
export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

/** 判断两线段是否严格或端点相交 */
function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const d1 = cross2D(dx - cx, dy - cy, ax - cx, ay - cy);
  const d2 = cross2D(dx - cx, dy - cy, bx - cx, by - cy);
  const d3 = cross2D(bx - ax, by - ay, cx - ax, cy - ay);
  const d4 = cross2D(bx - ax, by - ay, dx - ax, dy - ay);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

/** 两线段 AB 与 CD 之间的最短距离（若相交则为 0） */
export function segmentToSegmentDist(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
    return 0;
  }
  return Math.min(
    pointToSegmentDist(ax, ay, cx, cy, dx, dy),
    pointToSegmentDist(bx, by, cx, cy, dx, dy),
    pointToSegmentDist(cx, cy, ax, ay, bx, by),
    pointToSegmentDist(dx, dy, ax, ay, bx, by),
  );
}

/**
 * 校验拟建造连接段 (p1 -> p2) 所在的小范围内是否存在其他建筑或其他连接段：
 * - 若有任意非端点建筑距离连接段过近，禁止建造；
 * - 若与任意其他连接段相交、重叠或距离过近，禁止建造；
 * - 共享端点的相邻连接段允许正常折角/T 字分叉，但禁止几乎共线重叠（夹角 < 20°）。
 */
export function validateHomelandLinkClearance(
  p1: WorldPoint,
  p2: WorldPoint,
  fromId: string,
  toId: string | null,
  homelandBuildings: readonly HomelandBuilding[],
  homelandLinks: readonly HomelandLink[],
): { readonly ok: boolean; readonly reason?: string } {
  const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (segLen < 20) {
    return { ok: false, reason: '两节点距离过近，无法生成连接段' };
  }

  // 1. 检查连接段小范围内是否存在其他建筑（排除两端点本身）
  for (const b of homelandBuildings) {
    if (b.isDeleted || b.locationId !== 'homeland') continue;
    if (b.id === fromId || (toId && b.id === toId)) continue;
    const bp = getBuildingWorldPosition(b);
    const clearance = b.moduleType === 'road' || b.moduleType === 'wall' ? 18 : 24;
    if (pointToSegmentDist(bp.x, bp.y, p1.x, p1.y, p2.x, p2.y) < clearance) {
      return {
        ok: false,
        reason: `连接段路径附近存在「${b.label ?? b.moduleCode}」，无法建造`,
      };
    }
  }

  // 2. 检查连接段小范围内是否存在其他连接段
  const buildingMap = new Map<string, HomelandBuilding>();
  for (const b of homelandBuildings) {
    if (!b.isDeleted && b.locationId === 'homeland') {
      buildingMap.set(b.id, b);
    }
  }

  for (const link of homelandLinks) {
    const la = buildingMap.get(link.fromId);
    const lb = buildingMap.get(link.toId);
    if (!la || !lb) continue;

    // 已有完全相同的连接段
    if (
      toId &&
      ((link.fromId === fromId && link.toId === toId) ||
        (link.fromId === toId && link.toId === fromId))
    ) {
      return { ok: false, reason: '这两个节点之间已存在连接段' };
    }

    const q1 = getBuildingWorldPosition(la);
    const q2 = getBuildingWorldPosition(lb);

    const sharesFrom = link.fromId === fromId || link.toId === fromId;
    const sharesTo = Boolean(toId && (link.fromId === toId || link.toId === toId));

    if (!sharesFrom && !sharesTo) {
      if (segmentToSegmentDist(p1.x, p1.y, p2.x, p2.y, q1.x, q1.y, q2.x, q2.y) < 16) {
        return { ok: false, reason: '连接段附近存在其他连接段，无法交叉或重叠建造' };
      }
      continue;
    }

    // 共享同一端点时：两条直连线段在非共享端自然发散，仅当夹角过小（< 20°，几乎重叠）时拦截；
    // 正常的 30°~180° 折角、T 字路口与既有节点收口连接均允许通过。
    const sharedId = sharesFrom ? fromId : toId!;
    const sharedPt = sharedId === fromId ? p1 : p2;
    const otherNew = sharedId === fromId ? p2 : p1;
    const otherOld = link.fromId === sharedId ? q2 : q1;

    const vNewX = otherNew.x - sharedPt.x;
    const vNewY = otherNew.y - sharedPt.y;
    const vOldX = otherOld.x - sharedPt.x;
    const vOldY = otherOld.y - sharedPt.y;
    const lenNew = Math.hypot(vNewX, vNewY);
    const lenOld = Math.hypot(vOldX, vOldY);
    if (lenNew > 1 && lenOld > 1) {
      const cosAngle = (vNewX * vOldX + vNewY * vOldY) / (lenNew * lenOld);
      if (cosAngle > 0.94) {
        return { ok: false, reason: '与已有连接段方向几乎重叠，无法建造' };
      }
    }
  }

  return { ok: true };
}
