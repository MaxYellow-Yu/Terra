import { PowerSyncDatabase } from '@powersync/web';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type {
  AhaNote,
  AiResidentSettings,
  BiomeType,
  BountyCustomSubtask,
  BountyDifficulty,
  BountyKind,
  BrainDumpLog,
  BuildingModuleType,
  CityBounty,
  CivilizationStyle,
  ClearedContinentRecord,
  Continent,
  ContinentRuin,
  CourseChapter,
  CustomHabitItem,
  DailyActivityRecord,
  DailyBriefingCache,
  FleetStatus,
  FocusSession,
  HabitLog,
  HabitState,
  HomelandBuilding,
  HomelandCitizen,
  HomelandGranaryState,
  HomelandLink,
  InspirationExcerpt,
  MilestoneMoment,
  MuseumExhibit,
  MuseumWing,
  NodeFogStatus,
  ResidentChatMessage,
  ResourceInventory,
  SmartReminder,
  StudyPlanSubKind,
  TeleportObelisk,
  TimeCapsuleLetter,
  UnlockedBlueprint,
  VitalityStatus,
  WarehouseItemId,
  WorldNode,
  WorldNodeType,
  WorldSnapshot,
} from '@/types/world';
import { terraPowerSyncSchema } from './powerSyncSchema';
import { NIL_UUID } from './powerSyncConnector';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { isInPassiveSystemMutation, useMockWorldStore } from './mockStore';
import {
  computeMeaningfulWorldHash,
  getSnapshotEditedAtMs,
} from '@/utils/worldSnapshotStamp';

/** 存于 unlocked_blueprints 表中的系统扩展元信息行标识（兼容 001 建表脚本实现 100% 全字段同步） */
const EXTRA_STATE_MODULE_CODE = '__terra_ext_v1__';
/** 独立的极轻量专注实时状态行标识（约 300 字节，与世界/建筑同步彻底分离，零延迟双端同步） */
const FOCUS_LIVE_MODULE_CODE = '__terra_focus_v1__';
const SYNC_BACKUP_STORAGE_KEY = 'terra-cloud-sync-backups-v1';
const DEVICE_ID_STORAGE_KEY = 'terra-sync-device-id-v1';
const MAX_SYNC_BACKUPS = 8;

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') {
    return 'ssr-device';
  }
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const next =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

const LOCAL_DEVICE_ID = getOrCreateDeviceId();

interface FocusLiveEnvelope {
  readonly v: 1;
  readonly updatedAtMs: number;
  readonly deviceId: string;
  readonly session: FocusSession | null;
}

function parseWatermarkMs(ts: string | null | undefined): number {
  if (!ts) return 0;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : 0;
}

function normalizeLiveFocus(session: FocusSession | null | undefined): FocusSession | null {
  if (
    !session ||
    (!session.nodeId && !session.habitId && !session.bountyId && !session.anchorTitle) ||
    !session.startedAt ||
    (session.phase !== 'takeoff' && session.phase !== 'cruise')
  ) {
    return null;
  }
  return {
    nodeId: session.nodeId ?? null,
    bountyId: session.bountyId ?? null,
    customSubtaskId: session.customSubtaskId ?? null,
    habitId: session.habitId ?? null,
    anchorTitle: session.anchorTitle ?? '',
    phase: 'takeoff',
    startedAt: session.startedAt,
    elapsedSeconds: 0,
    sessionDistractionsBlocked: Math.max(0, Math.floor(session.sessionDistractionsBlocked ?? 0)),
    pendingBrainDumps: Array.isArray(session.pendingBrainDumps) ? session.pendingBrainDumps : [],
    pendingAhaNotes: Array.isArray(session.pendingAhaNotes) ? session.pendingAhaNotes : [],
  };
}

