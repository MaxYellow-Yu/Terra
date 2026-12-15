import type {
  AgroUnlockCategory,
  LivestockSpeciesId,
  WarehouseItemCategory,
  WarehouseItemId,
} from '@/types/world';

export interface WarehouseItemDef {
  readonly id: WarehouseItemId;
  readonly category: WarehouseItemCategory;
  readonly name: string;
  readonly icon: string;
  readonly description: string;
  /** 在「拓荒集市」购买单价（以太结晶）；不可购买时为 undefined */
  readonly buyPriceAether?: number;
  /** 在「拓荒集市」出售单价（以太结晶）；不可出售时为 undefined */
  readonly sellPriceAether?: number;
  /** 在「暖灯小馆」供居民食用时恢复的幸福度（不可食用则为 undefined） */
  readonly happinessBoost?: number;
  /** 仅种子项：种下后长出的对应作物 ID */
  readonly growsIntoCropId?: WarehouseItemId;
  /** 仅作物项：对应的种子 ID */
  readonly seedId?: WarehouseItemId;
  /** 仅作物项：生长速率倍率（默认 1.0） */
  readonly growthRateMult?: number;
  /** 仅作物项：普通居民 / 农夫 / 大师农夫单次收获份数 */
  readonly harvestYield?: readonly [number, number, number];
  /** 是否需要通过远航帆船或大陆宝箱解锁（解锁前不可在集市购买） */
  readonly isRareUnlock?: boolean;
  /** 解锁时对应的大类标识 */
  readonly unlockCategory?: AgroUnlockCategory;
}

export interface LivestockSpeciesDef {
  readonly id: LivestockSpeciesId;
  readonly name: string;
  readonly babyName: string;
  readonly icon: string;
  readonly description: string;
  readonly buyPriceAether: number;
  readonly productItemId: WarehouseItemId;
  readonly productYield: number;
  /** 成年所需生长基准秒数（受专注大幅加速） */
  readonly matureDurationSec: number;
  /** 成年后每次产出基准秒数（受专注大幅加速） */
  readonly produceDurationSec: number;
  /** 繁殖 1 只幼崽所需消耗的谷仓作物饲料 */
  readonly breedFeedCost: Readonly<Partial<Record<WarehouseItemId, number>>>;
  /** 是否需要通过远航或宝箱解锁 */
  readonly isRareUnlock?: boolean;
}

export interface CulinaryRecipeDef {
  readonly id: WarehouseItemId;
  readonly name: string;
  readonly icon: string;
  readonly tier: 'basic' | 'advanced' | 'gourmet';
  readonly description: string;
  readonly ingredients: Readonly<Partial<Record<WarehouseItemId, number>>>;
  readonly outputQty: number;
  readonly happinessBoost: number;
  readonly isRareUnlock?: boolean;
}

