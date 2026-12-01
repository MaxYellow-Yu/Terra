import {
  BIOME_META,
  CIVILIZATION_STYLE_META,
  type BiomeType,
  type CivilizationStyle,
  type ExhibitRarity,
  type MuseumExhibit,
  type MuseumWing,
} from '@/types/world';
import { generateUUID } from './seedData';

/** 拓荒博物院默认四大展区 */
export const DEFAULT_MUSEUM_WINGS: readonly MuseumWing[] = [
  {
    id: 'wing-continent-relics',
    name: '大陆遗迹厅',
    description: '陈列从各大知识大陆宝箱发掘出的地貌 × 文明专属文物。',
    isDefault: true,
  },
  {
    id: 'wing-fleet-curios',
    name: '星海远航厅',
    description: '收藏探索者帆船跨越深空星海带回的稀世航海奇物与星图残片。',
    isDefault: true,
  },
  {
    id: 'wing-photo-gallery',
    name: '时光影廊',
    description: '收录拓荒者亲手拍摄的现实风景、书桌瞬间与生活纪念照片。',
    isDefault: true,
  },
  {
    id: 'wing-hall-of-glory',
    name: '镇馆典藏阁',
    description: '将你最珍视的文物或照片移入此处，打造专属私藏展厅。',
    isDefault: true,
  },
];

interface RelicTemplate {
  readonly prefix: string;
  readonly material: string;
  readonly symbol: string;
  readonly accentHex: string;
}

const BIOME_RELIC_TRAITS: Readonly<Record<BiomeType, RelicTemplate>> = {
  emerald_plains: {
    prefix: '苔原翡翠',
    material: '青苔琥珀',
    symbol: '🌿',
    accentHex: '#34D399',
  },
  geometric_basalt: {
    prefix: '六棱玄武',
    material: '玄武矿脉',
    symbol: '🪨',
    accentHex: '#F59E0B',
  },
  luminous_mushroom: {
    prefix: '幽蓝菌丝',
    material: '荧光孢晶',
    symbol: '🍄',
    accentHex: '#22D3EE',
  },
  permafrost_crystal: {
    prefix: '永冻霜晶',
    material: '冰棱折射镜',
    symbol: '❄️',
    accentHex: '#93C5FD',
  },
  lava_obsidian: {
    prefix: '熔岩黑曜',
    material: '炽芯黑曜石',
    symbol: '🌋',
    accentHex: '#FB7185',
  },
  sky_archipelago: {
    prefix: '云海苍石',
    material: '浮空风铃石',
    symbol: '☁️',
    accentHex: '#BAE6FD',
  },
  golden_wheat: {
    prefix: '丰饶金穗',
    material: '琥珀麦浪木',
    symbol: '🌾',
    accentHex: '#FBBF24',
  },
  mirror_salt_lake: {
    prefix: '镜湖盐晶',
    material: '多面结晶盐',
    symbol: '💎',
    accentHex: '#E0F2FE',
  },
  sakura_valley: {
    prefix: '绯樱溪谷',
    material: '落樱沉香木',
    symbol: '🌸',
    accentHex: '#F472B6',
  },
  stardust_crater: {
    prefix: '星陨紫晶',
    material: '陨星尘核',
    symbol: '☄️',
    accentHex: '#C084FC',
  },
};

const CIV_ARTIFACT_FORMS: Readonly<
  Record<CivilizationStyle, readonly { readonly name: string; readonly loreTail: string }[]>
