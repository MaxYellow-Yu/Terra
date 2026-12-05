import { PowerSyncDatabase } from '@powersync/web';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type {
  AhaNote,
  BiomeType,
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
  FleetStatus,
  FocusSession,
  HabitLog,
  HabitState,
  HomelandBuilding,
  HomelandCitizen,
  HomelandLink,
  MilestoneMoment,
  MuseumExhibit,
  MuseumWing,
  NodeFogStatus,
  ResourceInventory,
  StudyPlanSubKind,
  TeleportObelisk,
  TimeCapsuleLetter,
  UnlockedBlueprint,
  VitalityStatus,
  WorldNode,
  WorldNodeType,
  WorldSnapshot,
} from '@/types/world';
import { terraPowerSyncSchema, type TerraSQLiteDatabase } from './powerSyncSchema';
import { NIL_UUID, TerraSupabaseConnector } from './powerSyncConnector';
import {
  getSupabaseClient,
  isPowerSyncConfigured,
  isSupabaseConfigured,
} from './supabaseClient';
import { useMockWorldStore } from './mockStore';

/** 存于 unlocked_blueprints 表中的系统扩展元信息行标识（兼容 001 建表脚本实现 100% 全字段同步） */
const EXTRA_STATE_MODULE_CODE = '__terra_ext_v1__';
const SYNC_BACKUP_STORAGE_KEY = 'terra-cloud-sync-backups-v1';
const MAX_SYNC_BACKUPS = 8;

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
  readonly insightShards?: number;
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
      }
    >
  >;
}

function extractExtraEnvelope(snapshot: WorldSnapshot): ExtraSyncEnvelope {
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
    }
  > = {};
  for (const bo of snapshot.bounties) {
    if (
      bo.bountyKind ||
      bo.studySubKind ||
      bo.continentId ||
      (bo.targetNodeIds && bo.targetNodeIds.length > 0) ||
      (bo.completedSubtaskNodeIds && bo.completedSubtaskNodeIds.length > 0)
    ) {
      bountyExtras[bo.id] = {
        bountyKind: bo.bountyKind,
        studySubKind: bo.studySubKind,
        continentId: bo.continentId ?? null,
        targetNodeIds: bo.targetNodeIds,
        completedSubtaskNodeIds: bo.completedSubtaskNodeIds,
      };
    }
  }
  return {
    customHabits: snapshot.customHabits,
    museumWings: snapshot.museumWings,
    museumExhibits: snapshot.museumExhibits,
    timeCapsules: snapshot.timeCapsules,
    milestoneMoments: snapshot.milestoneMoments ?? [],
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
    insightShards: snapshot.habitState.resources.insightShards ?? 0,
    linkExtras,
    bountyExtras,
  };
}

