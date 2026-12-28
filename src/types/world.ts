/**
 * 《拓荒 / Terra》核心领域模型类型定义
 *
 * 设计约束：
 * 1. 所有业务实体主键均采用客户端生成的 UUID v4（EntityId），天然兼容离线优先（Local-First）双向同步。
 * 2. 所有同步表均保留 userId、createdAt、updatedAt、isDeleted 字段，可直接映射至 PowerSync SQLite / Supabase PostgreSQL。
 * 3. 严格 TypeScript 模式，严禁使用 any。
 */

// ============================================================================
// 基础标量与通用元数据
// ============================================================================

/** 客户端生成的 UUID v4 字符串 */
export type EntityId = string;

/** ISO-8601 时间戳字符串 */
export type ISODateString = string;

/** 建筑部署位置：'homeland' 表示开拓者母港，其余为对应 Continent 的 EntityId */
export type LocationId = 'homeland' | EntityId;

/** 开放世界 2D 连续坐标（以 Homeland 母港中心为 (0, 0)） */
export interface WorldCoordinate {
  readonly x: number;
  readonly y: number;
}

/** 离线优先同步基类字段 */
export interface SyncMetadata {
  readonly userId: EntityId;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
  readonly isDeleted?: boolean;
}

// ============================================================================
// 1. 文明风格与自然地貌（8 大文明 + 10 大群系）
// ============================================================================

/** 八大文明建筑外观风格 */
export type CivilizationStyle =
  | 'clockwork'  // 黄铜齿轮风
  | 'cyber'      // 赛博电路风
  | 'classical'  // 古典大理石风
  | 'arcane'     // 秘法浮空风
  | 'oriental'   // 东方榫卯风
  | 'abyssal'    // 深海生物发光风
  | 'orbital'    // 星际前哨风
  | 'nordic';    // 北欧巨石风

/** 十大自然地貌群系 */
export type BiomeType =
  | 'emerald_plains'     // 翡翠平原
  | 'geometric_basalt'   // 几何玄武岩
  | 'luminous_mushroom'  // 荧光蘑菇林
  | 'permafrost_crystal' // 永冻水晶原
  | 'lava_obsidian'      // 熔岩黑曜石谷
  | 'sky_archipelago'    // 空中云海群岛
  | 'golden_wheat'       // 黄金麦浪
  | 'mirror_salt_lake'   // 镜面盐湖
  | 'sakura_valley'      // 樱花溪谷
  | 'stardust_crater';   // 星尘陨石坑

export interface CivilizationStyleMeta {
  readonly id: CivilizationStyle;
  readonly label: string;
  readonly tagline: string;
  readonly primaryColor: string;
  readonly accentColor: string;
}

export interface BiomeMeta {
  readonly id: BiomeType;
  readonly label: string;
  readonly groundTint: string;
  readonly fogTint: string;
}

export const CIVILIZATION_STYLE_META: Readonly<Record<CivilizationStyle, CivilizationStyleMeta>> = {
  clockwork: {
    id: 'clockwork',
    label: '黄铜齿轮风',
    tagline: '精密啮合的蒸汽机件、总线管道与铜制观测塔',
    primaryColor: '#D97706',
    accentColor: '#F59E0B',
  },
  cyber: {
    id: 'cyber',
    label: '赛博电路风',
    tagline: '霓虹信号总线与全息逻辑晶塔',
    primaryColor: '#0EA5E9',
    accentColor: '#38BDF8',
  },
  classical: {
    id: 'classical',
    label: '古典大理石风',
    tagline: '柱廊、剧场与秩序井然的几何圣殿',
    primaryColor: '#E2DDD5',
    accentColor: '#C4B5A0',
  },
  arcane: {
    id: 'arcane',
    label: '秘法浮空风',
    tagline: '悬浮石环、星象仪与奥术结晶尖塔',
    primaryColor: '#8B5CF6',
    accentColor: '#C084FC',
  },
  oriental: {
    id: 'oriental',
    label: '东方榫卯风',
    tagline: '飞檐斗拱、水墨长廊与灯火亭台',
    primaryColor: '#B45309',
    accentColor: '#F4EFE6',
  },
  abyssal: {
    id: 'abyssal',
    label: '深海生物发光风',
    tagline: '珊瑚穹顶与幽蓝生物光脉',
    primaryColor: '#0D9488',
    accentColor: '#2DD4BF',
  },
  orbital: {
    id: 'orbital',
    label: '星际前哨风',
    tagline: '钛合金舱室、太阳能翼与深空信标',
    primaryColor: '#64748B',
    accentColor: '#38BDF8',
  },
  nordic: {
    id: 'nordic',
    label: '北欧巨石风',
    tagline: '符文巨石阵、原木长屋与极光祭坛',
    primaryColor: '#475569',
    accentColor: '#94A3B8',
  },
};

export const BIOME_META: Readonly<Record<BiomeType, BiomeMeta>> = {
  emerald_plains: {
    id: 'emerald_plains',
    label: '翡翠平原',
    groundTint: '#14322B',
    fogTint: '#0D1724',
  },
  geometric_basalt: {
    id: 'geometric_basalt',
    label: '几何玄武岩',
    groundTint: '#1E2430',
    fogTint: '#0D121E',
  },
  luminous_mushroom: {
    id: 'luminous_mushroom',
    label: '荧光蘑菇林',
    groundTint: '#172A3A',
    fogTint: '#0C1422',
  },
  permafrost_crystal: {
    id: 'permafrost_crystal',
    label: '永冻水晶原',
    groundTint: '#182C3E',
    fogTint: '#0E1929',
  },
  lava_obsidian: {
    id: 'lava_obsidian',
    label: '熔岩黑曜石谷',
    groundTint: '#2A191C',
    fogTint: '#140D12',
  },
  sky_archipelago: {
    id: 'sky_archipelago',
    label: '空中云海群岛',
    groundTint: '#1B2840',
    fogTint: '#0D1526',
  },
  golden_wheat: {
    id: 'golden_wheat',
    label: '黄金麦浪',
    groundTint: '#332917',
    fogTint: '#15131B',
  },
  mirror_salt_lake: {
    id: 'mirror_salt_lake',
    label: '镜面盐湖',
    groundTint: '#222F3D',
    fogTint: '#0E1624',
  },
  sakura_valley: {
    id: 'sakura_valley',
    label: '樱花溪谷',
    groundTint: '#2E1F2D',
    fogTint: '#141120',
  },
  stardust_crater: {
    id: 'stardust_crater',
    label: '星尘陨石坑',
    groundTint: '#1C1D33',
    fogTint: '#0B0F19',
  },
};

// ============================================================================
// 2. 知识大陆 (Continent)
// ============================================================================

/** 外部知识大陆：对应一门课程或一个长期工程项目 */
export interface Continent extends SyncMetadata {
  readonly id: EntityId;
  readonly name: string;
  readonly description?: string;
  readonly civilizationStyle: CivilizationStyle;
  readonly biomeType: BiomeType;
  /** 大陆锚点在世界坐标系中的偏移中心（用于世界总览切换与定位） */
  readonly worldAnchor: WorldCoordinate;
}

