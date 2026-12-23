import type {
  BuildingModuleType,
  CitizenOutfit,
  CivilizationStyle,
  ClearedContinentRecord,
  HomelandBuilding,
  HomelandCitizen,
  HomelandGranaryState,
  ResourceInventory,
  UnlockedBlueprint,
} from '@/types/world';

export type BuildingFunctionKind =
  | 'museum'
  | 'observatory'
  | 'alchemy'
  | 'time_capsule'
  | 'blueprint_codex'
  | 'harbor_dock'
  | 'bounty_guild'
  | 'bounty_planner'
  | 'milestone_hall'
  | 'excerpt_pavilion'
  | 'aha_archive'
  | 'citizen_hall'
  | 'pioneer_academy'
  | 'granary'
  | 'pasture'
  | 'market'
  | 'kitchen'
  | 'tavern'
  | 'grand_project'
  | 'monument';

export type CivBlueprintTier = 'beacon' | 'city' | 'wonder' | 'monument';

/** 母港基础居民人口上限（未建造其他大陆城邦建筑前） */
export const BASE_POPULATION_CAP = 3;

/** 居民进食触发阈值：仅当无美食余韵且幸福度 ≤ 80 时才会前往「暖灯小馆」享用 1 份食物 */
export const CITIZEN_EAT_HAPPINESS_THRESHOLD = 80;
/** 居民自然心情巡检周期（秒）：每 240 秒（4 分钟）在线非专注时间检查一次并温和缓降 2 点 */
export const CITIZEN_HUNGER_CYCLE_SEC = 240;
/** 每溢出 1 点幸福度转化的「美食余韵 / 饱腹护盾」在线秒数（90 秒 = 1.5 分钟） */
export const HAPPINESS_OVERFLOW_AFTERGLOW_SEC_PER_POINT = 90;
/** 单名居民「美食余韵」最高可累积在线保护时长（5400 秒 = 90 分钟） */
export const MAX_CITIZEN_AFTERGLOW_SEC = 5400;
/** 触发「心满意足」正向加成的最低幸福度门槛（或处于美食余韵护盾中） */
export const CITIZEN_CONTENT_HAPPINESS_MIN = 90;
/** 「心满意足」状态对主城干活（施工/农田/全城牧场）效率加成 */
export const CITIZEN_CONTENT_WORK_MULTIPLIER = 1.2;
/** 「心满意足」状态对伴读伙伴专注经验与亲密值的加成 */
export const CITIZEN_CONTENT_COMPANION_MULTIPLIER = 1.15;

/** 判断居民是否处于「心满意足」正向增益态（幸福度 ≥ 90 或美食余韵生效中） */
export function isCitizenContent(
  citizen: Pick<HomelandCitizen, 'happiness' | 'afterglowSeconds'> | undefined,
): boolean {
  if (!citizen) return false;
  return (
    (citizen.afterglowSeconds ?? 0) > 0 ||
    (citizen.happiness ?? 80) >= CITIZEN_CONTENT_HAPPINESS_MIN
  );
}