/** 计算业务内容哈希（排除易变的 sync 时间戳字段，避免拉取与推送互相触发死循环） */
function computeSnapshotContentHash(snapshot: WorldSnapshot): string {
  const { updatedAt: _ignoredUpdatedAt, ...habitStateCore } = snapshot.habitState;
  void _ignoredUpdatedAt;
  const activeFocusCore =
    snapshot.activeFocusSession &&
    (snapshot.activeFocusSession.nodeId ||
      snapshot.activeFocusSession.habitId ||
      snapshot.activeFocusSession.bountyId) &&
    snapshot.activeFocusSession.startedAt &&
    (snapshot.activeFocusSession.phase === 'takeoff' ||
      snapshot.activeFocusSession.phase === 'cruise')
      ? {
          nodeId: snapshot.activeFocusSession.nodeId,
          bountyId: snapshot.activeFocusSession.bountyId,
          habitId: snapshot.activeFocusSession.habitId ?? null,
          anchorTitle: snapshot.activeFocusSession.anchorTitle,
          startedAt: snapshot.activeFocusSession.startedAt,
          sessionDistractionsBlocked:
            snapshot.activeFocusSession.sessionDistractionsBlocked,
          pendingBrainDumps: snapshot.activeFocusSession.pendingBrainDumps,
          pendingAhaNotes: snapshot.activeFocusSession.pendingAhaNotes,
        }
      : null;
  return JSON.stringify({
    c: snapshot.continents,
    ch: snapshot.chapters,
    r: snapshot.ruins,
    n: snapshot.nodes,
    o: snapshot.obelisks,
    b: snapshot.buildings,
    l: snapshot.homelandLinks ?? [],
    bo: snapshot.bounties,
    hs: habitStateCore,
    cu: snapshot.customHabits ?? [],
    hl: snapshot.habitLogs,
    ub: snapshot.unlockedBlueprints,
    mw: snapshot.museumWings ?? [],
    me: snapshot.museumExhibits ?? [],
    tc: snapshot.timeCapsules ?? [],
    mm: snapshot.milestoneMoments ?? [],
    ds: snapshot.dailyStatsByDate ?? {},
    ld: snapshot.lastDailySummaryDate ?? null,
    oe: snapshot.lastObservatoryEchoDate ?? null,
    cc: snapshot.clearedContinents ?? [],
    cz: snapshot.citizens ?? [],
    sc: snapshot.studyCompanionId ?? null,
    fs: activeFocusCore,
  });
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
let lastSyncedContentHash = '';
let lastRemoteTimestamp: string | null = null;
let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let realtimeChannel: RealtimeChannel | null = null;
let powerSyncWatchAbort: AbortController | null = null;
let activeUserId: string | null = null;
let startingForUserId: string | null = null;
let initialSyncReady = false;
let snapshotTableMode: 'unknown' | 'available' | 'missing' = 'unknown';
let powerSyncAuthHint: string | null = null;
let pushInFlight = false;
let pendingPushSnapshot: WorldSnapshot | null = null;
let lifecycleCleanup: (() => void) | null = null;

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
    if (asStr(r.module_code) === EXTRA_STATE_MODULE_CODE) {
      extraEnvelope = safeParseJson<ExtraSyncEnvelope | null>(asStr(r.name), null);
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
    nodes,
    obelisks,
    buildings,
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
    museumWings: extraEnvelope?.museumWings ?? fallback.museumWings,
    museumExhibits: extraEnvelope?.museumExhibits ?? fallback.museumExhibits,
    timeCapsules: extraEnvelope?.timeCapsules ?? fallback.timeCapsules,
    milestoneMoments: extraEnvelope?.milestoneMoments ?? fallback.milestoneMoments ?? [],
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
    lastSyncedAt: asStr(hs?.updated_at, nowIso),
  };
}

// ============================================================================
// 通道 1（主通道）：Supabase Postgres 直连实时同步
// ============================================================================

