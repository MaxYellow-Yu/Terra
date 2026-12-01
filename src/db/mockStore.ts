import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  BOUNTY_DIFFICULTY_META,
  CIVILIZATION_STYLE_META,
  type ActiveScene,
  type AhaBuildingVariant,
  type AhaNote,
  type BiomeType,
  type BountyDifficulty,
  type CityBounty,
  type CivilizationStyle,
  type Continent,
  type CourseChapter,
  type CustomHabitItem,
  type EntityId,
  type FocusSession,
  type HabitCategory,
  type HabitLog,
  type HabitState,
  type HomelandBuilding,
  type HomelandLink,
  type HomelandSpirit,
  type MuseumExhibit,
  type MuseumWing,
  type ResourceInventory,
  type TeleportObelisk,
  type TimeCapsuleLetter,
  type WorldNode,
  type WorldSnapshot,
} from '@/types/world';
import type {
  CreateBountyInput,
  CreateContinentInput,
  CreateNodeInput,
  CreateObeliskInput,
  DataDriverKind,
  LightNodeResult,
  PlaceBuildingInput,
  SyncConnectionState,
  WorldRepository,
} from './repository';
import {
  createSeedWorldSnapshot,
  generateRuinsForContinent,
  generateUUID,
} from './seedData';
import {
  canAffordCost,
  CIVILIZATION_BLUEPRINTS,
  getBlueprintDef,
  getCivBlueprintForStyle,
  isBlueprintUnlocked,
} from './buildingCatalog';
import {
  createSeedMuseumExhibits,
  DEFAULT_MUSEUM_WINGS,
  generateContinentRuinExhibit,
  generateFleetVoyageExhibit,
} from './relicCatalog';
import { pickNonOverlappingContinentAnchor } from '@/utils/continentLayout';
import {
  getBuildingWorldPosition,
  pointToSegmentDist,
  validateHomelandLinkClearance,
} from '@/canvas/autoTile';
import {
  getHomelandExpansionZones,
  sampleHomelandTerrain,
} from '@/canvas/biomeGenerator';
import { terraStorageAdapter } from './storageAdapter';

const STORAGE_KEY = 'terra-world-snapshot-v5';
const TAKEOFF_DURATION_SECONDS = 5 * 60; // 5 分钟无压起飞阶段
const MAX_ACTIVE_SPIRITS = 3;
const SPIRIT_ROLL_MIN_INTERVAL_MS = 20_000;

let lastChainNodeClickAt = 0;
let lastChainNodeClickId: string | null = null;
let lastSpiritRollAt = 0;

/** 本地日期键（YYYY-MM-DD），保证跨午夜 24:00 后每日习惯准确重置 */
export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 计算当日结束时间（本地 24:00:00，即次日 00:00:00）的 ISO 字符串 */
export function getEndOfTodayIso(date: Date = new Date()): string {
  const end = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  return end.toISOString();
}