export const WAREHOUSE_ITEMS: readonly WarehouseItemDef[] = [
  // ==================== 🌱 作物种子（6 种：2 基础 + 4 远航/宝箱稀有） ====================
  {
    id: 'seed_star_wheat',
    category: 'seed',
    name: '星麦种子',
    icon: '🌱',
    description: '最基础耐寒的星海麦种，种在农田上后吸收星光快速抽穗。',
    buyPriceAether: 6,
    sellPriceAether: 3,
    growsIntoCropId: 'crop_star_wheat',
  },
  {
    id: 'seed_frost_berry',
    category: 'seed',
    name: '霜露浆果种',
    icon: '🫘',
    description: '结出酸甜冰润浆果的灌木种苗，是甜挞与蛋糕的常用原料。',
    buyPriceAether: 10,
    sellPriceAether: 5,
    growsIntoCropId: 'crop_frost_berry',
  },
  {
    id: 'seed_golden_corn',
    category: 'seed',
    name: '黄金星玉米种',
    icon: '🌽',
    description: '【稀有种子】远航或宝箱发现的高产金穗玉米种，市价与饱腹度极佳。',
    buyPriceAether: 14,
    sellPriceAether: 7,
    growsIntoCropId: 'crop_golden_corn',
    isRareUnlock: true,
    unlockCategory: 'seed',
  },
  {
    id: 'seed_luminous_shroom',
    category: 'seed',
    name: '荧光菌菇孢子',
    icon: '🍄',
    description: '【稀有种子】夜光菌丝孢子，长成的荧光菌菇是月光浓汤的灵魂食材。',
    buyPriceAether: 18,
    sellPriceAether: 9,
    growsIntoCropId: 'crop_luminous_shroom',
    isRareUnlock: true,
    unlockCategory: 'seed',
  },
  {
    id: 'seed_amethyst_grape',
    category: 'seed',
    name: '秘林紫葡藤苗',
    icon: '🍇',
    description: '【稀有种子】晶莹如星辰的紫葡藤苗，用于酿制顶阶星穹幻彩蛋糕。',
    buyPriceAether: 22,
    sellPriceAether: 11,
    growsIntoCropId: 'crop_amethyst_grape',
    isRareUnlock: true,
    unlockCategory: 'seed',
  },
  {
    id: 'seed_sun_pumpkin',
    category: 'seed',
    name: '旭日星瓜种',
    icon: '🎃',
    description: '【稀有种子】沉甸甸的金色星瓜，集市收购价极高的珍贵经济作物。',
    buyPriceAether: 26,
    sellPriceAether: 13,
    growsIntoCropId: 'crop_sun_pumpkin',
    isRareUnlock: true,
    unlockCategory: 'seed',
  },

  // ==================== 🌾 农田作物（6 种） ====================
  {
    id: 'crop_star_wheat',
    category: 'crop',
    name: '金黄星麦',
    icon: '🌾',
    description: '泛着微光的金黄麦穗，既可烘焙软包、酿茶备粮，也可作牧场饲料。',
    sellPriceAether: 5,
    happinessBoost: 5,
    seedId: 'seed_star_wheat',
    growthRateMult: 1.0,
    harvestYield: [3, 5, 7],
  },
  {
    id: 'crop_frost_berry',
    category: 'crop',
    name: '霜露浆果',
    icon: '🫐',
    description: '清甜多汁的冰蓝浆果，直接食用提神，烘焙成霜莓麦挞风味绝佳。',
    sellPriceAether: 8,
    happinessBoost: 7,
    seedId: 'seed_frost_berry',
    growthRateMult: 0.9,
    harvestYield: [3, 4, 6],
  },
  {
    id: 'crop_golden_corn',
    category: 'crop',
    name: '黄金星玉米',
    icon: '🌽',
    description: '颗粒饱满如琥珀的甜玉米，炖汤与出售皆为上选。',
    sellPriceAether: 13,
    happinessBoost: 8,
    seedId: 'seed_golden_corn',
    growthRateMult: 0.85,
    harvestYield: [3, 5, 7],
  },
  {
    id: 'crop_luminous_shroom',
    category: 'crop',
    name: '荧光菌菇',
    icon: '🍄',
    description: '夜晚散发幽蓝星光的奇幻鲜菇，鲜味浓郁。',
    sellPriceAether: 17,
    happinessBoost: 6,
    seedId: 'seed_luminous_shroom',
    growthRateMult: 0.8,
    harvestYield: [2, 4, 5],
  },
  {
    id: 'crop_amethyst_grape',
    category: 'crop',
    name: '秘林紫葡',
    icon: '🍇',
    description: '如紫水晶般剔透的星海珍果，满口清香。',
    sellPriceAether: 22,
    happinessBoost: 10,
    seedId: 'seed_amethyst_grape',
    growthRateMult: 0.75,
    harvestYield: [2, 4, 5],
  },
  {
    id: 'crop_sun_pumpkin',
    category: 'crop',
    name: '旭日星瓜',
    icon: '🎃',
    description: '饱满香甜的大金瓜，在拓荒集市极受商队欢迎。',
    sellPriceAether: 28,
    happinessBoost: 10,
    seedId: 'seed_sun_pumpkin',
    growthRateMult: 0.7,
    harvestYield: [2, 3, 5],
  },

  // ==================== 🥛 畜牧产物（5 种） ====================
  {
    id: 'prod_star_egg',
    category: 'livestock_product',
    name: '星光蛋',
    icon: '🥚',
    description: '星羽母鸡产下的温热鸡蛋，蛋壳带着淡金星斑，百搭烹饪原料。',
    sellPriceAether: 9,
    happinessBoost: 6,
  },
  {
    id: 'prod_cloud_wool',
    category: 'livestock_product',
    name: '云绒毛',
    icon: '🧶',
    description: '云绒绵羊剪下的轻柔白绒，在拓荒集市可卖出可观的以太结晶。',
    sellPriceAether: 16,
  },
  {
    id: 'prod_morning_milk',
    category: 'livestock_product',
    name: '晨露鲜奶',
    icon: '🥛',
    description: '晨露奶牛产出的醇香鲜奶，奶香浓郁，是甜点与浓汤的基底。',
    sellPriceAether: 14,
    happinessBoost: 8,
  },
  {
    id: 'prod_star_honey',
    category: 'livestock_product',
    name: '星露蜂蜜',
    icon: '🍯',
    description: '【珍稀畜产】星露蜂群采撷花蜜酿成的琉璃花蜜，甜而不腻。',
    sellPriceAether: 24,
    happinessBoost: 11,
  },
  {
    id: 'prod_star_truffle',
    category: 'livestock_product',
    name: '秘林黑松露',
    icon: '🌰',
    description: '【珍稀畜产】秘林松露豚拱出的顶级奇香珍馐，价值连城。',
    sellPriceAether: 38,
  },

  // ==================== 🍲 料理佳肴（7 种：3 基础 + 4 远航/宝箱高级配方） ====================
  {
    id: 'dish_wheat_bread',
    category: 'dish',
    name: '金穗软包',
    icon: '🥖',
    description: '刚出炉的松软麦香面包，居民日常最踏实的温暖主食。',
    sellPriceAether: 14,
    happinessBoost: 14,
  },
  {
    id: 'dish_milk_omelette',
    category: 'dish',
    name: '星光蛋奶卷',
    icon: '🍳',
    description: '鲜奶与星光蛋小火煎成的嫩滑厚蛋卷，香气四溢。',
    sellPriceAether: 26,
    happinessBoost: 22,
  },
  {
    id: 'dish_berry_tart',
    category: 'dish',
    name: '霜莓麦挞',
    icon: '🥧',
    description: '酥脆麦皮包裹酸甜冰蓝浆果，下午茶最受欢迎的点心。',
    sellPriceAether: 30,
    happinessBoost: 28,
  },
  {
    id: 'dish_honey_pancake',
    category: 'dish',
    name: '星露蜂蜜松饼',
    icon: '🥞',
    description: '【进阶配方】淋满晶莹星露蜂蜜的云朵厚松饼，吃一口幸福感爆棚。',
    sellPriceAether: 48,
    happinessBoost: 38,
    isRareUnlock: true,
    unlockCategory: 'recipe',
  },
  {
    id: 'dish_moon_stew',
    category: 'dish',
    name: '月光菌菇浓汤',
    icon: '🍲',
    description: '【进阶配方】荧光菌菇与金玉米文火慢熬的奶白浓汤，暖胃又治愈。',
    sellPriceAether: 54,
    happinessBoost: 44,
    isRareUnlock: true,
    unlockCategory: 'recipe',
  },
  {
    id: 'dish_truffle_feast',
    category: 'dish',
    name: '秘林松露盛宴',
    icon: '🍽️',
    description: '【传奇配方】现刨秘林黑松露佐鲜奶滑蛋与烤麦片，顶级御膳享受！',
    sellPriceAether: 78,
    happinessBoost: 58,
    isRareUnlock: true,
    unlockCategory: 'recipe',
  },
  {
    id: 'dish_starlight_cake',
    category: 'dish',
    name: '星穹幻彩蛋糕',
    icon: '🎂',
    description: '【传奇配方】紫葡、霜莓与星露蜂蜜织就的梦幻星海蛋糕，堪称幸福巅峰！',
    sellPriceAether: 88,
    happinessBoost: 66,
    isRareUnlock: true,
    unlockCategory: 'recipe',
  },
];

