import { Assets, Texture } from 'pixi.js';
import type {
  BiomeType,
  BuildingModuleType,
  CitizenOutfit,
  CivilizationStyle,
} from '@/types/world';
import { preloadBiomeGroundTextures } from './biomeGenerator';

export interface StackableBuildingTextures {
  readonly base: Texture;
  readonly top: Texture;
}

export interface CivilizationStyleSprites {
  readonly floatingIsland: Texture;
  readonly city: Texture;
  readonly beacon: Texture;
  readonly wonder: Texture;
  readonly obelisk: Texture;
  readonly monument: Texture;
}

const ALL_CIVILIZATION_STYLES: readonly CivilizationStyle[] = [
  'clockwork',
  'cyber',
  'classical',
  'arcane',
  'oriental',
  'abyssal',
  'orbital',
  'nordic',
];

const ALL_CITIZEN_OUTFITS: readonly CitizenOutfit[] = [
  'scholar',
  'artisan',
  'botanist',
  'civ_clockwork',
  'civ_arcane',
  'civ_oriental',
  'civ_cyber',
  'civ_classical',
  'civ_abyssal',
  'civ_orbital',
  'civ_nordic',
];

export interface TerraSpriteAtlas {
  // 八大文明风格专属浮岛与全套大陆建筑精灵（纯透明 PNG）
  readonly civStyles: Readonly<Record<CivilizationStyle, CivilizationStyleSprites>>;

  // 四大浮岛主精灵（PNG）
  readonly homelandIsland: Texture;
  readonly clockworkIsland: Texture;
  readonly beaconIsland: Texture;
  readonly obeliskIsland: Texture;

  // 世界探索节点手绘精灵
  readonly nodeCity: Texture;
  readonly nodeCityHidden: Texture;
  readonly nodeBeacon: Texture;
  readonly nodeBeaconMisty: Texture;
  readonly nodeWonder: Texture;

  // 塔下生态 & 双生传送石碑手绘精灵
  readonly ecoAhaBuilding: Texture;
  readonly ecoMonsterRelic: Texture;
  readonly obeliskPillar: Texture;
  readonly obeliskSigil: Texture;

  // Homeland 习惯代谢动态精灵（星辉灵兽 & 探索者帆船 & 居民 4 帧连续步行动画）
  readonly spiritDeer: Texture;
  readonly explorerShip: Texture;
  readonly citizenFrames: Readonly<
    Record<CitizenOutfit, readonly [Texture, Texture, Texture, Texture]>
  >;

  // 外部大陆随机古老遗迹宝箱精灵（未开启 / 已探索）
  readonly ruinChest: Texture;
  readonly ruinOpened: Texture;

  // 六大类模块化沙盒建筑默认精灵 & 按 moduleCode 细分精灵
  readonly buildings: Readonly<Record<BuildingModuleType, Texture>>;
  readonly buildingByCode: Readonly<Record<string, Texture>>;

  // 可堆叠建筑的分层贴图（下层基础层 + 顶层屋顶盖）
  readonly stackLayers: Readonly<Record<string, StackableBuildingTextures>>;

  // 手绘街道与黑曜石城墙连接段精灵
  readonly roadStoneSegment: Texture;
  readonly roadRailSegment: Texture;
  readonly wallObsidianSegment: Texture;

  // 十大群系独立多变体植被/地貌特征精灵（无自带草皮，自然融入地表）
  readonly biomeProps: Readonly<Record<BiomeType, Texture>>;
  readonly biomePropVariants: Readonly<Record<BiomeType, readonly Texture[]>>;

  // 柔和发光星尘粒子与地面接触柔影纹理
  readonly stardustOrb: Texture;
  readonly contactShadow: Texture;

  dispose(): void;
}

function createStardustOrbTexture(): Texture {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.28, 'rgba(186, 230, 253, 0.92)');
    grad.addColorStop(0.6, 'rgba(56, 189, 248, 0.35)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(canvas);
}