const DEFAULT_FALLBACK_HABITS: readonly CustomHabitItem[] = [
  {
    id: '8a100000-0000-4000-8000-000000000001',
    category: 'physical',
    name: '跑步 5km',
    lastCompletedDate: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: '8a100000-0000-4000-8000-000000000002',
    category: 'physical',
    name: '力量健身',
    lastCompletedDate: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: '8a100000-0000-4000-8000-000000000003',
    category: 'mental',
    name: '背单词 40 词',
    lastCompletedDate: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: '8a100000-0000-4000-8000-000000000004',
    category: 'mental',
    name: '精读外刊',
    lastCompletedDate: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const SPIRIT_CANDIDATE_SPOTS: readonly { readonly x: number; readonly y: number }[] = [
  { x: -72, y: -82 },
  { x: 64, y: -96 },
  { x: 118, y: -24 },
  { x: -124, y: -16 },
  { x: 34, y: 76 },
  { x: -38, y: 92 },
  { x: 136, y: 58 },
  { x: -102, y: -112 },
];

export interface BuildBrush {
  readonly moduleType: HomelandBuilding['moduleType'];
  readonly moduleCode: string;
  readonly label: string;
}

/**
 * 三态双层世界视图模型（严格对齐 PRD §2.1）：
 * - overview : 世界星海总览（中心 Homeland 母港 + 四周独立大陆缩略岛，点击大陆/母港放大进入）
 * - homeland : Homeland 母港详图（放大展示母港浮岛、习惯代谢与模块化沙盒建造）
 * - continent: 外部知识大陆详图（放大进入指定大陆，启用战争迷雾、插灯塔、连锁发现、塔下生态查阅与双生石碑）
 */
export type WorldViewState =
  | { readonly kind: 'overview' }
  | { readonly kind: 'homeland' }
  | { readonly kind: 'continent'; readonly continentId: EntityId };

export type MapInteractionMode =
  | 'explore'
  | 'plant_beacon'
  | 'plant_city'
  | 'plant_wonder'
  | 'link_obelisk'
  | 'build';

/** 当前正在查阅的塔下生态具体对象（顿悟微缩建筑 / 杂念怪兽遗骸） */
export type InspectedEcologyItem =
  | { readonly kind: 'aha'; readonly nodeId: EntityId; readonly noteId: EntityId }
  | { readonly kind: 'distraction'; readonly nodeId: EntityId; readonly dumpId: EntityId | null; readonly index: number };

export interface CameraFlyRequest {
  readonly x: number;
  readonly y: number;
  readonly zoom?: number;
  readonly isObeliskLeap?: boolean;
  readonly nonce: number;
}

export interface ChainDiscoveryEvent {
  readonly sourceNodeId: EntityId;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly discoveredNodes: readonly {
    readonly id: EntityId;
    readonly title: string;
    readonly x: number;
    readonly y: number;
    readonly fogRadius: number;
  }[];
  readonly nonce: number;
}

export interface FleetBlindBoxReward {
  readonly earnedAether: number;
  readonly earnedStardust: number;
  readonly earnedObsidian: number;
  readonly rewardKind: 'blueprint' | 'treasure_clue';
  readonly headline: string;
  readonly detail: string;
  readonly unlockedBlueprintName?: string;
  readonly treasureContinentId?: EntityId;
  readonly exhibitTitle?: string;
  readonly exhibitSymbol?: string;
}

export interface SpiritHarvestReward {
  readonly earnedAether: number;
  readonly earnedStardust: number;
  readonly earnedObsidian: number;
  readonly message: string;
}

export interface RuinTreasureReward {
  readonly ruinId: EntityId;
  readonly ruinTitle: string;
  readonly earnedAether: number;
  readonly earnedStardust: number;
  readonly earnedObsidian: number;
  readonly relicName: string;
  readonly relicLore: string;
  readonly unlockedBlueprintName: string | null;
}

export interface InspectedTerrainInfo {
  readonly continentId: EntityId;
  readonly x: number;
  readonly y: number;
  readonly biomeType: BiomeType;
  readonly elevation: number;
}

export type SettingsModalTab = 'courses' | 'habits' | 'auth' | 'guard';

export interface WorldUIState {
  readonly activeScene: ActiveScene;
  readonly worldView: WorldViewState;
  readonly selectedNodeId: EntityId | null;
  readonly selectedBuildingId: EntityId | null;
  readonly selectedLinkId: EntityId | null;
  readonly movingBuildingId: EntityId | null;
  readonly buildChainAnchorId: EntityId | null;
  readonly buildChainHasBuiltNew: boolean;
  readonly inspectedEcology: InspectedEcologyItem | null;
  readonly inspectedTerrain: InspectedTerrainInfo | null;
  readonly interactionMode: MapInteractionMode;
  readonly beaconDraftRadius: number;
  readonly obeliskLinkSourceId: EntityId | null;
  readonly activeBuildBrush: BuildBrush | null;
  readonly buildRotation: HomelandBuilding['rotation'];
  readonly isNightMode: boolean;
  readonly isSettingsOpen: boolean;
  readonly settingsTab: SettingsModalTab;
  readonly activeFunctionalBuildingId: EntityId | null;
  readonly pendingChapterToPlaceId: EntityId | null;
  readonly activeSpirits: readonly HomelandSpirit[];
  readonly latestFleetLoot: FleetBlindBoxReward | null;
  readonly latestSpiritReward: SpiritHarvestReward | null;
  readonly latestRuinLoot: RuinTreasureReward | null;
  readonly lastBuildFeedback: string | null;
  readonly cameraFlyRequest: CameraFlyRequest | null;
  readonly chainDiscoveryEvent: ChainDiscoveryEvent | null;
  readonly focusSession: FocusSession;
  readonly hasHydrated: boolean;
  readonly driver: DataDriverKind;
  readonly syncState: SyncConnectionState;
  readonly syncChannel: string | null;
  readonly syncError: string | null;
}

export interface FocusSettlementSummary {
  readonly nodeId: EntityId;
  readonly bountyId: EntityId | null;
  readonly resolved: boolean;
  readonly elapsedSeconds: number;
  readonly ahaNotesAdded: number;
  readonly distractionsBlocked: number;
  readonly earnedAether: number;
  readonly earnedStardust: number;
  readonly earnedObsidian: number;
  readonly discoveredCityTitles: readonly string[];
  readonly unlockedBlueprintName: string | null;
}

export interface WorldActions {
  // 双层世界视图导航（星海总览 <-> 放大进入母港 / 放大进入大陆）
  enterOverview(): void;
  enterHomeland(): void;
  enterContinent(continentId: EntityId): void;
  setActiveScene(scene: ActiveScene): void;

  // 选中节点、建筑、连接段、塔下生态与已探索群系勘测
  selectNode(nodeId: EntityId | null): void;
  selectBuilding(buildingId: EntityId | null): void;
  selectLink(linkId: EntityId | null): void;
  clearHomelandSelection(): void;
  handleChainNodeClick(buildingId: EntityId): {
    readonly ok: boolean;
    readonly reason?: string;
    readonly terminated?: boolean;
    readonly createdLink?: HomelandLink;
  };
  removeHomelandLink(linkId: EntityId): void;
  inspectEcology(item: InspectedEcologyItem | null): void;
  inspectContinentTerrain(info: InspectedTerrainInfo | null): void;
  toggleBrainDumpResolved(nodeId: EntityId, dumpId: EntityId): void;

  // 大陆与母港交互模式
  setInteractionMode(mode: MapInteractionMode): void;
  setBeaconDraftRadius(radius: number): void;
  startObeliskLink(sourceNodeId: EntityId): void;
  cancelObeliskLink(): void;
  setActiveBuildBrush(brush: BuildBrush | null): void;
  cycleBuildRotation(): void;
  toggleNightMode(): void;
  setSettingsOpen(open: boolean, tab?: SettingsModalTab): void;
  startPlacingChapter(continentId: EntityId, chapterId: EntityId): void;
  clearPendingChapterToPlace(): void;
  clearBuildFeedback(): void;
  clearFleetLootModal(): void;
  clearSpiritReward(): void;
  clearRuinLootModal(): void;
  requestCameraFlyTo(x: number, y: number, options?: { readonly zoom?: number; readonly isObeliskLeap?: boolean }): void;
  clearChainDiscoveryEvent(): void;
  setHasHydrated(hydrated: boolean): void;
  setSyncStatus(patch: {
    readonly syncState?: SyncConnectionState;
    readonly syncChannel?: string | null;
    readonly syncError?: string | null;
    readonly lastSyncedAt?: string | null;
  }): void;

  // 科目（大陆）与课程章节（城市）
  createContinent(input: CreateContinentInput): Continent;
  updateContinent(
    continentId: EntityId,
    patch: {
      readonly name?: string;
      readonly description?: string;
      readonly civilizationStyle?: CivilizationStyle;
      readonly biomeType?: BiomeType;
    },
  ): Continent | null;
  deleteContinent(continentId: EntityId): void;
  createChapter(input: {
    readonly continentId: EntityId;
    readonly title: string;
    readonly description?: string;
  }): CourseChapter;
  updateChapter(
    chapterId: EntityId,
    patch: {
      readonly title?: string;
      readonly description?: string;
    },
  ): CourseChapter | null;
  deleteChapter(chapterId: EntityId): void;
  placeChapterCity(
    continentId: EntityId,
    chapterId: EntityId,
    x: number,
    y: number,
    fogRadius?: number,
  ): WorldNode | null;
  openContinentRuin(ruinId: EntityId): RuinTreasureReward | null;

  // 探索节点、迷雾驱散与连锁发现
  createNode(input: CreateNodeInput): WorldNode;
  updateNode(
    nodeId: EntityId,
    patch: {
      readonly title?: string;
      readonly description?: string;
    },
  ): WorldNode | null;
  lightNode(nodeId: EntityId): LightNodeResult | null;
  addAhaNote(
    nodeId: EntityId,
    content: string,
    buildingVariant?: AhaBuildingVariant,
  ): AhaNote | null;
  recordBrainDump(nodeId: EntityId, content: string): WorldNode | null;

  // 双生传送石碑
  createObelisk(input: CreateObeliskInput): TeleportObelisk;
  removeObelisk(obeliskId: EntityId): void;

  // 家园模块化建筑（支持自由落位、移动位置、旋转、分层堆叠加减与收回返还材料）
  placeBuilding(input: PlaceBuildingInput): HomelandBuilding;
  placeHomelandModule(
    gridX: number,
    gridY: number,
    brush: BuildBrush,
  ): { readonly ok: boolean; readonly reason?: string; readonly building?: HomelandBuilding };
  startMovingBuilding(buildingId: EntityId): void;
  cancelMovingBuilding(): void;
  moveBuilding(
    buildingId: EntityId,
    worldX: number,
    worldY: number,
  ): { readonly ok: boolean; readonly reason?: string };
  rotateBuilding(buildingId: EntityId): void;
  stackBuilding(buildingId: EntityId): void;
  unstackBuilding(buildingId: EntityId): void;
  removeBuilding(buildingId: EntityId): void;

  // 城市作业赏金
  createBounty(input: CreateBountyInput): CityBounty;
  updateBounty(
    bountyId: EntityId,
    patch: {
      readonly title?: string;
      readonly description?: string;
      readonly deadline?: string | null;
      readonly difficulty?: BountyDifficulty;
    },
  ): CityBounty | null;
  deleteBounty(bountyId: EntityId): void;
  completeBounty(bountyId: EntityId): CityBounty | null;
  claimBountyLoot(bountyId: EntityId): HabitState | null;

  // 动态习惯代谢引擎（支持自定义体力/脑力清单、24点自动返航与极低概率随机多只灵兽）
  addCustomHabit(category: HabitCategory, name: string): CustomHabitItem | null;
  updateCustomHabit(
    habitId: EntityId,
    patch: {
      readonly name?: string;
      readonly category?: HabitCategory;
    },
  ): CustomHabitItem | null;
  removeCustomHabit(habitId: EntityId): void;
  toggleCustomHabitToday(habitId: EntityId): void;
  tickHabitLifecycle(): void;
  setBuildFeedback(message: string | null): void;
  logPhysicalHabit(habitName: string): HabitState;
  logMentalHabit(habitName: string): HabitState;
  markFleetReturned(): HabitState;
  claimFleetExpedition(): HabitState;
  openFleetBlindBox(): FleetBlindBoxReward | null;
  harvestSpiritCreature(spiritId?: EntityId): SpiritHarvestReward | null;

  // 主城特殊功能建筑交互（博物院 / 炼金温室 / 时光胶囊邮局 / 星穹观象台 / 蓝图藏经阁）
  openFunctionalBuilding(buildingId: EntityId | null): void;
  addMuseumWing(name: string, description?: string): MuseumWing | null;
  deleteMuseumWing(wingId: EntityId): void;
  addMuseumPhotoExhibit(input: {
    readonly title: string;
    readonly lore: string;
    readonly wingId: EntityId;
    readonly photoDataUrl: string;
  }): MuseumExhibit | null;
  moveExhibitToWing(exhibitId: EntityId, wingId: EntityId): void;
  toggleExhibitFeatured(exhibitId: EntityId): void;
  deleteMuseumExhibit(exhibitId: EntityId): void;
  transmuteResources(
    from: keyof ResourceInventory,
    to: keyof ResourceInventory,
    inputAmount: number,
    stackLevel: number,
  ): { readonly ok: boolean; readonly outputAmount: number; readonly reason?: string };
  createTimeCapsule(
    title: string,
    content: string,
    unlockDate: string,
  ): TimeCapsuleLetter | null;
  openTimeCapsule(capsuleId: EntityId): { readonly ok: boolean; readonly reason?: string };
  deleteTimeCapsule(capsuleId: EntityId): void;
  claimObservatoryEchoBonus(): { readonly ok: boolean; readonly earnedStardust: number };

  // 沉浸潜行专注工作台（Focus Sanctum）
  startFocusSession(nodeId: EntityId, bountyId?: EntityId): void;
  tickFocusSession(deltaSeconds?: number): void;
  captureFocusBrainDump(content: string): void;
  captureFocusAhaNote(content: string): void;
  settleFocusSession(resolved: boolean): FocusSettlementSummary | null;
  endFocusSession(): void;

  // 快照操作（兼容未来 PowerSync 全量/增量注入）
  extractSnapshot(): WorldSnapshot;
  hydrateFromSnapshot(snapshot: WorldSnapshot): void;
  resetToSeed(): WorldSnapshot;
}

export type MockWorldStoreState = WorldSnapshot & WorldUIState & WorldActions;

const INITIAL_FOCUS_SESSION: FocusSession = {
  nodeId: null,
  bountyId: null,
  anchorTitle: '',
  phase: 'idle',
  startedAt: null,
  elapsedSeconds: 0,
  sessionDistractionsBlocked: 0,
  pendingBrainDumps: [],
  pendingAhaNotes: [],
};

const ACTIVE_FOCUS_STORAGE_KEY = 'terra-active-focus-session-v1';
const MAX_RESTORE_FOCUS_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * 基于开始时间戳 `startedAt` 计算真实经过秒数，确保手机熄屏、锁屏休眠或切后台导致 JS 定时器挂起后，
 * 恢复时依然能无缝累计每一秒，绝不漏计。
 */
function computeFocusElapsedSeconds(
  session: FocusSession,
  nowMs: number = Date.now(),
): number {
  const safeBase = Math.max(0, Math.floor(session.elapsedSeconds));
  if (!session.startedAt) {
    return safeBase;
  }
  const startedMs = Date.parse(session.startedAt);
  if (Number.isNaN(startedMs)) {
    return safeBase;
  }
  const wallElapsed = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  return Math.max(safeBase, wallElapsed);
}

function persistActiveFocusSession(session: FocusSession | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (
      !session ||
      !session.nodeId ||
      (session.phase !== 'takeoff' && session.phase !== 'cruise')
    ) {
      window.localStorage.removeItem(ACTIVE_FOCUS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(ACTIVE_FOCUS_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // 忽略受限环境下的 localStorage 写入异常
  }
}

function loadPersistedActiveFocusSession(
  nodes: readonly WorldNode[],
): FocusSession | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(ACTIVE_FOCUS_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<FocusSession>;
    if (
      !parsed ||
      typeof parsed.nodeId !== 'string' ||
      typeof parsed.startedAt !== 'string' ||
      (parsed.phase !== 'takeoff' && parsed.phase !== 'cruise')
    ) {
      window.localStorage.removeItem(ACTIVE_FOCUS_STORAGE_KEY);
      return null;
    }
    const startedMs = Date.parse(parsed.startedAt);
    const nowMs = Date.now();
    if (
      Number.isNaN(startedMs) ||
      nowMs - startedMs > MAX_RESTORE_FOCUS_AGE_MS ||
      !nodes.some((n) => n.id === parsed.nodeId && !n.isDeleted)
    ) {
      window.localStorage.removeItem(ACTIVE_FOCUS_STORAGE_KEY);
      return null;
    }
    const baseSession: FocusSession = {
      nodeId: parsed.nodeId,
      bountyId: typeof parsed.bountyId === 'string' ? parsed.bountyId : null,
      anchorTitle: typeof parsed.anchorTitle === 'string' ? parsed.anchorTitle : '',
      phase: parsed.phase,
      startedAt: parsed.startedAt,
      elapsedSeconds:
        typeof parsed.elapsedSeconds === 'number' && Number.isFinite(parsed.elapsedSeconds)
          ? Math.max(0, Math.floor(parsed.elapsedSeconds))
          : 0,
      sessionDistractionsBlocked:
        typeof parsed.sessionDistractionsBlocked === 'number'
          ? Math.max(0, Math.floor(parsed.sessionDistractionsBlocked))
          : 0,
      pendingBrainDumps: Array.isArray(parsed.pendingBrainDumps)
        ? parsed.pendingBrainDumps
        : [],
      pendingAhaNotes: Array.isArray(parsed.pendingAhaNotes)
        ? parsed.pendingAhaNotes
        : [],
    };
    const syncedElapsed = computeFocusElapsedSeconds(baseSession, nowMs);
    return {
      ...baseSession,
      elapsedSeconds: syncedElapsed,
      phase: syncedElapsed >= TAKEOFF_DURATION_SECONDS ? 'cruise' : 'takeoff',
    };
  } catch {
    return null;
  }
}

const AHA_VARIANTS: readonly AhaBuildingVariant[] = [
  'scholar_pavilion',
  'brass_orrery',
  'observatory_dome',
  'lantern_shrine',
  'crystal_spire',
];

const BOUNTY_BLUEPRINT_POOL: readonly {
  readonly moduleCode: string;
  readonly moduleType: HomelandBuilding['moduleType'];
  readonly name: string;
}[] = [
  { moduleCode: 'structure_clockwork_watchtower', moduleType: 'structure', name: '黄铜齿轮学者哨塔' },
  { moduleCode: 'wonder_brass_astrolabe', moduleType: 'wonder', name: '精密星象仪奇观' },
  { moduleCode: 'light_prism_refraction_tower', moduleType: 'light', name: '棱镜折射灯塔' },
  { moduleCode: 'wall_crystal_bastion', moduleType: 'wall', name: '黑曜晶簇防线' },
];

function applyGoldenBonus(baseAmount: number, habitState: HabitState): number {
  return habitState.vitalityStatus === 'golden' ? Math.round(baseAmount * 1.25) : baseAmount;
}

/**
 * 规整用于云端跨端同步的进行中专注会话：
 * 剔除每秒跳动的 `elapsedSeconds` / `phase`，仅保留不可变起点 `startedAt` 与笔记/杂念列表，
 * 避免每秒计时触发冗余上传；另一端接收后再基于真实墙钟 `startedAt` 精准还原经过秒数。
 */
function normalizeFocusSessionForSync(session: FocusSession): FocusSession | null {
  if (
    !session.nodeId ||
    !session.startedAt ||
    (session.phase !== 'takeoff' && session.phase !== 'cruise')
  ) {
    return null;
  }
  return {
    nodeId: session.nodeId,
    bountyId: session.bountyId,
    anchorTitle: session.anchorTitle,
    phase: 'takeoff',
    startedAt: session.startedAt,
    elapsedSeconds: 0,
    sessionDistractionsBlocked: session.sessionDistractionsBlocked,
    pendingBrainDumps: session.pendingBrainDumps,
    pendingAhaNotes: session.pendingAhaNotes,
  };
}

function hydrateFocusSessionFromRemote(
  remote: FocusSession | null | undefined,
  nodes: readonly WorldNode[],
): FocusSession {
  if (
    !remote ||
    !remote.nodeId ||
    !remote.startedAt ||
    (remote.phase !== 'takeoff' && remote.phase !== 'cruise')
  ) {
    return INITIAL_FOCUS_SESSION;
  }
  const startedMs = Date.parse(remote.startedAt);
  const nowMs = Date.now();
  if (
    Number.isNaN(startedMs) ||
    nowMs - startedMs > MAX_RESTORE_FOCUS_AGE_MS ||
    !nodes.some((n) => n.id === remote.nodeId && !n.isDeleted)
  ) {
    return INITIAL_FOCUS_SESSION;
  }
  const syncedElapsed = computeFocusElapsedSeconds(remote, nowMs);
  return {
    nodeId: remote.nodeId,
    bountyId: remote.bountyId ?? null,
    anchorTitle: remote.anchorTitle || '',
    phase: syncedElapsed >= TAKEOFF_DURATION_SECONDS ? 'cruise' : 'takeoff',
    startedAt: remote.startedAt,
    elapsedSeconds: syncedElapsed,
    sessionDistractionsBlocked: Math.max(0, Math.floor(remote.sessionDistractionsBlocked ?? 0)),
    pendingBrainDumps: Array.isArray(remote.pendingBrainDumps) ? remote.pendingBrainDumps : [],
    pendingAhaNotes: Array.isArray(remote.pendingAhaNotes) ? remote.pendingAhaNotes : [],
  };
}

function pickSnapshot(state: MockWorldStoreState): WorldSnapshot {
  return {
    schemaVersion: state.schemaVersion,
    userId: state.userId,
    displayName: state.displayName,
    homeland: state.homeland,
    continents: state.continents,
    chapters: state.chapters,
    ruins: state.ruins,
    nodes: state.nodes,
    obelisks: state.obelisks,
    buildings: state.buildings,
    homelandLinks: state.homelandLinks ?? [],
    bounties: state.bounties,
    habitState: state.habitState,
    customHabits: state.customHabits ?? DEFAULT_FALLBACK_HABITS,
    habitLogs: state.habitLogs,
    unlockedBlueprints: state.unlockedBlueprints,
    museumWings: state.museumWings ?? DEFAULT_MUSEUM_WINGS,
    museumExhibits: state.museumExhibits ?? [],
    timeCapsules: state.timeCapsules ?? [],
    lastObservatoryEchoDate: state.lastObservatoryEchoDate ?? null,
    activeFocusSession: normalizeFocusSessionForSync(state.focusSession),
    lastSyncedAt: state.lastSyncedAt,
  };
}

const seedSnapshot = createSeedWorldSnapshot();

/**
 * 基于 Zustand + IndexedDB/LocalStorage 持久化的本地优先状态仓库。
 * 预留了 `hydrateFromSnapshot` 与 `WorldRepository` 契约，未来接入 PowerSync SQLite 时，
 * 可通过 Live Query 监听 SQLite 变更流式注入本 Store 或直接替换底层实现。
 */
export const useMockWorldStore = create<MockWorldStoreState>()(
  persist(
    (set, get) => ({
      ...seedSnapshot,

      // UI 初始状态：默认呈现「星海总览（World Overview）」，点击母港或大陆后放大进入对应详图
      activeScene: { kind: 'homeland' },
      worldView: { kind: 'overview' },
      selectedNodeId: null,
      selectedBuildingId: null,
      selectedLinkId: null,
      movingBuildingId: null,
      buildChainAnchorId: null,
      buildChainHasBuiltNew: false,
      inspectedEcology: null,
      inspectedTerrain: null,
      interactionMode: 'explore',
      beaconDraftRadius: 210,
      obeliskLinkSourceId: null,
      activeBuildBrush: null,
      buildRotation: 0,
      isNightMode: true,
      isSettingsOpen: false,
      settingsTab: 'courses',
      activeFunctionalBuildingId: null,
      pendingChapterToPlaceId: null,
      activeSpirits: [],
      latestFleetLoot: null,
      latestSpiritReward: null,
      latestRuinLoot: null,
      lastBuildFeedback: null,
      cameraFlyRequest: null,
      chainDiscoveryEvent: null,
      focusSession: INITIAL_FOCUS_SESSION,
      hasHydrated: false,
      driver: 'mock-indexeddb',
      syncState: 'local_only',
      syncChannel: null,
      syncError: null,

      enterOverview: () => {
        set({
          worldView: { kind: 'overview' },
          activeScene: { kind: 'homeland' },
          selectedNodeId: null,
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          movingBuildingId: null,
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          inspectedEcology: null,
          inspectedTerrain: null,
          interactionMode: 'explore',
          activeBuildBrush: null,
          obeliskLinkSourceId: null,
        });
      },

      enterHomeland: () => {
        set({
          worldView: { kind: 'homeland' },
          activeScene: { kind: 'homeland' },
          selectedNodeId: null,
          selectedLinkId: null,
          movingBuildingId: null,
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          inspectedEcology: null,
          inspectedTerrain: null,
          interactionMode: 'explore',
          obeliskLinkSourceId: null,
        });
      },

      enterContinent: (continentId) => {
        const nodes = get().nodes;
        const firstLitNode =
          nodes.find(
            (n) =>
              n.continentId === continentId &&
              !n.isDeleted &&
              n.nodeType === 'beacon' &&
              n.status === 'lit',
          ) ??
          nodes.find(
            (n) => n.continentId === continentId && !n.isDeleted && n.status === 'lit',
          ) ??
          null;

        set({
          worldView: { kind: 'continent', continentId },
          activeScene: { kind: 'continent', continentId },
          selectedNodeId: firstLitNode?.id ?? null,
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          movingBuildingId: null,
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          inspectedEcology: null,
          inspectedTerrain: null,
          interactionMode: 'explore',
          activeBuildBrush: null,
          obeliskLinkSourceId: null,
        });
      },

      setActiveScene: (scene) => {
        if (scene.kind === 'homeland') {
          get().enterHomeland();
        } else {
          get().enterContinent(scene.continentId);
        }
      },

      selectNode: (nodeId) => {
        set({
          selectedNodeId: nodeId,
          selectedBuildingId: null,
          inspectedEcology: null,
          inspectedTerrain: null,
        });
      },

      selectBuilding: (buildingId) => {
        set((state) => ({
          selectedBuildingId: buildingId,
          selectedLinkId: null,
          movingBuildingId:
            buildingId === state.movingBuildingId ? state.movingBuildingId : null,
        }));
      },

      selectLink: (linkId) => {
        set({
          selectedLinkId: linkId,
          selectedBuildingId: null,
          movingBuildingId: null,
        });
      },

      clearHomelandSelection: () => {
        set({
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          movingBuildingId: null,
        });
      },

      handleChainNodeClick: (buildingId) => {
        const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (lastChainNodeClickId === buildingId && nowPerf - lastChainNodeClickAt < 140) {
          return { ok: true };
        }
        lastChainNodeClickAt = nowPerf;
        lastChainNodeClickId = buildingId;

        const state = get();
        const brush = state.activeBuildBrush;
        if (
          state.interactionMode !== 'build' ||
          !brush ||
          (brush.moduleType !== 'road' && brush.moduleType !== 'wall')
        ) {
          return { ok: false, reason: '当前未处于道路或城墙建造模式' };
        }

        const target = state.buildings.find(
          (b) =>
            b.id === buildingId &&
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleType === brush.moduleType,
        );
        if (!target) {
          return { ok: false, reason: '请点选同类型的道路或城墙节点' };
        }

        // 1. 尚无链式起点 -> 选定该既有节点作为起点
        if (!state.buildChainAnchorId) {
          set({
            buildChainAnchorId: target.id,
            buildChainHasBuiltNew: false,
            selectedBuildingId: null,
            selectedLinkId: null,
            lastBuildFeedback: `已选定「${target.label ?? target.moduleCode}」为连接起点，点击空地即可连续延伸（按 Esc 取消）`,
          });
          return { ok: true };
        }

        // 2. 再次点击当前起点本身 -> 取消选中该起点
        if (state.buildChainAnchorId === target.id) {
          set({
            buildChainAnchorId: null,
            buildChainHasBuiltNew: false,
            lastBuildFeedback: '已取消当前连接起点',
          });
          return { ok: true };
        }

        // 3. 已有起点（无论是刚点选的既有节点，还是本轮新建的节点）-> 点击另一个既有同类节点，直接生成连接段并终止本轮建造！
        const anchor = state.buildings.find(
          (b) => b.id === state.buildChainAnchorId && !b.isDeleted && b.locationId === 'homeland',
        );
        if (!anchor) {
          set({
            buildChainAnchorId: target.id,
            buildChainHasBuiltNew: false,
          });
          return { ok: true };
        }

        const homelandBuildings = state.buildings.filter(
          (b) => !b.isDeleted && b.locationId === 'homeland',
        );
        const existingLinks = state.homelandLinks ?? [];
        const p1 = getBuildingWorldPosition(anchor);
        const p2 = getBuildingWorldPosition(target);

        const check = validateHomelandLinkClearance(
          p1,
          p2,
          anchor.id,
          target.id,
          homelandBuildings,
          existingLinks,
        );
        if (!check.ok) {
          set({ lastBuildFeedback: check.reason ?? '连接段路径受阻，无法连接' });
          return { ok: false, reason: check.reason };
        }

        const nowIso = new Date().toISOString();
        const newLink: HomelandLink = {
          id: generateUUID(),
          kind: brush.moduleType,
          fromId: anchor.id,
          toId: target.id,
          createdAt: nowIso,
        };

        set({
          homelandLinks: [...existingLinks, newLink],
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          activeBuildBrush: null,
          interactionMode: 'explore',
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          lastBuildFeedback: `已连接至既有「${target.label ?? target.moduleCode}」并结束本轮建造`,
        });
        return { ok: true, terminated: true, createdLink: newLink };
      },

      removeHomelandLink: (linkId) => {
        const state = get();
        const existingLinks = state.homelandLinks ?? [];
        const target = existingLinks.find((l) => l.id === linkId);
        if (!target) {
          return;
        }
        set({
          homelandLinks: existingLinks.filter((l) => l.id !== linkId),
          selectedLinkId: state.selectedLinkId === linkId ? null : state.selectedLinkId,
          lastBuildFeedback: `已删除该段${target.kind === 'wall' ? '城墙' : '道路'}连接段`,
        });
      },

      inspectEcology: (item) => {
        set((state) => ({
          inspectedEcology: item,
          inspectedTerrain: null,
          selectedNodeId: item ? item.nodeId : state.selectedNodeId,
        }));
      },

      inspectContinentTerrain: (info) => {
        set({
          inspectedTerrain: info,
          selectedNodeId: null,
          inspectedEcology: null,
        });
      },

      toggleBrainDumpResolved: (nodeId, dumpId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          nodes: state.nodes.map((node) =>
            node.id === nodeId
              ? {
                  ...node,
                  brainDumps: node.brainDumps.map((d) =>
                    d.id === dumpId ? { ...d, isResolved: !d.isResolved } : d,
                  ),
                  updatedAt: nowIso,
                }
              : node,
          ),
        }));
      },

      setInteractionMode: (mode) => {
        set((state) => ({
          interactionMode: mode,
          activeBuildBrush: mode === 'build' ? state.activeBuildBrush : null,
          buildChainAnchorId: mode === 'build' ? state.buildChainAnchorId : null,
          buildChainHasBuiltNew: mode === 'build' ? state.buildChainHasBuiltNew : false,
          obeliskLinkSourceId: mode === 'link_obelisk' ? state.obeliskLinkSourceId : null,
        }));
      },

      setBeaconDraftRadius: (radius) => {
        set({ beaconDraftRadius: Math.max(120, Math.min(280, Math.round(radius))) });
      },

      startObeliskLink: (sourceNodeId) => {
        set({
          interactionMode: 'link_obelisk',
          obeliskLinkSourceId: sourceNodeId,
          activeBuildBrush: null,
          inspectedEcology: null,
        });
      },

      cancelObeliskLink: () => {
        set({
          interactionMode: 'explore',
          obeliskLinkSourceId: null,
        });
      },

      setActiveBuildBrush: (brush) => {
        set({
          activeBuildBrush: brush,
          interactionMode: brush ? 'build' : 'explore',
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          selectedBuildingId: brush ? null : get().selectedBuildingId,
          selectedLinkId: null,
          obeliskLinkSourceId: null,
        });
      },

      cycleBuildRotation: () => {
        set((state) => ({
          buildRotation: ((state.buildRotation + 90) % 360) as HomelandBuilding['rotation'],
        }));
      },

      toggleNightMode: () => {
        set((state) => ({ isNightMode: !state.isNightMode }));
      },

      setSettingsOpen: (open, tab) => {
        set((state) => ({
          isSettingsOpen: open,
          settingsTab: tab ?? state.settingsTab,
        }));
      },

      startPlacingChapter: (continentId, chapterId) => {
        get().enterContinent(continentId);
        set({
          isSettingsOpen: false,
          interactionMode: 'plant_city',
          pendingChapterToPlaceId: chapterId,
        });
      },

      clearPendingChapterToPlace: () => {
        set({ pendingChapterToPlaceId: null });
      },

      clearBuildFeedback: () => {
        set({ lastBuildFeedback: null });
      },

      clearFleetLootModal: () => {
        set({ latestFleetLoot: null });
      },

      clearSpiritReward: () => {
        set({ latestSpiritReward: null });
      },

      clearRuinLootModal: () => {
        set({ latestRuinLoot: null });
      },

      requestCameraFlyTo: (x, y, options) => {
        set({
          cameraFlyRequest: {
            x,
            y,
            zoom: options?.zoom,
            isObeliskLeap: options?.isObeliskLeap,
            nonce: Date.now() + Math.random(),
          },
        });
      },

      clearChainDiscoveryEvent: () => {
        set({ chainDiscoveryEvent: null });
      },

      setHasHydrated: (hydrated) => {
        set({ hasHydrated: hydrated });
      },

      setSyncStatus: (patch) => {
        set((state) => ({
          syncState: patch.syncState ?? state.syncState,
          syncChannel:
            patch.syncChannel !== undefined ? patch.syncChannel : state.syncChannel,
          syncError: patch.syncError !== undefined ? patch.syncError : state.syncError,
          lastSyncedAt:
            patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : state.lastSyncedAt,
        }));
      },

      createContinent: (input) => {
        const nowIso = new Date().toISOString();
        const anchor = pickNonOverlappingContinentAnchor(get().continents);

        const continentId = generateUUID();
        const continent: Continent = {
          id: continentId,
          userId: get().userId,
          name: input.name,
          description: input.description,
          civilizationStyle: input.civilizationStyle,
          biomeType: input.biomeType,
          worldAnchor: anchor,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        // 为新建科目大陆自动生成随机古老遗迹
        const newRuins = generateRuinsForContinent(continentId, input.biomeType, 4);

        set((state) => ({
          continents: [...state.continents, continent],
          ruins: [...state.ruins, ...newRuins],
        }));

        return continent;
      },

      updateContinent: (continentId, patch) => {
        const state = get();
        const target = state.continents.find(
          (c) => c.id === continentId && !c.isDeleted,
        );
        if (!target) {
          return null;
        }
        const nowIso = new Date().toISOString();
        const nextName = patch.name !== undefined ? patch.name.trim() : target.name;
        if (!nextName) {
          return null;
        }
        const updated: Continent = {
          ...target,
          name: nextName,
          description:
            patch.description !== undefined
              ? patch.description.trim() || undefined
              : target.description,
          civilizationStyle: patch.civilizationStyle ?? target.civilizationStyle,
          biomeType: patch.biomeType ?? target.biomeType,
          updatedAt: nowIso,
        };
        set({
          continents: state.continents.map((c) =>
            c.id === continentId ? updated : c,
          ),
        });
        return updated;
      },

      deleteContinent: (continentId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          continents: state.continents.map((c) =>
            c.id === continentId ? { ...c, isDeleted: true, updatedAt: nowIso } : c,
          ),
          worldView:
            state.worldView.kind === 'continent' &&
            state.worldView.continentId === continentId
              ? { kind: 'overview' }
              : state.worldView,
        }));
      },

      createChapter: (input) => {
        const nowIso = new Date().toISOString();
        const chapter: CourseChapter = {
          id: generateUUID(),
          userId: get().userId,
          continentId: input.continentId,
          title: input.title.trim(),
          description: input.description?.trim(),
          placedNodeId: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };
        set((state) => ({
          chapters: [...state.chapters, chapter],
        }));
        return chapter;
      },

      updateChapter: (chapterId, patch) => {
        const state = get();
        const target = state.chapters.find(
          (ch) => ch.id === chapterId && !ch.isDeleted,
        );
        if (!target) {
          return null;
        }
        const nextTitle = patch.title !== undefined ? patch.title.trim() : target.title;
        if (!nextTitle) {
          return null;
        }
        const nextDesc =
          patch.description !== undefined
            ? patch.description.trim() || undefined
            : target.description;
        const nowIso = new Date().toISOString();
        const updated: CourseChapter = {
          ...target,
          title: nextTitle,
          description: nextDesc,
          updatedAt: nowIso,
        };
        set({
          chapters: state.chapters.map((ch) =>
            ch.id === chapterId ? updated : ch,
          ),
          nodes: target.placedNodeId
            ? state.nodes.map((n) =>
                n.id === target.placedNodeId
                  ? {
                      ...n,
                      title: nextTitle,
                      description: nextDesc ?? n.description,
                      updatedAt: nowIso,
                    }
                  : n,
              )
            : state.nodes,
        });
        return updated;
      },

      deleteChapter: (chapterId) => {
        const nowIso = new Date().toISOString();
        const chapter = get().chapters.find((c) => c.id === chapterId);
        set((state) => ({
          chapters: state.chapters.map((c) =>
            c.id === chapterId ? { ...c, isDeleted: true, updatedAt: nowIso } : c,
          ),
          nodes: chapter?.placedNodeId
            ? state.nodes.map((n) =>
                n.id === chapter.placedNodeId
                  ? { ...n, isDeleted: true, updatedAt: nowIso }
                  : n,
              )
            : state.nodes,
          bounties: state.bounties.map((b) =>
            b.chapterId === chapterId
              ? { ...b, isDeleted: true, updatedAt: nowIso }
              : b,
          ),
        }));
      },

      placeChapterCity: (continentId, chapterId, x, y, fogRadius = 200) => {
        const state = get();
        const chapter = state.chapters.find(
          (c) => c.id === chapterId && c.continentId === continentId && !c.isDeleted,
        );
        if (!chapter) {
          return null;
        }

        // 若该章节已安放过城市，直接更新其地图坐标
        const nowIso = new Date().toISOString();
        if (chapter.placedNodeId) {
          const existing = state.nodes.find(
            (n) => n.id === chapter.placedNodeId && !n.isDeleted,
          );
          if (existing) {
            const moved: WorldNode = {
              ...existing,
              x,
              y,
              updatedAt: nowIso,
            };
            set({
              nodes: state.nodes.map((n) => (n.id === existing.id ? moved : n)),
              selectedNodeId: moved.id,
              pendingChapterToPlaceId: null,
              interactionMode: 'explore',
            });
            return moved;
          }
        }

        // 初始默认为未探索（status: 'hidden'），透过战争迷雾显示为半透明，点击可查赏金并唤起专注
        const node: WorldNode = {
          id: generateUUID(),
          userId: state.userId,
          continentId,
          chapterId: chapter.id,
          nodeType: 'city',
          title: chapter.title,
          description: chapter.description ?? '课程章节城邦，点击可查看赏金作业并开启专注。',
          x,
          y,
          fogRadius,
          status: 'hidden',
          ahaNotes: [],
          brainDumps: [],
          blockedDistractionsCount: 0,
          totalFocusSeconds: 0,
          lastVisitedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        set({
          nodes: [...state.nodes, node],
          chapters: state.chapters.map((c) =>
            c.id === chapter.id ? { ...c, placedNodeId: node.id, updatedAt: nowIso } : c,
          ),
          // 将该章节预先录入的所有作业赏金自动绑定到新安放的城市节点上
          bounties: state.bounties.map((b) =>
            b.chapterId === chapter.id
              ? { ...b, cityNodeId: node.id, updatedAt: nowIso }
              : b,
          ),
          selectedNodeId: node.id,
          pendingChapterToPlaceId: null,
          interactionMode: 'explore',
        });

        return node;
      },

      openContinentRuin: (ruinId) => {
        const state = get();
        const ruin = state.ruins.find((r) => r.id === ruinId && !r.opened);
        if (!ruin) {
          return null;
        }

        const nowIso = new Date().toISOString();
        const earnedAether = applyGoldenBonus(
          16 + Math.floor(Math.random() * 16),
          state.habitState,
        );
        const earnedStardust = applyGoldenBonus(
          12 + Math.floor(Math.random() * 14),
          state.habitState,
        );
        const earnedObsidian = applyGoldenBonus(
          6 + Math.floor(Math.random() * 10),
          state.habitState,
        );

        const continent = state.continents.find(
          (c) => c.id === ruin.continentId && !c.isDeleted,
        );
        const civStyle = continent?.civilizationStyle ?? 'clockwork';
        const continentName = continent?.name ?? '未知大陆';

        // 1. 生成与当前宝箱「生物群系 × 文明风格」强绑定的博物馆文物并自动入藏「大陆遗迹厅」
        const currentExhibits = state.museumExhibits ?? [];
        const existingTitles = new Set(currentExhibits.map((e) => e.title));
        const newExhibit = generateContinentRuinExhibit(
          ruin.biomeType,
          civStyle,
          continentName,
          existingTitles,
        );

        // 2. 探索该文明风格大陆开启宝箱时，按长周期收集节奏低概率掉落稀有图纸（预计数月集齐全部图纸）：
        //    - 本大陆专属文明建筑图纸：8% 掉落概率；
        //    - 其余稀有建筑图纸池：5% 掉落概率。
        const existingCodes = new Set(state.unlockedBlueprints.map((b) => b.moduleCode));
        const civBp = getCivBlueprintForStyle(civStyle);
        let unlockedBpEntry:
          | {
              readonly moduleCode: string;
              readonly moduleType: HomelandBuilding['moduleType'];
              readonly name: string;
            }
          | null = null;

        if (civBp && !existingCodes.has(civBp.moduleCode)) {
          if (Math.random() < 0.08) {
            unlockedBpEntry = {
              moduleCode: civBp.moduleCode,
              moduleType: civBp.moduleType,
              name: civBp.label,
            };
          }
        } else {
          const unownedBonus = BOUNTY_BLUEPRINT_POOL.filter(
            (bp) => !existingCodes.has(bp.moduleCode),
          );
          if (unownedBonus.length > 0 && Math.random() < 0.05) {
            unlockedBpEntry =
              unownedBonus[Math.floor(Math.random() * unownedBonus.length)] ?? null;
          }
        }

        const unlockedBlueprintName = unlockedBpEntry ? unlockedBpEntry.name : null;

        const reward: RuinTreasureReward = {
          ruinId: ruin.id,
          ruinTitle: ruin.title,
          earnedAether,
          earnedStardust,
          earnedObsidian,
          relicName: `${newExhibit.iconSymbol} ${newExhibit.title}`,
          relicLore: `${newExhibit.lore}（已自动入藏母港「拓荒博物院 · 大陆遗迹厅」）`,
          unlockedBlueprintName,
        };

        set({
          ruins: state.ruins.map((r) =>
            r.id === ruinId ? { ...r, opened: true, openedAt: nowIso } : r,
          ),
          habitState: {
            ...state.habitState,
            resources: {
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian + earnedObsidian,
            },
            updatedAt: nowIso,
          },
          museumExhibits: [newExhibit, ...currentExhibits],
          unlockedBlueprints: unlockedBpEntry
            ? [
                ...state.unlockedBlueprints,
                {
                  id: generateUUID(),
                  userId: state.userId,
                  moduleCode: unlockedBpEntry.moduleCode,
                  moduleType: unlockedBpEntry.moduleType,
                  name: unlockedBpEntry.name,
                  unlockedVia: 'fleet_expedition',
                  unlockedAt: nowIso,
                },
              ]
            : state.unlockedBlueprints,
          latestRuinLoot: reward,
        });

        return reward;
      },

      createNode: (input) => {
        const nowIso = new Date().toISOString();
        const node: WorldNode = {
          id: generateUUID(),
          userId: get().userId,
          continentId: input.continentId,
          nodeType: input.nodeType,
          title: input.title,
          description: input.description,
          x: input.x,
          y: input.y,
          fogRadius: input.fogRadius,
          status: input.nodeType === 'city' ? 'hidden' : 'misty',
          ahaNotes: [],
          brainDumps: [],
          blockedDistractionsCount: 0,
          totalFocusSeconds: 0,
          lastVisitedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        set((state) => ({
          nodes: [...state.nodes, node],
          selectedNodeId: node.id,
        }));

        return node;
      },

      updateNode: (nodeId, patch) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          return null;
        }
        const nextTitle = patch.title !== undefined ? patch.title.trim() : target.title;
        if (!nextTitle) {
          return null;
        }
        const nextDesc =
          patch.description !== undefined
            ? patch.description.trim() || undefined
            : target.description;
        const nowIso = new Date().toISOString();
        const updated: WorldNode = {
          ...target,
          title: nextTitle,
          description: nextDesc,
          updatedAt: nowIso,
        };
        set({
          nodes: state.nodes.map((n) => (n.id === nodeId ? updated : n)),
          // 若该节点是课程章节安放而成的城市，同步更新章节名称与备注
          chapters: target.chapterId
            ? state.chapters.map((ch) =>
                ch.id === target.chapterId
                  ? { ...ch, title: nextTitle, description: nextDesc, updatedAt: nowIso }
                  : ch,
              )
            : state.chapters,
        });
        return updated;
      },

      lightNode: (nodeId) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          return null;
        }

        const nowIso = new Date().toISOString();
        const alreadyLit = target.status === 'lit';

        // 仅点亮当前节点本身并驱散其自身 fogRadius，不触发任何自动连锁发现或自动点亮其他城市
        const workingNodes: WorldNode[] = state.nodes.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                status: 'lit' as const,
                lastVisitedAt: nowIso,
                updatedAt: nowIso,
              }
            : node,
        );

        const initialLit = workingNodes.find((n) => n.id === nodeId);
        if (!initialLit) {
          return null;
        }

        const baseAether = alreadyLit ? 0 : target.nodeType === 'wonder' ? 45 : 24;
        const baseStardust = alreadyLit ? 0 : 10;
        const earnedAether = applyGoldenBonus(baseAether, state.habitState);
        const earnedStardust = applyGoldenBonus(baseStardust, state.habitState);

        set({
          nodes: workingNodes,
          habitState: {
            ...state.habitState,
            resources: {
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian,
            },
            updatedAt: nowIso,
          },
          chainDiscoveryEvent: null,
        });

        return {
          litNode: initialLit,
          discoveredCities: [],
          earnedAether,
          earnedStardust,
        };
      },

      addAhaNote: (nodeId, content, buildingVariant = 'scholar_pavilion') => {
        const trimmed = content.trim();
        if (!trimmed) {
          return null;
        }
        const state = get();
        const exists = state.nodes.some((n) => n.id === nodeId && !n.isDeleted);
        if (!exists) {
          return null;
        }

        const nowIso = new Date().toISOString();
        const note: AhaNote = {
          id: generateUUID(),
          content: trimmed,
          buildingVariant,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        const stardustReward = applyGoldenBonus(8, state.habitState);

        set({
          nodes: state.nodes.map((node) =>
            node.id === nodeId
              ? {
                  ...node,
                  ahaNotes: [...node.ahaNotes, note],
                  updatedAt: nowIso,
                }
              : node,
          ),
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              stardust: state.habitState.resources.stardust + stardustReward,
            },
            updatedAt: nowIso,
          },
        });

        return note;
      },

      recordBrainDump: (nodeId, content) => {
        const trimmed = content.trim();
        if (!trimmed) {
          return null;
        }
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          return null;
        }

        const nowIso = new Date().toISOString();
        const updatedNode: WorldNode = {
          ...target,
          blockedDistractionsCount: target.blockedDistractionsCount + 1,
          brainDumps: [
            ...target.brainDumps,
            {
              id: generateUUID(),
              content: trimmed,
              isResolved: false,
              createdAt: nowIso,
            },
          ],
          updatedAt: nowIso,
        };

        const obsidianReward = applyGoldenBonus(4, state.habitState);
        const isCurrentFocusNode = state.focusSession.nodeId === nodeId;

        set({
          nodes: state.nodes.map((node) => (node.id === nodeId ? updatedNode : node)),
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              obsidian: state.habitState.resources.obsidian + obsidianReward,
            },
            updatedAt: nowIso,
          },
          focusSession: isCurrentFocusNode
            ? {
                ...state.focusSession,
                sessionDistractionsBlocked: state.focusSession.sessionDistractionsBlocked + 1,
              }
            : state.focusSession,
        });

        return updatedNode;
      },

      createObelisk: (input) => {
        const nowIso = new Date().toISOString();
        const obelisk: TeleportObelisk = {
          id: generateUUID(),
          userId: get().userId,
          nodeAId: input.nodeAId,
          nodeBId: input.nodeBId,
          connectionNote: input.connectionNote,
          runeSymbol: input.runeSymbol ?? 'aether',
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        set((state) => ({
          obelisks: [...state.obelisks, obelisk],
        }));

        return obelisk;
      },

      removeObelisk: (obeliskId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          obelisks: state.obelisks.map((ob) =>
            ob.id === obeliskId ? { ...ob, isDeleted: true, updatedAt: nowIso } : ob,
          ),
        }));
      },

      placeBuilding: (input) => {
        const nowIso = new Date().toISOString();
        const building: HomelandBuilding = {
          id: generateUUID(),
          userId: get().userId,
          locationId: input.locationId,
          gridX: input.gridX,
          gridY: input.gridY,
          moduleType: input.moduleType,
          moduleCode: input.moduleCode,
          label: input.label,
          rotation: input.rotation ?? get().buildRotation,
          stackLevel: 1,
          customInscription: input.customInscription,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        set((state) => ({
          buildings: [...state.buildings, building],
          selectedBuildingId: building.id,
        }));

        return building;
      },

      placeHomelandModule: (worldX, worldY, brush) => {
        const state = get();
        const def = getBlueprintDef(brush.moduleCode);
        if (def && !isBlueprintUnlocked(def, state.unlockedBlueprints)) {
          const styleLabel = def.requiredCivStyle
            ? CIVILIZATION_STYLE_META[def.requiredCivStyle].label
            : '对应风格';
          const reason = `尚未获得「${def.label}」图纸，请前往「${styleLabel}」大陆开启宝箱或完成赏金解锁！`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        const cost = def?.cost ?? { aether: 6 };

        const rx = Math.round(worldX);
        const ry = Math.round(worldY);
        const homelandBuildings = state.buildings.filter(
          (b) => !b.isDeleted && b.locationId === 'homeland',
        );

        // 0. 链式建造吸附：若点击落在既有同类城墙（44×44 包围盒）或道路节点（24px 内）上，
        // 直接转交 handleChainNodeClick（起笔 / 切换起点 / 收口连接并终止本轮建造），且收口连接不消耗新建材料！
        const isChainable = brush.moduleType === 'road' || brush.moduleType === 'wall';
        if (isChainable) {
          const hitExisting = homelandBuildings.find((b) => {
            if (b.moduleType !== brush.moduleType) return false;
            const bp = getBuildingWorldPosition(b);
            const dx = rx - bp.x;
            const dy = ry - bp.y;
            if (brush.moduleType === 'wall') {
              return Math.abs(dx) <= 22 && dy >= -34 && dy <= 14;
            }
            return Math.hypot(dx, dy) <= 24;
          });
          if (hitExisting) {
            const chainRes = get().handleChainNodeClick(hitExisting.id);
            return { ok: chainRes.ok, reason: chainRes.reason, building: hitExisting };
          }
        }

        if (!canAffordCost(state.habitState.resources, cost)) {
          const reason = '资源不足，前往大陆探索点亮灯塔或收割星辉灵兽获取更多材料';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        // 1. 检查是否位于已驱散云海迷雾的区域（包含探索开拓区与已放置光源视野）
        const unlockedZones = getHomelandExpansionZones(
          state.habitState.islandExpansionCount,
        );
        const isInUnlockedFog =
          unlockedZones.some(
            (z) => Math.hypot(rx - z.x, ry - z.y) <= z.radius * 0.96,
          ) ||
          homelandBuildings.some((b) => {
            const bDef = getBlueprintDef(b.moduleCode);
            if (!bDef?.emitsLight && b.moduleType !== 'wonder') {
              return false;
            }
            const pos = getBuildingWorldPosition(b);
            return Math.hypot(rx - pos.x, ry - pos.y) <= 135;
          });

        if (!isInUnlockedFog) {
          const reason = '此处仍在云海迷雾笼罩下，记录体力运动即可逐步开拓主岛区域！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        // 2. 检查地形：发光道路与光轨允许向浅海延伸，其余建筑需落在主岛陆地
        const terrainSample = sampleHomelandTerrain(rx, ry);
        const minElev = brush.moduleType === 'road' ? -0.14 : 0.01;
        if (terrainSample.elevation < minElev) {
          const reason = '这里是深海水域，请将建筑落在主岛陆地或浅滩海岸';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const nowIso = new Date().toISOString();
        const existingLinks = state.homelandLinks ?? [];

        const chainAnchor =
          isChainable && state.buildChainAnchorId
            ? homelandBuildings.find(
                (b) =>
                  b.id === state.buildChainAnchorId &&
                  b.moduleType === brush.moduleType,
              ) ?? null
            : null;

        // 检查落位点本身是否落在既有连接段小范围内（忽略与当前起点相连的段，由下方角度校验处理）
        const buildingById = new Map<string, HomelandBuilding>();
        for (const b of homelandBuildings) {
          buildingById.set(b.id, b);
        }
        const pointClearance = isChainable ? 16 : 24;
        for (const link of existingLinks) {
          if (
            chainAnchor &&
            (link.fromId === chainAnchor.id || link.toId === chainAnchor.id)
          ) {
            continue;
          }
          const la = buildingById.get(link.fromId);
          const lb = buildingById.get(link.toId);
          if (!la || !lb) continue;
          const pa = getBuildingWorldPosition(la);
          const pb = getBuildingWorldPosition(lb);
          if (pointToSegmentDist(rx, ry, pa.x, pa.y, pb.x, pb.y) < pointClearance) {
            const reason = '该位置距离既有连接段过近，无法建造';
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }

        // 若处于链式建造中，校验拟生成的连接段 (anchor -> (rx, ry)) 是否经过其他建筑或其他连接段
        if (chainAnchor) {
          const anchorPos = getBuildingWorldPosition(chainAnchor);
          const linkCheck = validateHomelandLinkClearance(
            anchorPos,
            { x: rx, y: ry },
            chainAnchor.id,
            null,
            homelandBuildings,
            existingLinks,
          );
          if (!linkCheck.ok) {
            const reason = linkCheck.reason ?? '连接段附近存在阻挡，无法建造';
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }

        const nearbyBuilding = homelandBuildings.find((b) => {
          const pos = getBuildingWorldPosition(b);
          return Math.hypot(pos.x - rx, pos.y - ry) <= 30;
        });

        const nextResources = {
          aether: state.habitState.resources.aether - (cost.aether ?? 0),
          stardust: state.habitState.resources.stardust - (cost.stardust ?? 0),
          obsidian: state.habitState.resources.obsidian - (cost.obsidian ?? 0),
        };

        // 3. 点击近距离同款可堆叠建筑（如玻璃温室舱）触发垂直堆叠（最多 4 层）
        if (nearbyBuilding) {
          if (nearbyBuilding.moduleCode === brush.moduleCode && def?.stackable) {
            if (nearbyBuilding.stackLevel >= 4) {
              const reason = `${brush.label} 已达最高 4 层堆叠上限`;
              set({ lastBuildFeedback: reason });
              return { ok: false, reason };
            }
            const stacked: HomelandBuilding = {
              ...nearbyBuilding,
              stackLevel: nearbyBuilding.stackLevel + 1,
              updatedAt: nowIso,
            };
            set({
              buildings: state.buildings.map((b) =>
                b.id === nearbyBuilding.id ? stacked : b,
              ),
              selectedBuildingId: stacked.id,
              selectedLinkId: null,
              habitState: {
                ...state.habitState,
                resources: nextResources,
                updatedAt: nowIso,
              },
              lastBuildFeedback: `已将「${brush.label}」垂直堆叠至 ${stacked.stackLevel} 层`,
            });
            return { ok: true, building: stacked };
          }

          const pos = getBuildingWorldPosition(nearbyBuilding);
          if (Math.hypot(pos.x - rx, pos.y - ry) < 20) {
            const reason = `该位置已有「${nearbyBuilding.label ?? nearbyBuilding.moduleCode}」，请微移落位或先收回`;
            set({
              selectedBuildingId: nearbyBuilding.id,
              selectedLinkId: null,
              lastBuildFeedback: reason,
            });
            return { ok: false, reason };
          }
        }

        const building: HomelandBuilding = {
          id: generateUUID(),
          userId: state.userId,
          locationId: 'homeland',
          gridX: rx,
          gridY: ry,
          x: rx,
          y: ry,
          moduleType: brush.moduleType,
          moduleCode: brush.moduleCode,
          label: brush.label,
          rotation: state.buildRotation,
          stackLevel: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        const createdLink: HomelandLink | null =
          chainAnchor && isChainable
            ? {
                id: generateUUID(),
                kind: brush.moduleType as 'road' | 'wall',
                fromId: chainAnchor.id,
                toId: building.id,
                createdAt: nowIso,
              }
            : null;

        set({
          buildings: [...state.buildings, building],
          homelandLinks: createdLink ? [...existingLinks, createdLink] : existingLinks,
          selectedBuildingId: isChainable ? null : building.id,
          selectedLinkId: null,
          buildChainAnchorId: isChainable ? building.id : null,
          buildChainHasBuiltNew: isChainable ? true : false,
          habitState: {
            ...state.habitState,
            resources: nextResources,
            updatedAt: nowIso,
          },
          lastBuildFeedback: createdLink
            ? `已新建「${brush.label}」并生成连接段（点击空地继续延伸，点击既有节点收口结束）`
            : isChainable
              ? `已落成「${brush.label}」起点（继续点击空地即可铺设连接段）`
              : `已在 (${rx}, ${ry}) 自由落成「${brush.label}」`,
        });

        return { ok: true, building };
      },

      startMovingBuilding: (buildingId) => {
        const target = get().buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          return;
        }
        set({
          selectedBuildingId: buildingId,
          movingBuildingId: buildingId,
          activeBuildBrush: null,
          interactionMode: 'explore',
          lastBuildFeedback: `正在移动「${target.label ?? target.moduleCode}」：点击母港已探索空地即可新落位（按 Esc 取消）`,
        });
      },

      cancelMovingBuilding: () => {
        set({ movingBuildingId: null });
      },

      moveBuilding: (buildingId, worldX, worldY) => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          set({ movingBuildingId: null });
          return { ok: false, reason: '建筑不存在' };
        }

        const rx = Math.round(worldX);
        const ry = Math.round(worldY);
        const otherBuildings = state.buildings.filter(
          (b) => !b.isDeleted && b.locationId === 'homeland' && b.id !== buildingId,
        );

        const unlockedZones = getHomelandExpansionZones(
          state.habitState.islandExpansionCount,
        );
        const isInUnlockedFog =
          unlockedZones.some(
            (z) => Math.hypot(rx - z.x, ry - z.y) <= z.radius * 0.96,
          ) ||
          otherBuildings.some((b) => {
            const bDef = getBlueprintDef(b.moduleCode);
            if (!bDef?.emitsLight && b.moduleType !== 'wonder') {
              return false;
            }
            const pos = getBuildingWorldPosition(b);
            return Math.hypot(rx - pos.x, ry - pos.y) <= 135;
          });

        if (!isInUnlockedFog) {
          const reason = '目标点仍在云海迷雾中，无法移入未探索区域';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const terrainSample = sampleHomelandTerrain(rx, ry);
        const minElev = target.moduleType === 'road' ? -0.14 : 0.01;
        if (terrainSample.elevation < minElev) {
          const reason = '目标是深海水域，请将建筑移动至主岛陆地';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const nowIso = new Date().toISOString();
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, x: rx, y: ry, gridX: rx, gridY: ry, updatedAt: nowIso }
              : b,
          ),
          movingBuildingId: null,
          selectedBuildingId: buildingId,
          lastBuildFeedback: `已将「${target.label ?? target.moduleCode}」移动至 (${rx}, ${ry})`,
        });

        return { ok: true };
      },

      rotateBuilding: (buildingId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          buildings: state.buildings.map((b) => {
            if (b.id !== buildingId) {
              return b;
            }
            const nextRotation = ((b.rotation + 90) % 360) as HomelandBuilding['rotation'];
            return { ...b, rotation: nextRotation, updatedAt: nowIso };
          }),
        }));
      },

      stackBuilding: (buildingId) => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          return;
        }
        const def = getBlueprintDef(target.moduleCode);
        if (!def?.stackable) {
          set({
            lastBuildFeedback: `「${target.label ?? target.moduleCode}」为非建筑主体设施，不支持垂直堆叠`,
          });
          return;
        }
        if (target.stackLevel >= 4) {
          set({ lastBuildFeedback: `${def.label} 已达最高 4 层堆叠上限` });
          return;
        }
        if (!canAffordCost(state.habitState.resources, def.cost)) {
          set({ lastBuildFeedback: '资源不足，无法向上加建一层' });
          return;
        }

        const nowIso = new Date().toISOString();
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, stackLevel: b.stackLevel + 1, updatedAt: nowIso }
              : b,
          ),
          habitState: {
            ...state.habitState,
            resources: {
              aether: state.habitState.resources.aether - (def.cost.aether ?? 0),
              stardust: state.habitState.resources.stardust - (def.cost.stardust ?? 0),
              obsidian: state.habitState.resources.obsidian - (def.cost.obsidian ?? 0),
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: `已将「${def.label}」加高至 ${target.stackLevel + 1} 层`,
        });
      },

      unstackBuilding: (buildingId) => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target || target.stackLevel <= 1) {
          return;
        }
        const def = getBlueprintDef(target.moduleCode);
        if (!def?.stackable) {
          return;
        }

        const nowIso = new Date().toISOString();
        const refundAether = def.cost.aether ?? 0;
        const refundStardust = def.cost.stardust ?? 0;
        const refundObsidian = def.cost.obsidian ?? 0;

        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, stackLevel: Math.max(1, b.stackLevel - 1), updatedAt: nowIso }
              : b,
          ),
          habitState: {
            ...state.habitState,
            resources: {
              aether: state.habitState.resources.aether + refundAether,
              stardust: state.habitState.resources.stardust + refundStardust,
              obsidian: state.habitState.resources.obsidian + refundObsidian,
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: `已将「${def.label}」降至 ${target.stackLevel - 1} 层，并回收该层建造材料`,
        });
      },

      removeBuilding: (buildingId) => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          return;
        }
        const nowIso = new Date().toISOString();
        const def = getBlueprintDef(target.moduleCode);
        const layers = Math.max(1, target.stackLevel);
        const refundAether = (def?.cost.aether ?? 0) * layers;
        const refundStardust = (def?.cost.stardust ?? 0) * layers;
        const refundObsidian = (def?.cost.obsidian ?? 0) * layers;

        const refundParts: string[] = [];
        if (refundAether > 0) refundParts.push(`+${refundAether} 以太`);
        if (refundStardust > 0) refundParts.push(`+${refundStardust} 星尘`);
        if (refundObsidian > 0) refundParts.push(`+${refundObsidian} 黑曜石`);

        const existingLinks = state.homelandLinks ?? [];
        const remainingLinks = existingLinks.filter(
          (l) => l.fromId !== buildingId && l.toId !== buildingId,
        );
        const removedSelectedLink =
          state.selectedLinkId &&
          !remainingLinks.some((l) => l.id === state.selectedLinkId);

        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId ? { ...b, isDeleted: true, updatedAt: nowIso } : b,
          ),
          homelandLinks: remainingLinks,
          selectedBuildingId:
            state.selectedBuildingId === buildingId ? null : state.selectedBuildingId,
          selectedLinkId: removedSelectedLink ? null : state.selectedLinkId,
          movingBuildingId:
            state.movingBuildingId === buildingId ? null : state.movingBuildingId,
          buildChainAnchorId:
            state.buildChainAnchorId === buildingId ? null : state.buildChainAnchorId,
          buildChainHasBuiltNew:
            state.buildChainAnchorId === buildingId ? false : state.buildChainHasBuiltNew,
          habitState: {
            ...state.habitState,
            resources: {
              aether: state.habitState.resources.aether + refundAether,
              stardust: state.habitState.resources.stardust + refundStardust,
              obsidian: state.habitState.resources.obsidian + refundObsidian,
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback:
            refundParts.length > 0
              ? `已收回「${target.label ?? target.moduleCode}」，全额返还材料：${refundParts.join(' · ')}`
              : `已收回「${target.label ?? target.moduleCode}」`,
        });
      },

      createBounty: (input) => {
        const nowIso = new Date().toISOString();
        const difficulty: BountyDifficulty = input.difficulty ?? 'medium';
        const diffReward = BOUNTY_DIFFICULTY_META[difficulty].reward;
        const bounty: CityBounty = {
          id: generateUUID(),
          userId: get().userId,
          cityNodeId: input.cityNodeId,
          chapterId: input.chapterId ?? null,
          title: input.title.trim(),
          description: input.description?.trim(),
          deadline: input.deadline,
          difficulty,
          status: 'active',
          lootClaimed: false,
          rewardPreview: diffReward,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDeleted: false,
        };

        set((state) => ({
          bounties: [...state.bounties, bounty],
        }));

        return bounty;
      },

      updateBounty: (bountyId, patch) => {
        const state = get();
        const target = state.bounties.find(
          (b) => b.id === bountyId && !b.isDeleted,
        );
        if (!target) {
          return null;
        }
        const nextTitle = patch.title !== undefined ? patch.title.trim() : target.title;
        if (!nextTitle) {
          return null;
        }
        const nextDifficulty = patch.difficulty ?? target.difficulty ?? 'medium';
        const nowIso = new Date().toISOString();
        const updated: CityBounty = {
          ...target,
          title: nextTitle,
          description:
            patch.description !== undefined
              ? patch.description.trim() || undefined
              : target.description,
          deadline: patch.deadline !== undefined ? patch.deadline : target.deadline,
          difficulty: nextDifficulty,
          rewardPreview: BOUNTY_DIFFICULTY_META[nextDifficulty].reward,
          updatedAt: nowIso,
        };
        set({
          bounties: state.bounties.map((b) => (b.id === bountyId ? updated : b)),
        });
        return updated;
      },

      deleteBounty: (bountyId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          bounties: state.bounties.map((b) =>
            b.id === bountyId ? { ...b, isDeleted: true, updatedAt: nowIso } : b,
          ),
        }));
      },

      completeBounty: (bountyId) => {
        const state = get();
        const target = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!target) {
          return null;
        }

        const nowIso = new Date().toISOString();
        const completed: CityBounty = {
          ...target,
          status: 'completed',
          updatedAt: nowIso,
        };

        set({
          bounties: state.bounties.map((b) => (b.id === bountyId ? completed : b)),
        });

        return completed;
      },

      claimBountyLoot: (bountyId) => {
        const state = get();
        const target = state.bounties.find(
          (b) => b.id === bountyId && !b.isDeleted && b.status === 'completed' && !b.lootClaimed,
        );
        if (!target) {
          return null;
        }

        const nowIso = new Date().toISOString();
        const reward = target.rewardPreview ?? { aether: 35, stardust: 15, obsidian: 20 };
        const nextHabitState: HabitState = {
          ...state.habitState,
          resources: {
            aether:
              state.habitState.resources.aether +
              applyGoldenBonus(reward.aether ?? 0, state.habitState),
            stardust:
              state.habitState.resources.stardust +
              applyGoldenBonus(reward.stardust ?? 0, state.habitState),
            obsidian:
              state.habitState.resources.obsidian +
              applyGoldenBonus(reward.obsidian ?? 0, state.habitState),
          },
          updatedAt: nowIso,
        };

        set({
          bounties: state.bounties.map((b) =>
            b.id === bountyId ? { ...b, lootClaimed: true, updatedAt: nowIso } : b,
          ),
          habitState: nextHabitState,
        });

        return nextHabitState;
      },

      setBuildFeedback: (message) => set({ lastBuildFeedback: message }),

      addCustomHabit: (category, name) => {
        const trimmed = name.trim();
        if (!trimmed) {
          return null;
        }
        const nowIso = new Date().toISOString();
        const created: CustomHabitItem = {
          id: generateUUID(),
          category,
          name: trimmed,
          lastCompletedDate: null,
          createdAt: nowIso,
        };
        set((state) => ({
          customHabits: [...(state.customHabits ?? DEFAULT_FALLBACK_HABITS), created],
        }));
        return created;
      },

      updateCustomHabit: (habitId, patch) => {
        const state = get();
        const list = state.customHabits ?? DEFAULT_FALLBACK_HABITS;
        const target = list.find((h) => h.id === habitId);
        if (!target) {
          return null;
        }
        const nextName = patch.name !== undefined ? patch.name.trim() : target.name;
        if (!nextName) {
          return null;
        }
        const updated: CustomHabitItem = {
          ...target,
          name: nextName,
          category: patch.category ?? target.category,
        };
        set({
          customHabits: list.map((h) => (h.id === habitId ? updated : h)),
        });
        return updated;
      },

      removeCustomHabit: (habitId) => {
        set((state) => ({
          customHabits: (state.customHabits ?? DEFAULT_FALLBACK_HABITS).filter(
            (h) => h.id !== habitId,
          ),
        }));
      },

      toggleCustomHabitToday: (habitId) => {
        const state = get();
        const list = state.customHabits ?? DEFAULT_FALLBACK_HABITS;
        const target = list.find((h) => h.id === habitId);
        if (!target) {
          return;
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const todayStr = getLocalDateString(now);
        const wasDoneToday = target.lastCompletedDate === todayStr;
        const nextDone = !wasDoneToday;

        const nextHabits: readonly CustomHabitItem[] = list.map((h) =>
          h.id === habitId
            ? { ...h, lastCompletedDate: nextDone ? todayStr : null }
            : h,
        );

        let nextHabitState: HabitState = state.habitState;
        let nextLogs = state.habitLogs;
        let feedback: string | null = null;

        if (nextDone) {
          const log: HabitLog = {
            id: generateUUID(),
            userId: state.userId,
            category: target.category,
            habitName: target.name,
            loggedDate: todayStr,
            createdAt: nowIso,
          };
          nextLogs = [log, ...state.habitLogs];
        }

        if (target.category === 'physical' && nextDone) {
          // 体力习惯：当日只要完成任意 1 项，即可激活 24 小时黄金生机期并计入主岛开拓进度（每日最多计入 1 次）
          const expiresIso = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

          let nextCounter = state.habitState.exerciseStreakCounter;
          let nextExpansion = state.habitState.islandExpansionCount;
          let nextMilestoneDate = state.habitState.lastPhysicalMilestoneDate ?? null;
          let expandedNow = false;

          if (nextMilestoneDate !== todayStr) {
            nextCounter += 1;
            nextMilestoneDate = todayStr;
            if (nextCounter % 3 === 0) {
              nextExpansion += 1;
              expandedNow = true;
            }
          }

          nextHabitState = {
            ...state.habitState,
            vitalityScore: 100,
            vitalityStatus: 'golden',
            vitalityExpiresAt: expiresIso,
            exerciseStreakCounter: nextCounter,
            lastPhysicalMilestoneDate: nextMilestoneDate,
            islandExpansionCount: nextExpansion,
            updatedAt: nowIso,
          };

          feedback = expandedNow
            ? `完成体力项目「${target.name}」！累计达标满 3 天，母港主岛已开拓第 ${nextExpansion} 片迷雾区域！`
            : `完成体力项目「${target.name}」，已激活 24 小时黄金生机期（探索掉落 +25%）`;
        } else if (target.category === 'mental' && nextDone) {
          const mentalItems = nextHabits.filter((h) => h.category === 'mental');
          const allMentalDone =
            mentalItems.length > 0 &&
            mentalItems.every((h) => h.lastCompletedDate === todayStr);

          if (allMentalDone && state.habitState.fleetStatus === 'docked') {
            nextHabitState = {
              ...state.habitState,
              fleetStatus: 'sailing',
              fleetReturnAt: getEndOfTodayIso(now),
              updatedAt: nowIso,
            };
            feedback = '今日全部脑力劳动已完成！探索者帆船已启航，将于 24:00 自动返航并带回随机奖励。';
          } else if (!allMentalDone) {
            const doneCount = mentalItems.filter((h) => h.lastCompletedDate === todayStr).length;
            feedback = `已完成脑力项目「${target.name}」（${doneCount}/${mentalItems.length}），全部完成后帆船将自动启航`;
          }
        }

        set({
          customHabits: nextHabits,
          habitState: nextHabitState,
          habitLogs: nextLogs,
          ...(feedback ? { lastBuildFeedback: feedback } : {}),
        });
      },

      tickHabitLifecycle: () => {
        const state = get();
        const now = Date.now();
        const nowIso = new Date(now).toISOString();
        let nextHabitState = state.habitState;
        let nextSpirits = state.activeSpirits;
        let feedback: string | null = null;
        let changed = false;

        // 1. 远航船队到 24:00 自动返航
        if (
          nextHabitState.fleetStatus === 'sailing' &&
          nextHabitState.fleetReturnAt &&
          now >= new Date(nextHabitState.fleetReturnAt).getTime()
        ) {
          nextHabitState = {
            ...nextHabitState,
            fleetStatus: 'returned',
            updatedAt: nowIso,
          };
          feedback = '探索者帆船已于 24:00 自动返航！点击港口帆船或习惯面板开启随机奖励盲盒。';
          changed = true;
        }

        // 2. 黄金生机期过期后恢复常规态并清退灵兽
        if (
          nextHabitState.vitalityStatus === 'golden' &&
          nextHabitState.vitalityExpiresAt &&
          now >= new Date(nextHabitState.vitalityExpiresAt).getTime()
        ) {
          nextHabitState = {
            ...nextHabitState,
            vitalityStatus: 'steady',
            vitalityScore: 70,
            updatedAt: nowIso,
          };
          if (nextSpirits.length > 0) {
            nextSpirits = [];
          }
          changed = true;
        }

        // 3. 黄金生机期间极低概率随机刷出星辉灵兽（可同时存在多只，上限 3 只）
        if (
          nextHabitState.vitalityStatus === 'golden' &&
          nextSpirits.length < MAX_ACTIVE_SPIRITS &&
          now - lastSpiritRollAt >= SPIRIT_ROLL_MIN_INTERVAL_MS
        ) {
          lastSpiritRollAt = now;
          const spawnChance = nextSpirits.length === 0 ? 0.035 : 0.015;
          if (Math.random() < spawnChance) {
            const unlockedZones = getHomelandExpansionZones(
              nextHabitState.islandExpansionCount,
            );
            const availableSpots = SPIRIT_CANDIDATE_SPOTS.filter((spot) => {
              const terrain = sampleHomelandTerrain(spot.x, spot.y);
              if (terrain.elevation < 0.06) return false;
              const inUnlocked = unlockedZones.some(
                (z) => Math.hypot(spot.x - z.x, spot.y - z.y) <= z.radius * 0.9,
              );
              if (!inUnlocked) return false;
              const tooClose = nextSpirits.some(
                (sp) => Math.hypot(sp.baseX - spot.x, sp.baseY - spot.y) < 55,
              );
              return !tooClose;
            });

            const picked =
              availableSpots[Math.floor(Math.random() * availableSpots.length)] ??
              {
                x: -60 + Math.round((Math.random() - 0.5) * 90),
                y: -60 + Math.round((Math.random() - 0.5) * 70),
              };

            const newSpirit: HomelandSpirit = {
              id: generateUUID(),
              baseX: picked.x,
              baseY: picked.y,
              wanderRadiusX: 16 + Math.round(Math.random() * 14),
              wanderRadiusY: 8 + Math.round(Math.random() * 6),
              phase: Math.random() * Math.PI * 2,
              spawnedAt: nowIso,
            };
            nextSpirits = [...nextSpirits, newSpirit];
            changed = true;
          }
        }

        if (changed) {
          set({
            habitState: nextHabitState,
            activeSpirits: nextSpirits,
            ...(feedback ? { lastBuildFeedback: feedback } : {}),
          });
        }
      },

      logPhysicalHabit: (habitName) => {
        const state = get();
        const now = new Date();
        const nowIso = now.toISOString();
        const todayStr = getLocalDateString(now);
        const expiresIso = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
        const nextCounter = state.habitState.exerciseStreakCounter + 1;
        const expandedIsland = nextCounter % 3 === 0 ? 1 : 0;

        const nextHabitState: HabitState = {
          ...state.habitState,
          vitalityScore: 100,
          vitalityStatus: 'golden',
          vitalityExpiresAt: expiresIso,
          exerciseStreakCounter: nextCounter,
          lastPhysicalMilestoneDate: todayStr,
          islandExpansionCount: state.habitState.islandExpansionCount + expandedIsland,
          updatedAt: nowIso,
        };

        const log: HabitLog = {
          id: generateUUID(),
          userId: state.userId,
          category: 'physical',
          habitName,
          loggedDate: todayStr,
          createdAt: nowIso,
        };

        set({
          habitState: nextHabitState,
          habitLogs: [log, ...state.habitLogs],
          lastBuildFeedback: expandedIsland
            ? `累计运动满 3 次！母港主岛已开拓第 ${nextHabitState.islandExpansionCount} 片迷雾区域！`
            : '已激活 24 小时黄金生机期（探索掉落 +25%，森林有极低概率偶现星辉灵兽）',
        });

        return nextHabitState;
      },

      logMentalHabit: (habitName) => {
        const state = get();
        const now = new Date();
        const nowIso = now.toISOString();
        const todayStr = getLocalDateString(now);

        const nextHabitState: HabitState = {
          ...state.habitState,
          fleetStatus: 'sailing',
          fleetReturnAt: getEndOfTodayIso(now),
          updatedAt: nowIso,
        };

        const log: HabitLog = {
          id: generateUUID(),
          userId: state.userId,
          category: 'mental',
          habitName,
          loggedDate: todayStr,
          createdAt: nowIso,
        };

        set({
          habitState: nextHabitState,
          habitLogs: [log, ...state.habitLogs],
          lastBuildFeedback: '探索者帆船已扬帆启航，将于今日 24:00 自动返航！',
        });

        return nextHabitState;
      },

      markFleetReturned: () => {
        const state = get();
        const nowIso = new Date().toISOString();
        const nextHabitState: HabitState = {
          ...state.habitState,
          fleetStatus: 'returned',
          fleetReturnAt: nowIso,
          updatedAt: nowIso,
        };
        set({
          habitState: nextHabitState,
          lastBuildFeedback: '探索者帆船满载而归！点击港口帆船即可开启远航盲盒',
        });
        return nextHabitState;
      },

      claimFleetExpedition: () => {
        get().openFleetBlindBox();
        return get().habitState;
      },

      openFleetBlindBox: () => {
        const state = get();
        if (state.habitState.fleetStatus !== 'returned') {
          return null;
        }
        const nowIso = new Date().toISOString();
        const earnedAether = applyGoldenBonus(22, state.habitState);
        const earnedStardust = applyGoldenBonus(20, state.habitState);
        const earnedObsidian = applyGoldenBonus(10, state.habitState);

        // 每次帆船返航必带回 1 件「星海远航奇物」自动入藏「拓荒博物院 · 星海远航厅」
        const currentExhibits = state.museumExhibits ?? [];
        const existingTitles = new Set(currentExhibits.map((e) => e.title));
        const fleetCurio = generateFleetVoyageExhibit(existingTitles);

        // 按长周期收集节奏低概率带回未解锁特殊建筑图纸（7% 概率，包含 8 种文明奇观与 4 种稀有图纸，约数月集齐）
        const existingCodes = new Set(state.unlockedBlueprints.map((b) => b.moduleCode));
        const allSpecialPool: {
          readonly moduleCode: string;
          readonly moduleType: HomelandBuilding['moduleType'];
          readonly name: string;
        }[] = [
          ...CIVILIZATION_BLUEPRINTS.map((bp) => ({
            moduleCode: bp.moduleCode,
            moduleType: bp.moduleType,
            name: bp.label,
          })),
          ...BOUNTY_BLUEPRINT_POOL,
        ];
        const unownedPool = allSpecialPool.filter(
          (bp) => !existingCodes.has(bp.moduleCode),
        );
        const hiddenCities = state.nodes.filter(
          (n) => !n.isDeleted && n.nodeType === 'city' && n.status === 'hidden',
        );
        const unownedBp =
          unownedPool.length > 0 && Math.random() < 0.07
            ? (unownedPool[Math.floor(Math.random() * unownedPool.length)] ?? null)
            : null;
        const giveBlueprint = Boolean(unownedBp);

        let reward: FleetBlindBoxReward;
        let nextBlueprints = state.unlockedBlueprints;

        if (giveBlueprint && unownedBp) {
          nextBlueprints = [
            ...state.unlockedBlueprints,
            {
              id: generateUUID(),
              userId: state.userId,
              moduleCode: unownedBp.moduleCode,
              moduleType: unownedBp.moduleType,
              name: unownedBp.name,
              unlockedVia: 'fleet_expedition',
              unlockedAt: nowIso,
            },
          ];
          reward = {
            earnedAether,
            earnedStardust,
            earnedObsidian,
            rewardKind: 'blueprint',
            headline: `带回星海奇物「${fleetCurio.title}」与蓝图「${unownedBp.name}」`,
            detail: `${fleetCurio.lore}（奇物已入藏母港「拓荒博物院 · 星海远航厅」）`,
            unlockedBlueprintName: unownedBp.name,
            exhibitTitle: fleetCurio.title,
            exhibitSymbol: fleetCurio.iconSymbol,
          };
        } else {
          const clueTarget = hiddenCities[0];
          const clueContinent = clueTarget
            ? state.continents.find((c) => c.id === clueTarget.continentId)
            : state.continents[0];
          reward = {
            earnedAether,
            earnedStardust,
            earnedObsidian,
            rewardKind: 'treasure_clue',
            headline: `远航珍藏：${fleetCurio.iconSymbol} ${fleetCurio.title}`,
            detail: clueTarget && clueContinent
              ? `${fleetCurio.lore}（已入藏博物院·星海远航厅）同时附带一张指向「${clueContinent.name}」城邦「${clueTarget.title}」的星图线索。`
              : `${fleetCurio.lore}（已自动入藏母港「拓荒博物院 · 星海远航厅」）`,
            treasureContinentId: clueContinent?.id,
            exhibitTitle: fleetCurio.title,
            exhibitSymbol: fleetCurio.iconSymbol,
          };
        }

        set({
          habitState: {
            ...state.habitState,
            fleetStatus: 'docked',
            fleetReturnAt: null,
            resources: {
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian + earnedObsidian,
            },
            updatedAt: nowIso,
          },
          museumExhibits: [fleetCurio, ...currentExhibits],
          unlockedBlueprints: nextBlueprints,
          latestFleetLoot: reward,
        });

        return reward;
      },

      openFunctionalBuilding: (buildingId) => {
        set({ activeFunctionalBuildingId: buildingId });
      },

      addMuseumWing: (name, description) => {
        const trimmed = name.trim();
        if (!trimmed) return null;
        const wing: MuseumWing = {
          id: generateUUID(),
          name: trimmed,
          description: description?.trim() || '拓荒者自定义主题展厅。',
          isDefault: false,
        };
        set((state) => ({
          museumWings: [...(state.museumWings ?? DEFAULT_MUSEUM_WINGS), wing],
        }));
        return wing;
      },

      deleteMuseumWing: (wingId) => {
        set((state) => {
          const wings = state.museumWings ?? DEFAULT_MUSEUM_WINGS;
          const target = wings.find((w) => w.id === wingId);
          if (!target || target.isDefault) return state;
          const fallbackWingId = 'wing-hall-of-glory';
          return {
            museumWings: wings.filter((w) => w.id !== wingId),
            museumExhibits: (state.museumExhibits ?? []).map((ex) =>
              ex.wingId === wingId ? { ...ex, wingId: fallbackWingId } : ex,
            ),
          };
        });
      },

      addMuseumPhotoExhibit: ({ title, lore, wingId, photoDataUrl }) => {
        const trimmedTitle = title.trim();
        if (!trimmedTitle || !photoDataUrl) return null;
        const exhibit: MuseumExhibit = {
          id: generateUUID(),
          title: trimmedTitle,
          lore: lore.trim() || '记录自现实世界的珍贵瞬间。',
          source: 'user_photo',
          wingId: wingId || 'wing-photo-gallery',
          rarity: 'rare',
          iconSymbol: '📷',
          accentHex: '#38BDF8',
          photoDataUrl,
          isFeatured: false,
          acquiredAt: new Date().toISOString(),
        };
        set((state) => ({
          museumExhibits: [exhibit, ...(state.museumExhibits ?? [])],
        }));
        return exhibit;
      },

      moveExhibitToWing: (exhibitId, wingId) => {
        set((state) => ({
          museumExhibits: (state.museumExhibits ?? []).map((ex) =>
            ex.id === exhibitId ? { ...ex, wingId } : ex,
          ),
        }));
      },

      toggleExhibitFeatured: (exhibitId) => {
        set((state) => ({
          museumExhibits: (state.museumExhibits ?? []).map((ex) =>
            ex.id === exhibitId ? { ...ex, isFeatured: !ex.isFeatured } : ex,
          ),
        }));
      },

      deleteMuseumExhibit: (exhibitId) => {
        set((state) => ({
          museumExhibits: (state.museumExhibits ?? []).filter((ex) => ex.id !== exhibitId),
        }));
      },

      transmuteResources: (from, to, inputAmount, stackLevel) => {
        if (from === to) {
          return { ok: false, outputAmount: 0, reason: '请选择不同的转化目标材料' };
        }
        const safeInput = Math.max(10, Math.round(inputAmount));
        const state = get();
        if (state.habitState.resources[from] < safeInput) {
          return { ok: false, outputAmount: 0, reason: '持有材料数量不足' };
        }
        // 温室堆叠层数越高转化效率越高：1层 60%、2层 70%、3层 80%、4层 90%
        const clampedLv = Math.min(4, Math.max(1, Math.round(stackLevel)));
        const rate = 0.5 + clampedLv * 0.1;
        const outputAmount = Math.max(1, Math.round(safeInput * rate));
        const nowIso = new Date().toISOString();

        set({
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              [from]: state.habitState.resources[from] - safeInput,
              [to]: state.habitState.resources[to] + outputAmount,
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: `以太炼金完成：消耗 ${safeInput} 转化为 +${outputAmount}（${clampedLv} 层温室转化率 ${Math.round(rate * 100)}%）`,
        });

        return { ok: true, outputAmount };
      },

      createTimeCapsule: (title, content, unlockDate) => {
        const trimmedTitle = title.trim();
        const trimmedContent = content.trim();
        if (!trimmedTitle || !trimmedContent || !unlockDate) {
          return null;
        }
        const capsule: TimeCapsuleLetter = {
          id: generateUUID(),
          title: trimmedTitle,
          content: trimmedContent,
          unlockDate,
          createdAt: new Date().toISOString(),
          openedAt: null,
        };
        set((state) => ({
          timeCapsules: [capsule, ...(state.timeCapsules ?? [])],
          lastBuildFeedback: `时光胶囊「${trimmedTitle}」已火漆封存，将于 ${unlockDate} 解锁`,
        }));
        return capsule;
      },

      openTimeCapsule: (capsuleId) => {
        const state = get();
        const capsules = state.timeCapsules ?? [];
        const target = capsules.find((c) => c.id === capsuleId);
        if (!target) {
          return { ok: false, reason: '未找到该时光胶囊' };
        }
        const todayStr = getLocalDateString();
        if (target.unlockDate > todayStr) {
          return { ok: false, reason: `该胶囊尚在封存中，将于 ${target.unlockDate} 启封` };
        }
        if (target.openedAt) {
          return { ok: true };
        }
        const nowIso = new Date().toISOString();
        set({
          timeCapsules: capsules.map((c) =>
            c.id === capsuleId ? { ...c, openedAt: nowIso } : c,
          ),
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              stardust: state.habitState.resources.stardust + 6,
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: `拆封时光胶囊「${target.title}」，收获回忆星尘 +6！`,
        });
        return { ok: true };
      },

      deleteTimeCapsule: (capsuleId) => {
        set((state) => ({
          timeCapsules: (state.timeCapsules ?? []).filter((c) => c.id !== capsuleId),
        }));
      },

      claimObservatoryEchoBonus: () => {
        const state = get();
        const todayStr = getLocalDateString();
        if (state.lastObservatoryEchoDate === todayStr) {
          return { ok: false, earnedStardust: 0 };
        }
        const nowIso = new Date().toISOString();
        const earnedStardust = 5;
        set({
          lastObservatoryEchoDate: todayStr,
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              stardust: state.habitState.resources.stardust + earnedStardust,
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: '观象台顿悟重温完成：获得今日回响灵感星尘 +5！',
        });
        return { ok: true, earnedStardust };
      },

      harvestSpiritCreature: (spiritId) => {
        const state = get();
        if (state.habitState.vitalityStatus !== 'golden' || state.activeSpirits.length === 0) {
          return null;
        }
        const target = spiritId
          ? state.activeSpirits.find((sp) => sp.id === spiritId) ?? null
          : state.activeSpirits[0] ?? null;
        if (!target) {
          return null;
        }

        const nowIso = new Date().toISOString();
        // 轻量克制的偶遇小彩蛋奖励
        const earnedAether = 3 + Math.floor(Math.random() * 3); // 3~5
        const earnedStardust = 1 + Math.floor(Math.random() * 3); // 1~3
        const earnedObsidian = Math.random() < 0.35 ? 1 : 0; // 0~1
        const reward: SpiritHarvestReward = {
          earnedAether,
          earnedStardust,
          earnedObsidian,
          message: '林间偶遇星辉灵兽，拾得些许微光星尘。',
        };

        const parts = [`+${earnedAether} 以太`, `+${earnedStardust} 星尘`];
        if (earnedObsidian > 0) {
          parts.push(`+${earnedObsidian} 黑曜石`);
        }

        set({
          habitState: {
            ...state.habitState,
            resources: {
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian + earnedObsidian,
            },
            updatedAt: nowIso,
          },
          activeSpirits: state.activeSpirits.filter((sp) => sp.id !== target.id),
          latestSpiritReward: reward,
          lastBuildFeedback: `星辉灵兽馈赠：${parts.join(' · ')}`,
        });

        return reward;
      },

      startFocusSession: (nodeId, bountyId) => {
        const state = get();
        const node = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!node) {
          return;
        }
        const bounty = bountyId
          ? state.bounties.find((b) => b.id === bountyId && !b.isDeleted) ?? null
          : null;

        const nextSession: FocusSession = {
          nodeId,
          bountyId: bounty?.id ?? null,
          anchorTitle: bounty ? bounty.title : node.title,
          phase: 'takeoff',
          startedAt: new Date().toISOString(),
          elapsedSeconds: 0,
          sessionDistractionsBlocked: 0,
          pendingBrainDumps: [],
          pendingAhaNotes: [],
        };
        persistActiveFocusSession(nextSession);

        set({
          selectedNodeId: nodeId,
          inspectedEcology: null,
          focusSession: nextSession,
        });
      },

      tickFocusSession: (deltaSeconds = 1) => {
        const session = get().focusSession;
        if (session.phase !== 'takeoff' && session.phase !== 'cruise') {
          return;
        }
        // 以真实墙钟时间戳 startedAt 为准计算经过秒数，熄屏/切后台后再亮屏瞬间无缝补全全部经过时间
        const nextElapsed = session.startedAt
          ? computeFocusElapsedSeconds(session)
          : session.elapsedSeconds + deltaSeconds;
        const nextPhase =
          nextElapsed >= TAKEOFF_DURATION_SECONDS ? 'cruise' : 'takeoff';

        if (nextElapsed === session.elapsedSeconds && nextPhase === session.phase) {
          return;
        }

        set({
          focusSession: {
            ...session,
            elapsedSeconds: nextElapsed,
            phase: nextPhase,
          },
        });
      },

      captureFocusBrainDump: (content) => {
        const trimmed = content.trim();
        if (!trimmed) {
          return;
        }
        set((state) => {
          if (
            state.focusSession.phase !== 'takeoff' &&
            state.focusSession.phase !== 'cruise'
          ) {
            return state;
          }
          const nextSession: FocusSession = {
            ...state.focusSession,
            elapsedSeconds: computeFocusElapsedSeconds(state.focusSession),
            sessionDistractionsBlocked:
              state.focusSession.sessionDistractionsBlocked + 1,
            pendingBrainDumps: [
              ...state.focusSession.pendingBrainDumps,
              {
                id: generateUUID(),
                content: trimmed,
                createdAt: new Date().toISOString(),
              },
            ],
          };
          persistActiveFocusSession(nextSession);
          return { focusSession: nextSession };
        });
      },

      captureFocusAhaNote: (content) => {
        const trimmed = content.trim();
        if (!trimmed) {
          return;
        }
        set((state) => {
          if (
            state.focusSession.phase !== 'takeoff' &&
            state.focusSession.phase !== 'cruise'
          ) {
            return state;
          }
          const nextSession: FocusSession = {
            ...state.focusSession,
            elapsedSeconds: computeFocusElapsedSeconds(state.focusSession),
            pendingAhaNotes: [
              ...state.focusSession.pendingAhaNotes,
              {
                id: generateUUID(),
                content: trimmed,
                createdAt: new Date().toISOString(),
              },
            ],
          };
          persistActiveFocusSession(nextSession);
          return { focusSession: nextSession };
        });
      },

      settleFocusSession: (resolved) => {
        const state = get();
        const session = state.focusSession;
        if (!session.nodeId) {
          persistActiveFocusSession(null);
          return null;
        }
        const targetNode = state.nodes.find(
          (n) => n.id === session.nodeId && !n.isDeleted,
        );
        if (!targetNode) {
          persistActiveFocusSession(null);
          set({ focusSession: INITIAL_FOCUS_SESSION });
          return null;
        }

        const nowIso = new Date().toISOString();
        const ahaCount = session.pendingAhaNotes.length;
        const dumpCount = session.pendingBrainDumps.length;
        // 结算瞬间按真实墙钟时间重算最终专注时长，确保刚亮屏立刻结算也不丢一秒
        const elapsedSeconds = computeFocusElapsedSeconds(session);

        // 1. 将本次专注期间记录的顿悟碎片与杂念黑洞转化为塔周微缩建筑与塔下怪兽遗骸
        const newAhaNotes: AhaNote[] = session.pendingAhaNotes.map((draft, idx) => ({
          id: draft.id,
          content: draft.content,
          buildingVariant:
            AHA_VARIANTS[(targetNode.ahaNotes.length + idx) % AHA_VARIANTS.length] ??
            'scholar_pavilion',
          createdAt: draft.createdAt,
          updatedAt: nowIso,
        }));

        const newBrainDumps = session.pendingBrainDumps.map((draft) => ({
          id: draft.id,
          content: draft.content,
          isResolved: false,
          createdAt: draft.createdAt,
        }));

        const stardustFromAha = applyGoldenBonus(ahaCount * 8, state.habitState);
        const obsidianFromDumps = applyGoldenBonus(dumpCount * 4, state.habitState);

        set((curr) => ({
          nodes: curr.nodes.map((node) =>
            node.id === targetNode.id
              ? {
                  ...node,
                  ahaNotes: [...node.ahaNotes, ...newAhaNotes],
                  brainDumps: [...node.brainDumps, ...newBrainDumps],
                  blockedDistractionsCount: node.blockedDistractionsCount + dumpCount,
                  totalFocusSeconds: node.totalFocusSeconds + elapsedSeconds,
                  lastVisitedAt: nowIso,
                  updatedAt: nowIso,
                }
              : node,
          ),
          habitState: {
            ...curr.habitState,
            resources: {
              aether: curr.habitState.resources.aether,
              stardust: curr.habitState.resources.stardust + stardustFromAha,
              obsidian: curr.habitState.resources.obsidian + obsidianFromDumps,
            },
            updatedAt: nowIso,
          },
        }));

        let earnedAether = 0;
        let earnedStardust = stardustFromAha;
        let earnedObsidian = obsidianFromDumps;
        let discoveredCityTitles: string[] = [];
        let unlockedBlueprintName: string | null = null;

        // 2. 若确认问题解决 / 赏金完成：触发灯塔点亮、迷雾退散、连锁发现及城邦盲盒战利品
        if (resolved) {
          const wasAlreadyLit = targetNode.status === 'lit';
          const lightResult = get().lightNode(targetNode.id);

          if (lightResult) {
            earnedAether += lightResult.earnedAether;
            earnedStardust += lightResult.earnedStardust;
            discoveredCityTitles = lightResult.discoveredCities.map((c) => c.title);
          }

          // 若节点原本已点亮，也给予本次深入探索的以太结晶回馈并触发点亮波纹动画
          if (wasAlreadyLit) {
            const bonusAether = applyGoldenBonus(16, get().habitState);
            earnedAether += bonusAether;
            set((curr) => ({
              habitState: {
                ...curr.habitState,
                resources: {
                  ...curr.habitState.resources,
                  aether: curr.habitState.resources.aether + bonusAether,
                },
                updatedAt: nowIso,
              },
            }));
          }

          // 若是城市作业赏金：完成赏金并开启盲盒掉落额外资源与稀有蓝图
          if (session.bountyId) {
            const bounty = get().bounties.find(
              (b) => b.id === session.bountyId && !b.isDeleted,
            );
            if (bounty) {
              const reward = bounty.rewardPreview ?? {
                aether: 40,
                stardust: 20,
                obsidian: 25,
              };
              const bountyAether = applyGoldenBonus(reward.aether ?? 40, get().habitState);
              const bountyStardust = applyGoldenBonus(
                reward.stardust ?? 20,
                get().habitState,
              );
              const bountyObsidian = applyGoldenBonus(
                reward.obsidian ?? 25,
                get().habitState,
              );

              earnedAether += bountyAether;
              earnedStardust += bountyStardust;
              earnedObsidian += bountyObsidian;

              const existingCodes = new Set(
                get().unlockedBlueprints.map((bp) => bp.moduleCode),
              );
              const targetContinent = get().continents.find(
                (c) => c.id === targetNode.continentId && !c.isDeleted,
              );
              const civBp = targetContinent
                ? getCivBlueprintForStyle(targetContinent.civilizationStyle)
                : undefined;
              const unownedBonusList = BOUNTY_BLUEPRINT_POOL.filter(
                (bp) => !existingCodes.has(bp.moduleCode),
              );
              const candidateBp =
                civBp && !existingCodes.has(civBp.moduleCode)
                  ? {
                      moduleCode: civBp.moduleCode,
                      moduleType: civBp.moduleType,
                      name: civBp.label,
                    }
                  : unownedBonusList.length > 0
                    ? (unownedBonusList[Math.floor(Math.random() * unownedBonusList.length)] ?? null)
                    : null;

              // 作业赏金稀有图纸掉率按难度梯度（5% / 8% / 12% / 18%），保持数月长期收集节奏
              const bountyBpDropChance =
                bounty.difficulty === 'epic'
                  ? 0.18
                  : bounty.difficulty === 'hard'
                    ? 0.12
                    : bounty.difficulty === 'easy'
                      ? 0.05
                      : 0.08;
              const rolledBlueprint =
                candidateBp && Math.random() < bountyBpDropChance ? candidateBp : null;
              unlockedBlueprintName = rolledBlueprint ? rolledBlueprint.name : null;

              set((curr) => ({
                bounties: curr.bounties.map((b) =>
                  b.id === bounty.id
                    ? { ...b, status: 'completed', lootClaimed: true, updatedAt: nowIso }
                    : b,
                ),
                habitState: {
                  ...curr.habitState,
                  resources: {
                    aether: curr.habitState.resources.aether + bountyAether,
                    stardust: curr.habitState.resources.stardust + bountyStardust,
                    obsidian: curr.habitState.resources.obsidian + bountyObsidian,
                  },
                  updatedAt: nowIso,
                },
                unlockedBlueprints: rolledBlueprint
                  ? [
                      ...curr.unlockedBlueprints,
                      {
                        id: generateUUID(),
                        userId: curr.userId,
                        moduleCode: rolledBlueprint.moduleCode,
                        moduleType: rolledBlueprint.moduleType,
                        name: rolledBlueprint.name,
                        unlockedVia: 'city_bounty',
                        unlockedAt: nowIso,
                      },
                    ]
                  : curr.unlockedBlueprints,
              }));
            }
          }

          // 确保退出专注后主地图镜头精准聚焦在刚刚点亮的灯塔/城邦上展示迷雾退散动画
          const latestNode = get().nodes.find((n) => n.id === targetNode.id);
          if (latestNode) {
            if (
              get().worldView.kind !== 'continent' ||
              (get().worldView.kind === 'continent' &&
                (get().worldView as { readonly continentId: string }).continentId !==
                  latestNode.continentId)
            ) {
              get().enterContinent(latestNode.continentId);
            }
            get().selectNode(latestNode.id);
            get().requestCameraFlyTo(latestNode.x, latestNode.y, { zoom: 1.05 });
          }
        }

        persistActiveFocusSession(null);
        set({
          focusSession: {
            ...INITIAL_FOCUS_SESSION,
            phase: 'resting',
          },
        });

        return {
          nodeId: targetNode.id,
          bountyId: session.bountyId,
          resolved,
          elapsedSeconds,
          ahaNotesAdded: ahaCount,
          distractionsBlocked: dumpCount,
          earnedAether,
          earnedStardust,
          earnedObsidian,
          discoveredCityTitles,
          unlockedBlueprintName,
        };
      },

      endFocusSession: () => {
        get().settleFocusSession(false);
      },

      extractSnapshot: () => pickSnapshot(get()),

      hydrateFromSnapshot: (snapshot) => {
        const nextFocusSession =
          snapshot.activeFocusSession !== undefined
            ? hydrateFocusSessionFromRemote(snapshot.activeFocusSession, snapshot.nodes)
            : get().focusSession;
        const isRemoteFocusActive =
          nextFocusSession.phase === 'takeoff' || nextFocusSession.phase === 'cruise';
        persistActiveFocusSession(isRemoteFocusActive ? nextFocusSession : null);

        set((curr) => ({
          ...snapshot,
          homelandLinks: snapshot.homelandLinks ?? [],
          customHabits: snapshot.customHabits ?? DEFAULT_FALLBACK_HABITS,
          museumWings: snapshot.museumWings ?? DEFAULT_MUSEUM_WINGS,
          museumExhibits:
            snapshot.museumExhibits ?? createSeedMuseumExhibits(new Date().toISOString()),
          timeCapsules: snapshot.timeCapsules ?? [],
          lastObservatoryEchoDate: snapshot.lastObservatoryEchoDate ?? null,
          focusSession: nextFocusSession,
          selectedNodeId: isRemoteFocusActive
            ? nextFocusSession.nodeId
            : curr.selectedNodeId,
          syncState: 'synced',
        }));
        get().tickHabitLifecycle();
      },

      resetToSeed: () => {
        const freshSeed = createSeedWorldSnapshot();
        persistActiveFocusSession(null);
        set({
          ...freshSeed,
          activeScene: { kind: 'homeland' },
          worldView: { kind: 'overview' },
          selectedNodeId: null,
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          movingBuildingId: null,
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          inspectedEcology: null,
          inspectedTerrain: null,
          interactionMode: 'explore',
          obeliskLinkSourceId: null,
          activeBuildBrush: null,
          activeSpirits: [],
          cameraFlyRequest: null,
          chainDiscoveryEvent: null,
          isSettingsOpen: false,
          pendingChapterToPlaceId: null,
          latestRuinLoot: null,
          focusSession: INITIAL_FOCUS_SESSION,
        });
        return freshSeed;
      },
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => terraStorageAdapter),
      partialize: (state): WorldSnapshot => pickSnapshot(state),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
        state?.tickHabitLifecycle();
        // 若手机息屏或系统回收 WebView 后重新拉起应用，自动恢复未结算的专注会话并补齐熄屏期间经过时间
        if (state) {
          const restored = loadPersistedActiveFocusSession(state.nodes);
          if (restored) {
            useMockWorldStore.setState({
              focusSession: restored,
              selectedNodeId: restored.nodeId,
            });
          }
        }
      },
    },
  ),
);