export const LIVESTOCK_CATALOG: readonly LivestockSpeciesDef[] = [
  {
    id: 'livestock_star_hen',
    name: '星羽母鸡',
    babyName: '星羽雏鸡',
    icon: '🐔',
    description: '性情温顺的羽毛小鸡，成年后定期产下温热「星光蛋」。',
    buyPriceAether: 22,
    productItemId: 'prod_star_egg',
    productYield: 2,
    matureDurationSec: 120,
    produceDurationSec: 95,
    breedFeedCost: { crop_star_wheat: 2 },
  },
  {
    id: 'livestock_cloud_sheep',
    name: '云绒绵羊',
    babyName: '云绒羊羔',
    icon: '🐑',
    description: '毛茸茸如云朵般的小羊，成年后定期收获高价值的「云绒毛」。',
    buyPriceAether: 30,
    productItemId: 'prod_cloud_wool',
    productYield: 2,
    matureDurationSec: 150,
    produceDurationSec: 115,
    breedFeedCost: { crop_star_wheat: 2 },
  },
  {
    id: 'livestock_milk_cow',
    name: '晨露奶牛',
    babyName: '晨露牛犊',
    icon: '🐄',
    description: '温和健壮的牧场奶牛，成年后产出香醇「晨露鲜奶」。',
    buyPriceAether: 38,
    productItemId: 'prod_morning_milk',
    productYield: 2,
    matureDurationSec: 170,
    produceDurationSec: 125,
    breedFeedCost: { crop_star_wheat: 3 },
  },
  {
    id: 'livestock_honey_bee',
    name: '星露蜂群',
    babyName: '星露幼蜂箱',
    icon: '🐝',
    description: '【稀有牲畜】远航/宝箱发现的奇幻蜜蜂，酿造珍贵「星露蜂蜜」。',
    buyPriceAether: 48,
    productItemId: 'prod_star_honey',
    productYield: 2,
    matureDurationSec: 150,
    produceDurationSec: 120,
    breedFeedCost: { crop_frost_berry: 2 },
    isRareUnlock: true,
  },
  {
    id: 'livestock_truffle_boar',
    name: '秘林松露豚',
    babyName: '秘林幼豚',
    icon: '🐗',
    description: '【稀有牲畜】嗅觉敏锐的森林小猪，成年后能寻得顶级「秘林黑松露」！',
    buyPriceAether: 65,
    productItemId: 'prod_star_truffle',
    productYield: 1,
    matureDurationSec: 185,
    produceDurationSec: 150,
    breedFeedCost: { crop_star_wheat: 2, crop_frost_berry: 2 },
    isRareUnlock: true,
  },
];

