import { useMockWorldStore } from '@/db/mockStore';
import type { MockWorldStoreState } from '@/db/mockStore';
import type {
  CityBounty,
  Continent,
  HomelandBuilding,
  TeleportObelisk,
  WorldNode,
} from '@/types/world';

/**
 * 全局 Zustand Store 入口：
 * React UI 覆盖层与 PixiJS 渲染引擎统一通过 `useWorldStore` 通信，完全解耦数据底层实现。
 */
export const useWorldStore = useMockWorldStore;
export type WorldStoreState = MockWorldStoreState;

// ============================================================================
// 派生选择器（Pure Selectors）
// ============================================================================

export function selectActiveContinent(state: WorldStoreState): Continent | null {
  if (state.activeScene.kind !== 'continent') {
    return null;
  }
  const targetId = state.activeScene.continentId;
  return state.continents.find((c) => c.id === targetId && !c.isDeleted) ?? null;
}

export function selectVisibleNodes(state: WorldStoreState): readonly WorldNode[] {
  if (state.activeScene.kind !== 'continent') {
    return [];
  }
  const continentId = state.activeScene.continentId;
  return state.nodes.filter((n) => n.continentId === continentId && !n.isDeleted);
}

export function selectVisibleBuildings(state: WorldStoreState): readonly HomelandBuilding[] {
  const locationId =
    state.activeScene.kind === 'homeland' ? 'homeland' : state.activeScene.continentId;
  return state.buildings.filter((b) => b.locationId === locationId && !b.isDeleted);
}

export function selectActiveObelisks(state: WorldStoreState): readonly TeleportObelisk[] {
  return state.obelisks.filter((o) => !o.isDeleted);
}

export function selectSelectedNode(state: WorldStoreState): WorldNode | null {
  if (!state.selectedNodeId) {
    return null;
  }
  return state.nodes.find((n) => n.id === state.selectedNodeId && !n.isDeleted) ?? null;
}

export function selectNodeBounties(
  state: WorldStoreState,
  cityNodeId: string,
): readonly CityBounty[] {
  return state.bounties.filter((b) => b.cityNodeId === cityNodeId && !b.isDeleted);
}
