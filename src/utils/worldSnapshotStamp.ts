import type { WorldSnapshot } from '@/types/world';

/** 将 ISO 时间字符串解析为毫秒纪元时间戳（非法值返回 0） */
export function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * 计算世界存档的「必要业务改动」指纹哈希：
 * - 完整覆盖所有真实业务改动（建筑增删移动/竣工/播种/成熟/收割/续种开关、居民增删/职业/经验/亲密/幸福度/余韵有无/照料农田指派、
 *   仓库与餐馆库存/供餐策略/牧场动物成年与可收获状态、大陆/章节/节点/赏金/排期/习惯/资源/博物馆/里程碑等）；
 * - 彻底排除高频被动后台计时字段（农田 0.85s 中间小数生长进度、工地 0.35s 中间小数施工进度、居民 20s 饥饿与余韵倒计时、
 *   牧场 20s 中间小数成长进度、易变 updatedAt 与专注态），防止闲置旧端因被动计时误推进时间戳或覆盖云端新存档！
 */
export function computeMeaningfulWorldHash(snapshot: WorldSnapshot): string {
  const { updatedAt: _ignoredHabitUpdatedAt, ...habitStateCore } = snapshot.habitState;
  void _ignoredHabitUpdatedAt;

  const normalizedBuildings = snapshot.buildings.map((b) => ({
    id: b.id,
    locationId: b.locationId,
    gridX: b.gridX,
    gridY: b.gridY,
    x: b.x,
    y: b.y,
    moduleType: b.moduleType,
    moduleCode: b.moduleCode,
    label: b.label,
    rotation: b.rotation,
    stackLevel: b.stackLevel,
    completed: b.constructionProgress === undefined || b.constructionProgress >= 100,
    projectStage: b.projectStage,
    projectTotalStages: b.projectTotalStages,
    projectStageFunded: b.projectStageFunded,
    plantedCropId: b.plantedCropId ?? null,
    cropRipe: (b.cropGrowth ?? 0) >= 100,
    autoReplant: Boolean(b.autoReplant),
    totalHarvests: b.totalHarvests ?? 0,
    customInscription: b.customInscription,
    monumentContinentId: b.monumentContinentId,
    isDeleted: b.isDeleted,
  }));

  const normalizedCitizens = (snapshot.citizens ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    role: c.role,
    outfit: c.outfit,
    profession: c.profession ?? 'novice',
    professionTier: c.professionTier ?? 1,
    homeX: c.homeX,
    homeY: c.homeY,
    exp: c.exp ?? 0,
    affinity: c.affinity ?? 0,
    focusSecondsTogether: c.focusSecondsTogether ?? 0,
    focusSessionsTogether: c.focusSessionsTogether ?? 0,
    happiness: c.happiness ?? 80,
    afterglowActive: (c.afterglowSeconds ?? 0) > 0,
    lastMealName: c.lastMealName ?? null,
    pastDepartureCount: c.pastDepartureCount ?? 0,
    assignedFarmId: c.assignedFarmId ?? null,
    assignedBuildId: c.assignedBuildId ?? null,
  }));

  const gs = snapshot.granaryState;
  const normalizedGranary = gs
    ? {
        items: gs.items ?? {},
        tavernMenu: gs.tavernMenu ?? {},
        tavernServingMode: gs.tavernServingMode ?? 'smart',
        pastureAnimals: (gs.pastureAnimals ?? []).map((a) => ({
          id: a.id,
          speciesId: a.speciesId,
          name: a.name,
          stage: a.stage,
          produceReady: a.produceProgress >= 100,
          produceCyclesDone: a.produceCyclesDone ?? 0,
          createdAt: a.createdAt,
        })),
        unlockedAgroIds: gs.unlockedAgroIds ?? [],
        fleetRationStacks: gs.fleetRationStacks,
        teaBuffExpiresAt: gs.teaBuffExpiresAt,
        battleRations: gs.battleRations,
        lastTeaPartyDate: gs.lastTeaPartyDate,
        totalGrainHarvested: gs.totalGrainHarvested,
        departedCitizensCount: gs.departedCitizensCount ?? 0,
        departedCitizens: gs.departedCitizens ?? [],
      }
    : null;

  return JSON.stringify({
    c: snapshot.continents,
    ch: snapshot.chapters,
    r: snapshot.ruins,
    n: snapshot.nodes,
    o: snapshot.obelisks,
    b: normalizedBuildings,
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
    ie: snapshot.inspirationExcerpts ?? [],
    so: snapshot.scheduleTaskOrder ?? {},
    ds: snapshot.dailyStatsByDate ?? {},
    la: snapshot.lastActiveDate ?? null,
    ld: snapshot.lastDailySummaryDate ?? null,
    oe: snapshot.lastObservatoryEchoDate ?? null,
    cc: snapshot.clearedContinents ?? [],
    cz: normalizedCitizens,
    sc: snapshot.studyCompanionId ?? null,
    gs: normalizedGranary,
    ai: snapshot.aiSettings ?? null,
    rc: snapshot.residentChatHistories ?? {},
    sr: snapshot.smartReminders ?? [],
  });
}

/**
 * 提取存档的「必要改动时间戳（毫秒纪元）」：
 * - 若显式存在 `worldEditedAtMs`（含 `0` 代表全新未改动的初始种子），严格采用该值；
 * - 仅对升级前尚无 `worldEditedAtMs` 的旧存档回退至 `habitState.updatedAt` 或远端 `updated_at`。
 */
export function getSnapshotEditedAtMs(
  snapshot: WorldSnapshot | null | undefined,
  fallbackIso?: string | null,
): number {
  if (!snapshot) return parseTimestampMs(fallbackIso);
  if (typeof snapshot.worldEditedAtMs === 'number' && Number.isFinite(snapshot.worldEditedAtMs)) {
    return Math.max(0, Math.round(snapshot.worldEditedAtMs));
  }
  return Math.max(
    parseTimestampMs(snapshot.habitState?.updatedAt),
    parseTimestampMs(snapshot.lastSyncedAt),
    parseTimestampMs(fallbackIso),
  );
}