// ============================================================================
// 3. 世界探索节点 (WorldNode) 与塔下生态记录
// ============================================================================

/** 节点类型：城市（课程章节）/ 观测灯塔（探索问题）/ 项目奇观（作品里程碑） */
export type WorldNodeType = 'city' | 'beacon' | 'wonder';

/** 战争迷雾探索状态：隐藏 / 迷雾朦胧（半探明）/ 已点亮 */
export type NodeFogStatus = 'hidden' | 'misty' | 'lit';

/** 塔周顿悟微缩建筑外观 */
export type AhaBuildingVariant =
  | 'scholar_pavilion'
  | 'brass_orrery'
  | 'crystal_spire'
  | 'lantern_shrine'
  | 'observatory_dome';

/** 顿悟碎片（Aha! Note）：沉淀在灯塔或城市周围的微缩建筑 */
export interface AhaNote {
  readonly id: EntityId;
  readonly content: string;
  readonly buildingVariant: AhaBuildingVariant;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
}

/** 杂念黑洞记录（Brain Dump）：专注期间 1 秒格挡的走神念头 */
export interface BrainDumpLog {
  readonly id: EntityId;
  readonly content: string;
  readonly isResolved: boolean;
  readonly createdAt: ISODateString;
}

/** 世界探索节点 */
export interface WorldNode extends SyncMetadata {
  readonly id: EntityId;
  readonly continentId: EntityId;
  /** 若为课程章节安放而成的城市，关联对应的 CourseChapter.id */
  readonly chapterId?: EntityId | null;
  readonly nodeType: WorldNodeType;
  readonly title: string;
  readonly description?: string;
  /** 大陆局部坐标系 X */
  readonly x: number;
  /** 大陆局部坐标系 Y */
  readonly y: number;
  /** 预期或当前的迷雾驱散半径（像素 / 世界单位） */
  readonly fogRadius: number;
  readonly status: NodeFogStatus;
  /** 顿悟碎片数组：每条记录可在塔周渲染微缩建筑 */
  readonly ahaNotes: readonly AhaNote[];
  /** 杂念黑洞日志 */
  readonly brainDumps: readonly BrainDumpLog[];
  /** 走神拦截次数：映射为塔下怪物尸骸与黑曜石碎块掉落 */
  readonly blockedDistractionsCount: number;
  /** 累计专注时长（秒），仅用于作品成长沉淀展示，不作惩罚监控 */
  readonly totalFocusSeconds: number;
  readonly lastVisitedAt: ISODateString | null;
  /** 在「星历日程司」安排执行的本地日期列表（YYYY-MM-DD，支持多选） */
  readonly scheduledDates?: readonly string[];
  /** 未在原排期日完成、自动顺延至次日/今日的原排期日期列表 */
  readonly rolledOverFromDates?: readonly string[];
}

// ============================================================================
// 4. 双生传送石碑 (TeleportObelisk)
// ============================================================================

/** 双生石碑符文标识 */
export type ObeliskRuneSymbol =
  | 'aether'
  | 'nexus'
  | 'orbit'
  | 'prism'
  | 'spire'
  | 'pulse';

/** 双生传送石碑：跨节点 / 跨大陆的知识底层连接与空间跃迁点 */
export interface TeleportObelisk extends SyncMetadata {
  readonly id: EntityId;
  readonly nodeAId: EntityId;
  readonly nodeBId: EntityId;
  /** 描述两个知识点之间底层关联的洞见笔记 */
  readonly connectionNote: string;
  readonly runeSymbol: ObeliskRuneSymbol;
}

// ============================================================================
// 5. 家园与大陆模块化建筑 (HomelandBuilding)
// ============================================================================

/** 六大模块化沙盒建筑类别：道路 / 建筑主体 / 城墙 / 植被 / 光源 / 奇观 */
export type BuildingModuleType =
  | 'road'
  | 'structure'
  | 'wall'
  | 'nature'
  | 'light'
  | 'wonder';

/** 建筑朝向角度（顺时针） */
export type BuildingRotation = 0 | 90 | 180 | 270;

export const BUILDING_MODULE_LABELS: Readonly<Record<BuildingModuleType, string>> = {
  road: '道路与水系',
  structure: '建筑主体',
  wall: '围墙防御',
  nature: '自然植被',
  light: '光源氛围',
  wonder: '核心奇观',
};

/** 放置于 Homeland 母港或外部大陆的模块化建筑实例 */
export interface HomelandBuilding extends SyncMetadata {
  readonly id: EntityId;
  /** 'homeland' 或对应 Continent.id */
  readonly locationId: LocationId;
  readonly gridX: number;
  readonly gridY: number;
  /** 自由放置连续世界坐标（与放灯塔一致，缺省时兼容旧网格坐标） */
  readonly x?: number;
  readonly y?: number;
  readonly moduleType: BuildingModuleType;
  /** 细分子蓝图编码，例如 'road_glow_stone' | 'structure_glass_greenhouse' | 'wonder_grand_library' */
  readonly moduleCode: string;
  readonly label?: string;
  readonly rotation: BuildingRotation;
  /** 垂直堆叠层数（从 1 开始） */
  readonly stackLevel: number;
  /** 可选纪念碑或时间胶囊自定义刻字 */
  readonly customInscription?: string;
  /** 若为大陆通关免费纪念碑，绑定的已通关大陆 ID */
  readonly monumentContinentId?: EntityId;
  /** 居民建造进度（0~100；缺省或 >= 100 视为已竣工） */
  readonly constructionProgress?: number;
  /** 单名见习新民完成建造所需的基准秒数（营造工匠速度 ×2.5，资深大师 ×3.5） */
  readonly constructionDurationSec?: number;
  /** 多阶段奇观大工程当前已竣工阶段（0 ~ projectTotalStages） */
  readonly projectStage?: number;
  /** 多阶段奇观大工程总阶段数 */
  readonly projectTotalStages?: number;
  /** 当前施工阶段是否已投入资源等待工匠敲建 */
  readonly projectStageFunded?: boolean;
  /** 农田作物成熟度（0~100；仅农田建筑已播种后生效，100 为金黄可收割） */
  readonly cropGrowth?: number;
  /** 农田当前已播下的作物 ID（未播种为 null/undefined，不播种不会生长！） */
  readonly plantedCropId?: WarehouseItemId | null;
  /** 收割后若仓库仍有同种种子，是否自动续种 */
  readonly autoReplant?: boolean;
  /** 该地块累计成功收割次数 */
  readonly totalHarvests?: number;
}

// ============================================================================
// 6. 课程章节 (CourseChapter)、城市作业赏金 (CityBounty) 与大陆遗迹 (ContinentRuin)
// ============================================================================

/** 在「设置」中录入的课程章节（可安放到对应大陆上成为城市节点） */
export interface CourseChapter extends SyncMetadata {
  readonly id: EntityId;
  readonly continentId: EntityId;
  readonly title: string;
  readonly description?: string;
  /** 安放到大陆地图后关联的 WorldNode.id；未安放时为 null */
  readonly placedNodeId: EntityId | null;
}

/** 作业赏金难度等级 */
export type BountyDifficulty = 'easy' | 'medium' | 'hard' | 'epic';