/** 柔和的地面接触投影纹理，让树木、岩石、建筑与手绘地面自然融合无悬浮割裂感 */
function createContactShadowTexture(): Texture {
  const w = 96;
  const h = 48;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(1, 0.48);
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, w * 0.46);
    grad.addColorStop(0, 'rgba(6, 10, 18, 0.46)');
    grad.addColorStop(0.55, 'rgba(6, 10, 18, 0.22)');
    grad.addColorStop(1, 'rgba(6, 10, 18, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  return Texture.from(canvas);
}

/** 并行预加载《拓荒 / Terra》全套手绘 PNG 图像图集与 10 大群系地表贴图 */
export async function loadTerraSpriteAtlas(): Promise<TerraSpriteAtlas> {
  const [
    homelandIsland,
    nodeWonder,
    ecoAhaBuilding,
    ecoMonsterRelic,
    obeliskSigil,
    spiritDeer,
    explorerShip,
    ruinChest,
    ruinOpened,
    buildRoad,
    buildRail,
    buildStructure,
    buildCabin,
    buildPavilion,
    buildWall,
    buildNature,
    buildLight,
    buildWonder,
    biomeBasalt,
    biomeMushroom,
    biomePermafrost,
    biomeLava,
    biomeSky,
    biomeWheat,
    biomeSaltLake,
    biomeSakura,
    biomeStardust,
    floraPine,
    floraOak,
    floraBoulder,
    roadStoneSegment,
    roadRailSegment,
    wallObsidianSegment,
    stackGreenhouseBase,
    stackGreenhouseTop,
    stackCabinBase,
    stackPavilionBase,
    buildHarborDock,
    buildBountyGuild,
    buildBountyPlanner,
    buildMilestoneHall,
    buildExcerptPavilion,
    buildAhaArchive,
    buildWindmill,
    buildBalloonTower,
    buildTreehouse,
    buildFountain,
    buildSundial,
    buildHearthCamp,
    buildSakuraArbor,
    buildCitizenHall,
    buildDirtPath,
    buildPioneerAcademy,
    buildGrandClocktower,
    buildGranary,
    buildStarWheatField,
    buildPasture,
    buildMarket,
    buildKitchen,
    buildTavern,
  ] = await Promise.all([
    Assets.load<Texture>('/assets/homeland-island.png'),
    Assets.load<Texture>('/assets/sprites/node-wonder.png'),
    Assets.load<Texture>('/assets/sprites/eco-aha-building.png'),
    Assets.load<Texture>('/assets/sprites/eco-monster-relic.png'),
    Assets.load<Texture>('/assets/sprites/obelisk-sigil.png'),
    Assets.load<Texture>('/assets/sprites/spirit-deer.png'),
    Assets.load<Texture>('/assets/sprites/explorer-ship.png'),
    Assets.load<Texture>('/assets/sprites/ruin-chest.png'),
    Assets.load<Texture>('/assets/sprites/ruin-opened.png'),
    Assets.load<Texture>('/assets/sprites/build-road.png'),
    Assets.load<Texture>('/assets/sprites/build-rail.png'),
    Assets.load<Texture>('/assets/sprites/build-structure.png'),
    Assets.load<Texture>('/assets/sprites/build-cabin.png'),
    Assets.load<Texture>('/assets/sprites/build-pavilion.png'),
    Assets.load<Texture>('/assets/sprites/build-wall.png'),
    Assets.load<Texture>('/assets/sprites/build-nature.png'),
    Assets.load<Texture>('/assets/sprites/build-light.png'),
    Assets.load<Texture>('/assets/sprites/build-wonder.png'),
    Assets.load<Texture>('/assets/sprites/biome-geometric-basalt.png'),
    Assets.load<Texture>('/assets/sprites/biome-luminous-mushroom.png'),
    Assets.load<Texture>('/assets/sprites/biome-permafrost-crystal.png'),
    Assets.load<Texture>('/assets/sprites/biome-lava-obsidian.png'),
    Assets.load<Texture>('/assets/sprites/biome-sky-archipelago.png'),
    Assets.load<Texture>('/assets/sprites/biome-golden-wheat.png'),
    Assets.load<Texture>('/assets/sprites/biome-mirror-salt-lake.png'),
    Assets.load<Texture>('/assets/sprites/biome-sakura-valley.png'),
    Assets.load<Texture>('/assets/sprites/biome-stardust-crater.png'),
    Assets.load<Texture>('/assets/sprites/flora-pine.png'),
    Assets.load<Texture>('/assets/sprites/flora-oak.png'),
    Assets.load<Texture>('/assets/sprites/flora-boulder.png'),
    Assets.load<Texture>('/assets/sprites/seg-road-stone.png'),
    Assets.load<Texture>('/assets/sprites/seg-road-rail.png'),
    Assets.load<Texture>('/assets/sprites/seg-wall-obsidian.png'),
    Assets.load<Texture>('/assets/sprites/stack-greenhouse-base.png'),
    Assets.load<Texture>('/assets/sprites/stack-greenhouse-top.png'),
    Assets.load<Texture>('/assets/sprites/stack-cabin-base.png'),
    Assets.load<Texture>('/assets/sprites/stack-pavilion-base.png'),
    Assets.load<Texture>('/assets/sprites/build-harbor-dock.png'),
    Assets.load<Texture>('/assets/sprites/build-bounty-guild.png'),
    Assets.load<Texture>('/assets/sprites/build-bounty-planner.png'),
    Assets.load<Texture>('/assets/sprites/build-milestone-hall.png'),
    Assets.load<Texture>('/assets/sprites/build-excerpt-pavilion.png'),
    Assets.load<Texture>('/assets/sprites/build-aha-archive.png'),
    Assets.load<Texture>('/assets/sprites/build-windmill.png'),
    Assets.load<Texture>('/assets/sprites/build-balloon-tower.png'),
    Assets.load<Texture>('/assets/sprites/build-treehouse.png'),
    Assets.load<Texture>('/assets/sprites/build-fountain.png'),
    Assets.load<Texture>('/assets/sprites/build-sundial.png'),
    Assets.load<Texture>('/assets/sprites/build-hearth-camp.png'),
    Assets.load<Texture>('/assets/sprites/build-sakura-arbor.png'),
    Assets.load<Texture>('/assets/sprites/build-citizen-hall.png'),
    Assets.load<Texture>('/assets/sprites/build-dirt-path.png'),
    Assets.load<Texture>('/assets/sprites/build-pioneer-academy.png'),
    Assets.load<Texture>('/assets/sprites/build-grand-clocktower.png'),
    Assets.load<Texture>('/assets/sprites/build-granary.png'),
    Assets.load<Texture>('/assets/sprites/build-star-wheat-field.png'),
    Assets.load<Texture>('/assets/sprites/build-pasture.png'),
    Assets.load<Texture>('/assets/sprites/build-market.png'),
    Assets.load<Texture>('/assets/sprites/build-kitchen.png'),
    Assets.load<Texture>('/assets/sprites/build-tavern.png'),
    preloadBiomeGroundTextures(),
  ]);

  // 并行加载全部 11 套居民（3 套基础 + 8 大文明专属移民）的 4 帧连续步行序列帧
  const citizenFrameEntries = await Promise.all(
    ALL_CITIZEN_OUTFITS.map(async (outfit) => {
      const [f0, f1, f2, f3] = await Promise.all([
        Assets.load<Texture>(`/assets/sprites/citizen-${outfit}-0.png`),
        Assets.load<Texture>(`/assets/sprites/citizen-${outfit}-1.png`),
        Assets.load<Texture>(`/assets/sprites/citizen-${outfit}-2.png`),
        Assets.load<Texture>(`/assets/sprites/citizen-${outfit}-3.png`),
      ]);
      return [outfit, [f0, f1, f2, f3] as const] as const;
    }),
  );
  const citizenFrames = Object.fromEntries(citizenFrameEntries) as Record<
    CitizenOutfit,
    readonly [Texture, Texture, Texture, Texture]
  >;

  // 并行加载八大文明风格专属的悬浮岛与城市/灯塔/奇观/传送石碑/通关纪念碑纯透明 PNG 贴图
  const civEntries = await Promise.all(
    ALL_CIVILIZATION_STYLES.map(async (style) => {
      const [floatingIsland, city, beacon, wonder, obelisk, monument] = await Promise.all([
        Assets.load<Texture>(`/assets/civs/island-${style}.png`),
        Assets.load<Texture>(`/assets/civs/${style}-city.png`),
        Assets.load<Texture>(`/assets/civs/${style}-beacon.png`),
        Assets.load<Texture>(`/assets/civs/${style}-wonder.png`),
        Assets.load<Texture>(`/assets/civs/${style}-obelisk.png`),
        Assets.load<Texture>(`/assets/civs/${style}-monument.png`),
      ]);
      return [
        style,
        { floatingIsland, city, beacon, wonder, obelisk, monument } as CivilizationStyleSprites,
      ] as const;
    }),
  );
  const civStyles = Object.fromEntries(civEntries) as Record<
    CivilizationStyle,
    CivilizationStyleSprites
  >;

  // 默认回退精灵改用全新纯透明黄铜齿轮风贴图，彻底消除旧贴图暗底残留
  const nodeCity = civStyles.clockwork.city;
  const nodeCityHidden = civStyles.clockwork.city;
  const nodeBeacon = civStyles.clockwork.beacon;
  const nodeBeaconMisty = civStyles.clockwork.beacon;
  const obeliskPillar = civStyles.clockwork.obelisk;

  const stardustOrb = createStardustOrbTexture();
  const contactShadow = createContactShadowTexture();

  const generatedCanvasTextures: readonly Texture[] = [stardustOrb, contactShadow];

  return {
    civStyles,
    homelandIsland,
    clockworkIsland: civStyles.clockwork.floatingIsland,
    beaconIsland: civStyles.clockwork.beacon,
    obeliskIsland: civStyles.clockwork.obelisk,
    nodeCity,
    nodeCityHidden,
    nodeBeacon,
    nodeBeaconMisty,
    nodeWonder,
    ecoAhaBuilding,
    ecoMonsterRelic,
    obeliskPillar,
    obeliskSigil,
    spiritDeer,
    explorerShip,
    citizenFrames,
    ruinChest,
    ruinOpened,
    buildings: {
      road: buildRoad,
      structure: buildStructure,
      wall: buildWall,
      nature: buildNature,
      light: buildLight,
      wonder: buildWonder,
    },
    buildingByCode: {
      road_dirt_path: buildDirtPath,
      road_glow_stone: buildRoad,
      road_floating_rail: buildRail,
      road_floating_bridge: buildRail,
      wall_obsidian: buildWall,
      wonder_harbor_dock: buildHarborDock,
      wonder_bounty_guild: buildBountyGuild,
      wonder_bounty_planner: buildBountyPlanner,
      wonder_milestone_hall: buildMilestoneHall,
      wonder_excerpt_pavilion: buildExcerptPavilion,
      wonder_aha_archive: buildAhaArchive,
      wonder_citizen_hall: buildCitizenHall,
      wonder_pioneer_academy: buildPioneerAcademy,
      wonder_grand_clocktower: buildGrandClocktower,
      wonder_granary: buildGranary,
      wonder_pasture: buildPasture,
      wonder_market: buildMarket,
      wonder_kitchen: buildKitchen,
      wonder_tavern: buildTavern,
      structure_star_wheat_field: buildStarWheatField,
      structure_glass_greenhouse: buildStructure,
      structure_scholar_cabin: buildCabin,
      structure_oriental_pavilion: buildPavilion,
      structure_windmill_mill: buildWindmill,
      structure_balloon_mooring: buildBalloonTower,
      structure_treehouse_study: buildTreehouse,
      nature_luminous_willow: buildNature,
      nature_sakura_arbor: buildSakuraArbor,
      nature_starlight_fountain: buildFountain,
      nature_sundial_plaza: buildSundial,
      nature_pine_grove: floraPine,
      light_firefly_lantern: buildLight,
      light_hearth_camp: buildHearthCamp,
      light_aether_pedestal: buildLight,
      wonder_observatory: buildWonder,
      wonder_grand_library: buildWonder,
      wonder_museum: civStyles.classical.city,
      // 八大文明灯塔图纸（藏经阁 ≥ 1 层）
      civ_clockwork_beacon: civStyles.clockwork.beacon,
      civ_arcane_beacon: civStyles.arcane.beacon,
      civ_oriental_beacon: civStyles.oriental.beacon,
      civ_cyber_beacon: civStyles.cyber.beacon,
      civ_classical_beacon: civStyles.classical.beacon,
      civ_abyssal_beacon: civStyles.abyssal.beacon,
      civ_orbital_beacon: civStyles.orbital.beacon,
      civ_nordic_beacon: civStyles.nordic.beacon,
      // 八大文明城邦图纸（藏经阁 ≥ 2 层）
      civ_clockwork_city: civStyles.clockwork.city,
      civ_arcane_city: civStyles.arcane.city,
      civ_oriental_city: civStyles.oriental.city,
      civ_cyber_city: civStyles.cyber.city,
      civ_classical_city: civStyles.classical.city,
      civ_abyssal_city: civStyles.abyssal.city,
      civ_orbital_city: civStyles.orbital.city,
      civ_nordic_city: civStyles.nordic.city,
      // 八大文明奇观图纸（藏经阁 ≥ 3 层）
      civ_clockwork_foundry: civStyles.clockwork.wonder,
      civ_arcane_spire: civStyles.arcane.wonder,
      civ_oriental_sanctuary: civStyles.oriental.wonder,
      civ_cyber_matrix: civStyles.cyber.wonder,
      civ_classical_pantheon: civStyles.classical.wonder,
      civ_abyssal_sanctum: civStyles.abyssal.wonder,
      civ_orbital_array: civStyles.orbital.wonder,
      civ_nordic_megalith: civStyles.nordic.wonder,
      // 八大文明大陆通关免费纪念碑
      monument_clockwork: civStyles.clockwork.monument,
      monument_arcane: civStyles.arcane.monument,
      monument_oriental: civStyles.oriental.monument,
      monument_cyber: civStyles.cyber.monument,
      monument_classical: civStyles.classical.monument,
      monument_abyssal: civStyles.abyssal.monument,
      monument_orbital: civStyles.orbital.monument,
      monument_nordic: civStyles.nordic.monument,
    },
    stackLayers: {
      structure_glass_greenhouse: {
        base: stackGreenhouseBase,
        top: stackGreenhouseTop,
      },
      structure_scholar_cabin: {
        base: stackCabinBase,
        top: buildCabin,
      },
      structure_oriental_pavilion: {
        base: stackPavilionBase,
        top: buildPavilion,
      },
    },
    roadStoneSegment,
    roadRailSegment,
    wallObsidianSegment,
    biomeProps: {
      emerald_plains: floraPine,
      geometric_basalt: biomeBasalt,
      luminous_mushroom: biomeMushroom,
      permafrost_crystal: biomePermafrost,
      lava_obsidian: biomeLava,
      sky_archipelago: biomeSky,
      golden_wheat: biomeWheat,
      mirror_salt_lake: biomeSaltLake,
      sakura_valley: biomeSakura,
      stardust_crater: biomeStardust,
    },
    biomePropVariants: {
      emerald_plains: [floraPine, floraOak, floraBoulder, floraPine, floraOak],
      geometric_basalt: [biomeBasalt, floraBoulder, biomeBasalt],
      luminous_mushroom: [biomeMushroom, floraBoulder, floraPine, biomeMushroom],
      permafrost_crystal: [biomePermafrost, floraPine, floraBoulder],
      lava_obsidian: [biomeLava, biomeBasalt],
      sky_archipelago: [biomeSky, floraBoulder],
      golden_wheat: [biomeWheat, floraOak, floraBoulder],
      mirror_salt_lake: [biomeSaltLake, floraBoulder],
      sakura_valley: [biomeSakura, floraBoulder, floraOak, biomeSakura],
      stardust_crater: [biomeStardust, floraBoulder],
    },
    stardustOrb,
    contactShadow,
    dispose: () => {
      for (const tex of generatedCanvasTextures) {
        tex.destroy(true);
      }
    },
  };
}
