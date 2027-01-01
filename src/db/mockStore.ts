import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  BOUNTY_DIFFICULTY_META,
  CITIZEN_PROFESSION_META,
  CIVILIZATION_STYLE_META,
  getEffectiveBountyKind,
  type ActiveScene,
  type AhaBuildingVariant,
  type AhaNote,
  type AiResidentSettings,
  type BiomeType,
  type BountyCustomSubtask,
  type BountyDifficulty,
  type BountyKind,
  type CitizenOutfit,
  type CitizenProfession,
  type CityBounty,
  type CivilizationStyle,
  type ClearedContinentRecord,
  type Continent,
  type ContinentRuin,
  type CourseChapter,
  type CustomHabitItem,
  type DailyActivityRecord,
  type DailyBriefingCache,
  type DailyCompletedBountyEntry,
  type DailyCompletedHabitEntry,
  type DailyLitNodeEntry,
  type DepartedCitizenRecord,
  type EntityId,
  type ExcerptCategory,
  type FocusDraftNote,
  type FocusSession,
  type HabitCategory,
  type HabitLog,
  type HabitState,
  type HomelandBuilding,
  type HomelandCitizen,
  type HomelandGranaryState,
  type HomelandLink,
  type HomelandSpirit,
  type InspirationExcerpt,
  type LivestockSpeciesId,
  type MilestoneCategory,
  type MilestoneMoment,
  type MuseumExhibit,
  type MuseumWing,
  type PastureAnimal,
  type ResidentChatMessage,
  type ResourceInventory,
  type SmartReminder,
  type SmartReminderKind,
  type StudyPlanSubKind,
  type TavernServingMode,
  type TeleportObelisk,
  type TimeCapsuleLetter,
  type WarehouseItemId,
  type WorldNode,
  type WorldSnapshot,
} from '@/types/world';
import {
  ALL_RARE_AGRO_UNLOCKS,
  computeWarehouseUsedSlots,
  FARMLAND_NATURAL_GROWTH_PER_SEC,
  getCitizenFarmTendSpeedPerSec,
  getCropIdForSeed,
  getCulinaryRecipeDef,
  getLivestockSpeciesDef,
  getWarehouseItemDef,
  isAgroItemUnlocked,
} from './agroCatalog';
import {
  getBountyDeadlineYmd,
  isDateSchedulableForBounty,
  isStudyPlanSubtaskDone,
  isValidYmdString,
} from '@/utils/bountyUrgency';
import {
  computeMeaningfulWorldHash,
  getSnapshotEditedAtMs,
} from '@/utils/worldSnapshotStamp';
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
  createStarterCitizenPammy,
  generateRuinsForContinent,
  generateUUID,
} from './seedData';
import {
  canAffordCost,
  CITIZEN_CONTENT_WORK_MULTIPLIER,
  CITIZEN_EAT_HAPPINESS_THRESHOLD,
  CITIZEN_HUNGER_CYCLE_SEC,
  CITIZEN_RECRUIT_COST,
  CIVILIZATION_BLUEPRINTS,
  computeCitizenReinviteCost,
  computeCompanionFocusGrowth,
  computeHomelandGrainCapacity,
  computeHomelandLinkCost,
  computeHomelandPastureCapacity,
  computeHomelandPopulationCap,
  formatResourceCostShort,
  getBlueprintDef,
  getCitizenAffinityInfo,
  getCitizenLevelInfo,
  getCitizenOutfitMeta,
  getCivBlueprintsForStyle,
  getDefaultConstructionDurationSec,
  getMaxPavilionLevel,
  getTotalGreenhouseLevel,
  getMonumentBlueprintForStyle,
  getPavilionUnlockTier,
  getUnlockedCitizenOutfits,
  HAPPINESS_OVERFLOW_AFTERGLOW_SEC_PER_POINT,
  hasBuiltGranary,
  hasBuiltTavern,
  isBlueprintUnlocked,
  isBuildingActiveConstructionSite,
  isBuildingCompleted,
  isCitizenContent,
  isFarmlandBuilding,
  isFarmlandGrowing,
  isFarmlandRipe,
  isTeaBuffActive,
  MAX_CITIZEN_AFTERGLOW_SEC,
  mergeResourceCosts,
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
  DEFAULT_HARBOR_DOCK_POS,
  getHomelandExpansionZones,
  sampleHomelandCoastline,
  sampleHomelandTerrain,
} from '@/canvas/biomeGenerator';
import {
  terraStorageAdapter,
  unlockTerraPersistWrites,
} from './storageAdapter';

const STORAGE_KEY = 'terra-world-snapshot-v5';
const TAKEOFF_DURATION_SECONDS = 5 * 60; // 5 分钟无压起飞阶段
const MAX_ACTIVE_SPIRITS = 3;
const SPIRIT_ROLL_MIN_INTERVAL_MS = 20_000;

let lastChainNodeClickAt = 0;
let lastChainNodeClickId: string | null = null;
let lastSpiritRollAt = 0;
let lastHomelandSceneLiveTickMs = 0;

/** 主岛画布处于前台活跃渲染帧时刷新心跳，防止前台 60fps 与后台墙钟补算重复叠加农牧/建造进度 */
export function markHomelandSceneLiveTick(nowMs: number = Date.now()): void {
  lastHomelandSceneLiveTickMs = nowMs;
}

export function getLastHomelandSceneLiveTickMs(): number {
  return lastHomelandSceneLiveTickMs;
}

/**
 * 确定性预测「暖灯小馆」餐台存粮耗尽的真实墙钟时间戳（毫秒）：
 * - 用于在 Android 彻底关闭 App 离线期间，通过系统 AlarmManager 精准在最后一道菜被吃光时推送提醒；
 * - 若未建成小馆、无居民、餐台已空、或 7 天内不会被吃完，则返回 null。
 */
export function predictTavernEmptyAtMs(params: {
  readonly buildings: readonly HomelandBuilding[];
  readonly citizens: readonly HomelandCitizen[];
  readonly granaryState: HomelandGranaryState | undefined;
  readonly nowMs?: number;
}): number | null {
  const { buildings, citizens, granaryState, nowMs = Date.now() } = params;
  if (!hasBuiltTavern(buildings) || citizens.length === 0) return null;
  const curr = normalizeGranaryState(granaryState);
  const simMenu: Partial<Record<WarehouseItemId, number>> = { ...(curr.tavernMenu ?? {}) };
  let totalDishes = 0;
  for (const qty of Object.values(simMenu)) {
    if (typeof qty === 'number' && qty > 0) totalDishes += Math.floor(qty);
  }
  if (totalDishes <= 0) return null;

  const servingMode: TavernServingMode = curr.tavernServingMode ?? 'smart';
  const simCitizens = citizens.map((c) => ({
    afterglow: Math.max(0, c.afterglowSeconds ?? 0),
    hunger: c.hungerProgress ?? 0,
    happiness: c.happiness ?? 80,
  }));

  const MAX_SIM_SEC = 7 * 24 * 3600;
  const STEP_SEC = 60;
  let elapsed = 0;

  while (elapsed < MAX_SIM_SEC && totalDishes > 0) {
    const dt = STEP_SEC;
    elapsed += dt;
    for (const c of simCitizens) {
      if (c.happiness <= 0 || totalDishes <= 0) continue;
      let rem = dt;
      let guard = 0;
      while (rem > 0 && c.happiness > 0 && totalDishes > 0 && guard < 10) {
        guard += 1;
        if (c.afterglow > 0) {
          const used = Math.min(rem, c.afterglow);
          c.afterglow = Math.max(0, c.afterglow - used);
          rem -= used;
          c.hunger = 0;
          continue;
        }
        const toNext = Math.max(0.1, ((100 - c.hunger) / 100) * CITIZEN_HUNGER_CYCLE_SEC);
        if (rem < toNext) {
          c.hunger = Math.min(99.9, c.hunger + (rem / CITIZEN_HUNGER_CYCLE_SEC) * 100);
          rem = 0;
          break;
        }
        rem -= toNext;
        c.hunger = 0;
        c.happiness = Math.max(0, c.happiness - 2);

        if (c.happiness <= CITIZEN_EAT_HAPPINESS_THRESHOLD) {
          const dishes: { readonly id: WarehouseItemId; readonly boost: number }[] = [];
          for (const [k, qty] of Object.entries(simMenu)) {
            if ((qty ?? 0) <= 0) continue;
            const boost = getWarehouseItemDef(k as WarehouseItemId)?.happinessBoost ?? 0;
            if (boost > 0) dishes.push({ id: k as WarehouseItemId, boost });
          }
          if (dishes.length > 0) {
            if (servingMode === 'feast') {
              dishes.sort((a, b) => b.boost - a.boost);
            } else {
              const deficit = Math.max(1, 100 - c.happiness);
              dishes.sort((a, b) => {
                const da = Math.abs(a.boost - deficit);
                const db = Math.abs(b.boost - deficit);
                return da !== db ? da - db : b.boost - a.boost;
              });
            }
            const chosen = dishes[0]!;
            const left = (simMenu[chosen.id] ?? 0) - 1;
            if (left <= 0) delete simMenu[chosen.id];
            else simMenu[chosen.id] = left;
            totalDishes -= 1;

            const rawTotal = c.happiness + chosen.boost;
            if (rawTotal > 100) {
              const overflow = rawTotal - 100;
              c.happiness = 100;
              c.afterglow = Math.min(
                MAX_CITIZEN_AFTERGLOW_SEC,
                c.afterglow + overflow * HAPPINESS_OVERFLOW_AFTERGLOW_SEC_PER_POINT,
              );
            } else {
              c.happiness = rawTotal;
            }
          }
        }
      }
    }
  }

  return totalDishes <= 0 ? nowMs + elapsed * 1000 : null;
}

/** 判定居民当前是否正忙于一项有效的主岛任务（在建工地或已播种农田） */
export function isCitizenBusyWithTask(
  citizen: HomelandCitizen,
  buildings: readonly HomelandBuilding[],
): boolean {
  if (citizen.assignedBuildId) {
    const site = buildings.find(
      (b) => b.id === citizen.assignedBuildId && !b.isDeleted && b.locationId === 'homeland',
    );
    if (site && isBuildingActiveConstructionSite(site)) {
      return true;
    }
  }
  if (citizen.assignedFarmId) {
    const farm = buildings.find(
      (b) => b.id === citizen.assignedFarmId && !b.isDeleted && b.locationId === 'homeland',
    );
    if (farm && (isFarmlandGrowing(farm) || isFarmlandRipe(farm))) {
      return true;
    }
  }
  return false;
}

/**
 * 为刚完工或空闲的居民智能挑选主岛上最需要人手的下一项待完成工作（在建工地 / 成熟待收或成长中农田）：
 * - 优先流向无人照料/人数最少的工地或农田（避免所有人扎堆同一目标），人数相同时取最近；
 * - 建筑完工（或营造工匠）优先寻找下一座待建工地，无工地则转去照料农田；
 * - 农活完工（或拓荒农夫）优先寻找下一块待收/待照料农田，无农活则转去支援工地。
 */