export interface BountyDifficultyMeta {
  readonly id: BountyDifficulty;
  readonly label: string;
  readonly badgeClass: string;
  readonly reward: ResourceInventory;
}

export const BOUNTY_DIFFICULTY_META: Readonly<Record<BountyDifficulty, BountyDifficultyMeta>> = {
  easy: {
    id: 'easy',
    label: '简单',
    badgeClass: 'bg-emerald-700/18 text-emerald-900 border-emerald-700/35',
    reward: { aether: 0, stardust: 0, obsidian: 18 },
  },
  medium: {
    id: 'medium',
    label: '中等',
    badgeClass: 'bg-sky-700/18 text-sky-900 border-sky-700/35',
    reward: { aether: 0, stardust: 0, obsidian: 32 },
  },
  hard: {
    id: 'hard',
    label: '困难',
    badgeClass: 'bg-amber-700/20 text-amber-950 border-amber-700/40',
    reward: { aether: 0, stardust: 0, obsidian: 55 },
  },
  epic: {
    id: 'epic',
    label: '史诗',
    badgeClass: 'bg-purple-800/20 text-purple-950 border-purple-700/40',
    reward: { aether: 0, stardust: 0, obsidian: 90 },
  },
};

/** 作业赏金状态 */
export type CityBountyStatus = 'active' | 'completed';

/** 赏金任务三大类型：章节作业 / 通用作业（不挂靠城市）/ 复习·学习·预习计划（多节点子任务） */
export type BountyKind = 'chapter_homework' | 'general_homework' | 'study_plan';

/** 复习 / 学习 / 预习子类型 */
export type StudyPlanSubKind = 'review' | 'study' | 'preview';