/**
 * 基于 `useMockWorldStore` 的 `WorldRepository` 标准实现。
 * 未来迁移至 PowerSync SQLite 时，保持 `WorldRepository` 签名不变即可无缝替换。
 */
export const mockWorldRepository: WorldRepository = {
  driver: 'mock-indexeddb',

  getSyncState: () => useMockWorldStore.getState().syncState,

  getSnapshot: async () => useMockWorldStore.getState().extractSnapshot(),

  subscribe: (listener) =>
    useMockWorldStore.subscribe((state) => {
      listener(pickSnapshot(state));
    }),

  createContinent: async (input) => useMockWorldStore.getState().createContinent(input),

  createNode: async (input) => useMockWorldStore.getState().createNode(input),

  lightNode: async (nodeId) => useMockWorldStore.getState().lightNode(nodeId),

  addAhaNote: async (nodeId, content, buildingVariant) =>
    useMockWorldStore.getState().addAhaNote(nodeId, content, buildingVariant),

  recordBrainDump: async (nodeId, content) =>
    useMockWorldStore.getState().recordBrainDump(nodeId, content),

  createObelisk: async (input) => useMockWorldStore.getState().createObelisk(input),

  removeObelisk: async (obeliskId) => {
    useMockWorldStore.getState().removeObelisk(obeliskId);
  },

  placeBuilding: async (input) => useMockWorldStore.getState().placeBuilding(input),

  removeBuilding: async (buildingId) => {
    useMockWorldStore.getState().removeBuilding(buildingId);
  },

  createBounty: async (input) => useMockWorldStore.getState().createBounty(input),

  completeBounty: async (bountyId) => useMockWorldStore.getState().completeBounty(bountyId),

  claimBountyLoot: async (bountyId) => useMockWorldStore.getState().claimBountyLoot(bountyId),

  logPhysicalHabit: async (habitName) => useMockWorldStore.getState().logPhysicalHabit(habitName),

  logMentalHabit: async (habitName) => useMockWorldStore.getState().logMentalHabit(habitName),

  claimFleetExpedition: async () => useMockWorldStore.getState().claimFleetExpedition(),

  resetToSeed: async () => useMockWorldStore.getState().resetToSeed(),
};