> = {
  clockwork: [
    { name: '差分齿轮怀表', loreTail: '内部咬合着三十六枚微缩黄铜擒纵轮，轻晃即可听见规律的星轨滴答声。' },
    { name: '黄铜星轨六分仪', loreTail: '昔日机械师用来校准蒸汽飞艇航向的精密仪具，刻度仍清晰如初。' },
    { name: '发条天文浑天仪', loreTail: '上紧发条后可模拟行星黄道运转，折射出温暖的铜金微光。' },
  ],
  cyber: [
    { name: '全息光脑记忆晶片', loreTail: '封存着高密度逻辑电路脉冲的晶格芯片，通电时映出淡青数据流。' },
    { name: '神经网格谐振核', loreTail: '赛博城邦用于同步跨区节点算力的微型光纤核心，泛着霓虹脉动。' },
    { name: '霓虹量子解密棱镜', loreTail: '能够将杂乱信息流拆解为清晰拓扑图谱的未来光学遗物。' },
  ],
  classical: [
    { name: '大理石日晷铭牌', loreTail: '镌刻着古典几何定理与比例尺度的雪白石板，历经沧桑仍温润如玉。' },
    { name: '雅典娜桂冠铜印', loreTail: '古代学园授予思想拓荒者的青铜印章，象征理性与秩序之光。' },
    { name: '柱廊星象浮雕残片', loreTail: '从古典圆顶圣殿遗址发掘出的浅浮雕，描绘了探索者仰望银河的场景。' },
  ],
  arcane: [
    { name: '浮空符文共鸣球', loreTail: '无需支架便能离地悬浮半寸，表面流转着若隐若现的秘法紫晶纹路。' },
    { name: '以太星尘导魔棱镜', loreTail: '可将散落的灵感星尘折射成七色光谱，是秘法塔楼的核心法器。' },
    { name: '星穹奥术羊皮卷轴', loreTail: '在暗处会浮现银蓝墨迹的古老秘典，记录着空间跃迁的底层法则。' },
  ],
  oriental: [
    { name: '飞檐鎏金博山炉', loreTail: '镂空山峦纹样精巧绝伦，燃起沉香时烟气如云海缭绕于案头。' },
    { name: '榫卯星图玉圭', loreTail: '由整块温润青玉雕琢而成，边缘刻有二十八宿星官方位刻度。' },
    { name: '朱漆云纹司南盘', loreTail: '磁勺在光滑铜盘上缓缓回转，纵使身处迷雾深处亦不失方向。' },
  ],
  abyssal: [
    { name: '荧光珊瑚深海提灯', loreTail: '灯芯并非火焰，而是一簇永不熄灭的深渊发光水母菌丝。' },
    { name: '潮汐珍珠共鸣贝', loreTail: '凑近耳畔可听见遥远深海的潮汐回响，能抚平浮躁思绪。' },
    { name: '深渊海晶星辰瓶', loreTail: '瓶中悬浮着在海沟高压下凝结的蓝绿晶体，如微缩海底星河。' },
  ],
  orbital: [
    { name: '轨道望远镜反射镜片', loreTail: '镀有超反射星银涂层的航天级镜片，能捕捉极其微弱的远方星芒。' },
    { name: '零重力惯性陀螺仪', loreTail: '曾在轨道空间站连续旋转十年的钛合金陀螺，静置时依然极致平衡。' },
    { name: '星环信标钛金铭板', loreTail: '刻有太阳系坐标与脉冲星定位图的金属纪年板，寄托着远行者的浪漫。' },
  ],
  nordic: [
    { name: '卢恩符文黑铁罗盘', loreTail: '古老的航海维格维西尔符文刻于铁盘之上，寓意风暴中亦能找到归途。' },
    { name: '冰原巨石微缩拓片', loreTail: '拓印自北方秘境巨石阵的古老刻痕，记载着先民对抗长夜的勇气。' },
    { name: '极光琥珀护身符', loreTail: '封存着宛如北极光波纹的冷冽矿石吊坠，握在掌心微凉宁静。' },
  ],
};

interface FleetCurioTemplate {
  readonly title: string;
  readonly lore: string;
  readonly rarity: ExhibitRarity;
  readonly iconSymbol: string;
  readonly accentHex: string;
}

/** 探索者帆船专属带回的星海航海奇物（与陆地遗迹宝箱完全区分） */
const FLEET_VOYAGE_CURIO_POOL: readonly FleetCurioTemplate[] = [
  {
    title: '星海深流漂流瓶手札',
    lore: '帆船在星海暗流中打捞起的玻璃封口瓶，内藏一位无名远航者写给百年后同路人的鼓励短笺。',
    rarity: 'rare',
    iconSymbol: '🍾',
    accentHex: '#38BDF8',
  },
  {
    title: '远航鲸歌共鸣螺',
    lore: '产自苍蓝星潮外海的螺旋贝壳，在静夜中会发出低沉悠长的星鲸吟唱回声。',
    rarity: 'legendary',
    iconSymbol: '🐚',
    accentHex: '#7DD3FC',
  },
  {
    title: '雾海灯塔守夜人怀表',
    lore: '帆船途经无人灯塔礁石时带回的星银怀表，表盖内侧刻着「不急不躁，自会靠岸」。',
    rarity: 'rare',
    iconSymbol: '⏱️',
    accentHex: '#FDE68A',
  },
  {
    title: '极光星砂航海沙漏',
    lore: '沙漏中流淌的并非细沙，而是收集自深空航路的蓝金星尘，翻转一次恰好是一段专注时光。',
    rarity: 'legendary',
    iconSymbol: '⏳',
    accentHex: '#A78BFA',
  },
  {
    title: '苍蓝星潮风向六分仪',
    lore: '探索者帆船在穿过赤道星雾带时寻得的古董航海仪，折射镜片上仍沾着淡蓝海盐结晶。',
    rarity: 'rare',
    iconSymbol: '🧭',
    accentHex: '#22D3EE',
  },
  {
    title: '星云信天翁银羽笔',
    lore: '跟随帆船飞越三千海里的星海信天翁留下的尾羽，落笔如微风拂过羊皮纸。',
    rarity: 'common',
    iconSymbol: '🪶',
    accentHex: '#E0F2FE',
  },
  {
    title: '沉船星图铜版残页',
    lore: '刻在防锈红铜板上的远古航线图，标注了尚未被迷雾完全揭晓的遥远群岛轮廓。',
    rarity: 'legendary',
    iconSymbol: '🗺️',
    accentHex: '#F59E0B',
  },
  {
    title: '潮汐微光瓶中船',
    lore: '异域港口老匠人赠予船队的微缩帆船模型，瓶底海水会随现实时间微微起伏。',
    rarity: 'common',
    iconSymbol: '⛵',
    accentHex: '#60A5FA',
  },
];