export interface BountyKindMeta {
  readonly id: BountyKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const BOUNTY_KIND_META: Readonly<Record<BountyKind, BountyKindMeta>> = {
  chapter_homework: {
    id: 'chapter_homework',
    label: '章节作业',
    shortLabel: '章节作业',
    description: '挂靠在具体学科章节城邦下的课业或实验任务。',
  },
  general_homework: {
    id: 'general_homework',
    label: '通用作业',
    shortLabel: '通用作业',
    description: '不限定具体章节的大作业、课程论文或独立任务。',
  },
  study_plan: {
    id: 'study_plan',
    label: '学习计划',
    shortLabel: '学习计划',
    description: '复习、学习或预习专项，可勾选多个灯塔、城市、奇观作为子任务。',
  },
};

export const STUDY_PLAN_SUBKIND_META: Readonly<
  Record<StudyPlanSubKind, { readonly id: StudyPlanSubKind; readonly label: string }>
> = {
  review: { id: 'review', label: '复习' },
  study: { id: 'study', label: '学习' },
  preview: { id: 'preview', label: '预习' },
};

/** 获取赏金的实际类别（兼容旧存档缺省时默认章节作业） */
export function getEffectiveBountyKind(bounty: Pick<CityBounty, 'bountyKind'>): BountyKind {
  return bounty.bountyKind ?? 'chapter_homework';
}

/** 赏金任务自输入子任务节点（除地图城邦/灯塔/奇观外的自由拆分子任务） */
export interface BountyCustomSubtask {
  readonly id: EntityId;
  readonly title: string;
  readonly completed: boolean;
}

/** 悬赏任务：支持章节作业、不挂靠城市的通用作业、以及多节点复习/学习/预习计划 */
export interface CityBounty extends SyncMetadata {
  readonly id: EntityId;
  /** 赏金大类（旧存档缺省视为 chapter_homework） */
  readonly bountyKind?: BountyKind;
  /** 当 bountyKind === 'study_plan' 时区分复习 / 学习 / 预习 */
  readonly studySubKind?: StudyPlanSubKind;
  /** 可选所属学科大陆 ID（通用作业或学习计划可用于学科归类） */
  readonly continentId?: EntityId | null;
  /** 挂靠城市节点 ID（不挂靠城市的赏金为空字符串 ''） */
  readonly cityNodeId: EntityId;
  /** 关联设置中的章节 ID（支持在章节尚未安放至大陆前即预先录入作业） */
  readonly chapterId?: EntityId | null;
  /** 复习 / 学习 / 预习类赏金关联的多个目标节点（灯塔 / 城市 / 奇观） */
  readonly targetNodeIds?: readonly EntityId[];
  /** 已完成的子任务节点 ID（用于追踪多节点进度与复习复刷） */
  readonly completedSubtaskNodeIds?: readonly EntityId[];
  /** 自输入的自由文本子任务节点（可与地图节点子任务混合追踪） */
  readonly customSubtasks?: readonly BountyCustomSubtask[];
  /** 在「星历日程司」安排执行的本地日期列表（YYYY-MM-DD，可多选，严格限定在今日至截止日含首尾） */
  readonly scheduledDates?: readonly string[];
  /** 未在原排期日完成、自动顺延至次日/今日的原排期日期列表 */
  readonly rolledOverFromDates?: readonly string[];
  readonly title: string;
  readonly description?: string;
  /** 截止时间（ISO-8601 或 YYYY-MM-DD），允许为空 */
  readonly deadline: ISODateString | null;
  /** 在该赏金任务上累计投入的专注秒数（即使未标记完成也会忠实记录） */
  readonly totalFocusSeconds?: number;
  /** 在该赏金任务上累计专注的次数 */
  readonly focusSessionsCount?: number;
  /** 最近一次在该赏金任务上专注的时间 */
  readonly lastFocusedAt?: ISODateString;
  readonly difficulty: BountyDifficulty;
  readonly status: CityBountyStatus;
  /** 城邦盲盒战利品是否已领取 */
  readonly lootClaimed: boolean;
  /** 完成后预期掉落的同源基建资源预览 */
  readonly rewardPreview?: Partial<ResourceInventory>;
}

/** 非 Homeland 大陆上随机刷新的古老遗迹（点击开启遗迹宝箱获得随机宝物） */
export interface ContinentRuin {
  readonly id: EntityId;
  readonly continentId: EntityId;
  readonly title: string;
  readonly biomeType: BiomeType;
  readonly x: number;
  readonly y: number;
  readonly opened: boolean;
  readonly openedAt: ISODateString | null;
}

// ============================================================================
// 7. 动态习惯代谢引擎与资源库存 (HabitState)
// ============================================================================

/** 远航船队状态：停泊 / 远航中 / 已返航待开箱 */
export type FleetStatus = 'docked' | 'sailing' | 'returned';

/** 身体生机期状态：黄金生机期(+25%掉落) / 常规状态 / 静谧冬眠态(开图半径70%) */
export type VitalityStatus = 'golden' | 'steady' | 'hibernating';

/** 核心同源基建资源（含顿悟碎片：每记录 1 条顿悟获得 1 枚，用于开启大陆宝箱） */
export interface ResourceInventory {
  /** 以太结晶：点亮灯塔、创造输出与奇观建造的核心能量 */
  readonly aether: number;
  /** 灵感星尘：顿悟碎片与远航探索沉淀的稀有星辉 */
  readonly stardust: number;
  /** 黑曜石碎块：格挡走神杂念与完成作业赏金掉落的防御建材 */
  readonly obsidian: number;
  /** 顿悟碎片：记录顿悟笔记产出，开启大陆遗迹宝箱需消耗 1 枚 */
  readonly insightShards?: number;
}

/** 习惯代谢与全局成长状态 */
export interface HabitState {
  /** 活力值（0 - 100），反映 24h 黄金生机期充能程度 */
  readonly vitalityScore: number;
  readonly vitalityStatus: VitalityStatus;
  /** 24 小时黄金生机期截止时间 */
  readonly vitalityExpiresAt: ISODateString | null;
  /** 累计有效体力习惯天数（每满 3 天驱散母港主岛一块未探索区域的迷雾） */
  readonly exerciseStreakCounter: number;
  /** 最近一次已计入体力里程碑的本地日期（YYYY-MM-DD），避免同一天重复勾选刷次数 */
  readonly lastPhysicalMilestoneDate?: string | null;
  /** 母港主岛已开拓的迷雾区域数（初始为 1，无上限） */
  readonly islandExpansionCount: number;
  /** 脑力习惯驱动的探索者远航船队状态 */
  readonly fleetStatus: FleetStatus;
  /** 远航船队预计返航时间（当日 24:00 本地时间 ISO 字符串） */
  readonly fleetReturnAt: ISODateString | null;
  /** 本次航程通过脑力习惯专注累计的专注秒数（决定返航奖品倍率） */
  readonly fleetFocusSeconds?: number;
  /** 本次航程当日已完成习惯占全部习惯的比例（0~1，跨日保留直至开箱结算） */
  readonly fleetCompletionRatio?: number;
  /** 本次航程启航的本地日期 YYYY-MM-DD */
  readonly fleetVoyageDate?: string | null;
  readonly resources: ResourceInventory;
  readonly updatedAt: ISODateString;
}

/** 习惯充能日志 */
export type HabitCategory = 'physical' | 'mental';

/** 用户自主设置的每日体力 / 脑力劳动项目 */
export interface CustomHabitItem {
  readonly id: EntityId;
  readonly category: HabitCategory;
  readonly name: string;
  /** 最近一次完成该项目的本地日期（YYYY-MM-DD），次日 00:00 自动重置为待完成 */
  readonly lastCompletedDate: string | null;
  readonly createdAt: ISODateString;
}

/** 黄金生机期极低概率随机出没于母港草地的星辉灵兽（可同时出现多只） */
export interface HomelandSpirit {
  readonly id: EntityId;
  readonly baseX: number;
  readonly baseY: number;
  readonly wanderRadiusX: number;
  readonly wanderRadiusY: number;
  readonly phase: number;
  readonly spawnedAt: ISODateString;
}

export interface HabitLog {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly category: HabitCategory;
  readonly habitName: string;
  /** YYYY-MM-DD */
  readonly loggedDate: string;
  readonly createdAt: ISODateString;
}

/** 已解锁建筑蓝图 */
export type BlueprintUnlockSource =
  | 'initial'
  | 'city_bounty'
  | 'fleet_expedition'
  | 'continent_clear';

export interface UnlockedBlueprint {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly moduleCode: string;
  readonly moduleType: BuildingModuleType;
  readonly name: string;
  readonly unlockedVia: BlueprintUnlockSource;
  readonly unlockedAt: ISODateString;
}

// ============================================================================
// 8. Homeland 母港档案、视角与专注会话
// ============================================================================

/** 开拓者母港基础信息（锚定于世界中心 (0, 0)） */
export interface HomelandProfile {
  readonly id: 'homeland';
  readonly name: string;
  readonly motto: string;
  readonly center: WorldCoordinate;
  readonly biomeType: BiomeType;
}

/** 当前所处的地图场景 */
export type ActiveScene =
  | { readonly kind: 'homeland' }
  | { readonly kind: 'continent'; readonly continentId: EntityId };

/** 专注潜行模式阶段：空闲 / 无压起飞(0-5min) / 自由巡航(>5min) / 自由休息 */
export type FocusPhase = 'idle' | 'takeoff' | 'cruise' | 'resting';

export interface FocusDraftNote {
  readonly id: EntityId;
  readonly content: string;
  readonly createdAt: ISODateString;
}

export interface FocusSession {
  readonly nodeId: EntityId | null;
  readonly bountyId: EntityId | null;
  /** 若由赏金的自建子任务节点唤起专注，记录对应的 BountyCustomSubtask.id */
  readonly customSubtaskId?: EntityId | null;
  /** 若为脑力习惯事件唤起的专注会话，记录对应的 CustomHabitItem.id */
  readonly habitId?: EntityId | null;
  /** 是否为「一键盲开 / 自由探索」模式（无需事前选目标，结束时可多选归属或直接领奖） */
  readonly isBlindMode?: boolean;
  readonly anchorTitle: string;
  readonly phase: FocusPhase;
  readonly startedAt: ISODateString | null;
  readonly elapsedSeconds: number;
  readonly sessionDistractionsBlocked: number;
  readonly pendingBrainDumps: readonly FocusDraftNote[];
  readonly pendingAhaNotes: readonly FocusDraftNote[];
}

/** 母港道路或城墙的显式连接段（不再自动连接，由玩家建造时依次点选衔接并支持单独删除；按连接长度付费并全额返还） */
export interface HomelandLink {
  readonly id: EntityId;
  readonly kind: 'road' | 'wall';
  readonly fromId: EntityId;
  readonly toId: EntityId;
  /** 该连接段建造时的细分子蓝图编码（如 road_dirt_path / road_glow_stone / road_floating_rail / wall_obsidian） */
  readonly moduleCode?: string;
  /** 按连接段长度实际扣除的材料（删除连接段或端点时全额返还） */
  readonly lengthCost?: Readonly<Partial<ResourceInventory>>;
  readonly createdAt: ISODateString;
}

/** 母港居民服饰外观类型（3 种基础母港居民 + 8 大文明专属移民外观） */
export type CitizenOutfit =
  | 'scholar'
  | 'artisan'
  | 'botanist'
  | 'civ_clockwork'
  | 'civ_arcane'
  | 'civ_oriental'
  | 'civ_cyber'
  | 'civ_classical'
  | 'civ_abyssal'
  | 'civ_orbital'
  | 'civ_nordic';

/** 居民 RTS 职业体系：初始为见习新民，通过伴读赚取经验后在「拓荒学院」转职/晋升 */
export type CitizenProfession = 'novice' | 'builder' | 'farmer' | 'guardian' | 'scholar';

export interface CitizenProfessionMeta {
  readonly id: CitizenProfession;
  readonly label: string;
  readonly masterLabel: string;
  readonly icon: string;
  readonly tagline: string;
  readonly buildSpeedMultiplier: number;
  readonly masterBuildSpeedMultiplier: number;
  readonly companionExpBonus: number;
  readonly defaultOutfit: CitizenOutfit;
  readonly firstGraduateExpCost: number;
  readonly switchExpCost: number;
  readonly masterExpCost: number;
  readonly accentClass: string;
}

export const CITIZEN_PROFESSION_META: Readonly<Record<CitizenProfession, CitizenProfessionMeta>> = {
  novice: {
    id: 'novice',
    label: '见习新民',
    masterLabel: '见习新民',
    icon: '🌱',
    tagline: '初到母港的新居民，通过陪你专注赚取经验，再前往「拓荒学院」毕业转职。',
    buildSpeedMultiplier: 1.0,
    masterBuildSpeedMultiplier: 1.0,
    companionExpBonus: 0,
    defaultOutfit: 'scholar',
    firstGraduateExpCost: 0,
    switchExpCost: 0,
    masterExpCost: 0,
    accentClass: 'border-slate-400/35 bg-slate-500/18 text-slate-200',
  },
  builder: {
    id: 'builder',
    label: '营造工匠',
    masterLabel: '大营造师',
    icon: '🔨',
    tagline: '自动寻找主城工地敲建房屋与大工程，施工效率 2.5×（进阶后 3.5×），后续守城战可抢修城墙。',
    buildSpeedMultiplier: 2.5,
    masterBuildSpeedMultiplier: 3.5,
    companionExpBonus: 0,
    defaultOutfit: 'artisan',
    firstGraduateExpCost: 25,
    switchExpCost: 40,
    masterExpCost: 80,
    accentClass: 'border-amber-400/45 bg-amber-500/20 text-amber-200',
  },
  farmer: {
    id: 'farmer',
    label: '拓荒农夫',
    masterLabel: '星田园艺师',
    icon: '🌾',
    tagline: '专精主城星麦田与异域灵植耕作，专注催熟收成可化作远航干粮与军粮（二期解锁农田）。',
    buildSpeedMultiplier: 1.0,
    masterBuildSpeedMultiplier: 1.2,
    companionExpBonus: 0,
    defaultOutfit: 'botanist',
    firstGraduateExpCost: 25,
    switchExpCost: 40,
    masterExpCost: 80,
    accentClass: 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200',
  },
  guardian: {
    id: 'guardian',
    label: '守夜卫士',
    masterLabel: '黑曜统领',
    icon: '🛡️',
    tagline: '沿黑曜石城墙巡逻布防，抗击海岸「杂念影兽」入侵的前排主力（三期解锁守城战）。',
    buildSpeedMultiplier: 0.85,
    masterBuildSpeedMultiplier: 1.0,
    companionExpBonus: 0,
    defaultOutfit: 'civ_nordic',
    firstGraduateExpCost: 25,
    switchExpCost: 40,
    masterExpCost: 80,
    accentClass: 'border-rose-400/45 bg-rose-500/18 text-rose-200',
  },
  scholar: {
    id: 'scholar',
    label: '星辉学者',
    masterLabel: '大星象学家',
    icon: '✨',
    tagline: '伴读同行额外获得 +20% 经验（进阶 +35%）；守城战中可在城墙后排施放星光净化环。',
    buildSpeedMultiplier: 0.9,
    masterBuildSpeedMultiplier: 1.1,
    companionExpBonus: 0.2,
    defaultOutfit: 'scholar',
    firstGraduateExpCost: 25,
    switchExpCost: 40,
    masterExpCost: 80,
    accentClass: 'border-sky-400/45 bg-sky-500/18 text-sky-200',
  },
};

/** 在母港岛屿上自由漫步生活的居民（含职业、经验值、亲密值与同行专注统计） */
export interface HomelandCitizen {
  readonly id: EntityId;
  readonly name: string;
  readonly role: string;
  readonly outfit: CitizenOutfit;
  /** RTS 职业（新招募默认为 novice 见习新民，通过学院消耗经验转职） */
  readonly profession?: CitizenProfession;
  /** 职业阶位：1 = 正式职业，2 = 资深大师 */
  readonly professionTier?: 1 | 2;
  /** 居民出生/归属驿馆锚点坐标 */
  readonly homeX: number;
  readonly homeY: number;
  /** 累计同行专注经验值（决定等级与学伴称号） */
  readonly exp?: number;
  /** 亲密值 / 默契度（随并肩专注稳步增长，永不衰减） */
  readonly affinity?: number;
  /** 与开拓者共同专注累计总秒数 */
  readonly focusSecondsTogether?: number;
  /** 与开拓者共同完成的专注次数 */
  readonly focusSessionsTogether?: number;
  /** 居民幸福度（0~100，默认 80；在「暖灯小馆」吃到美食提升，长期吃不到食物会缓慢下降，归零后离开主城） */
  readonly happiness?: number;
  /** 美食余韵/饱腹护盾剩余在线秒数（溢出幸福度转化而来：生效期间幸福度锁定不掉且不消耗餐台食物，并触发心满意足加成） */
  readonly afterglowSeconds?: number;
  /** 距离上次进食的累计饥饿进度（0~100，满 100 时检查幸福度并在 ≤80 时前往餐馆进食） */
  readonly hungerProgress?: number;
  /** 最近一次进食的菜肴名称 */
  readonly lastMealName?: string;
  /** 历史因幸福度归零离开主城的次数（再次请回后递增成本） */
  readonly pastDepartureCount?: number;
  /** 当前指派并持续照料中的农田建筑 ID（随云端同步，跨端或重载后自动恢复继续照料） */
  readonly assignedFarmId?: EntityId | null;
  /** 当前指派并正在建造中的工地建筑 ID（随云端同步，跨端或重载后自动恢复继续施工） */
  readonly assignedBuildId?: EntityId | null;
  readonly createdAt: ISODateString;
}

/** 因幸福度归零离开主城的居民档案（保留完整经验、亲密值与职业，可在拓荒驿馆花费更多资源请回） */
export interface DepartedCitizenRecord {
  readonly citizen: HomelandCitizen;
  readonly departedAt: ISODateString;
  readonly reason: 'low_happiness';
  readonly departureCount?: number;
}

/** 博物馆珍藏品来源：大陆遗迹宝箱 / 探索者帆船远航 / 用户拍摄照片 */
export type MuseumExhibitSource = 'ruin_chest' | 'fleet_voyage' | 'user_photo';

export type ExhibitRarity = 'common' | 'rare' | 'legendary';

/** 博物馆自定义展区 */
export interface MuseumWing {
  readonly id: EntityId;
  readonly name: string;
  readonly description: string;
  readonly isDefault?: boolean;
}

/** 博物馆馆藏珍品（遗迹文物 / 远航奇物 / 个人实拍照片） */
export interface MuseumExhibit {
  readonly id: EntityId;
  readonly title: string;
  readonly lore: string;
  readonly source: MuseumExhibitSource;
  readonly wingId: EntityId;
  readonly rarity: ExhibitRarity;
  readonly iconSymbol: string;
  readonly accentHex: string;
  readonly biomeType?: BiomeType;
  readonly civilizationStyle?: CivilizationStyle;
  readonly continentName?: string;
  /** 用户上传照片的压缩 DataURL */
  readonly photoDataUrl?: string;
  readonly isFeatured?: boolean;
  readonly acquiredAt: ISODateString;
}

/** 学者时光邮局：封存给未来的时光胶囊信件 */
export interface TimeCapsuleLetter {
  readonly id: EntityId;
  readonly title: string;
  readonly content: string;
  /** 解锁日期 YYYY-MM-DD */
  readonly unlockDate: string;
  readonly createdAt: ISODateString;
  readonly openedAt: ISODateString | null;
}

/** 荣光纪念厅：成就感与重要时刻类别 */
export type MilestoneCategory =
  | 'achievement'
  | 'flow_peak'
  | 'life_moment'
  | 'courage'
  | 'small_joy';

export interface MilestoneCategoryMeta {
  readonly id: MilestoneCategory;
  readonly label: string;
  readonly symbol: string;
  readonly accentClass: string;
}

export const MILESTONE_CATEGORY_META: Readonly<
  Record<MilestoneCategory, MilestoneCategoryMeta>
> = {
  achievement: {
    id: 'achievement',
    label: '成就突破',
    symbol: '🏆',
    accentClass: 'border-amber-400/45 bg-amber-500/18 text-amber-200',
  },
  flow_peak: {
    id: 'flow_peak',
    label: '心流高光',
    symbol: '✨',
    accentClass: 'border-sky-400/45 bg-sky-500/18 text-sky-200',
  },
  life_moment: {
    id: 'life_moment',
    label: '重要节点',
    symbol: '🌟',
    accentClass: 'border-purple-400/45 bg-purple-500/18 text-purple-200',
  },
  courage: {
    id: 'courage',
    label: '克服畏难',
    symbol: '🔥',
    accentClass: 'border-rose-400/45 bg-rose-500/18 text-rose-200',
  },
  small_joy: {
    id: 'small_joy',
    label: '微小确幸',
    symbol: '🌿',
    accentClass: 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200',
  },
};

/** 荣光纪念厅珍藏的成就感 / 重要时刻记录 */
export interface MilestoneMoment {
  readonly id: EntityId;
  readonly title: string;
  readonly content: string;
  readonly category: MilestoneCategory;
  /** 发生日期 YYYY-MM-DD */
  readonly happenedDate: string;
  readonly continentName?: string;
  /** 兼容旧版单图字段（默认同步为 photoDataUrls[0]） */
  readonly photoDataUrl?: string;
  /** 多图数组（最多 9 张，按微信朋友圈九宫格排版） */
  readonly photoDataUrls?: readonly string[];
  readonly isPinned?: boolean;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
}

/** 每日 24:00 日终结算（星露谷风格）单日统计档案 */
export interface DailyLitNodeEntry {
  readonly id: EntityId;
  readonly nodeType: WorldNodeType;
  readonly title: string;
  readonly continentName: string;
}

export interface DailyCompletedBountyEntry {
  readonly id: EntityId;
  readonly title: string;
  readonly difficulty: BountyDifficulty;
}

export interface DailyCompletedHabitEntry {
  readonly name: string;
  readonly category: HabitCategory;
}

export interface DailyActivityRecord {
  readonly date: string;
  readonly earnedAether: number;
  readonly earnedStardust: number;
  readonly earnedObsidian: number;
  readonly earnedInsightShards: number;
  readonly focusSeconds: number;
  readonly focusSessionsCount: number;
  readonly litNodes: readonly DailyLitNodeEntry[];
  readonly completedBounties: readonly DailyCompletedBountyEntry[];
  readonly completedHabits: readonly DailyCompletedHabitEntry[];
}

/** 通关整片科目大陆后颁发的荣誉纪念记录（用于解锁免费纪念碑与拓荒编年史） */
export interface ClearedContinentRecord {
  readonly continentId: EntityId;
  readonly continentName: string;
  readonly civilizationStyle: CivilizationStyle;
  readonly biomeType: BiomeType;
  readonly clearedAt: ISODateString;
  readonly totalFocusSeconds: number;
  readonly litNodeCount: number;
  readonly completedBountyCount: number;
}

/** 仓库物产分类：作物种子 / 农田作物 / 畜牧产物 / 料理佳肴 */
export type WarehouseItemCategory = 'seed' | 'crop' | 'livestock_product' | 'dish';

/** 可经由远航帆船或大陆宝箱解锁的农牧与食谱稀有大类 */
export type AgroUnlockCategory = 'seed' | 'livestock' | 'recipe';

/** 仓库物品统一编码（强类型枚举） */
export type WarehouseItemId =
  | 'seed_star_wheat'
  | 'seed_frost_berry'
  | 'seed_golden_corn'
  | 'seed_luminous_shroom'
  | 'seed_amethyst_grape'
  | 'seed_sun_pumpkin'
  | 'crop_star_wheat'
  | 'crop_frost_berry'
  | 'crop_golden_corn'
  | 'crop_luminous_shroom'
  | 'crop_amethyst_grape'
  | 'crop_sun_pumpkin'
  | 'prod_star_egg'
  | 'prod_cloud_wool'
  | 'prod_morning_milk'
  | 'prod_star_honey'
  | 'prod_star_truffle'
  | 'meat_star_chicken'
  | 'meat_cloud_mutton'
  | 'meat_morning_beef'
  | 'meat_royal_jelly'
  | 'meat_boar_pork'
  | 'dish_wheat_bread'
  | 'dish_milk_omelette'
  | 'dish_berry_tart'
  | 'dish_roast_chicken'
  | 'dish_braised_mutton'
  | 'dish_beef_steak'
  | 'dish_honey_pancake'
  | 'dish_moon_stew'
  | 'dish_truffle_feast'
  | 'dish_starlight_cake'
  | 'dish_truffle_roast_pork'
  | 'dish_royal_meat_platter';

/** 牧场可驯养牲畜品种编码 */
export type LivestockSpeciesId =
  | 'livestock_star_hen'
  | 'livestock_cloud_sheep'
  | 'livestock_milk_cow'
  | 'livestock_honey_bee'
  | 'livestock_truffle_boar';

/** 牧场中驯养的单个牲畜个体（购买幼崽直接进入牧场，不入仓库） */
export interface PastureAnimal {
  readonly id: EntityId;
  readonly speciesId: LivestockSpeciesId;
  readonly name: string;
  readonly stage: 'juvenile' | 'adult';
  /** 幼年成长进度（0~100，满 100 成年） */
  readonly growthProgress: number;
  /** 成年后畜产品产出进度（0~100，满 100 可收集入库） */
  readonly produceProgress: number;
  /** 成年后已完成的畜牧产物收获次数（达到品种上限后进入出栏状态，最终收获对应肉类/珍品） */
  readonly produceCyclesDone?: number;
  /** 最近一次参与繁殖的时间戳（毫秒），用于温和冷却 */
  readonly lastBredAtMs?: number;
  readonly createdAt: ISODateString;
}

/** 暖灯小馆供餐策略：smart = 日常省粮模式（按缺口智能选菜），feast = 盛宴狂欢模式（优先顶级料理拉满美食余韵） */
export type TavernServingMode = 'smart' | 'feast';

/** 丰饶物产库（原星麦谷仓）存粮、分类仓库库存、餐馆菜品、牧场动物与稀有农牧解锁 */
export interface HomelandGranaryState {
  /** 兼容旧字段：旧存档星麦储量（自动同步至 items.crop_star_wheat） */
  readonly storedGrain: number;
  /** 分类存放于「丰饶物产库」的全部种子、作物、畜牧产物与高级料理 */
  readonly items?: Readonly<Partial<Record<WarehouseItemId, number>>>;
  /** 已摆上「暖灯小馆」餐台供居民消耗的食物库存 */
  readonly tavernMenu?: Readonly<Partial<Record<WarehouseItemId, number>>>;
  /** 暖灯小馆供餐策略（默认 'smart' 日常省粮模式） */
  readonly tavernServingMode?: TavernServingMode;
  /** 当前「星辉牧场」中驯养的全部牲畜个体 */
  readonly pastureAnimals?: readonly PastureAnimal[];
  /** 已通过远航帆船或大陆宝箱解锁的稀有种子 / 稀有牲畜 / 高级食谱 ID */
  readonly unlockedAgroIds?: readonly string[];
  /** 为下次/当前探索者帆船航程补给的远航干粮份数（每份 +25% 帆船星尘收益，上限 2 份） */
  readonly fleetRationStacks: number;
  /** 全岛「工匠热茶」鼓舞到期时间（生效期间建造、农田生长与牧场产出速度 +50%） */
  readonly teaBuffExpiresAt: ISODateString | null;
  /** 为三期黑曜城墙守城战储备的战备军粮份数 */
  readonly battleRations: number;
  /** 最近一次举办「主岛丰收茶会」的本地日期 YYYY-MM-DD（每日限 1 次） */
  readonly lastTeaPartyDate: string | null;
  /** 累计成功入仓的农产品总量 */
  readonly totalGrainHarvested: number;
  /** 历史因幸福度归零离开主城的居民计数（用于区分“老存档初次迁移”与“居民全部离开后的零人口态”） */
  readonly departedCitizensCount?: number;
  /** 因幸福度归零离开主城、等待在「拓荒驿馆」花费更多资源请回的居民名录 */
  readonly departedCitizens?: readonly DepartedCitizenRecord[];
  /** 最近一次推进全天候主城生活经济（居民餐馆消耗、幸福度演化与牧场产出）的墙钟毫秒时间戳 */
  readonly lastLivingEconomyAtMs?: number;
}

/** AI 模型服务商一键预设编码（均走标准 OpenAI Chat Completions 兼容协议） */
export type AiProviderPresetId =
  | 'siliconflow'
  | 'deepseek'
  | 'zhipu'
  | 'gemini'
  | 'ollama'
  | 'custom';

/** 语音转文字（ASR / STT）服务商预设编码 */
export type AsrProviderPresetId =
  | 'siliconflow'
  | 'deepseek'
  | 'openai_compat'
  | 'browser_speech';

/** AI 居民助手、水课代听 ASR 与 Obsidian GitHub 私人仓库配置（仅存本机与当前登录账号的私有云存档，绝不进入 Git） */
export interface AiResidentSettings {
  readonly providerPreset: AiProviderPresetId;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  /** 语音转文字（ASR）服务商预设（水课代听专用，默认硅基流动免费 SenseVoiceSmall） */
  readonly asrProviderPreset?: AsrProviderPresetId;
  /** 语音转文字接口地址（留空则按预设自动填充） */
  readonly asrBaseUrl?: string;
  /** 语音转文字独立 API Key（留空且与对话模型同服务商时自动复用 apiKey） */
  readonly asrApiKey?: string;
  /** 语音转文字模型名（如 FunAudioLLM/SenseVoiceSmall / deepseek-asr / whisper-1） */
  readonly asrModel?: string;
  /** Obsidian GitHub 私人仓库，如 "owner/my-obsidian-vault" */
  readonly obsidianRepo: string;
  /** 分支名（默认 main） */
  readonly obsidianBranch: string;
  /** GitHub Fine-grained Personal Access Token（只读引用需 Contents: Read-only；写入指定目录需 Read and write） */
  readonly obsidianToken: string;
  /** 可选 GitHub API 基础地址/代理（留空默认 https://api.github.com） */
  readonly obsidianApiBase?: string;
  /** 科目大陆 ID → 关联的一个或多个 Obsidian 文件夹路径映射（兼容旧版单字符串与新版多目录数组） */
  readonly continentFolders?: Readonly<Record<EntityId, string | readonly string[]>>;
  /** 允许 AI / 水课纪要写入新笔记的 Obsidian 文件夹白名单（默认空数组 = 禁止任何写入，严禁越权改动其他目录） */
  readonly obsidianWriteFolders?: readonly string[];
}

/** 伴读伙伴每日纪要提醒缓存（按自然日缓存，每天最多调用 1 次 AI；未配 API 时自动使用本地引擎生成） */
export interface DailyBriefingCache {
  readonly dateYmd: string;
  readonly citizenId: EntityId;
  readonly mode: 'ai' | 'local';
  readonly headline: string;
  readonly bullets: readonly string[];
  readonly obsidianHighlights?: readonly string[];
  readonly updatedAt: ISODateString;
}

export interface AiBeaconSuggestion {
  readonly title: string;
  readonly description: string;
}

export interface AiKeypointSuggestion {
  readonly title: string;
  readonly summary: string;
}

export interface AiScheduleProposal {
  readonly title: string;
  readonly description: string;
  readonly deadlineYmd: string;
  readonly difficulty: 'easy' | 'medium' | 'hard';
  readonly scheduledDates: readonly string[];
  readonly subtasks: readonly string[];
}

export type SmartReminderKind = 'daily' | 'deadline' | 'event';

export interface SmartReminder {
  readonly id: EntityId;
  readonly title: string;
  readonly note?: string;
  readonly kind: SmartReminderKind;
  readonly enabled: boolean;
  /** 'daily' 每日固定提醒时刻（HH:mm，如 "22:00"） */
  readonly dailyTime?: string;
  /** 'daily' 重复星期（0=周日..6=周六，空数组或省略代表每天） */
  readonly repeatWeekdays?: readonly number[];
  /** 'deadline' 截止时间（本地日期时间字符串，如 "2026-12-20T23:59"） */
  readonly deadlineAt?: string;
  /** 'deadline' 截止前低频提醒间隔（小时，默认 12，夜间 23:00-08:00 静默） */
  readonly intervalHours?: number;
  /** 'event' 会议/活动开始时间（本地日期时间字符串，如 "2026-12-20T14:00"） */
  readonly eventStartAt?: string;
  /** 'event' 可选结束时间（本地日期时间字符串，如 "2026-12-20T15:30"） */
  readonly eventEndAt?: string;
  /** 'event' 会议开始前提前提醒的分钟数列表（默认 [30, 10]） */
  readonly leadMinutes?: readonly number[];
  readonly createdBy?: 'user' | 'ai';
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
}

export type AiReminderOpAction = 'create' | 'update' | 'delete';

export interface AiReminderOperation {
  readonly action: AiReminderOpAction;
  readonly reminderId?: string;
  readonly matchTitle?: string;
  readonly title?: string;
  readonly note?: string;
  readonly kind?: SmartReminderKind;
  readonly enabled?: boolean;
  readonly dailyTime?: string;
  readonly repeatWeekdays?: readonly number[];
  readonly deadlineAt?: string;
  readonly intervalHours?: number;
  readonly eventStartAt?: string;
  readonly eventEndAt?: string;
  readonly leadMinutes?: readonly number[];
}

export interface AiRolloverBreakdown {
  readonly bountyId: string;
  readonly bountyTitle: string;
  readonly microSteps: readonly string[];
}

export interface ResidentActionBundle {
  readonly beacons?: readonly AiBeaconSuggestion[];
  readonly keypoints?: readonly AiKeypointSuggestion[];
  readonly schedule?: AiScheduleProposal | null;
  readonly rolloverBreakdown?: AiRolloverBreakdown | null;
  readonly reminderOps?: readonly AiReminderOperation[];
}

export interface ResidentChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly mode: 'ai' | 'local';
  readonly attachedNotes?: readonly string[];
  readonly actions?: ResidentActionBundle;
  /** 已经落盘执行过的结构化动作键（跨重开与跨端防重种植） */
  readonly appliedActionKeys?: readonly string[];
  /** AI 自动执行提醒增删改后的执行摘要 */
  readonly executedReminderSummary?: readonly string[];
  readonly fallbackNotice?: string;
  /** 发起该轮提问时锁定的科目大陆 ID 与名称（确保一键种灯塔严格落在提问时的目标大陆） */
  readonly contextContinentId?: EntityId | null;
  readonly contextContinentName?: string;
  readonly createdAt: string;
}