/** 将美食余韵剩余在线秒数格式化为简洁中文标签 */
export function formatAfterglowDuration(seconds: number | undefined): string {
  const sec = Math.max(0, Math.round(seconds ?? 0));
  if (sec <= 0) return '';
  if (sec < 60) return `${sec}秒`;
  const mins = Math.ceil(sec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}小时${m}分` : `${h}小时`;
  }
  return `${mins}分钟`;
}

/** 招募 1 位新居民所需的资源消耗（方案 B：基础建设与人口仅消耗以太结晶） */
export const CITIZEN_RECRUIT_COST: Readonly<Partial<ResourceInventory>> = {
  aether: 35,
};

/**
 * 在「拓荒驿馆」请回因幸福度归零离开主城的昔日居民所需资源（显著高于普通招募）：
 * 基础 85 以太 + 20 星尘；已转职/大师职业及多次离开会额外提高礼聘开销，请回后完整保留经验、亲密值与职业。
 */
export function computeCitizenReinviteCost(
  citizen: Pick<HomelandCitizen, 'profession' | 'professionTier' | 'pastDepartureCount'>,
  departureCount?: number,
): Readonly<Partial<ResourceInventory>> {
  const prof = citizen.profession ?? 'novice';
  const tier = citizen.professionTier ?? 1;
  const times = Math.max(1, departureCount ?? citizen.pastDepartureCount ?? 1);
  const profAether = prof === 'novice' ? 0 : tier >= 2 ? 45 : 20;
  const profStardust = prof === 'novice' ? 0 : tier >= 2 ? 25 : 10;
  const repeatSurcharge = Math.max(0, times - 1);
  return {
    aether: 85 + profAether + repeatSurcharge * 25,
    stardust: 20 + profStardust + repeatSurcharge * 10,
  };
}

/** 道路/城墙连接段每单位长度像素（向上取整计费） */
export const LINK_SEGMENT_UNIT_PX = 56;

export interface GrandProjectStageDef {
  readonly title: string;
  readonly summary: string;
  readonly cost: Readonly<Partial<ResourceInventory>>;
}

export interface BuildingBlueprintDef {
  readonly moduleCode: string;
  readonly moduleType: BuildingModuleType;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly previewPath: string;
  readonly cost: Readonly<Partial<ResourceInventory>>;
  /** 道路/城墙每单位连接段长度（LINK_SEGMENT_UNIT_PX）的额外材料单价 */
  readonly linkUnitCost?: Readonly<Partial<ResourceInventory>>;
  /** 建造后为母港增加的居民人口上限（其他大陆城邦/文明建筑提供额外人口上限） */
  readonly populationCapBonus?: number;
  /** 是否启用 4/8 邻域位掩码自动拼接 */
  readonly autoTile?: 'road' | 'wall';
  /** 是否支持垂直堆叠多层 */
  readonly stackable?: boolean;
  /** 夜间模式下是否散发柔和光晕 */
  readonly emitsLight?: 'warm' | 'cyan' | 'emerald';
  /** 主城画布渲染线性缩放系数（同时按比例缩放宽高、阴影、光晕与命中范围，默认 1） */
  readonly visualScale?: number;
  /** 主城特殊交互功能类型 */
  readonly functionalKind?: BuildingFunctionKind;
  readonly functionBadge?: string;
  /** 若绑定文明风格，则需通过探索对应风格的大陆或通关大陆解锁 */
  readonly requiredCivStyle?: CivilizationStyle;
  /** 文明图纸阶位：灯塔(1层藏经阁) / 城邦(2层) / 奇观(3层) / 通关纪念碑(通关免费) */
  readonly civTier?: CivBlueprintTier;
  /** 进入掉落池所需的东方蓝图藏经阁最低层数（1~3；4层开启跨大陆全卷加成） */
  readonly requiredPavilionLevel?: number;
  /** 是否为大陆通关免费纪念碑 */
  readonly isMonument?: boolean;
  /** 是否必须放置在主岛海陆衔接处（海岸浅滩） */
  readonly requiresCoastline?: boolean;
  /** 是否为主岛预生成核心建筑（可移动，不可拆除） */
  readonly isPrebuiltCore?: boolean;
  /** 居民建造基础工期（秒）；未填则按建筑类型自动决定（道路/城墙/预生成核心瞬建） */
  readonly constructionDurationSec?: number;
  /** 是否为分阶段大型奇观工程（需逐阶段投入方案 B 资源并由居民施工） */
  readonly isGrandProject?: boolean;
  /** 分阶段大型工程各阶段定义（第 1 阶段在放置地基时同步注资） */
  readonly grandProjectStages?: readonly GrandProjectStageDef[];
  /** 是否为可种植与收割的农田地块 */
  readonly isFarmland?: boolean;
  /** 建成仓库后提供的初始物产总容量（每额外堆叠一层 +100 容量） */
  readonly granaryStorageBonus?: number;
  /** 建成牧场后提供的牲畜驯养容量 */
  readonly pastureCapacityBonus?: number;
}

const CIV_BEACON_BLUEPRINTS: readonly BuildingBlueprintDef[] = [
  {
    moduleCode: 'civ_clockwork_beacon',
    moduleType: 'light',
    label: '黄铜齿轮灯塔',
    shortLabel: '齿轮灯塔',
    description: '黄铜齿轮风大陆灯塔图纸：发条信号灯柱与蒸汽铜罩（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/clockwork-beacon.png',
    cost: { aether: 38, stardust: 24 },
    emitsLight: 'warm',
    visualScale: 1.05,
    requiredCivStyle: 'clockwork',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_arcane_beacon',
    moduleType: 'light',
    label: '秘法紫晶灯塔',
    shortLabel: '紫晶灯塔',
    description: '秘法浮空风大陆灯塔图纸：悬空紫晶与星纹灯柱（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/arcane-beacon.png',
    cost: { aether: 38, stardust: 28 },
    emitsLight: 'cyan',
    visualScale: 1.05,
    requiredCivStyle: 'arcane',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_oriental_beacon',
    moduleType: 'light',
    label: '东方琉璃灯楼',
    shortLabel: '琉璃灯楼',
    description: '东方古建筑风大陆灯塔图纸：朱柱飞檐与暖黄宫灯（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/oriental-beacon.png',
    cost: { aether: 38, stardust: 26 },
    emitsLight: 'warm',
    visualScale: 1.05,
    requiredCivStyle: 'oriental',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_cyber_beacon',
    moduleType: 'light',
    label: '赛博全息信标',
    shortLabel: '全息信标',
    description: '赛博电路风大陆灯塔图纸：霓虹光束阵列信号塔（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/cyber-beacon.png',
    cost: { aether: 42, stardust: 24 },
    emitsLight: 'cyan',
    visualScale: 1.05,
    requiredCivStyle: 'cyber',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_classical_beacon',
    moduleType: 'light',
    label: '古典大理石火炬台',
    shortLabel: '白石火炬',
    description: '古典大理石风大陆灯塔图纸：科林斯柱火盆与星火（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/classical-beacon.png',
    cost: { aether: 38, stardust: 24 },
    emitsLight: 'warm',
    visualScale: 1.05,
    requiredCivStyle: 'classical',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_abyssal_beacon',
    moduleType: 'light',
    label: '深渊荧光水母灯',
    shortLabel: '荧光潮灯',
    description: '深渊荧光风大陆灯塔图纸：深海珊瑚与青绿发光珠（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/abyssal-beacon.png',
    cost: { aether: 38, stardust: 28 },
    emitsLight: 'emerald',
    visualScale: 1.05,
    requiredCivStyle: 'abyssal',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_orbital_beacon',
    moduleType: 'light',
    label: '星环轨道信标塔',
    shortLabel: '轨道信标',
    description: '星环轨道风大陆灯塔图纸：微重力环与深空信标（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/orbital-beacon.png',
    cost: { aether: 44, stardust: 26 },
    emitsLight: 'cyan',
    visualScale: 1.05,
    requiredCivStyle: 'orbital',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
  {
    moduleCode: 'civ_nordic_beacon',
    moduleType: 'light',
    label: '北欧符文烽火台',
    shortLabel: '符文烽火',
    description: '北欧秘境巨石风大陆灯塔图纸：冰蓝卢恩石柱与暖火（藏经阁 ≥ 1 层可解锁）。',
    previewPath: '/assets/civs/nordic-beacon.png',
    cost: { aether: 36, stardust: 22 },
    emitsLight: 'cyan',
    visualScale: 1.05,
    requiredCivStyle: 'nordic',
    civTier: 'beacon',
    requiredPavilionLevel: 1,
  },
];

const CIV_CITY_BLUEPRINTS: readonly BuildingBlueprintDef[] = [
  {
    moduleCode: 'civ_clockwork_city',
    moduleType: 'structure',
    label: '黄铜齿轮钟楼城',
    shortLabel: '齿轮钟城',
    description: '黄铜齿轮风大陆城邦图纸：多层蒸汽钟楼与铜穹大厅（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/clockwork-city.png',
    cost: { aether: 62, stardust: 38 },
    emitsLight: 'warm',
    visualScale: 1.2,
    requiredCivStyle: 'clockwork',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_arcane_city',
    moduleType: 'structure',
    label: '秘法奥术学院',
    shortLabel: '奥术学院',
    description: '秘法浮空风大陆城邦图纸：浮石穹殿与星晶高塔（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/arcane-city.png',
    cost: { aether: 62, stardust: 44 },
    emitsLight: 'cyan',
    visualScale: 1.2,
    requiredCivStyle: 'arcane',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_oriental_city',
    moduleType: 'structure',
    label: '东方朱墙书院',
    shortLabel: '朱墙书院',
    description: '东方古建筑风大陆城邦图纸：重檐青瓦与庭院回廊（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/oriental-city.png',
    cost: { aether: 62, stardust: 40 },
    emitsLight: 'warm',
    visualScale: 1.2,
    requiredCivStyle: 'oriental',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_cyber_city',
    moduleType: 'structure',
    label: '赛博数据枢纽',
    shortLabel: '数据枢纽',
    description: '赛博电路风大陆城邦图纸：霓虹光幕与算力核心楼（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/cyber-city.png',
    cost: { aether: 68, stardust: 40 },
    emitsLight: 'cyan',
    visualScale: 1.2,
    requiredCivStyle: 'cyber',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_classical_city',
    moduleType: 'structure',
    label: '古典雅典柱廊殿',
    shortLabel: '柱廊圣殿',
    description: '古典大理石风大陆城邦图纸：白石三角山墙与露天剧场（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/classical-city.png',
    cost: { aether: 62, stardust: 40 },
    emitsLight: 'warm',
    visualScale: 1.2,
    requiredCivStyle: 'classical',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_abyssal_city',
    moduleType: 'structure',
    label: '深渊贝壳珊瑚宫',
    shortLabel: '珊瑚潮宫',
    description: '深渊荧光风大陆城邦图纸：珍珠贝壳穹顶与荧光海藻（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/abyssal-city.png',
    cost: { aether: 62, stardust: 44 },
    emitsLight: 'emerald',
    visualScale: 1.2,
    requiredCivStyle: 'abyssal',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_orbital_city',
    moduleType: 'structure',
    label: '星环居住穹顶',
    shortLabel: '轨道穹顶',
    description: '星环轨道风大陆城邦图纸：钛白生态舱与重力环港（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/orbital-city.png',
    cost: { aether: 70, stardust: 44 },
    emitsLight: 'cyan',
    visualScale: 1.2,
    requiredCivStyle: 'orbital',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
  {
    moduleCode: 'civ_nordic_city',
    moduleType: 'structure',
    label: '北欧巨木长厅',
    shortLabel: '巨木长厅',
    description: '北欧秘境巨石风大陆城邦图纸：原木雕花长屋与符文石基（藏经阁 ≥ 2 层可解锁）。',
    previewPath: '/assets/civs/nordic-city.png',
    cost: { aether: 58, stardust: 36 },
    emitsLight: 'warm',
    visualScale: 1.2,
    requiredCivStyle: 'nordic',
    civTier: 'city',
    requiredPavilionLevel: 2,
  },
];

const CIV_WONDER_BLUEPRINTS: readonly BuildingBlueprintDef[] = [
  {
    moduleCode: 'civ_clockwork_foundry',
    moduleType: 'wonder',
    label: '黄铜齿轮工坊',
    shortLabel: '齿轮工坊',
    description: '黄铜齿轮风大陆奇观图纸：精密齿轮穹顶与蒸汽锻炉（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/clockwork-wonder.png',
    cost: { aether: 85, stardust: 48 },
    emitsLight: 'warm',
    visualScale: 1.35,
    requiredCivStyle: 'clockwork',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_arcane_spire',
    moduleType: 'wonder',
    label: '秘法浮空星塔',
    shortLabel: '秘法星塔',
    description: '秘法浮空风大陆奇观图纸：悬浮紫晶与奥术星环尖塔（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/arcane-wonder.png',
    cost: { aether: 85, stardust: 60 },
    emitsLight: 'cyan',
    visualScale: 1.35,
    requiredCivStyle: 'arcane',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_oriental_sanctuary',
    moduleType: 'wonder',
    label: '东方飞檐星阁',
    shortLabel: '飞檐星阁',
    description: '东方古建筑风大陆奇观图纸：重檐琉璃高阁（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/oriental-wonder.png',
    cost: { aether: 85, stardust: 55 },
    emitsLight: 'warm',
    visualScale: 1.35,
    requiredCivStyle: 'oriental',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_cyber_matrix',
    moduleType: 'wonder',
    label: '赛博全息算力塔',
    shortLabel: '全息塔',
    description: '赛博电路风大陆奇观图纸：霓虹光路与全息星核方碑（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/cyber-wonder.png',
    cost: { aether: 92, stardust: 55 },
    emitsLight: 'cyan',
    visualScale: 1.35,
    requiredCivStyle: 'cyber',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_classical_pantheon',
    moduleType: 'wonder',
    label: '古典大理石学园',
    shortLabel: '大理石殿',
    description: '古典大理石风大陆奇观图纸：雪白柱廊与星辉神庙穹顶（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/classical-wonder.png',
    cost: { aether: 85, stardust: 55 },
    emitsLight: 'warm',
    visualScale: 1.35,
    requiredCivStyle: 'classical',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_abyssal_sanctum',
    moduleType: 'wonder',
    label: '深渊荧光潮汐亭',
    shortLabel: '荧光潮亭',
    description: '深渊荧光风大陆奇观图纸：深海发光珊瑚与幽蓝水母尖顶（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/abyssal-wonder.png',
    cost: { aether: 85, stardust: 60 },
    emitsLight: 'emerald',
    visualScale: 1.35,
    requiredCivStyle: 'abyssal',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_orbital_array',
    moduleType: 'wonder',
    label: '星环轨道观星站',
    shortLabel: '轨道星站',
    description: '星环轨道风大陆奇观图纸：环形重力盘与深空射电阵列（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/orbital-wonder.png',
    cost: { aether: 100, stardust: 62 },
    emitsLight: 'cyan',
    visualScale: 1.35,
    requiredCivStyle: 'orbital',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
  {
    moduleCode: 'civ_nordic_megalith',
    moduleType: 'wonder',
    label: '北欧符文巨石阵',
    shortLabel: '符文石阵',
    description: '北欧秘境巨石风大陆奇观图纸：铭刻微光卢恩符文的极北圣石（藏经阁 ≥ 3 层可解锁）。',
    previewPath: '/assets/civs/nordic-wonder.png',
    cost: { aether: 80, stardust: 48 },
    emitsLight: 'cyan',
    visualScale: 1.35,
    requiredCivStyle: 'nordic',
    civTier: 'wonder',
    requiredPavilionLevel: 3,
  },
];

export const CONTINENT_MONUMENT_BLUEPRINTS: readonly BuildingBlueprintDef[] = [
  {
    moduleCode: 'monument_clockwork',
    moduleType: 'wonder',
    label: '黄铜齿轮通关纪念碑',
    shortLabel: '齿轮纪念碑',
    description: '【通关免费纪念碑】通关任意黄铜齿轮风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/clockwork-monument.png',
    cost: {},
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'clockwork',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_arcane',
    moduleType: 'wonder',
    label: '秘法紫晶通关纪念碑',
    shortLabel: '秘法纪念碑',
    description: '【通关免费纪念碑】通关任意秘法浮空风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/arcane-monument.png',
    cost: {},
    emitsLight: 'cyan',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'arcane',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_oriental',
    moduleType: 'wonder',
    label: '东方琉璃御碑亭',
    shortLabel: '东方纪念碑',
    description: '【通关免费纪念碑】通关任意东方古建筑风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/oriental-monument.png',
    cost: {},
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'oriental',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_cyber',
    moduleType: 'wonder',
    label: '赛博全息纪元方碑',
    shortLabel: '赛博纪念碑',
    description: '【通关免费纪念碑】通关任意赛博电路风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/cyber-monument.png',
    cost: {},
    emitsLight: 'cyan',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'cyber',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_classical',
    moduleType: 'wonder',
    label: '古典大理石凯旋门',
    shortLabel: '古典凯旋门',
    description: '【通关免费纪念碑】通关任意古典大理石风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/classical-monument.png',
    cost: {},
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'classical',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_abyssal',
    moduleType: 'wonder',
    label: '深渊潮汐圣碑',
    shortLabel: '深渊纪念碑',
    description: '【通关免费纪念碑】通关任意深渊荧光风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/abyssal-monument.png',
    cost: {},
    emitsLight: 'emerald',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'abyssal',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_orbital',
    moduleType: 'wonder',
    label: '星环星轨纪念碑',
    shortLabel: '轨道纪念碑',
    description: '【通关免费纪念碑】通关任意星环轨道风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/orbital-monument.png',
    cost: {},
    emitsLight: 'cyan',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'orbital',
    civTier: 'monument',
    isMonument: true,
  },
  {
    moduleCode: 'monument_nordic',
    moduleType: 'wonder',
    label: '北欧卢恩巨石纪念碑',
    shortLabel: '北欧纪念碑',
    description: '【通关免费纪念碑】通关任意北欧秘境巨石风大陆解锁，无需消耗材料，点击铭刻通关日期与荣耀！',
    previewPath: '/assets/civs/nordic-monument.png',
    cost: {},
    emitsLight: 'cyan',
    visualScale: 1.35,
    functionalKind: 'monument',
    functionBadge: '大陆通关纪念碑 · 免费建造',
    requiredCivStyle: 'nordic',
    civTier: 'monument',
    isMonument: true,
  },
];

/**
 * Homeland 模块化沙盒建造图鉴（基础构件 + 六大特殊功能建筑 + 主岛新奇建筑 + 24 张文明图纸 + 8 座通关免费纪念碑）
 */
export const BUILDING_CATALOG: readonly BuildingBlueprintDef[] = [
  // ==================== 基础道路与城墙 ====================
  {
    moduleCode: 'road_dirt_path',
    moduleType: 'road',
    label: '黄土小径',
    shortLabel: '黄土小径',
    description: '温暖的黄土泥路小径，边缘与草地自然羽化过渡；支持链式铺设，连接段按长度计费。',
    previewPath: '/assets/sprites/build-dirt-path.png',
    cost: { aether: 6 },
    linkUnitCost: { aether: 4 },
    autoTile: 'road',
  },
  {
    moduleCode: 'road_glow_stone',
    moduleType: 'road',
    label: '发光石板路',
    shortLabel: '石板路',
    description: '手绘石板路径，支持链式连接（连接段按长度计费），夜晚透出柔和以太微光。',
    previewPath: '/assets/sprites/build-road.png',
    cost: { aether: 15 },
    linkUnitCost: { aether: 8 },
    autoTile: 'road',
    emitsLight: 'cyan',
  },
  {
    moduleCode: 'road_floating_rail',
    moduleType: 'road',
    label: '悬浮光轨',
    shortLabel: '浮光轨',
    description: '高阶以太光轨路径，支持链式连通（连接段按长度计费），夜晚流淌柔和星芒。',
    previewPath: '/assets/sprites/build-rail.png',
    cost: { aether: 25, stardust: 12 },
    linkUnitCost: { aether: 12, stardust: 6 },
    autoTile: 'road',
    emitsLight: 'cyan',
  },
  {
    moduleCode: 'wall_obsidian',
    moduleType: 'wall',
    label: '黑曜石城墙',
    shortLabel: '黑曜墙',
    description: '将专注格挡的黑曜石筑成连贯防线，连接段按长度计费，支持单段拆除并全额返还。',
    previewPath: '/assets/sprites/build-wall.png',
    cost: { obsidian: 18 },
    linkUnitCost: { obsidian: 10 },
    autoTile: 'wall',
  },

  // ==================== 核心功能与大工程建筑 ====================
  {
    moduleCode: 'wonder_pioneer_academy',
    moduleType: 'wonder',
    label: '拓荒学院',
    shortLabel: '拓荒学院',
    description: '【居民职业学府】低门槛开放建造！居民通过伴读积累经验，可在学院中消耗经验转职为营造工匠、拓荒农夫、守夜卫士或星辉学者，并晋升大师阶位。',
    previewPath: '/assets/sprites/build-pioneer-academy.png',
    cost: { aether: 20 },
    emitsLight: 'warm',
    visualScale: 1.36,
    functionalKind: 'pioneer_academy',
    functionBadge: '职业研修 · 经验转职晋升',
    constructionDurationSec: 18,
  },
  {
    moduleCode: 'wonder_granary',
    moduleType: 'wonder',
    label: '丰饶物产库',
    shortLabel: '物产库',
    description: '【分类物产仓库】分类储存种子、作物、畜牧产物与高级料理！未建成物产库前，收割作物与收集畜产均无法入仓。可垂直堆叠至 4 层扩容，并支持制作干粮、热茶与军粮。',
    previewPath: '/assets/sprites/build-granary.png',
    cost: { aether: 28 },
    stackable: true,
    emitsLight: 'warm',
    visualScale: 1.32,
    functionalKind: 'granary',
    functionBadge: '物产仓库 · 种子/作物/畜产/料理',
    constructionDurationSec: 18,
    granaryStorageBonus: 120,
  },
  {
    moduleCode: 'wonder_market',
    moduleType: 'wonder',
    label: '拓荒集市',
    shortLabel: '拓荒集市',
    description: '【农牧交易市场】用以太结晶购买各类作物种子（存入物产库）与幼年牲畜（直接送入牧场），亦可出售多余作物、畜牧产物与料理换取以太！',
    previewPath: '/assets/sprites/build-market.png',
    cost: { aether: 26 },
    emitsLight: 'warm',
    visualScale: 1.34,
    functionalKind: 'market',
    functionBadge: '种子与幼畜交易 · 出售物产',
    constructionDurationSec: 16,
  },
  {
    moduleCode: 'wonder_pasture',
    moduleType: 'wonder',
    label: '星辉牧场',
    shortLabel: '星辉牧场',
    description: '【畜牧驯养与繁殖】安置集市购入的幼年牲畜（每座可容纳 6 只），随时间与专注长大后定期产出蛋、奶、云绒、星露蜜与黑松露，成年同种成对还可繁殖新幼崽！',
    previewPath: '/assets/sprites/build-pasture.png',
    cost: { aether: 32 },
    emitsLight: 'warm',
    visualScale: 1.38,
    functionalKind: 'pasture',
    functionBadge: '驯养牲畜 · 收获畜产与繁殖',
    constructionDurationSec: 18,
    pastureCapacityBonus: 6,
  },
  {
    moduleCode: 'wonder_kitchen',
    moduleType: 'wonder',
    label: '星火厨房',
    shortLabel: '星火厨房',
    description: '【高级料理工坊】将初级农田作物与畜牧产物烹调为金穗软包、蛋奶卷、蜂蜜松饼、松露盛宴等高阶美食并存入物产库，高级配方可经由远航或宝箱解锁！',
    previewPath: '/assets/sprites/build-kitchen.png',
    cost: { aether: 30, stardust: 10 },
    emitsLight: 'warm',
    visualScale: 1.32,
    functionalKind: 'kitchen',
    functionBadge: '料理合成 · 高阶食谱工坊',
    constructionDurationSec: 18,
  },
  {
    moduleCode: 'wonder_tavern',
    moduleType: 'wonder',
    label: '暖灯小馆',
    shortLabel: '暖灯小馆',
    description: '【居民餐馆与幸福中心】将物产库中的料理摆上餐台供居民享用！品尝高阶美食大幅提升居民幸福度；若长期吃不到食物幸福度将缓慢下降，归零后居民会离开主城。',
    previewPath: '/assets/sprites/build-tavern.png',
    cost: { aether: 34, stardust: 12 },
    emitsLight: 'warm',
    visualScale: 1.36,
    functionalKind: 'tavern',
    functionBadge: '居民餐馆 · 供餐与幸福度管理',
    constructionDurationSec: 18,
  },
  {
    moduleCode: 'wonder_grand_clocktower',
    moduleType: 'wonder',
    label: '星辉大钟楼',
    shortLabel: '星辉钟楼',
    description: '【6 阶段大型奇观工程】俯瞰整座主岛的永恒地标！分 6 个建造阶段逐步投入以太、黑曜石与灵感星尘，并指挥营造工匠亲手敲打脚手架将它一砖一瓦建成！',
    previewPath: '/assets/sprites/build-grand-clocktower.png',
    cost: { aether: 25, obsidian: 15 },
    emitsLight: 'cyan',
    visualScale: 1.58,
    functionalKind: 'grand_project',
    functionBadge: '6 阶段大型奇观 · 分期筑造',
    constructionDurationSec: 22,
    isGrandProject: true,
    grandProjectStages: [
      {
        title: '黑曜基座奠基',
        summary: '铺设防震黑曜石基台与主城中心定位桩。',
        cost: { aether: 25, obsidian: 15 },
      },
      {
        title: '以太主塔立柱',
        summary: '以专注凝结的以太结晶竖起主钟楼承重石柱。',
        cost: { aether: 60 },
      },
      {
        title: '磐石抗风扶壁',
        summary: '加固黑曜石外扶壁与螺旋攀登阶梯。',
        cost: { aether: 40, obsidian: 30 },
      },
      {
        title: '星尘齿轮机芯',
        summary: '装填精密黄铜钟摆与流淌星辉的灵感齿盘。',
        cost: { aether: 50, stardust: 35 },
      },
      {
        title: '穹顶星象浑仪',
        summary: '悬装天体运行铜环与深空星图玻璃穹顶。',
        cost: { stardust: 55, obsidian: 35 },
      },
      {
        title: '星辉鸣钟竣工',
        summary: '点亮塔尖永恒星灯，为主岛奏响拓荒鸣钟！',
        cost: { aether: 80, stardust: 65, obsidian: 45 },
      },
    ],
  },
  {
    moduleCode: 'wonder_citizen_hall',
    moduleType: 'wonder',
    label: '拓荒驿馆',
    shortLabel: '拓荒驿馆',
    description: '【居民中心】消耗以太结晶招募在主岛生活并可随时 RTS 指派的居民！建造其他大陆城邦/文明建筑可进一步提升人口上限。',
    previewPath: '/assets/sprites/build-citizen-hall.png',
    cost: { aether: 55 },
    emitsLight: 'warm',
    visualScale: 1.32,
    functionalKind: 'citizen_hall',
    functionBadge: '居民招募 · 人口上限管理',
    constructionDurationSec: 22,
  },
  {
    moduleCode: 'wonder_harbor_dock',
    moduleType: 'wonder',
    label: '星海船坞',
    shortLabel: '星海船坞',
    description: '【习惯航海志】预生成海港建筑，可移至主岛任意海陆衔接处（探索者帆船自动跟随），点击查阅每日习惯完成记录！',
    previewPath: '/assets/sprites/build-harbor-dock.png',
    cost: {},
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'harbor_dock',
    functionBadge: '习惯完成志 · 帆船母港',
    requiresCoastline: true,
    isPrebuiltCore: true,
  },
  {
    moduleCode: 'wonder_bounty_guild',
    moduleType: 'wonder',
    label: '悬赏公会',
    shortLabel: '悬赏公会',
    description: '【全类型赏金中心】预生成核心建筑，可自由移动（不可拆除），点击创建与管理章节作业、通用作业及多节点复习/学习/预习计划！',
    previewPath: '/assets/sprites/build-bounty-guild.png',
    cost: {},
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'bounty_guild',
    functionBadge: '多类赏金发布与追踪',
    isPrebuiltCore: true,
  },
  {
    moduleCode: 'wonder_bounty_planner',
    moduleType: 'wonder',
    label: '星历日程司',
    shortLabel: '日程司',
    description: '【全任务多日排期中心】预生成核心建筑，可自由移动（不可拆除），支持对赏金任务及任意城邦、灯塔、奇观进行多日排期；当日未完成自动顺延至次日！',
    previewPath: '/assets/sprites/build-bounty-planner.png',
    cost: {},
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'bounty_planner',
    functionBadge: '全任务多日排期 · 顺延总览',
    isPrebuiltCore: true,
  },
  {
    moduleCode: 'wonder_museum',
    moduleType: 'wonder',
    label: '拓荒博物院',
    shortLabel: '博物院',
    description: '【博物馆】分展区珍藏各大陆宝箱文物、帆船远航奇物，并支持上传个人实拍照片！',
    previewPath: '/assets/civs/classical-city.png',
    cost: { aether: 100, stardust: 65 },
    emitsLight: 'warm',
    visualScale: 2,
    functionalKind: 'museum',
    functionBadge: '博物馆 · 展区与摄影',
    constructionDurationSec: 28,
  },
  {
    moduleCode: 'wonder_milestone_hall',
    moduleType: 'wonder',
    label: '荣光纪念厅',
    shortLabel: '荣光纪念厅',
    description: '【成就与重要时刻】铭刻你感到自豪、有成就感或值得珍藏的人生高光时刻，支持图文珍藏、置顶与随时重温！',
    previewPath: '/assets/sprites/build-milestone-hall.png',
    cost: { aether: 75, stardust: 45 },
    emitsLight: 'warm',
    visualScale: 1.35,
    functionalKind: 'milestone_hall',
    functionBadge: '成就感与重要时刻档案',
    constructionDurationSec: 24,
  },
  {
    moduleCode: 'wonder_excerpt_pavilion',
    moduleType: 'wonder',
    label: '拾光摘录阁',
    shortLabel: '拾光摘录阁',
    description: '【灵感片段摘抄】收集书籍、文章、播客与课堂中令你深受启发的句子，支持出处标签、个人批注、随机拾光与让居民共读！',
    previewPath: '/assets/sprites/build-excerpt-pavilion.png',
    cost: { aether: 45, stardust: 25 },
    emitsLight: 'warm',
    visualScale: 1.32,
    functionalKind: 'excerpt_pavilion',
    functionBadge: '灵感摘抄 · 书摘与感悟阁楼',
    constructionDurationSec: 16,
  },
  {
    moduleCode: 'wonder_aha_archive',
    moduleType: 'wonder',
    label: '顿悟档案馆',
    shortLabel: '顿悟档案馆',
    description: '【全宇宙 Aha 笔记总览】支持按时间线或按「大陆 + 城邦/灯塔」双视图集中查阅全部顿悟碎片，支持搜索、定位与居民共读！',
    previewPath: '/assets/sprites/build-aha-archive.png',
    cost: { aether: 50, stardust: 30 },
    emitsLight: 'cyan',
    visualScale: 1.34,
    functionalKind: 'aha_archive',
    functionBadge: '全宇宙 Aha 顿悟按时间 / 大陆城邦归档',
    constructionDurationSec: 18,
  },
  {
    moduleCode: 'wonder_observatory',
    moduleType: 'wonder',
    label: '星穹观象台',
    shortLabel: '观象台',
    description: '【拓荒编年史】深度总览全宇宙探索统计、各大陆进度、习惯热力与每日随机顿悟记忆回响！',
    previewPath: '/assets/sprites/build-wonder.png',
    cost: { aether: 90, stardust: 55 },
    emitsLight: 'warm',
    visualScale: 1.5,
    functionalKind: 'observatory',
    functionBadge: '拓荒编年史 · 顿悟回响',
    constructionDurationSec: 26,
  },
  {
    moduleCode: 'structure_oriental_pavilion',
    moduleType: 'structure',
    label: '东方蓝图藏经阁',
    shortLabel: '藏经阁',
    description: '【文明图鉴】可叠建 1～4 层且多座层数累加！全岛藏经阁总层数越高，解锁的文明图纸越多（1层灯塔 / 2层城邦 / 3层奇观 / 4层全卷加成）。',
    previewPath: '/assets/sprites/build-pavilion.png',
    cost: { aether: 55, stardust: 36 },
    stackable: true,
    emitsLight: 'warm',
    functionalKind: 'blueprint_codex',
    functionBadge: '藏经阁 · 全岛层数累加解锁全套图纸',
  },
  {
    moduleCode: 'structure_scholar_cabin',
    moduleType: 'structure',
    label: '学者时光邮局',
    shortLabel: '时光屋',
    description: '【时光胶囊】支持垂直堆叠的暖木书斋，可封存写给未来某一天的火漆时光信件。',
    previewPath: '/assets/sprites/build-cabin.png',
    cost: { aether: 45, stardust: 24 },
    stackable: true,
    emitsLight: 'warm',
    functionalKind: 'time_capsule',
    functionBadge: '时光胶囊信箱',
  },
  {
    moduleCode: 'structure_glass_greenhouse',
    moduleType: 'structure',
    label: '以太炼金温室',
    shortLabel: '炼金舱',
    description: '【资源转化】支持垂直堆叠且多座温室层数累加！全岛总层数越高（1~4层+），三源材料转化效率越高！',
    previewPath: '/assets/sprites/build-structure.png',
    cost: { aether: 55, stardust: 30 },
    stackable: true,
    emitsLight: 'emerald',
    functionalKind: 'alchemy',
    functionBadge: '资源互换工坊 · 全岛层数累加增效',
  },

  // ==================== 主岛新奇特色建筑（想象力扩展） ====================
  {
    moduleCode: 'structure_star_wheat_field',
    moduleType: 'structure',
    label: '拓荒农田',
    shortLabel: '拓荒农田',
    description: '【可播种耕地】竣工后需从「拓荒集市」购买种子并点击农田播种（不播种不会生长）！播种后随时间与专注星光成熟，由居民或农夫收割存入「丰饶物产库」。',
    previewPath: '/assets/sprites/build-star-wheat-field.png',
    cost: { aether: 18 },
    emitsLight: 'warm',
    visualScale: 1.24,
    constructionDurationSec: 12,
    isFarmland: true,
  },
  {
    moduleCode: 'structure_windmill_mill',
    moduleType: 'structure',
    label: '星风磨坊工坊',
    shortLabel: '风车工坊',
    description: '绘本风石木风车工坊，白帆随海风轻转，为主岛田园增添鲜活生机。',
    previewPath: '/assets/sprites/build-windmill.png',
    cost: { aether: 50, stardust: 28 },
    emitsLight: 'warm',
    visualScale: 1.22,
  },
  {
    moduleCode: 'structure_balloon_mooring',
    moduleType: 'structure',
    label: '热气球系泊塔',
    shortLabel: '热气球塔',
    description: '木石黄铜系泊高台与晴空蓝金热气球，象征随时可以再次起航的好奇心。',
    previewPath: '/assets/sprites/build-balloon-tower.png',
    cost: { aether: 65, stardust: 40 },
    emitsLight: 'warm',
    visualScale: 1.28,
  },
  {
    moduleCode: 'structure_treehouse_study',
    moduleType: 'structure',
    label: '林间树屋书斋',
    shortLabel: '树屋书斋',
    description: '栖息于百年古橡树冠中的秘密木屋书房，挂着一盏永不熄灭的温暖提灯。',
    previewPath: '/assets/sprites/build-treehouse.png',
    cost: { aether: 58, stardust: 38 },
    emitsLight: 'warm',
    visualScale: 1.28,
  },

  // ==================== 景观植被与光源 ====================
  {
    moduleCode: 'nature_luminous_willow',
    moduleType: 'nature',
    label: '荧光柳树',
    shortLabel: '荧光柳',
    description: '垂枝散发淡青萤光的奇幻植被，夜间点亮母港林间微光。',
    previewPath: '/assets/sprites/build-nature.png',
    cost: { aether: 24, stardust: 18 },
    emitsLight: 'emerald',
  },
  {
    moduleCode: 'nature_sakura_arbor',
    moduleType: 'nature',
    label: '樱花花架亭',
    shortLabel: '樱花亭',
    description: '爬满繁茂落樱的曲线木花架，檐下悬挂两盏暖橙纸灯笼，适合点缀海湾小径。',
    previewPath: '/assets/sprites/build-sakura-arbor.png',
    cost: { aether: 35, stardust: 28 },
    emitsLight: 'warm',
    visualScale: 1.15,
  },
  {
    moduleCode: 'nature_starlight_fountain',
    moduleType: 'nature',
    label: '星泉许愿池',
    shortLabel: '星泉池',
    description: '雕花砂岩圆池盛满发光以太碧泉，中央矗立黄铜浑天星仪。',
    previewPath: '/assets/sprites/build-fountain.png',
    cost: { aether: 45, stardust: 32 },
    emitsLight: 'cyan',
    visualScale: 1.12,
  },
  {
    moduleCode: 'nature_sundial_plaza',
    moduleType: 'nature',
    label: '日晷花园广场',
    shortLabel: '日晷广场',
    description: '八角手绘石砖与古铜天文日晷，角落丛生野花，镌刻流逝的专注时光。',
    previewPath: '/assets/sprites/build-sundial.png',
    cost: { aether: 36, stardust: 24, obsidian: 12 },
    visualScale: 1.12,
  },
  {
    moduleCode: 'light_firefly_lantern',
    moduleType: 'light',
    label: '萤火虫石灯笼',
    shortLabel: '石灯笼',
    description: '苔藓石灯笼与飞舞流萤，夜间散发大片柔和琥珀光晕。',
    previewPath: '/assets/sprites/build-light.png',
    cost: { aether: 18, stardust: 15 },
    emitsLight: 'warm',
    visualScale: 0.5,
  },
  {
    moduleCode: 'light_hearth_camp',
    moduleType: 'light',
    label: '篝火露营地',
    shortLabel: '露营篝火',
    description: '温暖的帆布探险帐篷、噼啪作响的石圈篝火与黄铜水壶，守护每个夜晚。',
    previewPath: '/assets/sprites/build-hearth-camp.png',
    cost: { aether: 30, stardust: 20 },
    emitsLight: 'warm',
    visualScale: 1.1,
  },

  // ==================== 八大文明 × 三类建筑图纸（24 张，随藏经阁高度分阶解锁） ====================
  ...CIV_BEACON_BLUEPRINTS,
  ...CIV_CITY_BLUEPRINTS,
  ...CIV_WONDER_BLUEPRINTS,

  // ==================== 八大文明大陆通关免费纪念碑（8 座） ====================
  ...CONTINENT_MONUMENT_BLUEPRINTS,
];

/** 24 张可通过探索大陆与远航解锁的文明建筑图纸（灯塔/城邦/奇观） */
export const CIVILIZATION_BLUEPRINTS: readonly BuildingBlueprintDef[] =
  BUILDING_CATALOG.filter((item) => Boolean(item.requiredCivStyle) && !item.isMonument);

/** 全部 32 张文明关联建筑（含 24 张文明图纸 + 8 座通关纪念碑） */
export const ALL_CIV_AND_MONUMENT_BLUEPRINTS: readonly BuildingBlueprintDef[] =
  BUILDING_CATALOG.filter((item) => Boolean(item.requiredCivStyle));

export function getBlueprintDef(moduleCode: string): BuildingBlueprintDef | undefined {
  return BUILDING_CATALOG.find((item) => item.moduleCode === moduleCode);
}

/** 获取指定建筑在主城画布上的线性缩放系数（默认 1） */
export function getBuildingVisualScale(moduleCode: string): number {
  return getBlueprintDef(moduleCode)?.visualScale ?? 1;
}

/** 获取建筑默认施工基础时长（秒）；瞬建类型返回 0 */
export function getDefaultConstructionDurationSec(def: BuildingBlueprintDef | undefined): number {
  if (!def) return 0;
  if (def.isPrebuiltCore || def.isMonument) return 0;
  if (def.moduleType === 'road' || def.moduleType === 'wall') return 0;
  if (typeof def.constructionDurationSec === 'number') {
    return Math.max(0, def.constructionDurationSec);
  }
  if (def.moduleType === 'wonder') return 26;
  if (def.moduleType === 'structure') return 20;
  return 15;
}

/** 判断某座建筑当前是否处于可施工工地状态（居民可前往敲打推进进度） */
export function isBuildingActiveConstructionSite(b: HomelandBuilding): boolean {
  if (b.isDeleted || b.locationId !== 'homeland') return false;
  const def = getBlueprintDef(b.moduleCode);
  if (def?.isGrandProject) {
    const total = b.projectTotalStages ?? def.grandProjectStages?.length ?? 6;
    const stage = b.projectStage ?? 0;
    if (stage >= total) return false;
    return b.projectStageFunded !== false && (b.constructionProgress ?? 100) < 100;
  }
  return typeof b.constructionProgress === 'number' && b.constructionProgress < 100;
}

/** 判断某座大型工程是否处于“等待投入下一阶段资源”状态 */
export function isGrandProjectAwaitingFunding(b: HomelandBuilding): boolean {
  if (b.isDeleted || b.locationId !== 'homeland') return false;
  const def = getBlueprintDef(b.moduleCode);
  if (!def?.isGrandProject) return false;
  const total = b.projectTotalStages ?? def.grandProjectStages?.length ?? 6;
  const stage = b.projectStage ?? 0;
  return stage < total && b.projectStageFunded === false;
}

/** 判断某座建筑是否已完全竣工 */
export function isBuildingCompleted(b: HomelandBuilding): boolean {
  const def = getBlueprintDef(b.moduleCode);
  if (def?.isGrandProject) {
    const total = b.projectTotalStages ?? def.grandProjectStages?.length ?? 6;
    return (b.projectStage ?? 0) >= total;
  }
  return (b.constructionProgress ?? 100) >= 100;
}

/** 判断某座建筑是否为可耕作农田地块 */
export function isFarmlandBuilding(b: HomelandBuilding): boolean {
  return Boolean(getBlueprintDef(b.moduleCode)?.isFarmland);
}

/** 判断某块农田是否已竣工且已播种、成熟待收割 */
export function isFarmlandRipe(b: HomelandBuilding): boolean {
  if (b.isDeleted || b.locationId !== 'homeland') return false;
  return (
    isFarmlandBuilding(b) &&
    isBuildingCompleted(b) &&
    Boolean(b.plantedCropId) &&
    (b.cropGrowth ?? 0) >= 100
  );
}

/** 判断某块农田是否已竣工、已播种且正在生长中（未播种不会生长） */
export function isFarmlandGrowing(b: HomelandBuilding): boolean {
  if (b.isDeleted || b.locationId !== 'homeland') return false;
  return (
    isFarmlandBuilding(b) &&
    isBuildingCompleted(b) &&
    Boolean(b.plantedCropId) &&
    (b.cropGrowth ?? 0) < 100
  );
}

/** 判断某块农田是否已竣工但尚未播种（休耕状态） */
export function isFarmlandFallow(b: HomelandBuilding): boolean {
  if (b.isDeleted || b.locationId !== 'homeland') return false;
  return isFarmlandBuilding(b) && isBuildingCompleted(b) && !b.plantedCropId;
}

/** 计算主岛当前所有已竣工「星辉牧场」提供的总牲畜容纳上限 */
export function computeHomelandPastureCapacity(buildings: readonly HomelandBuilding[]): number {
  let cap = 0;
  for (const b of buildings) {
    if (b.isDeleted || b.locationId !== 'homeland') continue;
    if (!isBuildingCompleted(b)) continue;
    const def = getBlueprintDef(b.moduleCode);
    if (def?.pastureCapacityBonus) {
      cap += def.pastureCapacityBonus;
    }
  }
  return cap;
}

/** 判断主岛是否已建成至少一座「暖灯小馆（餐馆）」 */
export function hasBuiltTavern(buildings: readonly HomelandBuilding[]): boolean {
  return buildings.some(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.moduleCode === 'wonder_tavern' &&
      isBuildingCompleted(b),
  );
}

/** 计算主岛当前所有已竣工「星麦谷仓」提供的总存粮上限（未建成任何谷仓时严格为 0） */
export function computeHomelandGrainCapacity(buildings: readonly HomelandBuilding[]): number {
  let capacity = 0;
  for (const b of buildings) {
    if (b.isDeleted || b.locationId !== 'homeland') continue;
    if (!isBuildingCompleted(b)) continue;
    const def = getBlueprintDef(b.moduleCode);
    if (def?.granaryStorageBonus) {
      const extraFloors = Math.max(0, (b.stackLevel ?? 1) - 1);
      capacity += def.granaryStorageBonus + extraFloors * 100;
    }
  }
  return capacity;
}

/** 判断主岛是否已建成至少一座「星麦谷仓」 */
export function hasBuiltGranary(buildings: readonly HomelandBuilding[]): boolean {
  return computeHomelandGrainCapacity(buildings) > 0;
}

/** 判断全岛「工匠热茶」鼓舞当前是否处于生效期 */
export function isTeaBuffActive(granaryState: HomelandGranaryState | undefined): boolean {
  if (!granaryState?.teaBuffExpiresAt) return false;
  return new Date(granaryState.teaBuffExpiresAt).getTime() > Date.now();
}

/** 获取主岛所有「东方蓝图藏经阁」的累计堆叠总层数（多座藏经阁层数之和，共同解锁更高阶图纸与掉率加成） */
export function getMaxPavilionLevel(buildings: readonly HomelandBuilding[]): number {
  let totalLvl = 0;
  for (const b of buildings) {
    if (!b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'structure_oriental_pavilion') {
      totalLvl += Math.max(1, b.stackLevel);
    }
  }
  return totalLvl;
}

/** 获取主岛所有「以太炼金温室」的累计堆叠总层数（多座温室层数之和共同提升三源材料转化率） */
export function getTotalGreenhouseLevel(buildings: readonly HomelandBuilding[]): number {
  let totalLvl = 0;
  for (const b of buildings) {
    if (!b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'structure_glass_greenhouse') {
      totalLvl += Math.max(1, b.stackLevel);
    }
  }
  return totalLvl;
}

/** 根据当前藏经阁层数，返回可掉落的文明图纸阶位上限（0~1层=灯塔，2层=灯塔+城邦，3~4层=灯塔+城邦+奇观） */
export function getPavilionUnlockTier(pavilionLevel: number): number {
  return Math.max(1, Math.min(4, pavilionLevel));
}

/** 获取某文明风格在当前藏经阁层数下，可参与掉落的全部文明图纸列表（按灯塔 → 城邦 → 奇观顺序） */
export function getCivBlueprintsForStyle(
  style: CivilizationStyle,
  maxPavilionTier: number = 3,
): readonly BuildingBlueprintDef[] {
  return CIVILIZATION_BLUEPRINTS.filter(
    (item) =>
      item.requiredCivStyle === style &&
      (item.requiredPavilionLevel ?? 1) <= Math.max(1, maxPavilionTier),
  );
}

/** 获取指定文明风格的大陆通关免费纪念碑定义 */
export function getMonumentBlueprintForStyle(
  style: CivilizationStyle,
): BuildingBlueprintDef | undefined {
  return CONTINENT_MONUMENT_BLUEPRINTS.find((item) => item.requiredCivStyle === style);
}

export function getCivBlueprintForStyle(
  style: CivilizationStyle,
): BuildingBlueprintDef | undefined {
  return CIV_WONDER_BLUEPRINTS.find((item) => item.requiredCivStyle === style);
}

export function isBlueprintUnlocked(
  def: BuildingBlueprintDef,
  unlockedBlueprints: readonly UnlockedBlueprint[],
  clearedContinents?: readonly ClearedContinentRecord[],
): boolean {
  if (def.isMonument) {
    if (unlockedBlueprints.some((bp) => bp.moduleCode === def.moduleCode)) {
      return true;
    }
    if (def.requiredCivStyle && clearedContinents) {
      return clearedContinents.some((cc) => cc.civilizationStyle === def.requiredCivStyle);
    }
    return false;
  }
  if (!def.requiredCivStyle) {
    return true;
  }
  return unlockedBlueprints.some((bp) => bp.moduleCode === def.moduleCode);
}

export function canAffordCost(
  resources: ResourceInventory,
  cost: Readonly<Partial<ResourceInventory>>,
): boolean {
  return (
    resources.aether >= (cost.aether ?? 0) &&
    resources.stardust >= (cost.stardust ?? 0) &&
    resources.obsidian >= (cost.obsidian ?? 0) &&
    (resources.insightShards ?? 0) >= (cost.insightShards ?? 0)
  );
}

/** 合并两份资源花费（例如新建道路端点 + 连接段长度费） */
export function mergeResourceCosts(
  a: Readonly<Partial<ResourceInventory>>,
  b: Readonly<Partial<ResourceInventory>>,
): Readonly<Partial<ResourceInventory>> {
  return {
    aether: (a.aether ?? 0) + (b.aether ?? 0),
    stardust: (a.stardust ?? 0) + (b.stardust ?? 0),
    obsidian: (a.obsidian ?? 0) + (b.obsidian ?? 0),
  };
}

/** 根据道路/城墙细分子蓝图与连接段像素长度计算连接段费用（每 LINK_SEGMENT_UNIT_PX 向上取整为 1 单位，最少 1 单位） */
export function computeHomelandLinkCost(
  moduleCode: string,
  distancePx: number,
): Readonly<Partial<ResourceInventory>> {
  const def = getBlueprintDef(moduleCode);
  const unit = def?.linkUnitCost ?? (def?.moduleType === 'wall' ? { obsidian: 10 } : { aether: 8 });
  const units = Math.max(1, Math.ceil(Math.max(1, distancePx) / LINK_SEGMENT_UNIT_PX));
  return {
    aether: (unit.aether ?? 0) * units,
    stardust: (unit.stardust ?? 0) * units,
    obsidian: (unit.obsidian ?? 0) * units,
  };
}

/** 格式化资源花费为简洁中文字符串（如 `18以太·6星尘`） */
export function formatResourceCostShort(cost: Readonly<Partial<ResourceInventory>>): string {
  const parts: string[] = [];
  if (cost.aether) parts.push(`${cost.aether}以太`);
  if (cost.stardust) parts.push(`${cost.stardust}星尘`);
  if (cost.obsidian) parts.push(`${cost.obsidian}黑曜`);
  if (cost.insightShards) parts.push(`${cost.insightShards}顿悟碎片`);
  return parts.length > 0 ? parts.join('·') : '免费';
}

/** 获取单座建筑提供的人口上限加成（其他大陆城邦/文明建筑：城邦 +2，奇观 +3，灯塔 +1） */
export function getBuildingPopulationBonus(def: BuildingBlueprintDef | undefined): number {
  if (!def) return 0;
  if (typeof def.populationCapBonus === 'number') {
    return def.populationCapBonus;
  }
  if (def.requiredCivStyle && !def.isMonument) {
    if (def.civTier === 'city') return 2;
    if (def.civTier === 'wonder') return 3;
    if (def.civTier === 'beacon') return 1;
  }
  return 0;
}

/** 计算当前母港的居民人口上限及明细 */
export function computeHomelandPopulationCap(buildings: readonly HomelandBuilding[]): {
  readonly baseCap: number;
  readonly civBonus: number;
  readonly totalCap: number;
  readonly contributingCount: number;
} {
  let civBonus = 0;
  let contributingCount = 0;
  for (const b of buildings) {
    if (b.isDeleted || b.locationId !== 'homeland') continue;
    const bonus = getBuildingPopulationBonus(getBlueprintDef(b.moduleCode));
    if (bonus > 0) {
      civBonus += bonus;
      contributingCount += 1;
    }
  }
  return {
    baseCap: BASE_POPULATION_CAP,
    civBonus,
    totalCap: BASE_POPULATION_CAP + civBonus,
    contributingCount,
  };
}

export interface CitizenOutfitMeta {
  readonly id: CitizenOutfit;
  readonly label: string;
  readonly defaultRole: string;
  readonly avatarPath: string;
  /** 若绑定文明风格，则在主岛建成任意该文明风格的建筑/纪念碑后自动解锁 */
  readonly requiredCivStyle?: CivilizationStyle;
  readonly presetNames: readonly string[];
}

export const CITIZEN_OUTFIT_CATALOG: readonly CitizenOutfitMeta[] = [
  {
    id: 'scholar',
    label: '星海学者',
    defaultRole: '观星学徒',
    avatarPath: '/assets/sprites/citizen-scholar-3.png',
    presetNames: ['星野', '林岚', '云深', '知微'],
  },
  {
    id: 'artisan',
    label: '母港工匠',
    defaultRole: '木石工匠',
    avatarPath: '/assets/sprites/citizen-artisan-3.png',
    presetNames: ['阿木', '石青', '南风', '陶然'],
  },
  {
    id: 'botanist',
    label: '草木旅人',
    defaultRole: '草木学者',
    avatarPath: '/assets/sprites/citizen-botanist-3.png',
    presetNames: ['清露', '扶桑', '鹿鸣', '青禾'],
  },
  {
    id: 'civ_clockwork',
    label: '发条技师',
    defaultRole: '齿轮匠师',
    avatarPath: '/assets/sprites/citizen-civ_clockwork-3.png',
    requiredCivStyle: 'clockwork',
    presetNames: ['铜钟', '阿轮', '铁枢', '汽笛'],
  },
  {
    id: 'civ_arcane',
    label: '奥术星徒',
    defaultRole: '秘法学徒',
    avatarPath: '/assets/sprites/citizen-civ_arcane-3.png',
    requiredCivStyle: 'arcane',
    presetNames: ['紫曜', '星澜', '霜穹', '灵语'],
  },
  {
    id: 'civ_oriental',
    label: '青衫书生',
    defaultRole: '东方墨客',
    avatarPath: '/assets/sprites/citizen-civ_oriental-3.png',
    requiredCivStyle: 'oriental',
    presetNames: ['墨白', '竹轩', '听雨', '松风'],
  },
  {
    id: 'civ_cyber',
    label: '全息领航员',
    defaultRole: '光路骇客',
    avatarPath: '/assets/sprites/citizen-civ_cyber-3.png',
    requiredCivStyle: 'cyber',
    presetNames: ['零光', '脉冲', '霓岚', '讯影'],
  },
  {
    id: 'civ_classical',
    label: '桂冠哲人',
    defaultRole: '柱廊学者',
    avatarPath: '/assets/sprites/citizen-civ_classical-3.png',
    requiredCivStyle: 'classical',
    presetNames: ['雅颂', '晨光', '橄榄', '白石'],
  },
  {
    id: 'civ_abyssal',
    label: '潮汐采珠师',
    defaultRole: '荧光旅人',
    avatarPath: '/assets/sprites/citizen-civ_abyssal-3.png',
    requiredCivStyle: 'abyssal',
    presetNames: ['汐月', '珊瑚', '微澜', '珠贝'],
  },
  {
    id: 'civ_orbital',
    label: '轨道宇航员',
    defaultRole: '星环航员',
    avatarPath: '/assets/sprites/citizen-civ_orbital-3.png',
    requiredCivStyle: 'orbital',
    presetNames: ['航星', '天穹', '轨影', '星梭'],
  },
  {
    id: 'civ_nordic',
    label: '符文旅人',
    defaultRole: '冰原行者',
    avatarPath: '/assets/sprites/citizen-civ_nordic-3.png',
    requiredCivStyle: 'nordic',
    presetNames: ['雪松', '卢恩', '霜岚', '北辰'],
  },
];

export function getCitizenOutfitMeta(outfit: CitizenOutfit): CitizenOutfitMeta {
  return (
    CITIZEN_OUTFIT_CATALOG.find((m) => m.id === outfit) ?? CITIZEN_OUTFIT_CATALOG[0]!
  );
}

/**
 * 获取当前主岛已解锁可招募的居民服饰集合：
 * - 3 种基础母港服饰始终可用；
 * - 在主岛建有任意某文明风格建筑（灯塔/城邦/奇观/通关纪念碑）时，自动解锁该文明专属移民外观！
 */
export function getUnlockedCitizenOutfits(
  buildings: readonly HomelandBuilding[],
): readonly CitizenOutfit[] {
  const builtCivStyles = new Set<CivilizationStyle>();
  for (const b of buildings) {
    if (b.isDeleted || b.locationId !== 'homeland') continue;
    const def = getBlueprintDef(b.moduleCode);
    if (def?.requiredCivStyle) {
      builtCivStyles.add(def.requiredCivStyle);
    }
  }
  return CITIZEN_OUTFIT_CATALOG.filter(
    (meta) => !meta.requiredCivStyle || builtCivStyles.has(meta.requiredCivStyle),
  ).map((meta) => meta.id);
}

/** 根据居民经验值计算等级、学伴称号与升级进度 */
export function getCitizenLevelInfo(rawExp: number | undefined): {
  readonly exp: number;
  readonly level: number;
  readonly title: string;
  readonly currentFloorExp: number;
  readonly nextLevelExp: number;
  readonly progressPct: number;
} {
  const exp = Math.max(0, Math.floor(rawExp ?? 0));
  const thresholds = [0, 60, 150, 280, 450, 660, 900, 1180];
  const titles = [
    '初识学伴',
    '见习同行者',
    '星海伴读生',
    '资深研学者',
    '守塔大学士',
    '星穹大贤者',
    '群岛传奇伴侣',
    '永恒星海学者',
  ];

  let level = 1;
  let currentFloorExp = 0;
  let nextLevelExp = 60;

  for (let i = 1; i < thresholds.length; i += 1) {
    if (exp >= thresholds[i]!) {
      level = i + 1;
      currentFloorExp = thresholds[i]!;
      nextLevelExp = thresholds[i + 1] ?? thresholds[i]! + 260;
    } else {
      nextLevelExp = thresholds[i]!;
      break;
    }
  }
  if (level >= thresholds.length) {
    const extraLevels = Math.floor((exp - thresholds[thresholds.length - 1]!) / 260);
    level = thresholds.length + extraLevels;
    currentFloorExp = thresholds[thresholds.length - 1]! + extraLevels * 260;
    nextLevelExp = currentFloorExp + 260;
  }

  const span = Math.max(1, nextLevelExp - currentFloorExp);
  const progressPct = Math.min(100, Math.max(0, Math.round(((exp - currentFloorExp) / span) * 100)));
  const title = titles[Math.min(level - 1, titles.length - 1)]!;

  return { exp, level, title, currentFloorExp, nextLevelExp, progressPct };
}

/** 根据居民亲密值计算默契阶位（1~5 颗心，永不衰减） */
export function getCitizenAffinityInfo(rawAffinity: number | undefined): {
  readonly affinity: number;
  readonly tier: number;
  readonly hearts: number;
  readonly label: string;
  readonly nextThreshold: number | null;
  readonly progressPct: number;
} {
  const affinity = Math.max(0, Math.floor(rawAffinity ?? 0));
  const tiers: readonly { readonly min: number; readonly label: string; readonly hearts: number }[] = [
    { min: 0, label: '初遇之交', hearts: 1 },
    { min: 25, label: '并肩同路', hearts: 2 },
    { min: 70, label: '默契知己', hearts: 3 },
    { min: 150, label: '星海挚友', hearts: 4 },
    { min: 280, label: '灵魂共鸣', hearts: 5 },
  ];

  let idx = 0;
  for (let i = 1; i < tiers.length; i += 1) {
    if (affinity >= tiers[i]!.min) {
      idx = i;
    }
  }
  const curr = tiers[idx]!;
  const next = tiers[idx + 1] ?? null;
  const progressPct = next
    ? Math.min(
        100,
        Math.max(0, Math.round(((affinity - curr.min) / Math.max(1, next.min - curr.min)) * 100)),
      )
    : 100;

  return {
    affinity,
    tier: idx + 1,
    hearts: curr.hearts,
    label: curr.label,
    nextThreshold: next ? next.min : null,
    progressPct,
  };
}

/**
 * 计算一次专注会话为伴读伙伴带来的经验值与亲密值成长：
 * 采用非线性（超线性）心流曲线，连续专注时间越长，单位时间的成长效率越高；
 * 数值按细水长流节奏校准（为早期版本的 1/10，60 分钟专注约 +21 EXP / +9 亲密）。
 */
export function computeCompanionFocusGrowth(
  elapsedSeconds: number,
  ahaCount: number,
  resolved: boolean,
  scholarTier: 0 | 1 | 2 = 0,
  contentBonus: boolean = false,
): { readonly earnedExp: number; readonly earnedAffinity: number } {
  if (elapsedSeconds < 60) {
    return { earnedExp: 0, earnedAffinity: 0 };
  }
  const mins = elapsedSeconds / 60;
  // 连续专注非线性倍率：5 分钟内 1.0x，30 分钟 ~1.30x，60 分钟 ~1.75x，90 分钟 ~2.10x（上限 2.15x）
  const flowBoost =
    mins <= 5
      ? 1
      : 1 + Math.min(1.15, Math.pow((Math.min(mins, 120) - 5) / 55, 1.15) * 0.75);
  const scholarMult = scholarTier === 2 ? 1.35 : scholarTier === 1 ? 1.2 : 1;
  const happyMult = contentBonus ? CITIZEN_CONTENT_COMPANION_MULTIPLIER : 1;
  const rawExp =
    ((mins * 2 * flowBoost + ahaCount * 6 + (resolved ? 10 : 0)) / 10) *
    scholarMult *
    happyMult;
  const rawAffinity =
    ((mins * 0.85 * flowBoost + ahaCount * 2 + (resolved ? 4 : 0)) / 10) * happyMult;
  const earnedExp = Math.round(rawExp);
  const earnedAffinity = Math.round(rawAffinity);
  return { earnedExp, earnedAffinity };
}