export function pickNextHomelandWorkForCitizen(params: {
  readonly citizen: HomelandCitizen;
  readonly buildings: readonly HomelandBuilding[];
  readonly citizens: readonly HomelandCitizen[];
  readonly granaryBuilt: boolean;
  readonly granaryHasRoom: boolean;
  readonly preferKind?: 'build' | 'farm';
  readonly originPos?: { readonly x: number; readonly y: number };
  readonly excludeBuildingId?: EntityId | null;
}): { readonly kind: 'build' | 'farm'; readonly building: HomelandBuilding } | null {
  const {
    citizen,
    buildings,
    citizens,
    granaryBuilt,
    granaryHasRoom,
    preferKind,
    originPos,
    excludeBuildingId,
  } = params;

  const activeSites = buildings.filter(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.id !== excludeBuildingId &&
      isBuildingActiveConstructionSite(b),
  );
  const canHarvestRipe = granaryBuilt && granaryHasRoom;
  const ripeFarms = canHarvestRipe
    ? buildings.filter(
        (b) =>
          !b.isDeleted &&
          b.locationId === 'homeland' &&
          b.id !== excludeBuildingId &&
          isFarmlandRipe(b),
      )
    : [];
  const growingFarms = buildings.filter(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.id !== excludeBuildingId &&
      isFarmlandGrowing(b),
  );

  // 统计每个目标当前已被其他居民认领的人数，让居民自动分散覆盖不同任务
  const buildWorkerCounts = new Map<string, number>();
  const farmWorkerCounts = new Map<string, number>();
  for (const other of citizens) {
    if (other.id === citizen.id) continue;
    if (other.assignedBuildId) {
      buildWorkerCounts.set(
        other.assignedBuildId,
        (buildWorkerCounts.get(other.assignedBuildId) ?? 0) + 1,
      );
    }
    if (other.assignedFarmId) {
      farmWorkerCounts.set(
        other.assignedFarmId,
        (farmWorkerCounts.get(other.assignedFarmId) ?? 0) + 1,
      );
    }
  }

  const pickBest = (
    pool: readonly HomelandBuilding[],
    counts: Map<string, number>,
  ): HomelandBuilding | null => {
    if (pool.length === 0) return null;
    let best = pool[0]!;
    let bestScore = Infinity;
    for (const b of pool) {
      const assignedCnt = counts.get(b.id) ?? 0;
      const dist = originPos
        ? Math.hypot(
            getBuildingWorldPosition(b).x - originPos.x,
            getBuildingWorldPosition(b).y - originPos.y,
          )
        : 0;
      const score = assignedCnt * 10_000 + dist;
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    return best;
  };

  const farmFirst =
    preferKind === 'farm' ||
    (preferKind === undefined && citizen.profession === 'farmer');

  if (farmFirst) {
    const ripe = pickBest(ripeFarms, farmWorkerCounts);
    if (ripe) return { kind: 'farm', building: ripe };
    const growing = pickBest(growingFarms, farmWorkerCounts);
    if (growing) return { kind: 'farm', building: growing };
    const site = pickBest(activeSites, buildWorkerCounts);
    if (site) return { kind: 'build', building: site };
    return null;
  }

  const site = pickBest(activeSites, buildWorkerCounts);
  if (site) return { kind: 'build', building: site };
  const ripe = pickBest(ripeFarms, farmWorkerCounts);
  if (ripe) return { kind: 'farm', building: ripe };
  const growing = pickBest(growingFarms, farmWorkerCounts);
  if (growing) return { kind: 'farm', building: growing };
  return null;
}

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
  /** 本次航程的习惯专注时长（分钟） */
  readonly voyageFocusMinutes?: number;
  /** 本次航程完成习惯占全部习惯的百分比（0~100） */
  readonly voyageCompletionPercent?: number;
  /** 本次航程最终综合收获倍率 */
  readonly voyageMultiplier?: number;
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

export type SettingsModalTab = 'courses' | 'habits' | 'ai' | 'reminders' | 'auth' | 'guard';

export interface HomelandRtsCommand {
  readonly seq: number;
  readonly citizenIds: readonly EntityId[];
  readonly kind: 'move' | 'build' | 'visit_academy' | 'farm';
  readonly x: number;
  readonly y: number;
  readonly targetBuildingId?: EntityId;
}

export interface WorldUIState {
  readonly activeScene: ActiveScene;
  readonly worldView: WorldViewState;
  readonly selectedNodeId: EntityId | null;
  readonly selectedBuildingId: EntityId | null;
  readonly selectedLinkId: EntityId | null;
  /** 每次主动点选建筑/节点/连接段递增，确保移动端重复点击已选中建筑也能再次弹出记录板 */
  readonly selectionTapNonce: number;
  readonly movingBuildingId: EntityId | null;
  readonly movingNodeId: EntityId | null;
  readonly selectedCitizenIds: readonly EntityId[];
  readonly rtsBoxSelectMode: boolean;
  /** 主城底部互斥控制栏模式：none = 仅显示同级入口按钮，build = 展开模块化建造栏，rts = 展开 RTS 框选指挥栏 */
  readonly homelandDockMode: 'none' | 'build' | 'rts';
  readonly rtsCommandEvent: HomelandRtsCommand | null;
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
  readonly residentDialogueOpen: boolean;
  readonly residentDialogueCitizenId: EntityId | null;
  readonly residentDialogueInitialAction: 'chat' | 'beacon' | 'keypoints' | 'schedule' | 'rollover' | 'reminder' | 'listen' | null;
  readonly residentDialogueTargetBountyId: EntityId | null;
  readonly smartRemindersModalOpen: boolean;
  readonly activeFunctionalBuildingId: EntityId | null;
  /** 日程司打开时自动定位选中的赏金任务 ID（仅前端视图瞬态，不落盘不触发云同步时间戳） */
  readonly plannerFocusBountyId: EntityId | null;
  /** 日程司是否由悬赏大厅一键跳转而来，用于在日程司顶栏显示「一键返回悬赏大厅」按钮 */
  readonly plannerReturnToGuild: boolean;
  readonly pendingChapterToPlaceId: EntityId | null;
  readonly activeSpirits: readonly HomelandSpirit[];
  readonly latestFleetLoot: FleetBlindBoxReward | null;
  readonly latestSpiritReward: SpiritHarvestReward | null;
  readonly latestRuinLoot: RuinTreasureReward | null;
  readonly ruinFeedback: string | null;
  readonly lastBuildFeedback: string | null;
  readonly pendingDailySummaryDate: string | null;
  readonly cameraFlyRequest: CameraFlyRequest | null;
  readonly chainDiscoveryEvent: ChainDiscoveryEvent | null;
  readonly focusSession: FocusSession;
  readonly hasHydrated: boolean;
  readonly driver: DataDriverKind;
  readonly syncState: SyncConnectionState;
  readonly syncChannel: string | null;
  readonly syncError: string | null;
}

export interface CompanionSettlementReport {
  readonly citizenId: EntityId;
  readonly citizenName: string;
  readonly outfit: CitizenOutfit;
  readonly earnedExp: number;
  readonly earnedAffinity: number;
  readonly newLevel: number;
  readonly levelTitle: string;
  readonly leveledUp: boolean;
  readonly newAffinity: number;
  readonly affinityLabel: string;
  readonly encouragement: string;
}

/** 事后多选归属目标（支持专注结束或补录航程时一次勾选多个城邦/灯塔/赏金/脑力习惯） */
export type FocusAttributionTarget =
  | { readonly kind: 'node'; readonly nodeId: EntityId; readonly markCompleted?: boolean }
  | { readonly kind: 'bounty'; readonly bountyId: EntityId; readonly markCompleted?: boolean }
  | { readonly kind: 'habit'; readonly habitId: EntityId; readonly markCompleted?: boolean };

export interface RetroFocusLogInput {
  readonly durationMinutes: number;
  readonly attributions?: readonly FocusAttributionTarget[];
  readonly label?: string;
  readonly note?: string;
  readonly source?: 'manual' | 'auto_capture';
  readonly appName?: string;
}

export interface FocusSettlementSummary {
  readonly nodeId: EntityId | null;
  readonly bountyId: EntityId | null;
  readonly habitId?: EntityId | null;
  readonly fleetLaunchedNow?: boolean;
  readonly resolved: boolean;
  readonly elapsedSeconds: number;
  readonly ahaNotesAdded: number;
  readonly distractionsBlocked: number;
  readonly earnedAether: number;
  readonly earnedStardust: number;
  readonly earnedObsidian: number;
  readonly earnedInsightShards?: number;
  readonly flowTierLabel?: string;
  readonly flowMultiplier?: number;
  readonly durationQualified?: boolean;
  readonly discoveredCityTitles: readonly string[];
  readonly unlockedBlueprintName: string | null;
  readonly companionReport?: CompanionSettlementReport | null;
  /** 本次专注星光催熟至可收割状态的星麦农田数量 */
  readonly farmlandsRipenedCount?: number;
  /** 是否为事后补录 / 桌面端无感捕获认领的航程 */
  readonly isRetroLog?: boolean;
  /** 本次多选归档命中的任务/节点/习惯名称列表 */
  readonly attributedLabels?: readonly string[];
  /** 居民的暖心补录/收工寄语 */
  readonly residentGreeting?: string;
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
  updateAiSettings(patch: Partial<AiResidentSettings>): void;
  setContinentObsidianFolder(continentId: EntityId, folderPath: string): void;
  setContinentObsidianFolders(continentId: EntityId, folders: readonly string[]): void;
  setObsidianWriteFolders(folders: readonly string[]): void;
  setDailyBriefingCache(cache: DailyBriefingCache | null): void;
  setResidentChatHistory(citizenId: EntityId, messages: readonly ResidentChatMessage[]): void;
  clearResidentChatHistory(citizenId: EntityId): void;
  markChatMessageActionApplied(citizenId: EntityId, messageId: string, actionKey: string): void;
  setSmartRemindersModalOpen(open: boolean): void;
  addSmartReminder(input: {
    readonly title: string;
    readonly note?: string;
    readonly kind: SmartReminderKind;
    readonly enabled?: boolean;
    readonly dailyTime?: string;
    readonly repeatWeekdays?: readonly number[];
    readonly deadlineAt?: string;
    readonly intervalHours?: number;
    readonly eventStartAt?: string;
    readonly eventEndAt?: string;
    readonly leadMinutes?: readonly number[];
    readonly createdBy?: 'user' | 'ai';
  }): SmartReminder;
  updateSmartReminder(
    id: EntityId,
    patch: Partial<Omit<SmartReminder, 'id' | 'createdAt'>>,
  ): SmartReminder | null;
  deleteSmartReminder(id: EntityId): boolean;
  openResidentDialogue(options?: {
    readonly citizenId?: EntityId | null;
    readonly action?: 'chat' | 'beacon' | 'keypoints' | 'schedule' | 'rollover' | 'reminder' | 'listen' | null;
    readonly targetBountyId?: EntityId | null;
  }): void;
  closeResidentDialogue(): void;
  startPlacingChapter(continentId: EntityId, chapterId: EntityId): void;
  clearPendingChapterToPlace(): void;
  clearBuildFeedback(): void;
  clearFleetLootModal(): void;
  clearSpiritReward(): void;
  clearRuinLootModal(): void;
  clearRuinFeedback(): void;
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
  unlightNode(nodeId: EntityId): WorldNode | null;
  startMovingNode(nodeId: EntityId): void;
  cancelMovingNode(): void;
  moveNode(
    nodeId: EntityId,
    x: number,
    y: number,
    targetContinentId?: EntityId,
  ): WorldNode | null;
  deleteNode(nodeId: EntityId): boolean;
  checkAndRecordContinentClear(continentId: EntityId): ClearedContinentRecord | null;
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

  // 全类型赏金任务（章节作业 / 通用作业 / 多节点复习·学习·预习计划）
  createBounty(input: CreateBountyInput): CityBounty;
  updateBounty(
    bountyId: EntityId,
    patch: {
      readonly bountyKind?: BountyKind;
      readonly studySubKind?: StudyPlanSubKind;
      readonly continentId?: EntityId | null;
      readonly cityNodeId?: EntityId;
      readonly chapterId?: EntityId | null;
      readonly targetNodeIds?: readonly EntityId[];
      readonly customSubtasks?: readonly BountyCustomSubtask[];
      readonly title?: string;
      readonly description?: string;
      readonly deadline?: string | null;
      readonly difficulty?: BountyDifficulty;
    },
  ): CityBounty | null;
  deleteBounty(bountyId: EntityId): void;
  toggleStudyPlanSubtask(bountyId: EntityId, nodeId: EntityId): void;
  toggleCustomBountySubtask(bountyId: EntityId, subtaskId: EntityId): void;
  toggleBountyScheduledDate(bountyId: EntityId, dateYmd: string): void;
  setBountyScheduledDates(bountyId: EntityId, dates: readonly string[]): void;
  toggleNodeScheduledDate(nodeId: EntityId, dateYmd: string): void;
  setNodeScheduledDates(nodeId: EntityId, dates: readonly string[]): void;
  completeScheduledNode(nodeId: EntityId): LightNodeResult | null;
  completeBounty(bountyId: EntityId): CityBounty | null;
  completeAndClaimBounty(bountyId: EntityId): {
    readonly ok: boolean;
    readonly earnedAether: number;
    readonly earnedStardust: number;
    readonly earnedObsidian: number;
    readonly unlockedBlueprintName: string | null;
  } | null;
  claimBountyLoot(bountyId: EntityId): HabitState | null;
  openBountyGuild(): void;
  openBountyPlanner(options?: {
    readonly bountyId?: EntityId | null;
    readonly returnToGuild?: boolean;
  }): void;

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
  tickHabitLifecycle(options?: { readonly skipLivingEconomyTick?: boolean }): void;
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
    from: 'aether' | 'stardust' | 'obsidian',
    to: 'aether' | 'stardust' | 'obsidian',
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

  // 荣光纪念厅（成就感与重要时刻记录，支持单条最多 9 张图片朋友圈排版）
  addMilestoneMoment(input: {
    readonly title: string;
    readonly content: string;
    readonly category: MilestoneCategory;
    readonly happenedDate: string;
    readonly continentName?: string;
    readonly photoDataUrl?: string;
    readonly photoDataUrls?: readonly string[];
  }): MilestoneMoment | null;
  updateMilestoneMoment(
    momentId: EntityId,
    patch: {
      readonly title?: string;
      readonly content?: string;
      readonly category?: MilestoneCategory;
      readonly happenedDate?: string;
      readonly continentName?: string;
      readonly photoDataUrl?: string;
      readonly photoDataUrls?: readonly string[];
    },
  ): MilestoneMoment | null;
  toggleMilestonePin(momentId: EntityId): void;
  deleteMilestoneMoment(momentId: EntityId): void;

  // 拾光摘录阁（启发片段摘抄收藏与批注）
  addInspirationExcerpt(input: {
    readonly quote: string;
    readonly source?: string;
    readonly author?: string;
    readonly reflection?: string;
    readonly category: ExcerptCategory;
    readonly tags?: readonly string[];
  }): InspirationExcerpt | null;
  updateInspirationExcerpt(
    excerptId: EntityId,
    patch: {
      readonly quote?: string;
      readonly source?: string;
      readonly author?: string;
      readonly reflection?: string;
      readonly category?: ExcerptCategory;
      readonly tags?: readonly string[];
    },
  ): InspirationExcerpt | null;
  toggleExcerptPin(excerptId: EntityId): void;
  deleteInspirationExcerpt(excerptId: EntityId): void;

  // 星历日程总览自定义拖拽排序（scopeKey: 'all' 或 'day:YYYY-MM-DD'）
  setScheduleTaskOrder(scopeKey: string, orderedTaskKeys: readonly string[]): void;

  // 星露谷风格一日结算页面（跨 24:00 自动触发，亦支持在观象台主动回看）
  openDailySummary(dateStr?: string): void;
  dismissDailySummary(): void;

  // 母港居民系统（拓荒驿馆招募、更名、告别；拓荒学院转职与晋升；RTS 点选/框选指派）
  recruitCitizen(
    customName?: string,
    preferredOutfit?: CitizenOutfit,
  ): {
    readonly ok: boolean;
    readonly citizen?: HomelandCitizen;
    readonly reason?: string;
  };
  reinviteDepartedCitizen(citizenId: EntityId): {
    readonly ok: boolean;
    readonly citizen?: HomelandCitizen;
    readonly reason?: string;
  };
  renameCitizen(citizenId: EntityId, name: string): boolean;
  dismissCitizen(citizenId: EntityId): void;
  setStudyCompanion(citizenId: EntityId | null): void;
  setCitizenAssignedFarm(citizenIds: readonly EntityId[], farmId: EntityId | null): void;
  setCitizenAssignedBuild(citizenIds: readonly EntityId[], buildId: EntityId | null): void;
  stampWorldEditedAt(tsMs?: number): number;
  graduateCitizenProfession(
    citizenId: EntityId,
    profession: Exclude<CitizenProfession, 'novice'>,
  ): {
    readonly ok: boolean;
    readonly reason?: string;
    readonly citizen?: HomelandCitizen;
  };
  promoteCitizenProfessionTier(citizenId: EntityId): {
    readonly ok: boolean;
    readonly reason?: string;
    readonly citizen?: HomelandCitizen;
  };
  advanceBuildingConstruction(
    buildingId: EntityId,
    deltaProgress: number,
  ): {
    readonly completed: boolean;
    readonly stageCompleted?: number;
  };
  fundGrandProjectNextStage(buildingId: EntityId): {
    readonly ok: boolean;
    readonly reason?: string;
    readonly stageIndex?: number;
  };
  selectCitizens(citizenIds: readonly EntityId[]): void;
  clearSelectedCitizens(): void;
  setRtsBoxSelectMode(enabled: boolean): void;
  setHomelandDockMode(mode: 'none' | 'build' | 'rts'): void;
  issueRtsCommand(command: Omit<HomelandRtsCommand, 'seq'>): void;

  // 二期 & 二期半：农田播种收割、丰饶物产库、星辉牧场、拓荒集市、星火厨房、暖灯小馆与幸福度生态
  plantSeedOnFarmland(
    buildingId: EntityId,
    seedId: WarehouseItemId,
  ): { readonly ok: boolean; readonly reason?: string };
  toggleFarmlandAutoReplant(buildingId: EntityId): void;
  advanceFarmlandGrowth(deltasByBuildingId: Readonly<Record<EntityId, number>>): void;
  harvestFarmland(
    buildingId: EntityId,
    harvesterCitizenId?: EntityId,
  ): {
    readonly ok: boolean;
    readonly stored: number;
    readonly wasted: number;
    readonly noGranary: boolean;
    readonly granaryFull: boolean;
    readonly cropName?: string;
    readonly replanted?: boolean;
  };
  buyMarketSeed(
    seedId: WarehouseItemId,
    qty?: number,
  ): { readonly ok: boolean; readonly reason?: string };
  buyMarketLivestock(
    speciesId: LivestockSpeciesId,
  ): { readonly ok: boolean; readonly reason?: string };
  sellWarehouseItem(
    itemId: WarehouseItemId,
    qty: number,
  ): { readonly ok: boolean; readonly earnedAether?: number; readonly reason?: string };
  collectPastureProduce(
    animalId: EntityId,
  ): {
    readonly ok: boolean;
    readonly stored?: number;
    readonly isFinalHarvest?: boolean;
    readonly reachedFinalStage?: boolean;
    readonly itemName?: string;
    readonly itemIcon?: string;
    readonly reason?: string;
  };
  collectAllPastureProduce(): { readonly ok: boolean; readonly totalStored: number; readonly reason?: string };
  harvestAllFinalPastureAnimals(): {
    readonly ok: boolean;
    readonly totalStored: number;
    readonly harvestedAnimals: number;
    readonly reason?: string;
  };
  breedPastureSpecies(
    speciesId: LivestockSpeciesId,
  ): { readonly ok: boolean; readonly reason?: string };
  cookDish(
    recipeId: WarehouseItemId,
    times?: number,
  ): { readonly ok: boolean; readonly reason?: string };
  stockTavernFood(
    itemId: WarehouseItemId,
    qty: number,
  ): { readonly ok: boolean; readonly reason?: string };
  removeTavernFood(
    itemId: WarehouseItemId,
    qty: number,
  ): { readonly ok: boolean; readonly reason?: string };
  setTavernServingMode(mode: TavernServingMode): void;
  tickHomelandLivingEconomy(
    deltaSeconds: number,
    options?: { readonly agroBuildDeltaSec?: number },
  ): void;
  recallPioneerAtHarbor(): { readonly ok: boolean; readonly reason?: string };
  packFleetRations(): { readonly ok: boolean; readonly reason?: string };
  brewArtisanTea(): { readonly ok: boolean; readonly reason?: string };
  craftBattleRations(): { readonly ok: boolean; readonly reason?: string };
  hostHarvestTeaParty(): { readonly ok: boolean; readonly reason?: string };

  // 沉浸潜行专注工作台（Focus Sanctum：支持大陆节点/赏金、独立赏金、自建子任务、脑力习惯、一键盲开与事后补录）
  startFocusSession(nodeId: EntityId, bountyId?: EntityId): void;
  startBountyFocusSession(bountyId: EntityId): void;
  startCustomSubtaskFocusSession(bountyId: EntityId, subtaskId: EntityId): void;
  startHabitFocusSession(habitId: EntityId): void;
  startBlindFocusSession(label?: string): void;
  tickFocusSession(deltaSeconds?: number): void;
  captureFocusBrainDump(content: string): void;
  captureFocusAhaNote(content: string): void;
  settleFocusSession(
    resolved: boolean,
    extraAttributions?: readonly FocusAttributionTarget[],
  ): FocusSettlementSummary | null;
  recordRetroFocusLog(input: RetroFocusLogInput): FocusSettlementSummary | null;
  endFocusSession(): void;

  // 快照操作与独立专注态注入（专注快车道与世界数据通道解耦）
  extractSnapshot(): WorldSnapshot;
  hydrateFromSnapshot(
    snapshot: WorldSnapshot,
    options?: { readonly preserveFocus?: boolean },
  ): void;
  applyRemoteFocusSession(remote: FocusSession | null): void;
  resetToSeed(): WorldSnapshot;
}

export type MockWorldStoreState = WorldSnapshot & WorldUIState & WorldActions;

const DEFAULT_GRANARY_STATE: HomelandGranaryState = {
  storedGrain: 0,
  items: {},
  tavernMenu: {},
  tavernServingMode: 'smart',
  pastureAnimals: [],
  unlockedAgroIds: [],
  fleetRationStacks: 0,
  teaBuffExpiresAt: null,
  battleRations: 0,
  lastTeaPartyDate: null,
  totalGrainHarvested: 0,
  departedCitizensCount: 0,
  departedCitizens: [],
};

/** 规范化丰饶物产库状态（无缝迁移旧存档的 storedGrain 至 items.crop_star_wheat） */
function normalizeGranaryState(raw: HomelandGranaryState | undefined): HomelandGranaryState {
  const base = raw ?? DEFAULT_GRANARY_STATE;
  const items: Partial<Record<WarehouseItemId, number>> = { ...(base.items ?? {}) };
  if (
    !base.items &&
    typeof base.storedGrain === 'number' &&
    base.storedGrain > 0 &&
    !items.crop_star_wheat
  ) {
    // 旧版单次收割 ~32 粮，按 1:5 折算为星麦束平滑迁移
    items.crop_star_wheat = Math.max(1, Math.round(base.storedGrain / 5));
  }
  const usedTotal = computeWarehouseUsedSlots(items);
  return {
    ...DEFAULT_GRANARY_STATE,
    ...base,
    storedGrain: usedTotal,
    items,
    tavernMenu: { ...(base.tavernMenu ?? {}) },
    tavernServingMode: base.tavernServingMode ?? 'smart',
    pastureAnimals: base.pastureAnimals ?? [],
    unlockedAgroIds: base.unlockedAgroIds ?? [],
    departedCitizensCount: base.departedCitizensCount ?? 0,
    departedCitizens: base.departedCitizens ?? [],
  };
}

/**
 * 一次性兼容迁移：将旧版本因自动顺延而被写入 rolledOverFromDates 并篡改到 todayYmd 的历史记录，
 * 无损还原回用户原本设定的日期，并清空 rolledOverFromDates；
 * 新版顺延逻辑完全基于 scheduledDates 动态判定（未完成 + 过去有排期 + 今日及未来无排期），绝不再修改设定日期。
 */
function migrateLegacyRolledOverSchedules(
  bounties: readonly CityBounty[],
  nodes: readonly WorldNode[],
  todayYmd: string,
): {
  readonly bounties: readonly CityBounty[];
  readonly nodes: readonly WorldNode[];
  readonly changed: boolean;
} {
  let changed = false;

  const nextBounties = bounties.map((b) => {
    if (!b.rolledOverFromDates || b.rolledOverFromDates.length === 0) {
      return b;
    }
    changed = true;
    const restoredDates = Array.from(
      new Set([
        ...b.rolledOverFromDates,
        ...(b.scheduledDates ?? []).filter((d) => d !== todayYmd),
      ]),
    ).sort();
    return {
      ...b,
      scheduledDates: restoredDates.length > 0 ? restoredDates : undefined,
      rolledOverFromDates: undefined,
    };
  });

  const nextNodes = nodes.map((n) => {
    if (!n.rolledOverFromDates || n.rolledOverFromDates.length === 0) {
      return n;
    }
    changed = true;
    const restoredDates = Array.from(
      new Set([
        ...n.rolledOverFromDates,
        ...(n.scheduledDates ?? []).filter((d) => d !== todayYmd),
      ]),
    ).sort();
    return {
      ...n,
      scheduledDates: restoredDates.length > 0 ? restoredDates : undefined,
      rolledOverFromDates: undefined,
    };
  });

  return {
    bounties: changed ? nextBounties : bounties,
    nodes: changed ? nextNodes : nodes,
    changed,
  };
}

/** 远航帆船或大陆宝箱概率解锁 1 项未拥有的稀有种子 / 稀有牲畜 / 高级料理配方 */
function rollRareAgroDiscovery(
  granaryRaw: HomelandGranaryState | undefined,
  buildings: readonly HomelandBuilding[],
  chance: number,
  nowIso: string,
): {
  readonly nextGranary: HomelandGranaryState;
  readonly discoveryLabel: string | null;
} {
  const curr = normalizeGranaryState(granaryRaw);
  const owned = new Set(curr.unlockedAgroIds ?? []);
  const candidates = ALL_RARE_AGRO_UNLOCKS.filter((entry) => !owned.has(entry.id));
  if (candidates.length === 0 || Math.random() >= chance) {
    return { nextGranary: curr, discoveryLabel: null };
  }
  const picked = candidates[Math.floor(Math.random() * candidates.length)]!;
  const nextUnlocked = [...(curr.unlockedAgroIds ?? []), picked.id];
  const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
  let nextAnimals = [...(curr.pastureAnimals ?? [])];
  let bonusNote = '';

  if (picked.category === 'seed') {
    const cap = computeHomelandGrainCapacity(buildings);
    const room = Math.max(0, cap - computeWarehouseUsedSlots(nextItems));
    const gift = Math.min(2, room);
    if (gift > 0) {
      const itemId = picked.id as WarehouseItemId;
      nextItems[itemId] = (nextItems[itemId] ?? 0) + gift;
      bonusNote = `（附赠 ${gift} 份存入物产库，集市已开放购买）`;
    } else {
      bonusNote = '（集市已开放购买该稀有种子）';
    }
  } else if (picked.category === 'livestock') {
    const pCap = computeHomelandPastureCapacity(buildings);
    const spDef = getLivestockSpeciesDef(picked.id as LivestockSpeciesId);
    if (spDef && nextAnimals.length < pCap) {
      nextAnimals = [
        ...nextAnimals,
        {
          id: generateUUID(),
          speciesId: spDef.id,
          name: `${spDef.babyName} #${nextAnimals.length + 1}`,
          stage: 'juvenile',
          growthProgress: 0,
          produceProgress: 0,
          createdAt: nowIso,
        },
      ];
      bonusNote = `（已赠送 1 只幼崽直接送入星辉牧场，集市同步开放购买）`;
    } else {
      bonusNote = '（集市已开放购买该稀有牲畜幼崽）';
    }
  } else {
    bonusNote = '（已收录进「星火厨房」高级食谱）';
  }

  return {
    nextGranary: {
      ...curr,
      items: nextItems,
      storedGrain: computeWarehouseUsedSlots(nextItems),
      pastureAnimals: nextAnimals,
      unlockedAgroIds: nextUnlocked,
    },
    discoveryLabel: `${picked.icon} ${picked.label}${bonusNote}`,
  };
}

const INITIAL_FOCUS_SESSION: FocusSession = {
  nodeId: null,
  bountyId: null,
  customSubtaskId: null,
  habitId: null,
  isBlindMode: false,
  anchorTitle: '',
  phase: 'idle',
  startedAt: null,
  elapsedSeconds: 0,
  sessionDistractionsBlocked: 0,
  pendingBrainDumps: [],
  pendingAhaNotes: [],
};

export interface FocusDurationReward {
  readonly elapsedMinutes: number;
  /** 是否达到最低连续专注保底奖励门槛（满 30 分钟起解锁保底奖励） */
  readonly qualified: boolean;
  readonly tierIndex: number;
  readonly tierLabel: string;
  /** 相对 30 分钟基准的单位时间非线性心流倍率（1.00x ~ 3.79x） */
  readonly flowMultiplier: number;
  readonly nextTierMinutes: number | null;
  readonly baseAether: number;
  readonly baseStardust: number;
  readonly baseObsidian: number;
  /** 顿悟碎片仅由记录顿悟产出，连续专注时长不额外赠送（保持为 0） */
  readonly bonusInsightShards: number;
}

const FOCUS_GUARANTEED_REWARD_SECONDS = 30 * 60; // 满 30 分钟起发放连续专注保底奖励

/**
 * 连续专注非线性（超线性）奖励计算：
 * - 不论是否点亮灯塔/完成作业，只要单次连续专注满 30 分钟即开始保底结算以太/星尘/黑曜石；
 * - 30m ~ 45m 从基础保底平滑衔接，45m ~ 150m 采用 (m - 30)^1.42 超线性增长曲线，连续专注越久越珍贵；
 * - 顿悟碎片仅通过记录顿悟获得，此处不额外赠送。
 */
export function computeFocusDurationReward(elapsedSeconds: number): FocusDurationReward {
  const safeSec = Math.max(0, Math.floor(elapsedSeconds));
  const elapsedMinutes = safeSec / 60;
  if (safeSec < FOCUS_GUARANTEED_REWARD_SECONDS) {
    return {
      elapsedMinutes,
      qualified: false,
      tierIndex: 0,
      tierLabel: safeSec >= TAKEOFF_DURATION_SECONDS ? '自由巡航' : '无压起飞',
      flowMultiplier: 1,
      nextTierMinutes: 30,
      baseAether: 0,
      baseStardust: 0,
      baseObsidian: 0,
      bonusInsightShards: 0,
    };
  }

  // 30m 映射至有效曲线起点 5，45m 起精确对应 (elapsedMinutes - 30)
  const effectiveMins =
    elapsedMinutes < 45
      ? 5 + ((elapsedMinutes - 30) * 10) / 15
      : elapsedMinutes - 30;
  const coreMins = Math.min(effectiveMins, 120);
  const extraMins = Math.max(0, Math.min(effectiveMins, 240) - 120);
  const curve = Math.pow(coreMins, 1.42) + extraMins * 7.5;

  // 方案 B 单源专精：连续专注时长只产出「以太结晶」（提高单源转化系数），星尘与黑曜石分别来自顿悟/点亮/帆船与赏金/格挡杂念
  const baseAether = Math.max(4, Math.round(0.42 * curve));
  const baseStardust = 0;
  const baseObsidian = 0;
  const bonusInsightShards = 0;

  const flowMultiplier = Number(Math.pow(coreMins / 5, 0.42).toFixed(2));

  let tierIndex = 1;
  let tierLabel = '微光心流';
  let nextTierMinutes: number | null = 45;
  if (elapsedMinutes >= 120) {
    tierIndex = 5;
    tierLabel = '传奇心流';
    nextTierMinutes = null;
  } else if (elapsedMinutes >= 90) {
    tierIndex = 4;
    tierLabel = '星海忘我';
    nextTierMinutes = 120;
  } else if (elapsedMinutes >= 60) {
    tierIndex = 3;
    tierLabel = '深潜入定';
    nextTierMinutes = 90;
  } else if (elapsedMinutes >= 45) {
    tierIndex = 2;
    tierLabel = '稳定心流';
    nextTierMinutes = 60;
  }

  return {
    elapsedMinutes,
    qualified: true,
    tierIndex,
    tierLabel,
    flowMultiplier,
    nextTierMinutes,
    baseAether,
    baseStardust,
    baseObsidian,
    bonusInsightShards,
  };
}

/**
 * 计算探索者帆船返航奖品倍率（非线性专注曲线）：
 * - 专注时长因子：0分钟 = 0.65x，15分钟 ≈ 0.99x，30分钟 ≈ 1.51x，60分钟 ≈ 2.74x（最高 2.80x）；
 * - 习惯完成率因子（已完成习惯事件 / 全部习惯事件）：0% = 0.55x，50% = 1.025x，100% = 1.50x；
 * - 综合倍率 = 专注时长因子 × 习惯完成率因子（最高约 4.20x）。
 */
export function computeFleetVoyageMultiplier(
  focusSeconds: number,
  completionRatio: number,
): {
  readonly focusMinutes: number;
  readonly completionPercent: number;
  readonly focusFactor: number;
  readonly completionFactor: number;
  readonly multiplier: number;
} {
  const safeSec = Math.max(0, focusSeconds);
  const focusMinutes = safeSec / 60;
  const clampedRatio = Math.max(0, Math.min(1, completionRatio));
  const focusFactor =
    0.65 + Math.min(2.15, Math.pow(focusMinutes / 25, 1.28) * 0.68);
  const completionFactor = 0.55 + clampedRatio * 0.95;
  const multiplier = Number((focusFactor * completionFactor).toFixed(2));
  return {
    focusMinutes,
    completionPercent: Math.round(clampedRatio * 100),
    focusFactor: Number(focusFactor.toFixed(2)),
    completionFactor: Number(completionFactor.toFixed(2)),
    multiplier,
  };
}

function computeTodayMentalHabitCompletionRatio(
  habits: readonly CustomHabitItem[],
  todayStr: string,
): number {
  const mentalHabits = habits.filter((h) => h.category === 'mental');
  if (mentalHabits.length === 0) return 1;
  const doneCount = mentalHabits.filter((h) => h.lastCompletedDate === todayStr).length;
  return doneCount / mentalHabits.length;
}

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
      (!session.nodeId && !session.habitId && !session.bountyId && !session.isBlindMode) ||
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
  customHabits: readonly CustomHabitItem[],
  bounties: readonly CityBounty[] = [],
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
    const hasNode = typeof parsed?.nodeId === 'string' && parsed.nodeId.length > 0;
    const hasHabit = typeof parsed?.habitId === 'string' && parsed.habitId.length > 0;
    const hasBounty = typeof parsed?.bountyId === 'string' && parsed.bountyId.length > 0;
    const isBlindMode = parsed?.isBlindMode === true;
    if (
      !parsed ||
      (!hasNode && !hasHabit && !hasBounty && !isBlindMode) ||
      typeof parsed.startedAt !== 'string' ||
      (parsed.phase !== 'takeoff' && parsed.phase !== 'cruise')
    ) {
      window.localStorage.removeItem(ACTIVE_FOCUS_STORAGE_KEY);
      return null;
    }
    const startedMs = Date.parse(parsed.startedAt);
    const nowMs = Date.now();
    const targetValid = isBlindMode
      ? true
      : hasNode
        ? nodes.some((n) => n.id === parsed.nodeId && !n.isDeleted)
        : hasHabit
          ? customHabits.some((h) => h.id === parsed.habitId)
          : bounties.some((b) => b.id === parsed.bountyId && !b.isDeleted);
    if (
      Number.isNaN(startedMs) ||
      nowMs - startedMs > MAX_RESTORE_FOCUS_AGE_MS ||
      !targetValid
    ) {
      window.localStorage.removeItem(ACTIVE_FOCUS_STORAGE_KEY);
      return null;
    }
    const baseSession: FocusSession = {
      nodeId: hasNode ? parsed.nodeId! : null,
      bountyId: hasBounty ? parsed.bountyId! : null,
      habitId: hasHabit ? parsed.habitId! : null,
      isBlindMode,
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
    (!session.nodeId && !session.habitId && !session.bountyId && !session.isBlindMode) ||
    !session.startedAt ||
    (session.phase !== 'takeoff' && session.phase !== 'cruise')
  ) {
    return null;
  }
  return {
    nodeId: session.nodeId,
    bountyId: session.bountyId,
    habitId: session.habitId ?? null,
    isBlindMode: session.isBlindMode ?? false,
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
  customHabits: readonly CustomHabitItem[],
  bounties: readonly CityBounty[] = [],
  allowUnresolvedTarget = false,
): FocusSession {
  const isBlindMode = remote?.isBlindMode === true;
  if (
    !remote ||
    (!remote.nodeId && !remote.habitId && !remote.bountyId && !remote.anchorTitle && !isBlindMode) ||
    !remote.startedAt ||
    (remote.phase !== 'takeoff' && remote.phase !== 'cruise')
  ) {
    return INITIAL_FOCUS_SESSION;
  }
  const startedMs = Date.parse(remote.startedAt);
  const nowMs = Date.now();
  const targetValid = allowUnresolvedTarget || isBlindMode
    ? true
    : remote.nodeId
      ? nodes.some((n) => n.id === remote.nodeId && !n.isDeleted)
      : remote.habitId
        ? customHabits.some((h) => h.id === remote.habitId)
        : bounties.some((b) => b.id === remote.bountyId && !b.isDeleted);
  if (
    Number.isNaN(startedMs) ||
    nowMs - startedMs > MAX_RESTORE_FOCUS_AGE_MS ||
    !targetValid
  ) {
    return INITIAL_FOCUS_SESSION;
  }
  const syncedElapsed = computeFocusElapsedSeconds(remote, nowMs);
  return {
    nodeId: remote.nodeId ?? null,
    bountyId: remote.bountyId ?? null,
    habitId: remote.habitId ?? null,
    isBlindMode,
    anchorTitle: remote.anchorTitle || '',
    phase: syncedElapsed >= TAKEOFF_DURATION_SECONDS ? 'cruise' : 'takeoff',
    startedAt: remote.startedAt,
    elapsedSeconds: syncedElapsed,
    sessionDistractionsBlocked: Math.max(0, Math.floor(remote.sessionDistractionsBlocked ?? 0)),
    pendingBrainDumps: Array.isArray(remote.pendingBrainDumps) ? remote.pendingBrainDumps : [],
    pendingAhaNotes: Array.isArray(remote.pendingAhaNotes) ? remote.pendingAhaNotes : [],
  };
}

const DEFAULT_BOUNTY_GUILD_POS = { x: -6, y: -66 } as const;
const DEFAULT_BOUNTY_PLANNER_POS = { x: -74, y: -56 } as const;

/** 确保主岛始终存在预生成核心建筑（「星海船坞」「悬赏公会」「星历日程司」，兼容旧存档自动迁移） */
function ensurePrebuiltCoreBuildings(
  buildings: readonly HomelandBuilding[],
  userId: EntityId,
): readonly HomelandBuilding[] {
  const hasDock = buildings.some(
    (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_harbor_dock',
  );
  const hasGuild = buildings.some(
    (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_bounty_guild',
  );
  const hasPlanner = buildings.some(
    (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_bounty_planner',
  );
  if (hasDock && hasGuild && hasPlanner) {
    return buildings;
  }
  const nowIso = new Date().toISOString();
  const additions: HomelandBuilding[] = [];
  if (!hasDock) {
    additions.push({
      id: generateUUID(),
      userId,
      locationId: 'homeland',
      gridX: DEFAULT_HARBOR_DOCK_POS.x,
      gridY: DEFAULT_HARBOR_DOCK_POS.y,
      x: DEFAULT_HARBOR_DOCK_POS.x,
      y: DEFAULT_HARBOR_DOCK_POS.y,
      moduleType: 'wonder',
      moduleCode: 'wonder_harbor_dock',
      label: '星海船坞',
      rotation: 0,
      stackLevel: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    });
  }
  if (!hasGuild) {
    additions.push({
      id: generateUUID(),
      userId,
      locationId: 'homeland',
      gridX: DEFAULT_BOUNTY_GUILD_POS.x,
      gridY: DEFAULT_BOUNTY_GUILD_POS.y,
      x: DEFAULT_BOUNTY_GUILD_POS.x,
      y: DEFAULT_BOUNTY_GUILD_POS.y,
      moduleType: 'wonder',
      moduleCode: 'wonder_bounty_guild',
      label: '悬赏公会',
      rotation: 0,
      stackLevel: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    });
  }
  if (!hasPlanner) {
    additions.push({
      id: generateUUID(),
      userId,
      locationId: 'homeland',
      gridX: DEFAULT_BOUNTY_PLANNER_POS.x,
      gridY: DEFAULT_BOUNTY_PLANNER_POS.y,
      x: DEFAULT_BOUNTY_PLANNER_POS.x,
      y: DEFAULT_BOUNTY_PLANNER_POS.y,
      moduleType: 'wonder',
      moduleCode: 'wonder_bounty_planner',
      label: '星历日程司',
      rotation: 0,
      stackLevel: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    });
  }
  return [...buildings, ...additions];
}

/** 校验指定大陆是否已满足通关条件：至少存在 1 处节点，且该大陆所有章节已安放、所有节点已点亮、所有赏金已完成 */
function isContinentCleared(
  continentId: EntityId,
  state: Pick<WorldSnapshot, 'continents' | 'chapters' | 'nodes' | 'bounties'>,
): {
  readonly cleared: boolean;
  readonly totalFocusSeconds: number;
  readonly litNodeCount: number;
  readonly completedBountyCount: number;
} {
  const continent = state.continents.find((c) => c.id === continentId && !c.isDeleted);
  if (!continent) {
    return { cleared: false, totalFocusSeconds: 0, litNodeCount: 0, completedBountyCount: 0 };
  }
  const cChapters = state.chapters.filter((ch) => !ch.isDeleted && ch.continentId === continentId);
  const cNodes = state.nodes.filter((n) => !n.isDeleted && n.continentId === continentId);
  if (cNodes.length === 0) {
    return { cleared: false, totalFocusSeconds: 0, litNodeCount: 0, completedBountyCount: 0 };
  }
  const allChaptersPlaced = cChapters.every((ch) => Boolean(ch.placedNodeId));
  const allNodesLit = cNodes.every((n) => n.status === 'lit');

  const nodeIds = new Set(cNodes.map((n) => n.id));
  const chapterIds = new Set(cChapters.map((ch) => ch.id));
  const cBounties = state.bounties.filter(
    (b) =>
      !b.isDeleted &&
      getEffectiveBountyKind(b) === 'chapter_homework' &&
      (nodeIds.has(b.cityNodeId) || (Boolean(b.chapterId) && chapterIds.has(b.chapterId!))),
  );
  const allBountiesDone = cBounties.every((b) => b.status === 'completed');

  const totalFocusSeconds = cNodes.reduce((acc, n) => acc + n.totalFocusSeconds, 0);
  const litNodeCount = cNodes.filter((n) => n.status === 'lit').length;
  const completedBountyCount = cBounties.filter((b) => b.status === 'completed').length;

  return {
    cleared: allChaptersPlaced && allNodesLit && allBountiesDone,
    totalFocusSeconds,
    litNodeCount,
    completedBountyCount,
  };
}

function mergeDailyLedger(
  prevMap: Readonly<Record<string, DailyActivityRecord>> | undefined,
  dateStr: string,
  delta: {
    readonly aether?: number;
    readonly stardust?: number;
    readonly obsidian?: number;
    readonly insightShards?: number;
    readonly focusSeconds?: number;
    readonly focusSessions?: number;
    readonly litNode?: DailyLitNodeEntry;
    readonly completedBounty?: DailyCompletedBountyEntry;
    readonly completedHabit?: DailyCompletedHabitEntry;
    readonly removedHabitName?: string;
  },
): Readonly<Record<string, DailyActivityRecord>> {
  const existing: DailyActivityRecord = prevMap?.[dateStr] ?? {
    date: dateStr,
    earnedAether: 0,
    earnedStardust: 0,
    earnedObsidian: 0,
    earnedInsightShards: 0,
    focusSeconds: 0,
    focusSessionsCount: 0,
    litNodes: [],
    completedBounties: [],
    completedHabits: [],
  };

  let litNodes = existing.litNodes;
  if (delta.litNode && !litNodes.some((n) => n.id === delta.litNode!.id)) {
    litNodes = [...litNodes, delta.litNode];
  }

  let completedBounties = existing.completedBounties;
  if (
    delta.completedBounty &&
    !completedBounties.some((b) => b.id === delta.completedBounty!.id)
  ) {
    completedBounties = [...completedBounties, delta.completedBounty];
  }

  let completedHabits = existing.completedHabits;
  if (delta.removedHabitName) {
    completedHabits = completedHabits.filter((h) => h.name !== delta.removedHabitName);
  }
  if (
    delta.completedHabit &&
    !completedHabits.some(
      (h) =>
        h.name === delta.completedHabit!.name &&
        h.category === delta.completedHabit!.category,
    )
  ) {
    completedHabits = [...completedHabits, delta.completedHabit];
  }

  const nextEntry: DailyActivityRecord = {
    date: dateStr,
    earnedAether: existing.earnedAether + Math.max(0, Math.round(delta.aether ?? 0)),
    earnedStardust: existing.earnedStardust + Math.max(0, Math.round(delta.stardust ?? 0)),
    earnedObsidian: existing.earnedObsidian + Math.max(0, Math.round(delta.obsidian ?? 0)),
    earnedInsightShards:
      existing.earnedInsightShards + Math.max(0, Math.round(delta.insightShards ?? 0)),
    focusSeconds: existing.focusSeconds + Math.max(0, Math.round(delta.focusSeconds ?? 0)),
    focusSessionsCount:
      existing.focusSessionsCount + Math.max(0, Math.round(delta.focusSessions ?? 0)),
    litNodes,
    completedBounties,
    completedHabits,
  };

  const merged: Record<string, DailyActivityRecord> = {
    ...(prevMap ?? {}),
    [dateStr]: nextEntry,
  };
  // 仅保留最近 45 天单日档案，控制云端同步体积紧凑
  const keys = Object.keys(merged).sort();
  if (keys.length > 45) {
    for (const oldKey of keys.slice(0, keys.length - 45)) {
      delete merged[oldKey];
    }
  }
  return merged;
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
    clearedContinents: state.clearedContinents ?? [],
    citizens: state.citizens ?? [],
    studyCompanionId: state.studyCompanionId ?? null,
    granaryState: state.granaryState ?? DEFAULT_GRANARY_STATE,
    museumWings: state.museumWings ?? DEFAULT_MUSEUM_WINGS,
    museumExhibits: state.museumExhibits ?? [],
    timeCapsules: state.timeCapsules ?? [],
    milestoneMoments: state.milestoneMoments ?? [],
    inspirationExcerpts: state.inspirationExcerpts ?? [],
    scheduleTaskOrder: state.scheduleTaskOrder ?? {},
    dailyStatsByDate: state.dailyStatsByDate ?? {},
    lastActiveDate: state.lastActiveDate ?? null,
    lastDailySummaryDate: state.lastDailySummaryDate ?? null,
    lastObservatoryEchoDate: state.lastObservatoryEchoDate ?? null,
    aiSettings: state.aiSettings,
    dailyBriefingCache: state.dailyBriefingCache ?? null,
    residentChatHistories: state.residentChatHistories ?? {},
    smartReminders: state.smartReminders ?? [],
    activeFocusSession: normalizeFocusSessionForSync(state.focusSession),
    worldEditedAtMs: state.worldEditedAtMs,
    lastSyncedAt: state.lastSyncedAt,
  };
}

let isHydratingWorldSnapshot = false;
let passiveSystemMutationDepth = 0;
let lastTrackedMeaningfulHash = '';

/** 当前是否处于系统被动/自动状态演化（云端拉取、本地水合、后台农牧/建造/幸福度计时、居民 AI 自动接续等） */
export function isInPassiveSystemMutation(): boolean {
  return isHydratingWorldSnapshot || passiveSystemMutationDepth > 0;
}

/**
 * 将后台计时、离线补算、居民 AI 自动寻路/自动收割等系统被动演化包裹其中：
 * - 绝不推进用户操作时间戳 `worldEditedAtMs`；
 * - 绝不触发自动上云推送，彻底杜绝旧设备刚打开或闲置时用陈旧本地状态覆盖云端新版！
 */
export function withPassiveSystemMutation<T>(fn: () => T): T {
  passiveSystemMutationDepth += 1;
  try {
    return fn();
  } finally {
    passiveSystemMutationDepth = Math.max(0, passiveSystemMutationDepth - 1);
    if (passiveSystemMutationDepth === 0 && !isHydratingWorldSnapshot) {
      lastTrackedMeaningfulHash = computeMeaningfulWorldHash(
        pickSnapshot(useMockWorldStore.getState()),
      );
    }
  }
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
      selectionTapNonce: 0,
      movingBuildingId: null,
      movingNodeId: null,
      selectedCitizenIds: [],
      rtsBoxSelectMode: false,
      homelandDockMode: 'none',
      rtsCommandEvent: null,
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
      residentDialogueOpen: false,
      residentDialogueCitizenId: null,
      residentDialogueInitialAction: null,
      residentDialogueTargetBountyId: null,
      smartRemindersModalOpen: false,
      smartReminders: [],
      activeFunctionalBuildingId: null,
      plannerFocusBountyId: null,
      plannerReturnToGuild: false,
      pendingChapterToPlaceId: null,
      activeSpirits: [],
      latestFleetLoot: null,
      latestSpiritReward: null,
      latestRuinLoot: null,
      ruinFeedback: null,
      lastBuildFeedback: null,
      pendingDailySummaryDate: null,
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
          movingNodeId: null,
          selectedCitizenIds: [],
          rtsBoxSelectMode: false,
          homelandDockMode: 'none',
          rtsCommandEvent: null,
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
          movingNodeId: null,
          selectedCitizenIds: [],
          rtsBoxSelectMode: false,
          homelandDockMode: 'none',
          rtsCommandEvent: null,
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
          selectedCitizenIds: [],
          rtsBoxSelectMode: false,
          homelandDockMode: 'none',
          rtsCommandEvent: null,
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
        set((state) => ({
          selectedNodeId: nodeId,
          selectedBuildingId: null,
          inspectedEcology: null,
          inspectedTerrain: null,
          selectionTapNonce: nodeId ? state.selectionTapNonce + 1 : state.selectionTapNonce,
        }));
      },

      selectBuilding: (buildingId) => {
        set((state) => ({
          selectedBuildingId: buildingId,
          selectedLinkId: null,
          movingBuildingId:
            buildingId === state.movingBuildingId ? state.movingBuildingId : null,
          selectionTapNonce: buildingId ? state.selectionTapNonce + 1 : state.selectionTapNonce,
        }));
      },

      selectLink: (linkId) => {
        set((state) => ({
          selectedLinkId: linkId,
          selectedBuildingId: null,
          movingBuildingId: null,
          selectionTapNonce: linkId ? state.selectionTapNonce + 1 : state.selectionTapNonce,
        }));
      },

      clearHomelandSelection: () => {
        set({
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          movingBuildingId: null,
          selectedCitizenIds: [],
          rtsBoxSelectMode: false,
          homelandDockMode: 'none',
          rtsCommandEvent: null,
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

        const linkDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const linkCost = computeHomelandLinkCost(brush.moduleCode, linkDist);
        if (!canAffordCost(state.habitState.resources, linkCost)) {
          const reason = `资源不足：连接段按长度需消耗 ${formatResourceCostShort(linkCost)}`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const nowIso = new Date().toISOString();
        const newLink: HomelandLink = {
          id: generateUUID(),
          kind: brush.moduleType,
          fromId: anchor.id,
          toId: target.id,
          moduleCode: brush.moduleCode,
          lengthCost: linkCost,
          createdAt: nowIso,
        };

        set({
          homelandLinks: [...existingLinks, newLink],
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether - (linkCost.aether ?? 0),
              stardust: state.habitState.resources.stardust - (linkCost.stardust ?? 0),
              obsidian: state.habitState.resources.obsidian - (linkCost.obsidian ?? 0),
            },
            updatedAt: nowIso,
          },
          buildChainAnchorId: null,
          buildChainHasBuiltNew: false,
          activeBuildBrush: null,
          interactionMode: 'explore',
          selectedBuildingId: null,
          activeFunctionalBuildingId: null,
          selectedLinkId: null,
          lastBuildFeedback: `已连接至既有「${target.label ?? target.moduleCode}」（连接段消耗 ${formatResourceCostShort(linkCost)}）并结束本轮建造`,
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
        const nowIso = new Date().toISOString();
        const refund = target.lengthCost ?? {};
        const refundAether = refund.aether ?? 0;
        const refundStardust = refund.stardust ?? 0;
        const refundObsidian = refund.obsidian ?? 0;
        const hasRefund = refundAether > 0 || refundStardust > 0 || refundObsidian > 0;
        set({
          homelandLinks: existingLinks.filter((l) => l.id !== linkId),
          selectedLinkId: state.selectedLinkId === linkId ? null : state.selectedLinkId,
          habitState: hasRefund
            ? {
                ...state.habitState,
                resources: {
                  ...state.habitState.resources,
                  aether: state.habitState.resources.aether + refundAether,
                  stardust: state.habitState.resources.stardust + refundStardust,
                  obsidian: state.habitState.resources.obsidian + refundObsidian,
                },
                updatedAt: nowIso,
              }
            : state.habitState,
          lastBuildFeedback: hasRefund
            ? `已删除该段${target.kind === 'wall' ? '城墙' : '道路'}连接段，返还 ${formatResourceCostShort(refund)}`
            : `已删除该段${target.kind === 'wall' ? '城墙' : '道路'}连接段`,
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
          ...(brush
            ? {
                homelandDockMode: 'build' as const,
                selectedCitizenIds: [],
                rtsBoxSelectMode: false,
              }
            : {}),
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

      updateAiSettings: (patch) => {
        set((state) => {
          const prev: AiResidentSettings = state.aiSettings ?? {
            providerPreset: 'siliconflow',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: '',
            model: 'deepseek-ai/DeepSeek-V3',
            obsidianRepo: '',
            obsidianBranch: 'main',
            obsidianToken: '',
            obsidianApiBase: '',
            continentFolders: {},
          };
          return {
            aiSettings: {
              ...prev,
              ...patch,
              continentFolders: patch.continentFolders ?? prev.continentFolders ?? {},
              obsidianWriteFolders: patch.obsidianWriteFolders ?? prev.obsidianWriteFolders ?? [],
            },
            worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
          };
        });
      },

      setObsidianWriteFolders: (folders) => {
        const cleaned = Array.from(
          new Set(
            folders
              .map((f) => f.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
              .filter(
                (f) =>
                  f.length > 0 &&
                  !f.includes('..') &&
                  !f.startsWith('.git') &&
                  !f.startsWith('.obsidian'),
              ),
          ),
        );
        set((state) => {
          const prev: AiResidentSettings = state.aiSettings ?? {
            providerPreset: 'siliconflow',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: '',
            model: 'deepseek-ai/DeepSeek-V3',
            obsidianRepo: '',
            obsidianBranch: 'main',
            obsidianToken: '',
            obsidianApiBase: '',
            continentFolders: {},
            obsidianWriteFolders: [],
          };
          return {
            aiSettings: {
              ...prev,
              obsidianWriteFolders: cleaned,
            },
            worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
          };
        });
      },

      setContinentObsidianFolder: (continentId, folderPath) => {
        const trimmed = folderPath.trim().replace(/^\/+|\/+$/g, '');
        get().setContinentObsidianFolders(continentId, trimmed ? [trimmed] : []);
      },

      setContinentObsidianFolders: (continentId, folders) => {
        const cleaned = Array.from(
          new Set(
            folders
              .map((f) => f.trim().replace(/^\/+|\/+$/g, ''))
              .filter((f) => f.length > 0),
          ),
        );
        set((state) => {
          const prev: AiResidentSettings = state.aiSettings ?? {
            providerPreset: 'siliconflow',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: '',
            model: 'deepseek-ai/DeepSeek-V3',
            obsidianRepo: '',
            obsidianBranch: 'main',
            obsidianToken: '',
            obsidianApiBase: '',
            continentFolders: {},
          };
          const nextFolders: Record<EntityId, string | readonly string[]> = {
            ...(prev.continentFolders ?? {}),
          };
          if (cleaned.length === 0) {
            delete nextFolders[continentId];
          } else {
            nextFolders[continentId] = cleaned;
          }
          return {
            aiSettings: {
              ...prev,
              continentFolders: nextFolders,
            },
            worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
          };
        });
      },

      setDailyBriefingCache: (cache) => {
        set({ dailyBriefingCache: cache });
      },

      setResidentChatHistory: (citizenId, messages) => {
        if (!citizenId) return;
        const trimmed = messages.slice(-60);
        set((state) => ({
          residentChatHistories: {
            ...(state.residentChatHistories ?? {}),
            [citizenId]: trimmed,
          },
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        }));
      },

      clearResidentChatHistory: (citizenId) => {
        if (!citizenId) return;
        set((state) => {
          const next: Record<EntityId, readonly ResidentChatMessage[]> = {
            ...(state.residentChatHistories ?? {}),
          };
          delete next[citizenId];
          return {
            residentChatHistories: next,
            worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
          };
        });
      },

      markChatMessageActionApplied: (citizenId, messageId, actionKey) => {
        if (!citizenId || !messageId || !actionKey) return;
        set((state) => {
          const prevList = (state.residentChatHistories ?? {})[citizenId];
          if (!prevList) return state;
          let changed = false;
          const nextList = prevList.map((m) => {
            if (m.id !== messageId) return m;
            const prevKeys = m.appliedActionKeys ?? [];
            if (prevKeys.includes(actionKey)) return m;
            changed = true;
            return {
              ...m,
              appliedActionKeys: [...prevKeys, actionKey],
            };
          });
          if (!changed) return state;
          return {
            residentChatHistories: {
              ...(state.residentChatHistories ?? {}),
              [citizenId]: nextList,
            },
            worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
          };
        });
      },

      setSmartRemindersModalOpen: (open) => {
        set({ smartRemindersModalOpen: open });
      },

      addSmartReminder: (input) => {
        const nowIso = new Date().toISOString();
        const reminder: SmartReminder = {
          id: generateUUID(),
          title: input.title.trim() || '未命名提醒',
          note: input.note?.trim() || undefined,
          kind: input.kind,
          enabled: input.enabled ?? true,
          dailyTime: input.kind === 'daily' ? (input.dailyTime || '22:00') : undefined,
          repeatWeekdays:
            input.kind === 'daily' && input.repeatWeekdays && input.repeatWeekdays.length > 0
              ? Array.from(new Set(input.repeatWeekdays.filter((d) => d >= 0 && d <= 6))).sort()
              : undefined,
          deadlineAt: input.kind === 'deadline' ? input.deadlineAt : undefined,
          intervalHours:
            input.kind === 'deadline'
              ? Math.max(2, Math.min(72, Math.round(input.intervalHours ?? 12)))
              : undefined,
          eventStartAt: input.kind === 'event' ? input.eventStartAt : undefined,
          eventEndAt: input.kind === 'event' ? input.eventEndAt : undefined,
          leadMinutes:
            input.kind === 'event'
              ? (input.leadMinutes && input.leadMinutes.length > 0
                  ? Array.from(
                      new Set(
                        input.leadMinutes
                          .map((m) => Math.max(1, Math.min(1440, Math.round(m))))
                          .filter(Number.isFinite),
                      ),
                    ).sort((a, b) => b - a)
                  : [30, 10])
              : undefined,
          createdBy: input.createdBy ?? 'user',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        set((state) => ({
          smartReminders: [reminder, ...(state.smartReminders ?? [])],
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        }));
        return reminder;
      },

      updateSmartReminder: (id, patch) => {
        const state = get();
        const existing = (state.smartReminders ?? []).find((r) => r.id === id);
        if (!existing) return null;
        const nextKind = patch.kind ?? existing.kind;
        const updated: SmartReminder = {
          ...existing,
          ...patch,
          title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
          note: patch.note !== undefined ? patch.note.trim() || undefined : existing.note,
          kind: nextKind,
          dailyTime:
            nextKind === 'daily'
              ? (patch.dailyTime ?? existing.dailyTime ?? '22:00')
              : undefined,
          repeatWeekdays:
            nextKind === 'daily'
              ? (patch.repeatWeekdays !== undefined
                  ? patch.repeatWeekdays.length > 0
                    ? Array.from(new Set(patch.repeatWeekdays.filter((d) => d >= 0 && d <= 6))).sort()
                    : undefined
                  : existing.repeatWeekdays)
              : undefined,
          deadlineAt:
            nextKind === 'deadline'
              ? (patch.deadlineAt ?? existing.deadlineAt)
              : undefined,
          intervalHours:
            nextKind === 'deadline'
              ? Math.max(2, Math.min(72, Math.round(patch.intervalHours ?? existing.intervalHours ?? 12)))
              : undefined,
          eventStartAt:
            nextKind === 'event'
              ? (patch.eventStartAt ?? existing.eventStartAt)
              : undefined,
          eventEndAt:
            nextKind === 'event'
              ? (patch.eventEndAt !== undefined ? patch.eventEndAt : existing.eventEndAt)
              : undefined,
          leadMinutes:
            nextKind === 'event'
              ? (() => {
                  const raw = patch.leadMinutes ?? existing.leadMinutes ?? [30, 10];
                  return raw.length > 0
                    ? Array.from(
                        new Set(
                          raw
                            .map((m) => Math.max(1, Math.min(1440, Math.round(m))))
                            .filter(Number.isFinite),
                        ),
                      ).sort((a, b) => b - a)
                    : [30, 10];
                })()
              : undefined,
          updatedAt: new Date().toISOString(),
        };
        set((curr) => ({
          smartReminders: (curr.smartReminders ?? []).map((r) => (r.id === id ? updated : r)),
          worldEditedAtMs: Math.max(Date.now(), (curr.worldEditedAtMs ?? 0) + 1),
        }));
        return updated;
      },

      deleteSmartReminder: (id) => {
        const prev = get().smartReminders ?? [];
        if (!prev.some((r) => r.id === id)) return false;
        set((state) => ({
          smartReminders: (state.smartReminders ?? []).filter((r) => r.id !== id),
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        }));
        return true;
      },

      openResidentDialogue: (options) => {
        const state = get();
        const fallbackCitizenId =
          options?.citizenId ??
          state.studyCompanionId ??
          (state.citizens ?? [])[0]?.id ??
          null;
        set({
          residentDialogueOpen: true,
          residentDialogueCitizenId: fallbackCitizenId,
          residentDialogueInitialAction: options?.action ?? 'chat',
          residentDialogueTargetBountyId: options?.targetBountyId ?? null,
        });
      },

      closeResidentDialogue: () => {
        set({
          residentDialogueOpen: false,
          residentDialogueInitialAction: null,
          residentDialogueTargetBountyId: null,
        });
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

      clearRuinFeedback: () => {
        set({ ruinFeedback: null });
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

        // 为新建科目大陆极低概率生成古老遗迹宝箱
        const newRuins = generateRuinsForContinent(continentId, input.biomeType, 2);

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
        set((state) => {
          const removedNodeIds = new Set(
            state.nodes.filter((n) => n.continentId === continentId).map((n) => n.id),
          );
          const removedChapterIds = new Set(
            state.chapters.filter((ch) => ch.continentId === continentId).map((ch) => ch.id),
          );
          const focusOnDeleted = Boolean(
            state.focusSession.nodeId && removedNodeIds.has(state.focusSession.nodeId),
          );
          if (focusOnDeleted) {
            persistActiveFocusSession(null);
          }
          return {
            continents: state.continents.map((c) =>
              c.id === continentId ? { ...c, isDeleted: true, updatedAt: nowIso } : c,
            ),
            // 级联清理该大陆下的全部章节、城邦/灯塔/奇观节点、作业赏金、传送石碑、遗迹与通关记录，避免残留在天文台编年史中
            chapters: state.chapters.map((ch) =>
              ch.continentId === continentId
                ? { ...ch, isDeleted: true, updatedAt: nowIso }
                : ch,
            ),
            nodes: state.nodes.map((n) =>
              n.continentId === continentId
                ? { ...n, isDeleted: true, updatedAt: nowIso }
                : n,
            ),
            bounties: state.bounties.map((b) => {
              if (
                removedNodeIds.has(b.cityNodeId) ||
                (Boolean(b.chapterId) && removedChapterIds.has(b.chapterId!)) ||
                b.continentId === continentId
              ) {
                return { ...b, isDeleted: true, updatedAt: nowIso };
              }
              if (b.targetNodeIds && b.targetNodeIds.some((nid) => removedNodeIds.has(nid))) {
                return {
                  ...b,
                  targetNodeIds: b.targetNodeIds.filter((nid) => !removedNodeIds.has(nid)),
                  completedSubtaskNodeIds: (b.completedSubtaskNodeIds ?? []).filter(
                    (nid) => !removedNodeIds.has(nid),
                  ),
                  updatedAt: nowIso,
                };
              }
              return b;
            }),
            obelisks: state.obelisks.map((ob) =>
              removedNodeIds.has(ob.nodeAId) || removedNodeIds.has(ob.nodeBId)
                ? { ...ob, isDeleted: true, updatedAt: nowIso }
                : ob,
            ),
            ruins: state.ruins.filter((r) => r.continentId !== continentId),
            clearedContinents: (state.clearedContinents ?? []).filter(
              (cc) => cc.continentId !== continentId,
            ),
            selectedNodeId:
              state.selectedNodeId && removedNodeIds.has(state.selectedNodeId)
                ? null
                : state.selectedNodeId,
            focusSession: focusOnDeleted ? INITIAL_FOCUS_SESSION : state.focusSession,
            worldView:
              state.worldView.kind === 'continent' &&
              state.worldView.continentId === continentId
                ? { kind: 'overview' }
                : state.worldView,
          };
        });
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

        const currentShards = state.habitState.resources.insightShards ?? 0;
        if (currentShards < 1) {
          set({
            ruinFeedback:
              '开启大陆宝箱需消耗 1 枚「顿悟碎片」（每记录 1 条顿悟可获得 1 枚顿悟碎片）',
          });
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

        // 2. 根据主岛「东方蓝图藏经阁」当前高度（1层灯塔 / 2层城邦 / 3层奇观 / 4层跨大陆全卷+3%寻宝灵感）决定可掉落的文明图纸池
        const existingCodes = new Set(state.unlockedBlueprints.map((b) => b.moduleCode));
        const pavilionLevel = getMaxPavilionLevel(state.buildings);
        const maxTier = getPavilionUnlockTier(pavilionLevel);
        const luckBonus = pavilionLevel >= 4 ? 0.03 : 0;
        const styleCandidates = getCivBlueprintsForStyle(civStyle, maxTier).filter(
          (bp) => !existingCodes.has(bp.moduleCode),
        );
        let unlockedBpEntry:
          | {
              readonly moduleCode: string;
              readonly moduleType: HomelandBuilding['moduleType'];
              readonly name: string;
            }
          | null = null;

        if (styleCandidates.length > 0) {
          if (Math.random() < 0.08 + luckBonus) {
            const picked =
              styleCandidates[Math.floor(Math.random() * styleCandidates.length)]!;
            unlockedBpEntry = {
              moduleCode: picked.moduleCode,
              moduleType: picked.moduleType,
              name: picked.label,
            };
          }
        } else if (pavilionLevel >= 4) {
          const allUnowned = CIVILIZATION_BLUEPRINTS.filter(
            (bp) => !existingCodes.has(bp.moduleCode),
          );
          if (allUnowned.length > 0 && Math.random() < 0.05 + luckBonus) {
            const picked = allUnowned[Math.floor(Math.random() * allUnowned.length)]!;
            unlockedBpEntry = {
              moduleCode: picked.moduleCode,
              moduleType: picked.moduleType,
              name: picked.label,
            };
          }
        }

        const unlockedBlueprintName = unlockedBpEntry ? unlockedBpEntry.name : null;

        // 2.5 大陆遗迹宝箱 55% 概率额外发现稀有农牧种子 / 稀有牲畜 / 高级料理配方
        const agroRoll = rollRareAgroDiscovery(state.granaryState, state.buildings, 0.55, nowIso);

        const reward: RuinTreasureReward = {
          ruinId: ruin.id,
          ruinTitle: ruin.title,
          earnedAether,
          earnedStardust,
          earnedObsidian,
          relicName: `${newExhibit.iconSymbol} ${newExhibit.title}`,
          relicLore: agroRoll.discoveryLabel
            ? `${newExhibit.lore}（已入藏博物院）｜🎁 额外发现农牧珍品：${agroRoll.discoveryLabel}`
            : `${newExhibit.lore}（已自动入藏母港「拓荒博物院 · 大陆遗迹厅」）`,
          unlockedBlueprintName,
        };

        set({
          ruins: state.ruins.map((r) =>
            r.id === ruinId ? { ...r, opened: true, openedAt: nowIso } : r,
          ),
          granaryState: agroRoll.nextGranary,
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian + earnedObsidian,
              insightShards: Math.max(0, (state.habitState.resources.insightShards ?? 0) - 1),
            },
            updatedAt: nowIso,
          },
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, getLocalDateString(), {
            aether: earnedAether,
            stardust: earnedStardust,
            obsidian: earnedObsidian,
          }),
          ruinFeedback: null,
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
                rolledOverFromDates: undefined,
                lastVisitedAt: nowIso,
                updatedAt: nowIso,
              }
            : node,
        );

        const initialLit = workingNodes.find((n) => n.id === nodeId);
        if (!initialLit) {
          return null;
        }

        // 方案 B 单源专精：点亮灯塔/城邦/奇观只产出「灵感星尘」（以太由专注时长产出，黑曜石由赏金/格挡杂念产出）
        const baseAether = 0;
        const baseStardust = alreadyLit ? 0 : target.nodeType === 'wonder' ? 32 : 18;
        const earnedAether = applyGoldenBonus(baseAether, state.habitState);
        const earnedStardust = applyGoldenBonus(baseStardust, state.habitState);

        // 极低概率（10%）在首次点亮节点时于附近地貌发掘出 1 处隐藏宝箱遗迹（每座大陆未开启上限 2 处）
        let discoveredRuin: ContinentRuin | null = null;
        if (!alreadyLit) {
          const unopenedOnContinent = state.ruins.filter(
            (r) => r.continentId === target.continentId && !r.opened,
          ).length;
          if (unopenedOnContinent < 2 && Math.random() < 0.1) {
            const continent = state.continents.find(
              (c) => c.id === target.continentId && !c.isDeleted,
            );
            const angle = Math.random() * Math.PI * 2;
            const dist = 75 + Math.random() * 55;
            discoveredRuin = {
              id: generateUUID(),
              continentId: target.continentId,
              title: '星尘秘藏宝箱',
              biomeType: continent?.biomeType ?? 'emerald_plains',
              x: Math.round(target.x + Math.cos(angle) * dist),
              y: Math.round(target.y + Math.sin(angle) * dist),
              opened: false,
              openedAt: null,
            };
          }
        }

        // 若该节点是某些进行中学习计划（复习/学习/预习）的目标子任务，自动记录已完成该子任务
        const updatedBounties = state.bounties.map((b) => {
          if (
            b.isDeleted ||
            b.status !== 'active' ||
            getEffectiveBountyKind(b) !== 'study_plan' ||
            !b.targetNodeIds?.includes(nodeId)
          ) {
            return b;
          }
          const prevDone = b.completedSubtaskNodeIds ?? [];
          if (prevDone.includes(nodeId)) {
            return b;
          }
          return {
            ...b,
            completedSubtaskNodeIds: [...prevDone, nodeId],
            updatedAt: nowIso,
          };
        });

        const targetContinent = state.continents.find(
          (c) => c.id === target.continentId && !c.isDeleted,
        );
        const todayStr = getLocalDateString();

        set({
          nodes: workingNodes,
          bounties: updatedBounties,
          ruins: discoveredRuin ? [...state.ruins, discoveredRuin] : state.ruins,
          ruinFeedback: discoveredRuin
            ? '✦ 探索中意外发掘出一处稀有的大陆宝箱遗迹！（消耗 1 枚顿悟碎片可开启）'
            : state.ruinFeedback,
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian,
            },
            updatedAt: nowIso,
          },
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, todayStr, {
            aether: earnedAether,
            stardust: earnedStardust,
            litNode: !alreadyLit
              ? {
                  id: target.id,
                  nodeType: target.nodeType,
                  title: target.title,
                  continentName: targetContinent?.name ?? '未知大陆',
                }
              : undefined,
          }),
          chainDiscoveryEvent: null,
        });

        get().checkAndRecordContinentClear(target.continentId);

        return {
          litNode: initialLit,
          discoveredCities: [],
          earnedAether,
          earnedStardust,
        };
      },

      unlightNode: (nodeId) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target || target.status !== 'lit') {
          return null;
        }
        const nowIso = new Date().toISOString();
        const reverted: WorldNode = {
          ...target,
          status: 'misty',
          updatedAt: nowIso,
        };
        // 若该节点曾在学习计划子任务中被自动勾为已完成，同步撤回勾选状态
        const updatedBounties = state.bounties.map((b) => {
          if (
            b.isDeleted ||
            b.status !== 'active' ||
            getEffectiveBountyKind(b) !== 'study_plan' ||
            !b.completedSubtaskNodeIds?.includes(nodeId)
          ) {
            return b;
          }
          return {
            ...b,
            completedSubtaskNodeIds: b.completedSubtaskNodeIds.filter((id) => id !== nodeId),
            updatedAt: nowIso,
          };
        });
        set({
          nodes: state.nodes.map((n) => (n.id === nodeId ? reverted : n)),
          bounties: updatedBounties,
          lastBuildFeedback: `已取消点亮「${target.title}」，恢复为迷雾微明状态`,
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        });
        return reverted;
      },

      startMovingNode: (nodeId) => {
        const target = get().nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) return;
        set({
          movingNodeId: nodeId,
          selectedNodeId: nodeId,
          interactionMode: 'explore',
          obeliskLinkSourceId: null,
          pendingChapterToPlaceId: null,
          lastBuildFeedback: `正在移动「${target.title}」：点击当前大陆任意位置落位，或切换至其他大陆后点击放置`,
        });
      },

      cancelMovingNode: () => {
        set({ movingNodeId: null });
      },

      moveNode: (nodeId, x, y, targetContinentId) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          set({ movingNodeId: null });
          return null;
        }
        const nextContinentId = targetContinentId ?? target.continentId;
        const destContinent = state.continents.find(
          (c) => c.id === nextContinentId && !c.isDeleted,
        );
        if (!destContinent) {
          set({ movingNodeId: null });
          return null;
        }
        const switchedContinent = nextContinentId !== target.continentId;
        const nowIso = new Date().toISOString();
        const nextX = Math.round(x);
        const nextY = Math.round(y);
        const moved: WorldNode = {
          ...target,
          continentId: nextContinentId,
          x: nextX,
          y: nextY,
          updatedAt: nowIso,
        };
        // 若跨大陆迁移了绑定章节的城邦，同步更新章节及对应章节赏金的所属大陆，避免数据脱节
        const nextChapters =
          switchedContinent && target.chapterId
            ? state.chapters.map((ch) =>
                ch.id === target.chapterId
                  ? { ...ch, continentId: nextContinentId, updatedAt: nowIso }
                  : ch,
              )
            : state.chapters;
        const nextBounties = switchedContinent
          ? state.bounties.map((b) =>
              !b.isDeleted &&
              (b.cityNodeId === nodeId || (Boolean(target.chapterId) && b.chapterId === target.chapterId))
                ? { ...b, continentId: nextContinentId, updatedAt: nowIso }
                : b,
            )
          : state.bounties;

        set({
          nodes: state.nodes.map((n) => (n.id === nodeId ? moved : n)),
          chapters: nextChapters,
          bounties: nextBounties,
          movingNodeId: null,
          selectedNodeId: nodeId,
          lastBuildFeedback: switchedContinent
            ? `已将「${target.title}」迁至「${destContinent.name}」(${nextX}, ${nextY})`
            : `已将「${target.title}」移至新坐标 (${nextX}, ${nextY})`,
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        });
        return moved;
      },

      deleteNode: (nodeId) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          return false;
        }
        const nowIso = new Date().toISOString();
        set({
          nodes: state.nodes.map((n) =>
            n.id === nodeId ? { ...n, isDeleted: true, updatedAt: nowIso } : n,
          ),
          // 拆除节点时自动移除相连的双生传送石碑
          obelisks: state.obelisks.map((o) =>
            !o.isDeleted && (o.nodeAId === nodeId || o.nodeBId === nodeId)
              ? { ...o, isDeleted: true }
              : o,
          ),
          // 若拆除的是章节安放的城邦，将对应章节恢复为「待安放」状态（不删章节，随时可重新安放）
          chapters: target.chapterId
            ? state.chapters.map((ch) =>
                ch.id === target.chapterId
                  ? { ...ch, placedNodeId: null, updatedAt: nowIso }
                  : ch,
              )
            : state.chapters,
          selectedNodeId: state.selectedNodeId === nodeId ? null : state.selectedNodeId,
          movingNodeId: state.movingNodeId === nodeId ? null : state.movingNodeId,
          inspectedEcology:
            state.inspectedEcology?.nodeId === nodeId ? null : state.inspectedEcology,
          lastBuildFeedback: `已拆除「${target.title}」`,
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        });
        return true;
      },

      checkAndRecordContinentClear: (continentId) => {
        const state = get();
        const continent = state.continents.find(
          (c) => c.id === continentId && !c.isDeleted,
        );
        if (!continent) {
          return null;
        }
        const existingCleared = state.clearedContinents ?? [];
        const alreadyCleared = existingCleared.find((cc) => cc.continentId === continentId);
        const evalResult = isContinentCleared(continentId, state);
        if (!evalResult.cleared) {
          return alreadyCleared ?? null;
        }
        if (alreadyCleared) {
          return alreadyCleared;
        }

        const nowIso = new Date().toISOString();
        const record: ClearedContinentRecord = {
          continentId: continent.id,
          continentName: continent.name,
          civilizationStyle: continent.civilizationStyle,
          biomeType: continent.biomeType,
          clearedAt: nowIso,
          totalFocusSeconds: evalResult.totalFocusSeconds,
          litNodeCount: evalResult.litNodeCount,
          completedBountyCount: evalResult.completedBountyCount,
        };

        const monumentDef = getMonumentBlueprintForStyle(continent.civilizationStyle);
        const hasMonumentBp =
          monumentDef &&
          state.unlockedBlueprints.some((bp) => bp.moduleCode === monumentDef.moduleCode);

        set({
          clearedContinents: [record, ...existingCleared],
          unlockedBlueprints:
            monumentDef && !hasMonumentBp
              ? [
                  ...state.unlockedBlueprints,
                  {
                    id: generateUUID(),
                    userId: state.userId,
                    moduleCode: monumentDef.moduleCode,
                    moduleType: monumentDef.moduleType,
                    name: monumentDef.label,
                    unlockedVia: 'continent_clear',
                    unlockedAt: nowIso,
                  },
                ]
              : state.unlockedBlueprints,
          lastBuildFeedback: monumentDef
            ? `🎉 恭喜通关「${continent.name}」大陆！已免费解锁「${monumentDef.label}」，可前往母港免费建造！`
            : `🎉 恭喜通关「${continent.name}」大陆！`,
        });

        return record;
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
              insightShards: (state.habitState.resources.insightShards ?? 0) + 1,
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
        if (def?.isPrebuiltCore) {
          const existingCore = state.buildings.find(
            (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === brush.moduleCode,
          );
          if (existingCore) {
            const reason = `主岛已建有「${def.label}」，点击选中后使用「移动位置」即可调整其海岸停泊点`;
            set({ selectedBuildingId: existingCore.id, lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }
        if (def && !isBlueprintUnlocked(def, state.unlockedBlueprints, state.clearedContinents)) {
          const styleLabel = def.requiredCivStyle
            ? CIVILIZATION_STYLE_META[def.requiredCivStyle].label
            : '对应风格';
          const reason = def.isMonument
            ? `尚未解锁「${def.label}」，通关任意一座「${styleLabel}」大陆后即可免费建造！`
            : `尚未获得「${def.label}」图纸，请提升藏经阁高度并前往「${styleLabel}」大陆探索解锁！`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        // 严格藏经阁层数门控：藏经阁只有几层，就只能建造对应层数内的文明图纸建筑
        if (def?.requiredCivStyle && !def.isMonument) {
          const pavilionLevel = getMaxPavilionLevel(state.buildings);
          const reqLvl = def.requiredPavilionLevel ?? 1;
          if (pavilionLevel < reqLvl) {
            const reason = `「${def.label}」需将「东方蓝图藏经阁」加盖至第 ${reqLvl} 层才可建造（当前 ${pavilionLevel} 层）`;
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }
        if (def?.isGrandProject) {
          const existingGrand = state.buildings.find(
            (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === brush.moduleCode,
          );
          if (existingGrand) {
            const reason = `主岛已奠基一座「${def.label}」，点击它即可查看并投入下一阶段工程！`;
            set({ selectedBuildingId: existingGrand.id, lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }
        const nodeCost = def?.cost ?? { aether: 6 };

        const rx = Math.round(worldX);
        const ry = Math.round(worldY);
        const homelandBuildings = state.buildings.filter(
          (b) => !b.isDeleted && b.locationId === 'homeland',
        );

        // 0. 链式建造吸附：若点击落在既有同类城墙（44×44 包围盒）或道路节点（24px 内）上，
        // 直接转交 handleChainNodeClick（起笔 / 切换起点 / 收口连接并终止本轮建造；连接段按长度付费）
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

        const chainAnchor =
          isChainable && state.buildChainAnchorId
            ? homelandBuildings.find(
                (b) =>
                  b.id === state.buildChainAnchorId &&
                  b.moduleType === brush.moduleType,
              ) ?? null
            : null;

        // 道路/城墙若存在链式起点，按连接段长度额外计费
        const chainLinkCost: Readonly<Partial<ResourceInventory>> | null = chainAnchor
          ? (() => {
              const ap = getBuildingWorldPosition(chainAnchor);
              const dist = Math.hypot(rx - ap.x, ry - ap.y);
              return computeHomelandLinkCost(brush.moduleCode, dist);
            })()
          : null;
        const totalCost = chainLinkCost
          ? mergeResourceCosts(nodeCost, chainLinkCost)
          : nodeCost;

        if (!canAffordCost(state.habitState.resources, totalCost)) {
          const reason = chainLinkCost
            ? `资源不足：需 ${formatResourceCostShort(totalCost)}（节点 ${formatResourceCostShort(nodeCost)} + 连接段 ${formatResourceCostShort(chainLinkCost)}）`
            : `资源不足（需 ${formatResourceCostShort(nodeCost)}），前往大陆探索点亮灯塔或收割星辉灵兽获取更多材料`;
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

        // 2. 检查地形：星海船坞须位于海陆衔接处；道路/光轨允许向浅海延伸；其余建筑需落在主岛陆地
        if (def?.requiresCoastline) {
          if (!sampleHomelandCoastline(rx, ry).isCoastline) {
            const reason = `「${def.label}」需放置在主岛任意海陆衔接处（海岸浅滩边缘）`;
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        } else {
          const terrainSample = sampleHomelandTerrain(rx, ry);
          const minElev = brush.moduleType === 'road' ? -0.14 : 0.01;
          if (terrainSample.elevation < minElev) {
            const reason = '这里是深海水域，请将建筑落在主岛陆地或浅滩海岸';
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }

        const nowIso = new Date().toISOString();
        const existingLinks = state.homelandLinks ?? [];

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

        const nextResources: ResourceInventory = {
          ...state.habitState.resources,
          aether: state.habitState.resources.aether - (totalCost.aether ?? 0),
          stardust: state.habitState.resources.stardust - (totalCost.stardust ?? 0),
          obsidian: state.habitState.resources.obsidian - (totalCost.obsidian ?? 0),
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

        // 若建造大陆通关纪念碑，自动绑定一座对应文明风格的已通关大陆记录（优先绑定尚未立碑的大陆）
        let monumentContinentId: EntityId | undefined;
        let monumentInscription: string | undefined;
        if (def?.isMonument && def.requiredCivStyle) {
          const matchingCleared = (state.clearedContinents ?? []).filter(
            (cc) => cc.civilizationStyle === def.requiredCivStyle,
          );
          const alreadyPlacedIds = new Set(
            homelandBuildings
              .filter((b) => Boolean(b.monumentContinentId))
              .map((b) => b.monumentContinentId!),
          );
          const chosen =
            matchingCleared.find((cc) => !alreadyPlacedIds.has(cc.continentId)) ??
            matchingCleared[0];
          if (chosen) {
            monumentContinentId = chosen.continentId;
            monumentInscription = `于 ${chosen.clearedAt.slice(0, 10)} 通关「${chosen.continentName}」大陆`;
          }
        }

        const defaultBuildDuration = getDefaultConstructionDurationSec(def);
        const isGrandProject = Boolean(def?.isGrandProject);
        const grandStageTotal = def?.grandProjectStages?.length ?? 6;
        const startsUnderConstruction = isGrandProject || defaultBuildDuration > 0;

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
          constructionProgress: startsUnderConstruction ? 0 : 100,
          constructionDurationSec: startsUnderConstruction ? defaultBuildDuration : undefined,
          projectStage: isGrandProject ? 0 : undefined,
          projectTotalStages: isGrandProject ? grandStageTotal : undefined,
          projectStageFunded: isGrandProject ? true : undefined,
          cropGrowth: def?.isFarmland ? 0 : undefined,
          plantedCropId: def?.isFarmland ? null : undefined,
          autoReplant: def?.isFarmland ? false : undefined,
          totalHarvests: def?.isFarmland ? 0 : undefined,
          customInscription: monumentInscription,
          monumentContinentId,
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
                moduleCode: brush.moduleCode,
                lengthCost: chainLinkCost ?? undefined,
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
            ? `已新建「${brush.label}」并铺设连接段（共消耗 ${formatResourceCostShort(totalCost)}，含长度费）`
            : isChainable
              ? `已落成「${brush.label}」起点（继续点击空地即可按长度铺设连接段）`
              : isGrandProject
                ? `已奠基大型工程「${brush.label}」第 1/${grandStageTotal} 阶段工地！营造工匠将自动前往施工，也可点选/框选居民指派加速。`
                : startsUnderConstruction
                  ? `已放置「${brush.label}」施工工地！营造工匠将自动前来建造，也可点选/框选居民指派加速。`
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

        const targetDef = getBlueprintDef(target.moduleCode);
        const fogScale = targetDef?.requiresCoastline ? 1.12 : 0.96;
        const unlockedZones = getHomelandExpansionZones(
          state.habitState.islandExpansionCount,
        );
        const isInUnlockedFog =
          unlockedZones.some(
            (z) => Math.hypot(rx - z.x, ry - z.y) <= z.radius * fogScale,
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

        if (targetDef?.requiresCoastline) {
          if (!sampleHomelandCoastline(rx, ry).isCoastline) {
            const reason = `「${target.label ?? targetDef.label}」必须移动至主岛任意海陆衔接处（海岸线边缘）`;
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        } else {
          const terrainSample = sampleHomelandTerrain(rx, ry);
          const minElev = target.moduleType === 'road' ? -0.14 : 0.01;
          if (terrainSample.elevation < minElev) {
            const reason = '目标是深海水域，请将建筑移动至主岛陆地';
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
        }

        const nowIso = new Date().toISOString();
        const nextEditedAtMs = Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1);
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, x: rx, y: ry, gridX: rx, gridY: ry, updatedAt: nowIso }
              : b,
          ),
          worldEditedAtMs: nextEditedAtMs,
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
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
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
        const nextEditedAtMs = Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1);
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, stackLevel: b.stackLevel + 1, updatedAt: nowIso }
              : b,
          ),
          worldEditedAtMs: nextEditedAtMs,
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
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
        const nextEditedAtMs = Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1);
        const refundAether = def.cost.aether ?? 0;
        const refundStardust = def.cost.stardust ?? 0;
        const refundObsidian = def.cost.obsidian ?? 0;

        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, stackLevel: Math.max(1, b.stackLevel - 1), updatedAt: nowIso }
              : b,
          ),
          worldEditedAtMs: nextEditedAtMs,
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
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
        const def = getBlueprintDef(target.moduleCode);
        if (def?.isPrebuiltCore) {
          set({
            lastBuildFeedback: `「${target.label ?? def.label}」为主岛预生成核心建筑，可自由移动至任意海陆衔接处，不可拆除`,
          });
          return;
        }
        const nowIso = new Date().toISOString();
        const layers = Math.max(1, target.stackLevel);
        const existingLinks = state.homelandLinks ?? [];
        const removedLinks = existingLinks.filter(
          (l) => l.fromId === buildingId || l.toId === buildingId,
        );
        const remainingLinks = existingLinks.filter(
          (l) => l.fromId !== buildingId && l.toId !== buildingId,
        );

        let refundAether = (def?.cost.aether ?? 0) * layers;
        let refundStardust = (def?.cost.stardust ?? 0) * layers;
        let refundObsidian = (def?.cost.obsidian ?? 0) * layers;
        for (const link of removedLinks) {
          refundAether += link.lengthCost?.aether ?? 0;
          refundStardust += link.lengthCost?.stardust ?? 0;
          refundObsidian += link.lengthCost?.obsidian ?? 0;
        }

        const refundParts: string[] = [];
        if (refundAether > 0) refundParts.push(`+${refundAether} 以太`);
        if (refundStardust > 0) refundParts.push(`+${refundStardust} 星尘`);
        if (refundObsidian > 0) refundParts.push(`+${refundObsidian} 黑曜石`);

        const removedSelectedLink =
          state.selectedLinkId &&
          !remainingLinks.some((l) => l.id === state.selectedLinkId);

        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId ? { ...b, isDeleted: true, updatedAt: nowIso } : b,
          ),
          citizens: (state.citizens ?? []).map((c) =>
            c.assignedFarmId === buildingId || c.assignedBuildId === buildingId
              ? {
                  ...c,
                  ...(c.assignedFarmId === buildingId ? { assignedFarmId: null } : {}),
                  ...(c.assignedBuildId === buildingId ? { assignedBuildId: null } : {}),
                }
              : c,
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
              ...state.habitState.resources,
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
        const bountyKind: BountyKind = input.bountyKind ?? 'chapter_homework';
        const difficulty: BountyDifficulty = input.difficulty ?? 'medium';
        const diffReward = BOUNTY_DIFFICULTY_META[difficulty].reward;
        const targetNodeIds =
          bountyKind === 'study_plan' && input.targetNodeIds
            ? Array.from(new Set(input.targetNodeIds.filter(Boolean)))
            : undefined;
        const cleanedCustomSubtasks = input.customSubtasks
          ? input.customSubtasks
              .map((s) => ({
                id: s.id || generateUUID(),
                title: s.title.trim(),
                completed: Boolean(s.completed),
              }))
              .filter((s) => s.title.length > 0)
          : undefined;
        const customSubtasks =
          cleanedCustomSubtasks && cleanedCustomSubtasks.length > 0
            ? cleanedCustomSubtasks
            : undefined;
        const bounty: CityBounty = {
          id: generateUUID(),
          userId: get().userId,
          bountyKind,
          studySubKind: bountyKind === 'study_plan' ? (input.studySubKind ?? 'study') : undefined,
          continentId: input.continentId ?? null,
          cityNodeId: bountyKind === 'chapter_homework' ? (input.cityNodeId ?? '') : '',
          chapterId: bountyKind === 'chapter_homework' ? (input.chapterId ?? null) : null,
          targetNodeIds,
          completedSubtaskNodeIds: bountyKind === 'study_plan' ? [] : undefined,
          customSubtasks,
          title: input.title.trim(),
          description: input.description?.trim() || undefined,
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
        const nextKind: BountyKind = patch.bountyKind ?? getEffectiveBountyKind(target);
        const nextDifficulty = patch.difficulty ?? target.difficulty ?? 'medium';
        const nextTargetNodeIds =
          nextKind === 'study_plan'
            ? patch.targetNodeIds !== undefined
              ? Array.from(new Set(patch.targetNodeIds.filter(Boolean)))
              : target.targetNodeIds
            : undefined;
        const nextCompletedIds =
          nextKind === 'study_plan'
            ? (target.completedSubtaskNodeIds ?? []).filter((id) =>
                nextTargetNodeIds ? nextTargetNodeIds.includes(id) : true,
              )
            : undefined;
        const nextCustomSubtasks =
          patch.customSubtasks !== undefined
            ? patch.customSubtasks
                .map((s) => ({
                  id: s.id || generateUUID(),
                  title: s.title.trim(),
                  completed: Boolean(s.completed),
                }))
                .filter((s) => s.title.length > 0)
            : target.customSubtasks;
        const nextDeadline = patch.deadline !== undefined ? patch.deadline : target.deadline;
        const nextDeadlineYmd = getBountyDeadlineYmd(nextDeadline);
        const trimmedScheduledDates = target.scheduledDates
          ? target.scheduledDates.filter((d) => !nextDeadlineYmd || d <= nextDeadlineYmd)
          : undefined;
        const nowIso = new Date().toISOString();
        const updated: CityBounty = {
          ...target,
          bountyKind: nextKind,
          studySubKind:
            nextKind === 'study_plan'
              ? (patch.studySubKind ?? target.studySubKind ?? 'study')
              : undefined,
          continentId:
            patch.continentId !== undefined ? patch.continentId : (target.continentId ?? null),
          cityNodeId:
            nextKind === 'chapter_homework'
              ? (patch.cityNodeId !== undefined ? patch.cityNodeId : target.cityNodeId)
              : '',
          chapterId:
            nextKind === 'chapter_homework'
              ? (patch.chapterId !== undefined ? patch.chapterId : (target.chapterId ?? null))
              : null,
          targetNodeIds: nextTargetNodeIds,
          completedSubtaskNodeIds: nextCompletedIds,
          customSubtasks:
            nextCustomSubtasks && nextCustomSubtasks.length > 0 ? nextCustomSubtasks : undefined,
          scheduledDates:
            trimmedScheduledDates && trimmedScheduledDates.length > 0
              ? trimmedScheduledDates
              : undefined,
          title: nextTitle,
          description:
            patch.description !== undefined
              ? patch.description.trim() || undefined
              : target.description,
          deadline: nextDeadline,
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

      toggleStudyPlanSubtask: (bountyId, nodeId) => {
        const state = get();
        const target = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!target || getEffectiveBountyKind(target) !== 'study_plan') {
          return;
        }
        const currIds = target.completedSubtaskNodeIds ?? [];
        const hasIt = currIds.includes(nodeId);
        const nextIds = hasIt ? currIds.filter((id) => id !== nodeId) : [...currIds, nodeId];
        const nowIso = new Date().toISOString();
        set({
          bounties: state.bounties.map((b) =>
            b.id === bountyId
              ? { ...b, completedSubtaskNodeIds: nextIds, updatedAt: nowIso }
              : b,
          ),
        });
      },

      toggleCustomBountySubtask: (bountyId, subtaskId) => {
        const state = get();
        const target = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!target || !target.customSubtasks || target.customSubtasks.length === 0) {
          return;
        }
        const nowIso = new Date().toISOString();
        set({
          bounties: state.bounties.map((b) =>
            b.id === bountyId
              ? {
                  ...b,
                  customSubtasks: (b.customSubtasks ?? []).map((sub) =>
                    sub.id === subtaskId ? { ...sub, completed: !sub.completed } : sub,
                  ),
                  updatedAt: nowIso,
                }
              : b,
          ),
        });
      },

      toggleBountyScheduledDate: (bountyId, dateYmd) => {
        const state = get();
        const target = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!target) {
          return;
        }
        const todayYmd = getLocalDateString();
        const current = target.scheduledDates ?? [];
        const already = current.includes(dateYmd);
        // 新增排期日期时严格校验：只允许在 [今日, 截止日]（均包含）区间内选择
        if (!already && !isDateSchedulableForBounty(target, dateYmd, todayYmd)) {
          return;
        }
        const nextDates = already
          ? current.filter((d) => d !== dateYmd)
          : Array.from(new Set([...current, dateYmd])).sort();
        const nowIso = new Date().toISOString();
        set({
          bounties: state.bounties.map((b) =>
            b.id === bountyId
              ? {
                  ...b,
                  scheduledDates: nextDates.length > 0 ? nextDates : undefined,
                  rolledOverFromDates: undefined,
                  updatedAt: nowIso,
                }
              : b,
          ),
        });
      },

      setBountyScheduledDates: (bountyId, dates) => {
        const state = get();
        const target = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!target) {
          return;
        }
        const todayYmd = getLocalDateString();
        const existingSet = new Set(target.scheduledDates ?? []);
        const valid = Array.from(
          new Set(
            dates.filter(
              (d) =>
                isDateSchedulableForBounty(target, d, todayYmd) ||
                (existingSet.has(d) && d < todayYmd),
            ),
          ),
        ).sort();
        const nowIso = new Date().toISOString();
        set({
          bounties: state.bounties.map((b) =>
            b.id === bountyId
              ? {
                  ...b,
                  scheduledDates: valid.length > 0 ? valid : undefined,
                  rolledOverFromDates: undefined,
                  updatedAt: nowIso,
                }
              : b,
          ),
        });
      },

      toggleNodeScheduledDate: (nodeId, dateYmd) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target || !isValidYmdString(dateYmd)) {
          return;
        }
        const todayYmd = getLocalDateString();
        const current = target.scheduledDates ?? [];
        const already = current.includes(dateYmd);
        if (!already && dateYmd < todayYmd) {
          return;
        }
        const nextDates = already
          ? current.filter((d) => d !== dateYmd)
          : Array.from(new Set([...current, dateYmd])).sort();
        const nowIso = new Date().toISOString();
        set({
          nodes: state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  scheduledDates: nextDates.length > 0 ? nextDates : undefined,
                  rolledOverFromDates: undefined,
                  updatedAt: nowIso,
                }
              : n,
          ),
        });
      },

      setNodeScheduledDates: (nodeId, dates) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          return;
        }
        const todayYmd = getLocalDateString();
        const existingSet = new Set(target.scheduledDates ?? []);
        const valid = Array.from(
          new Set(
            dates.filter(
              (d) => isValidYmdString(d) && (d >= todayYmd || existingSet.has(d)),
            ),
          ),
        ).sort();
        const nowIso = new Date().toISOString();
        set({
          nodes: state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  scheduledDates: valid.length > 0 ? valid : undefined,
                  rolledOverFromDates: undefined,
                  updatedAt: nowIso,
                }
              : n,
          ),
        });
      },

      completeScheduledNode: (nodeId) => {
        const state = get();
        const target = state.nodes.find((n) => n.id === nodeId && !n.isDeleted);
        if (!target) {
          return null;
        }
        const wasLit = target.status === 'lit';
        const res = get().lightNode(nodeId);
        if (res) {
          const typeLabel =
            target.nodeType === 'wonder'
              ? '奇观'
              : target.nodeType === 'city'
                ? '城邦'
                : '灯塔';
          set({
            lastBuildFeedback: wasLit
              ? `✨ 已完成${typeLabel}「${target.title}」的排期复习！`
              : `✨ 已完成排期并点亮${typeLabel}「${target.title}」，获得 +${res.earnedStardust} 灵感星尘！`,
          });
        }
        return res;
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

        const todayStr = getLocalDateString();
        set({
          bounties: state.bounties.map((b) => (b.id === bountyId ? completed : b)),
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, todayStr, {
            completedBounty: {
              id: target.id,
              title: target.title,
              difficulty: target.difficulty ?? 'medium',
            },
          }),
        });

        return completed;
      },

      completeAndClaimBounty: (bountyId) => {
        const state = get();
        const target = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!target || (target.status === 'completed' && target.lootClaimed)) {
          return null;
        }
        const nowIso = new Date().toISOString();
        const diffMeta = BOUNTY_DIFFICULTY_META[target.difficulty ?? 'medium'];
        const reward = target.rewardPreview ?? diffMeta.reward;
        const earnedAether = applyGoldenBonus(reward.aether ?? diffMeta.reward.aether, state.habitState);
        const earnedStardust = applyGoldenBonus(
          reward.stardust ?? diffMeta.reward.stardust,
          state.habitState,
        );
        const earnedObsidian = applyGoldenBonus(
          reward.obsidian ?? diffMeta.reward.obsidian,
          state.habitState,
        );

        // 根据关联大陆或藏经阁等级概率掉落稀有文明图纸
        const existingCodes = new Set(state.unlockedBlueprints.map((bp) => bp.moduleCode));
        const targetContinent = target.continentId
          ? state.continents.find((c) => c.id === target.continentId && !c.isDeleted) ?? null
          : null;
        const pavilionLevel = getMaxPavilionLevel(state.buildings);
        const maxTier = getPavilionUnlockTier(pavilionLevel);
        const luckBonus = pavilionLevel >= 4 ? 0.03 : 0;
        const styleCandidates = targetContinent
          ? getCivBlueprintsForStyle(targetContinent.civilizationStyle, maxTier).filter(
              (bp) => !existingCodes.has(bp.moduleCode),
            )
          : [];
        const fallbackAll =
          maxTier >= 1
            ? CIVILIZATION_BLUEPRINTS.filter(
                (bp) =>
                  !existingCodes.has(bp.moduleCode) &&
                  (bp.requiredPavilionLevel ?? 1) <= pavilionLevel,
              )
            : [];
        const pool = styleCandidates.length > 0 ? styleCandidates : fallbackAll;
        const pickedDef =
          pool.length > 0 ? (pool[Math.floor(Math.random() * pool.length)] ?? null) : null;
        const bpChance =
          (target.difficulty === 'epic'
            ? 0.18
            : target.difficulty === 'hard'
              ? 0.12
              : target.difficulty === 'easy'
                ? 0.05
                : 0.08) + luckBonus;
        const rolledBlueprint =
          pickedDef && Math.random() < bpChance
            ? {
                moduleCode: pickedDef.moduleCode,
                moduleType: pickedDef.moduleType,
                name: pickedDef.label,
              }
            : null;

        const todayStr = getLocalDateString();
        set((curr) => ({
          bounties: curr.bounties.map((b) =>
            b.id === bountyId
              ? {
                  ...b,
                  status: 'completed',
                  lootClaimed: true,
                  rolledOverFromDates: undefined,
                  completedSubtaskNodeIds:
                    getEffectiveBountyKind(b) === 'study_plan' && b.targetNodeIds
                      ? [...b.targetNodeIds]
                      : b.completedSubtaskNodeIds,
                  customSubtasks: b.customSubtasks
                    ? b.customSubtasks.map((sub) => ({ ...sub, completed: true }))
                    : undefined,
                  updatedAt: nowIso,
                }
              : b,
          ),
          habitState: {
            ...curr.habitState,
            resources: {
              ...curr.habitState.resources,
              aether: curr.habitState.resources.aether + earnedAether,
              stardust: curr.habitState.resources.stardust + earnedStardust,
              obsidian: curr.habitState.resources.obsidian + earnedObsidian,
            },
            updatedAt: nowIso,
          },
          dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
            aether: earnedAether,
            stardust: earnedStardust,
            obsidian: earnedObsidian,
            completedBounty: {
              id: target.id,
              title: target.title,
              difficulty: target.difficulty ?? 'medium',
            },
          }),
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
          lastBuildFeedback: rolledBlueprint
            ? `悬赏「${target.title}」完成！获得 ${formatResourceCostShort({ aether: earnedAether, stardust: earnedStardust, obsidian: earnedObsidian })}，并解锁稀有图纸「${rolledBlueprint.name}」！`
            : `悬赏「${target.title}」完成！获得 ${formatResourceCostShort({ aether: earnedAether, stardust: earnedStardust, obsidian: earnedObsidian })}`,
        }));

        if (targetContinent) {
          get().checkAndRecordContinentClear(targetContinent.id);
        }

        return {
          ok: true,
          earnedAether,
          earnedStardust,
          earnedObsidian,
          unlockedBlueprintName: rolledBlueprint?.name ?? null,
        };
      },

      openBountyGuild: () => {
        const state = get();
        let guild = state.buildings.find(
          (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_bounty_guild',
        );
        if (!guild) {
          const patched = ensurePrebuiltCoreBuildings(state.buildings, state.userId);
          guild = patched.find(
            (b) =>
              !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_bounty_guild',
          );
          if (patched !== state.buildings) {
            set({ buildings: patched });
          }
        }
        if (guild) {
          set({
            activeFunctionalBuildingId: guild.id,
            plannerFocusBountyId: null,
            plannerReturnToGuild: false,
          });
        }
      },

      openBountyPlanner: (options) => {
        const state = get();
        let planner = state.buildings.find(
          (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_bounty_planner',
        );
        if (!planner) {
          const patched = ensurePrebuiltCoreBuildings(state.buildings, state.userId);
          planner = patched.find(
            (b) =>
              !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_bounty_planner',
          );
          if (patched !== state.buildings) {
            set({ buildings: patched });
          }
        }
        if (planner) {
          set({
            activeFunctionalBuildingId: planner.id,
            plannerFocusBountyId: options?.bountyId ?? null,
            plannerReturnToGuild: Boolean(options?.returnToGuild),
          });
        }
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
        const reward = target.rewardPreview ?? BOUNTY_DIFFICULTY_META[target.difficulty ?? 'medium'].reward;
        const earnedAether = applyGoldenBonus(reward.aether ?? 0, state.habitState);
        const earnedStardust = applyGoldenBonus(reward.stardust ?? 0, state.habitState);
        const earnedObsidian = applyGoldenBonus(reward.obsidian ?? 0, state.habitState);
        const nextHabitState: HabitState = {
          ...state.habitState,
          resources: {
            ...state.habitState.resources,
            aether: state.habitState.resources.aether + earnedAether,
            stardust: state.habitState.resources.stardust + earnedStardust,
            obsidian: state.habitState.resources.obsidian + earnedObsidian,
          },
          updatedAt: nowIso,
        };

        set({
          bounties: state.bounties.map((b) =>
            b.id === bountyId ? { ...b, lootClaimed: true, updatedAt: nowIso } : b,
          ),
          habitState: nextHabitState,
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, getLocalDateString(), {
            aether: earnedAether,
            stardust: earnedStardust,
            obsidian: earnedObsidian,
          }),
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

        const nextMentalRatio = computeTodayMentalHabitCompletionRatio(nextHabits, todayStr);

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
          // 脑力习惯：只要完成任意 1 项脑力习惯，帆船即刻启航；脑力习惯完成率仅决定返航奖励规模！
          if (state.habitState.fleetStatus === 'docked') {
            nextHabitState = {
              ...state.habitState,
              fleetStatus: 'sailing',
              fleetReturnAt: getEndOfTodayIso(now),
              fleetFocusSeconds:
                state.habitState.fleetVoyageDate === todayStr
                  ? (state.habitState.fleetFocusSeconds ?? 0)
                  : 0,
              fleetCompletionRatio: nextMentalRatio,
              fleetVoyageDate: todayStr,
              updatedAt: nowIso,
            };
            feedback = `完成脑力项目「${target.name}」！探索者帆船已启航（当前脑力完成率 ${Math.round(nextMentalRatio * 100)}%，24:00 返航）。`;
          } else if (state.habitState.fleetStatus === 'sailing') {
            nextHabitState = {
              ...state.habitState,
              fleetCompletionRatio: nextMentalRatio,
              fleetVoyageDate: todayStr,
              updatedAt: nowIso,
            };
            feedback = `已完成脑力项目「${target.name}」，脑力习惯完成率提升至 ${Math.round(nextMentalRatio * 100)}%，帆船返航收获增加！`;
          } else {
            feedback = `已完成脑力项目「${target.name}」（今日脑力完成率 ${Math.round(nextMentalRatio * 100)}%）`;
          }
        } else if (target.category === 'mental' && state.habitState.fleetStatus === 'sailing') {
          nextHabitState = {
            ...state.habitState,
            fleetCompletionRatio: nextMentalRatio,
            fleetVoyageDate: todayStr,
            updatedAt: nowIso,
          };
        }

        set({
          customHabits: nextHabits,
          habitState: nextHabitState,
          habitLogs: nextLogs,
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, todayStr, {
            completedHabit: nextDone
              ? { name: target.name, category: target.category }
              : undefined,
            removedHabitName: !nextDone ? target.name : undefined,
          }),
          ...(feedback ? { lastBuildFeedback: feedback } : {}),
        });
      },

      tickHabitLifecycle: (options) => {
        withPassiveSystemMutation(() => {
        const state = get();
        if (!state.hasHydrated) {
          return;
        }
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

        // 4. 跨 24:00 首次进入应用：自动弹出上一活跃日的「星露谷风格一日结算」页面
        const todayStr = getLocalDateString(new Date(now));
        let nextLastActiveDate = state.lastActiveDate ?? null;
        let nextPendingDailySummaryDate = state.pendingDailySummaryDate;
        if (!nextLastActiveDate) {
          nextLastActiveDate = todayStr;
          changed = true;
        } else if (nextLastActiveDate < todayStr) {
          const settleTargetDate = nextLastActiveDate;
          nextLastActiveDate = todayStr;
          if (state.lastDailySummaryDate !== settleTargetDate) {
            nextPendingDailySummaryDate = settleTargetDate;
          }
          changed = true;
        }

        // 4.5 一次性兼容清理旧版顺延写入（新版顺延纯动态派生，绝不改写原定 scheduledDates）
        const rollover = migrateLegacyRolledOverSchedules(state.bounties, state.nodes, todayStr);
        if (rollover.changed) {
          changed = true;
        }

        if (changed) {
          set({
            habitState: nextHabitState,
            activeSpirits: nextSpirits,
            lastActiveDate: nextLastActiveDate,
            pendingDailySummaryDate: nextPendingDailySummaryDate,
            ...(rollover.changed ? { bounties: rollover.bounties, nodes: rollover.nodes } : {}),
            ...(feedback ? { lastBuildFeedback: feedback } : {}),
          });
        }

        // 5. 按真实墙钟时间全天候推进主城生活经济（含离线、切后台与专注期间的居民消耗、牧场、农田生长、建造与完工自动接续）
        if (!options?.skipLivingEconomyTick) {
          const nowWallMs = Date.now();
          const lastEconMs = get().granaryState?.lastLivingEconomyAtMs ?? 0;
          const realDeltaSec =
            lastEconMs > 0
              ? Math.min(72 * 3600, Math.floor((nowWallMs - lastEconMs) / 1000))
              : 20;
          if (realDeltaSec >= 1) {
            // 若主岛画布正处于前台实时渲染（最近 3.5 秒有帧心跳）且未经历长离线跳变，农田/建造由画布逐帧平滑驱动，避免双倍计算；
            // 一旦切换大陆、息屏、切后台、进入专注或离线重开，则由全天候墙钟步进引擎完整模拟农牧生长、建造与居民自动接续！
            const isHomelandLive = nowWallMs - getLastHomelandSceneLiveTickMs() < 3500;
            const agroBuildDeltaSec = isHomelandLive && realDeltaSec <= 30 ? 0 : realDeltaSec;
            get().tickHomelandLivingEconomy(realDeltaSec, { agroBuildDeltaSec });
          }
        }
        });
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
        const now = new Date();
        const nowIso = now.toISOString();
        const todayStr = getLocalDateString(now);

        // 根据本次航程的「习惯专注时长」与「脑力习惯完成率」动态结算奖品规模
        const voyageFocusSec = state.habitState.fleetFocusSeconds ?? 0;
        const fallbackRatio = computeTodayMentalHabitCompletionRatio(
          state.customHabits ?? DEFAULT_FALLBACK_HABITS,
          todayStr,
        );
        const voyageRatio =
          typeof state.habitState.fleetCompletionRatio === 'number'
            ? state.habitState.fleetCompletionRatio
            : fallbackRatio;
        const voyage = computeFleetVoyageMultiplier(voyageFocusSec, voyageRatio);

        // 方案 B 单源专精：脑力习惯远航帆船只产出「灵感星尘」+ 博物院远航奇物 + 图纸线索（叠加谷仓远航干粮加成）
        const currentGranary = state.granaryState ?? DEFAULT_GRANARY_STATE;
        const rationStacks = Math.max(0, Math.min(2, currentGranary.fleetRationStacks ?? 0));
        const rationMult = 1 + rationStacks * 0.25;
        const baseAether = 0;
        const baseStardust = Math.max(
          12,
          Math.round((28 + Math.random() * 10) * voyage.multiplier * rationMult),
        );
        const baseObsidian = 0;
        const earnedAether = applyGoldenBonus(baseAether, state.habitState);
        const earnedStardust = applyGoldenBonus(baseStardust, state.habitState);
        const earnedObsidian = applyGoldenBonus(baseObsidian, state.habitState);

        // 每次帆船返航必带回 1 件「星海远航奇物」自动入藏「拓荒博物院 · 星海远航厅」
        const currentExhibits = state.museumExhibits ?? [];
        const existingTitles = new Set(currentExhibits.map((e) => e.title));
        const fleetCurio = generateFleetVoyageExhibit(existingTitles);

        // 按藏经阁高度开放对应阶位的文明图纸掉落池，并结合本次航程倍率微幅浮动
        const existingCodes = new Set(state.unlockedBlueprints.map((b) => b.moduleCode));
        const pavilionLevel = getMaxPavilionLevel(state.buildings);
        const maxTier = getPavilionUnlockTier(pavilionLevel);
        const scaledBaseDrop = 0.065 * Math.min(1.85, Math.max(0.55, voyage.multiplier));
        const fleetDropRate = scaledBaseDrop + (pavilionLevel >= 4 ? 0.03 : 0);
        const unownedPool = CIVILIZATION_BLUEPRINTS.filter(
          (bp) =>
            (bp.requiredPavilionLevel ?? 1) <= maxTier &&
            !existingCodes.has(bp.moduleCode),
        ).map((bp) => ({
          moduleCode: bp.moduleCode,
          moduleType: bp.moduleType,
          name: bp.label,
        }));
        const hiddenCities = state.nodes.filter(
          (n) => !n.isDeleted && n.nodeType === 'city' && n.status === 'hidden',
        );
        const unownedBp =
          unownedPool.length > 0 && Math.random() < fleetDropRate
            ? (unownedPool[Math.floor(Math.random() * unownedPool.length)] ?? null)
            : null;
        const giveBlueprint = Boolean(unownedBp);

        // 探索者帆船远航 50% 概率额外带回稀有种子 / 稀有牲畜 / 高级食谱
        const fleetAgroRoll = rollRareAgroDiscovery(
          rationStacks > 0
            ? { ...currentGranary, fleetRationStacks: 0 }
            : currentGranary,
          state.buildings,
          0.5,
          nowIso,
        );
        const agroSuffix = fleetAgroRoll.discoveryLabel
          ? `｜🎁 远航商队带回：${fleetAgroRoll.discoveryLabel}`
          : '';

        let reward: FleetBlindBoxReward;
        let nextBlueprints = state.unlockedBlueprints;
        const focusMinsRounded = Math.round(voyage.focusMinutes);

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
            detail: `${fleetCurio.lore}（奇物已入藏母港「拓荒博物院 · 星海远航厅」）${agroSuffix}`,
            unlockedBlueprintName: unownedBp.name,
            exhibitTitle: fleetCurio.title,
            exhibitSymbol: fleetCurio.iconSymbol,
            voyageFocusMinutes: focusMinsRounded,
            voyageCompletionPercent: voyage.completionPercent,
            voyageMultiplier: voyage.multiplier,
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
            headline: fleetAgroRoll.discoveryLabel
              ? `远航发现：${fleetAgroRoll.discoveryLabel.split('（')[0]}`
              : `远航珍藏：${fleetCurio.iconSymbol} ${fleetCurio.title}`,
            detail: clueTarget && clueContinent
              ? `${fleetCurio.lore}（已入藏博物院·星海远航厅）同时附带指向「${clueContinent.name}」城邦「${clueTarget.title}」的星图线索。${agroSuffix}`
              : `${fleetCurio.lore}（已自动入藏母港「拓荒博物院 · 星海远航厅」）${agroSuffix}`,
            treasureContinentId: clueContinent?.id,
            exhibitTitle: fleetCurio.title,
            exhibitSymbol: fleetCurio.iconSymbol,
            voyageFocusMinutes: focusMinsRounded,
            voyageCompletionPercent: voyage.completionPercent,
            voyageMultiplier: voyage.multiplier,
          };
        }

        set({
          habitState: {
            ...state.habitState,
            fleetStatus: 'docked',
            fleetReturnAt: null,
            fleetFocusSeconds: 0,
            fleetCompletionRatio: undefined,
            fleetVoyageDate: null,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian + earnedObsidian,
            },
            updatedAt: nowIso,
          },
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, getLocalDateString(), {
            aether: earnedAether,
            stardust: earnedStardust,
            obsidian: earnedObsidian,
          }),
          museumExhibits: [fleetCurio, ...currentExhibits],
          unlockedBlueprints: nextBlueprints,
          granaryState: fleetAgroRoll.nextGranary,
          latestFleetLoot: reward,
        });

        return reward;
      },

      openFunctionalBuilding: (buildingId) => {
        if (!buildingId) {
          set({
            activeFunctionalBuildingId: null,
            plannerFocusBountyId: null,
            plannerReturnToGuild: false,
          });
          return;
        }
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          set({
            activeFunctionalBuildingId: null,
            plannerFocusBountyId: null,
            plannerReturnToGuild: false,
          });
          return;
        }
        const def = getBlueprintDef(target.moduleCode);
        if (!def?.isGrandProject && !isBuildingCompleted(target)) {
          const pct = Math.round(target.constructionProgress ?? 0);
          set({
            selectedBuildingId: target.id,
            lastBuildFeedback: `「${target.label ?? def?.label ?? '该建筑'}」正在施工中（${pct}%），请等待居民建成或点选/框选居民指派加速建造！`,
          });
          return;
        }
        set({
          activeFunctionalBuildingId: buildingId,
          plannerFocusBountyId: null,
          plannerReturnToGuild: false,
        });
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
        // 主岛所有以太炼金温室的堆叠层数之和共同提升转化率：1层 60%、2层 70%、3层 80%、4层+ 90%
        const totalGreenhouseLv = Math.max(
          1,
          getTotalGreenhouseLevel(state.buildings) || Math.round(stackLevel),
        );
        const clampedLv = Math.min(4, totalGreenhouseLv);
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
          lastBuildFeedback: `以太炼金完成：消耗 ${safeInput} 转化为 +${outputAmount}（全岛温室 ${totalGreenhouseLv} 层 · 转化率 ${Math.round(rate * 100)}%）`,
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
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, todayStr, {
            stardust: earnedStardust,
          }),
          lastBuildFeedback: '观象台顿悟重温完成：获得今日回响灵感星尘 +5！',
        });
        return { ok: true, earnedStardust };
      },

      addMilestoneMoment: (input) => {
        const cleanTitle = input.title.trim();
        if (!cleanTitle) return null;
        const nowIso = new Date().toISOString();
        const normalizedPhotos =
          input.photoDataUrls && input.photoDataUrls.length > 0
            ? input.photoDataUrls.filter(Boolean).slice(0, 9)
            : input.photoDataUrl
              ? [input.photoDataUrl]
              : [];
        const moment: MilestoneMoment = {
          id: generateUUID(),
          title: cleanTitle,
          content: input.content.trim(),
          category: input.category,
          happenedDate: input.happenedDate || getLocalDateString(),
          continentName: input.continentName?.trim() || undefined,
          photoDataUrl: normalizedPhotos[0],
          photoDataUrls: normalizedPhotos.length > 0 ? normalizedPhotos : undefined,
          isPinned: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        set((state) => ({
          milestoneMoments: [moment, ...(state.milestoneMoments ?? [])],
          lastBuildFeedback: `已在荣光纪念厅铭刻高光时刻「${cleanTitle}」`,
        }));
        return moment;
      },

      updateMilestoneMoment: (momentId, patch) => {
        const state = get();
        const list = state.milestoneMoments ?? [];
        const target = list.find((m) => m.id === momentId);
        if (!target) return null;
        const nextTitle = patch.title !== undefined ? patch.title.trim() : target.title;
        if (!nextTitle) return null;
        let nextPhotos: readonly string[] | undefined = target.photoDataUrls;
        let nextPrimaryPhoto: string | undefined = target.photoDataUrl;
        if (patch.photoDataUrls !== undefined) {
          const cleanList = patch.photoDataUrls.filter(Boolean).slice(0, 9);
          nextPhotos = cleanList.length > 0 ? cleanList : undefined;
          nextPrimaryPhoto = cleanList[0];
        } else if (patch.photoDataUrl !== undefined) {
          nextPrimaryPhoto = patch.photoDataUrl;
          nextPhotos = patch.photoDataUrl ? [patch.photoDataUrl] : undefined;
        }
        const updated: MilestoneMoment = {
          ...target,
          title: nextTitle,
          content: patch.content !== undefined ? patch.content.trim() : target.content,
          category: patch.category ?? target.category,
          happenedDate: patch.happenedDate ?? target.happenedDate,
          continentName:
            patch.continentName !== undefined
              ? patch.continentName.trim() || undefined
              : target.continentName,
          photoDataUrl: nextPrimaryPhoto,
          photoDataUrls: nextPhotos,
          updatedAt: new Date().toISOString(),
        };
        set({
          milestoneMoments: list.map((m) => (m.id === momentId ? updated : m)),
        });
        return updated;
      },

      toggleMilestonePin: (momentId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          milestoneMoments: (state.milestoneMoments ?? []).map((m) =>
            m.id === momentId ? { ...m, isPinned: !m.isPinned, updatedAt: nowIso } : m,
          ),
        }));
      },

      deleteMilestoneMoment: (momentId) => {
        set((state) => ({
          milestoneMoments: (state.milestoneMoments ?? []).filter((m) => m.id !== momentId),
        }));
      },

      addInspirationExcerpt: (input) => {
        const cleanQuote = input.quote.trim();
        if (!cleanQuote) return null;
        const nowIso = new Date().toISOString();
        const cleanTags = Array.from(
          new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)),
        ).slice(0, 8);
        const excerpt: InspirationExcerpt = {
          id: generateUUID(),
          quote: cleanQuote,
          source: input.source?.trim() || undefined,
          author: input.author?.trim() || undefined,
          reflection: input.reflection?.trim() || undefined,
          category: input.category,
          tags: cleanTags,
          isPinned: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        set((state) => ({
          inspirationExcerpts: [excerpt, ...(state.inspirationExcerpts ?? [])],
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
          lastBuildFeedback: '已在拾光摘录阁珍藏一条新的启发摘抄',
        }));
        return excerpt;
      },

      updateInspirationExcerpt: (excerptId, patch) => {
        const state = get();
        const list = state.inspirationExcerpts ?? [];
        const target = list.find((e) => e.id === excerptId);
        if (!target) return null;
        const nextQuote = patch.quote !== undefined ? patch.quote.trim() : target.quote;
        if (!nextQuote) return null;
        const nextTags =
          patch.tags !== undefined
            ? Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean))).slice(0, 8)
            : target.tags;
        const updated: InspirationExcerpt = {
          ...target,
          quote: nextQuote,
          source: patch.source !== undefined ? patch.source.trim() || undefined : target.source,
          author: patch.author !== undefined ? patch.author.trim() || undefined : target.author,
          reflection:
            patch.reflection !== undefined
              ? patch.reflection.trim() || undefined
              : target.reflection,
          category: patch.category ?? target.category,
          tags: nextTags,
          updatedAt: new Date().toISOString(),
        };
        set((prev) => ({
          inspirationExcerpts: (prev.inspirationExcerpts ?? []).map((e) =>
            e.id === excerptId ? updated : e,
          ),
          worldEditedAtMs: Math.max(Date.now(), (prev.worldEditedAtMs ?? 0) + 1),
        }));
        return updated;
      },

      toggleExcerptPin: (excerptId) => {
        const nowIso = new Date().toISOString();
        set((state) => ({
          inspirationExcerpts: (state.inspirationExcerpts ?? []).map((e) =>
            e.id === excerptId ? { ...e, isPinned: !e.isPinned, updatedAt: nowIso } : e,
          ),
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        }));
      },

      deleteInspirationExcerpt: (excerptId) => {
        set((state) => ({
          inspirationExcerpts: (state.inspirationExcerpts ?? []).filter((e) => e.id !== excerptId),
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        }));
      },

      setScheduleTaskOrder: (scopeKey, orderedTaskKeys) => {
        const cleanKey = scopeKey.trim();
        if (!cleanKey) return;
        const deduped = Array.from(new Set(orderedTaskKeys.map((k) => k.trim()).filter(Boolean)));
        set((state) => ({
          scheduleTaskOrder: {
            ...(state.scheduleTaskOrder ?? {}),
            [cleanKey]: deduped,
          },
          worldEditedAtMs: Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1),
        }));
      },

      openDailySummary: (dateStr) => {
        const target = dateStr ?? getLocalDateString();
        set({ pendingDailySummaryDate: target });
      },

      dismissDailySummary: () => {
        const state = get();
        const settledDate = state.pendingDailySummaryDate;
        const todayStr = getLocalDateString();
        set({
          pendingDailySummaryDate: null,
          lastActiveDate: todayStr,
          ...(settledDate && settledDate < todayStr
            ? { lastDailySummaryDate: settledDate }
            : {}),
        });
      },

      recruitCitizen: (customName, preferredOutfit) => {
        const state = get();
        const hall = state.buildings.find(
          (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_citizen_hall',
        );
        if (!hall) {
          const reason = '请先在主岛建造「拓荒驿馆」，方可招募并接待新居民！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        if (!isBuildingCompleted(hall)) {
          const reason = '「拓荒驿馆」仍在施工中，待居民建成后再来招募新居民！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const currentCitizens = state.citizens ?? [];
        const popCap = computeHomelandPopulationCap(state.buildings);
        if (currentCitizens.length >= popCap.totalCap) {
          const reason = `主岛人口已达上限（${currentCitizens.length}/${popCap.totalCap}），在主岛建造其他大陆的城邦/文明建筑可提升人口上限！`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const unlockedOutfits = getUnlockedCitizenOutfits(state.buildings);
        let chosenOutfit: CitizenOutfit;
        if (preferredOutfit) {
          if (!unlockedOutfits.includes(preferredOutfit)) {
            const meta = getCitizenOutfitMeta(preferredOutfit);
            const styleLabel = meta.requiredCivStyle
              ? CIVILIZATION_STYLE_META[meta.requiredCivStyle].label
              : '对应文明';
            const reason = `「${meta.label}」尚未解锁：在主岛建造任意一座「${styleLabel}」建筑后即可招募该文明移民！`;
            set({ lastBuildFeedback: reason });
            return { ok: false, reason };
          }
          chosenOutfit = preferredOutfit;
        } else {
          // 未指定时从已解锁外观中轮换（若已解锁文明移民，优先丰富尚未入驻的文明外观）
          const existingOutfits = new Set(currentCitizens.map((c) => c.outfit));
          const unrepresented = unlockedOutfits.filter((o) => !existingOutfits.has(o));
          const pool = unrepresented.length > 0 ? unrepresented : unlockedOutfits;
          chosenOutfit = pool[currentCitizens.length % pool.length] ?? 'scholar';
        }

        if (!canAffordCost(state.habitState.resources, CITIZEN_RECRUIT_COST)) {
          const reason = `资源不足：招募新居民需消耗 ${formatResourceCostShort(CITIZEN_RECRUIT_COST)}`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const nowIso = new Date().toISOString();
        const hallPos = getBuildingWorldPosition(hall);
        const meta = getCitizenOutfitMeta(chosenOutfit);
        const usedNames = new Set(currentCitizens.map((c) => c.name));
        const defaultName =
          meta.presetNames.find((n) => !usedNames.has(n)) ??
          meta.presetNames[currentCitizens.length % meta.presetNames.length] ??
          meta.label;
        const finalName = customName?.trim() || defaultName;

        const citizen: HomelandCitizen = {
          id: generateUUID(),
          name: finalName,
          role: '见习新民',
          outfit: chosenOutfit,
          profession: 'novice',
          professionTier: 1,
          homeX: Math.round(hallPos.x),
          homeY: Math.round(hallPos.y + 18),
          exp: 0,
          affinity: 0,
          focusSecondsTogether: 0,
          focusSessionsTogether: 0,
          happiness: 82,
          hungerProgress: 0,
          createdAt: nowIso,
        };

        const shouldAutoCompanion = !state.studyCompanionId && currentCitizens.length === 0;

        set({
          citizens: [...currentCitizens, citizen],
          studyCompanionId: shouldAutoCompanion ? citizen.id : (state.studyCompanionId ?? null),
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether - (CITIZEN_RECRUIT_COST.aether ?? 0),
              stardust: state.habitState.resources.stardust - (CITIZEN_RECRUIT_COST.stardust ?? 0),
              obsidian: state.habitState.resources.obsidian - (CITIZEN_RECRUIT_COST.obsidian ?? 0),
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: shouldAutoCompanion
            ? `新居民「${citizen.name}（${meta.label}）」已入驻主岛，并自动成为你的第一位专注伴读伙伴！`
            : `新居民「${citizen.name}（${meta.label} · ${citizen.role}）」已入驻主岛！当前人口 ${currentCitizens.length + 1}/${popCap.totalCap}`,
        });

        return { ok: true, citizen };
      },

      reinviteDepartedCitizen: (citizenId) => {
        const state = get();
        const hall = state.buildings.find(
          (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_citizen_hall',
        );
        if (!hall) {
          const reason = '请先在主岛建造「拓荒驿馆」，方可重金请回昔日离开的居民！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        if (!isBuildingCompleted(hall)) {
          const reason = '「拓荒驿馆」仍在施工中，待居民建成后再来请回昔日伙伴！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const currGranary = normalizeGranaryState(state.granaryState);
        const departedList = currGranary.departedCitizens ?? [];
        const record = departedList.find((r) => r.citizen.id === citizenId);
        if (!record) {
          const reason = '未在离岛名录中找到该居民记录';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const currentCitizens = state.citizens ?? [];
        const popCap = computeHomelandPopulationCap(state.buildings);
        if (currentCitizens.length >= popCap.totalCap) {
          const reason = `主岛人口已达上限（${currentCitizens.length}/${popCap.totalCap}），请先建造其他大陆城邦/文明建筑提升人口上限！`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const reinviteCost = computeCitizenReinviteCost(record.citizen, record.departureCount);
        if (!canAffordCost(state.habitState.resources, reinviteCost)) {
          const reason = `资源不足：请回「${record.citizen.name}」需备厚礼 ${formatResourceCostShort(reinviteCost)}`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const nowIso = new Date().toISOString();
        const hallPos = getBuildingWorldPosition(hall);
        const restored: HomelandCitizen = {
          ...record.citizen,
          homeX: Math.round(hallPos.x),
          homeY: Math.round(hallPos.y + 18),
          happiness: 72,
          afterglowSeconds: 0,
          hungerProgress: 0,
          pastDepartureCount: record.departureCount ?? record.citizen.pastDepartureCount ?? 1,
        };
        const remainingDeparted = departedList.filter((r) => r.citizen.id !== citizenId);
        const shouldAutoCompanion = !state.studyCompanionId && currentCitizens.length === 0;

        set({
          citizens: [...currentCitizens, restored],
          studyCompanionId: shouldAutoCompanion ? restored.id : (state.studyCompanionId ?? null),
          granaryState: {
            ...currGranary,
            departedCitizens: remainingDeparted,
          },
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether - (reinviteCost.aether ?? 0),
              stardust: state.habitState.resources.stardust - (reinviteCost.stardust ?? 0),
              obsidian: state.habitState.resources.obsidian - (reinviteCost.obsidian ?? 0),
            },
            updatedAt: nowIso,
          },
          lastBuildFeedback: `💌 已花费 ${formatResourceCostShort(reinviteCost)} 请回昔日伙伴「${restored.name}」（保留全部经验、亲密值与职业）！记得尽快在「暖灯小馆」备好料理哦。`,
        });

        return { ok: true, citizen: restored };
      },

      renameCitizen: (citizenId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        const state = get();
        const current = state.citizens ?? [];
        if (!current.some((c) => c.id === citizenId)) return false;
        set({
          citizens: current.map((c) => (c.id === citizenId ? { ...c, name: trimmed } : c)),
        });
        return true;
      },

      dismissCitizen: (citizenId) => {
        const state = get();
        const current = state.citizens ?? [];
        if (current.length <= 1) {
          set({
            lastBuildFeedback: '主岛至少需要保留 1 位居民协助施工建造，无法告别最后一位伙伴！',
          });
          return;
        }
        const target = current.find((c) => c.id === citizenId);
        if (!target) return;
        const remaining = current.filter((c) => c.id !== citizenId);
        set({
          citizens: remaining,
          studyCompanionId:
            state.studyCompanionId === citizenId
              ? (remaining[0]?.id ?? null)
              : (state.studyCompanionId ?? null),
          lastBuildFeedback: `居民「${target.name}」已启程前往远方游历`,
        });
      },

      setCitizenAssignedFarm: (citizenIds, farmId) => {
        withPassiveSystemMutation(() => {
        if (citizenIds.length === 0) return;
        const state = get();
        const idSet = new Set(citizenIds);
        const current = state.citizens ?? [];
        let changed = false;
        const nextCitizens = current.map((c) => {
          if (!idSet.has(c.id)) return c;
          const prevFarmId = c.assignedFarmId ?? null;
          const nextBuildId = farmId ? null : (c.assignedBuildId ?? null);
          if (prevFarmId === farmId && (c.assignedBuildId ?? null) === nextBuildId) return c;
          changed = true;
          return {
            ...c,
            assignedFarmId: farmId,
            assignedBuildId: nextBuildId,
          };
        });
        if (changed) {
          set({ citizens: nextCitizens });
        }
        });
      },

      setCitizenAssignedBuild: (citizenIds, buildId) => {
        withPassiveSystemMutation(() => {
        if (citizenIds.length === 0) return;
        const state = get();
        const idSet = new Set(citizenIds);
        const current = state.citizens ?? [];
        let changed = false;
        const nextCitizens = current.map((c) => {
          if (!idSet.has(c.id)) return c;
          const prevBuildId = c.assignedBuildId ?? null;
          const nextFarmId = buildId ? null : (c.assignedFarmId ?? null);
          if (prevBuildId === buildId && (c.assignedFarmId ?? null) === nextFarmId) return c;
          changed = true;
          return {
            ...c,
            assignedBuildId: buildId,
            assignedFarmId: nextFarmId,
          };
        });
        if (changed) {
          set({ citizens: nextCitizens });
        }
        });
      },

      stampWorldEditedAt: (tsMs) => {
        const curr = get().worldEditedAtMs ?? 0;
        const nextTs = Math.max(tsMs ?? Date.now(), curr + 1);
        isHydratingWorldSnapshot = true;
        try {
          set({ worldEditedAtMs: nextTs });
          lastTrackedMeaningfulHash = computeMeaningfulWorldHash(pickSnapshot(get()));
        } finally {
          isHydratingWorldSnapshot = false;
        }
        return nextTs;
      },

      setStudyCompanion: (citizenId) => {
        const state = get();
        if (!citizenId) {
          set({
            studyCompanionId: null,
            lastBuildFeedback: '已取消当前专注伴读伙伴，随时可在拓荒驿馆或学院重新指派',
          });
          return;
        }
        const target = (state.citizens ?? []).find((c) => c.id === citizenId);
        if (!target) return;
        set({
          studyCompanionId: target.id,
          lastBuildFeedback: `已选定「${target.name}」为专注伴读伙伴！之后的专注时长将转化为 TA 的经验值与亲密值`,
        });
      },

      graduateCitizenProfession: (citizenId, profession) => {
        const state = get();
        const academy = state.buildings.find(
          (b) =>
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleCode === 'wonder_pioneer_academy' &&
            isBuildingCompleted(b),
        );
        if (!academy) {
          const reason = '请先在主岛建成「拓荒学院」，方可为居民转职研修！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        const current = state.citizens ?? [];
        const target = current.find((c) => c.id === citizenId);
        if (!target) {
          return { ok: false, reason: '未找到该居民' };
        }
        const currentProf: CitizenProfession = target.profession ?? 'novice';
        if (currentProf === profession) {
          return { ok: false, reason: `「${target.name}」已经是${CITIZEN_PROFESSION_META[profession].label}了` };
        }
        const profMeta = CITIZEN_PROFESSION_META[profession];
        const expCost = currentProf === 'novice' ? profMeta.firstGraduateExpCost : profMeta.switchExpCost;
        const currentExp = Math.max(0, Math.floor(target.exp ?? 0));
        if (currentExp < expCost) {
          const reason = `「${target.name}」当前经验不足（${currentExp}/${expCost} EXP），设 TA 为专注伴读即可通过真实专注积累经验！`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }

        const isBasicOutfit =
          target.outfit === 'scholar' || target.outfit === 'artisan' || target.outfit === 'botanist';
        const nextOutfit: CitizenOutfit = isBasicOutfit ? profMeta.defaultOutfit : target.outfit;
        const updated: HomelandCitizen = {
          ...target,
          profession,
          professionTier: 1,
          role: profMeta.label,
          outfit: nextOutfit,
          exp: currentExp - expCost,
        };
        set({
          citizens: current.map((c) => (c.id === citizenId ? updated : c)),
          lastBuildFeedback: `${profMeta.icon} 「${updated.name}」从拓荒学院毕业，正式成为「${profMeta.label}」！（消耗 ${expCost} EXP）`,
        });
        return { ok: true, citizen: updated };
      },

      promoteCitizenProfessionTier: (citizenId) => {
        const state = get();
        const academy = state.buildings.find(
          (b) =>
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleCode === 'wonder_pioneer_academy' &&
            isBuildingCompleted(b),
        );
        if (!academy) {
          const reason = '请先在主岛建成「拓荒学院」，方可晋升职业大师阶位！';
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        const current = state.citizens ?? [];
        const target = current.find((c) => c.id === citizenId);
        if (!target) {
          return { ok: false, reason: '未找到该居民' };
        }
        const currentProf: CitizenProfession = target.profession ?? 'novice';
        if (currentProf === 'novice') {
          return { ok: false, reason: '请先让该居民毕业转职为正式职业，再进行大师晋升！' };
        }
        if ((target.professionTier ?? 1) >= 2) {
          return { ok: false, reason: `「${target.name}」已达当前最高大师阶位！` };
        }
        const profMeta = CITIZEN_PROFESSION_META[currentProf];
        const expCost = profMeta.masterExpCost;
        const currentExp = Math.max(0, Math.floor(target.exp ?? 0));
        if (currentExp < expCost) {
          const reason = `晋升「${profMeta.masterLabel}」需要 ${expCost} EXP（当前 ${currentExp} EXP）`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        const updated: HomelandCitizen = {
          ...target,
          professionTier: 2,
          role: profMeta.masterLabel,
          exp: currentExp - expCost,
        };
        set({
          citizens: current.map((c) => (c.id === citizenId ? updated : c)),
          lastBuildFeedback: `🌟 「${updated.name}」在拓荒学院完成高阶研修，晋升为「${profMeta.masterLabel}」！（消耗 ${expCost} EXP）`,
        });
        return { ok: true, citizen: updated };
      },

      advanceBuildingConstruction: (buildingId, deltaProgress) => {
        return withPassiveSystemMutation(() => {
        if (deltaProgress <= 0) {
          return { completed: false };
        }
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          return { completed: false };
        }
        const def = getBlueprintDef(target.moduleCode);
        const nowIso = new Date().toISOString();

        if (def?.isGrandProject) {
          const totalStages = target.projectTotalStages ?? def.grandProjectStages?.length ?? 6;
          const currentStage = target.projectStage ?? 0;
          if (currentStage >= totalStages || target.projectStageFunded === false) {
            return { completed: false };
          }
          const prevProg = target.constructionProgress ?? 0;
          const nextProg = Math.min(100, prevProg + deltaProgress);
          if (nextProg >= 100) {
            const nextStage = currentStage + 1;
            const allDone = nextStage >= totalStages;
            const stageTitle = def.grandProjectStages?.[currentStage]?.title ?? `第 ${nextStage} 阶段`;
            const updated: HomelandBuilding = {
              ...target,
              projectStage: nextStage,
              projectTotalStages: totalStages,
              projectStageFunded: allDone,
              constructionProgress: allDone ? 100 : 0,
              updatedAt: nowIso,
            };
            set({
              buildings: state.buildings.map((b) => (b.id === buildingId ? updated : b)),
              citizens: (state.citizens ?? []).map((c) =>
                c.assignedBuildId === buildingId ? { ...c, assignedBuildId: null } : c,
              ),
              lastBuildFeedback: allDone
                ? `🎉 大型奇观「${target.label ?? def.label}」全部 ${totalStages} 阶段竣工落成！永恒星辉照耀母港！`
                : `✨ 「${target.label ?? def.label}」第 ${nextStage}/${totalStages} 阶段「${stageTitle}」已完工！点击建筑或专注结算后即可投入下一阶段材料。`,
            });
            return { completed: allDone, stageCompleted: nextStage };
          }
          const updated: HomelandBuilding = {
            ...target,
            constructionProgress: Number(nextProg.toFixed(2)),
            updatedAt: nowIso,
          };
          set({
            buildings: state.buildings.map((b) => (b.id === buildingId ? updated : b)),
          });
          return { completed: false };
        }

        const prevProg = target.constructionProgress ?? 100;
        if (prevProg >= 100) {
          return { completed: false };
        }
        const nextProg = Math.min(100, prevProg + deltaProgress);
        const finished = nextProg >= 100;
        const updated: HomelandBuilding = {
          ...target,
          constructionProgress: finished ? 100 : Number(nextProg.toFixed(2)),
          updatedAt: nowIso,
        };
        set({
          buildings: state.buildings.map((b) => (b.id === buildingId ? updated : b)),
          ...(finished
            ? {
                citizens: (state.citizens ?? []).map((c) =>
                  c.assignedBuildId === buildingId ? { ...c, assignedBuildId: null } : c,
                ),
                lastBuildFeedback: `✨ 居民们已齐心建成「${target.label ?? def?.label ?? '新建筑'}」！点击即可启用功能。`,
              }
            : {}),
        });
        return { completed: finished };
        });
      },

      fundGrandProjectNextStage: (buildingId) => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target) {
          return { ok: false, reason: '未找到大型工程建筑' };
        }
        const def = getBlueprintDef(target.moduleCode);
        if (!def?.isGrandProject || !def.grandProjectStages) {
          return { ok: false, reason: '该建筑不属于分阶段大型工程' };
        }
        const totalStages = target.projectTotalStages ?? def.grandProjectStages.length;
        const currentStage = target.projectStage ?? 0;
        if (currentStage >= totalStages) {
          return { ok: false, reason: '该大型工程已全部竣工！' };
        }
        if (target.projectStageFunded !== false) {
          return { ok: false, reason: '当前阶段已注资并正在施工中，等待居民建造完成即可！' };
        }
        const stageDef = def.grandProjectStages[currentStage];
        if (!stageDef) {
          return { ok: false, reason: '未找到下一阶段工程定义' };
        }
        if (!canAffordCost(state.habitState.resources, stageDef.cost)) {
          const reason = `资源不足：开启第 ${currentStage + 1} 阶段「${stageDef.title}」需 ${formatResourceCostShort(stageDef.cost)}`;
          set({ lastBuildFeedback: reason });
          return { ok: false, reason };
        }
        const nowIso = new Date().toISOString();
        const nextResources: ResourceInventory = {
          ...state.habitState.resources,
          aether: state.habitState.resources.aether - (stageDef.cost.aether ?? 0),
          stardust: state.habitState.resources.stardust - (stageDef.cost.stardust ?? 0),
          obsidian: state.habitState.resources.obsidian - (stageDef.cost.obsidian ?? 0),
        };
        const updated: HomelandBuilding = {
          ...target,
          projectStageFunded: true,
          constructionProgress: 0,
          constructionDurationSec: def.constructionDurationSec ?? 22,
          updatedAt: nowIso,
        };
        set({
          buildings: state.buildings.map((b) => (b.id === buildingId ? updated : b)),
          habitState: {
            ...state.habitState,
            resources: nextResources,
            updatedAt: nowIso,
          },
          lastBuildFeedback: `🔨 已为「${target.label ?? def.label}」第 ${currentStage + 1}/${totalStages} 阶段「${stageDef.title}」投入 ${formatResourceCostShort(stageDef.cost)}，工匠们已动身开工！`,
        });
        return { ok: true, stageIndex: currentStage + 1 };
      },

      selectCitizens: (citizenIds) => {
        const validSet = new Set((get().citizens ?? []).map((c) => c.id));
        const filtered = Array.from(new Set(citizenIds)).filter((id) => validSet.has(id));
        set({
          selectedCitizenIds: filtered,
          ...(filtered.length > 0
            ? {
                selectedBuildingId: null,
                selectedLinkId: null,
                homelandDockMode: 'rts' as const,
                interactionMode: 'explore' as const,
                activeBuildBrush: null,
              }
            : {}),
        });
      },

      clearSelectedCitizens: () => {
        set({ selectedCitizenIds: [] });
      },

      setRtsBoxSelectMode: (enabled) => {
        set({
          rtsBoxSelectMode: enabled,
          ...(enabled
            ? {
                homelandDockMode: 'rts' as const,
                interactionMode: 'explore' as const,
                activeBuildBrush: null,
                movingBuildingId: null,
              }
            : {}),
        });
      },

      setHomelandDockMode: (mode) => {
        if (mode === 'build') {
          set({
            homelandDockMode: 'build',
            selectedCitizenIds: [],
            rtsBoxSelectMode: false,
          });
        } else if (mode === 'rts') {
          set({
            homelandDockMode: 'rts',
            activeBuildBrush: null,
            interactionMode: 'explore',
            buildChainAnchorId: null,
            buildChainHasBuiltNew: false,
            movingBuildingId: null,
          });
        } else {
          set({
            homelandDockMode: 'none',
            activeBuildBrush: null,
            interactionMode: 'explore',
            buildChainAnchorId: null,
            buildChainHasBuiltNew: false,
            rtsBoxSelectMode: false,
            selectedCitizenIds: [],
          });
        }
      },

      issueRtsCommand: (command) => {
        const state = get();
        const prevSeq = state.rtsCommandEvent?.seq ?? 0;
        const idSet = new Set(command.citizenIds);
        const currentCitizens = state.citizens ?? [];
        let citizensUpdated = false;
        const nextCitizens = currentCitizens.map((c) => {
          if (!idSet.has(c.id)) return c;
          if (command.kind === 'build' && command.targetBuildingId) {
            citizensUpdated = true;
            return {
              ...c,
              assignedBuildId: command.targetBuildingId,
              assignedFarmId: null,
            };
          }
          if (command.kind === 'farm' && command.targetBuildingId) {
            citizensUpdated = true;
            return {
              ...c,
              assignedFarmId: command.targetBuildingId,
              assignedBuildId: null,
            };
          }
          if (command.kind === 'move' || command.kind === 'visit_academy') {
            if (c.assignedBuildId || c.assignedFarmId) {
              citizensUpdated = true;
              return {
                ...c,
                assignedBuildId: null,
                assignedFarmId: null,
              };
            }
          }
          return c;
        });

        set({
          ...(citizensUpdated ? { citizens: nextCitizens } : {}),
          rtsCommandEvent: {
            ...command,
            seq: prevSeq + 1,
          },
        });
      },

      plantSeedOnFarmland: (buildingId, seedId) => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target || !isFarmlandBuilding(target) || !isBuildingCompleted(target)) {
          return { ok: false, reason: '请先等待农田施工竣工后再播种！' };
        }
        if (target.plantedCropId) {
          return { ok: false, reason: '这块农田已有正在生长的作物，收获后再播新种吧！' };
        }
        const seedDef = getWarehouseItemDef(seedId);
        const cropId = getCropIdForSeed(seedId);
        if (!seedDef || seedDef.category !== 'seed' || !cropId) {
          return { ok: false, reason: '无效的作物种子' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const ownedQty = curr.items?.[seedId] ?? 0;
        if (ownedQty < 1) {
          return { ok: false, reason: `物产库中暂无「${seedDef.name}」，请前往「拓荒集市」购买！` };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (ownedQty <= 1) {
          delete nextItems[seedId];
        } else {
          nextItems[seedId] = ownedQty - 1;
        }
        const nowIso = new Date().toISOString();
        const cropDef = getWarehouseItemDef(cropId);
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? { ...b, plantedCropId: cropId, cropGrowth: 0, updatedAt: nowIso }
              : b,
          ),
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
          },
          lastBuildFeedback: `🌱 已播下「${seedDef.name}」，待「${cropDef?.name ?? '作物'}」成熟后即可收割！`,
        });
        return { ok: true };
      },

      toggleFarmlandAutoReplant: (buildingId) => {
        const state = get();
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId ? { ...b, autoReplant: !b.autoReplant } : b,
          ),
        });
      },

      advanceFarmlandGrowth: (deltasByBuildingId) => {
        withPassiveSystemMutation(() => {
        const entries = Object.entries(deltasByBuildingId).filter(([, d]) => d > 0);
        if (entries.length === 0) return;
        const deltaMap = new Map<string, number>(entries);
        const state = get();
        let changed = false;
        const nextBuildings = state.buildings.map((b) => {
          const delta = deltaMap.get(b.id);
          // 严格遵守：未播种（!b.plantedCropId）的农田不会生长！
          if (
            !delta ||
            b.isDeleted ||
            !isFarmlandBuilding(b) ||
            !isBuildingCompleted(b) ||
            !b.plantedCropId
          ) {
            return b;
          }
          const prev = b.cropGrowth ?? 0;
          if (prev >= 100) return b;
          const rateMult = getWarehouseItemDef(b.plantedCropId)?.growthRateMult ?? 1;
          changed = true;
          const next = Math.min(100, Number((prev + delta * rateMult).toFixed(2)));
          return {
            ...b,
            cropGrowth: next,
          };
        });
        if (changed) {
          set({ buildings: nextBuildings });
        }
        });
      },

      harvestFarmland: (buildingId, harvesterCitizenId) => {
        const runHarvest = () => {
        const state = get();
        const target = state.buildings.find((b) => b.id === buildingId && !b.isDeleted);
        if (!target || !isFarmlandRipe(target) || !target.plantedCropId) {
          return { ok: false, stored: 0, wasted: 0, noGranary: false, granaryFull: false, replanted: false };
        }
        const cropId = target.plantedCropId;
        const cropDef = getWarehouseItemDef(cropId);
        const cropName = cropDef?.name ?? '星麦';
        const harvester = harvesterCitizenId
          ? (state.citizens ?? []).find((c) => c.id === harvesterCitizenId)
          : undefined;
        const isFarmer = harvester?.profession === 'farmer';
        const yields = cropDef?.harvestYield ?? [3, 5, 7];
        const rawYield = isFarmer
          ? (harvester?.professionTier ?? 1) >= 2
            ? yields[2]
            : yields[1]
          : yields[0];
        const nowIso = new Date().toISOString();
        const capacity = computeHomelandGrainCapacity(state.buildings);
        const currGranary = normalizeGranaryState(state.granaryState);

        if (capacity <= 0) {
          set({
            buildings: state.buildings.map((b) =>
              b.id === buildingId
                ? { ...b, plantedCropId: null, cropGrowth: 0, updatedAt: nowIso }
                : b,
            ),
            citizens: (state.citizens ?? []).map((c) =>
              c.assignedFarmId === buildingId ? { ...c, assignedFarmId: null } : c,
            ),
            lastBuildFeedback: `⚠️ 收割了「${cropName}」但主岛尚未建成「丰饶物产库」，作物无处存放散落了！请先在建造栏「奇观」建造并完工物产库。`,
          });
          return { ok: true, stored: 0, wasted: rawYield, noGranary: true, granaryFull: false, cropName, replanted: false };
        }

        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(currGranary.items ?? {}) };
        const used = computeWarehouseUsedSlots(nextItems);
        const room = Math.max(0, capacity - used);
        const stored = Math.min(rawYield, room);
        const wasted = rawYield - stored;
        const granaryFull = room <= 0;

        if (stored > 0) {
          nextItems[cropId] = (nextItems[cropId] ?? 0) + stored;
        }

        // 若开启自动续种且仓库有对应种子，自动消耗 1 粒续种；否则恢复休耕等待手动播种
        let replantedCropId: WarehouseItemId | null = null;
        if (target.autoReplant && cropDef?.seedId && (nextItems[cropDef.seedId] ?? 0) >= 1) {
          const leftSeed = (nextItems[cropDef.seedId] ?? 0) - 1;
          if (leftSeed <= 0) {
            delete nextItems[cropDef.seedId];
          } else {
            nextItems[cropDef.seedId] = leftSeed;
          }
          replantedCropId = cropId;
        }

        const nextUsed = computeWarehouseUsedSlots(nextItems);
        set({
          buildings: state.buildings.map((b) =>
            b.id === buildingId
              ? {
                  ...b,
                  plantedCropId: replantedCropId,
                  cropGrowth: 0,
                  totalHarvests: (b.totalHarvests ?? 0) + 1,
                  updatedAt: nowIso,
                }
              : b,
          ),
          ...(!replantedCropId
            ? {
                citizens: (state.citizens ?? []).map((c) =>
                  c.assignedFarmId === buildingId ? { ...c, assignedFarmId: null } : c,
                ),
              }
            : {}),
          granaryState: {
            ...currGranary,
            items: nextItems,
            storedGrain: nextUsed,
            totalGrainHarvested: currGranary.totalGrainHarvested + stored,
          },
          lastBuildFeedback: granaryFull
            ? `⚠️ 「丰饶物产库」已存满（${used}/${capacity}），请出售、烹调或叠建扩容！`
            : wasted > 0
              ? `${cropDef?.icon ?? '🌾'} 收获 +${stored} ${cropName}入库（库满溢出 ${wasted}）`
              : replantedCropId
                ? `${cropDef?.icon ?? '🌾'} 收获 +${stored} ${cropName}入库，并自动续种 1 粒种子！`
                : `${cropDef?.icon ?? '🌾'} 收获 +${stored} ${cropName}入库！（农田已休耕，可点击播种新种子）`,
        });
        return {
          ok: true,
          stored,
          wasted,
          noGranary: false,
          granaryFull,
          cropName,
          replanted: Boolean(replantedCropId),
        };
        };
        // 居民 AI 自动收割属于被动后台演化，不推进用户操作时间戳；用户手动收割则正常推进时间戳并立即上云
        return harvesterCitizenId ? withPassiveSystemMutation(runHarvest) : runHarvest();
      },

      buyMarketSeed: (seedId, qty = 1) => {
        const state = get();
        const marketBuilt = state.buildings.some(
          (b) =>
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleCode === 'wonder_market' &&
            isBuildingCompleted(b),
        );
        if (!marketBuilt) {
          return { ok: false, reason: '请先在主岛建成「拓荒集市」再购买种子！' };
        }
        const seedDef = getWarehouseItemDef(seedId);
        if (!seedDef || seedDef.category !== 'seed' || !seedDef.buyPriceAether) {
          return { ok: false, reason: '该商品不可购买' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        if (!isAgroItemUnlocked(seedId, curr.unlockedAgroIds)) {
          return { ok: false, reason: `「${seedDef.name}」为稀有种子，需通过探索者帆船远航或开启大陆遗迹宝箱解锁！` };
        }
        const capacity = computeHomelandGrainCapacity(state.buildings);
        if (capacity <= 0) {
          return { ok: false, reason: '请先在主岛建成「丰饶物产库」，购买的种子需存入物产库！' };
        }
        const count = Math.max(1, Math.floor(qty));
        const used = computeWarehouseUsedSlots(curr.items);
        if (used + count > capacity) {
          return { ok: false, reason: `物产库空间不足（剩余 ${Math.max(0, capacity - used)} 格，需 ${count} 格）` };
        }
        const totalCost = seedDef.buyPriceAether * count;
        if (state.habitState.resources.aether < totalCost) {
          return { ok: false, reason: `以太结晶不足（需 ${totalCost} 以太）` };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        nextItems[seedId] = (nextItems[seedId] ?? 0) + count;
        const nowIso = new Date().toISOString();
        set({
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether - totalCost,
            },
            updatedAt: nowIso,
          },
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
          },
          lastBuildFeedback: `${seedDef.icon} 已购入 ${count} 份「${seedDef.name}」并存入丰饶物产库（-${totalCost} 以太）`,
        });
        return { ok: true };
      },

      buyMarketLivestock: (speciesId) => {
        const state = get();
        const marketBuilt = state.buildings.some(
          (b) =>
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleCode === 'wonder_market' &&
            isBuildingCompleted(b),
        );
        if (!marketBuilt) {
          return { ok: false, reason: '请先建成「拓荒集市」再购买幼年牲畜！' };
        }
        const spDef = getLivestockSpeciesDef(speciesId);
        if (!spDef) return { ok: false, reason: '未知牲畜品种' };
        const curr = normalizeGranaryState(state.granaryState);
        if (!isAgroItemUnlocked(speciesId, curr.unlockedAgroIds)) {
          return { ok: false, reason: `「${spDef.name}」为稀有品种，需通过探索者帆船远航或大陆宝箱解锁！` };
        }
        const pastureCap = computeHomelandPastureCapacity(state.buildings);
        if (pastureCap <= 0) {
          return { ok: false, reason: '请先在主岛建成「星辉牧场」，购入的幼年牲畜将直接送入牧场！' };
        }
        const animals = curr.pastureAnimals ?? [];
        if (animals.length >= pastureCap) {
          return { ok: false, reason: `牧场已满（${animals.length}/${pastureCap}），增建「星辉牧场」可扩大畜栏容量！` };
        }
        if (state.habitState.resources.aether < spDef.buyPriceAether) {
          return { ok: false, reason: `以太结晶不足（需 ${spDef.buyPriceAether} 以太）` };
        }
        const nowIso = new Date().toISOString();
        const sameSpeciesCount = animals.filter((a) => a.speciesId === speciesId).length;
        const newAnimal: PastureAnimal = {
          id: generateUUID(),
          speciesId,
          name: `${spDef.babyName} #${sameSpeciesCount + 1}`,
          stage: 'juvenile',
          growthProgress: 0,
          produceProgress: 0,
          createdAt: nowIso,
        };
        set({
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether - spDef.buyPriceAether,
            },
            updatedAt: nowIso,
          },
          granaryState: {
            ...curr,
            pastureAnimals: [...animals, newAnimal],
          },
          lastBuildFeedback: `${spDef.icon} 已购入「${newAnimal.name}」并直接送入星辉牧场（-${spDef.buyPriceAether} 以太）！`,
        });
        return { ok: true };
      },

      sellWarehouseItem: (itemId, qty) => {
        const state = get();
        const marketBuilt = state.buildings.some(
          (b) =>
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleCode === 'wonder_market' &&
            isBuildingCompleted(b),
        );
        if (!marketBuilt) {
          return { ok: false, reason: '请先建成「拓荒集市」再出售物产！' };
        }
        const itemDef = getWarehouseItemDef(itemId);
        if (!itemDef || !itemDef.sellPriceAether) {
          return { ok: false, reason: '该物品暂不可出售' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const owned = curr.items?.[itemId] ?? 0;
        const count = Math.min(owned, Math.max(1, Math.floor(qty)));
        if (count <= 0) {
          return { ok: false, reason: '物产库中暂无该物品可售' };
        }
        const earnedAether = itemDef.sellPriceAether * count;
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (owned - count <= 0) {
          delete nextItems[itemId];
        } else {
          nextItems[itemId] = owned - count;
        }
        const nowIso = new Date().toISOString();
        set({
          habitState: {
            ...state.habitState,
            resources: {
              ...state.habitState.resources,
              aether: state.habitState.resources.aether + earnedAether,
            },
            updatedAt: nowIso,
          },
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
          },
          lastBuildFeedback: `💰 出售 ${count} 份「${itemDef.name}」，获得 +${earnedAether} 以太结晶！`,
        });
        return { ok: true, earnedAether };
      },

      collectPastureProduce: (animalId) => {
        const state = get();
        const capacity = computeHomelandGrainCapacity(state.buildings);
        if (capacity <= 0) {
          return {
            ok: false,
            reason: '⚠️ 主岛尚未建成「丰饶物产库」，收集的畜牧产物无法存放！请先建成物产库。',
          };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const animals = curr.pastureAnimals ?? [];
        const target = animals.find((a) => a.id === animalId);
        if (!target || target.stage !== 'adult') {
          return { ok: false, reason: '该牲畜尚未成年' };
        }
        const spDef = getLivestockSpeciesDef(target.speciesId);
        if (!spDef) return { ok: false, reason: '未知品种' };

        const cyclesDone = target.produceCyclesDone ?? 0;
        const isFinalStage = cyclesDone >= spDef.maxProduceCycles;
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        const room = Math.max(0, capacity - computeWarehouseUsedSlots(nextItems));
        if (room <= 0) {
          return { ok: false, reason: '「丰饶物产库」已存满，请先出售、烹调或叠建扩容！' };
        }

        if (isFinalStage) {
          // 产期已满：最终出栏收获对应肉类/珍品并腾出畜栏
          const finalDef = getWarehouseItemDef(spDef.finalHarvestItemId);
          const stored = Math.min(spDef.finalHarvestYield, room);
          nextItems[spDef.finalHarvestItemId] = (nextItems[spDef.finalHarvestItemId] ?? 0) + stored;
          set({
            granaryState: {
              ...curr,
              items: nextItems,
              storedGrain: computeWarehouseUsedSlots(nextItems),
              totalGrainHarvested: curr.totalGrainHarvested + stored,
              pastureAnimals: animals.filter((a) => a.id !== animalId),
            },
            lastBuildFeedback: `${finalDef?.icon ?? '🥩'} 「${target.name}」圆满出栏，收获 +${stored}「${finalDef?.name ?? '肉类'}」入库并腾出 1 个畜栏！`,
          });
          return {
            ok: true,
            stored,
            isFinalHarvest: true,
            itemName: finalDef?.name,
            itemIcon: finalDef?.icon,
          };
        }

        if (target.produceProgress < 100) {
          return { ok: false, reason: '该牲畜尚未产出可收集物产' };
        }
        const prodDef = getWarehouseItemDef(spDef.productItemId);
        const stored = Math.min(spDef.productYield, room);
        nextItems[spDef.productItemId] = (nextItems[spDef.productItemId] ?? 0) + stored;
        const nextCycles = cyclesDone + 1;
        const reachedFinalStage = nextCycles >= spDef.maxProduceCycles;
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
            totalGrainHarvested: curr.totalGrainHarvested + stored,
            pastureAnimals: animals.map((a) =>
              a.id === animalId
                ? {
                    ...a,
                    produceCyclesDone: nextCycles,
                    produceProgress: reachedFinalStage ? 100 : 0,
                  }
                : a,
            ),
          },
          lastBuildFeedback: reachedFinalStage
            ? `${prodDef?.icon ?? '🥛'} 收集最后一次 +${stored}「${prodDef?.name ?? '畜产'}」！「${target.name}」已达产期上限，可出栏收获肉类或先繁育幼崽！`
            : `${prodDef?.icon ?? '🥛'} 收集 +${stored}「${prodDef?.name ?? '畜产'}」入库（剩余可产出 ${spDef.maxProduceCycles - nextCycles} 次）！`,
        });
        return {
          ok: true,
          stored,
          isFinalHarvest: false,
          reachedFinalStage,
          itemName: prodDef?.name,
          itemIcon: prodDef?.icon,
        };
      },

      collectAllPastureProduce: () => {
        const state = get();
        const capacity = computeHomelandGrainCapacity(state.buildings);
        if (capacity <= 0) {
          return {
            ok: false,
            totalStored: 0,
            reason: '⚠️ 尚未建成「丰饶物产库」，畜牧产物无处存放！请先建成物产库。',
          };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const animals = curr.pastureAnimals ?? [];
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        let used = computeWarehouseUsedSlots(nextItems);
        let totalStored = 0;
        const nextAnimals = animals.map((a) => {
          const spDef = getLivestockSpeciesDef(a.speciesId);
          if (!spDef) return a;
          const cyclesDone = a.produceCyclesDone ?? 0;
          // 一键收集仅收集常规畜产，不误收已满产期的出栏个体（方便玩家先留种繁育再出栏）
          if (a.stage !== 'adult' || cyclesDone >= spDef.maxProduceCycles || a.produceProgress < 100) {
            return a;
          }
          const room = Math.max(0, capacity - used);
          if (room <= 0) return a;
          const stored = Math.min(spDef.productYield, room);
          nextItems[spDef.productItemId] = (nextItems[spDef.productItemId] ?? 0) + stored;
          used += stored;
          totalStored += stored;
          const nextCycles = cyclesDone + 1;
          return {
            ...a,
            produceCyclesDone: nextCycles,
            produceProgress: nextCycles >= spDef.maxProduceCycles ? 100 : 0,
          };
        });
        if (totalStored <= 0) {
          return { ok: false, totalStored: 0, reason: '暂无可收集的常规畜产或物产库已满' };
        }
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: used,
            totalGrainHarvested: curr.totalGrainHarvested + totalStored,
            pastureAnimals: nextAnimals,
          },
          lastBuildFeedback: `🥛 已一键收集 ${totalStored} 份常规畜牧产物存入丰饶物产库！`,
        });
        return { ok: true, totalStored };
      },

      harvestAllFinalPastureAnimals: () => {
        const state = get();
        const capacity = computeHomelandGrainCapacity(state.buildings);
        if (capacity <= 0) {
          return {
            ok: false,
            totalStored: 0,
            harvestedAnimals: 0,
            reason: '⚠️ 尚未建成「丰饶物产库」，肉类无处存放！请先建成物产库。',
          };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const animals = curr.pastureAnimals ?? [];
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        let used = computeWarehouseUsedSlots(nextItems);
        let totalStored = 0;
        let harvestedAnimals = 0;
        const remainingAnimals: PastureAnimal[] = [];
        for (const a of animals) {
          const spDef = getLivestockSpeciesDef(a.speciesId);
          const isFinal =
            Boolean(spDef) &&
            a.stage === 'adult' &&
            (a.produceCyclesDone ?? 0) >= spDef!.maxProduceCycles;
          if (!isFinal || !spDef) {
            remainingAnimals.push(a);
            continue;
          }
          const room = Math.max(0, capacity - used);
          if (room <= 0) {
            remainingAnimals.push(a);
            continue;
          }
          const stored = Math.min(spDef.finalHarvestYield, room);
          nextItems[spDef.finalHarvestItemId] = (nextItems[spDef.finalHarvestItemId] ?? 0) + stored;
          used += stored;
          totalStored += stored;
          harvestedAnimals += 1;
        }
        if (harvestedAnimals <= 0) {
          return {
            ok: false,
            totalStored: 0,
            harvestedAnimals: 0,
            reason: '暂无可出栏收获肉类的牲畜或物产库已满',
          };
        }
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: used,
            totalGrainHarvested: curr.totalGrainHarvested + totalStored,
            pastureAnimals: remainingAnimals,
          },
          lastBuildFeedback: `🥩 已收获 ${harvestedAnimals} 只圆满出栏牲畜，获得 ${totalStored} 份肉类/珍品入库并腾出畜栏！`,
        });
        return { ok: true, totalStored, harvestedAnimals };
      },

      breedPastureSpecies: (speciesId) => {
        const state = get();
        const pastureCap = computeHomelandPastureCapacity(state.buildings);
        const curr = normalizeGranaryState(state.granaryState);
        const animals = curr.pastureAnimals ?? [];
        if (animals.length >= pastureCap) {
          return { ok: false, reason: `牧场畜栏已满（${animals.length}/${pastureCap}），增建星辉牧场后即可继续繁殖！` };
        }
        const spDef = getLivestockSpeciesDef(speciesId);
        if (!spDef) return { ok: false, reason: '未知品种' };
        const nowMs = Date.now();
        const readyParents = animals.filter(
          (a) =>
            a.speciesId === speciesId &&
            a.stage === 'adult' &&
            nowMs - (a.lastBredAtMs ?? 0) >= 60_000,
        );
        if (readyParents.length < 2) {
          return {
            ok: false,
            reason: `需要至少 2 只成年且不在繁育冷却中的「${spDef.name}」才可繁殖新幼崽！`,
          };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        for (const [feedId, reqQty] of Object.entries(spDef.breedFeedCost)) {
          const need = reqQty ?? 0;
          if ((nextItems[feedId as WarehouseItemId] ?? 0) < need) {
            const fDef = getWarehouseItemDef(feedId as WarehouseItemId);
            return {
              ok: false,
              reason: `繁殖饲料不足：需要 ${need} 份「${fDef?.name ?? feedId}」`,
            };
          }
        }
        for (const [feedId, reqQty] of Object.entries(spDef.breedFeedCost)) {
          const need = reqQty ?? 0;
          const k = feedId as WarehouseItemId;
          const rem = (nextItems[k] ?? 0) - need;
          if (rem <= 0) delete nextItems[k];
          else nextItems[k] = rem;
        }
        const parentIds = new Set([readyParents[0]!.id, readyParents[1]!.id]);
        const sameSpeciesCount = animals.filter((a) => a.speciesId === speciesId).length;
        const baby: PastureAnimal = {
          id: generateUUID(),
          speciesId,
          name: `${spDef.babyName} #${sameSpeciesCount + 1}`,
          stage: 'juvenile',
          growthProgress: 0,
          produceProgress: 0,
          createdAt: new Date(nowMs).toISOString(),
        };
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
            pastureAnimals: [
              ...animals.map((a) =>
                parentIds.has(a.id) ? { ...a, lastBredAtMs: nowMs } : a,
              ),
              baby,
            ],
          },
          lastBuildFeedback: `💕 「${spDef.name}」喜添新丁！幼崽「${baby.name}」已在星辉牧场诞生！`,
        });
        return { ok: true };
      },

      cookDish: (recipeId, times = 1) => {
        const state = get();
        const kitchenBuilt = state.buildings.some(
          (b) =>
            !b.isDeleted &&
            b.locationId === 'homeland' &&
            b.moduleCode === 'wonder_kitchen' &&
            isBuildingCompleted(b),
        );
        if (!kitchenBuilt) {
          return { ok: false, reason: '请先建成「星火厨房」再烹调料理！' };
        }
        const capacity = computeHomelandGrainCapacity(state.buildings);
        if (capacity <= 0) {
          return { ok: false, reason: '请先建成「丰饶物产库」，烹制好的料理需存放在物产库中！' };
        }
        const recipe = getCulinaryRecipeDef(recipeId);
        if (!recipe) return { ok: false, reason: '未知料理配方' };
        const curr = normalizeGranaryState(state.granaryState);
        if (!isAgroItemUnlocked(recipeId, curr.unlockedAgroIds)) {
          return { ok: false, reason: `「${recipe.name}」为稀有食谱，需通过远航或宝箱解锁！` };
        }
        const batch = Math.max(1, Math.floor(times));
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        let totalConsumed = 0;
        for (const [ingId, reqQty] of Object.entries(recipe.ingredients)) {
          const need = (reqQty ?? 0) * batch;
          if ((nextItems[ingId as WarehouseItemId] ?? 0) < need) {
            const ingDef = getWarehouseItemDef(ingId as WarehouseItemId);
            return { ok: false, reason: `食材不足：需要 ${need} 份「${ingDef?.name ?? ingId}」` };
          }
          totalConsumed += need;
        }
        const totalOut = recipe.outputQty * batch;
        const usedNow = computeWarehouseUsedSlots(nextItems);
        if (usedNow - totalConsumed + totalOut > capacity) {
          return { ok: false, reason: '「丰饶物产库」剩余空间不足，无法存放烹制出的料理！' };
        }
        for (const [ingId, reqQty] of Object.entries(recipe.ingredients)) {
          const k = ingId as WarehouseItemId;
          const rem = (nextItems[k] ?? 0) - (reqQty ?? 0) * batch;
          if (rem <= 0) delete nextItems[k];
          else nextItems[k] = rem;
        }
        nextItems[recipeId] = (nextItems[recipeId] ?? 0) + totalOut;
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
          },
          lastBuildFeedback: `${recipe.icon} 烹调出 ${totalOut} 份「${recipe.name}」并存入物产库（食用可 +${recipe.happinessBoost} 幸福度）！`,
        });
        return { ok: true };
      },

      stockTavernFood: (itemId, qty) => {
        const state = get();
        if (!hasBuiltTavern(state.buildings)) {
          return { ok: false, reason: '请先建成「暖灯小馆」再上架食物！' };
        }
        const itemDef = getWarehouseItemDef(itemId);
        if (!itemDef || !itemDef.happinessBoost) {
          return { ok: false, reason: '该物品不可作为餐馆食物提供给居民' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const owned = curr.items?.[itemId] ?? 0;
        const count = Math.min(owned, Math.max(1, Math.floor(qty)));
        if (count <= 0) {
          return { ok: false, reason: '物产库中暂无该食物可上架' };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (owned - count <= 0) delete nextItems[itemId];
        else nextItems[itemId] = owned - count;
        const nextMenu: Partial<Record<WarehouseItemId, number>> = { ...(curr.tavernMenu ?? {}) };
        nextMenu[itemId] = (nextMenu[itemId] ?? 0) + count;
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            tavernMenu: nextMenu,
            storedGrain: computeWarehouseUsedSlots(nextItems),
          },
          lastBuildFeedback: `🍽️ 已将 ${count} 份「${itemDef.name}」摆上暖灯小馆餐台！`,
        });
        return { ok: true };
      },

      removeTavernFood: (itemId, qty) => {
        const state = get();
        const curr = normalizeGranaryState(state.granaryState);
        const onMenu = curr.tavernMenu?.[itemId] ?? 0;
        const count = Math.min(onMenu, Math.max(1, Math.floor(qty)));
        if (count <= 0) return { ok: false, reason: '餐台上无此食物' };
        const cap = computeHomelandGrainCapacity(state.buildings);
        const used = computeWarehouseUsedSlots(curr.items);
        if (used + count > cap) {
          return { ok: false, reason: '丰饶物产库空间不足，无法收回餐台食物' };
        }
        const nextMenu: Partial<Record<WarehouseItemId, number>> = { ...(curr.tavernMenu ?? {}) };
        if (onMenu - count <= 0) delete nextMenu[itemId];
        else nextMenu[itemId] = onMenu - count;
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        nextItems[itemId] = (nextItems[itemId] ?? 0) + count;
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            tavernMenu: nextMenu,
            storedGrain: computeWarehouseUsedSlots(nextItems),
          },
        });
        return { ok: true };
      },

      setTavernServingMode: (mode) => {
        const state = get();
        const curr = normalizeGranaryState(state.granaryState);
        set({
          granaryState: {
            ...curr,
            tavernServingMode: mode,
          },
          lastBuildFeedback:
            mode === 'smart'
              ? '🍽️ 暖灯小馆已切换为「日常省粮模式」：居民将按幸福度缺口智能挑菜，杜绝浪费。'
              : '🎉 暖灯小馆已切换为「盛宴狂欢模式」：居民将优先享用顶级料理，把溢出幸福转化为超长美食余韵！',
        });
      },

      tickHomelandLivingEconomy: (deltaSeconds, options) => {
        withPassiveSystemMutation(() => {
        const state = get();
        if (!state.hasHydrated || deltaSeconds <= 0) return;

        // =====================================================================
        // 0. 后台/离线/非主岛视图全天候步进模拟：农田生长、居民施工与照料、自动收割续种、完工自动接续下一项工作
        // =====================================================================
        const agroBuildDeltaSec = Math.max(
          0,
          Math.min(72 * 3600, options?.agroBuildDeltaSec ?? deltaSeconds),
        );
        const offlineCompletedNames: string[] = [];
        let offlineHarvestTotal = 0;

        if (agroBuildDeltaSec >= 1) {
          const stepSec =
            agroBuildDeltaSec <= 3600 ? 10 : agroBuildDeltaSec <= 24 * 3600 ? 30 : 60;
          let remainingWorkSec = agroBuildDeltaSec;
          let safetyIter = 0;

          while (remainingWorkSec > 0 && safetyIter < 1500) {
            safetyIter += 1;
            const dt = Math.min(stepSec, remainingWorkSec);
            remainingWorkSec -= dt;

            const curState = get();
            const curBuildings = curState.buildings;
            const curCitizens = curState.citizens ?? [];
            const curGranary = normalizeGranaryState(curState.granaryState);
            const curTeaMult = isTeaBuffActive(curGranary) ? 1.5 : 1.0;
            const granaryCap = computeHomelandGrainCapacity(curBuildings);
            const granaryBuilt = granaryCap > 0;
            const granaryUsed = computeWarehouseUsedSlots(curGranary.items);
            const granaryHasRoom = granaryBuilt && granaryUsed < granaryCap;

            // A. 先为已完成失效任务或原本空闲的工匠/农夫自动匹配待完成工作
            let reassignedAny = false;
            const workingCitizens = curCitizens.map((c) => {
              let nextC = c;
              const prevBuildId = c.assignedBuildId ?? null;
              const prevFarmId = c.assignedFarmId ?? null;
              let hadFinishedTask: 'build' | 'farm' | null = null;

              if (prevBuildId) {
                const site = curBuildings.find(
                  (b) => b.id === prevBuildId && !b.isDeleted && b.locationId === 'homeland',
                );
                if (!site || !isBuildingActiveConstructionSite(site)) {
                  nextC = { ...nextC, assignedBuildId: null };
                  hadFinishedTask = 'build';
                  reassignedAny = true;
                }
              }
              if (prevFarmId) {
                const farm = curBuildings.find(
                  (b) => b.id === prevFarmId && !b.isDeleted && b.locationId === 'homeland',
                );
                const ripeAndBlocked = Boolean(farm && isFarmlandRipe(farm) && !granaryHasRoom);
                if (!farm || (!isFarmlandGrowing(farm) && !isFarmlandRipe(farm)) || ripeAndBlocked) {
                  nextC = { ...nextC, assignedFarmId: null };
                  hadFinishedTask = 'farm';
                  reassignedAny = true;
                }
              }

              // 完工居民（不限职业）或空闲工匠/农夫：自动前往地图上其他待完成的工作
              if (
                !nextC.assignedBuildId &&
                !nextC.assignedFarmId &&
                (hadFinishedTask !== null ||
                  nextC.profession === 'builder' ||
                  nextC.profession === 'farmer')
              ) {
                const picked = pickNextHomelandWorkForCitizen({
                  citizen: nextC,
                  buildings: curBuildings,
                  citizens: curCitizens,
                  granaryBuilt,
                  granaryHasRoom,
                  preferKind: hadFinishedTask ?? undefined,
                });
                if (picked) {
                  reassignedAny = true;
                  nextC =
                    picked.kind === 'build'
                      ? { ...nextC, assignedBuildId: picked.building.id, assignedFarmId: null }
                      : { ...nextC, assignedFarmId: picked.building.id, assignedBuildId: null };
                }
              }
              return nextC;
            });

            if (reassignedAny) {
              set({ citizens: workingCitizens });
            }

            // B. 推进所有已播种农田的 24/7 自然生长 + 居民照料加速
            const farmDeltas: Record<string, number> = {};
            for (const b of curBuildings) {
              if (!b.isDeleted && b.locationId === 'homeland' && isFarmlandGrowing(b)) {
                farmDeltas[b.id] = (farmDeltas[b.id] ?? 0) + FARMLAND_NATURAL_GROWTH_PER_SEC * dt;
              }
            }

            const buildDeltas = new Map<string, number>();
            const ripeHarvestPairs: Array<{ readonly farmId: EntityId; readonly citizenId: EntityId }> = [];

            for (const c of workingCitizens) {
              const contentMult = isCitizenContent(c) ? CITIZEN_CONTENT_WORK_MULTIPLIER : 1.0;
              if (c.assignedBuildId) {
                const site = curBuildings.find(
                  (b) =>
                    b.id === c.assignedBuildId &&
                    !b.isDeleted &&
                    b.locationId === 'homeland' &&
                    isBuildingActiveConstructionSite(b),
                );
                if (site) {
                  const profMeta = CITIZEN_PROFESSION_META[c.profession ?? 'novice'];
                  const speedMult =
                    (c.professionTier ?? 1) >= 2
                      ? profMeta.masterBuildSpeedMultiplier
                      : profMeta.buildSpeedMultiplier;
                  const durSec = Math.max(8, site.constructionDurationSec ?? 20);
                  const dProg = (100 / durSec) * speedMult * curTeaMult * contentMult * dt;
                  buildDeltas.set(site.id, (buildDeltas.get(site.id) ?? 0) + dProg);
                }
              } else if (c.assignedFarmId) {
                const farm = curBuildings.find(
                  (b) => b.id === c.assignedFarmId && !b.isDeleted && b.locationId === 'homeland',
                );
                if (farm && isFarmlandRipe(farm)) {
                  if (granaryHasRoom) {
                    ripeHarvestPairs.push({ farmId: farm.id, citizenId: c.id });
                  }
                } else if (farm && isFarmlandGrowing(farm)) {
                  const tendSpeed =
                    getCitizenFarmTendSpeedPerSec(c.profession, c.professionTier) *
                    curTeaMult *
                    contentMult;
                  farmDeltas[farm.id] = (farmDeltas[farm.id] ?? 0) + tendSpeed * dt;
                }
              }
            }

            // 应用农田生长
            if (Object.keys(farmDeltas).length > 0) {
              get().advanceFarmlandGrowth(farmDeltas);
            }

            // 推进建造进度，并记录离线完工的建筑名；完工居民立即在下一时间片（或立刻）接续下个工地/农田
            const justFreedCitizenHints = new Map<EntityId, 'build' | 'farm'>();
            for (const [siteId, dProg] of buildDeltas.entries()) {
              const beforeSite = get().buildings.find((b) => b.id === siteId);
              const res = get().advanceBuildingConstruction(siteId, dProg);
              if (res.completed && beforeSite) {
                const bpDef = getBlueprintDef(beforeSite.moduleCode);
                offlineCompletedNames.push(beforeSite.label ?? bpDef?.label ?? '新建筑');
                for (const c of workingCitizens) {
                  if (c.assignedBuildId === siteId) {
                    justFreedCitizenHints.set(c.id, 'build');
                  }
                }
              }
            }

            // 成熟农田自动由照料居民收割（若开启自动续种则保持原田续种，否则释放居民自动接续下一块田/工地）
            const harvestedFarmIds = new Set<string>();
            for (const pair of ripeHarvestPairs) {
              if (harvestedFarmIds.has(pair.farmId)) continue;
              harvestedFarmIds.add(pair.farmId);
              const res = get().harvestFarmland(pair.farmId, pair.citizenId);
              if (res.ok) {
                offlineHarvestTotal += res.stored;
                if (!res.replanted) {
                  for (const c of workingCitizens) {
                    if (c.assignedFarmId === pair.farmId) {
                      justFreedCitizenHints.set(c.id, 'farm');
                    }
                  }
                }
              }
            }

            // 立刻把本时间片刚完工的居民派往下一项待完成任务（避免浪费最后一片或延迟接续）
            if (justFreedCitizenHints.size > 0) {
              const latestAfter = get();
              const latestGranary = normalizeGranaryState(latestAfter.granaryState);
              const latestCap = computeHomelandGrainCapacity(latestAfter.buildings);
              const latestHasRoom =
                latestCap > 0 && computeWarehouseUsedSlots(latestGranary.items) < latestCap;
              let chainedCitizens = [...(latestAfter.citizens ?? [])];
              let chainedAny = false;
              for (let idx = 0; idx < chainedCitizens.length; idx += 1) {
                const c = chainedCitizens[idx]!;
                const hint = justFreedCitizenHints.get(c.id);
                if (!hint || c.assignedBuildId || c.assignedFarmId) continue;
                const picked = pickNextHomelandWorkForCitizen({
                  citizen: c,
                  buildings: latestAfter.buildings,
                  citizens: chainedCitizens,
                  granaryBuilt: latestCap > 0,
                  granaryHasRoom: latestHasRoom,
                  preferKind: hint,
                });
                if (picked) {
                  chainedAny = true;
                  chainedCitizens[idx] =
                    picked.kind === 'build'
                      ? { ...c, assignedBuildId: picked.building.id, assignedFarmId: null }
                      : { ...c, assignedFarmId: picked.building.id, assignedBuildId: null };
                }
              }
              if (chainedAny) {
                set({ citizens: chainedCitizens });
              }
            }

            // 早停优化：若已无任何在建工地、无已播种成长中/成熟农田，则无需空转剩余时间片
            const afterState = get();
            const hasAnyOngoingAgroOrBuild = afterState.buildings.some(
              (b) =>
                !b.isDeleted &&
                b.locationId === 'homeland' &&
                (isBuildingActiveConstructionSite(b) ||
                  isFarmlandGrowing(b) ||
                  (isFarmlandRipe(b) &&
                    computeHomelandGrainCapacity(afterState.buildings) >
                      computeWarehouseUsedSlots(afterState.granaryState?.items))),
            );
            if (!hasAnyOngoingAgroOrBuild) {
              break;
            }
          }
        }

        const freshState = get();
        const curr = normalizeGranaryState(freshState.granaryState);
        const teaMult = isTeaBuffActive(curr) ? 1.5 : 1.0;
        const citizens = freshState.citizens ?? [];
        const allCitizensContent =
          citizens.length > 0 && citizens.every((c) => isCitizenContent(c));
        const pastureSpeedMult =
          teaMult * (allCitizensContent ? CITIZEN_CONTENT_WORK_MULTIPLIER : 1.0);
        let granaryChanged = false;

        // 1. 牧场动物全天候生长与畜产积累（已调整为原速度 1/10，全城居民「心满意足」额外 +20% 效率）
        const pastureCap = computeHomelandPastureCapacity(freshState.buildings);
        let nextAnimals = curr.pastureAnimals ?? [];
        if (pastureCap > 0 && nextAnimals.length > 0) {
          nextAnimals = nextAnimals.map((a) => {
            const spDef = getLivestockSpeciesDef(a.speciesId);
            if (!spDef) return a;
            if (a.stage === 'juvenile') {
              const inc =
                (deltaSeconds / Math.max(30, spDef.matureDurationSec)) * 100 * pastureSpeedMult;
              const nextG = Math.min(100, Number((a.growthProgress + inc).toFixed(2)));
              granaryChanged = true;
              if (nextG >= 100) {
                return {
                  ...a,
                  name: a.name.replace(spDef.babyName, spDef.name),
                  stage: 'adult' as const,
                  growthProgress: 100,
                };
              }
              return { ...a, growthProgress: nextG };
            }
            if ((a.produceCyclesDone ?? 0) >= spDef.maxProduceCycles) {
              return a.produceProgress < 100 ? { ...a, produceProgress: 100 } : a;
            }
            if (a.produceProgress < 100) {
              const inc =
                (deltaSeconds / Math.max(30, spDef.produceDurationSec)) * 100 * pastureSpeedMult;
              const nextP = Math.min(100, Number((a.produceProgress + inc).toFixed(2)));
              granaryChanged = true;
              return { ...a, produceProgress: nextP };
            }
            return a;
          });
        }

        // 2. 居民全天候持续消耗餐馆食物、溢出转美食余韵与幸福度演化（无论在线、专注还是离线离开应用均按真实时间演化！）
        const nowWallMs = Date.now();
        const tavernBuilt = hasBuiltTavern(freshState.buildings);
        const servingMode: TavernServingMode = curr.tavernServingMode ?? 'smart';
        const nextMenu: Partial<Record<WarehouseItemId, number>> = { ...(curr.tavernMenu ?? {}) };
        const countMenuDishes = (menu: Partial<Record<WarehouseItemId, number>>): number => {
          let total = 0;
          for (const qty of Object.values(menu)) {
            if (typeof qty === 'number' && qty > 0) total += Math.floor(qty);
          }
          return total;
        };
        const prevTavernDishTotal = countMenuDishes(nextMenu);
        let citizensChanged = false;
        let departedNames: string[] = [];
        const newlyDepartedRecords: DepartedCitizenRecord[] = [];
        let lowHappinessWarn: string | null = null;
        const departedNowIso = new Date().toISOString();

        const survivingCitizens: HomelandCitizen[] = [];
        if (citizens.length > 0) {
          for (const c of citizens) {
            let nextAfterglow = Math.max(0, c.afterglowSeconds ?? 0);
            let nextHunger = c.hungerProgress ?? 0;
            let nextHappiness = c.happiness ?? 80;
            let nextLastMeal = c.lastMealName;
            let remainingSec = deltaSeconds;
            let guardLoops = 0;

            while (remainingSec > 0 && nextHappiness > 0 && guardLoops < 1200) {
              guardLoops += 1;
              if (nextAfterglow > 0) {
                // 美食余韵/饱腹护盾生效期间：按实际经过秒数消耗余韵，期间幸福度不掉、不饿、不消耗餐台食物
                const consumed = Math.min(remainingSec, nextAfterglow);
                nextAfterglow = Math.max(0, Number((nextAfterglow - consumed).toFixed(1)));
                remainingSec -= consumed;
                nextHunger = 0;
                citizensChanged = true;
                continue;
              }

              const secToNextCycle = Math.max(
                0.1,
                ((100 - nextHunger) / 100) * CITIZEN_HUNGER_CYCLE_SEC,
              );
              if (remainingSec < secToNextCycle) {
                nextHunger = Math.min(
                  99.9,
                  nextHunger + (remainingSec / CITIZEN_HUNGER_CYCLE_SEC) * 100,
                );
                remainingSec = 0;
                citizensChanged = true;
                break;
              }

              // 推进完一个完整饥饿周期
              remainingSec -= secToNextCycle;
              nextHunger = 0;
              nextHappiness = Math.max(0, nextHappiness - 2);
              citizensChanged = true;

              // 仅当幸福度 ≤ 80 时前往「暖灯小馆」用餐（满值或高幸福绝不乱吃浪费）
              if (nextHappiness <= CITIZEN_EAT_HAPPINESS_THRESHOLD && tavernBuilt) {
                const availableDishes: { readonly id: WarehouseItemId; readonly boost: number }[] =
                  [];
                for (const [k, qty] of Object.entries(nextMenu)) {
                  if ((qty ?? 0) <= 0) continue;
                  const def = getWarehouseItemDef(k as WarehouseItemId);
                  const boost = def?.happinessBoost ?? 0;
                  if (boost > 0) {
                    availableDishes.push({ id: k as WarehouseItemId, boost });
                  }
                }

                let chosenDish: { readonly id: WarehouseItemId; readonly boost: number } | null =
                  null;
                if (availableDishes.length > 0) {
                  if (servingMode === 'feast') {
                    availableDishes.sort((a, b) => b.boost - a.boost);
                    chosenDish = availableDishes[0]!;
                  } else {
                    const deficit = Math.max(1, 100 - nextHappiness);
                    availableDishes.sort((a, b) => {
                      const diffA = Math.abs(a.boost - deficit);
                      const diffB = Math.abs(b.boost - deficit);
                      if (diffA !== diffB) return diffA - diffB;
                      return b.boost - a.boost;
                    });
                    chosenDish = availableDishes[0]!;
                  }
                }

                if (chosenDish) {
                  const rem = (nextMenu[chosenDish.id] ?? 0) - 1;
                  if (rem <= 0) delete nextMenu[chosenDish.id];
                  else nextMenu[chosenDish.id] = rem;

                  const rawTotal = nextHappiness + chosenDish.boost;
                  if (rawTotal > 100) {
                    const overflow = rawTotal - 100;
                    nextHappiness = 100;
                    nextAfterglow = Math.min(
                      MAX_CITIZEN_AFTERGLOW_SEC,
                      Number(
                        (
                          nextAfterglow +
                          overflow * HAPPINESS_OVERFLOW_AFTERGLOW_SEC_PER_POINT
                        ).toFixed(1),
                      ),
                    );
                  } else {
                    nextHappiness = rawTotal;
                  }
                  nextLastMeal = getWarehouseItemDef(chosenDish.id)?.name;
                  granaryChanged = true;
                }
              }
            }

            if (nextHappiness > 0 && nextHappiness <= 28 && !lowHappinessWarn) {
              lowHappinessWarn = tavernBuilt
                ? `⚠️ 居民「${c.name}」很久没吃到美食，幸福度仅剩 ${nextHappiness}！请尽快在「暖灯小馆」补充食物。`
                : `⚠️ 居民「${c.name}」幸福度仅剩 ${nextHappiness}！请尽快建成「暖灯小馆」并上架美食。`;
            }

            if (nextHappiness <= 0) {
              departedNames.push(c.name);
              const nextDepCount = (c.pastDepartureCount ?? 0) + 1;
              newlyDepartedRecords.push({
                citizen: {
                  ...c,
                  happiness: 0,
                  afterglowSeconds: 0,
                  hungerProgress: 0,
                  pastDepartureCount: nextDepCount,
                },
                departedAt: departedNowIso,
                reason: 'low_happiness',
                departureCount: nextDepCount,
              });
              granaryChanged = true;
            } else {
              survivingCitizens.push({
                ...c,
                happiness: nextHappiness,
                afterglowSeconds: nextAfterglow,
                hungerProgress: Number(nextHunger.toFixed(1)),
                lastMealName: nextLastMeal,
              });
            }
          }
        }

        const nextTavernDishTotal = countMenuDishes(nextMenu);
        const tavernJustDepleted =
          tavernBuilt && prevTavernDishTotal > 0 && nextTavernDishTotal === 0;
        const tavernEmptyFeedback = tavernJustDepleted
          ? '🍽️ 「暖灯小馆」餐台上的食物已全部耗尽！请尽快烹调并补货，避免居民幸福度下降。'
          : null;

        if (tavernJustDepleted && typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('terra:tavern-empty', {
              detail: {
                title: '🍽️ 暖灯小馆存粮已耗尽',
                body: `餐台上的美食已被 ${Math.max(1, survivingCitizens.length)} 位居民吃光啦！长时间吃不到食物会降低幸福度，快回主城做饭补货吧。`,
                atMs: nowWallMs,
              },
            }),
          );
        }

        const stampChanged = (curr.lastLivingEconomyAtMs ?? 0) !== nowWallMs;
        if (!granaryChanged && !citizensChanged && !stampChanged) return;

        const nextCompanionId =
          citizensChanged &&
          freshState.studyCompanionId &&
          !survivingCitizens.some((c) => c.id === freshState.studyCompanionId)
            ? (survivingCitizens[0]?.id ?? null)
            : (freshState.studyCompanionId ?? null);

        const nextSelectedIds = citizensChanged
          ? freshState.selectedCitizenIds.filter((id) =>
              survivingCitizens.some((c) => c.id === id),
            )
          : freshState.selectedCitizenIds;

        const offlineWorkSummary =
          agroBuildDeltaSec >= 30 && (offlineCompletedNames.length > 0 || offlineHarvestTotal > 0)
            ? `✨ 离线期间居民仍在辛勤劳作：${[
                offlineCompletedNames.length > 0
                  ? `建成「${offlineCompletedNames.slice(0, 2).join('、')}${offlineCompletedNames.length > 2 ? ` 等${offlineCompletedNames.length}座` : ''}」`
                  : '',
                offlineHarvestTotal > 0 ? `自动收割入库 +${offlineHarvestTotal} 份作物` : '',
              ]
                .filter(Boolean)
                .join('，')}！`
            : null;

        set({
          granaryState: {
            ...curr,
            tavernMenu: nextMenu,
            pastureAnimals: nextAnimals,
            lastLivingEconomyAtMs: nowWallMs,
            departedCitizensCount:
              (curr.departedCitizensCount ?? 0) + departedNames.length,
            departedCitizens:
              newlyDepartedRecords.length > 0
                ? [
                    ...newlyDepartedRecords,
                    ...(curr.departedCitizens ?? []).filter(
                      (prev) =>
                        !newlyDepartedRecords.some((n) => n.citizen.id === prev.citizen.id),
                    ),
                  ]
                : (curr.departedCitizens ?? []),
          },
          ...(citizensChanged
            ? {
                citizens: survivingCitizens,
                studyCompanionId: nextCompanionId,
                selectedCitizenIds: nextSelectedIds,
              }
            : {}),
          ...(departedNames.length > 0
            ? {
                lastBuildFeedback:
                  survivingCitizens.length === 0
                    ? `💔 居民「${departedNames.join('、')}」因幸福度归零离开了主城！可在「拓荒驿馆」花费更多资源请回昔日伙伴，或点击底部「点亮港灯免费召唤新拓荒者」。`
                    : `💔 居民「${departedNames.join('、')}」因长期吃不到食物、幸福度归零离开了主城！可在「拓荒驿馆」花费更多资源请回，请尽快在「暖灯小馆」补充美食。`,
              }
            : tavernEmptyFeedback
              ? { lastBuildFeedback: tavernEmptyFeedback }
              : lowHappinessWarn
                ? { lastBuildFeedback: lowHappinessWarn }
                : offlineWorkSummary
                  ? { lastBuildFeedback: offlineWorkSummary }
                  : {}),
        });
        });
      },

      recallPioneerAtHarbor: () => {
        const state = get();
        if ((state.citizens ?? []).length > 0) {
          return { ok: false, reason: '主岛已有居民，如需招募更多伙伴请建造「拓荒驿馆」！' };
        }
        const nowIso = new Date().toISOString();
        const newcomer: HomelandCitizen = {
          id: generateUUID(),
          name: 'Pammy',
          role: '见习新民',
          outfit: 'scholar',
          profession: 'novice',
          professionTier: 1,
          homeX: -48,
          homeY: -44,
          exp: 0,
          affinity: 0,
          focusSecondsTogether: 0,
          focusSessionsTogether: 0,
          happiness: 78,
          hungerProgress: 0,
          createdAt: nowIso,
        };
        set({
          citizens: [newcomer],
          studyCompanionId: newcomer.id,
          lastBuildFeedback:
            '🔔 港湾灯塔重新亮起！拓荒伙伴「Pammy」听见呼唤免费归来，记得尽快建造「暖灯小馆」并备好热腾腾的料理哦！',
        });
        return { ok: true };
      },

      packFleetRations: () => {
        const state = get();
        if (!hasBuiltGranary(state.buildings)) {
          return { ok: false, reason: '请先在主岛建成「丰饶物产库」再制作远航干粮！' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        if (curr.fleetRationStacks >= 2) {
          return { ok: false, reason: '本次航程的远航干粮已备齐上限（2 份 / +50% 星尘收益）！' };
        }
        const cost = 6;
        const wheatOwned = curr.items?.crop_star_wheat ?? 0;
        if (wheatOwned < cost) {
          return { ok: false, reason: `金黄星麦不足（需 ${cost} 束，当前 ${wheatOwned} 束）` };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (wheatOwned - cost <= 0) delete nextItems.crop_star_wheat;
        else nextItems.crop_star_wheat = wheatOwned - cost;
        const nextStacks = curr.fleetRationStacks + 1;
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
            fleetRationStacks: nextStacks,
          },
          lastBuildFeedback: `⛵ 已消耗 ${cost} 束星麦为帆船备好第 ${nextStacks}/2 份远航干粮（返航星尘 +${nextStacks * 25}%）！`,
        });
        return { ok: true };
      },

      brewArtisanTea: () => {
        const state = get();
        if (!hasBuiltGranary(state.buildings)) {
          return { ok: false, reason: '请先建成「丰饶物产库」再冲泡工匠热茶！' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const cost = 4;
        const wheatOwned = curr.items?.crop_star_wheat ?? 0;
        if (wheatOwned < cost) {
          return { ok: false, reason: `金黄星麦不足（需 ${cost} 束，当前 ${wheatOwned} 束）` };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (wheatOwned - cost <= 0) delete nextItems.crop_star_wheat;
        else nextItems.crop_star_wheat = wheatOwned - cost;
        const baseMs = Math.max(
          Date.now(),
          curr.teaBuffExpiresAt ? new Date(curr.teaBuffExpiresAt).getTime() : 0,
        );
        const expiresIso = new Date(baseMs + 10 * 60 * 1000).toISOString();
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
            teaBuffExpiresAt: expiresIso,
          },
          lastBuildFeedback: '🍵 全岛飘起星麦热茶香！接下来 10 分钟建造、农田生长与牧场产出效率 +50%！',
        });
        return { ok: true };
      },

      craftBattleRations: () => {
        const state = get();
        if (!hasBuiltGranary(state.buildings)) {
          return { ok: false, reason: '请先建成「丰饶物产库」再储备战备军粮！' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const cost = 8;
        const wheatOwned = curr.items?.crop_star_wheat ?? 0;
        if (wheatOwned < cost) {
          return { ok: false, reason: `金黄星麦不足（需 ${cost} 束，当前 ${wheatOwned} 束）` };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (wheatOwned - cost <= 0) delete nextItems.crop_star_wheat;
        else nextItems.crop_star_wheat = wheatOwned - cost;
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
            battleRations: curr.battleRations + 1,
          },
          lastBuildFeedback: `🛡️ 已烘焙储备 1 份战备军粮（现有 ${curr.battleRations + 1} 份，将在三期黑曜守城战中支援卫士与学者）！`,
        });
        return { ok: true };
      },

      hostHarvestTeaParty: () => {
        const state = get();
        if (!hasBuiltGranary(state.buildings)) {
          return { ok: false, reason: '请先建成「丰饶物产库」再举办丰收茶会！' };
        }
        const curr = normalizeGranaryState(state.granaryState);
        const todayStr = getLocalDateString();
        if (curr.lastTeaPartyDate === todayStr) {
          return { ok: false, reason: '今天已经举办过主岛丰收茶会啦，明天再来共享星麦点心吧！' };
        }
        const cost = 10;
        const wheatOwned = curr.items?.crop_star_wheat ?? 0;
        if (wheatOwned < cost) {
          return { ok: false, reason: `金黄星麦不足（需 ${cost} 束，当前 ${wheatOwned} 束）` };
        }
        const nextItems: Partial<Record<WarehouseItemId, number>> = { ...(curr.items ?? {}) };
        if (wheatOwned - cost <= 0) delete nextItems.crop_star_wheat;
        else nextItems.crop_star_wheat = wheatOwned - cost;
        const citizens = state.citizens ?? [];
        set({
          granaryState: {
            ...curr,
            items: nextItems,
            storedGrain: computeWarehouseUsedSlots(nextItems),
            lastTeaPartyDate: todayStr,
          },
          citizens: citizens.map((c) => {
            const rawHappy = (c.happiness ?? 80) + 25;
            const overflow = Math.max(0, rawHappy - 100);
            const nextAfterglow = Math.min(
              MAX_CITIZEN_AFTERGLOW_SEC,
              (c.afterglowSeconds ?? 0) + overflow * HAPPINESS_OVERFLOW_AFTERGLOW_SEC_PER_POINT,
            );
            return {
              ...c,
              exp: (c.exp ?? 0) + 15,
              affinity: (c.affinity ?? 0) + 8,
              happiness: Math.min(100, rawHappy),
              afterglowSeconds: Number(nextAfterglow.toFixed(1)),
            };
          }),
          lastBuildFeedback: `🎉 主岛丰收茶会圆满举行！全部 ${citizens.length} 位居民获得 +15 EXP · +8 亲密 · +25 幸福度（溢出部分自动转为美食余韵）！`,
        });
        return { ok: true };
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
              ...state.habitState.resources,
              aether: state.habitState.resources.aether + earnedAether,
              stardust: state.habitState.resources.stardust + earnedStardust,
              obsidian: state.habitState.resources.obsidian + earnedObsidian,
            },
            updatedAt: nowIso,
          },
          activeSpirits: state.activeSpirits.filter((sp) => sp.id !== target.id),
          latestSpiritReward: reward,
          dailyStatsByDate: mergeDailyLedger(state.dailyStatsByDate, getLocalDateString(), {
            aether: earnedAether,
            stardust: earnedStardust,
            obsidian: earnedObsidian,
          }),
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
        const isStudyPlanBounty =
          bounty && getEffectiveBountyKind(bounty) === 'study_plan';

        const nextSession: FocusSession = {
          nodeId,
          bountyId: bounty?.id ?? null,
          habitId: null,
          anchorTitle: isStudyPlanBounty
            ? `${bounty.title} · ${node.title}`
            : bounty
              ? bounty.title
              : node.title,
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
          activeFunctionalBuildingId: null,
          inspectedEcology: null,
          focusSession: nextSession,
        });
      },

      startBountyFocusSession: (bountyId) => {
        const state = get();
        const bounty = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!bounty) {
          return;
        }
        const kind = getEffectiveBountyKind(bounty);

        if (kind === 'chapter_homework') {
          const chapter = bounty.chapterId
            ? state.chapters.find((ch) => ch.id === bounty.chapterId && !ch.isDeleted) ?? null
            : null;
          const nodeId = bounty.cityNodeId || chapter?.placedNodeId || null;
          const cityNode = nodeId
            ? state.nodes.find((n) => n.id === nodeId && !n.isDeleted) ?? null
            : null;
          if (cityNode) {
            get().startFocusSession(cityNode.id, bounty.id);
            return;
          }
        } else if (kind === 'study_plan' && bounty.targetNodeIds && bounty.targetNodeIds.length > 0) {
          const nodesById = new Map<string, WorldNode>();
          for (const n of state.nodes) {
            if (!n.isDeleted) nodesById.set(n.id, n);
          }
          const nextPendingId = bounty.targetNodeIds.find(
            (nid) => nodesById.has(nid) && !isStudyPlanSubtaskDone(bounty, nid, nodesById),
          );
          if (nextPendingId) {
            get().startFocusSession(nextPendingId, bounty.id);
            return;
          }
        }

        // 通用作业 / 未安放章节作业 / 无剩余子任务的学习计划：直接开启独立悬赏沉浸专注
        const nextSession: FocusSession = {
          nodeId: null,
          bountyId: bounty.id,
          customSubtaskId: null,
          habitId: null,
          anchorTitle: bounty.title,
          phase: 'takeoff',
          startedAt: new Date().toISOString(),
          elapsedSeconds: 0,
          sessionDistractionsBlocked: 0,
          pendingBrainDumps: [],
          pendingAhaNotes: [],
        };
        persistActiveFocusSession(nextSession);

        set({
          activeFunctionalBuildingId: null,
          inspectedEcology: null,
          focusSession: nextSession,
        });
      },

      startCustomSubtaskFocusSession: (bountyId, subtaskId) => {
        const state = get();
        const bounty = state.bounties.find((b) => b.id === bountyId && !b.isDeleted);
        if (!bounty) {
          return;
        }
        const sub = (bounty.customSubtasks ?? []).find((s) => s.id === subtaskId);
        if (!sub) {
          return;
        }
        const nextSession: FocusSession = {
          nodeId: null,
          bountyId: bounty.id,
          customSubtaskId: sub.id,
          habitId: null,
          anchorTitle: `${bounty.title} · ${sub.title}`,
          phase: 'takeoff',
          startedAt: new Date().toISOString(),
          elapsedSeconds: 0,
          sessionDistractionsBlocked: 0,
          pendingBrainDumps: [],
          pendingAhaNotes: [],
        };
        persistActiveFocusSession(nextSession);

        set({
          activeFunctionalBuildingId: null,
          inspectedEcology: null,
          focusSession: nextSession,
        });
      },

      startHabitFocusSession: (habitId) => {
        const state = get();
        const list = state.customHabits ?? DEFAULT_FALLBACK_HABITS;
        const habit = list.find((h) => h.id === habitId);
        if (!habit) {
          return;
        }

        const nextSession: FocusSession = {
          nodeId: null,
          bountyId: null,
          habitId: habit.id,
          isBlindMode: false,
          anchorTitle: habit.name,
          phase: 'takeoff',
          startedAt: new Date().toISOString(),
          elapsedSeconds: 0,
          sessionDistractionsBlocked: 0,
          pendingBrainDumps: [],
          pendingAhaNotes: [],
        };
        persistActiveFocusSession(nextSession);

        set({
          activeFunctionalBuildingId: null,
          inspectedEcology: null,
          focusSession: nextSession,
        });
      },

      startBlindFocusSession: (label) => {
        const cleanLabel = label?.trim();
        const nextSession: FocusSession = {
          nodeId: null,
          bountyId: null,
          customSubtaskId: null,
          habitId: null,
          isBlindMode: true,
          anchorTitle: cleanLabel || '自由探索 · 先干 5 分钟试试',
          phase: 'takeoff',
          startedAt: new Date().toISOString(),
          elapsedSeconds: 0,
          sessionDistractionsBlocked: 0,
          pendingBrainDumps: [],
          pendingAhaNotes: [],
        };
        persistActiveFocusSession(nextSession);

        set({
          activeFunctionalBuildingId: null,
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

      settleFocusSession: (resolved, extraAttributions = []) => {
        const state = get();
        const session = state.focusSession;
        const now = new Date();
        const nowIso = now.toISOString();
        const todayStr = getLocalDateString(now);
        const ahaCount = session.pendingAhaNotes.length;
        const dumpCount = session.pendingBrainDumps.length;
        // 结算瞬间按真实墙钟时间重算最终专注时长，确保刚亮屏立刻结算也不丢一秒
        const elapsedSeconds = computeFocusElapsedSeconds(session);
        // 统一计算本次连续专注的非线性心流时长奖励（满 30 分钟起保底发放，不论是否完成/点亮任务）
        const durationReward = computeFocusDurationReward(elapsedSeconds);
        const durationAether = applyGoldenBonus(durationReward.baseAether, state.habitState);
        const durationStardust = applyGoldenBonus(durationReward.baseStardust, state.habitState);
        const durationObsidian = applyGoldenBonus(durationReward.baseObsidian, state.habitState);
        const durationBonusShards = durationReward.bonusInsightShards;

        /**
         * 统一的多选归属结算助手：
         * 用于盲开专注结束时一次归档多个任务/节点/习惯，或普通专注中途切换任务时顺便一并结算。
         * 注意：时长奖励/伴读成长/农田催熟仅按会话发放一次，此处仅发放各归属目标自身的点亮/赏金/习惯奖励，绝不重复叠时长。
         */
        const applyMultiAttributions = (
          targets: readonly FocusAttributionTarget[],
          options: {
            readonly attachDraftsToFirstNode?: boolean;
            readonly skipNodeId?: EntityId | null;
            readonly skipBountyId?: EntityId | null;
            readonly skipHabitId?: EntityId | null;
            readonly draftAhaNotes?: readonly FocusDraftNote[];
            readonly draftBrainDumps?: readonly FocusDraftNote[];
          } = {},
        ): {
          readonly extraAether: number;
          readonly extraStardust: number;
          readonly extraObsidian: number;
          readonly discoveredCityTitles: string[];
          readonly unlockedBlueprintName: string | null;
          readonly completedBountyId: EntityId | null;
          readonly fleetLaunchedNow: boolean;
          readonly attributedLabels: string[];
          readonly firstNodeId: EntityId | null;
        } => {
          let extraAether = 0;
          let extraStardust = 0;
          let extraObsidian = 0;
          const discoveredCityTitles: string[] = [];
          let unlockedBlueprintName: string | null = null;
          let completedBountyId: EntityId | null = null;
          let fleetLaunchedNow = false;
          const attributedLabels: string[] = [];
          let firstNodeId: EntityId | null = null;
          let draftsAttached = false;
          let habitVoyageCredited = false;

          const seenKeys = new Set<string>();
          for (const target of targets) {
            const key =
              target.kind === 'node'
                ? `node:${target.nodeId}`
                : target.kind === 'bounty'
                  ? `bounty:${target.bountyId}`
                  : `habit:${target.habitId}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);

            if (target.kind === 'node') {
              if (options.skipNodeId && target.nodeId === options.skipNodeId) continue;
              const node = get().nodes.find((n) => n.id === target.nodeId && !n.isDeleted);
              if (!node) continue;
              if (!firstNodeId) firstNodeId = node.id;
              attributedLabels.push(node.title);

              const shouldAttachDrafts = Boolean(options.attachDraftsToFirstNode && !draftsAttached);
              const draftsAha = shouldAttachDrafts ? (options.draftAhaNotes ?? []) : [];
              const draftsDump = shouldAttachDrafts ? (options.draftBrainDumps ?? []) : [];
              if (shouldAttachDrafts) draftsAttached = true;

              const newNodeAhas: AhaNote[] = draftsAha.map((draft, idx) => ({
                id: draft.id,
                content: draft.content,
                buildingVariant:
                  AHA_VARIANTS[(node.ahaNotes.length + idx) % AHA_VARIANTS.length] ??
                  'scholar_pavilion',
                createdAt: draft.createdAt,
                updatedAt: nowIso,
              }));
              const newNodeDumps = draftsDump.map((draft) => ({
                id: draft.id,
                content: draft.content,
                isResolved: false,
                createdAt: draft.createdAt,
              }));

              const shareSeconds = Math.max(
                60,
                Math.round(elapsedSeconds / Math.max(1, targets.length)),
              );
              set((curr) => ({
                nodes: curr.nodes.map((n) =>
                  n.id === node.id
                    ? {
                        ...n,
                        ahaNotes: newNodeAhas.length > 0 ? [...n.ahaNotes, ...newNodeAhas] : n.ahaNotes,
                        brainDumps:
                          newNodeDumps.length > 0 ? [...n.brainDumps, ...newNodeDumps] : n.brainDumps,
                        blockedDistractionsCount: n.blockedDistractionsCount + newNodeDumps.length,
                        totalFocusSeconds: n.totalFocusSeconds + shareSeconds,
                        lastVisitedAt: nowIso,
                        updatedAt: nowIso,
                      }
                    : n,
                ),
              }));

              if (target.markCompleted === true) {
                const wasAlreadyLit = node.status === 'lit';
                const lightResult = get().lightNode(node.id);
                if (lightResult) {
                  extraAether += lightResult.earnedAether;
                  extraStardust += lightResult.earnedStardust;
                  discoveredCityTitles.push(...lightResult.discoveredCities.map((c) => c.title));
                }
                if (wasAlreadyLit) {
                  const revisitStardust = applyGoldenBonus(4, get().habitState);
                  extraStardust += revisitStardust;
                  set((curr) => ({
                    habitState: {
                      ...curr.habitState,
                      resources: {
                        ...curr.habitState.resources,
                        stardust: curr.habitState.resources.stardust + revisitStardust,
                      },
                      updatedAt: nowIso,
                    },
                  }));
                }
              }
            } else if (target.kind === 'bounty') {
              if (options.skipBountyId && target.bountyId === options.skipBountyId) continue;
              const bounty = get().bounties.find(
                (b) => b.id === target.bountyId && !b.isDeleted,
              );
              if (!bounty) continue;
              attributedLabels.push(bounty.title);

              // 无论是否勾选完成，都在该赏金任务上忠实累计本次专注时长与次数
              const shareSeconds = Math.max(
                60,
                Math.round(elapsedSeconds / Math.max(1, targets.length)),
              );
              set((curr) => ({
                bounties: curr.bounties.map((b) =>
                  b.id === bounty.id
                    ? {
                        ...b,
                        totalFocusSeconds: (b.totalFocusSeconds ?? 0) + shareSeconds,
                        focusSessionsCount: (b.focusSessionsCount ?? 0) + 1,
                        lastFocusedAt: nowIso,
                        updatedAt: nowIso,
                      }
                    : b,
                ),
              }));

              if (target.markCompleted === true && bounty.status !== 'completed') {
                completedBountyId = completedBountyId ?? bounty.id;
                const diffMeta = BOUNTY_DIFFICULTY_META[bounty.difficulty ?? 'medium'];
                const reward = bounty.rewardPreview ?? diffMeta.reward;
                const bAether = applyGoldenBonus(reward.aether ?? diffMeta.reward.aether, get().habitState);
                const bStardust = applyGoldenBonus(reward.stardust ?? diffMeta.reward.stardust, get().habitState);
                const bObsidian = applyGoldenBonus(reward.obsidian ?? diffMeta.reward.obsidian, get().habitState);

                extraAether += bAether;
                extraStardust += bStardust;
                extraObsidian += bObsidian;

                const existingCodes = new Set(get().unlockedBlueprints.map((bp) => bp.moduleCode));
                const targetContinent = bounty.continentId
                  ? get().continents.find((c) => c.id === bounty.continentId && !c.isDeleted) ?? null
                  : null;
                const pavilionLevel = getMaxPavilionLevel(get().buildings);
                const maxTier = getPavilionUnlockTier(pavilionLevel);
                const luckBonus = pavilionLevel >= 4 ? 0.03 : 0;
                const deepFocusBpBonus =
                  elapsedSeconds >= 7200
                    ? 0.12
                    : elapsedSeconds >= 5400
                      ? 0.08
                      : elapsedSeconds >= 3600
                        ? 0.04
                        : 0;
                const styleCandidates = targetContinent
                  ? getCivBlueprintsForStyle(targetContinent.civilizationStyle, maxTier).filter(
                      (bp) => !existingCodes.has(bp.moduleCode),
                    )
                  : [];
                const fallbackAll =
                  maxTier >= 1
                    ? CIVILIZATION_BLUEPRINTS.filter(
                        (bp) =>
                          !existingCodes.has(bp.moduleCode) &&
                          (bp.requiredPavilionLevel ?? 1) <= pavilionLevel,
                      )
                    : [];
                const pool = styleCandidates.length > 0 ? styleCandidates : fallbackAll;
                const pickedDef =
                  pool.length > 0 ? (pool[Math.floor(Math.random() * pool.length)] ?? null) : null;
                const dropChance =
                  (bounty.difficulty === 'epic'
                    ? 0.18
                    : bounty.difficulty === 'hard'
                      ? 0.12
                      : bounty.difficulty === 'easy'
                        ? 0.05
                        : 0.08) +
                  luckBonus +
                  deepFocusBpBonus;
                const canRollBlueprint: boolean = unlockedBlueprintName === null;
                const rolledBlueprint: {
                  readonly moduleCode: string;
                  readonly moduleType: NonNullable<typeof pickedDef>['moduleType'];
                  readonly name: string;
                } | null =
                  canRollBlueprint && pickedDef && Math.random() < dropChance
                    ? {
                        moduleCode: pickedDef.moduleCode,
                        moduleType: pickedDef.moduleType,
                        name: pickedDef.label,
                      }
                    : null;
                if (rolledBlueprint) {
                  unlockedBlueprintName = rolledBlueprint.name;
                }

                set((curr) => ({
                  bounties: curr.bounties.map((b) =>
                    b.id === bounty.id
                      ? {
                          ...b,
                          status: 'completed',
                          lootClaimed: true,
                          customSubtasks: b.customSubtasks
                            ? b.customSubtasks.map((sub) => ({ ...sub, completed: true }))
                            : undefined,
                          updatedAt: nowIso,
                        }
                      : b,
                  ),
                  habitState: {
                    ...curr.habitState,
                    resources: {
                      ...curr.habitState.resources,
                      aether: curr.habitState.resources.aether + bAether,
                      stardust: curr.habitState.resources.stardust + bStardust,
                      obsidian: curr.habitState.resources.obsidian + bObsidian,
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
                  dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
                    aether: bAether,
                    stardust: bStardust,
                    obsidian: bObsidian,
                    completedBounty: {
                      id: bounty.id,
                      title: bounty.title,
                      difficulty: bounty.difficulty ?? 'medium',
                    },
                  }),
                }));

                if (targetContinent) {
                  get().checkAndRecordContinentClear(targetContinent.id);
                }
              }
            } else if (target.kind === 'habit') {
              if (options.skipHabitId && target.habitId === options.skipHabitId) continue;
              const list = get().customHabits ?? DEFAULT_FALLBACK_HABITS;
              const habit = list.find((h) => h.id === target.habitId);
              if (!habit) continue;
              attributedLabels.push(habit.name);

              const wasDoneToday = habit.lastCompletedDate === todayStr;
              const markDoneNow = target.markCompleted === true && !wasDoneToday;
              const nextHabits: readonly CustomHabitItem[] = markDoneNow
                ? list.map((h) =>
                    h.id === habit.id ? { ...h, lastCompletedDate: todayStr } : h,
                  )
                : list;
              const mentalHabits = nextHabits.filter((h) => h.category === 'mental');
              const completedMental = mentalHabits.filter((h) => h.lastCompletedDate === todayStr).length;
              const latestHs = get().habitState;
              const prevFocusSec =
                latestHs.fleetStatus === 'docked'
                  ? 0
                  : (latestHs.fleetFocusSeconds ?? 0);
              const nextVoyageFocusSec = habitVoyageCredited
                ? prevFocusSec
                : prevFocusSec + elapsedSeconds;
              habitVoyageCredited = true;

              const canLaunch =
                habit.category === 'mental' && latestHs.fleetStatus === 'docked';
              if (canLaunch) fleetLaunchedNow = true;

              set((curr) => ({
                customHabits: nextHabits,
                habitState: {
                  ...curr.habitState,
                  mentalDoneCount: completedMental,
                  mentalTotalCount: Math.max(1, mentalHabits.length),
                  fleetFocusSeconds: nextVoyageFocusSec,
                  ...(canLaunch
                    ? {
                        fleetStatus: 'sailing' as const,
                        fleetDepartedAt: nowIso,
                        fleetReturnsAt: getEndOfTodayIso(now),
                      }
                    : {}),
                  updatedAt: nowIso,
                },
                dailyStatsByDate: markDoneNow
                  ? mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
                      completedHabit: { name: habit.name, category: habit.category },
                    })
                  : curr.dailyStatsByDate,
              }));
            }
          }

          return {
            extraAether,
            extraStardust,
            extraObsidian,
            discoveredCityTitles,
            unlockedBlueprintName,
            completedBountyId,
            fleetLaunchedNow,
            attributedLabels,
            firstNodeId,
          };
        };

        const ripenFarmlandsFromFocus = (): number => {
          const growthGain = Math.min(
            100,
            Math.round((elapsedSeconds / 60) * 4) + (resolved ? 25 : 0),
          );
          if (growthGain <= 0) return 0;
          // 农田与牧场产出速度统一调整为原来的 1/10（专注催熟增幅同步缩放）
          const farmGrowthGain = Number((growthGain * 0.1).toFixed(2));
          const latest = get();
          let ripenedNow = 0;
          let changed = false;
          const nextBuildings = latest.buildings.map((b) => {
            if (b.isDeleted || b.locationId !== 'homeland') return b;
            // 仅对已播种的农田进行专注催熟（未播种不会生长）
            if (!isFarmlandBuilding(b) || !isBuildingCompleted(b) || !b.plantedCropId) return b;
            const prev = b.cropGrowth ?? 0;
            if (prev >= 100) return b;
            const next = Math.min(100, Number((prev + farmGrowthGain).toFixed(2)));
            if (prev < 100 && next >= 100) {
              ripenedNow += 1;
            }
            changed = true;
            return { ...b, cropGrowth: next, updatedAt: nowIso };
          });

          // 同步推进星辉牧场动物成长与畜产积累（同比缩放至 1/10）
          const currGranary = normalizeGranaryState(latest.granaryState);
          let pastureChanged = false;
          const nextAnimals = (currGranary.pastureAnimals ?? []).map((a) => {
            const spDef = getLivestockSpeciesDef(a.speciesId);
            if (!spDef) return a;
            if (a.stage === 'juvenile') {
              pastureChanged = true;
              const juvenileGain = Number((growthGain * 0.1).toFixed(2));
              const nextG = Math.min(100, Number((a.growthProgress + juvenileGain).toFixed(2)));
              return nextG >= 100
                ? {
                    ...a,
                    name: a.name.replace(spDef.babyName, spDef.name),
                    stage: 'adult' as const,
                    growthProgress: 100,
                  }
                : { ...a, growthProgress: nextG };
            }
            if ((a.produceCyclesDone ?? 0) >= spDef.maxProduceCycles) {
              return a.produceProgress < 100 ? { ...a, produceProgress: 100 } : a;
            }
            if (a.produceProgress < 100) {
              pastureChanged = true;
              const pastureProduceGain = Number((growthGain * 0.01).toFixed(2));
              return {
                ...a,
                produceProgress: Math.min(100, Number((a.produceProgress + pastureProduceGain).toFixed(2))),
              };
            }
            return a;
          });

          if (changed || pastureChanged) {
            set({
              ...(changed ? { buildings: nextBuildings } : {}),
              ...(pastureChanged
                ? { granaryState: { ...currGranary, pastureAnimals: nextAnimals } }
                : {}),
            });
          }
          return ripenedNow;
        };

        const applyCompanionSettlement = (): CompanionSettlementReport | null => {
          const latestState = get();
          const activeCompanionId = latestState.studyCompanionId ?? null;
          if (!activeCompanionId || elapsedSeconds < 5) {
            return null;
          }
          const companion = (latestState.citizens ?? []).find(
            (c) => c.id === activeCompanionId,
          );
          if (!companion) {
            return null;
          }
          const scholarTier: 0 | 1 | 2 =
            companion.profession === 'scholar' ? (companion.professionTier ?? 1) : 0;
          const contentBonus = isCitizenContent(companion);
          const { earnedExp, earnedAffinity } = computeCompanionFocusGrowth(
            elapsedSeconds,
            ahaCount,
            resolved,
            scholarTier,
            contentBonus,
          );
          const prevExp = companion.exp ?? 0;
          const prevAffinity = companion.affinity ?? 0;
          const nextExp = prevExp + earnedExp;
          const nextAffinity = prevAffinity + earnedAffinity;
          const prevLvl = getCitizenLevelInfo(prevExp).level;
          const nextLvlInfo = getCitizenLevelInfo(nextExp);
          const nextAffInfo = getCitizenAffinityInfo(nextAffinity);
          const leveledUp = nextLvlInfo.level > prevLvl;

          const minsDisplay = Math.max(1, Math.round(elapsedSeconds / 60));
          const quotes = leveledUp
            ? [
                `和你一起专注太充实了，我也晋升为 Lv.${nextLvlInfo.level}「${nextLvlInfo.title}」啦！`,
                `感觉自己的学识又精进了一步，谢谢你带我一起探索！`,
              ]
            : resolved
              ? [
                  `这一段 ${minsDisplay} 分钟的专注太棒啦，回主岛后请你喝杯热茶！`,
                  `又并肩完成了一项探索目标，真为你开心！`,
                ]
              : [
                  `哪怕只是安静并肩坐着，这 ${minsDisplay} 分钟也很珍贵，好好休息吧！`,
                  `所有灵感都帮你收好了，下次想继续时随时叫我！`,
                ];

          set((curr) => ({
            citizens: (curr.citizens ?? []).map((c) =>
              c.id === companion.id
                ? {
                    ...c,
                    exp: nextExp,
                    affinity: nextAffinity,
                    focusSecondsTogether: (c.focusSecondsTogether ?? 0) + elapsedSeconds,
                    focusSessionsTogether: (c.focusSessionsTogether ?? 0) + 1,
                  }
                : c,
            ),
          }));

          return {
            citizenId: companion.id,
            citizenName: companion.name,
            outfit: companion.outfit,
            earnedExp,
            earnedAffinity,
            newLevel: nextLvlInfo.level,
            levelTitle: nextLvlInfo.title,
            leveledUp,
            newAffinity: nextAffinity,
            affinityLabel: nextAffInfo.label,
            encouragement: quotes[Math.floor(Math.random() * quotes.length)]!,
          };
        };

        // ====================================================================
        // 分支 A0：一键盲开 / 自由探索专注结算（支持 0 个直接领奖，或事后多选任意城邦/灯塔/赏金/习惯一并归档）
        // ====================================================================
        if (session.isBlindMode || (!session.nodeId && !session.bountyId && !session.habitId)) {
          const minsInt = Math.floor(elapsedSeconds / 60);
          const microQualified = !durationReward.qualified && elapsedSeconds >= 180;
          const baseMicroAether = microQualified
            ? applyGoldenBonus(Math.max(3, Math.round(minsInt * 0.6)), state.habitState)
            : 0;
          const baseMicroStardust = microQualified
            ? applyGoldenBonus(Math.max(2, Math.round(minsInt * 0.4)), state.habitState)
            : 0;
          const baseMicroObsidian = microQualified
            ? applyGoldenBonus(Math.max(1, Math.round(minsInt * 0.25)), state.habitState)
            : 0;

          const stardustFromAha = applyGoldenBonus(ahaCount * 12, state.habitState);
          const obsidianFromDumps = applyGoldenBonus(dumpCount * 6, state.habitState);
          const earnedInsightShards = ahaCount + durationBonusShards;

          const baseAether = durationAether + baseMicroAether;
          const baseStardust = durationStardust + baseMicroStardust + stardustFromAha;
          const baseObsidian = durationObsidian + baseMicroObsidian + obsidianFromDumps;

          set((curr) => ({
            habitState: {
              ...curr.habitState,
              resources: {
                ...curr.habitState.resources,
                aether: curr.habitState.resources.aether + baseAether,
                stardust: curr.habitState.resources.stardust + baseStardust,
                obsidian: curr.habitState.resources.obsidian + baseObsidian,
                insightShards:
                  (curr.habitState.resources.insightShards ?? 0) + earnedInsightShards,
              },
              updatedAt: nowIso,
            },
          }));

          const multiRes = applyMultiAttributions(extraAttributions, {
            attachDraftsToFirstNode: true,
            draftAhaNotes: session.pendingAhaNotes,
            draftBrainDumps: session.pendingBrainDumps,
          });

          const totalAether = baseAether + multiRes.extraAether;
          const totalStardust = baseStardust + multiRes.extraStardust;
          const totalObsidian = baseObsidian + multiRes.extraObsidian;

          const companionReport = applyCompanionSettlement();
          const farmlandsRipenedCount = ripenFarmlandsFromFocus();

          const feedbackSuffix =
            multiRes.attributedLabels.length > 0
              ? `，并归档至 ${multiRes.attributedLabels.slice(0, 3).join('、')}${multiRes.attributedLabels.length > 3 ? ` 等 ${multiRes.attributedLabels.length} 项` : ''}`
              : '（自由探索）';

          persistActiveFocusSession(null);
          set((curr) => ({
            dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
              aether: baseAether,
              stardust: baseStardust,
              obsidian: baseObsidian,
              insightShards: earnedInsightShards,
              focusSeconds: elapsedSeconds,
              focusSessions: 1,
            }),
            lastBuildFeedback: `自由专注 ${Math.max(1, Math.round(elapsedSeconds / 60))} 分钟已结算${feedbackSuffix}`,
            focusSession: {
              ...INITIAL_FOCUS_SESSION,
              phase: 'resting',
            },
          }));

          return {
            nodeId: multiRes.firstNodeId,
            bountyId: multiRes.completedBountyId,
            fleetLaunchedNow: multiRes.fleetLaunchedNow,
            resolved: resolved || multiRes.attributedLabels.length > 0,
            elapsedSeconds,
            ahaNotesAdded: ahaCount,
            distractionsBlocked: dumpCount,
            earnedAether: totalAether,
            earnedStardust: totalStardust,
            earnedObsidian: totalObsidian,
            earnedInsightShards,
            flowTierLabel: durationReward.qualified
              ? durationReward.tierLabel
              : microQualified
                ? '热身启程'
                : durationReward.tierLabel,
            flowMultiplier: durationReward.flowMultiplier,
            durationQualified: durationReward.qualified,
            discoveredCityTitles: multiRes.discoveredCityTitles,
            unlockedBlueprintName: multiRes.unlockedBlueprintName,
            companionReport,
            farmlandsRipenedCount,
            attributedLabels: multiRes.attributedLabels,
          };
        }

        // ====================================================================
        // 分支 A：脑力习惯专注结算（只要在任意脑力习惯上专注过，帆船即可启航！）
        // ====================================================================
        if (session.habitId && !session.nodeId) {
          const list = state.customHabits ?? DEFAULT_FALLBACK_HABITS;
          const habit = list.find((h) => h.id === session.habitId);
          if (!habit) {
            persistActiveFocusSession(null);
            set({ focusSession: INITIAL_FOCUS_SESSION });
            return null;
          }

          const wasDoneToday = habit.lastCompletedDate === todayStr;
          const markDoneNow = resolved && !wasDoneToday;
          const nextHabits: readonly CustomHabitItem[] = markDoneNow
            ? list.map((h) =>
                h.id === habit.id ? { ...h, lastCompletedDate: todayStr } : h,
              )
            : list;
          const nextLogs = markDoneNow
            ? [
                {
                  id: generateUUID(),
                  userId: state.userId,
                  category: habit.category,
                  habitName: habit.name,
                  loggedDate: todayStr,
                  createdAt: nowIso,
                },
                ...state.habitLogs,
              ]
            : state.habitLogs;

          const earnedAether = durationAether;
          const earnedStardust =
            durationStardust + applyGoldenBonus(ahaCount * 12, state.habitState);
          const earnedObsidian =
            durationObsidian + applyGoldenBonus(dumpCount * 6, state.habitState);
          const earnedInsightShards = ahaCount + durationBonusShards;

          const nextCompletionRatio = computeTodayMentalHabitCompletionRatio(nextHabits, todayStr);
          const prevFleetStatus = state.habitState.fleetStatus;
          const canUpdateVoyage = prevFleetStatus !== 'returned';
          const prevVoyageFocus =
            state.habitState.fleetVoyageDate === todayStr
              ? (state.habitState.fleetFocusSeconds ?? 0)
              : 0;
          const nextFleetFocusSeconds = canUpdateVoyage
            ? prevVoyageFocus + elapsedSeconds
            : (state.habitState.fleetFocusSeconds ?? 0);
          const fleetLaunchedNow =
            prevFleetStatus === 'docked' && (elapsedSeconds >= 1 || resolved);
          const nextFleetStatus = fleetLaunchedNow ? 'sailing' : prevFleetStatus;
          const nextFleetReturnAt = fleetLaunchedNow
            ? getEndOfTodayIso(now)
            : state.habitState.fleetReturnAt;

          const voyagePreview = computeFleetVoyageMultiplier(
            nextFleetFocusSeconds,
            nextCompletionRatio,
          );

          set((curr) => ({
            customHabits: nextHabits,
            habitLogs: nextLogs,
            habitState: {
              ...curr.habitState,
              fleetStatus: nextFleetStatus,
              fleetReturnAt: nextFleetReturnAt,
              ...(canUpdateVoyage
                ? {
                    fleetFocusSeconds: nextFleetFocusSeconds,
                    fleetCompletionRatio: nextCompletionRatio,
                    fleetVoyageDate: todayStr,
                  }
                : {}),
              resources: {
                ...curr.habitState.resources,
                aether: curr.habitState.resources.aether + earnedAether,
                stardust: curr.habitState.resources.stardust + earnedStardust,
                obsidian: curr.habitState.resources.obsidian + earnedObsidian,
                insightShards:
                  (curr.habitState.resources.insightShards ?? 0) + earnedInsightShards,
              },
              updatedAt: nowIso,
            },
            dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
              aether: earnedAether,
              stardust: earnedStardust,
              obsidian: earnedObsidian,
              insightShards: earnedInsightShards,
              focusSeconds: elapsedSeconds,
              focusSessions: 1,
              completedHabit: markDoneNow
                ? { name: habit.name, category: habit.category }
                : undefined,
            }),
            lastBuildFeedback: fleetLaunchedNow
              ? `已在「${habit.name}」完成专注，探索者帆船已启航！（当前专注 ${Math.round(voyagePreview.focusMinutes)}m · 习惯完成 ${voyagePreview.completionPercent}% · 预计倍率 ${voyagePreview.multiplier}x）`
              : `已累计「${habit.name}」专注时长（当前航程专注 ${Math.round(voyagePreview.focusMinutes)}m · 习惯完成 ${voyagePreview.completionPercent}% · 预计倍率 ${voyagePreview.multiplier}x）`,
          }));

          const extraRes =
            extraAttributions.length > 0
              ? applyMultiAttributions(extraAttributions, { skipHabitId: habit.id })
              : null;
          const companionReport = applyCompanionSettlement();
          const farmlandsRipenedCount = ripenFarmlandsFromFocus();

          persistActiveFocusSession(null);
          set({
            focusSession: {
              ...INITIAL_FOCUS_SESSION,
              phase: 'resting',
            },
          });

          return {
            nodeId: extraRes?.firstNodeId ?? null,
            bountyId: extraRes?.completedBountyId ?? null,
            habitId: habit.id,
            fleetLaunchedNow: fleetLaunchedNow || Boolean(extraRes?.fleetLaunchedNow),
            resolved,
            elapsedSeconds,
            ahaNotesAdded: ahaCount,
            distractionsBlocked: dumpCount,
            earnedAether: earnedAether + (extraRes?.extraAether ?? 0),
            earnedStardust: earnedStardust + (extraRes?.extraStardust ?? 0),
            earnedObsidian: earnedObsidian + (extraRes?.extraObsidian ?? 0),
            earnedInsightShards,
            flowTierLabel: durationReward.tierLabel,
            flowMultiplier: durationReward.flowMultiplier,
            durationQualified: durationReward.qualified,
            discoveredCityTitles: extraRes?.discoveredCityTitles ?? [],
            unlockedBlueprintName: extraRes?.unlockedBlueprintName ?? null,
            companionReport,
            farmlandsRipenedCount,
            attributedLabels: extraRes?.attributedLabels ?? [],
          };
        }

        // ====================================================================
        // 分支 A2：不挂靠节点的独立赏金专注结算（通用作业 / 未安放章节作业 / 无节点学习计划）
        // ====================================================================
        if (session.bountyId && !session.nodeId) {
          const bounty = state.bounties.find(
            (b) => b.id === session.bountyId && !b.isDeleted,
          );
          if (!bounty) {
            persistActiveFocusSession(null);
            set({ focusSession: INITIAL_FOCUS_SESSION });
            return null;
          }

          const stardustFromAha = applyGoldenBonus(ahaCount * 12, state.habitState);
          const obsidianFromDumps = applyGoldenBonus(dumpCount * 6, state.habitState);
          const earnedInsightShards = ahaCount + durationBonusShards;

          let earnedAether = durationAether;
          let earnedStardust = durationStardust + stardustFromAha;
          let earnedObsidian = durationObsidian + obsidianFromDumps;
          let unlockedBlueprintName: string | null = null;

          set((curr) => ({
            bounties: curr.bounties.map((b) =>
              b.id === bounty.id
                ? {
                    ...b,
                    totalFocusSeconds: (b.totalFocusSeconds ?? 0) + elapsedSeconds,
                    focusSessionsCount: (b.focusSessionsCount ?? 0) + 1,
                    lastFocusedAt: nowIso,
                    updatedAt: nowIso,
                  }
                : b,
            ),
            habitState: {
              ...curr.habitState,
              resources: {
                ...curr.habitState.resources,
                aether: curr.habitState.resources.aether + durationAether,
                stardust:
                  curr.habitState.resources.stardust + durationStardust + stardustFromAha,
                obsidian:
                  curr.habitState.resources.obsidian + durationObsidian + obsidianFromDumps,
                insightShards:
                  (curr.habitState.resources.insightShards ?? 0) + earnedInsightShards,
              },
              updatedAt: nowIso,
            },
          }));

          let completedWholeBounty = resolved;
          if (resolved && session.customSubtaskId) {
            // 自建子任务专注完成：优先勾选该自建子任务；仅当全部子任务（地图节点+自建）均达标时才自动完成整条赏金
            const nextCustomSubs = (bounty.customSubtasks ?? []).map((sub) =>
              sub.id === session.customSubtaskId ? { ...sub, completed: true } : sub,
            );
            const nodesById = new Map<string, WorldNode>();
            for (const n of get().nodes) {
              if (!n.isDeleted) nodesById.set(n.id, n);
            }
            const validTargetIds = (bounty.targetNodeIds ?? []).filter((nid) => nodesById.has(nid));
            const doneNodeCount = validTargetIds.filter((nid) =>
              isStudyPlanSubtaskDone(bounty, nid, nodesById),
            ).length;
            const doneCustomCount = nextCustomSubs.filter((s) => s.completed).length;
            const totalSubCount = validTargetIds.length + nextCustomSubs.length;
            const doneSubCount = doneNodeCount + doneCustomCount;

            if (totalSubCount > 0 && doneSubCount < totalSubCount) {
              completedWholeBounty = false;
              set((curr) => ({
                bounties: curr.bounties.map((b) =>
                  b.id === bounty.id
                    ? { ...b, customSubtasks: nextCustomSubs, updatedAt: nowIso }
                    : b,
                ),
                lastBuildFeedback: `赏金「${bounty.title}」子任务进度：${doneSubCount}/${totalSubCount}`,
              }));
            }
          }

          if (completedWholeBounty) {
            const diffMeta = BOUNTY_DIFFICULTY_META[bounty.difficulty ?? 'medium'];
            const reward = bounty.rewardPreview ?? diffMeta.reward;
            const bountyAether = applyGoldenBonus(reward.aether ?? diffMeta.reward.aether, get().habitState);
            const bountyStardust = applyGoldenBonus(
              reward.stardust ?? diffMeta.reward.stardust,
              get().habitState,
            );
            const bountyObsidian = applyGoldenBonus(
              reward.obsidian ?? diffMeta.reward.obsidian,
              get().habitState,
            );

            earnedAether += bountyAether;
            earnedStardust += bountyStardust;
            earnedObsidian += bountyObsidian;

            const existingCodes = new Set(get().unlockedBlueprints.map((bp) => bp.moduleCode));
            const targetContinent = bounty.continentId
              ? get().continents.find((c) => c.id === bounty.continentId && !c.isDeleted) ?? null
              : null;
            const pavilionLevel = getMaxPavilionLevel(get().buildings);
            const maxTier = getPavilionUnlockTier(pavilionLevel);
            const luckBonus = pavilionLevel >= 4 ? 0.03 : 0;
            const deepFocusBpBonus =
              elapsedSeconds >= 7200
                ? 0.12
                : elapsedSeconds >= 5400
                  ? 0.08
                  : elapsedSeconds >= 3600
                    ? 0.04
                    : 0;
            const styleCandidates = targetContinent
              ? getCivBlueprintsForStyle(targetContinent.civilizationStyle, maxTier).filter(
                  (bp) => !existingCodes.has(bp.moduleCode),
                )
              : [];
            const fallbackAll =
              maxTier >= 1
                ? CIVILIZATION_BLUEPRINTS.filter(
                    (bp) =>
                      !existingCodes.has(bp.moduleCode) &&
                      (bp.requiredPavilionLevel ?? 1) <= pavilionLevel,
                  )
                : [];
            const pool = styleCandidates.length > 0 ? styleCandidates : fallbackAll;
            const pickedDef =
              pool.length > 0 ? (pool[Math.floor(Math.random() * pool.length)] ?? null) : null;
            const bountyBpDropChance =
              (bounty.difficulty === 'epic'
                ? 0.18
                : bounty.difficulty === 'hard'
                  ? 0.12
                  : bounty.difficulty === 'easy'
                    ? 0.05
                    : 0.08) +
              luckBonus +
              deepFocusBpBonus;
            const rolledBlueprint =
              pickedDef && Math.random() < bountyBpDropChance
                ? {
                    moduleCode: pickedDef.moduleCode,
                    moduleType: pickedDef.moduleType,
                    name: pickedDef.label,
                  }
                : null;
            unlockedBlueprintName = rolledBlueprint ? rolledBlueprint.name : null;

            set((curr) => ({
              bounties: curr.bounties.map((b) =>
                b.id === bounty.id
                  ? {
                      ...b,
                      status: 'completed',
                      lootClaimed: true,
                      customSubtasks: b.customSubtasks
                        ? b.customSubtasks.map((sub) => ({ ...sub, completed: true }))
                        : undefined,
                      updatedAt: nowIso,
                    }
                  : b,
              ),
              habitState: {
                ...curr.habitState,
                resources: {
                  ...curr.habitState.resources,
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

            if (targetContinent) {
              get().checkAndRecordContinentClear(targetContinent.id);
            }
          }

          const extraRes =
            extraAttributions.length > 0
              ? applyMultiAttributions(extraAttributions, { skipBountyId: bounty.id })
              : null;
          const companionReport = applyCompanionSettlement();
          const farmlandsRipenedCount = ripenFarmlandsFromFocus();
          persistActiveFocusSession(null);
          set((curr) => ({
            dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
              aether: earnedAether,
              stardust: earnedStardust,
              obsidian: earnedObsidian,
              insightShards: earnedInsightShards,
              focusSeconds: elapsedSeconds,
              focusSessions: 1,
              completedBounty: completedWholeBounty
                ? {
                    id: bounty.id,
                    title: bounty.title,
                    difficulty: bounty.difficulty ?? 'medium',
                  }
                : undefined,
            }),
            focusSession: {
              ...INITIAL_FOCUS_SESSION,
              phase: 'resting',
            },
          }));

          return {
            nodeId: extraRes?.firstNodeId ?? null,
            bountyId: completedWholeBounty ? bounty.id : (extraRes?.completedBountyId ?? null),
            fleetLaunchedNow: extraRes?.fleetLaunchedNow,
            resolved,
            elapsedSeconds,
            ahaNotesAdded: ahaCount,
            distractionsBlocked: dumpCount,
            earnedAether: earnedAether + (extraRes?.extraAether ?? 0),
            earnedStardust: earnedStardust + (extraRes?.extraStardust ?? 0),
            earnedObsidian: earnedObsidian + (extraRes?.extraObsidian ?? 0),
            earnedInsightShards,
            flowTierLabel: durationReward.tierLabel,
            flowMultiplier: durationReward.flowMultiplier,
            durationQualified: durationReward.qualified,
            discoveredCityTitles: extraRes?.discoveredCityTitles ?? [],
            unlockedBlueprintName: unlockedBlueprintName ?? extraRes?.unlockedBlueprintName ?? null,
            companionReport,
            farmlandsRipenedCount,
            attributedLabels: extraRes?.attributedLabels ?? [],
          };
        }

        // ====================================================================
        // 分支 B：大陆节点 / 城邦赏金专注结算
        // ====================================================================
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

        const stardustFromAha = applyGoldenBonus(ahaCount * 12, state.habitState);
        const obsidianFromDumps = applyGoldenBonus(dumpCount * 6, state.habitState);
        const earnedInsightShards = ahaCount + durationBonusShards;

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
          ...(session.bountyId
            ? {
                bounties: curr.bounties.map((b) =>
                  b.id === session.bountyId
                    ? {
                        ...b,
                        totalFocusSeconds: (b.totalFocusSeconds ?? 0) + elapsedSeconds,
                        focusSessionsCount: (b.focusSessionsCount ?? 0) + 1,
                        lastFocusedAt: nowIso,
                        updatedAt: nowIso,
                      }
                    : b,
                ),
              }
            : {}),
          habitState: {
            ...curr.habitState,
            resources: {
              ...curr.habitState.resources,
              aether: curr.habitState.resources.aether + durationAether,
              stardust:
                curr.habitState.resources.stardust + durationStardust + stardustFromAha,
              obsidian:
                curr.habitState.resources.obsidian + durationObsidian + obsidianFromDumps,
              insightShards:
                (curr.habitState.resources.insightShards ?? 0) + earnedInsightShards,
            },
            updatedAt: nowIso,
          },
        }));

        let earnedAether = durationAether;
        let earnedStardust = durationStardust + stardustFromAha;
        let earnedObsidian = durationObsidian + obsidianFromDumps;
        let discoveredCityTitles: string[] = [];
        let unlockedBlueprintName: string | null = null;
        let completedBountyIdForModal: EntityId | null = null;
        let didLightTargetNode = false;

        // 2. 若确认问题解决 / 赏金完成：
        //    注意：完成挂靠在章节下的作业（chapter_homework）时绝不自动点亮对应城邦节点！
        if (resolved) {
          const activeBountyForSettle = session.bountyId
            ? get().bounties.find((b) => b.id === session.bountyId && !b.isDeleted) ?? null
            : null;
          const isHomeworkBounty =
            activeBountyForSettle !== null &&
            getEffectiveBountyKind(activeBountyForSettle) !== 'study_plan';

          if (!isHomeworkBounty) {
            const wasAlreadyLit = targetNode.status === 'lit';
            const lightResult = get().lightNode(targetNode.id);

            if (lightResult) {
              didLightTargetNode = !wasAlreadyLit;
              earnedAether += lightResult.earnedAether;
              earnedStardust += lightResult.earnedStardust;
              discoveredCityTitles = lightResult.discoveredCities.map((c) => c.title);
            }

            // 若节点原本已点亮，重访攻坚给予少量灵感星尘加成（方案 B：点亮/重访节点产出星尘）
            if (wasAlreadyLit) {
              const bonusStardust = applyGoldenBonus(
                durationReward.qualified ? 8 : 4,
                get().habitState,
              );
              earnedStardust += bonusStardust;
              set((curr) => ({
                habitState: {
                  ...curr.habitState,
                  resources: {
                    ...curr.habitState.resources,
                    stardust: curr.habitState.resources.stardust + bonusStardust,
                  },
                  updatedAt: nowIso,
                },
              }));
            }
          }

          // 若是城市作业赏金或学习计划子任务：判定是否已全部完成并开启盲盒
          if (session.bountyId) {
            const bounty = get().bounties.find(
              (b) => b.id === session.bountyId && !b.isDeleted,
            );
            if (bounty) {
              const bKind = getEffectiveBountyKind(bounty);
              let shouldCompleteBounty = true;

              if (bKind === 'study_plan' && bounty.targetNodeIds && bounty.targetNodeIds.length > 0) {
                const latestNodes = get().nodes;
                const nodesById = new Map<string, WorldNode>();
                for (const n of latestNodes) {
                  if (!n.isDeleted) nodesById.set(n.id, n);
                }
                const validTargetIds = bounty.targetNodeIds.filter((nid) => nodesById.has(nid));
                const nextDoneIds = Array.from(
                  new Set([...(bounty.completedSubtaskNodeIds ?? []), targetNode.id]),
                );
                const updatedBountyView: CityBounty = {
                  ...bounty,
                  completedSubtaskNodeIds: nextDoneIds,
                };
                const doneNodeCount = validTargetIds.filter((nid) =>
                  isStudyPlanSubtaskDone(updatedBountyView, nid, nodesById),
                ).length;
                const customSubs = bounty.customSubtasks ?? [];
                const doneCustomCount = customSubs.filter((s) => s.completed).length;
                const totalCount = validTargetIds.length + customSubs.length;
                const doneCount = doneNodeCount + doneCustomCount;

                if (doneCount < totalCount) {
                  shouldCompleteBounty = false;
                  set((curr) => ({
                    bounties: curr.bounties.map((b) =>
                      b.id === bounty.id
                        ? { ...b, completedSubtaskNodeIds: nextDoneIds, updatedAt: nowIso }
                        : b,
                    ),
                    lastBuildFeedback: `学习计划「${bounty.title}」子任务进度：${doneCount}/${totalCount}`,
                  }));
                }
              }

              if (shouldCompleteBounty) {
                completedBountyIdForModal = bounty.id;
                const diffMeta = BOUNTY_DIFFICULTY_META[bounty.difficulty ?? 'medium'];
                const reward = bounty.rewardPreview ?? diffMeta.reward;
                const bountyAether = applyGoldenBonus(reward.aether ?? diffMeta.reward.aether, get().habitState);
                const bountyStardust = applyGoldenBonus(
                  reward.stardust ?? diffMeta.reward.stardust,
                  get().habitState,
                );
                const bountyObsidian = applyGoldenBonus(
                  reward.obsidian ?? diffMeta.reward.obsidian,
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
                const pavilionLevel = getMaxPavilionLevel(get().buildings);
                const maxTier = getPavilionUnlockTier(pavilionLevel);
                const luckBonus = pavilionLevel >= 4 ? 0.03 : 0;
                // 深度连续专注额外提高作业赏金的稀有图纸掉率（60m+ +4%，90m+ +8%，120m+ +12%）
                const deepFocusBpBonus =
                  elapsedSeconds >= 7200
                    ? 0.12
                    : elapsedSeconds >= 5400
                      ? 0.08
                      : elapsedSeconds >= 3600
                        ? 0.04
                        : 0;
                const styleCandidates = targetContinent
                  ? getCivBlueprintsForStyle(targetContinent.civilizationStyle, maxTier).filter(
                      (bp) => !existingCodes.has(bp.moduleCode),
                    )
                  : [];
                const fallbackAll =
                  pavilionLevel >= 4
                    ? CIVILIZATION_BLUEPRINTS.filter((bp) => !existingCodes.has(bp.moduleCode))
                    : [];
                const pool = styleCandidates.length > 0 ? styleCandidates : fallbackAll;
                const pickedDef =
                  pool.length > 0 ? (pool[Math.floor(Math.random() * pool.length)] ?? null) : null;

                // 作业赏金稀有图纸掉率按难度梯度（5% / 8% / 12% / 18%，叠加密室与深度心流加成）
                const bountyBpDropChance =
                  (bounty.difficulty === 'epic'
                    ? 0.18
                    : bounty.difficulty === 'hard'
                      ? 0.12
                      : bounty.difficulty === 'easy'
                        ? 0.05
                        : 0.08) +
                  luckBonus +
                  deepFocusBpBonus;
                const rolledBlueprint =
                  pickedDef && Math.random() < bountyBpDropChance
                    ? {
                        moduleCode: pickedDef.moduleCode,
                        moduleType: pickedDef.moduleType,
                        name: pickedDef.label,
                      }
                    : null;
                unlockedBlueprintName = rolledBlueprint ? rolledBlueprint.name : null;

                set((curr) => ({
                  bounties: curr.bounties.map((b) =>
                    b.id === bounty.id
                      ? {
                          ...b,
                          status: 'completed',
                          lootClaimed: true,
                          customSubtasks: b.customSubtasks
                            ? b.customSubtasks.map((sub) => ({ ...sub, completed: true }))
                            : undefined,
                          updatedAt: nowIso,
                        }
                      : b,
                  ),
                  habitState: {
                    ...curr.habitState,
                    resources: {
                      ...curr.habitState.resources,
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

                get().checkAndRecordContinentClear(targetNode.continentId);
              }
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

        // 3. 若中途切换了任务，顺便一并结算本次额外勾选的归属项
        const extraRes =
          extraAttributions.length > 0
            ? applyMultiAttributions(extraAttributions, {
                skipNodeId: targetNode.id,
                skipBountyId: session.bountyId,
              })
            : null;
        if (extraRes) {
          earnedAether += extraRes.extraAether;
          earnedStardust += extraRes.extraStardust;
          earnedObsidian += extraRes.extraObsidian;
          discoveredCityTitles = [...discoveredCityTitles, ...extraRes.discoveredCityTitles];
          unlockedBlueprintName = unlockedBlueprintName ?? extraRes.unlockedBlueprintName;
          completedBountyIdForModal = completedBountyIdForModal ?? extraRes.completedBountyId;
        }

        // 4. 若选定了专注伴读伙伴，将本次专注时长、顿悟与点亮成果转化为 TA 的经验值与亲密值
        const companionReport = applyCompanionSettlement();
          const farmlandsRipenedCount = ripenFarmlandsFromFocus();

        // 记录本次节点/赏金专注的时长、净增资源与已完成赏金至当日账本（lightNode 已计入自身点亮星尘，避免重复叠加）
        const lightNodeAether = 0;
        const lightNodeStardust = didLightTargetNode
          ? applyGoldenBonus(targetNode.nodeType === 'wonder' ? 32 : 18, state.habitState)
          : 0;
        const completedBountyEntry =
          completedBountyIdForModal
            ? get().bounties.find((b) => b.id === completedBountyIdForModal) ?? null
            : null;

        persistActiveFocusSession(null);
        set((curr) => ({
          dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
            aether: Math.max(0, earnedAether - lightNodeAether - (extraRes?.extraAether ?? 0)),
            stardust: Math.max(0, earnedStardust - lightNodeStardust - (extraRes?.extraStardust ?? 0)),
            obsidian: Math.max(0, earnedObsidian - (extraRes?.extraObsidian ?? 0)),
            insightShards: earnedInsightShards,
            focusSeconds: elapsedSeconds,
            focusSessions: 1,
            completedBounty: completedBountyEntry
              ? {
                  id: completedBountyEntry.id,
                  title: completedBountyEntry.title,
                  difficulty: completedBountyEntry.difficulty ?? 'medium',
                }
              : undefined,
          }),
          focusSession: {
            ...INITIAL_FOCUS_SESSION,
            phase: 'resting',
          },
        }));

        return {
          nodeId: targetNode.id,
          bountyId: completedBountyIdForModal,
          resolved,
          elapsedSeconds,
          ahaNotesAdded: ahaCount,
          distractionsBlocked: dumpCount,
          earnedAether,
          earnedStardust,
          earnedObsidian,
          earnedInsightShards,
          flowTierLabel: durationReward.tierLabel,
          flowMultiplier: durationReward.flowMultiplier,
          durationQualified: durationReward.qualified,
          discoveredCityTitles,
          unlockedBlueprintName,
          companionReport,
          farmlandsRipenedCount,
          attributedLabels: extraRes?.attributedLabels ?? [],
        };
      },

      recordRetroFocusLog: (input) => {
        const clampedMins = Math.max(5, Math.min(360, Math.round(input.durationMinutes)));
        const elapsedSeconds = clampedMins * 60;
        const now = new Date();
        const nowIso = now.toISOString();
        const startedIso = new Date(now.getTime() - elapsedSeconds * 1000).toISOString();
        const cleanNote = input.note?.trim() ?? '';
        const attributions = input.attributions ?? [];

        // 借助盲开会话通道统一执行结算，保证时长奖励、多选归属、伴读成长、农田催熟与云端账本 100% 一致
        const prevSession = get().focusSession;
        const wasActive = prevSession.phase === 'takeoff' || prevSession.phase === 'cruise';
        if (wasActive) {
          // 若当前正好在进行实时专注，避免覆盖实时专注态，直接用独立补录逻辑入账
          const todayStr = getLocalDateString(now);
          const hs = get().habitState;
          const durationReward = computeFocusDurationReward(elapsedSeconds);
          const microQualified = !durationReward.qualified && elapsedSeconds >= 180;
          const earnedAether = durationReward.qualified
            ? applyGoldenBonus(durationReward.baseAether, hs)
            : microQualified
              ? applyGoldenBonus(Math.max(3, Math.round(clampedMins * 0.6)), hs)
              : 0;
          const earnedStardust = durationReward.qualified
            ? applyGoldenBonus(durationReward.baseStardust, hs)
            : microQualified
              ? applyGoldenBonus(Math.max(2, Math.round(clampedMins * 0.4)), hs)
              : 0;
          const earnedObsidian = durationReward.qualified
            ? applyGoldenBonus(durationReward.baseObsidian, hs)
            : microQualified
              ? applyGoldenBonus(Math.max(1, Math.round(clampedMins * 0.25)), hs)
              : 0;
          set((curr) => ({
            habitState: {
              ...curr.habitState,
              resources: {
                ...curr.habitState.resources,
                aether: curr.habitState.resources.aether + earnedAether,
                stardust: curr.habitState.resources.stardust + earnedStardust,
                obsidian: curr.habitState.resources.obsidian + earnedObsidian,
              },
              updatedAt: nowIso,
            },
            dailyStatsByDate: mergeDailyLedger(curr.dailyStatsByDate, todayStr, {
              aether: earnedAether,
              stardust: earnedStardust,
              obsidian: earnedObsidian,
              focusSeconds: elapsedSeconds,
              focusSessions: 1,
            }),
            lastBuildFeedback: `已补录一段 ${clampedMins} 分钟航程日志`,
          }));
          return {
            nodeId: null,
            bountyId: null,
            resolved: true,
            elapsedSeconds,
            ahaNotesAdded: 0,
            distractionsBlocked: 0,
            earnedAether,
            earnedStardust,
            earnedObsidian,
            earnedInsightShards: 0,
            flowTierLabel: durationReward.qualified ? durationReward.tierLabel : '航程补录',
            flowMultiplier: durationReward.flowMultiplier,
            durationQualified: durationReward.qualified,
            discoveredCityTitles: [],
            unlockedBlueprintName: null,
            isRetroLog: true,
            residentGreeting:
              input.source === 'auto_capture' && input.appName
                ? `刚才见你在 ${input.appName} 投入了 ${clampedMins} 分钟，已经悄悄帮你记进航海日志啦！`
                : `刚才见你太投入了没打扰你，我帮你把这段 ${clampedMins} 分钟的航程记进日志啦！`,
          };
        }

        const syntheticSession: FocusSession = {
          nodeId: null,
          bountyId: null,
          customSubtaskId: null,
          habitId: null,
          isBlindMode: true,
          anchorTitle:
            input.label?.trim() ||
            (input.source === 'auto_capture' && input.appName
              ? `${input.appName} · 无感专注捕获`
              : '补录航海日志'),
          phase: 'cruise',
          startedAt: startedIso,
          elapsedSeconds,
          sessionDistractionsBlocked: 0,
          pendingBrainDumps: [],
          pendingAhaNotes: cleanNote
            ? [
                {
                  id: generateUUID(),
                  content: cleanNote,
                  createdAt: nowIso,
                },
              ]
            : [],
        };

        set({ focusSession: syntheticSession });
        const summary = get().settleFocusSession(true, attributions);
        if (!summary) {
          return null;
        }
        const greeting =
          input.source === 'auto_capture' && input.appName
            ? `刚才见你在 ${input.appName} 持续投入了 ${clampedMins} 分钟，已经稳稳收进 Terra 航海日志啦！`
            : `刚才见你太投入了没打扰你，我帮你把这段 ${clampedMins} 分钟的航程记进日志啦！`;
        set({
          lastBuildFeedback: greeting,
        });
        return {
          ...summary,
          isRetroLog: true,
          residentGreeting: greeting,
        };
      },

      endFocusSession: () => {
        get().settleFocusSession(false);
      },

      extractSnapshot: () => pickSnapshot(get()),

      applyRemoteFocusSession: (remote) => {
        const curr = get();
        const nextFocusSession = hydrateFocusSessionFromRemote(
          remote,
          curr.nodes,
          curr.customHabits ?? DEFAULT_FALLBACK_HABITS,
          curr.bounties,
          true,
        );
        const isRemoteFocusActive =
          nextFocusSession.phase === 'takeoff' || nextFocusSession.phase === 'cruise';
        persistActiveFocusSession(isRemoteFocusActive ? nextFocusSession : null);
        set((state) => ({
          focusSession: nextFocusSession,
          selectedNodeId:
            isRemoteFocusActive &&
            nextFocusSession.nodeId &&
            state.nodes.some((n) => n.id === nextFocusSession.nodeId && !n.isDeleted)
              ? nextFocusSession.nodeId
              : state.selectedNodeId,
        }));
      },

      hydrateFromSnapshot: (snapshot, options) => {
        const preserveFocus = options?.preserveFocus === true;
        const currFocus = get().focusSession;
        const nextFocusSession = preserveFocus
          ? currFocus
          : snapshot.activeFocusSession !== undefined
            ? hydrateFocusSessionFromRemote(
                snapshot.activeFocusSession,
                snapshot.nodes,
                snapshot.customHabits ?? DEFAULT_FALLBACK_HABITS,
                snapshot.bounties,
                true,
              )
            : currFocus;
        const isRemoteFocusActive =
          nextFocusSession.phase === 'takeoff' || nextFocusSession.phase === 'cruise';
        if (!preserveFocus) {
          persistActiveFocusSession(isRemoteFocusActive ? nextFocusSession : null);
        }

        const nextBuildings = ensurePrebuiltCoreBuildings(
          snapshot.buildings,
          snapshot.userId,
        );
        const normalizedGranary = normalizeGranaryState(snapshot.granaryState);
        const rawCitizens = snapshot.citizens ?? [];
        const hasDepartedHistory = (normalizedGranary.departedCitizensCount ?? 0) > 0;
        const ensuredCitizens =
          rawCitizens.length > 0 || hasDepartedHistory
            ? rawCitizens
            : [createStarterCitizenPammy()];
        const ensuredCompanionId =
          snapshot.studyCompanionId &&
          ensuredCitizens.some((c) => c.id === snapshot.studyCompanionId)
            ? snapshot.studyCompanionId
            : rawCitizens.length === 0 && ensuredCitizens.length > 0
              ? ensuredCitizens[0]!.id
              : null;

        isHydratingWorldSnapshot = true;
        try {
          set((curr) => ({
            ...snapshot,
            buildings: nextBuildings,
            homelandLinks: snapshot.homelandLinks ?? [],
            customHabits: snapshot.customHabits ?? DEFAULT_FALLBACK_HABITS,
            clearedContinents: snapshot.clearedContinents ?? [],
            citizens: ensuredCitizens,
            studyCompanionId: ensuredCompanionId,
            granaryState: normalizedGranary,
            museumWings: snapshot.museumWings ?? DEFAULT_MUSEUM_WINGS,
            museumExhibits:
              snapshot.museumExhibits ?? createSeedMuseumExhibits(new Date().toISOString()),
            timeCapsules: snapshot.timeCapsules ?? [],
            milestoneMoments: snapshot.milestoneMoments ?? [],
            inspirationExcerpts: snapshot.inspirationExcerpts ?? [],
            scheduleTaskOrder: snapshot.scheduleTaskOrder ?? {},
            dailyStatsByDate: snapshot.dailyStatsByDate ?? {},
            lastActiveDate: snapshot.lastActiveDate ?? curr.lastActiveDate ?? null,
            lastDailySummaryDate:
              snapshot.lastDailySummaryDate ?? curr.lastDailySummaryDate ?? null,
            pendingDailySummaryDate:
              curr.pendingDailySummaryDate &&
              snapshot.lastDailySummaryDate === curr.pendingDailySummaryDate
                ? null
                : curr.pendingDailySummaryDate,
            lastObservatoryEchoDate: snapshot.lastObservatoryEchoDate ?? null,
            aiSettings: snapshot.aiSettings ?? curr.aiSettings,
            dailyBriefingCache:
              snapshot.dailyBriefingCache !== undefined
                ? snapshot.dailyBriefingCache
                : (curr.dailyBriefingCache ?? null),
            residentChatHistories:
              snapshot.residentChatHistories !== undefined
                ? snapshot.residentChatHistories
                : (curr.residentChatHistories ?? {}),
            smartReminders:
              snapshot.smartReminders !== undefined
                ? snapshot.smartReminders
                : (curr.smartReminders ?? []),
            worldEditedAtMs: getSnapshotEditedAtMs(snapshot, snapshot.lastSyncedAt),
            focusSession: preserveFocus ? curr.focusSession : nextFocusSession,
            selectedNodeId:
              !preserveFocus && isRemoteFocusActive
                ? nextFocusSession.nodeId
                : curr.selectedNodeId,
            syncState: 'synced',
          }));
          get().tickHabitLifecycle({ skipLivingEconomyTick: true });
          lastTrackedMeaningfulHash = computeMeaningfulWorldHash(pickSnapshot(get()));
        } finally {
          isHydratingWorldSnapshot = false;
        }
      },

      resetToSeed: () => {
        const freshSeed = createSeedWorldSnapshot();
        persistActiveFocusSession(null);
        isHydratingWorldSnapshot = true;
        try {
          set({
            ...freshSeed,
            activeScene: { kind: 'homeland' },
            worldView: { kind: 'overview' },
            selectedNodeId: null,
            selectedBuildingId: null,
            activeFunctionalBuildingId: null,
            selectedLinkId: null,
            movingBuildingId: null,
            movingNodeId: null,
            selectedCitizenIds: [],
            rtsBoxSelectMode: false,
            rtsCommandEvent: null,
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
          lastTrackedMeaningfulHash = computeMeaningfulWorldHash(pickSnapshot(get()));
        } finally {
          isHydratingWorldSnapshot = false;
        }
        return freshSeed;
      },
    }),
    {
      name: STORAGE_KEY,
      storage: createJSONStorage(() => terraStorageAdapter),
      partialize: (state): WorldSnapshot => pickSnapshot(state),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState as Partial<WorldSnapshot> | null) ?? {};
        return {
          ...currentState,
          ...persisted,
          customHabits: persisted.customHabits ?? currentState.customHabits ?? DEFAULT_FALLBACK_HABITS,
          clearedContinents: persisted.clearedContinents ?? currentState.clearedContinents ?? [],
          citizens: persisted.citizens ?? currentState.citizens ?? [],
          studyCompanionId:
            persisted.studyCompanionId !== undefined
              ? persisted.studyCompanionId
              : (currentState.studyCompanionId ?? null),
          granaryState: normalizeGranaryState(
            persisted.granaryState ?? currentState.granaryState,
          ),
          museumWings: persisted.museumWings ?? currentState.museumWings ?? DEFAULT_MUSEUM_WINGS,
          museumExhibits: persisted.museumExhibits ?? currentState.museumExhibits ?? [],
          timeCapsules: persisted.timeCapsules ?? currentState.timeCapsules ?? [],
          milestoneMoments: persisted.milestoneMoments ?? currentState.milestoneMoments ?? [],
          inspirationExcerpts:
            persisted.inspirationExcerpts ?? currentState.inspirationExcerpts ?? [],
          scheduleTaskOrder: persisted.scheduleTaskOrder ?? currentState.scheduleTaskOrder ?? {},
          dailyStatsByDate: persisted.dailyStatsByDate ?? currentState.dailyStatsByDate ?? {},
          lastActiveDate: persisted.lastActiveDate ?? currentState.lastActiveDate ?? null,
          lastDailySummaryDate:
            persisted.lastDailySummaryDate ?? currentState.lastDailySummaryDate ?? null,
          lastObservatoryEchoDate:
            persisted.lastObservatoryEchoDate ?? currentState.lastObservatoryEchoDate ?? null,
          aiSettings: persisted.aiSettings ?? currentState.aiSettings,
          dailyBriefingCache:
            persisted.dailyBriefingCache !== undefined
              ? persisted.dailyBriefingCache
              : (currentState.dailyBriefingCache ?? null),
          residentChatHistories:
            persisted.residentChatHistories ?? currentState.residentChatHistories ?? {},
          smartReminders:
            persisted.smartReminders ?? currentState.smartReminders ?? [],
          worldEditedAtMs:
            typeof persisted.worldEditedAtMs === 'number'
              ? persisted.worldEditedAtMs
              : currentState.worldEditedAtMs,
        };
      },
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error(
            '[TerraPersist] 本地存档水合异常，保持写入保护锁以防覆盖数据:',
            error,
          );
          return;
        }
        // 严格在水合合并完成后才解锁存储写入闸门，彻底杜绝未水合种子覆写本地存档
        unlockTerraPersistWrites();
        isHydratingWorldSnapshot = true;
        try {
          state?.setHasHydrated(true);
          state?.tickHabitLifecycle({ skipLivingEconomyTick: true });
          if (state) {
            // 为既有存档自动补齐预生成核心建筑，并在从未有居民离开的历史存档中补齐初始伴读 Pammy
            const patchedBuildings = ensurePrebuiltCoreBuildings(state.buildings, state.userId);
            const currentCitizens = state.citizens ?? [];
            const hasDepartedHistory = (state.granaryState?.departedCitizensCount ?? 0) > 0;
            const shouldInjectPammy = currentCitizens.length === 0 && !hasDepartedHistory;
            if (patchedBuildings !== state.buildings || shouldInjectPammy) {
              const ensuredCitizens = shouldInjectPammy
                ? [createStarterCitizenPammy()]
                : currentCitizens;
              useMockWorldStore.setState({
                ...(patchedBuildings !== state.buildings ? { buildings: patchedBuildings } : {}),
                ...(shouldInjectPammy
                  ? {
                      citizens: ensuredCitizens,
                      studyCompanionId: state.studyCompanionId ?? ensuredCitizens[0]!.id,
                    }
                  : {}),
              });
            }
            // 清理残留的孤立已删大陆节点/章节，确保天文台编年史只保留有效大陆统计
            const activeContinentIds = new Set(
              state.continents.filter((c) => !c.isDeleted).map((c) => c.id),
            );
            for (const cId of activeContinentIds) {
              useMockWorldStore.getState().checkAndRecordContinentClear(cId);
            }

            // 若手机息屏或系统回收 WebView 后重新拉起应用，自动恢复未结算的专注会话并补齐熄屏期间经过时间
            const restored = loadPersistedActiveFocusSession(
              state.nodes,
              state.customHabits ?? DEFAULT_FALLBACK_HABITS,
              state.bounties,
            );
            if (restored) {
              useMockWorldStore.setState({
                focusSession: restored,
                ...(restored.nodeId ? { selectedNodeId: restored.nodeId } : {}),
              });
            }
          }
          lastTrackedMeaningfulHash = computeMeaningfulWorldHash(
            pickSnapshot(useMockWorldStore.getState()),
          );
        } finally {
          isHydratingWorldSnapshot = false;
        }
      },
    },
  ),
);

// 严格仅响应「用户主动操作」推进存档时间戳 worldEditedAtMs：
// 任何云端拉取、本地水合、后台计时、离线补算、居民自动施工/自动收割均运行在被动保护锁内，绝不推进时间戳！
useMockWorldStore.subscribe((state) => {
  if (!state.hasHydrated) {
    return;
  }
  const nextHash = computeMeaningfulWorldHash(pickSnapshot(state));
  if (isHydratingWorldSnapshot || passiveSystemMutationDepth > 0) {
    lastTrackedMeaningfulHash = nextHash;
    return;
  }
  if (!lastTrackedMeaningfulHash) {
    lastTrackedMeaningfulHash = nextHash;
    return;
  }
  if (nextHash !== lastTrackedMeaningfulHash) {
    lastTrackedMeaningfulHash = nextHash;
    const nextTs = Math.max(Date.now(), (state.worldEditedAtMs ?? 0) + 1);
    isHydratingWorldSnapshot = true;
    try {
      useMockWorldStore.setState({ worldEditedAtMs: nextTs });
    } finally {
      isHydratingWorldSnapshot = false;
    }
  }
});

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
