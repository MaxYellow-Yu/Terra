import type {
  AhaBuildingVariant,
  AhaNote,
  BiomeType,
  BountyCustomSubtask,
  BountyKind,
  BuildingModuleType,
  BuildingRotation,
  CityBounty,
  CivilizationStyle,
  Continent,
  EntityId,
  HabitState,
  HomelandBuilding,
  LocationId,
  ObeliskRuneSymbol,
  StudyPlanSubKind,
  WorldNode,
  WorldNodeType,
  WorldSnapshot,
  TeleportObelisk,
} from '@/types/world';

/**
 * 数据驱动引擎类型：
 * - 'mock-indexeddb' : 当前阶段使用的 Zustand + IndexedDB/LocalStorage 本地持久化驱动
 * - 'powersync-sqlite': 未来接入 Tauri SQLite + PowerSync + Supabase 的离线优先同步驱动
 */
export type DataDriverKind = 'mock-indexeddb' | 'powersync-sqlite';

export type SyncConnectionState = 'local_only' | 'connecting' | 'synced' | 'offline';

/** 与 PRD §4 对齐的 PowerSync / SQLite 业务表名常量，预留给后续迁移 */
export const POWERSYNC_TABLES = {
  USER_PROFILES: 'user_profiles',
  CONTINENTS: 'continents',
  WORLD_NODES: 'world_nodes',
  NODE_LOGS: 'node_logs',
  TELEPORT_OBELISKS: 'teleport_obelisks',
  CITY_BOUNTIES: 'city_bounties',
  SANDBOX_BUILDINGS: 'sandbox_buildings',
  UNLOCKED_BLUEPRINTS: 'unlocked_blueprints',
  HABIT_LOGS: 'habit_logs',
} as const;

export type PowerSyncTableName = (typeof POWERSYNC_TABLES)[keyof typeof POWERSYNC_TABLES];

export interface CreateContinentInput {
  readonly name: string;
  readonly description?: string;
  readonly civilizationStyle: CivilizationStyle;
  readonly biomeType: BiomeType;
}

export interface CreateNodeInput {
  readonly continentId: EntityId;
  readonly nodeType: WorldNodeType;
  readonly title: string;
  readonly description?: string;
  readonly x: number;
  readonly y: number;
  readonly fogRadius: number;
}

export interface CreateObeliskInput {
  readonly nodeAId: EntityId;
  readonly nodeBId: EntityId;
  readonly connectionNote: string;
  readonly runeSymbol?: ObeliskRuneSymbol;
}

export interface PlaceBuildingInput {
  readonly locationId: LocationId;
  readonly gridX: number;
  readonly gridY: number;
  readonly moduleType: BuildingModuleType;
  readonly moduleCode: string;
  readonly label?: string;
  readonly rotation?: BuildingRotation;
  readonly customInscription?: string;
}

export interface CreateBountyInput {
  readonly bountyKind?: BountyKind;
  readonly studySubKind?: StudyPlanSubKind;
  readonly continentId?: EntityId | null;
  readonly cityNodeId?: EntityId;
  readonly chapterId?: EntityId | null;
  readonly targetNodeIds?: readonly EntityId[];
  readonly customSubtasks?: readonly BountyCustomSubtask[];
  readonly scheduledDates?: readonly string[];
  readonly title: string;
  readonly description?: string;
  readonly deadline: string | null;
  readonly difficulty?: 'easy' | 'medium' | 'hard' | 'epic';
}

export interface LightNodeResult {
  readonly litNode: WorldNode;
  /** 连锁发现的隐藏城市节点列表 */
  readonly discoveredCities: readonly WorldNode[];
  readonly earnedAether: number;
  readonly earnedStardust: number;
}

/**
 * 统一世界数据仓库契约（Repository Interface）
 *
 * UI 组件与 PixiJS 地图引擎仅通过此接口（或基于它的 Zustand Store）读写数据。
 * 未来切换至 PowerSync SQLite 时，只需新增 `PowerSyncWorldRepository` 实现本接口，
 * 并在 `src/db/index.ts` 中替换导出实例即可完成无缝迁移。
 */
export interface WorldRepository {
  readonly driver: DataDriverKind;

  /** 获取当前同步状态 */
  getSyncState(): SyncConnectionState;

  /** 读取当前完整世界状态快照 */
  getSnapshot(): Promise<WorldSnapshot>;

  /** 订阅底层数据变更（对应未来 PowerSync Live Query / watch） */
  subscribe(listener: (snapshot: WorldSnapshot) => void): () => void;

  // --- Continents ---
  createContinent(input: CreateContinentInput): Promise<Continent>;

  // --- World Nodes ---
  createNode(input: CreateNodeInput): Promise<WorldNode>;
  lightNode(nodeId: EntityId): Promise<LightNodeResult | null>;
  addAhaNote(
    nodeId: EntityId,
    content: string,
    buildingVariant?: AhaBuildingVariant,
  ): Promise<AhaNote | null>;
  recordBrainDump(nodeId: EntityId, content: string): Promise<WorldNode | null>;

  // --- Teleport Obelisks ---
  createObelisk(input: CreateObeliskInput): Promise<TeleportObelisk>;
  removeObelisk(obeliskId: EntityId): Promise<void>;

  // --- Modular Sandbox Buildings ---
  placeBuilding(input: PlaceBuildingInput): Promise<HomelandBuilding>;
  removeBuilding(buildingId: EntityId): Promise<void>;

  // --- City Bounties ---
  createBounty(input: CreateBountyInput): Promise<CityBounty>;
  completeBounty(bountyId: EntityId): Promise<CityBounty | null>;
  claimBountyLoot(bountyId: EntityId): Promise<HabitState | null>;

  // --- Habits ---
  logPhysicalHabit(habitName: string): Promise<HabitState>;
  logMentalHabit(habitName: string): Promise<HabitState>;
  claimFleetExpedition(): Promise<HabitState>;

  /** 重置为默认演示种子数据 */
  resetToSeed(): Promise<WorldSnapshot>;
}

/**
 * 未来 PowerSync 后端连接器占位契约（对齐 Sync.md §4）
 * 接入 `@powersync/web` + `@supabase/supabase-js` 时实现此接口。
 */
export interface PowerSyncConnectorContract {
  fetchCredentials(): Promise<{
    readonly endpoint: string;
    readonly token: string;
    readonly expiresAt?: Date;
  } | null>;
  uploadData(): Promise<void>;
}