/** 根据宝箱所在大陆的「生物群系 × 文明风格」生成独一无二的遗迹珍藏品 */
export function generateContinentRuinExhibit(
  biomeType: BiomeType,
  civilizationStyle: CivilizationStyle,
  continentName: string,
  existingTitles: ReadonlySet<string>,
): MuseumExhibit {
  const biomeTrait = BIOME_RELIC_TRAITS[biomeType];
  const forms = CIV_ARTIFACT_FORMS[civilizationStyle];
  const biomeLabel = BIOME_META[biomeType].label;
  const civLabel = CIVILIZATION_STYLE_META[civilizationStyle].label;

  // 优先抽取馆内尚未收藏的款式
  const unowned = forms.filter(
    (f) => !existingTitles.has(`${biomeTrait.prefix}·${f.name}`),
  );
  const picked =
    (unowned.length > 0
      ? unowned[Math.floor(Math.random() * unowned.length)]
      : forms[Math.floor(Math.random() * forms.length)]) ?? forms[0]!;

  const roll = Math.random();
  const rarity: ExhibitRarity =
    roll < 0.22 ? 'legendary' : roll < 0.65 ? 'rare' : 'common';

  return {
    id: generateUUID(),
    title: `${biomeTrait.prefix}·${picked.name}`,
    lore: `发掘自「${continentName}」的${biomeLabel}（${civLabel}），以当地${biomeTrait.material}铸就。${picked.loreTail}`,
    source: 'ruin_chest',
    wingId: 'wing-continent-relics',
    rarity,
    iconSymbol: biomeTrait.symbol,
    accentHex: biomeTrait.accentHex,
    biomeType,
    civilizationStyle,
    continentName,
    isFeatured: false,
    acquiredAt: new Date().toISOString(),
  };
}

/** 生成探索者帆船远航带回的专属星海奇物（与陆地宝箱藏品完全不同） */
export function generateFleetVoyageExhibit(
  existingTitles: ReadonlySet<string>,
): MuseumExhibit {
  const unowned = FLEET_VOYAGE_CURIO_POOL.filter(
    (c) => !existingTitles.has(c.title),
  );
  const pool = unowned.length > 0 ? unowned : FLEET_VOYAGE_CURIO_POOL;
  const picked =
    pool[Math.floor(Math.random() * pool.length)] ?? FLEET_VOYAGE_CURIO_POOL[0]!;

  return {
    id: generateUUID(),
    title: picked.title,
    lore: picked.lore,
    source: 'fleet_voyage',
    wingId: 'wing-fleet-curios',
    rarity: picked.rarity,
    iconSymbol: picked.iconSymbol,
    accentHex: picked.accentHex,
    isFeatured: false,
    acquiredAt: new Date().toISOString(),
  };
}

/** 初始演示馆藏（让玩家进入博物馆即可立即欣赏遗迹厅与远航厅的差异） */
export function createSeedMuseumExhibits(nowIso: string): readonly MuseumExhibit[] {
  return [
    {
      id: 'e1000000-0000-4000-8000-000000000001',
      title: '六棱玄武·差分齿轮怀表',
      lore: '发掘自「计算机系统大陆」的几何玄武岩（黄铜齿轮风），以当地玄武矿脉铸就。内部咬合着三十六枚微缩黄铜擒纵轮，轻晃即可听见规律的星轨滴答声。',
      source: 'ruin_chest',
      wingId: 'wing-continent-relics',
      rarity: 'rare',
      iconSymbol: '🪨',
      accentHex: '#F59E0B',
      biomeType: 'geometric_basalt',
      civilizationStyle: 'clockwork',
      continentName: '计算机系统大陆',
      isFeatured: true,
      acquiredAt: nowIso,
    },
    {
      id: 'e1000000-0000-4000-8000-000000000002',
      title: '极光星砂航海沙漏',
      lore: '沙漏中流淌的并非细沙，而是探索者帆船收集自深空航路的蓝金星尘，翻转一次恰好是一段专注时光。',
      source: 'fleet_voyage',
      wingId: 'wing-fleet-curios',
      rarity: 'legendary',
      iconSymbol: '⏳',
      accentHex: '#A78BFA',
      isFeatured: true,
      acquiredAt: nowIso,
    },
  ];
}
