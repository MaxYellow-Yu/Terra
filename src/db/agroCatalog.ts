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
  /** 成年后最多可产出畜牧产物的次数；耗尽后进入出栏收获态，最终收获对应肉类/珍品并腾出畜栏 */
  readonly maxProduceCycles: number;
  /** 产期结束后最终出栏收获的肉类/珍品物产编码 */
  readonly finalHarvestItemId: WarehouseItemId;
  /** 最终出栏收获份数 */
  readonly finalHarvestYield: number;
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

/**
 * 农田全天候生长与居民照料速率常量（已调整为原本的 1/10，且支持在线与后台离线 24 小时持续推进）
 * - 自然生长：0.022 %/秒（基础作物约 75 分钟自然成熟）
 * - 普通居民照料：+0.15 %/秒
 * - 拓荒农夫 Lv.1 照料：+0.30 %/秒
 * - 大师农夫 Lv.2 照料：+0.42 %/秒
 */
export const FARMLAND_NATURAL_GROWTH_PER_SEC = 0.022;
export const FARMLAND_TEND_SPEED_NOVICE_PER_SEC = 0.15;
export const FARMLAND_TEND_SPEED_FARMER_PER_SEC = 0.3;
export const FARMLAND_TEND_SPEED_MASTER_FARMER_PER_SEC = 0.42;