export const CULINARY_RECIPES: readonly CulinaryRecipeDef[] = [
  {
    id: 'dish_wheat_bread',
    name: '金穗软包',
    icon: '🥖',
    tier: 'basic',
    description: '用金黄星麦现烤的松软面包，基础饱腹。',
    ingredients: { crop_star_wheat: 2 },
    outputQty: 2,
    happinessBoost: 14,
  },
  {
    id: 'dish_milk_omelette',
    name: '星光蛋奶卷',
    icon: '🍳',
    tier: 'basic',
    description: '星光蛋与晨露鲜奶的经典早餐搭配。',
    ingredients: { prod_star_egg: 1, prod_morning_milk: 1 },
    outputQty: 2,
    happinessBoost: 22,
  },
  {
    id: 'dish_berry_tart',
    name: '霜莓麦挞',
    icon: '🥧',
    tier: 'basic',
    description: '酸甜霜露浆果点缀酥脆星麦挞底。',
    ingredients: { crop_star_wheat: 1, crop_frost_berry: 1, prod_star_egg: 1 },
    outputQty: 2,
    happinessBoost: 28,
  },
  {
    id: 'dish_honey_pancake',
    name: '星露蜂蜜松饼',
    icon: '🥞',
    tier: 'advanced',
    description: '【进阶配方】蓬松奶香松饼淋上晶莹星露蜂蜜。',
    ingredients: { crop_star_wheat: 1, prod_star_honey: 1, prod_morning_milk: 1 },
    outputQty: 2,
    happinessBoost: 38,
    isRareUnlock: true,
  },
  {
    id: 'dish_moon_stew',
    name: '月光菌菇浓汤',
    icon: '🍲',
    tier: 'advanced',
    description: '【进阶配方】荧光菌菇、金玉米与鲜奶慢炖的治愈浓汤。',
    ingredients: { crop_luminous_shroom: 1, crop_golden_corn: 1, prod_morning_milk: 1 },
    outputQty: 2,
    happinessBoost: 44,
    isRareUnlock: true,
  },
  {
    id: 'dish_truffle_feast',
    name: '秘林松露盛宴',
    icon: '🍽️',
    tier: 'gourmet',
    description: '【传奇配方】珍稀黑松露与蛋奶麦片打造的奢华大餐。',
    ingredients: {
      prod_star_truffle: 1,
      prod_star_egg: 1,
      prod_morning_milk: 1,
      crop_star_wheat: 1,
    },
    outputQty: 2,
    happinessBoost: 58,
    isRareUnlock: true,
  },
  {
    id: 'dish_starlight_cake',
    name: '星穹幻彩蛋糕',
    icon: '🎂',
    tier: 'gourmet',
    description: '【传奇配方】紫葡、霜莓、星露蜂蜜与星光蛋织就的梦幻甜品。',
    ingredients: {
      prod_star_honey: 1,
      crop_amethyst_grape: 1,
      crop_frost_berry: 1,
      prod_star_egg: 1,
    },
    outputQty: 2,
    happinessBoost: 66,
    isRareUnlock: true,
  },
];

