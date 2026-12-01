import type {
  BuildingModuleType,
  CivilizationStyle,
  ResourceInventory,
  UnlockedBlueprint,
} from '@/types/world';

export type BuildingFunctionKind =
  | 'museum'
  | 'observatory'
  | 'alchemy'
  | 'time_capsule'
  | 'blueprint_codex';

export interface BuildingBlueprintDef {
  readonly moduleCode: string;
  readonly moduleType: BuildingModuleType;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly previewPath: string;
  readonly cost: Readonly<Partial<ResourceInventory>>;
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
  /** 若绑定文明风格，则需通过探索对应风格的大陆获得图纸解锁 */
  readonly requiredCivStyle?: CivilizationStyle;
}

/**
 * Homeland 模块化沙盒建造图鉴（基础构件 + 五大特殊功能建筑 + 八大文明风格解锁建筑）
 */
export const BUILDING_CATALOG: readonly BuildingBlueprintDef[] = [
  // ==================== 基础道路与城墙 ====================
  {
    moduleCode: 'road_glow_stone',
    moduleType: 'road',
    label: '发光石板路',
    shortLabel: '石板路',
    description: '手绘石板路径，支持链式连接，夜晚透出柔和以太微光。',
    previewPath: '/assets/sprites/build-road.png',
    cost: { aether: 15 },
    autoTile: 'road',
    emitsLight: 'cyan',
  },
  {
    moduleCode: 'road_floating_rail',
    moduleType: 'road',
    label: '悬浮光轨',
    shortLabel: '浮光轨',
    description: '高阶以太光轨路径，支持链式连通，夜晚流淌柔和星芒。',
    previewPath: '/assets/sprites/build-rail.png',
    cost: { aether: 25, stardust: 12 },
    autoTile: 'road',
    emitsLight: 'cyan',
  },
  {
    moduleCode: 'wall_obsidian',
    moduleType: 'wall',
    label: '黑曜石城墙',
    shortLabel: '黑曜墙',
    description: '将专注格挡的黑曜石筑成连贯防线，支持链式转角与单段拆除。',
    previewPath: '/assets/sprites/build-wall.png',
    cost: { obsidian: 18 },
    autoTile: 'wall',
  },

  // ==================== 五大特殊功能建筑 ====================
  {
    moduleCode: 'wonder_museum',
    moduleType: 'wonder',
    label: '拓荒博物院',
    shortLabel: '博物院',
    description: '【博物馆】分展区珍藏各大陆宝箱文物、帆船远航奇物，并支持上传个人实拍照片！',
    previewPath: '/assets/civs/classical-city.png',
    cost: { aether: 110, stardust: 65, obsidian: 45 },
    emitsLight: 'warm',
    visualScale: 2,
    functionalKind: 'museum',
    functionBadge: '博物馆 · 展区与摄影',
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
    description: '【资源转化】支持垂直堆叠的铁艺温室，可互换三源材料；堆叠越高（1~4层）转化率越高！',
    previewPath: '/assets/sprites/build-structure.png',
    cost: { aether: 55, stardust: 30 },
    stackable: true,
    emitsLight: 'emerald',
    functionalKind: 'alchemy',
    functionBadge: '资源互换工坊',
  },
  {
    moduleCode: 'structure_oriental_pavilion',
    moduleType: 'structure',
    label: '东方蓝图藏经阁',
    shortLabel: '藏经阁',
    description: '【文明图鉴】可叠建多层飞檐楼阁，查阅 8 大文明风格建筑图纸的收集与解锁线索。',
    previewPath: '/assets/sprites/build-pavilion.png',
    cost: { aether: 55, stardust: 36 },
    stackable: true,
    emitsLight: 'warm',
    functionalKind: 'blueprint_codex',
    functionBadge: '文明图纸图鉴',
  },
  {
    moduleCode: 'wonder_observatory',
    moduleType: 'wonder',
    label: '星穹观象台',
    shortLabel: '观象台',
    description: '【星象回顾】汇总全宇宙探索星象报告，并可每日随机重温一条过往顿悟笔记（间隔记忆）！',
    previewPath: '/assets/sprites/build-wonder.png',
    cost: { aether: 100, stardust: 60, obsidian: 40 },
    emitsLight: 'warm',
    visualScale: 1.5,
    functionalKind: 'observatory',
    functionBadge: '星象报告与顿悟回响',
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

  // ==================== 八大文明风格专属解锁建筑（探索对应大陆获得图纸） ====================
  {
    moduleCode: 'civ_clockwork_foundry',
    moduleType: 'wonder',
    label: '黄铜齿轮工坊',
    shortLabel: '齿轮工坊',
    description: '黄铜齿轮风大陆专属图纸：精密齿轮穹顶与蒸汽锻炉，探索黄铜齿轮风大陆解锁。',
    previewPath: '/assets/civs/clockwork-wonder.png',
    cost: { aether: 85, stardust: 48, obsidian: 36 },
    emitsLight: 'warm',
    requiredCivStyle: 'clockwork',
  },
  {
    moduleCode: 'civ_arcane_spire',
    moduleType: 'wonder',
    label: '秘法浮空星塔',
    shortLabel: '秘法星塔',
    description: '秘法浮空风大陆专属图纸：悬浮紫晶与奥术星环尖塔，探索秘法浮空风大陆解锁。',
    previewPath: '/assets/civs/arcane-wonder.png',
    cost: { aether: 85, stardust: 60, obsidian: 30 },
    emitsLight: 'cyan',
    requiredCivStyle: 'arcane',
  },
  {
    moduleCode: 'civ_oriental_sanctuary',
    moduleType: 'wonder',
    label: '东方飞檐星阁',
    shortLabel: '飞檐星阁',
    description: '东方古建筑风大陆专属图纸：重檐琉璃高阁，探索东方古建筑风大陆解锁。',
    previewPath: '/assets/civs/oriental-wonder.png',
    cost: { aether: 85, stardust: 55, obsidian: 36 },
    emitsLight: 'warm',
    requiredCivStyle: 'oriental',
  },
  {
    moduleCode: 'civ_cyber_matrix',
    moduleType: 'wonder',
    label: '赛博全息算力塔',
    shortLabel: '全息塔',
    description: '赛博电路风大陆专属图纸：霓虹光路与全息星核方碑，探索赛博电路风大陆解锁。',
    previewPath: '/assets/civs/cyber-wonder.png',
    cost: { aether: 92, stardust: 55, obsidian: 36 },
    emitsLight: 'cyan',
    requiredCivStyle: 'cyber',
  },
  {
    moduleCode: 'civ_classical_pantheon',
    moduleType: 'wonder',
    label: '古典大理石学园',
    shortLabel: '大理石殿',
    description: '古典大理石风大陆专属图纸：雪白柱廊与星辉神庙穹顶，探索古典大理石风大陆解锁。',
    previewPath: '/assets/civs/classical-wonder.png',
    cost: { aether: 85, stardust: 55, obsidian: 36 },
    emitsLight: 'warm',
    requiredCivStyle: 'classical',
  },
  {
    moduleCode: 'civ_abyssal_sanctum',
    moduleType: 'wonder',
    label: '深渊荧光潮汐亭',
    shortLabel: '荧光潮亭',
    description: '深渊荧光风大陆专属图纸：深海发光珊瑚与幽蓝水母尖顶，探索深渊荧光风大陆解锁。',
    previewPath: '/assets/civs/abyssal-wonder.png',
    cost: { aether: 85, stardust: 60, obsidian: 30 },
    emitsLight: 'emerald',
    requiredCivStyle: 'abyssal',
  },
  {
    moduleCode: 'civ_orbital_array',
    moduleType: 'wonder',
    label: '星环轨道观星站',
    shortLabel: '轨道星站',
    description: '星环轨道风大陆专属图纸：环形重力盘与深空射电阵列，探索星环轨道风大陆解锁。',
    previewPath: '/assets/civs/orbital-wonder.png',
    cost: { aether: 100, stardust: 62, obsidian: 45 },
    emitsLight: 'cyan',
    requiredCivStyle: 'orbital',
  },
  {
    moduleCode: 'civ_nordic_megalith',
    moduleType: 'wonder',
    label: '北欧符文巨石阵',
    shortLabel: '符文石阵',
    description: '北欧秘境巨石风大陆专属图纸：铭刻微光卢恩符文的极北圣石，探索北欧巨石风大陆解锁。',
    previewPath: '/assets/civs/nordic-wonder.png',
    cost: { aether: 80, stardust: 48, obsidian: 52 },
    emitsLight: 'cyan',
    requiredCivStyle: 'nordic',
  },
];

export const CIVILIZATION_BLUEPRINTS: readonly BuildingBlueprintDef[] =
  BUILDING_CATALOG.filter((item) => Boolean(item.requiredCivStyle));

export function getBlueprintDef(moduleCode: string): BuildingBlueprintDef | undefined {
  return BUILDING_CATALOG.find((item) => item.moduleCode === moduleCode);
}

/** 获取指定建筑在主城画布上的线性缩放系数（默认 1） */
export function getBuildingVisualScale(moduleCode: string): number {
  return getBlueprintDef(moduleCode)?.visualScale ?? 1;
}

export function getCivBlueprintForStyle(
  style: CivilizationStyle,
): BuildingBlueprintDef | undefined {
  return BUILDING_CATALOG.find((item) => item.requiredCivStyle === style);
}

export function isBlueprintUnlocked(
  def: BuildingBlueprintDef,
  unlockedBlueprints: readonly UnlockedBlueprint[],
): boolean {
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
    resources.obsidian >= (cost.obsidian ?? 0)
  );
}