export function getCitizenFarmTendSpeedPerSec(
  profession: string | undefined,
  professionTier: number | undefined,
): number {
  if (profession === 'farmer') {
    return (professionTier ?? 1) >= 2
      ? FARMLAND_TEND_SPEED_MASTER_FARMER_PER_SEC
      : FARMLAND_TEND_SPEED_FARMER_PER_SEC;
  }
  return FARMLAND_TEND_SPEED_NOVICE_PER_SEC;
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
  {
    id: 'meat_star_chicken',
    category: 'livestock_product',
    name: '嫩星鸡肉',
    icon: '🍗',
    description: '星羽母鸡完成产蛋期后收获的鲜嫩鸡肉，适合烤制迷迭香烤星鸡或集市出售。',
    sellPriceAether: 18,
  },
  {
    id: 'meat_cloud_mutton',
    category: 'livestock_product',
    name: '云绒鲜羊肉',
    icon: '🍖',
    description: '云绒绵羊完成产毛期后收获的鲜美羊肉，文火慢炖风味极佳。',
    sellPriceAether: 22,
  },
  {
    id: 'meat_morning_beef',
    category: 'livestock_product',
    name: '霜纹鲜牛肉',
    icon: '🥩',
    description: '晨露奶牛完成产奶期后收获的雪花纹理鲜牛肉，煎制牛排香气扑鼻。',
    sellPriceAether: 26,
  },
  {
    id: 'meat_royal_jelly',
    category: 'livestock_product',
    name: '凝光蜂王浆',
    icon: '🍮',
    description: '星露蜂群产蜜期圆满后凝结的顶级蜂王浆，滋补提神且适合烹制全肉盛宴！',
    sellPriceAether: 34,
    happinessBoost: 15,
  },
  {
    id: 'meat_boar_pork',
    category: 'livestock_product',
    name: '秘林霜花豚肉',
    icon: '🥓',
    description: '秘林松露豚完成寻露期后收获的珍贵霜花豚肉，带着淡淡松露香气。',
    sellPriceAether: 36,
  },

  // ==================== 🍲 料理佳肴（12 种：6 基础 + 6 远航/宝箱高级配方） ====================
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
    id: 'dish_roast_chicken',
    category: 'dish',
    name: '迷迭香烤星鸡',
    icon: '🍗',
    description: '嫩星鸡肉裹上星麦烤得金黄酥脆，肉汁充盈，居民赞不绝口。',
    sellPriceAether: 36,
    happinessBoost: 30,
  },
  {
    id: 'dish_braised_mutton',
    category: 'dish',
    name: '暖冬炖鲜羊排',
    icon: '🥘',
    description: '云绒鲜羊肉佐霜露浆果慢火焖炖，鲜嫩不膻、暖身舒心。',
    sellPriceAether: 42,
    happinessBoost: 34,
  },
  {
    id: 'dish_beef_steak',
    category: 'dish',
    name: '霜纹黑椒牛排',
    icon: '🥩',
    description: '厚切霜纹鲜牛肉配晨露奶香酱汁，满满一口扎实幸福感！',
    sellPriceAether: 50,
    happinessBoost: 40,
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
    id: 'dish_truffle_roast_pork',
    category: 'dish',
    name: '秘林黑松露烤豚',
    icon: '🍖',
    description: '【传奇配方】秘林霜花豚肉配黑松露与荧光菌菇炭火慢烤，外焦里嫩！',
    sellPriceAether: 84,
    happinessBoost: 62,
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
  {
    id: 'dish_royal_meat_platter',
    category: 'dish',
    name: '拓荒者全肉盛宴',
    icon: '👑',
    description: '【传奇配方】牛排、烤星鸡与凝光蜂王浆金玉米拼盘，吃一顿余韵满盈一整天！',
    sellPriceAether: 96,
    happinessBoost: 72,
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
    description: '性情温顺的羽毛小鸡，成年后可产 4 次「星光蛋」，产期结束后可收获「嫩星鸡肉」。',
    buyPriceAether: 22,
    productItemId: 'prod_star_egg',
    productYield: 2,
    maxProduceCycles: 4,
    finalHarvestItemId: 'meat_star_chicken',
    finalHarvestYield: 3,
    matureDurationSec: 1200,
    produceDurationSec: 9500,
    breedFeedCost: { crop_star_wheat: 2 },
  },
  {
    id: 'livestock_cloud_sheep',
    name: '云绒绵羊',
    babyName: '云绒羊羔',
    icon: '🐑',
    description: '毛茸茸如云朵般的小羊，成年后可产 4 次「云绒毛」，产期结束后可收获「云绒鲜羊肉」。',
    buyPriceAether: 30,
    productItemId: 'prod_cloud_wool',
    productYield: 2,
    maxProduceCycles: 4,
    finalHarvestItemId: 'meat_cloud_mutton',
    finalHarvestYield: 3,
    matureDurationSec: 1500,
    produceDurationSec: 11500,
    breedFeedCost: { crop_star_wheat: 2 },
  },
  {
    id: 'livestock_milk_cow',
    name: '晨露奶牛',
    babyName: '晨露牛犊',
    icon: '🐄',
    description: '温和健壮的牧场奶牛，成年后可产 5 次「晨露鲜奶」，产期结束后可收获「霜纹鲜牛肉」。',
    buyPriceAether: 38,
    productItemId: 'prod_morning_milk',
    productYield: 2,
    maxProduceCycles: 5,
    finalHarvestItemId: 'meat_morning_beef',
    finalHarvestYield: 3,
    matureDurationSec: 1700,
    produceDurationSec: 12500,
    breedFeedCost: { crop_star_wheat: 3 },
  },
  {
    id: 'livestock_honey_bee',
    name: '星露蜂群',
    babyName: '星露幼蜂箱',
    icon: '🐝',
    description: '【稀有牲畜】奇幻蜜蜂，成年后可产 5 次「星露蜂蜜」，圆满后可收获珍贵「凝光蜂王浆」。',
    buyPriceAether: 48,
    productItemId: 'prod_star_honey',
    productYield: 2,
    maxProduceCycles: 5,
    finalHarvestItemId: 'meat_royal_jelly',
    finalHarvestYield: 2,
    matureDurationSec: 1500,
    produceDurationSec: 12000,
    breedFeedCost: { crop_frost_berry: 2 },
    isRareUnlock: true,
  },
  {
    id: 'livestock_truffle_boar',
    name: '秘林松露豚',
    babyName: '秘林幼豚',
    icon: '🐗',
    description: '【稀有牲畜】森林小猪，成年后可寻 4 次「秘林黑松露」，产期结束后可收获「秘林霜花豚肉」！',
    buyPriceAether: 65,
    productItemId: 'prod_star_truffle',
    productYield: 1,
    maxProduceCycles: 4,
    finalHarvestItemId: 'meat_boar_pork',
    finalHarvestYield: 3,
    matureDurationSec: 1850,
    produceDurationSec: 15000,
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
    id: 'dish_roast_chicken',
    name: '迷迭香烤星鸡',
    icon: '🍗',
    tier: 'basic',
    description: '嫩星鸡肉配星麦烘烤，外酥里嫩、香气四溢。',
    ingredients: { meat_star_chicken: 1, crop_star_wheat: 1 },
    outputQty: 2,
    happinessBoost: 30,
  },
  {
    id: 'dish_braised_mutton',
    name: '暖冬炖鲜羊排',
    icon: '🥘',
    tier: 'basic',
    description: '云绒鲜羊肉加霜露浆果慢火焖炖，鲜美暖胃。',
    ingredients: { meat_cloud_mutton: 1, crop_frost_berry: 1 },
    outputQty: 2,
    happinessBoost: 34,
  },
  {
    id: 'dish_beef_steak',
    name: '霜纹黑椒牛排',
    icon: '🥩',
    tier: 'basic',
    description: '厚切霜纹鲜牛肉佐晨露奶香酱，扎实美味。',
    ingredients: { meat_morning_beef: 1, prod_morning_milk: 1 },
    outputQty: 2,
    happinessBoost: 40,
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
    id: 'dish_truffle_roast_pork',
    name: '秘林黑松露烤豚',
    icon: '🍖',
    tier: 'gourmet',
    description: '【传奇配方】霜花豚肉佐黑松露与荧光菌菇炭烤，香味绝伦。',
    ingredients: {
      meat_boar_pork: 1,
      prod_star_truffle: 1,
      crop_luminous_shroom: 1,
    },
    outputQty: 2,
    happinessBoost: 62,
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
  {
    id: 'dish_royal_meat_platter',
    name: '拓荒者全肉盛宴',
    icon: '👑',
    tier: 'gourmet',
    description: '【传奇配方】霜纹牛排、烤星鸡、凝光蜂王浆与黄金玉米的满汉全席！',
    ingredients: {
      meat_morning_beef: 1,
      meat_star_chicken: 1,
      meat_royal_jelly: 1,
      crop_golden_corn: 1,
    },
    outputQty: 2,
    happinessBoost: 72,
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
