export * from './buildingCatalog';
export * from './repository';
export * from './seedData';
export * from './storageAdapter';
export { mockWorldRepository, useMockWorldStore } from './mockStore';
export type {
  BuildBrush,
  CameraFlyRequest,
  ChainDiscoveryEvent,
  FleetBlindBoxReward,
  FocusSettlementSummary,
  InspectedEcologyItem,
  MapInteractionMode,
  MockWorldStoreState,
  RuinTreasureReward,
  SpiritHarvestReward,
  WorldActions,
  WorldUIState,
  WorldViewState,
} from './mockStore';

/**
 * 当前激活的数据仓库实例。
 * 未来切换至 PowerSync SQLite 时，仅需将此处替换为 `powerSyncWorldRepository`。
 */
export { mockWorldRepository as worldRepository } from './mockStore';