/** 拾光摘录阁：灵感片段摘抄分类 */
export type ExcerptCategory = 'book' | 'article' | 'podcast' | 'lecture' | 'thought' | 'other';

export const EXCERPT_CATEGORY_META: Readonly<
  Record<ExcerptCategory, { readonly label: string; readonly icon: string; readonly badgeCls: string }>
> = {
  book: {
    label: '书摘',
    icon: '📖',
    badgeCls: 'border-amber-400/40 bg-amber-500/18 text-amber-200',
  },
  article: {
    label: '文章/博客',
    icon: '📰',
    badgeCls: 'border-sky-400/40 bg-sky-500/18 text-sky-200',
  },
  lecture: {
    label: '课程/讲座',
    icon: '🎓',
    badgeCls: 'border-violet-400/40 bg-violet-500/18 text-violet-200',
  },
  podcast: {
    label: '播客/视频',
    icon: '🎧',
    badgeCls: 'border-emerald-400/40 bg-emerald-500/18 text-emerald-200',
  },
  thought: {
    label: '灵光一闪',
    icon: '💡',
    badgeCls: 'border-rose-400/40 bg-rose-500/18 text-rose-200',
  },
  other: {
    label: '其他拾遗',
    icon: '✨',
    badgeCls: 'border-slate-400/35 bg-slate-500/18 text-slate-200',
  },
};