const ITEM_MAP = new Map<WarehouseItemId, WarehouseItemDef>(
  WAREHOUSE_ITEMS.map((item) => [item.id, item]),
);
const LIVESTOCK_MAP = new Map<LivestockSpeciesId, LivestockSpeciesDef>(
  LIVESTOCK_CATALOG.map((sp) => [sp.id, sp]),
);
const RECIPE_MAP = new Map<WarehouseItemId, CulinaryRecipeDef>(
  CULINARY_RECIPES.map((r) => [r.id, r]),
);

export function getWarehouseItemDef(id: WarehouseItemId): WarehouseItemDef | undefined {
  return ITEM_MAP.get(id);
}

export function getLivestockSpeciesDef(id: LivestockSpeciesId): LivestockSpeciesDef | undefined {
  return LIVESTOCK_MAP.get(id);
}

export function getCulinaryRecipeDef(id: WarehouseItemId): CulinaryRecipeDef | undefined {
  return RECIPE_MAP.get(id);
}

/** 汇总所有可经由「探索者帆船远航 / 大陆遗迹宝箱」解锁的稀有种子、稀有动物与高级配方 */
export interface RareAgroUnlockEntry {
  readonly id: string;
  readonly category: AgroUnlockCategory;
  readonly label: string;
  readonly icon: string;
  readonly description: string;
}

export const ALL_RARE_AGRO_UNLOCKS: readonly RareAgroUnlockEntry[] = [
  ...WAREHOUSE_ITEMS.filter((i) => i.isRareUnlock && i.category === 'seed').map((i) => ({
    id: i.id,
    category: 'seed' as const,
    label: i.name,
    icon: i.icon,
    description: i.description,
  })),
  ...LIVESTOCK_CATALOG.filter((sp) => sp.isRareUnlock).map((sp) => ({
    id: sp.id,
    category: 'livestock' as const,
    label: sp.name,
    icon: sp.icon,
    description: sp.description,
  })),
  ...CULINARY_RECIPES.filter((r) => r.isRareUnlock).map((r) => ({
    id: r.id,
    category: 'recipe' as const,
    label: `食谱「${r.name}」`,
    icon: r.icon,
    description: r.description,
  })),
];

export function isAgroItemUnlocked(
  id: string,
  unlockedAgroIds: readonly string[] | undefined,
): boolean {
  const item = ITEM_MAP.get(id as WarehouseItemId);
  if (item) {
    return !item.isRareUnlock || Boolean(unlockedAgroIds?.includes(id));
  }
  const sp = LIVESTOCK_MAP.get(id as LivestockSpeciesId);
  if (sp) {
    return !sp.isRareUnlock || Boolean(unlockedAgroIds?.includes(id));
  }
  const rec = RECIPE_MAP.get(id as WarehouseItemId);
  if (rec) {
    return !rec.isRareUnlock || Boolean(unlockedAgroIds?.includes(id));
  }
  return true;
}

/** 计算仓库当前已存放物品总件数 */
export function computeWarehouseUsedSlots(
  items: Readonly<Partial<Record<WarehouseItemId, number>>> | undefined,
): number {
  if (!items) return 0;
  let total = 0;
  for (const qty of Object.values(items)) {
    if (typeof qty === 'number' && qty > 0) {
      total += Math.floor(qty);
    }
  }
  return total;
}

/** 根据种子 ID 获取对应作物 ID */
export function getCropIdForSeed(seedId: WarehouseItemId): WarehouseItemId | null {
  return ITEM_MAP.get(seedId)?.growsIntoCropId ?? null;
}

export const WAREHOUSE_CATEGORY_META: Readonly<
  Record<WarehouseItemCategory, { readonly label: string; readonly icon: string }>
> = {
  seed: { label: '作物种子', icon: '🌱' },
  crop: { label: '农田作物', icon: '🌾' },
  livestock_product: { label: '畜牧产物', icon: '🥛' },
  dish: { label: '料理佳肴', icon: '🍲' },
};