function computeFocusCoreHash(session: FocusSession | null | undefined): string {
  return JSON.stringify(normalizeLiveFocus(session));
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val: string | null | undefined): val is string {
  return typeof val === 'string' && UUID_RE.test(val);
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface SyncBackupEntry {
  readonly id: string;
  readonly createdAt: string;
  readonly reason: string;
  readonly summary: string;
  readonly snapshot: WorldSnapshot;
}

function buildSnapshotSummary(snapshot: WorldSnapshot): string {
  const activeContinents = snapshot.continents.filter((c) => !c.isDeleted).length;
  const activeNodes = snapshot.nodes.filter((n) => !n.isDeleted).length;
  const activeBuildings = snapshot.buildings.filter((b) => !b.isDeleted).length;
  const activeBounties = snapshot.bounties.filter((b) => !b.isDeleted).length;
  return `${activeContinents} 大陆 · ${activeNodes} 节点 · ${activeBounties} 作业 · ${activeBuildings} 主城建筑`;
}

/** 读取本机保存的云同步防误覆盖历史快照列表（按时间倒序） */
export function listSyncBackups(): readonly SyncBackupEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SYNC_BACKUP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SyncBackupEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSyncBackups(entries: readonly SyncBackupEntry[]): void {
  if (typeof window === 'undefined') return;
  const trimmed = entries.slice(0, MAX_SYNC_BACKUPS);
  try {
    window.localStorage.setItem(SYNC_BACKUP_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // 若因博物院照片 DataURL 较大超出 localStorage 配额，剥离旧备份内照片后重试保存
    const compacted = trimmed.slice(0, 4).map((item) => ({
      ...item,
      snapshot: {
        ...item.snapshot,
        museumExhibits: (item.snapshot.museumExhibits ?? []).map((ex) =>
          ex.photoDataUrl ? { ...ex, photoDataUrl: undefined } : ex,
        ),
      },
    }));
    try {
      window.localStorage.setItem(SYNC_BACKUP_STORAGE_KEY, JSON.stringify(compacted));
    } catch {
      // 忽略配额极限异常
    }
  }
}

/** 在可能发生覆盖的操作前，自动留存一份本机/云端快照以供一键回退 */
export function saveSyncBackup(reason: string, snapshot: WorldSnapshot): SyncBackupEntry | null {
  if (typeof window === 'undefined') return null;
  const existing = listSyncBackups();
  const nextHash = computeSnapshotContentHash(snapshot);
  // 若最新一条备份内容与当前完全一致，则不重复刷屏堆积
  if (existing[0] && computeSnapshotContentHash(existing[0].snapshot) === nextHash) {
    return existing[0];
  }
  const entry: SyncBackupEntry = {
    id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    reason,
    summary: buildSnapshotSummary(snapshot),
    snapshot,
  };
  persistSyncBackups([entry, ...existing]);
  return entry;
}

export function deleteSyncBackup(backupId: string): readonly SyncBackupEntry[] {
  const next = listSyncBackups().filter((item) => item.id !== backupId);
  persistSyncBackups(next);
  return next;
}

interface ExtraSyncEnvelope {
  readonly customHabits?: readonly CustomHabitItem[];
  readonly museumWings?: readonly MuseumWing[];
  readonly museumExhibits?: readonly MuseumExhibit[];
  readonly timeCapsules?: readonly TimeCapsuleLetter[];
  readonly milestoneMoments?: readonly MilestoneMoment[];
  readonly inspirationExcerpts?: readonly InspirationExcerpt[];
  readonly scheduleTaskOrder?: Readonly<Record<string, readonly string[]>>;
  readonly dailyStatsByDate?: Readonly<Record<string, DailyActivityRecord>>;
  readonly lastActiveDate?: string | null;
  readonly lastDailySummaryDate?: string | null;
  readonly lastObservatoryEchoDate?: string | null;
  readonly lastPhysicalMilestoneDate?: string | null;
  readonly fleetFocusSeconds?: number;
  readonly fleetCompletionRatio?: number;
  readonly fleetVoyageDate?: string | null;
  readonly activeFocusSession?: FocusSession | null;
  readonly clearedContinents?: readonly ClearedContinentRecord[];
  readonly citizens?: readonly HomelandCitizen[];
  readonly studyCompanionId?: string | null;
  readonly granaryState?: HomelandGranaryState;
  readonly aiSettings?: AiResidentSettings;
  readonly dailyBriefingCache?: DailyBriefingCache | null;
  readonly residentChatHistories?: Readonly<Record<string, readonly ResidentChatMessage[]>>;
  readonly smartReminders?: readonly SmartReminder[];
  readonly insightShards?: number;
  readonly worldEditedAtMs?: number;
  readonly buildingExtras?: Readonly<
    Record<
      string,
      {
        readonly constructionProgress?: number;
        readonly constructionDurationSec?: number;
        readonly projectStage?: number;
        readonly projectTotalStages?: number;
        readonly projectStageFunded?: boolean;
        readonly cropGrowth?: number;
        readonly plantedCropId?: WarehouseItemId | null;
        readonly autoReplant?: boolean;
        readonly totalHarvests?: number;
        readonly customInscription?: string;
        readonly monumentContinentId?: string;
      }
    >
  >;
  readonly linkExtras?: Readonly<
    Record<
      string,
      {
        readonly moduleCode?: string;
        readonly lengthCost?: Readonly<Partial<ResourceInventory>>;
      }
    >
  >;
  readonly bountyExtras?: Readonly<
    Record<
      string,
      {
        readonly bountyKind?: BountyKind;
        readonly studySubKind?: StudyPlanSubKind;
        readonly continentId?: string | null;
        readonly targetNodeIds?: readonly string[];
        readonly completedSubtaskNodeIds?: readonly string[];
        readonly customSubtasks?: readonly BountyCustomSubtask[];
        readonly scheduledDates?: readonly string[];
        readonly rolledOverFromDates?: readonly string[];
        readonly totalFocusSeconds?: number;
        readonly focusSessionsCount?: number;
        readonly lastFocusedAt?: string;
      }
    >
  >;
  readonly nodeScheduleExtras?: Readonly<
    Record<
      string,
      {
        readonly scheduledDates?: readonly string[];
        readonly rolledOverFromDates?: readonly string[];
      }
    >
  >;
}

function extractExtraEnvelope(snapshot: WorldSnapshot): ExtraSyncEnvelope {
  const buildingExtras: Record<
    string,
    {
      readonly constructionProgress?: number;
      readonly constructionDurationSec?: number;
      readonly projectStage?: number;
      readonly projectTotalStages?: number;
      readonly projectStageFunded?: boolean;
      readonly cropGrowth?: number;
      readonly plantedCropId?: WarehouseItemId | null;
      readonly autoReplant?: boolean;
      readonly totalHarvests?: number;
      readonly customInscription?: string;
      readonly monumentContinentId?: string;
    }
  > = {};
  for (const b of snapshot.buildings) {
    if (
      typeof b.constructionProgress === 'number' ||
      typeof b.constructionDurationSec === 'number' ||
      typeof b.projectStage === 'number' ||
      typeof b.projectTotalStages === 'number' ||
      typeof b.projectStageFunded === 'boolean' ||
      typeof b.cropGrowth === 'number' ||
      b.plantedCropId !== undefined ||
      typeof b.autoReplant === 'boolean' ||
      typeof b.totalHarvests === 'number' ||
      b.customInscription ||
      b.monumentContinentId
    ) {
      buildingExtras[b.id] = {
        constructionProgress: b.constructionProgress,
        constructionDurationSec: b.constructionDurationSec,
        projectStage: b.projectStage,
        projectTotalStages: b.projectTotalStages,
        projectStageFunded: b.projectStageFunded,
        cropGrowth: b.cropGrowth,
        plantedCropId: b.plantedCropId,
        autoReplant: b.autoReplant,
        totalHarvests: b.totalHarvests,
        customInscription: b.customInscription,
        monumentContinentId: b.monumentContinentId,
      };
    }
  }
  const linkExtras: Record<
    string,
    {
      readonly moduleCode?: string;
      readonly lengthCost?: Readonly<Partial<ResourceInventory>>;
    }
  > = {};
  for (const l of snapshot.homelandLinks ?? []) {
    if (l.moduleCode || l.lengthCost) {
      linkExtras[l.id] = {
        moduleCode: l.moduleCode,
        lengthCost: l.lengthCost,
      };
    }
  }
  const bountyExtras: Record<
    string,
    {
      readonly bountyKind?: BountyKind;
      readonly studySubKind?: StudyPlanSubKind;
      readonly continentId?: string | null;
      readonly targetNodeIds?: readonly string[];
      readonly completedSubtaskNodeIds?: readonly string[];
      readonly customSubtasks?: readonly BountyCustomSubtask[];
      readonly scheduledDates?: readonly string[];
      readonly rolledOverFromDates?: readonly string[];
      readonly totalFocusSeconds?: number;
      readonly focusSessionsCount?: number;
      readonly lastFocusedAt?: string;
    }
  > = {};
  for (const bo of snapshot.bounties) {
    if (
      bo.bountyKind ||
      bo.studySubKind ||
      bo.continentId ||
      (bo.targetNodeIds && bo.targetNodeIds.length > 0) ||
      (bo.completedSubtaskNodeIds && bo.completedSubtaskNodeIds.length > 0) ||
      (bo.customSubtasks && bo.customSubtasks.length > 0) ||
      (bo.scheduledDates && bo.scheduledDates.length > 0) ||
      (bo.rolledOverFromDates && bo.rolledOverFromDates.length > 0) ||
      (bo.totalFocusSeconds ?? 0) > 0 ||
      (bo.focusSessionsCount ?? 0) > 0 ||
      bo.lastFocusedAt
    ) {
      bountyExtras[bo.id] = {
        bountyKind: bo.bountyKind,
        studySubKind: bo.studySubKind,
        continentId: bo.continentId ?? null,
        targetNodeIds: bo.targetNodeIds,
        completedSubtaskNodeIds: bo.completedSubtaskNodeIds,
        customSubtasks: bo.customSubtasks,
        scheduledDates: bo.scheduledDates,
        rolledOverFromDates: bo.rolledOverFromDates,
        totalFocusSeconds: bo.totalFocusSeconds,
        focusSessionsCount: bo.focusSessionsCount,
        lastFocusedAt: bo.lastFocusedAt,
      };
    }
  }
  const nodeScheduleExtras: Record<
    string,
    {
      readonly scheduledDates?: readonly string[];
      readonly rolledOverFromDates?: readonly string[];
    }
  > = {};
  for (const nd of snapshot.nodes) {
    if (
      (nd.scheduledDates && nd.scheduledDates.length > 0) ||
      (nd.rolledOverFromDates && nd.rolledOverFromDates.length > 0)
    ) {
      nodeScheduleExtras[nd.id] = {
        scheduledDates: nd.scheduledDates,
        rolledOverFromDates: nd.rolledOverFromDates,
      };
    }
  }
  return {
    customHabits: snapshot.customHabits,
    museumWings: snapshot.museumWings,
    museumExhibits: snapshot.museumExhibits,
    timeCapsules: snapshot.timeCapsules,
    milestoneMoments: snapshot.milestoneMoments ?? [],
    inspirationExcerpts: snapshot.inspirationExcerpts ?? [],
    scheduleTaskOrder: snapshot.scheduleTaskOrder ?? {},
    dailyStatsByDate: snapshot.dailyStatsByDate ?? {},
    lastActiveDate: snapshot.lastActiveDate ?? null,
    lastDailySummaryDate: snapshot.lastDailySummaryDate ?? null,
    lastObservatoryEchoDate: snapshot.lastObservatoryEchoDate ?? null,
    lastPhysicalMilestoneDate: snapshot.habitState.lastPhysicalMilestoneDate ?? null,
    fleetFocusSeconds: snapshot.habitState.fleetFocusSeconds ?? 0,
    fleetCompletionRatio: snapshot.habitState.fleetCompletionRatio,
    fleetVoyageDate: snapshot.habitState.fleetVoyageDate ?? null,
    activeFocusSession: snapshot.activeFocusSession ?? null,
    clearedContinents: snapshot.clearedContinents ?? [],
    citizens: snapshot.citizens ?? [],
    studyCompanionId: snapshot.studyCompanionId ?? null,
    granaryState: snapshot.granaryState,
    aiSettings: snapshot.aiSettings,
    dailyBriefingCache: snapshot.dailyBriefingCache ?? null,
    residentChatHistories: snapshot.residentChatHistories ?? {},
    smartReminders: snapshot.smartReminders ?? [],
    insightShards: snapshot.habitState.resources.insightShards ?? 0,
    worldEditedAtMs: snapshot.worldEditedAtMs,
    buildingExtras,
    linkExtras,
    bountyExtras,
    nodeScheduleExtras,
  };
}

/** 计算世界「必要业务改动」哈希（彻底排除被动后台计时、专注会话与易变时间戳） */
function computeSnapshotContentHash(snapshot: WorldSnapshot): string {
  return computeMeaningfulWorldHash(snapshot);
}

/** 将演示种子中的固定 UUID 确定性地重映射为当前用户专属 UUID（解决多账号共享 001 表主键冲突） */
function deterministicScopedUuid(userId: string, originalId: string): string {
  const input = `${userId}::${originalId}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  let h3 = 0x9e3779b9 ^ input.length;
  let h4 = 0x85ebca6b ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822519);
    h4 = Math.imul(h4 ^ ch, 3266489917);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  const raw = `${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-4${raw.slice(13, 16)}-8${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

const DEMO_UUID_RE = /^[0-9a-f]a100000-0000-4000-8000-|^[0-9a-f]{2}100000-0000-4000-8000-/i;

function remapDemoIdsForUser(snapshot: WorldSnapshot, userId: string): WorldSnapshot {
  const idMap = new Map<string, string>();
  const mapId = (id: string): string => {
    if (!id || !DEMO_UUID_RE.test(id)) return id;
    const existing = idMap.get(id);
    if (existing) return existing;
    const next = deterministicScopedUuid(userId, id);
    idMap.set(id, next);
    return next;
  };
  const mapNullableId = (id: string | null | undefined): string | null =>
    id ? mapId(id) : null;

  return {
    ...snapshot,
    userId,
    continents: snapshot.continents.map((c) => ({
      ...c,
      id: mapId(c.id),
      userId,
    })),
    chapters: snapshot.chapters.map((ch) => ({
      ...ch,
      id: mapId(ch.id),
      userId,
      continentId: mapId(ch.continentId),
      placedNodeId: mapNullableId(ch.placedNodeId),
    })),
    ruins: snapshot.ruins.map((r) => ({
      ...r,
      id: mapId(r.id),
      continentId: mapId(r.continentId),
    })),
    nodes: snapshot.nodes.map((n) => ({
      ...n,
      id: mapId(n.id),
      userId,
      continentId: mapId(n.continentId),
      chapterId: mapNullableId(n.chapterId),
    })),
    obelisks: snapshot.obelisks.map((o) => ({
      ...o,
      id: mapId(o.id),
      userId,
      nodeAId: mapId(o.nodeAId),
      nodeBId: mapId(o.nodeBId),
    })),
    buildings: snapshot.buildings.map((b) => ({
      ...b,
      id: mapId(b.id),
      userId,
    })),
    homelandLinks: (snapshot.homelandLinks ?? []).map((l) => ({
      ...l,
      id: mapId(l.id),
      fromId: mapId(l.fromId),
      toId: mapId(l.toId),
    })),
    bounties: snapshot.bounties.map((bo) => ({
      ...bo,
      id: mapId(bo.id),
      userId,
      continentId: mapNullableId(bo.continentId),
      cityNodeId: bo.cityNodeId ? mapId(bo.cityNodeId) : '',
      chapterId: mapNullableId(bo.chapterId),
      targetNodeIds: bo.targetNodeIds ? bo.targetNodeIds.map((nid) => mapId(nid)) : undefined,
      completedSubtaskNodeIds: bo.completedSubtaskNodeIds
        ? bo.completedSubtaskNodeIds.map((nid) => mapId(nid))
        : undefined,
    })),
    habitLogs: snapshot.habitLogs.map((hl) => ({
      ...hl,
      id: mapId(hl.id),
      userId,
    })),
    unlockedBlueprints: snapshot.unlockedBlueprints.map((ub) => ({
      ...ub,
      id: mapId(ub.id),
      userId,
    })),
    clearedContinents: (snapshot.clearedContinents ?? []).map((cc) => ({
      ...cc,
      continentId: mapId(cc.continentId),
    })),
    activeFocusSession: snapshot.activeFocusSession
      ? {
          ...snapshot.activeFocusSession,
          nodeId: mapNullableId(snapshot.activeFocusSession.nodeId),
          bountyId: mapNullableId(snapshot.activeFocusSession.bountyId),
        }
      : null,
  };
}

// ============================================================================
// 状态与全局实例管理
// ============================================================================

let powerSyncInstance: PowerSyncDatabase | null = null;
let storeSubscriberInitialized = false;
let isApplyingRemoteToStore = false;
let isApplyingRemoteFocus = false;

// --- 通道 B：世界数据同步状态（严格以用户操作时间戳 worldEditedAtMs 为准，绝不因被动后台计时误触发上传） ---
let lastSyncedContentHash = '';
let lastSyncedEditedAtMs = 0;
let lastObservedEditedAtMs = 0;
let localWorldRevision = 0;
let lastPushedWorldRevision = 0;
let lastRemoteTimestamp: string | null = null;
let lastRemoteWatermarkMs = 0;
let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let worldPullInFlight = false;
let pushInFlight = false;
let pendingPushSnapshot: WorldSnapshot | null = null;
const lastPushedTableHashes = new Map<string, string>();

// --- 通道 A：专注态零延迟快车道状态 ---
let lastSyncedFocusHash = '';
let lastObservedFocusHash = '';
let lastAppliedFocusUpdatedAtMs = 0;
let focusPushInFlight = false;
let pendingFocusEnvelope: FocusLiveEnvelope | null = null;
let unsyncedFocusEnvelope: FocusLiveEnvelope | null = null;
let lastKnownFocusEnvelope: FocusLiveEnvelope | null = null;
let focusPollTimer: ReturnType<typeof setInterval> | null = null;
let liveBroadcastChannel: RealtimeChannel | null = null;
let liveBroadcastReady = false;

function parseFocusLiveEnvelope(raw: unknown): FocusLiveEnvelope | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<FocusLiveEnvelope>;
  if (typeof candidate.updatedAtMs !== 'number' || !Number.isFinite(candidate.updatedAtMs)) {
    return null;
  }
  return {
    v: 1,
    updatedAtMs: candidate.updatedAtMs,
    deviceId: typeof candidate.deviceId === 'string' ? candidate.deviceId : '',
    session: (candidate.session as FocusSession | null | undefined) ?? null,
  };
}

// --- 全局会话与生命周期 ---
let realtimeChannel: RealtimeChannel | null = null;
let powerSyncWatchAbort: AbortController | null = null;
let activeUserId: string | null = null;
let startingForUserId: string | null = null;
let initialSyncReady = false;
let snapshotTableMode: 'unknown' | 'available' | 'missing' = 'unknown';
let unlockedBlueprintsNameMode: 'unknown' | 'available' | 'missing' = 'unknown';
let powerSyncAuthHint: string | null = null;
let lifecycleCleanup: (() => void) | null = null;

function clearPendingWorldPushQueue(): void {
  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
    pushDebounceTimer = null;
  }
  pendingPushSnapshot = null;
}

function hasPendingLocalWorldEdits(): boolean {
  if (pushInFlight || pushDebounceTimer !== null || pendingPushSnapshot !== null) {
    return true;
  }
  if (localWorldRevision > lastPushedWorldRevision) {
    return true;
  }
  const currentEditedAtMs = getSnapshotEditedAtMs(
    useMockWorldStore.getState().extractSnapshot(),
  );
  return lastSyncedEditedAtMs > 0 && currentEditedAtMs > lastSyncedEditedAtMs;
}

function getFocusLiveRowId(userId: string): string {
  return deterministicScopedUuid(userId, FOCUS_LIVE_MODULE_CODE);
}

function computeTableHashMap(snapshot: WorldSnapshot): Readonly<Record<string, string>> {
  return {
    continents: JSON.stringify(snapshot.continents),
    chapters: JSON.stringify(snapshot.chapters),
    ruins: JSON.stringify(snapshot.ruins),
    nodes: JSON.stringify(snapshot.nodes),
    obelisks: JSON.stringify(snapshot.obelisks),
    buildings: JSON.stringify(snapshot.buildings),
    links: JSON.stringify(snapshot.homelandLinks ?? []),
    bounties: JSON.stringify(snapshot.bounties),
    habitLogs: JSON.stringify(snapshot.habitLogs),
    blueprints: JSON.stringify({
      ub: snapshot.unlockedBlueprints,
      ext: extractExtraEnvelope(snapshot),
    }),
  };
}

function seedTableHashesFromSnapshot(snapshot: WorldSnapshot): void {
  const hashes = computeTableHashMap(snapshot);
  lastPushedTableHashes.clear();
  for (const [k, v] of Object.entries(hashes)) {
    lastPushedTableHashes.set(k, v);
  }
}

/** 获取全局单例 PowerSync 本地 SQLite 数据库 */
export function getTerraPowerSyncDb(): PowerSyncDatabase {
  if (!powerSyncInstance) {
    powerSyncInstance = new PowerSyncDatabase({
      schema: terraPowerSyncSchema,
      database: {
        dbFilename: 'terra-world-powersync.sqlite',
      },
    });
  }
  return powerSyncInstance;
}

function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = (err.message ?? '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

function isMissingColumnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = (err.message ?? '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('column') && msg.includes('does not exist')) ||
    msg.includes('could not find the')
  );
}

/** 等待本地 Zustand Persist 完成异步水合（避免启动过早读取到尚未加载的默认种子） */
async function waitForStoreHydration(timeoutMs = 1500): Promise<void> {
  if (useMockWorldStore.getState().hasHydrated) return;
  const deadline = Date.now() + timeoutMs;
  while (!useMockWorldStore.getState().hasHydrated && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
  }
}

// ============================================================================
// 通用行映射：将 Postgres / SQLite 11 张表行聚合成完整 WorldSnapshot
// ============================================================================

interface RawTablesBundle {
  readonly continents: readonly Record<string, unknown>[];
  readonly chapters: readonly Record<string, unknown>[];
  readonly ruins: readonly Record<string, unknown>[];
  readonly nodes: readonly Record<string, unknown>[];
  readonly obelisks: readonly Record<string, unknown>[];
  readonly buildings: readonly Record<string, unknown>[];
  readonly links: readonly Record<string, unknown>[];
  readonly bounties: readonly Record<string, unknown>[];
  readonly habitStates: readonly Record<string, unknown>[];
  readonly habitLogs: readonly Record<string, unknown>[];
  readonly blueprints: readonly Record<string, unknown>[];
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asOptStr(val: unknown): string | undefined {
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

function asNullableStr(val: unknown): string | null {
  return typeof val === 'string' && val.length > 0 ? val : null;
}

function asNum(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function asJsonArray<T>(val: unknown, fallback: readonly T[]): readonly T[] {
  if (Array.isArray(val)) return val as readonly T[];
  if (typeof val === 'string') return safeParseJson<readonly T[]>(val, fallback);
  return fallback;
}

function asJsonObj<T>(val: unknown, fallback: T): T {
  if (val && typeof val === 'object') return val as T;
  if (typeof val === 'string') return safeParseJson<T>(val, fallback);
  return fallback;
}

function assembleSnapshotFromTables(
  bundle: RawTablesBundle,
  userId: string,
  fallback: WorldSnapshot,
): WorldSnapshot | null {
  if (
    bundle.continents.length === 0 &&
    bundle.nodes.length === 0 &&
    bundle.buildings.length === 0 &&
    bundle.habitStates.length === 0
  ) {
    return null;
  }

  const nowIso = new Date().toISOString();

  const continents: Continent[] = bundle.continents.map((r) => ({
    id: asStr(r.id),
    userId: asStr(r.user_id, userId),
    name: asStr(r.name, '未命名大陆'),
    description: asOptStr(r.description),
    civilizationStyle: (asStr(r.civilization_style) === 'steampunk_brass'
      ? 'clockwork'
      : (asStr(r.civilization_style, 'clockwork') as CivilizationStyle)),
    biomeType: asStr(r.biome_type, 'emerald_plains') as BiomeType,
    worldAnchor: { x: asNum(r.world_anchor_x, 0), y: asNum(r.world_anchor_y, 0) },
    createdAt: asStr(r.created_at, nowIso),
    updatedAt: asStr(r.updated_at, nowIso),
    isDeleted: Boolean(r.is_deleted),
  }));

  const chapters: CourseChapter[] = bundle.chapters.map((r) => ({
    id: asStr(r.id),
    userId: asStr(r.user_id, userId),
    continentId: asStr(r.continent_id),
    title: asStr(r.title, '未命名章节'),
    description: asOptStr(r.description),
    placedNodeId: asNullableStr(r.placed_node_id),
    createdAt: asStr(r.created_at, nowIso),
    updatedAt: asStr(r.updated_at, nowIso),
    isDeleted: Boolean(r.is_deleted),
  }));

  const ruins: ContinentRuin[] = bundle.ruins.map((r) => ({
    id: asStr(r.id),
    continentId: asStr(r.continent_id),
    title: asStr(r.title, '古老遗迹'),
    biomeType: asStr(r.biome_type, 'emerald_plains') as BiomeType,
    x: asNum(r.x, 0),
    y: asNum(r.y, 0),
    opened: Boolean(r.opened),
    openedAt: asNullableStr(r.opened_at),
  }));

  const nodes: WorldNode[] = bundle.nodes.map((r) => ({
    id: asStr(r.id),
    userId: asStr(r.user_id, userId),
    continentId: asStr(r.continent_id),
    chapterId: asNullableStr(r.chapter_id),
    nodeType: asStr(r.node_type, 'beacon') as WorldNodeType,
    title: asStr(r.title, '未命名节点'),
    description: asOptStr(r.description),
    x: asNum(r.x, 0),
    y: asNum(r.y, 0),
    fogRadius: asNum(r.fog_radius, 210),
    status: asStr(r.status, 'misty') as NodeFogStatus,
    ahaNotes: asJsonArray<AhaNote>(r.aha_notes_json, []),
    brainDumps: asJsonArray<BrainDumpLog>(r.brain_dumps_json, []),
    blockedDistractionsCount: asNum(r.blocked_distractions_count, 0),
    totalFocusSeconds: asNum(r.total_focus_seconds, 0),
    lastVisitedAt: asNullableStr(r.last_visited_at),
    createdAt: asStr(r.created_at, nowIso),
    updatedAt: asStr(r.updated_at, nowIso),
    isDeleted: Boolean(r.is_deleted),
  }));

  const obelisks: TeleportObelisk[] = bundle.obelisks.map((r) => ({
    id: asStr(r.id),
    userId: asStr(r.user_id, userId),
    nodeAId: asStr(r.node_a_id),
    nodeBId: asStr(r.node_b_id),
    connectionNote: asStr(r.connection_note),
    runeSymbol: asStr(r.rune_symbol, 'aether') as TeleportObelisk['runeSymbol'],
    createdAt: asStr(r.created_at, nowIso),
    updatedAt: asStr(r.updated_at, nowIso),
    isDeleted: Boolean(r.is_deleted),
  }));

  const buildings: HomelandBuilding[] = bundle.buildings.map((r) => ({
    id: asStr(r.id),
    userId: asStr(r.user_id, userId),
    locationId: asStr(r.location_id, 'homeland'),
    gridX: asNum(r.grid_x, 0),
    gridY: asNum(r.grid_y, 0),
    x: asNum(r.x, asNum(r.grid_x, 0)),
    y: asNum(r.y, asNum(r.grid_y, 0)),
    moduleType: asStr(r.module_type, 'structure') as BuildingModuleType,
    moduleCode: asStr(r.module_code, 'structure_scholar_cabin'),
    label: asOptStr(r.label),
    rotation: asNum(r.rotation, 0) as HomelandBuilding['rotation'],
    stackLevel: asNum(r.stack_level, 1),
    createdAt: asStr(r.created_at, nowIso),
    updatedAt: asStr(r.updated_at, nowIso),
    isDeleted: Boolean(r.is_deleted),
  }));

  const homelandLinks: HomelandLink[] = bundle.links.map((r) => ({
    id: asStr(r.id),
    kind: r.kind === 'wall' ? 'wall' : 'road',
    fromId: asStr(r.from_id),
    toId: asStr(r.to_id),
    createdAt: asStr(r.created_at, nowIso),
  }));

  const bounties: CityBounty[] = bundle.bounties.map((r) => {
    const rawCityId = asStr(r.city_node_id);
    return {
      id: asStr(r.id),
      userId: asStr(r.user_id, userId),
      cityNodeId: rawCityId === NIL_UUID ? '' : rawCityId,
      chapterId: asNullableStr(r.chapter_id),
      title: asStr(r.title, '未命名赏金'),
      description: asOptStr(r.description),
      deadline: asNullableStr(r.deadline),
      difficulty: asStr(r.difficulty, 'medium') as BountyDifficulty,
      status: r.status === 'completed' ? 'completed' : 'active',
      lootClaimed: Boolean(r.loot_claimed),
      rewardPreview: asJsonObj<Partial<ResourceInventory> | undefined>(
        r.reward_preview_json,
        undefined,
      ),
      createdAt: asStr(r.created_at, nowIso),
      updatedAt: asStr(r.updated_at, nowIso),
      isDeleted: Boolean(r.is_deleted),
    };
  });

  let extraEnvelope: ExtraSyncEnvelope | null = null;
  const unlockedBlueprints: UnlockedBlueprint[] = [];
  for (const r of bundle.blueprints) {
    const code = asStr(r.module_code);
    if (code === EXTRA_STATE_MODULE_CODE) {
      extraEnvelope = safeParseJson<ExtraSyncEnvelope | null>(asStr(r.name), null);
      continue;
    }
    if (code === FOCUS_LIVE_MODULE_CODE) {
      continue;
    }
    unlockedBlueprints.push({
      id: asStr(r.id),
      userId: asStr(r.user_id, userId),
      moduleCode: asStr(r.module_code),
      moduleType: asStr(r.module_type, 'structure') as BuildingModuleType,
      name: asStr(r.name),
      unlockedVia: asStr(r.unlocked_via, 'initial') as UnlockedBlueprint['unlockedVia'],
      unlockedAt: asStr(r.unlocked_at, nowIso),
    });
  }

  const hs = bundle.habitStates[0];
  const habitState: HabitState = hs
    ? {
        vitalityScore: asNum(hs.vitality_score, 80),
        vitalityStatus: asStr(hs.vitality_status, 'steady') as VitalityStatus,
        vitalityExpiresAt: asNullableStr(hs.vitality_expires_at),
        exerciseStreakCounter: asNum(hs.exercise_streak_counter, 0),
        lastPhysicalMilestoneDate:
          extraEnvelope?.lastPhysicalMilestoneDate ??
          fallback.habitState.lastPhysicalMilestoneDate ??
          null,
        islandExpansionCount: asNum(hs.island_expansion_count, 1),
        fleetStatus: asStr(hs.fleet_status, 'docked') as FleetStatus,
        fleetReturnAt: asNullableStr(hs.fleet_return_at),
        fleetFocusSeconds:
          extraEnvelope?.fleetFocusSeconds ?? fallback.habitState.fleetFocusSeconds ?? 0,
        fleetCompletionRatio:
          extraEnvelope?.fleetCompletionRatio !== undefined
            ? extraEnvelope.fleetCompletionRatio
            : fallback.habitState.fleetCompletionRatio,
        fleetVoyageDate:
          extraEnvelope?.fleetVoyageDate !== undefined
            ? extraEnvelope.fleetVoyageDate
            : (fallback.habitState.fleetVoyageDate ?? null),
        resources: {
          aether: asNum(hs.aether, 120),
          stardust: asNum(hs.stardust, 60),
          obsidian: asNum(hs.obsidian, 40),
          insightShards:
            extraEnvelope?.insightShards ?? fallback.habitState.resources.insightShards ?? 0,
        },
        updatedAt: asStr(hs.updated_at, nowIso),
      }
    : fallback.habitState;

  const habitLogs: HabitLog[] = bundle.habitLogs.map((r) => ({
    id: asStr(r.id),
    userId: asStr(r.user_id, userId),
    category: r.category === 'mental' ? 'mental' : 'physical',
    habitName: asStr(r.habit_name),
    loggedDate: asStr(r.logged_date, nowIso.slice(0, 10)),
    createdAt: asStr(r.created_at, nowIso),
  }));

  return {
    schemaVersion: fallback.schemaVersion,
    userId,
    displayName: fallback.displayName,
    homeland: fallback.homeland,
    continents: continents.length > 0 ? continents : fallback.continents,
    chapters,
    ruins,
    nodes: nodes.map((nd) => {
      const extra = extraEnvelope?.nodeScheduleExtras?.[nd.id];
      return extra
        ? {
            ...nd,
            scheduledDates: extra.scheduledDates,
            rolledOverFromDates: extra.rolledOverFromDates,
          }
        : nd;
    }),
    obelisks,
    buildings: buildings.map((b) => {
      const extra = extraEnvelope?.buildingExtras?.[b.id];
      return extra
        ? {
            ...b,
            constructionProgress: extra.constructionProgress,
            constructionDurationSec: extra.constructionDurationSec,
            projectStage: extra.projectStage,
            projectTotalStages: extra.projectTotalStages,
            projectStageFunded: extra.projectStageFunded,
            cropGrowth: extra.cropGrowth,
            plantedCropId: extra.plantedCropId,
            autoReplant: extra.autoReplant,
            totalHarvests: extra.totalHarvests,
            customInscription: extra.customInscription,
            monumentContinentId: extra.monumentContinentId,
          }
        : b;
    }),
    homelandLinks: homelandLinks.map((l) => {
      const extra = extraEnvelope?.linkExtras?.[l.id];
      return extra
        ? { ...l, moduleCode: extra.moduleCode, lengthCost: extra.lengthCost }
        : l;
    }),
    bounties: bounties.map((bo) => {
      const extra = extraEnvelope?.bountyExtras?.[bo.id];
      return extra
        ? {
            ...bo,
            bountyKind: extra.bountyKind,
            studySubKind: extra.studySubKind,
            continentId: extra.continentId ?? null,
            targetNodeIds: extra.targetNodeIds,
            completedSubtaskNodeIds: extra.completedSubtaskNodeIds,
            customSubtasks: extra.customSubtasks,
            scheduledDates: extra.scheduledDates,
            rolledOverFromDates: extra.rolledOverFromDates,
            totalFocusSeconds: extra.totalFocusSeconds,
            focusSessionsCount: extra.focusSessionsCount,
            lastFocusedAt: extra.lastFocusedAt,
          }
        : bo;
    }),
    habitState,
    customHabits: extraEnvelope?.customHabits ?? fallback.customHabits,
    habitLogs,
    unlockedBlueprints:
      unlockedBlueprints.length > 0 ? unlockedBlueprints : fallback.unlockedBlueprints,
    clearedContinents: extraEnvelope?.clearedContinents ?? fallback.clearedContinents ?? [],
    citizens: extraEnvelope?.citizens ?? fallback.citizens ?? [],
    studyCompanionId:
      extraEnvelope?.studyCompanionId !== undefined
        ? extraEnvelope.studyCompanionId
        : (fallback.studyCompanionId ?? null),
    granaryState: extraEnvelope?.granaryState ?? fallback.granaryState,
    aiSettings: extraEnvelope?.aiSettings ?? fallback.aiSettings,
    dailyBriefingCache:
      extraEnvelope?.dailyBriefingCache !== undefined
        ? extraEnvelope.dailyBriefingCache
        : (fallback.dailyBriefingCache ?? null),
    residentChatHistories:
      extraEnvelope?.residentChatHistories ?? fallback.residentChatHistories ?? {},
    smartReminders:
      extraEnvelope?.smartReminders ?? fallback.smartReminders ?? [],
    museumWings: extraEnvelope?.museumWings ?? fallback.museumWings,
    museumExhibits: extraEnvelope?.museumExhibits ?? fallback.museumExhibits,
    timeCapsules: extraEnvelope?.timeCapsules ?? fallback.timeCapsules,
    milestoneMoments: extraEnvelope?.milestoneMoments ?? fallback.milestoneMoments ?? [],
    inspirationExcerpts: extraEnvelope?.inspirationExcerpts ?? fallback.inspirationExcerpts ?? [],
    scheduleTaskOrder: extraEnvelope?.scheduleTaskOrder ?? fallback.scheduleTaskOrder ?? {},
    dailyStatsByDate: extraEnvelope?.dailyStatsByDate ?? fallback.dailyStatsByDate ?? {},
    lastActiveDate:
      extraEnvelope?.lastActiveDate !== undefined
        ? extraEnvelope.lastActiveDate
        : (fallback.lastActiveDate ?? null),
    lastDailySummaryDate:
      extraEnvelope?.lastDailySummaryDate !== undefined
        ? extraEnvelope.lastDailySummaryDate
        : (fallback.lastDailySummaryDate ?? null),
    lastObservatoryEchoDate:
      extraEnvelope?.lastObservatoryEchoDate !== undefined
        ? extraEnvelope.lastObservatoryEchoDate
        : fallback.lastObservatoryEchoDate,
    activeFocusSession:
      extraEnvelope?.activeFocusSession !== undefined
        ? extraEnvelope.activeFocusSession
        : null,
    worldEditedAtMs:
      typeof extraEnvelope?.worldEditedAtMs === 'number'
        ? extraEnvelope.worldEditedAtMs
        : parseWatermarkMs(asStr(hs?.updated_at, nowIso)),
    lastSyncedAt: asStr(hs?.updated_at, nowIso),
  };
}

// ============================================================================
// 通道 1（主通道）：Supabase Postgres 直连实时同步
// ============================================================================

async function fetchRemoteWorldMeta(
  client: SupabaseClient,
  userId: string,
): Promise<{
  readonly updatedAt: string | null;
  readonly editedAtMs: number;
  readonly focusEnvelope: FocusLiveEnvelope | null;
}> {
  if (snapshotTableMode !== 'missing') {
    const res = await client
      .from('terra_world_snapshots')
      .select(
        'edited_ms:snapshot_json->worldEditedAtMs, focus_env:snapshot_json->focusLiveEnvelope, updated_at',
      )
      .eq('user_id', userId)
      .maybeSingle();
    if (!res.error) {
      snapshotTableMode = 'available';
      if (!res.data) {
        return { updatedAt: null, editedAtMs: 0, focusEnvelope: null };
      }
      const row = res.data as Record<string, unknown>;
      const updatedAt = asNullableStr(row.updated_at);
      const rawEdited = row.edited_ms;
      const parsedEdited =
        typeof rawEdited === 'number' && Number.isFinite(rawEdited)
          ? Math.max(0, Math.round(rawEdited))
          : typeof rawEdited === 'string' && Number.isFinite(Number(rawEdited))
            ? Math.max(0, Math.round(Number(rawEdited)))
            : parseWatermarkMs(updatedAt);
      return {
        updatedAt,
        editedAtMs: parsedEdited,
        focusEnvelope: parseFocusLiveEnvelope(row.focus_env),
      };
    }
    if (isMissingTableError(res.error)) {
      snapshotTableMode = 'missing';
    }
  }

  // 回退路径：优先从 EXTRA_STATE_MODULE_CODE 读取用户真实操作时间戳 worldEditedAtMs，避免混用服务端写入时间
  const [habitRes, extRes] = await Promise.all([
    client
      .from('habit_states')
      .select('updated_at')
      .eq('user_id', userId)
      .maybeSingle(),
    client
      .from('unlocked_blueprints')
      .select('name, unlocked_at')
      .eq('user_id', userId)
      .eq('module_code', EXTRA_STATE_MODULE_CODE)
      .maybeSingle(),
  ]);
  const updatedAt = !habitRes.error && habitRes.data
    ? asNullableStr((habitRes.data as Record<string, unknown>).updated_at)
    : null;
  let extEditedAtMs = 0;
  if (!extRes.error && extRes.data) {
    const extRow = extRes.data as Record<string, unknown>;
    const parsedExt = safeParseJson<ExtraSyncEnvelope | null>(asStr(extRow.name), null);
    if (typeof parsedExt?.worldEditedAtMs === 'number' && Number.isFinite(parsedExt.worldEditedAtMs)) {
      extEditedAtMs = Math.max(0, Math.round(parsedExt.worldEditedAtMs));
    }
  }
  if (extEditedAtMs > 0 || updatedAt) {
    return {
      updatedAt,
      editedAtMs: extEditedAtMs > 0 ? extEditedAtMs : parseWatermarkMs(updatedAt),
      focusEnvelope: null,
    };
  }
  return { updatedAt: null, editedAtMs: 0, focusEnvelope: null };
}

async function pullFromSupabaseDirect(
  client: SupabaseClient,
  userId: string,
  fallback: WorldSnapshot,
): Promise<{
  readonly snapshot: WorldSnapshot | null;
  readonly updatedAt: string | null;
  readonly channelLabel: string;
}> {
  if (snapshotTableMode !== 'missing') {
    const res = await client
      .from('terra_world_snapshots')
      .select('snapshot_json, updated_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (!res.error) {
      snapshotTableMode = 'available';
      if (res.data && res.data.snapshot_json) {
        const remote = res.data.snapshot_json as WorldSnapshot;
        const updatedAt = asNullableStr(res.data.updated_at);
        return {
          snapshot: {
            ...fallback,
            ...remote,
            activeFocusSession:
              remote.activeFocusSession !== undefined ? remote.activeFocusSession : null,
            userId,
            lastSyncedAt: updatedAt ?? new Date().toISOString(),
          },
          updatedAt,
          channelLabel: 'Supabase 全量实时云同步',
        };
      }
      // 快照表存在但尚无记录时直接返回 null，避免误撞旧 11 表缺列报错
      return {
        snapshot: null,
        updatedAt: null,
        channelLabel: 'Supabase 全量实时云同步',
      };
    } else if (isMissingTableError(res.error)) {
      snapshotTableMode = 'missing';
    } else {
      throw new Error(`Supabase 快照读取失败 (${res.error.code ?? 'ERR'}): ${res.error.message}`);
    }
  }

  const [
    continentsRes,
    chaptersRes,
    ruinsRes,
    nodesRes,
    obelisksRes,
    buildingsRes,
    linksRes,
    bountiesRes,
    habitStatesRes,
    habitLogsRes,
    blueprintsRes,
  ] = await Promise.all([
    client.from('continents').select('*').eq('user_id', userId),
    client.from('course_chapters').select('*').eq('user_id', userId),
    client.from('continent_ruins').select('*').eq('user_id', userId),
    client.from('world_nodes').select('*').eq('user_id', userId),
    client.from('teleport_obelisks').select('*').eq('user_id', userId),
    client.from('homeland_buildings').select('*').eq('user_id', userId),
    client.from('homeland_links').select('*').eq('user_id', userId),
    client.from('city_bounties').select('*').eq('user_id', userId),
    client.from('habit_states').select('*').eq('user_id', userId).limit(1),
    client.from('habit_logs').select('*').eq('user_id', userId),
    client.from('unlocked_blueprints').select('*').eq('user_id', userId),
  ]);

  const firstErr = [
    continentsRes.error,
    chaptersRes.error,
    ruinsRes.error,
    nodesRes.error,
    obelisksRes.error,
    buildingsRes.error,
    linksRes.error,
    bountiesRes.error,
    habitStatesRes.error,
    habitLogsRes.error,
    blueprintsRes.error,
  ].find(Boolean);

  if (firstErr) {
    throw new Error(`Supabase 读取失败 (${firstErr.code ?? 'ERR'}): ${firstErr.message}`);
  }

  const snap = assembleSnapshotFromTables(
    {
      continents: (continentsRes.data ?? []) as Record<string, unknown>[],
      chapters: (chaptersRes.data ?? []) as Record<string, unknown>[],
      ruins: (ruinsRes.data ?? []) as Record<string, unknown>[],
      nodes: (nodesRes.data ?? []) as Record<string, unknown>[],
      obelisks: (obelisksRes.data ?? []) as Record<string, unknown>[],
      buildings: (buildingsRes.data ?? []) as Record<string, unknown>[],
      links: (linksRes.data ?? []) as Record<string, unknown>[],
      bounties: (bountiesRes.data ?? []) as Record<string, unknown>[],
      habitStates: (habitStatesRes.data ?? []) as Record<string, unknown>[],
      habitLogs: (habitLogsRes.data ?? []) as Record<string, unknown>[],
      blueprints: (blueprintsRes.data ?? []) as Record<string, unknown>[],
    },
    userId,
    fallback,
  );

  const hsRow = (habitStatesRes.data?.[0] ?? null) as Record<string, unknown> | null;
  const updatedAt = asNullableStr(hsRow?.updated_at);

  return {
    snapshot: snap,
    updatedAt,
    channelLabel: 'Supabase 11表直连云同步',
  };
}

async function upsert11TablesToSupabase(
  client: SupabaseClient,
  snapshot: WorldSnapshot,
  userId: string,
  syncIso: string,
  incremental = true,
): Promise<void> {
  const mustOk = (
    table: string,
    res: { error: { code?: string; message: string } | null },
  ) => {
    if (res.error) {
      const err = new Error(`[${table}] ${res.error.code ?? ''}: ${res.error.message}`);
      (err as Error & { pgCode?: string }).pgCode = res.error.code;
      throw err;
    }
  };

  const nextHashes = computeTableHashMap(snapshot);
  const isDirty = (key: string): boolean =>
    !incremental || lastPushedTableHashes.get(key) !== nextHashes[key];

  // 第 1 批并行写入（无外键前置依赖的基础表）
  const wave1: Promise<void>[] = [];

  if (isDirty('continents') && snapshot.continents.length > 0) {
    wave1.push(
      Promise.resolve(
        client.from('continents').upsert(
          snapshot.continents.map((c) => ({
            id: c.id,
            user_id: userId,
            name: c.name,
            description: c.description ?? null,
            civilization_style: c.civilizationStyle,
            biome_type: c.biomeType,
            world_anchor_x: c.worldAnchor.x,
            world_anchor_y: c.worldAnchor.y,
            created_at: c.createdAt,
            updated_at: c.updatedAt,
            is_deleted: c.isDeleted,
          })),
        ),
      ).then((res) => mustOk('continents', res)),
    );
  }

  if (isDirty('buildings') && snapshot.buildings.length > 0) {
    wave1.push(
      Promise.resolve(
        client.from('homeland_buildings').upsert(
          snapshot.buildings.map((b) => ({
            id: b.id,
            user_id: userId,
            location_id: b.locationId,
            grid_x: b.gridX,
            grid_y: b.gridY,
            x: b.x ?? b.gridX,
            y: b.y ?? b.gridY,
            module_type: b.moduleType,
            module_code: b.moduleCode,
            label: b.label ?? null,
            rotation: b.rotation,
            stack_level: b.stackLevel,
            created_at: b.createdAt,
            updated_at: b.updatedAt,
            is_deleted: b.isDeleted,
          })),
        ),
      ).then((res) => mustOk('homeland_buildings', res)),
    );
  }

  if (isDirty('habitLogs') && snapshot.habitLogs.length > 0) {
    wave1.push(
      Promise.resolve(
        client.from('habit_logs').upsert(
          snapshot.habitLogs.map((hl) => ({
            id: hl.id,
            user_id: userId,
            category: hl.category,
            habit_name: hl.habitName,
            logged_date: hl.loggedDate,
            created_at: hl.createdAt,
          })),
        ),
      ).then((res) => mustOk('habit_logs', res)),
    );
  }

  if (isDirty('blueprints')) {
    const blueprintPayload = [
      ...snapshot.unlockedBlueprints.map((ub) => ({
        id: ub.id,
        user_id: userId,
        module_code: ub.moduleCode,
        module_type: ub.moduleType,
        name: ub.name,
        unlocked_via: ub.unlockedVia,
        unlocked_at: ub.unlockedAt,
      })),
      {
        id: userId,
        user_id: userId,
        module_code: EXTRA_STATE_MODULE_CODE,
        module_type: 'meta',
        name: JSON.stringify(extractExtraEnvelope(snapshot)),
        unlocked_via: 'system_meta',
        unlocked_at: syncIso,
      },
    ];
    wave1.push(
      Promise.resolve(client.from('unlocked_blueprints').upsert(blueprintPayload)).then((res) =>
        mustOk('unlocked_blueprints', res),
      ),
    );
  }

  if (wave1.length > 0) {
    await Promise.all(wave1);
  }

  // 第 2 批并行写入（依赖 continents / buildings 的中层表）
  const wave2: Promise<void>[] = [];

  if (isDirty('chapters') && snapshot.chapters.length > 0) {
    wave2.push(
      Promise.resolve(
        client.from('course_chapters').upsert(
          snapshot.chapters.map((ch) => ({
            id: ch.id,
            user_id: userId,
            continent_id: ch.continentId,
            title: ch.title,
            description: ch.description ?? null,
            placed_node_id: isValidUuid(ch.placedNodeId) ? ch.placedNodeId : null,
            created_at: ch.createdAt,
            updated_at: ch.updatedAt,
            is_deleted: ch.isDeleted,
          })),
        ),
      ).then((res) => mustOk('course_chapters', res)),
    );
  }

  if (isDirty('ruins') && snapshot.ruins.length > 0) {
    wave2.push(
      Promise.resolve(
        client.from('continent_ruins').upsert(
          snapshot.ruins.map((r) => ({
            id: r.id,
            user_id: userId,
            continent_id: r.continentId,
            title: r.title,
            biome_type: r.biomeType,
            x: r.x,
            y: r.y,
            opened: r.opened,
            opened_at: r.openedAt,
          })),
        ),
      ).then((res) => mustOk('continent_ruins', res)),
    );
  }

  if (isDirty('nodes') && snapshot.nodes.length > 0) {
    wave2.push(
      Promise.resolve(
        client.from('world_nodes').upsert(
          snapshot.nodes.map((n) => ({
            id: n.id,
            user_id: userId,
            continent_id: n.continentId,
            chapter_id: isValidUuid(n.chapterId) ? n.chapterId : null,
            node_type: n.nodeType,
            title: n.title,
            description: n.description ?? null,
            x: n.x,
            y: n.y,
            fog_radius: n.fogRadius,
            status: n.status,
            aha_notes_json: n.ahaNotes,
            brain_dumps_json: n.brainDumps,
            blocked_distractions_count: n.blockedDistractionsCount,
            total_focus_seconds: n.totalFocusSeconds,
            last_visited_at: n.lastVisitedAt || n.updatedAt || n.createdAt || syncIso,
            created_at: n.createdAt,
            updated_at: n.updatedAt,
            is_deleted: n.isDeleted,
          })),
        ),
      ).then((res) => mustOk('world_nodes', res)),
    );
  }

  if (isDirty('links')) {
    wave2.push(
      (async () => {
        const localLinks = snapshot.homelandLinks ?? [];
        const existingLinksRes = await client
          .from('homeland_links')
          .select('id')
          .eq('user_id', userId);
        if (!existingLinksRes.error && existingLinksRes.data) {
          const activeIds = new Set(localLinks.map((l) => l.id));
          const removedIds = existingLinksRes.data
            .map((row) => asStr((row as Record<string, unknown>).id))
            .filter((id) => id && !activeIds.has(id));
          if (removedIds.length > 0) {
            await client.from('homeland_links').delete().in('id', removedIds);
          }
        }
        if (localLinks.length > 0) {
          mustOk(
            'homeland_links',
            await client.from('homeland_links').upsert(
              localLinks.map((l) => ({
                id: l.id,
                user_id: userId,
                kind: l.kind,
                from_id: l.fromId,
                to_id: l.toId,
                created_at: l.createdAt,
              })),
            ),
          );
        }
      })(),
    );
  }

  if (wave2.length > 0) {
    await Promise.all(wave2);
  }

  // 第 3 批并行写入（依赖 world_nodes 的石碑/赏金表 + 最终推进水位线的 habit_states）
  const wave3: Promise<void>[] = [];

  if (isDirty('obelisks') && snapshot.obelisks.length > 0) {
    wave3.push(
      Promise.resolve(
        client.from('teleport_obelisks').upsert(
          snapshot.obelisks.map((o) => ({
            id: o.id,
            user_id: userId,
            node_a_id: o.nodeAId,
            node_b_id: o.nodeBId,
            connection_note: o.connectionNote,
            rune_symbol: o.runeSymbol,
            created_at: o.createdAt,
            updated_at: o.updatedAt,
            is_deleted: o.isDeleted,
          })),
        ),
      ).then((res) => mustOk('teleport_obelisks', res)),
    );
  }

  if (isDirty('bounties') && snapshot.bounties.length > 0) {
    wave3.push(
      Promise.resolve(
        client.from('city_bounties').upsert(
          snapshot.bounties.map((bo) => ({
            id: bo.id,
            user_id: userId,
            city_node_id: isValidUuid(bo.cityNodeId) ? bo.cityNodeId : NIL_UUID,
            chapter_id: isValidUuid(bo.chapterId) ? bo.chapterId : null,
            title: bo.title,
            description: bo.description ?? null,
            deadline: bo.deadline,
            difficulty: bo.difficulty,
            status: bo.status,
            loot_claimed: bo.lootClaimed,
            reward_preview_json: bo.rewardPreview ?? null,
            created_at: bo.createdAt,
            updated_at: bo.updatedAt,
            is_deleted: bo.isDeleted,
          })),
        ),
      ).then((res) => mustOk('city_bounties', res)),
    );
  }

  if (wave3.length > 0) {
    await Promise.all(wave3);
  }

  const hs = snapshot.habitState;
  mustOk(
    'habit_states',
    await client.from('habit_states').upsert({
      id: userId,
      user_id: userId,
      vitality_score: hs.vitalityScore,
      vitality_status: hs.vitalityStatus,
      vitality_expires_at: hs.vitalityExpiresAt,
      exercise_streak_counter: hs.exerciseStreakCounter,
      island_expansion_count: hs.islandExpansionCount,
      fleet_status: hs.fleetStatus,
      fleet_return_at: hs.fleetReturnAt,
      aether: hs.resources.aether,
      stardust: hs.resources.stardust,
      obsidian: hs.resources.obsidian,
      updated_at: syncIso,
    }),
  );

  for (const [k, v] of Object.entries(nextHashes)) {
    lastPushedTableHashes.set(k, v);
  }
}

async function pushToSupabaseDirect(
  client: SupabaseClient,
  snapshot: WorldSnapshot,
  userId: string,
  options?: {
    readonly incremental?: boolean;
    readonly remoteFocusEnvelope?: FocusLiveEnvelope | null;
  },
): Promise<{ readonly syncIso: string; readonly channelLabel: string }> {
  const syncIso = new Date().toISOString();
  const incremental = options?.incremental !== false;

  if (snapshotTableMode !== 'missing') {
    // 保护通道 A 的独立专注信封：世界数据推送绝不能抹掉或覆盖另一端更新的专注态！
    let remoteFocusEnv = options?.remoteFocusEnvelope;
    if (remoteFocusEnv === undefined) {
      remoteFocusEnv = await pullFocusLiveRow(client, userId).catch(() => null);
    }
    const localFocusCandidate: FocusLiveEnvelope | null =
      unsyncedFocusEnvelope ??
      lastKnownFocusEnvelope ??
      (snapshot.activeFocusSession
        ? {
            v: 1,
            updatedAtMs: Math.max(lastAppliedFocusUpdatedAtMs, Date.now()),
            deviceId: LOCAL_DEVICE_ID,
            session: normalizeLiveFocus(snapshot.activeFocusSession),
          }
        : null);
    const winningFocusEnv =
      remoteFocusEnv &&
      (!localFocusCandidate || remoteFocusEnv.updatedAtMs > localFocusCandidate.updatedAtMs)
        ? remoteFocusEnv
        : localFocusCandidate;

    if (remoteFocusEnv && winningFocusEnv === remoteFocusEnv) {
      applyIncomingFocusEnvelope(remoteFocusEnv);
    }

    const snapRes = await client.from('terra_world_snapshots').upsert({
      user_id: userId,
      snapshot_json: {
        ...snapshot,
        userId,
        activeFocusSession: winningFocusEnv
          ? winningFocusEnv.session
          : (snapshot.activeFocusSession ?? null),
        ...(winningFocusEnv ? { focusLiveEnvelope: winningFocusEnv } : {}),
        lastSyncedAt: syncIso,
      },
      revision: Date.now(),
      updated_at: syncIso,
    });
    if (!snapRes.error) {
      snapshotTableMode = 'available';
      if (winningFocusEnv) {
        lastKnownFocusEnvelope = winningFocusEnv;
      }
      return { syncIso, channelLabel: 'Supabase 全量实时云同步' };
    }
    if (isMissingTableError(snapRes.error)) {
      snapshotTableMode = 'missing';
    } else {
      throw new Error(
        `Supabase 快照写入失败 (${snapRes.error.code ?? 'ERR'}): ${snapRes.error.message}`,
      );
    }
  }

  try {
    await upsert11TablesToSupabase(client, snapshot, userId, syncIso, incremental);
  } catch (err) {
    const pgCode = (err as Error & { pgCode?: string }).pgCode;
    if (pgCode === '42501') {
      const remapped = remapDemoIdsForUser(snapshot, userId);
      await upsert11TablesToSupabase(client, remapped, userId, syncIso, false);
      isApplyingRemoteToStore = true;
      useMockWorldStore.getState().hydrateFromSnapshot(remapped, { preserveFocus: true });
      isApplyingRemoteToStore = false;
      const remappedHash = computeSnapshotContentHash(remapped);
      lastSyncedContentHash = remappedHash;
    } else {
      throw err;
    }
  }

  return { syncIso, channelLabel: 'Supabase 增量并行云同步' };
}

function formatChannelStatus(baseLabel: string): string {
  return powerSyncAuthHint ? `${baseLabel}（${powerSyncAuthHint}）` : baseLabel;
}

// ============================================================================
// 通道 A（零延迟快车道）：专注态独立实时通道（Realtime Broadcast + 300B 独立状态行）
// ============================================================================

async function pushFocusLiveRow(
  client: SupabaseClient,
  userId: string,
  envelope: FocusLiveEnvelope,
): Promise<void> {
  // 优先走 terra_world_snapshots（绝不以本机较旧世界存档覆盖云端较新世界存档！）
  if (snapshotTableMode !== 'missing') {
    const syncIso = new Date(envelope.updatedAtMs).toISOString();
    const latestSnap = useMockWorldStore.getState().extractSnapshot();
    const localEditedAtMs = getSnapshotEditedAtMs(latestSnap, latestSnap.lastSyncedAt);

    let baseWorldSnapshot: Record<string, unknown> = {
      ...latestSnap,
      userId,
    };

    try {
      const remoteMeta = await fetchRemoteWorldMeta(client, userId);
      if (remoteMeta.editedAtMs > localEditedAtMs) {
        const remoteSnapRes = await client
          .from('terra_world_snapshots')
          .select('snapshot_json')
          .eq('user_id', userId)
          .maybeSingle();
        if (!remoteSnapRes.error && remoteSnapRes.data?.snapshot_json) {
          baseWorldSnapshot = {
            ...(remoteSnapRes.data.snapshot_json as Record<string, unknown>),
            userId,
          };
        }
      }
    } catch {
      // 若读取远端元信息失败则安全回退
    }

    const snapRes = await client.from('terra_world_snapshots').upsert({
      user_id: userId,
      snapshot_json: {
        ...baseWorldSnapshot,
        activeFocusSession: envelope.session,
        focusLiveEnvelope: envelope,
        lastSyncedAt: syncIso,
      },
      revision: envelope.updatedAtMs,
      updated_at: syncIso,
    });
    if (!snapRes.error) {
      snapshotTableMode = 'available';
      lastRemoteTimestamp = syncIso;
      lastRemoteWatermarkMs = Math.max(lastRemoteWatermarkMs, parseWatermarkMs(syncIso));
      lastKnownFocusEnvelope = envelope;
      return;
    }
    if (isMissingTableError(snapRes.error)) {
      snapshotTableMode = 'missing';
    } else {
      throw new Error(`Snapshot focus upsert failed: ${snapRes.error.message}`);
    }
  }

  if (unlockedBlueprintsNameMode === 'missing') {
    return;
  }

  const res = await client.from('unlocked_blueprints').upsert({
    id: getFocusLiveRowId(userId),
    user_id: userId,
    module_code: FOCUS_LIVE_MODULE_CODE,
    module_type: 'focus_live',
    name: JSON.stringify(envelope),
    unlocked_via: 'system_focus',
    unlocked_at: new Date(envelope.updatedAtMs).toISOString(),
  });
  if (res.error) {
    if (isMissingColumnError(res.error) || isMissingTableError(res.error)) {
      unlockedBlueprintsNameMode = 'missing';
      return;
    }
    throw new Error(`Focus live row upsert failed: ${res.error.message}`);
  } else {
    unlockedBlueprintsNameMode = 'available';
    lastKnownFocusEnvelope = envelope;
  }
}

async function pullFocusLiveRow(
  client: SupabaseClient,
  userId: string,
): Promise<FocusLiveEnvelope | null> {
  // 优先通过 PostgREST JSON 路径仅拉取 ~300B 专注字段（完全不触碰 unlocked_blueprints.name，0 报错）
  if (snapshotTableMode !== 'missing') {
    const snapRes = await client
      .from('terra_world_snapshots')
      .select(
        'focus_env:snapshot_json->focusLiveEnvelope, active_focus:snapshot_json->activeFocusSession, updated_at',
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (!snapRes.error) {
      snapshotTableMode = 'available';
      if (!snapRes.data) {
        return null;
      }
      const row = snapRes.data as Record<string, unknown>;
      const envRaw = row.focus_env as Partial<FocusLiveEnvelope> | null | undefined;
      if (
        envRaw &&
        typeof envRaw === 'object' &&
        typeof envRaw.updatedAtMs === 'number' &&
        Number.isFinite(envRaw.updatedAtMs)
      ) {
        return {
          v: 1,
          updatedAtMs: envRaw.updatedAtMs,
          deviceId: typeof envRaw.deviceId === 'string' ? envRaw.deviceId : '',
          session: (envRaw.session as FocusSession | null | undefined) ?? null,
        };
      }
      const updatedMs = parseWatermarkMs(asNullableStr(row.updated_at));
      if (updatedMs <= 0) {
        return null;
      }
      const activeFocus =
        row.active_focus && typeof row.active_focus === 'object'
          ? (row.active_focus as FocusSession)
          : null;
      return {
        v: 1,
        updatedAtMs: updatedMs,
        deviceId: '',
        session: activeFocus,
      };
    }

    if (isMissingTableError(snapRes.error)) {
      snapshotTableMode = 'missing';
    } else {
      return null;
    }
  }

  if (unlockedBlueprintsNameMode === 'missing') {
    return null;
  }

  const res = await client
    .from('unlocked_blueprints')
    .select('name')
    .eq('user_id', userId)
    .eq('module_code', FOCUS_LIVE_MODULE_CODE)
    .limit(1)
    .maybeSingle();
  if (res.error) {
    if (isMissingColumnError(res.error) || isMissingTableError(res.error)) {
      unlockedBlueprintsNameMode = 'missing';
    }
    return null;
  }
  unlockedBlueprintsNameMode = 'available';
  if (!res.data) {
    return null;
  }
  const raw = asStr((res.data as Record<string, unknown>).name);
  const parsed = safeParseJson<Partial<FocusLiveEnvelope> | null>(raw, null);
  if (
    !parsed ||
    typeof parsed.updatedAtMs !== 'number' ||
    !Number.isFinite(parsed.updatedAtMs)
  ) {
    return null;
  }
  return {
    v: 1,
    updatedAtMs: parsed.updatedAtMs,
    deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : '',
    session: parsed.session ?? null,
  };
}

function broadcastLiveMessage(event: 'focus_state' | 'world_updated', payload: Record<string, unknown>): void {
  if (!liveBroadcastChannel || !liveBroadcastReady) {
    return;
  }
  try {
    void liveBroadcastChannel.send({
      type: 'broadcast',
      event,
      payload,
    });
  } catch {
    // 忽略瞬时 WebSocket 不可用，数据库状态行兜底
  }
}

function applyIncomingFocusEnvelope(envelope: FocusLiveEnvelope): boolean {
  if (envelope.deviceId && envelope.deviceId === LOCAL_DEVICE_ID) {
    return false;
  }
  if (focusPushInFlight || pendingFocusEnvelope !== null) {
    return false;
  }
  if (unsyncedFocusEnvelope && envelope.updatedAtMs <= unsyncedFocusEnvelope.updatedAtMs) {
    return false;
  }
  if (envelope.updatedAtMs <= lastAppliedFocusUpdatedAtMs) {
    return false;
  }

  // 远端专注事件严格晚于本机未同步队列时，以更新的远端为准并清空旧待推队列
  unsyncedFocusEnvelope = null;
  lastKnownFocusEnvelope = envelope;
  lastAppliedFocusUpdatedAtMs = envelope.updatedAtMs;
  const normalized = normalizeLiveFocus(envelope.session);
  const nextHash = computeFocusCoreHash(normalized);
  lastSyncedFocusHash = nextHash;
  lastObservedFocusHash = nextHash;

  const currHash = computeFocusCoreHash(useMockWorldStore.getState().focusSession);
  if (currHash === nextHash) {
    return false;
  }

  isApplyingRemoteFocus = true;
  try {
    useMockWorldStore.getState().applyRemoteFocusSession(normalized);
  } finally {
    isApplyingRemoteFocus = false;
  }
  return true;
}

async function flushFocusPush(envelope: FocusLiveEnvelope, userId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || activeUserId !== userId) {
    return false;
  }
  if (focusPushInFlight) {
    pendingFocusEnvelope = envelope;
    unsyncedFocusEnvelope = envelope;
    return false;
  }

  focusPushInFlight = true;
  let succeeded = false;
  try {
    await pushFocusLiveRow(client, userId, envelope);
    succeeded = true;
    lastSyncedFocusHash = computeFocusCoreHash(envelope.session);
    lastKnownFocusEnvelope = envelope;
    if (unsyncedFocusEnvelope && unsyncedFocusEnvelope.updatedAtMs <= envelope.updatedAtMs) {
      unsyncedFocusEnvelope = null;
    }
    // 落盘成功后补发一次 Broadcast，确保断网恢复后另一端能瞬时收到专注态
    broadcastLiveMessage('focus_state', {
      v: envelope.v,
      updatedAtMs: envelope.updatedAtMs,
      deviceId: envelope.deviceId,
      session: envelope.session,
    });
  } catch (err) {
    // 网络超时或离线失败：保留至重试队列，绝不丢失本次专注状态变更！
    if (!unsyncedFocusEnvelope || unsyncedFocusEnvelope.updatedAtMs <= envelope.updatedAtMs) {
      unsyncedFocusEnvelope = envelope;
    }
    console.warn('[TerraFocusLive] Push failed, queued for auto-retry:', err);
  } finally {
    focusPushInFlight = false;
    if (pendingFocusEnvelope && activeUserId === userId) {
      const next = pendingFocusEnvelope;
      pendingFocusEnvelope = null;
      void flushFocusPush(next, userId);
    }
  }
  return succeeded;
}

function enqueueImmediateFocusPush(session: FocusSession, userId: string): void {
  const normalized = normalizeLiveFocus(session);
  const nextHash = computeFocusCoreHash(normalized);
  if (nextHash === lastObservedFocusHash && nextHash === lastSyncedFocusHash && !unsyncedFocusEnvelope) {
    return;
  }
  lastObservedFocusHash = nextHash;
  const updatedAtMs = Math.max(Date.now(), lastAppliedFocusUpdatedAtMs + 1);
  lastAppliedFocusUpdatedAtMs = updatedAtMs;

  const envelope: FocusLiveEnvelope = {
    v: 1,
    updatedAtMs,
    deviceId: LOCAL_DEVICE_ID,
    session: normalized,
  };
  unsyncedFocusEnvelope = envelope;
  lastKnownFocusEnvelope = envelope;

  // 0ms 零延迟：先通过 Realtime Broadcast 毫秒级通知另一端，再并行落盘至独立状态行（失败自动入队重试）
  broadcastLiveMessage('focus_state', {
    v: envelope.v,
    updatedAtMs: envelope.updatedAtMs,
    deviceId: envelope.deviceId,
    session: envelope.session,
  });
  void flushFocusPush(envelope, userId);
}

async function pullFocusLiveAndApply(userId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || activeUserId !== userId || focusPushInFlight || pendingFocusEnvelope !== null) {
    return false;
  }

  // 若本机存在因断网/超时尚未推上云端的专注状态变更，优先补推；补推成功前绝不用旧云端覆盖本机！
  if (unsyncedFocusEnvelope) {
    const flushed = await flushFocusPush(unsyncedFocusEnvelope, userId);
    if (!flushed) {
      return false;
    }
    return true;
  }

  try {
    const remote = await pullFocusLiveRow(client, userId);
    if (!remote) {
      return false;
    }
    return applyIncomingFocusEnvelope(remote);
  } catch (err) {
    console.warn('[TerraFocusLive] Poll failed:', err);
    return false;
  }
}

/**
 * 轻量检查远端世界「必要改动时间戳」与水位线（严格执行“时间戳靠后覆盖时间戳靠前”）：
 * - 若远端 `worldEditedAtMs` 严格晚于本机 `worldEditedAtMs`，立即拉取覆盖（并先自动留存本地备份）；
 * - 若本机 `worldEditedAtMs` 严格晚于远端，绝不用旧云端覆盖本机，转而上行推送本机新存档；
 * - 拉取后仅更新世界数据（`preserveFocus: true`），绝不干扰专注态！
 */
async function checkAndPullIfRemoteChanged(
  userId: string,
  backupReason = '云端实时更新前自动备份',
  options?: { readonly forceCheck?: boolean },
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || activeUserId !== userId || worldPullInFlight) {
    return false;
  }

  worldPullInFlight = true;
  try {
    const remoteMeta = await fetchRemoteWorldMeta(client, userId);
    const remoteTs = remoteMeta.updatedAt;
    const remoteMs = parseWatermarkMs(remoteTs);
    const localBefore = useMockWorldStore.getState().extractSnapshot();
    const localEditedAtMs = getSnapshotEditedAtMs(localBefore, localBefore.lastSyncedAt);

    if (!remoteTs && remoteMeta.editedAtMs <= 0) {
      return false;
    }

    // 严格仲裁：本机时间戳更晚时，绝不拉取旧云端覆盖本机
    if (localEditedAtMs > remoteMeta.editedAtMs) {
      return false;
    }

    const remoteStrictlyNewer = remoteMeta.editedAtMs > localEditedAtMs;
    if (!remoteStrictlyNewer) {
      if (hasPendingLocalWorldEdits()) {
        return false;
      }
      if (!options?.forceCheck && remoteMs <= lastRemoteWatermarkMs + 250) {
        return false;
      }
    }

    const revBeforePull = localWorldRevision;
    const pulled = await pullFromSupabaseDirect(client, userId, localBefore);
    if (!pulled.snapshot) {
      return false;
    }

    const latestLocalNow = useMockWorldStore.getState().extractSnapshot();
    const latestLocalEditedAtMs = getSnapshotEditedAtMs(
      latestLocalNow,
      latestLocalNow.lastSyncedAt,
    );
    const pulledEditedAtMs = getSnapshotEditedAtMs(pulled.snapshot, pulled.updatedAt);

    // 拉取完成后再次比对时间戳：若网络飞行期间本机产生了更新时间戳的改动，绝对放弃覆盖！
    if (activeUserId !== userId || latestLocalEditedAtMs > pulledEditedAtMs) {
      return false;
    }
    if (
      pulledEditedAtMs === latestLocalEditedAtMs &&
      (localWorldRevision !== revBeforePull || hasPendingLocalWorldEdits())
    ) {
      return false;
    }

    const remoteHash = computeSnapshotContentHash(pulled.snapshot);
    const localHash = computeSnapshotContentHash(latestLocalNow);
    const pulledMs = Math.max(remoteMs, parseWatermarkMs(pulled.updatedAt));
    lastRemoteWatermarkMs = Math.max(lastRemoteWatermarkMs, pulledMs);
    lastRemoteTimestamp = pulled.updatedAt ?? remoteTs;

    if (remoteHash !== localHash || pulledEditedAtMs > latestLocalEditedAtMs) {
      clearPendingWorldPushQueue();
      if (remoteHash !== localHash) {
        saveSyncBackup(backupReason, latestLocalNow);
      }

      isApplyingRemoteToStore = true;
      try {
        useMockWorldStore
          .getState()
          .hydrateFromSnapshot(
            { ...pulled.snapshot, worldEditedAtMs: pulledEditedAtMs },
            { preserveFocus: true },
          );
      } finally {
        isApplyingRemoteToStore = false;
      }

      const postSnap = useMockWorldStore.getState().extractSnapshot();
      const postHash = computeSnapshotContentHash(postSnap);
      lastSyncedContentHash = postHash;
      lastSyncedEditedAtMs = pulledEditedAtMs;
      lastObservedEditedAtMs = pulledEditedAtMs;
      lastPushedWorldRevision = localWorldRevision;
      seedTableHashesFromSnapshot(postSnap);
      // 拉取到云端最新版后，静默补算离线期间的农牧/幸福度演化（不推进用户时间戳）
      useMockWorldStore.getState().tickHabitLifecycle();
    } else {
      lastSyncedContentHash = remoteHash;
      lastSyncedEditedAtMs = Math.max(lastSyncedEditedAtMs, pulledEditedAtMs);
      lastObservedEditedAtMs = Math.max(lastObservedEditedAtMs, pulledEditedAtMs);
    }

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(pulled.channelLabel),
      syncError: null,
      lastSyncedAt: lastRemoteTimestamp,
    });
    return remoteHash !== localHash;
  } catch (err) {
    console.warn('[TerraCloudSync] Background pull check failed:', err);
    return false;
  } finally {
    worldPullInFlight = false;
  }
}

// ============================================================================
// 通道 2（可选离线 SQLite 加速）：PowerSync 读写与安全防覆盖接入
// ============================================================================

/** 将快照写入本地 PowerSync SQLite（保留导出以兼容旧调用） */
export async function pushSnapshotToPowerSync(
  db: PowerSyncDatabase,
  snapshot: WorldSnapshot,
  userId: string,
): Promise<void> {
  const syncIso = new Date().toISOString();

  await db.writeTransaction(async (tx) => {
    for (const c of snapshot.continents) {
      await tx.execute(
        `INSERT OR REPLACE INTO continents
         (id, user_id, name, description, civilization_style, biome_type, world_anchor_x, world_anchor_y, created_at, updated_at, is_deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.id,
          userId,
          c.name,
          c.description ?? null,
          c.civilizationStyle,
          c.biomeType,
          c.worldAnchor.x,
          c.worldAnchor.y,
          c.createdAt,
          c.updatedAt,
          c.isDeleted ? 1 : 0,
        ],
      );
    }

    for (const ch of snapshot.chapters) {
      await tx.execute(
        `INSERT OR REPLACE INTO course_chapters
         (id, user_id, continent_id, title, description, placed_node_id, created_at, updated_at, is_deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ch.id,
          userId,
          ch.continentId,
          ch.title,
          ch.description ?? null,
          isValidUuid(ch.placedNodeId) ? ch.placedNodeId : null,
          ch.createdAt,
          ch.updatedAt,
          ch.isDeleted ? 1 : 0,
        ],
      );
    }

    for (const r of snapshot.ruins) {
      await tx.execute(
        `INSERT OR REPLACE INTO continent_ruins
         (id, user_id, continent_id, title, biome_type, x, y, opened, opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          r.id,
          userId,
          r.continentId,
          r.title,
          r.biomeType,
          r.x,
          r.y,
          r.opened ? 1 : 0,
          r.openedAt,
        ],
      );
    }

    for (const n of snapshot.nodes) {
      await tx.execute(
        `INSERT OR REPLACE INTO world_nodes
         (id, user_id, continent_id, chapter_id, node_type, title, description, x, y, fog_radius, status, aha_notes_json, brain_dumps_json, blocked_distractions_count, total_focus_seconds, last_visited_at, created_at, updated_at, is_deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          n.id,
          userId,
          n.continentId,
          isValidUuid(n.chapterId) ? n.chapterId : null,
          n.nodeType,
          n.title,
          n.description ?? null,
          n.x,
          n.y,
          n.fogRadius,
          n.status,
          JSON.stringify(n.ahaNotes),
          JSON.stringify(n.brainDumps),
          n.blockedDistractionsCount,
          n.totalFocusSeconds,
          n.lastVisitedAt || n.updatedAt || n.createdAt || syncIso,
          n.createdAt,
          n.updatedAt,
          n.isDeleted ? 1 : 0,
        ],
      );
    }

    for (const o of snapshot.obelisks) {
      await tx.execute(
        `INSERT OR REPLACE INTO teleport_obelisks
         (id, user_id, node_a_id, node_b_id, connection_note, rune_symbol, created_at, updated_at, is_deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          o.id,
          userId,
          o.nodeAId,
          o.nodeBId,
          o.connectionNote,
          o.runeSymbol,
          o.createdAt,
          o.updatedAt,
          o.isDeleted ? 1 : 0,
        ],
      );
    }

    for (const b of snapshot.buildings) {
      await tx.execute(
        `INSERT OR REPLACE INTO homeland_buildings
         (id, user_id, location_id, grid_x, grid_y, x, y, module_type, module_code, label, rotation, stack_level, created_at, updated_at, is_deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          b.id,
          userId,
          b.locationId,
          b.gridX,
          b.gridY,
          b.x ?? b.gridX,
          b.y ?? b.gridY,
          b.moduleType,
          b.moduleCode,
          b.label ?? null,
          b.rotation,
          b.stackLevel,
          b.createdAt,
          b.updatedAt,
          b.isDeleted ? 1 : 0,
        ],
      );
    }

    const existingLinkRows = await tx.getAll<{ id: string }>('SELECT id FROM homeland_links');
    const activeLinkIds = new Set((snapshot.homelandLinks ?? []).map((l) => l.id));
    for (const row of existingLinkRows) {
      if (!activeLinkIds.has(row.id)) {
        await tx.execute('DELETE FROM homeland_links WHERE id = ?', [row.id]);
      }
    }
    for (const l of snapshot.homelandLinks ?? []) {
      await tx.execute(
        `INSERT OR REPLACE INTO homeland_links (id, user_id, kind, from_id, to_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [l.id, userId, l.kind, l.fromId, l.toId, l.createdAt],
      );
    }

    for (const bo of snapshot.bounties) {
      await tx.execute(
        `INSERT OR REPLACE INTO city_bounties
         (id, user_id, city_node_id, chapter_id, title, description, deadline, difficulty, status, loot_claimed, reward_preview_json, created_at, updated_at, is_deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bo.id,
          userId,
          isValidUuid(bo.cityNodeId) ? bo.cityNodeId : NIL_UUID,
          isValidUuid(bo.chapterId) ? bo.chapterId : null,
          bo.title,
          bo.description ?? null,
          bo.deadline,
          bo.difficulty,
          bo.status,
          bo.lootClaimed ? 1 : 0,
          bo.rewardPreview ? JSON.stringify(bo.rewardPreview) : null,
          bo.createdAt,
          bo.updatedAt,
          bo.isDeleted ? 1 : 0,
        ],
      );
    }

    const hs = snapshot.habitState;
    await tx.execute(
      `INSERT OR REPLACE INTO habit_states
       (id, user_id, vitality_score, vitality_status, vitality_expires_at, exercise_streak_counter, island_expansion_count, fleet_status, fleet_return_at, aether, stardust, obsidian, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        userId,
        hs.vitalityScore,
        hs.vitalityStatus,
        hs.vitalityExpiresAt,
        hs.exerciseStreakCounter,
        hs.islandExpansionCount,
        hs.fleetStatus,
        hs.fleetReturnAt,
        hs.resources.aether,
        hs.resources.stardust,
        hs.resources.obsidian,
        syncIso,
      ],
    );

    for (const hl of snapshot.habitLogs) {
      await tx.execute(
        `INSERT OR REPLACE INTO habit_logs (id, user_id, category, habit_name, logged_date, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [hl.id, userId, hl.category, hl.habitName, hl.loggedDate, hl.createdAt],
      );
    }

    for (const ub of snapshot.unlockedBlueprints) {
      await tx.execute(
        `INSERT OR REPLACE INTO unlocked_blueprints (id, user_id, module_code, module_type, name, unlocked_via, unlocked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [ub.id, userId, ub.moduleCode, ub.moduleType, ub.name, ub.unlockedVia, ub.unlockedAt],
      );
    }

    await tx.execute(
      `INSERT OR REPLACE INTO unlocked_blueprints (id, user_id, module_code, module_type, name, unlocked_via, unlocked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        userId,
        EXTRA_STATE_MODULE_CODE,
        'meta',
        JSON.stringify(extractExtraEnvelope(snapshot)),
        'system_meta',
        syncIso,
      ],
    );
  });
}

// ============================================================================
// 双通道自动同步队列（通道 A 专注零延迟直达 + 通道 B 世界数据本地优先防覆盖）
// ============================================================================

function ensureStoreAutoPushSubscriber(): void {
  if (storeSubscriberInitialized) {
    return;
  }
  storeSubscriberInitialized = true;
  useMockWorldStore.subscribe((state) => {
    if (!activeUserId || !initialSyncReady) {
      return;
    }
    const uid = activeUserId;

    // 1. 通道 A：专注态变化 0ms 零延迟直推（Realtime Broadcast + 独立状态行 + 失败自动重试）
    if (!isApplyingRemoteFocus && !isApplyingRemoteToStore) {
      const focusHash = computeFocusCoreHash(state.focusSession);
      if (focusHash !== lastObservedFocusHash) {
        enqueueImmediateFocusPush(state.focusSession, uid);
      }
    }

    // 2. 通道 B：严格仅在「用户主动操作推进了 worldEditedAtMs」时触发上云推送！
    //    后台农牧生长、建造进度、幸福度衰减、自动接续与云端拉取均不会推进 worldEditedAtMs，绝不误覆盖另一端！
    if (isApplyingRemoteToStore || isInPassiveSystemMutation()) {
      return;
    }
    const nextEditedAtMs =
      typeof state.worldEditedAtMs === 'number' && Number.isFinite(state.worldEditedAtMs)
        ? Math.max(0, Math.round(state.worldEditedAtMs))
        : 0;
    if (nextEditedAtMs <= lastObservedEditedAtMs || nextEditedAtMs <= lastSyncedEditedAtMs) {
      return;
    }
    lastObservedEditedAtMs = nextEditedAtMs;

    // 立刻递增本地脏修改版本号并迅速上云（220ms 防抖合并连点）
    localWorldRevision += 1;

    if (pushDebounceTimer) {
      clearTimeout(pushDebounceTimer);
    }
    pushDebounceTimer = setTimeout(() => {
      pushDebounceTimer = null;
      const latestSnap = useMockWorldStore.getState().extractSnapshot();
      void flushLocalPush(latestSnap, uid);
    }, 220);
  });
}

async function flushLocalPush(snapshot: WorldSnapshot, userId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client || activeUserId !== userId) {
    return;
  }

  const hash = computeSnapshotContentHash(snapshot);
  const pushingEditedAtMs = getSnapshotEditedAtMs(snapshot, snapshot.lastSyncedAt);
  if (
    pushingEditedAtMs <= lastSyncedEditedAtMs &&
    hash === lastSyncedContentHash &&
    localWorldRevision <= lastPushedWorldRevision
  ) {
    return;
  }

  if (pushInFlight) {
    pendingPushSnapshot = snapshot;
    return;
  }

  pushInFlight = true;
  const pushingRev = localWorldRevision;
  try {
    // 严格防旧覆新门禁：推送前先比对云端用户操作时间戳，若云端更新则中止本次陈旧推送并改为拉取！
    const localEditedAtMs = pushingEditedAtMs;
    const remoteMeta = await fetchRemoteWorldMeta(client, userId);
    if (remoteMeta.editedAtMs > localEditedAtMs) {
      clearPendingWorldPushQueue();
      lastPushedWorldRevision = localWorldRevision;
      pushInFlight = false;
      void checkAndPullIfRemoteChanged(userId, '发现云端更新存档，自动拉取前本地备份', {
        forceCheck: true,
      });
      return;
    }

    const res = await pushToSupabaseDirect(client, snapshot, userId, {
      incremental: true,
      remoteFocusEnvelope: remoteMeta.focusEnvelope,
    });
    const pushedMs = parseWatermarkMs(res.syncIso);
    lastRemoteWatermarkMs = Math.max(lastRemoteWatermarkMs, pushedMs);
    lastRemoteTimestamp = res.syncIso;
    lastSyncedEditedAtMs = Math.max(lastSyncedEditedAtMs, localEditedAtMs);
    lastObservedEditedAtMs = Math.max(lastObservedEditedAtMs, localEditedAtMs);

    // 仅当推送期间没有产生更新的本地改动时才将已同步哈希推进到本次版本
    if (localWorldRevision === pushingRev) {
      lastSyncedContentHash = hash;
      lastPushedWorldRevision = pushingRev;
    } else {
      lastPushedWorldRevision = Math.max(lastPushedWorldRevision, pushingRev);
    }

    // 推送完成后通过 Realtime Broadcast 瞬时通知另一台设备拉取最新世界数据
    broadcastLiveMessage('world_updated', {
      deviceId: LOCAL_DEVICE_ID,
      updatedAtMs: pushedMs,
    });

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(res.channelLabel),
      syncError: null,
      lastSyncedAt: res.syncIso,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[TerraCloudSync] Push failed:', msg);
    useMockWorldStore.getState().setSyncStatus({
      syncState: 'offline',
      syncError: msg,
    });
  } finally {
    pushInFlight = false;
    if (activeUserId === userId) {
      if (pendingPushSnapshot) {
        const queued = pendingPushSnapshot;
        pendingPushSnapshot = null;
        void flushLocalPush(queued, userId);
      } else if (localWorldRevision > lastPushedWorldRevision) {
        const latestSnap = useMockWorldStore.getState().extractSnapshot();
        void flushLocalPush(latestSnap, userId);
      }
    }
  }
}

/** 安全的前台恢复/跨端唤醒同步：严格遵循“时间戳靠后覆盖时间戳靠前”！ */
export async function syncOnAppResume(userId: string): Promise<void> {
  if (!userId || activeUserId !== userId || !initialSyncReady) {
    return;
  }
  const client = getSupabaseClient();
  if (!client) return;

  // 1. 专注态零延迟优先拉取（300B 独立行，带单调时间戳保护）
  void pullFocusLiveAndApply(userId);

  // 2. 世界数据：比对本机与云端的必要改动时间戳，谁更晚谁胜出
  try {
    const remoteMeta = await fetchRemoteWorldMeta(client, userId);
    const localSnap = useMockWorldStore.getState().extractSnapshot();
    const localEditedAtMs = getSnapshotEditedAtMs(localSnap, localSnap.lastSyncedAt);
    if (remoteMeta.editedAtMs > localEditedAtMs) {
      await checkAndPullIfRemoteChanged(userId, '切回前台同步覆盖前备份', { forceCheck: true });
      return;
    }
    if (localEditedAtMs > remoteMeta.editedAtMs || hasPendingLocalWorldEdits()) {
      void flushLocalPush(localSnap, userId);
      return;
    }
  } catch {
    // 网络瞬断时走常规回退
  }
  await checkAndPullIfRemoteChanged(userId, '切回前台同步覆盖前备份');
}

function attachRealtimeAndPolling(client: SupabaseClient, userId: string): void {
  // 1. 统一 Supabase Realtime Broadcast 房间（零 SQL 配置，50~150ms 跨端直达专注态与世界变更信号）
  if (liveBroadcastChannel) {
    void client.removeChannel(liveBroadcastChannel);
    liveBroadcastChannel = null;
    liveBroadcastReady = false;
  }
  liveBroadcastChannel = client
    .channel(`terra-live:${userId}`, {
      config: {
        broadcast: { self: false },
      },
    })
    .on('broadcast', { event: 'focus_state' }, (msg) => {
      const payload = (msg as { payload?: Partial<FocusLiveEnvelope> })?.payload;
      if (
        !payload ||
        typeof payload.updatedAtMs !== 'number' ||
        !Number.isFinite(payload.updatedAtMs)
      ) {
        return;
      }
      applyIncomingFocusEnvelope({
        v: 1,
        updatedAtMs: payload.updatedAtMs,
        deviceId: typeof payload.deviceId === 'string' ? payload.deviceId : '',
        session: payload.session ?? null,
      });
    })
    .on('broadcast', { event: 'world_updated' }, (msg) => {
      const payload = (msg as { payload?: { deviceId?: string; updatedAtMs?: number } })?.payload;
      if (payload?.deviceId === LOCAL_DEVICE_ID) {
        return;
      }
      void checkAndPullIfRemoteChanged(userId, '另一端实时同步覆盖前自动备份', {
        forceCheck: true,
      });
    })
    .subscribe((status) => {
      liveBroadcastReady = status === 'SUBSCRIBED';
    });

  // 2. 若 terra_world_snapshots 表可用，额外订阅 Postgres Changes 作为补充信号
  if (snapshotTableMode === 'available') {
    if (realtimeChannel) {
      void client.removeChannel(realtimeChannel);
    }
    realtimeChannel = client
      .channel(`terra-world-sync:${userId}:${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'terra_world_snapshots',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void checkAndPullIfRemoteChanged(userId, '另一端实时同步覆盖前自动备份');
        },
      )
      .subscribe();
  }

  // 3. 通道 A 专注态兜底轻量轮询（仅查 300B 独立行，每 2.5 秒兜底移动端 WebView WebSocket 休眠）
  if (focusPollTimer) {
    clearInterval(focusPollTimer);
  }
  focusPollTimer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void pullFocusLiveAndApply(userId);
    }
  }, 2_500);

  // 4. 通道 B 世界数据低频水位线巡检（每 6 秒仅查 1 行 updated_at，且本地有脏改动时绝对跳过）
  if (pollTimer) {
    clearInterval(pollTimer);
  }
  pollTimer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void checkAndPullIfRemoteChanged(userId, '自动同步覆盖前本地备份');
    }
  }, 6_000);

  // 5. 回到前台 / 恢复联网瞬间安全同步（本地有脏改动先上行，绝不误覆盖）
  lifecycleCleanup?.();
  if (typeof window !== 'undefined') {
    const onResumeOrOnline = () => {
      if (document.visibilityState === 'hidden') return;
      void syncOnAppResume(userId);
    };
    window.addEventListener('focus', onResumeOrOnline);
    window.addEventListener('online', onResumeOrOnline);
    window.addEventListener('terra:android-resume', onResumeOrOnline);
    window.addEventListener('terra:cloud-focus-wakeup', onResumeOrOnline);
    document.addEventListener('visibilitychange', onResumeOrOnline);
    lifecycleCleanup = () => {
      window.removeEventListener('focus', onResumeOrOnline);
      window.removeEventListener('online', onResumeOrOnline);
      window.removeEventListener('terra:android-resume', onResumeOrOnline);
      window.removeEventListener('terra:cloud-focus-wakeup', onResumeOrOnline);
      document.removeEventListener('visibilitychange', onResumeOrOnline);
    };
  }
}

/**
 * 登录后启动统一双通道多端实时云同步桥接：
 * - 通道 A（专注态零延迟快车道）：Realtime Broadcast + 300B 独立状态行；
 * - 通道 B（世界数据增量并行通道）：本地脏修改版本锁 + 毫秒级水位线，杜绝覆盖刚进行的操作。
 */
export async function startPowerSyncBridge(userId: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    return;
  }
  if ((activeUserId === userId && initialSyncReady) || startingForUserId === userId) {
    return;
  }

  const client = getSupabaseClient();
  if (!client) {
    return;
  }

  startingForUserId = userId;
  activeUserId = userId;
  initialSyncReady = false;
  powerSyncAuthHint = null;
  lastRemoteTimestamp = null;
  lastRemoteWatermarkMs = 0;
  localWorldRevision = 0;
  lastPushedWorldRevision = 0;
  lastPushedTableHashes.clear();

  ensureStoreAutoPushSubscriber();

  try {
    await waitForStoreHydration();
    if (activeUserId !== userId) {
      return;
    }

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'connecting',
      syncChannel: '正在连接 Supabase 云端...',
      syncError: null,
    });

    const localSnapshot = useMockWorldStore.getState().extractSnapshot();
    // 并行拉取世界数据与独立专注实时状态行
    const [pulled, remoteFocusEnvelope] = await Promise.all([
      pullFromSupabaseDirect(client, userId, localSnapshot),
      pullFocusLiveRow(client, userId).catch(() => null),
    ]);

    if (activeUserId !== userId) {
      return;
    }

    const localEditedAtMs = getSnapshotEditedAtMs(localSnapshot, localSnapshot.lastSyncedAt);
    const remoteEditedAtMs = pulled.snapshot
      ? getSnapshotEditedAtMs(pulled.snapshot, pulled.updatedAt)
      : 0;
    const shouldAdoptRemote = Boolean(
      pulled.snapshot && remoteEditedAtMs >= localEditedAtMs,
    );

    if (pulled.snapshot && shouldAdoptRemote) {
      const remoteHash = computeSnapshotContentHash(pulled.snapshot);
      const localHash = computeSnapshotContentHash(localSnapshot);
      if (remoteHash !== localHash) {
        saveSyncBackup('登录载入云端存档前自动备份', localSnapshot);
      }

      lastRemoteTimestamp = pulled.updatedAt ?? pulled.snapshot.lastSyncedAt;
      lastRemoteWatermarkMs = parseWatermarkMs(lastRemoteTimestamp);

      isApplyingRemoteToStore = true;
      try {
        useMockWorldStore
          .getState()
          .hydrateFromSnapshot(
            { ...pulled.snapshot, worldEditedAtMs: remoteEditedAtMs },
            { preserveFocus: true },
          );
      } finally {
        isApplyingRemoteToStore = false;
      }

      const postSnap = useMockWorldStore.getState().extractSnapshot();
      const postHash = computeSnapshotContentHash(postSnap);
      lastSyncedContentHash = postHash;
      lastSyncedEditedAtMs = remoteEditedAtMs;
      lastObservedEditedAtMs = remoteEditedAtMs;
      lastPushedWorldRevision = localWorldRevision;
      seedTableHashesFromSnapshot(postSnap);
      // 载入云端最新存档后，静默补算离线期间的农牧/幸福度演化（不改动用户操作时间戳）
      useMockWorldStore.getState().tickHabitLifecycle();

      // 独立初始化专注态（优先采用 __terra_focus_v1__，否则回退快照中的 activeFocusSession）
      const fallbackFocus = pulled.snapshot.activeFocusSession ?? null;
      const effectiveFocus = remoteFocusEnvelope ? remoteFocusEnvelope.session : fallbackFocus;
      const effectiveFocusTs = remoteFocusEnvelope
        ? remoteFocusEnvelope.updatedAtMs
        : parseWatermarkMs(lastRemoteTimestamp);

      lastAppliedFocusUpdatedAtMs = Math.max(lastAppliedFocusUpdatedAtMs, effectiveFocusTs);
      const effectiveFocusHash = computeFocusCoreHash(effectiveFocus);
      lastSyncedFocusHash = effectiveFocusHash;
      lastObservedFocusHash = effectiveFocusHash;
      unsyncedFocusEnvelope = null;
      lastKnownFocusEnvelope = remoteFocusEnvelope ?? (effectiveFocus
        ? {
            v: 1,
            updatedAtMs: effectiveFocusTs || Date.now(),
            deviceId: '',
            session: effectiveFocus,
          }
        : null);
      isApplyingRemoteFocus = true;
      try {
        useMockWorldStore.getState().applyRemoteFocusSession(effectiveFocus);
      } finally {
        isApplyingRemoteFocus = false;
      }

      useMockWorldStore.getState().setSyncStatus({
        syncState: 'synced',
        syncChannel: formatChannelStatus(`${pulled.channelLabel} · 专注实时直连`),
        syncError: null,
        lastSyncedAt: lastRemoteTimestamp,
      });
    } else {
      if (pulled.snapshot && remoteEditedAtMs < localEditedAtMs) {
        saveSyncBackup('本机存档更新于云端，自动上传覆盖前的云端版本', pulled.snapshot);
      }
      const pushed = await pushToSupabaseDirect(client, localSnapshot, userId, {
        incremental: false,
      });
      if (activeUserId !== userId) {
        return;
      }
      const latestSnap = useMockWorldStore.getState().extractSnapshot();
      const latestHash = computeSnapshotContentHash(latestSnap);
      lastSyncedContentHash = latestHash;
      lastSyncedEditedAtMs = localEditedAtMs;
      lastObservedEditedAtMs = localEditedAtMs;
      lastPushedWorldRevision = localWorldRevision;
      lastRemoteTimestamp = pushed.syncIso;
      lastRemoteWatermarkMs = parseWatermarkMs(pushed.syncIso);
      seedTableHashesFromSnapshot(latestSnap);
      useMockWorldStore.getState().tickHabitLifecycle();

      // 同步初始化专注实时状态行
      const currentFocus = normalizeLiveFocus(useMockWorldStore.getState().focusSession);
      const initFocusMs = Date.now();
      const initFocusHash = computeFocusCoreHash(currentFocus);
      lastAppliedFocusUpdatedAtMs = initFocusMs;
      lastObservedFocusHash = initFocusHash;
      const initEnv: FocusLiveEnvelope = {
        v: 1,
        updatedAtMs: initFocusMs,
        deviceId: LOCAL_DEVICE_ID,
        session: currentFocus,
      };
      unsyncedFocusEnvelope = initEnv;
      lastKnownFocusEnvelope = initEnv;
      void flushFocusPush(initEnv, userId);

      useMockWorldStore.getState().setSyncStatus({
        syncState: 'synced',
        syncChannel: formatChannelStatus(`${pushed.channelLabel} · 专注实时直连`),
        syncError: null,
        lastSyncedAt: pushed.syncIso,
      });
    }

    initialSyncReady = true;
    attachRealtimeAndPolling(client, userId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[TerraCloudSync] Initial sync failed:', msg);
    const localSnap = useMockWorldStore.getState().extractSnapshot();
    lastObservedEditedAtMs = getSnapshotEditedAtMs(localSnap, localSnap.lastSyncedAt);
    lastSyncedEditedAtMs = 0;
    const offlineFocus = normalizeLiveFocus(useMockWorldStore.getState().focusSession);
    const offlineFocusHash = computeFocusCoreHash(offlineFocus);
    lastObservedFocusHash = offlineFocusHash;
    if (offlineFocus) {
      // 冷启动离线时若本机正在专注，入队待联网后自动补推
      const offlineMs = Math.max(Date.now(), lastAppliedFocusUpdatedAtMs + 1);
      lastAppliedFocusUpdatedAtMs = offlineMs;
      unsyncedFocusEnvelope = {
        v: 1,
        updatedAtMs: offlineMs,
        deviceId: LOCAL_DEVICE_ID,
        session: offlineFocus,
      };
      lastKnownFocusEnvelope = unsyncedFocusEnvelope;
      lastSyncedFocusHash = '';
    } else {
      lastSyncedFocusHash = offlineFocusHash;
    }
    initialSyncReady = true;
    attachRealtimeAndPolling(client, userId);
    useMockWorldStore.getState().setSyncStatus({
      syncState: 'offline',
      syncChannel: '云同步连接失败',
      syncError: msg,
    });
  } finally {
    if (startingForUserId === userId) {
      startingForUserId = null;
    }
  }
}

/** 顶部刷新按钮安全调用：已登录时无损双向刷新同步，未登录时仅刷新习惯状态（绝不重置世界！） */
export async function syncNowWithCloud(): Promise<{
  readonly ok: boolean;
  readonly message: string;
}> {
  const store = useMockWorldStore.getState();
  store.tickHabitLifecycle();

  if (!activeUserId) {
    store.setBuildFeedback('已刷新当前世界状态（未登录云账号，本地数据已保留）');
    return { ok: true, message: '本地状态已刷新' };
  }

  const uid = activeUserId;
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: 'Supabase 未配置' };
  }

  // 先同步专注实时状态
  const focusChanged = await pullFocusLiveAndApply(uid);

  // 再按「必要改动时间戳」仲裁：谁的时间戳更晚，谁覆盖谁
  const localSnap = store.extractSnapshot();
  const localEditedAtMs = getSnapshotEditedAtMs(localSnap, localSnap.lastSyncedAt);
  const remoteMeta = await fetchRemoteWorldMeta(client, uid).catch(() => ({
    updatedAt: null,
    editedAtMs: 0,
  }));

  if (localEditedAtMs > remoteMeta.editedAtMs) {
    await flushLocalPush(localSnap, uid);
    store.setBuildFeedback('本机存档时间更新，已同步上传至云端');
    return { ok: true, message: '本机存档时间更新，已同步上传至云端' };
  }

  if (remoteMeta.editedAtMs > localEditedAtMs) {
    const worldChanged = await checkAndPullIfRemoteChanged(uid, '顶部刷新同步前自动备份', {
      forceCheck: true,
    });
    const anyChanged = focusChanged || worldChanged;
    store.setBuildFeedback(anyChanged ? '云端存档更新，已自动拉取同步' : '当前已是云端最新数据');
    return {
      ok: true,
      message: anyChanged ? '云端存档更新，已自动拉取同步' : '当前已是云端最新数据',
    };
  }

  if (hasPendingLocalWorldEdits()) {
    await flushLocalPush(localSnap, uid);
    store.setBuildFeedback('已将本机最新修改同步至云端');
    return { ok: true, message: '已将本机最新修改同步至云端' };
  }

  const worldChanged = await checkAndPullIfRemoteChanged(uid, '顶部刷新同步前自动备份', {
    forceCheck: true,
  });
  const anyChanged = focusChanged || worldChanged;
  store.setBuildFeedback(anyChanged ? '已从云端同步最新数据' : '当前已是云端最新数据');
  return { ok: true, message: anyChanged ? '已从云端同步最新数据' : '当前已是云端最新数据' };
}

/** 手动将当前设备全部本地数据强制推送到云端（推送前自动备份旧云端版本，并将本机存档时间戳推进至严格最新） */
export async function forcePushCloudSync(
  userId: string,
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: 'Supabase 未配置' };
  }
  clearPendingWorldPushQueue();
  const snapBeforeStamp = useMockWorldStore.getState().extractSnapshot();
  useMockWorldStore.getState().setSyncStatus({
    syncState: 'connecting',
    syncError: null,
  });
  try {
    let prevCloudEditedAtMs = 0;
    try {
      const prevCloud = await pullFromSupabaseDirect(client, userId, snapBeforeStamp);
      if (prevCloud.snapshot) {
        prevCloudEditedAtMs = getSnapshotEditedAtMs(prevCloud.snapshot, prevCloud.updatedAt);
        if (
          computeSnapshotContentHash(prevCloud.snapshot) !==
          computeSnapshotContentHash(snapBeforeStamp)
        ) {
          saveSyncBackup('手动上传覆盖前的云端版本', prevCloud.snapshot);
        }
      }
    } catch {
      // 忽略读取旧云端异常
    }

    // 手动强制上传：将本机必要改动时间戳推进至严格晚于当前时间与旧云端时间，确保跨端成为权威最新版
    useMockWorldStore
      .getState()
      .stampWorldEditedAt(Math.max(Date.now(), prevCloudEditedAtMs + 1));
    const snap = useMockWorldStore.getState().extractSnapshot();

    lastPushedTableHashes.clear();
    const res = await pushToSupabaseDirect(client, snap, userId, { incremental: false });
    const latestSnap = useMockWorldStore.getState().extractSnapshot();
    const latestHash = computeSnapshotContentHash(latestSnap);
    const forcedEditedAtMs = getSnapshotEditedAtMs(latestSnap, res.syncIso);
    lastSyncedContentHash = latestHash;
    lastSyncedEditedAtMs = forcedEditedAtMs;
    lastObservedEditedAtMs = forcedEditedAtMs;
    lastPushedWorldRevision = localWorldRevision;
    lastRemoteTimestamp = res.syncIso;
    lastRemoteWatermarkMs = parseWatermarkMs(res.syncIso);
    seedTableHashesFromSnapshot(latestSnap);

    // 同步推送独立专注状态行并广播
    const normalizedFocus = normalizeLiveFocus(useMockWorldStore.getState().focusSession);
    const focusMs = Math.max(Date.now(), lastAppliedFocusUpdatedAtMs + 1);
    lastAppliedFocusUpdatedAtMs = focusMs;
    const focusHash = computeFocusCoreHash(normalizedFocus);
    lastSyncedFocusHash = focusHash;
    lastObservedFocusHash = focusHash;
    const focusEnv: FocusLiveEnvelope = {
      v: 1,
      updatedAtMs: focusMs,
      deviceId: LOCAL_DEVICE_ID,
      session: normalizedFocus,
    };
    await pushFocusLiveRow(client, userId, focusEnv);
    unsyncedFocusEnvelope = null;
    lastKnownFocusEnvelope = focusEnv;
    broadcastLiveMessage('focus_state', { ...focusEnv });
    broadcastLiveMessage('world_updated', {
      deviceId: LOCAL_DEVICE_ID,
      updatedAtMs: lastRemoteWatermarkMs,
    });

    initialSyncReady = true;
    activeUserId = userId;
    ensureStoreAutoPushSubscriber();
    attachRealtimeAndPolling(client, userId);

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(`${res.channelLabel} · 专注实时直连`),
      syncError: null,
      lastSyncedAt: res.syncIso,
    });
    return {
      ok: true,
      message: `已将本机最新全部数据上传至云端（${res.channelLabel}），另一台设备将即时同步！`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    useMockWorldStore.getState().setSyncStatus({
      syncState: 'offline',
      syncError: msg,
    });
    return { ok: false, message: `上传云端失败：${msg}` };
  }
}

/** 手动从云端强制拉取最新数据并刷新本机界面（拉取前自动留存本机回退点） */
export async function forcePullCloudSync(
  userId: string,
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: 'Supabase 未配置' };
  }
  // 拉取前立即取消任何挂起的陈旧防抖推送，杜绝拉取与推送竞态
  clearPendingWorldPushQueue();
  useMockWorldStore.getState().setSyncStatus({
    syncState: 'connecting',
    syncError: null,
  });
  try {
    const localBefore = useMockWorldStore.getState().extractSnapshot();
    const [pulled, remoteFocus] = await Promise.all([
      pullFromSupabaseDirect(client, userId, localBefore),
      pullFocusLiveRow(client, userId).catch(() => null),
    ]);
    if (!pulled.snapshot) {
      useMockWorldStore.getState().setSyncStatus({
        syncState: 'synced',
        syncChannel: formatChannelStatus(pulled.channelLabel),
        syncError: null,
      });
      return {
        ok: true,
        message: '云端暂无存档，可先在拥有最新进度的设备上点击「上传本机至云端」。',
      };
    }

    const pulledEditedAtMs = getSnapshotEditedAtMs(pulled.snapshot, pulled.updatedAt);
    const remoteHash = computeSnapshotContentHash(pulled.snapshot);
    if (remoteHash !== computeSnapshotContentHash(localBefore)) {
      saveSyncBackup('手动拉取云端前的本机版本', localBefore);
    }

    lastRemoteTimestamp = pulled.updatedAt ?? new Date().toISOString();
    lastRemoteWatermarkMs = parseWatermarkMs(lastRemoteTimestamp);
    initialSyncReady = true;
    activeUserId = userId;

    isApplyingRemoteToStore = true;
    try {
      useMockWorldStore
        .getState()
        .hydrateFromSnapshot(
          { ...pulled.snapshot, worldEditedAtMs: pulledEditedAtMs },
          { preserveFocus: true },
        );
    } finally {
      isApplyingRemoteToStore = false;
    }

    const postSnap = useMockWorldStore.getState().extractSnapshot();
    const postHash = computeSnapshotContentHash(postSnap);
    lastSyncedContentHash = postHash;
    lastSyncedEditedAtMs = pulledEditedAtMs;
    lastObservedEditedAtMs = pulledEditedAtMs;
    lastPushedWorldRevision = localWorldRevision;
    seedTableHashesFromSnapshot(postSnap);
    useMockWorldStore.getState().tickHabitLifecycle();

    const effectiveFocus = remoteFocus
      ? remoteFocus.session
      : (pulled.snapshot.activeFocusSession ?? null);
    lastAppliedFocusUpdatedAtMs = Math.max(
      lastAppliedFocusUpdatedAtMs,
      remoteFocus?.updatedAtMs ?? lastRemoteWatermarkMs,
    );
    lastSyncedFocusHash = computeFocusCoreHash(effectiveFocus);
    isApplyingRemoteFocus = true;
    try {
      useMockWorldStore.getState().applyRemoteFocusSession(effectiveFocus);
    } finally {
      isApplyingRemoteFocus = false;
    }

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(`${pulled.channelLabel} · 专注实时直连`),
      syncError: null,
      lastSyncedAt: lastRemoteTimestamp,
    });
    return {
      ok: true,
      message: `已成功从云端拉取最新世界数据（${pulled.channelLabel}）！`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    useMockWorldStore.getState().setSyncStatus({
      syncState: 'offline',
      syncError: msg,
    });
    return { ok: false, message: `拉取云端失败：${msg}` };
  }
}

/** 一键回退至指定历史备份版本（先保存当前状态确保可撤销，并自动同步该回退版本至云端） */
export async function restoreSyncBackup(
  backupId: string,
  userId?: string | null,
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const target = listSyncBackups().find((item) => item.id === backupId);
  if (!target) {
    return { ok: false, message: '未找到对应的历史快照版本' };
  }

  const currentLocal = useMockWorldStore.getState().extractSnapshot();
  saveSyncBackup('执行版本回退前的当前状态', currentLocal);

  isApplyingRemoteToStore = true;
  try {
    useMockWorldStore.getState().hydrateFromSnapshot(target.snapshot, { preserveFocus: true });
  } finally {
    isApplyingRemoteToStore = false;
  }
  // 版本回退是一次显式用户必要改动，将时间戳推进至最新以便跨端同步生效
  const stampedTs = useMockWorldStore.getState().stampWorldEditedAt(Date.now());
  const stampedSnapshot: WorldSnapshot = {
    ...useMockWorldStore.getState().extractSnapshot(),
    worldEditedAtMs: stampedTs,
  };

  const uid = userId ?? activeUserId;
  if (uid) {
    const client = getSupabaseClient();
    if (client) {
      try {
        clearPendingWorldPushQueue();
        lastPushedTableHashes.clear();
        const res = await pushToSupabaseDirect(client, stampedSnapshot, uid, {
          incremental: false,
        });
        const targetHash = computeSnapshotContentHash(stampedSnapshot);
        lastSyncedContentHash = targetHash;
        lastSyncedEditedAtMs = stampedTs;
        lastObservedEditedAtMs = stampedTs;
        lastPushedWorldRevision = localWorldRevision;
        lastRemoteTimestamp = res.syncIso;
        lastRemoteWatermarkMs = parseWatermarkMs(res.syncIso);
        seedTableHashesFromSnapshot(stampedSnapshot);
        broadcastLiveMessage('world_updated', {
          deviceId: LOCAL_DEVICE_ID,
          updatedAtMs: lastRemoteWatermarkMs,
        });
        useMockWorldStore.getState().setSyncStatus({
          syncState: 'synced',
          syncChannel: formatChannelStatus(`${res.channelLabel} · 专注实时直连`),
          syncError: null,
          lastSyncedAt: res.syncIso,
        });
        return {
          ok: true,
          message: `已回退至 ${new Date(target.createdAt).toLocaleTimeString('zh-CN')} 的快照并同步至云端！`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: true,
          message: `本机已回退至此版本，但上传云端暂失败（${msg}），联网后可再次同步。`,
        };
      }
    }
  }

  return {
    ok: true,
    message: `已成功回退至 ${new Date(target.createdAt).toLocaleTimeString('zh-CN')} 的本地快照！`,
  };
}

export async function stopPowerSyncBridge(): Promise<void> {
  activeUserId = null;
  startingForUserId = null;
  initialSyncReady = false;
  lastSyncedContentHash = '';
  lastSyncedEditedAtMs = 0;
  lastObservedEditedAtMs = 0;
  localWorldRevision = 0;
  lastPushedWorldRevision = 0;
  lastRemoteTimestamp = null;
  lastRemoteWatermarkMs = 0;
  pendingPushSnapshot = null;
  lastPushedTableHashes.clear();
  lastSyncedFocusHash = '';
  lastObservedFocusHash = '';
  lastAppliedFocusUpdatedAtMs = 0;
  pendingFocusEnvelope = null;
  unsyncedFocusEnvelope = null;
  lastKnownFocusEnvelope = null;
  powerSyncAuthHint = null;

  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
    pushDebounceTimer = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (focusPollTimer) {
    clearInterval(focusPollTimer);
    focusPollTimer = null;
  }
  lifecycleCleanup?.();
  lifecycleCleanup = null;

  const client = getSupabaseClient();
  if (liveBroadcastChannel && client) {
    try {
      await client.removeChannel(liveBroadcastChannel);
    } catch {
      // ignore
    }
    liveBroadcastChannel = null;
    liveBroadcastReady = false;
  }
  if (realtimeChannel && client) {
    try {
      await client.removeChannel(realtimeChannel);
    } catch {
      // ignore
    }
    realtimeChannel = null;
  }

  powerSyncWatchAbort?.abort();
  powerSyncWatchAbort = null;

  if (powerSyncInstance) {
    try {
      await powerSyncInstance.disconnect();
    } catch {
      // ignore
    }
  }

  useMockWorldStore.getState().setSyncStatus({
    syncState: 'local_only',
    syncChannel: null,
    syncError: null,
  });
}