/** 拾光摘录阁中珍藏的一段启发摘抄 */
export interface InspirationExcerpt {
  readonly id: EntityId;
  /** 摘抄原文片段（支持 Markdown 与 LaTeX 公式） */
  readonly quote: string;
  /** 出处/书名/文章标题（可选） */
  readonly source?: string;
  /** 作者/讲者（可选） */
  readonly author?: string;
  /** 我的思考与批注（可选） */
  readonly reflection?: string;
  /** 分类 */
  readonly category: ExcerptCategory;
  /** 自定义标签列表 */
  readonly tags: readonly string[];
  /** 是否收藏置顶 */
  readonly isPinned?: boolean;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
}

/** 可完整持久化与同步的世界状态快照 */
export interface WorldSnapshot {
  readonly schemaVersion: number;
  readonly userId: EntityId;
  readonly displayName: string;
  readonly homeland: HomelandProfile;
  readonly continents: readonly Continent[];
  readonly chapters: readonly CourseChapter[];
  readonly ruins: readonly ContinentRuin[];
  readonly nodes: readonly WorldNode[];
  readonly obelisks: readonly TeleportObelisk[];
  readonly buildings: readonly HomelandBuilding[];
  readonly homelandLinks: readonly HomelandLink[];
  readonly bounties: readonly CityBounty[];
  readonly habitState: HabitState;
  readonly customHabits?: readonly CustomHabitItem[];
  readonly habitLogs: readonly HabitLog[];
  readonly unlockedBlueprints: readonly UnlockedBlueprint[];
  readonly clearedContinents?: readonly ClearedContinentRecord[];
  readonly citizens?: readonly HomelandCitizen[];
  /** 当前在「拓荒驿馆」选定的专注伴读伙伴居民 ID */
  readonly studyCompanionId?: EntityId | null;
  /** 星麦谷仓存粮与干粮/热茶/军粮状态 */
  readonly granaryState?: HomelandGranaryState;
  readonly museumWings?: readonly MuseumWing[];
  readonly museumExhibits?: readonly MuseumExhibit[];
  readonly timeCapsules?: readonly TimeCapsuleLetter[];
  readonly milestoneMoments?: readonly MilestoneMoment[];
  /** 拾光摘录阁：珍藏的启发片段与个人批注列表（随云端快照多端同步） */
  readonly inspirationExcerpts?: readonly InspirationExcerpt[];
  /** 星历日程总览自定义拖拽排序（key 为 'all' 或 'day:YYYY-MM-DD'，值为 'bounty:<id>' / 'node:<id>' 顺序列表） */
  readonly scheduleTaskOrder?: Readonly<Record<string, readonly string[]>>;
  readonly dailyStatsByDate?: Readonly<Record<string, DailyActivityRecord>>;
  /** 最近一次活跃的本地日期 YYYY-MM-DD（用于跨 24:00 触发一日结算页面） */
  readonly lastActiveDate?: string | null;
  /** 最近一次已弹窗展示过日终结算的本地日期 YYYY-MM-DD */
  readonly lastDailySummaryDate?: string | null;
  readonly lastObservatoryEchoDate?: string | null;
  /** 正在进行中的跨端实时专注会话（空闲或已结算时为 null） */
  readonly activeFocusSession?: FocusSession | null;
  /** AI 居民模型与 Obsidian 私人仓库配置（随私有账号云同步，未配 API Key 时自动走本地离线伴学引擎） */
  readonly aiSettings?: AiResidentSettings;
  /** 当日伴读纪要提醒缓存（按自然日缓存，防止重复消耗 Token） */
  readonly dailyBriefingCache?: DailyBriefingCache | null;
  /** 居民伴读多端同步聊天记录（按居民 ID 索引，每位居民保留最近 60 条，随云端快照多端实时同步） */
  readonly residentChatHistories?: Readonly<Record<EntityId, readonly ResidentChatMessage[]>>;
  /** 智能手机通知提醒列表（不预设任何默认项，支持手动或 AI 自动增删改，多端云同步至手机端原生推送） */
  readonly smartReminders?: readonly SmartReminder[];
  /** 最近一次「必要业务改动」的时间戳（毫秒纪元，用于多端同步“时间戳靠后覆盖靠前”仲裁） */
  readonly worldEditedAtMs?: number;
  readonly lastSyncedAt: ISODateString | null;
}