async function fetchRemoteWatermark(
  client: SupabaseClient,
  userId: string,
): Promise<string | null> {
  if (snapshotTableMode !== 'missing') {
    const res = await client
      .from('terra_world_snapshots')
      .select('updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (!res.error) {
      snapshotTableMode = 'available';
      return res.data
        ? asNullableStr((res.data as Record<string, unknown>).updated_at)
        : null;
    }
    if (isMissingTableError(res.error)) {
      snapshotTableMode = 'missing';
    }
  }

  const res = await client
    .from('habit_states')
    .select('updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (!res.error && res.data) {
    return asNullableStr((res.data as Record<string, unknown>).updated_at);
  }
  return null;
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

  if (snapshot.continents.length > 0) {
    mustOk(
      'continents',
      await client.from('continents').upsert(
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
    );
  }

  if (snapshot.chapters.length > 0) {
    mustOk(
      'course_chapters',
      await client.from('course_chapters').upsert(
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
    );
  }

  if (snapshot.ruins.length > 0) {
    mustOk(
      'continent_ruins',
      await client.from('continent_ruins').upsert(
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
    );
  }

  if (snapshot.nodes.length > 0) {
    mustOk(
      'world_nodes',
      await client.from('world_nodes').upsert(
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
    );
  }

  if (snapshot.obelisks.length > 0) {
    mustOk(
      'teleport_obelisks',
      await client.from('teleport_obelisks').upsert(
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
    );
  }

  if (snapshot.buildings.length > 0) {
    mustOk(
      'homeland_buildings',
      await client.from('homeland_buildings').upsert(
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
    );
  }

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

  if (snapshot.bounties.length > 0) {
    mustOk(
      'city_bounties',
      await client.from('city_bounties').upsert(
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
    );
  }

  if (snapshot.habitLogs.length > 0) {
    mustOk(
      'habit_logs',
      await client.from('habit_logs').upsert(
        snapshot.habitLogs.map((hl) => ({
          id: hl.id,
          user_id: userId,
          category: hl.category,
          habit_name: hl.habitName,
          logged_date: hl.loggedDate,
          created_at: hl.createdAt,
        })),
      ),
    );
  }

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
  mustOk(
    'unlocked_blueprints',
    await client.from('unlocked_blueprints').upsert(blueprintPayload),
  );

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
}

async function pushToSupabaseDirect(
  client: SupabaseClient,
  snapshot: WorldSnapshot,
  userId: string,
): Promise<{ readonly syncIso: string; readonly channelLabel: string }> {
  const syncIso = new Date().toISOString();

  if (snapshotTableMode !== 'missing') {
    const snapRes = await client.from('terra_world_snapshots').upsert({
      user_id: userId,
      snapshot_json: {
        ...snapshot,
        userId,
        lastSyncedAt: syncIso,
      },
      revision: Date.now(),
      updated_at: syncIso,
    });
    if (!snapRes.error) {
      snapshotTableMode = 'available';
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
    await upsert11TablesToSupabase(client, snapshot, userId, syncIso);
  } catch (err) {
    const pgCode = (err as Error & { pgCode?: string }).pgCode;
    if (pgCode === '42501') {
      const remapped = remapDemoIdsForUser(snapshot, userId);
      await upsert11TablesToSupabase(client, remapped, userId, syncIso);
      isApplyingRemoteToStore = true;
      useMockWorldStore.getState().hydrateFromSnapshot(remapped);
      isApplyingRemoteToStore = false;
      lastSyncedContentHash = computeSnapshotContentHash(remapped);
    } else {
      throw err;
    }
  }

  return { syncIso, channelLabel: 'Supabase 11表直连云同步' };
}

function formatChannelStatus(baseLabel: string): string {
  return powerSyncAuthHint ? `${baseLabel}（${powerSyncAuthHint}）` : baseLabel;
}

/** 轻量检查远端水位线（仅 1 行查询），仅当远端确实有新变更时才触发全量拉取并在覆盖前自动留存回退快照 */
async function checkAndPullIfRemoteChanged(
  userId: string,
  backupReason = '云端实时更新前自动备份',
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || activeUserId !== userId || pushInFlight) {
    return false;
  }

  try {
    const remoteTs = await fetchRemoteWatermark(client, userId);
    if (!remoteTs || remoteTs === lastRemoteTimestamp) {
      return false;
    }

    const localBefore = useMockWorldStore.getState().extractSnapshot();
    const pulled = await pullFromSupabaseDirect(client, userId, localBefore);
    if (!pulled.snapshot) {
      return false;
    }

    const remoteHash = computeSnapshotContentHash(pulled.snapshot);
    const localHash = computeSnapshotContentHash(localBefore);
    lastRemoteTimestamp = pulled.updatedAt ?? remoteTs;

    if (remoteHash !== localHash) {
      // 安全防误覆盖：若本地与远端内容不同，先自动保存本机快照到历史回退列表
      saveSyncBackup(backupReason, localBefore);

      lastSyncedContentHash = remoteHash;
      isApplyingRemoteToStore = true;
      useMockWorldStore.getState().hydrateFromSnapshot(pulled.snapshot);
      isApplyingRemoteToStore = false;
    } else {
      lastSyncedContentHash = remoteHash;
    }

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(pulled.channelLabel),
      syncError: null,
      lastSyncedAt: lastRemoteTimestamp,
    });
    return true;
  } catch (err) {
    console.warn('[TerraCloudSync] Background pull check failed:', err);
    return false;
  }
}

// ============================================================================
// 通道 2（可选离线 SQLite 加速）：PowerSync 读写与安全防覆盖接入
// ============================================================================

async function readSnapshotFromPowerSync(
  db: PowerSyncDatabase,
  userId: string,
  fallback: WorldSnapshot,
): Promise<WorldSnapshot | null> {
  const [
    continents,
    chapters,
    ruins,
    nodes,
    obelisks,
    buildings,
    links,
    bounties,
    habitStates,
    habitLogs,
    blueprints,
  ] = await Promise.all([
    db.getAll<TerraSQLiteDatabase['continents']>('SELECT * FROM continents'),
    db.getAll<TerraSQLiteDatabase['course_chapters']>('SELECT * FROM course_chapters'),
    db.getAll<TerraSQLiteDatabase['continent_ruins']>('SELECT * FROM continent_ruins'),
    db.getAll<TerraSQLiteDatabase['world_nodes']>('SELECT * FROM world_nodes'),
    db.getAll<TerraSQLiteDatabase['teleport_obelisks']>('SELECT * FROM teleport_obelisks'),
    db.getAll<TerraSQLiteDatabase['homeland_buildings']>('SELECT * FROM homeland_buildings'),
    db.getAll<TerraSQLiteDatabase['homeland_links']>('SELECT * FROM homeland_links'),
    db.getAll<TerraSQLiteDatabase['city_bounties']>('SELECT * FROM city_bounties'),
    db.getAll<TerraSQLiteDatabase['habit_states']>('SELECT * FROM habit_states LIMIT 1'),
    db.getAll<TerraSQLiteDatabase['habit_logs']>('SELECT * FROM habit_logs'),
    db.getAll<TerraSQLiteDatabase['unlocked_blueprints']>('SELECT * FROM unlocked_blueprints'),
  ]);

  return assembleSnapshotFromTables(
    {
      continents: continents as unknown as Record<string, unknown>[],
      chapters: chapters as unknown as Record<string, unknown>[],
      ruins: ruins as unknown as Record<string, unknown>[],
      nodes: nodes as unknown as Record<string, unknown>[],
      obelisks: obelisks as unknown as Record<string, unknown>[],
      buildings: buildings as unknown as Record<string, unknown>[],
      links: links as unknown as Record<string, unknown>[],
      bounties: bounties as unknown as Record<string, unknown>[],
      habitStates: habitStates as unknown as Record<string, unknown>[],
      habitLogs: habitLogs as unknown as Record<string, unknown>[],
      blueprints: blueprints as unknown as Record<string, unknown>[],
    },
    userId,
    fallback,
  );
}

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

async function startOptionalPowerSyncChannel(userId: string): Promise<void> {
  if (!isPowerSyncConfigured()) {
    return;
  }
  try {
    const db = getTerraPowerSyncDb();
    const connector = new TerraSupabaseConnector();
    await db.init();

    db.registerListener({
      statusChanged: (status) => {
        if (activeUserId !== userId) return;
        const downloadErr = status.dataFlowStatus?.downloadError;
        if (downloadErr) {
          powerSyncAuthHint = null;
        }
      },
    });

    await db.connect(connector);
    await db.waitForFirstSync();
    if (activeUserId !== userId) {
      return;
    }

    powerSyncWatchAbort?.abort();
    powerSyncWatchAbort = new AbortController();
    const signal = powerSyncWatchAbort.signal;

    db.onChangeWithCallback(
      {
        onChange: async () => {
          if (activeUserId !== userId || pushInFlight) return;
          const localBefore = useMockWorldStore.getState().extractSnapshot();
          const nextSnap = await readSnapshotFromPowerSync(db, userId, localBefore);
          if (nextSnap) {
            const hash = computeSnapshotContentHash(nextSnap);
            if (hash !== lastSyncedContentHash) {
              saveSyncBackup('PowerSync 远端同步前自动备份', localBefore);
              lastSyncedContentHash = hash;
              isApplyingRemoteToStore = true;
              useMockWorldStore.getState().hydrateFromSnapshot(nextSnap);
              isApplyingRemoteToStore = false;
            }
          }
        },
      },
      {
        tables: [
          'continents',
          'course_chapters',
          'continent_ruins',
          'world_nodes',
          'teleport_obelisks',
          'homeland_buildings',
          'homeland_links',
          'city_bounties',
          'habit_states',
          'habit_logs',
          'unlocked_blueprints',
        ],
        throttleMs: 250,
        signal,
      },
    );
  } catch (err) {
    console.warn('[TerraPowerSync] Secondary channel unavailable (Supabase direct sync active):', err);
  }
}

// ============================================================================
// 统一自动双端同步队列 + 生命周期启动/停止 + 手动双向同步 + 一键回退
// ============================================================================

function ensureStoreAutoPushSubscriber(): void {
  if (storeSubscriberInitialized) {
    return;
  }
  storeSubscriberInitialized = true;
  useMockWorldStore.subscribe((state) => {
    if (isApplyingRemoteToStore || !activeUserId || !initialSyncReady) {
      return;
    }
    const uid = activeUserId;
    const snap = state.extractSnapshot();
    const hash = computeSnapshotContentHash(snap);
    if (hash === lastSyncedContentHash) {
      return;
    }
    if (pushDebounceTimer) {
      clearTimeout(pushDebounceTimer);
    }
    pushDebounceTimer = setTimeout(() => {
      const latestSnap = useMockWorldStore.getState().extractSnapshot();
      void flushLocalPush(latestSnap, uid);
    }, 350);
  });
}

async function flushLocalPush(snapshot: WorldSnapshot, userId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client || activeUserId !== userId) {
    return;
  }

  const hash = computeSnapshotContentHash(snapshot);
  if (hash === lastSyncedContentHash) {
    return;
  }

  if (pushInFlight) {
    pendingPushSnapshot = snapshot;
    return;
  }

  pushInFlight = true;
  try {
    // 防意外覆盖校验：上传前若检测到另一端在我们离线期间已推进了云端水位线，
    // 先将即将被覆盖的旧云端版本存入本机回退历史，确保绝不永久丢失任何一端的改动！
    if (lastRemoteTimestamp) {
      try {
        const remoteTs = await fetchRemoteWatermark(client, userId);
        if (remoteTs && remoteTs !== lastRemoteTimestamp) {
          const remoteCheck = await pullFromSupabaseDirect(client, userId, snapshot);
          if (remoteCheck.snapshot) {
            saveSyncBackup('自动上传冲突保护（保留覆盖前云端版本）', remoteCheck.snapshot);
          }
        }
      } catch {
        // 忽略水位预检瞬态网络异常，继续推送本次本地修改
      }
    }

    const res = await pushToSupabaseDirect(client, snapshot, userId);
    lastSyncedContentHash = hash;
    lastRemoteTimestamp = res.syncIso;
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
    if (pendingPushSnapshot && activeUserId === userId) {
      const queued = pendingPushSnapshot;
      pendingPushSnapshot = null;
      void flushLocalPush(queued, userId);
    }
  }
}

function attachRealtimeAndPolling(client: SupabaseClient, userId: string): void {
  // 1. 若 terra_world_snapshots 表可用，订阅 Supabase Realtime 毫秒级推送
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

  // 2. 高频轻量水位线轮询（可见时每 3.5 秒仅查 1 行 updated_at，彻底兜底移动端 WebView WebSocket 休眠）
  if (pollTimer) {
    clearInterval(pollTimer);
  }
  pollTimer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void checkAndPullIfRemoteChanged(userId, '自动同步覆盖前本地备份');
    }
  }, 3_500);

  // 3. 回到前台 / 恢复联网瞬间拉取
  lifecycleCleanup?.();
  if (typeof window !== 'undefined') {
    const onResumeOrOnline = () => {
      if (document.visibilityState === 'hidden') return;
      void checkAndPullIfRemoteChanged(userId, '切回前台同步覆盖前备份');
    };
    window.addEventListener('focus', onResumeOrOnline);
    window.addEventListener('online', onResumeOrOnline);
    window.addEventListener('terra:android-resume', onResumeOrOnline);
    document.addEventListener('visibilitychange', onResumeOrOnline);
    lifecycleCleanup = () => {
      window.removeEventListener('focus', onResumeOrOnline);
      window.removeEventListener('online', onResumeOrOnline);
      window.removeEventListener('terra:android-resume', onResumeOrOnline);
      document.removeEventListener('visibilitychange', onResumeOrOnline);
    };
  }
}

/**
 * 登录后启动统一多端实时云同步桥接：
 * - 始终无条件挂载自动上行监听，避免首次瞬态报错导致后续修改不再自动上传；
 * - 严格等待本地 Persist 水合与云端首次拉取后再放行自动上传，并在覆盖本地前自动留存历史回退点。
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

  // 无论首次网络是否波动，先挂载本地自动推送监听器
  ensureStoreAutoPushSubscriber();

  try {
    // 严格先等待本地 IndexedDB / LocalStorage 水合完成，再调用 setSyncStatus，避免未水合前触发 persist 写入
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
    const pulled = await pullFromSupabaseDirect(client, userId, localSnapshot);

    if (activeUserId !== userId) {
      return;
    }

    if (pulled.snapshot) {
      const remoteHash = computeSnapshotContentHash(pulled.snapshot);
      const localHash = computeSnapshotContentHash(localSnapshot);
      if (remoteHash !== localHash) {
        saveSyncBackup('登录载入云端存档前自动备份', localSnapshot);
      }

      lastSyncedContentHash = remoteHash;
      lastRemoteTimestamp = pulled.updatedAt ?? pulled.snapshot.lastSyncedAt;

      isApplyingRemoteToStore = true;
      useMockWorldStore.getState().hydrateFromSnapshot(pulled.snapshot);
      isApplyingRemoteToStore = false;

      useMockWorldStore.getState().setSyncStatus({
        syncState: 'synced',
        syncChannel: formatChannelStatus(pulled.channelLabel),
        syncError: null,
        lastSyncedAt: lastRemoteTimestamp,
      });
    } else {
      const pushed = await pushToSupabaseDirect(client, localSnapshot, userId);
      if (activeUserId !== userId) {
        return;
      }
      lastSyncedContentHash = computeSnapshotContentHash(
        useMockWorldStore.getState().extractSnapshot(),
      );
      lastRemoteTimestamp = pushed.syncIso;

      useMockWorldStore.getState().setSyncStatus({
        syncState: 'synced',
        syncChannel: formatChannelStatus(pushed.channelLabel),
        syncError: null,
        lastSyncedAt: pushed.syncIso,
      });
    }

    initialSyncReady = true;
    attachRealtimeAndPolling(client, userId);
    void startOptionalPowerSyncChannel(userId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[TerraCloudSync] Initial sync failed:', msg);
    // 允许后续手动重试或恢复联网后自动续传，绝不卡死在僵死状态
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

  // 先检查是否有尚未上传的本地改动；若无本地脏改动则主动拉取云端最新
  const snap = store.extractSnapshot();
  const localHash = computeSnapshotContentHash(snap);
  if (localHash !== lastSyncedContentHash) {
    await flushLocalPush(snap, uid);
    store.setBuildFeedback('已将本机最新修改同步至云端');
    return { ok: true, message: '已将本机最新修改同步至云端' };
  }

  const changed = await checkAndPullIfRemoteChanged(uid, '顶部刷新同步前自动备份');
  store.setBuildFeedback(changed ? '已从云端同步最新数据' : '当前已是云端最新数据');
  return { ok: true, message: changed ? '已从云端同步最新数据' : '当前已是云端最新数据' };
}

/** 手动将当前设备全部本地数据强制推送到云端（推送前自动备份旧云端版本） */
export async function forcePushCloudSync(
  userId: string,
): Promise<{ readonly ok: boolean; readonly message: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: 'Supabase 未配置' };
  }
  const snap = useMockWorldStore.getState().extractSnapshot();
  useMockWorldStore.getState().setSyncStatus({
    syncState: 'connecting',
    syncError: null,
  });
  try {
    // 推送前尝试备份现有云端版本，防止误点覆盖
    try {
      const prevCloud = await pullFromSupabaseDirect(client, userId, snap);
      if (
        prevCloud.snapshot &&
        computeSnapshotContentHash(prevCloud.snapshot) !== computeSnapshotContentHash(snap)
      ) {
        saveSyncBackup('手动上传覆盖前的云端版本', prevCloud.snapshot);
      }
    } catch {
      // 忽略读取旧云端异常
    }

    const res = await pushToSupabaseDirect(client, snap, userId);
    lastSyncedContentHash = computeSnapshotContentHash(
      useMockWorldStore.getState().extractSnapshot(),
    );
    lastRemoteTimestamp = res.syncIso;
    initialSyncReady = true;
    activeUserId = userId;
    ensureStoreAutoPushSubscriber();
    attachRealtimeAndPolling(client, userId);

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(res.channelLabel),
      syncError: null,
      lastSyncedAt: res.syncIso,
    });
    return {
      ok: true,
      message: `已将本机最新全部数据上传至云端（${res.channelLabel}），另一台设备数秒内自动同步！`,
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
  useMockWorldStore.getState().setSyncStatus({
    syncState: 'connecting',
    syncError: null,
  });
  try {
    const localBefore = useMockWorldStore.getState().extractSnapshot();
    const pulled = await pullFromSupabaseDirect(client, userId, localBefore);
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

    if (computeSnapshotContentHash(pulled.snapshot) !== computeSnapshotContentHash(localBefore)) {
      saveSyncBackup('手动拉取云端前的本机版本', localBefore);
    }

    lastSyncedContentHash = computeSnapshotContentHash(pulled.snapshot);
    lastRemoteTimestamp = pulled.updatedAt ?? new Date().toISOString();
    initialSyncReady = true;
    activeUserId = userId;
    isApplyingRemoteToStore = true;
    useMockWorldStore.getState().hydrateFromSnapshot(pulled.snapshot);
    isApplyingRemoteToStore = false;

    useMockWorldStore.getState().setSyncStatus({
      syncState: 'synced',
      syncChannel: formatChannelStatus(pulled.channelLabel),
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
  useMockWorldStore.getState().hydrateFromSnapshot(target.snapshot);
  isApplyingRemoteToStore = false;

  const uid = userId ?? activeUserId;
  if (uid) {
    const client = getSupabaseClient();
    if (client) {
      try {
        const res = await pushToSupabaseDirect(client, target.snapshot, uid);
        lastSyncedContentHash = computeSnapshotContentHash(target.snapshot);
        lastRemoteTimestamp = res.syncIso;
        useMockWorldStore.getState().setSyncStatus({
          syncState: 'synced',
          syncChannel: formatChannelStatus(res.channelLabel),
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
  lastRemoteTimestamp = null;
  pendingPushSnapshot = null;
  powerSyncAuthHint = null;

  if (pushDebounceTimer) {
    clearTimeout(pushDebounceTimer);
    pushDebounceTimer = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  lifecycleCleanup?.();
  lifecycleCleanup = null;

  const client = getSupabaseClient();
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
