import {
  Container,
  Graphics,
  Sprite,
  Text,
  type Renderer,
  type Texture,
} from 'pixi.js';
import {
  computeWarehouseUsedSlots,
  FARMLAND_NATURAL_GROWTH_PER_SEC,
  getCitizenFarmTendSpeedPerSec,
  getWarehouseItemDef,
} from '@/db/agroCatalog';
import {
  canAffordCost,
  CITIZEN_CONTENT_WORK_MULTIPLIER,
  computeHomelandGrainCapacity,
  computeHomelandLinkCost,
  formatResourceCostShort,
  getBlueprintDef,
  getBuildingVisualScale,
  hasBuiltGranary,
  isBuildingActiveConstructionSite,
  isBuildingCompleted,
  isCitizenContent,
  isFarmlandBuilding,
  isFarmlandGrowing,
  isFarmlandRipe,
  isGrandProjectAwaitingFunding,
  isTeaBuffActive,
  mergeResourceCosts,
} from '@/db/buildingCatalog';
import {
  markHomelandSceneLiveTick,
  pickNextHomelandWorkForCitizen,
} from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import type { WorldStoreState } from '@/store/useWorldStore';
import {
  CITIZEN_PROFESSION_META,
  type CitizenOutfit,
  type CitizenProfession,
  type HomelandBuilding,
  type HomelandCitizen,
  type HomelandLink,
} from '@/types/world';
import {
  buildExplicitConnections,
  getBuildingWorldPosition,
  pointToSegmentDist,
  validateHomelandLinkClearance,
} from './autoTile';
import {
  DEFAULT_HARBOR_DOCK_POS,
  getHomelandExpansionZones,
  getHomelandFloraProps,
  getOrCreateHomelandTerrainTexture,
  getShipAnchorForDock,
  HOMELAND_TERRAIN_WORLD_H,
  HOMELAND_TERRAIN_WORLD_W,
  sampleHomelandCoastline,
  sampleHomelandTerrain,
} from './biomeGenerator';
import { FogOfWarSystem, type FogClearTarget } from './FogOfWarSystem';
import {
  buildHandInkedRoadNetwork,
  createHandInkedWallSegment,
  markHomelandEntityTap,
} from './handDrawnNetworks';
import { TERRA_PALETTE } from './palette';
import type { TerraSpriteAtlas } from './spriteLoader';

interface BurstMote {
  readonly sprite: Sprite;
  vx: number;
  vy: number;
  life: number;
  readonly maxLife: number;
}

interface CitizenWaypoint {
  readonly x: number;
  readonly y: number;
}

interface ObstacleEllipse {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
}

interface ObstacleSegment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly clearance: number;
}

interface ObstacleCircle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

interface FloraPropRig {
  readonly container: Container;
  readonly x: number;
  readonly y: number;
  readonly obstacleRadius: number;
}

interface CitizenLandmark {
  readonly x: number;
  readonly y: number;
  readonly moduleCode: string;
  readonly label: string;
}

interface RtsCommandRipple {
  readonly graphics: Graphics;
  readonly x: number;
  readonly y: number;
  readonly color: number;
  age: number;
  readonly maxAge: number;
}

type CitizenTaskKind = 'wander' | 'march' | 'build' | 'visit_academy' | 'farm';

interface CitizenWalkerRig {
  readonly id: string;
  name: string;
  role: string;
  outfit: CitizenOutfit;
  profession: CitizenProfession;
  professionTier: 1 | 2;
  readonly container: Container;
  readonly selectionRing: Graphics;
  readonly sprite: Sprite;
  readonly shadow: Sprite;
  readonly profBadge: Text;
  readonly nameTag: Text;
  readonly bubbleContainer: Container;
  readonly bubbleBg: Graphics;
  readonly bubbleText: Text;
  x: number;
  y: number;
  startX: number;
  startY: number;
  goalX: number;
  goalY: number;
  replanRetries: number;
  waypoints: CitizenWaypoint[];
  readonly baseSpeed: number;
  facing: 1 | -1;
  mode: 'walking' | 'idle' | 'hammering' | 'farming';
  taskKind: CitizenTaskKind;
  targetBuildingId: string | null;
  buildSparkCooldown: number;
  farmHarvestTimerSec: number;
  idleRemainingSec: number;
  strideAccum: number;
  walkSeqIdx: number;
  readonly phaseOffset: number;
  bubbleRemainingSec: number;
  bubbleDurationSec: number;
  bubbleCooldownSec: number;
  chatCooldownSec: number;
}

const CITIZEN_SOCIAL_PAIRS: readonly (readonly [string, string])[] = [
  ['👋 嗨，出来散步呀？', '😊 岛上微风真舒服'],
  ['☕ 等会去篝火旁？', '🔥 好呀，待会见！'],
  ['✨ 主岛越来越美啦', '🌿 每天都有新变化'],
  ['⛵ 帆船快返航了吧', '⚓ 我刚从船坞过来'],
  ['📖 最近在读什么呢', '🌟 刚去过观象台呢'],
];

function pickLandmarkInteractionBubble(
  landmark: CitizenLandmark | null,
  activeContinentNames: readonly string[],
  isNightMode: boolean,
): { readonly text: string; readonly accent: number } {
  // 22% 概率联动玩家真实正在探索的大陆名称，增强情感陪伴共鸣
  if (activeContinentNames.length > 0 && Math.random() < 0.22) {
    const cname =
      activeContinentNames[Math.floor(Math.random() * activeContinentNames.length)]!;
    const shortName = cname.length > 6 ? `${cname.slice(0, 6)}…` : cname;
    const echoes = [
      `✨ 「${shortName}」好壮观`,
      `🔭 听说「${shortName}」又亮灯啦`,
      `🧭 想去看看「${shortName}」`,
    ];
    return {
      text: echoes[Math.floor(Math.random() * echoes.length)]!,
      accent: TERRA_PALETTE.aetherCyan,
    };
  }

  const code = landmark?.moduleCode ?? '';
  let pool: readonly string[] | null = null;
  let accent: number = TERRA_PALETTE.amberGold;

  if (code === 'light_hearth_camp') {
    pool = isNightMode
      ? ['🔥 夜间烤火真暖和', '☕ 煮一壶热可可', '🌙 听柴火噼啪响']
      : ['🔥 添一根柴火', '☕ 营地茶香飘过', '⛺ 真想在这露营'];
  } else if (code === 'nature_sakura_arbor') {
    pool = ['🌸 樱花瓣落下来了', '🏮 纸灯笼好温柔', '✨ 树下许个心愿'];
    accent = 0xf9a8d4;
  } else if (code === 'nature_starlight_fountain') {
    pool = ['✨ 投一枚星愿币', '💧 泉水泛着微光', '🌟 浑天仪在慢转'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'nature_sundial_plaza') {
    pool = ['☀️ 日晷影真准', '🌼 砖缝开了小野花', '⏳ 慢慢享受当下'];
  } else if (code === 'wonder_harbor_dock') {
    pool = ['⚓ 眺望无垠星海', '⛵ 等探索帆船归来', '🌊 海风咸咸暖暖的'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'wonder_bounty_guild') {
    pool = ['📜 看看最新悬赏榜', '⚔️ 接下一张新委托', '🔥 一起攻克大作业！'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_bounty_planner') {
    pool = ['🗓️ 排好今天要做的赏金', '⏳ 今日事今日毕！', '✨ 把大委托拆成每一天'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'wonder_milestone_hall') {
    pool = ['🏆 铭刻闪耀的时刻', '🌟 翻看昔日高光记忆', '✨ 每一步努力都算数'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_excerpt_pavilion') {
    pool = ['✒️ 抄下一段闪光的句子', '📖 拾光阁里墨香暖暖的', '💡 这段话好有启发！'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_aha_archive') {
    pool = ['💡 翻阅星海顿悟档案', '✨ 每一道灵光都有迹可循', '📚 看看各片大陆的收获'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'wonder_museum') {
    pool = ['🏛️ 来看馆藏珍品', '📷 照片展区好治愈', '💎 文物闪闪发光'];
  } else if (code === 'wonder_observatory') {
    pool = ['🔭 今晚星象绝佳', '🌌 星海真辽阔呀', '✨ 顿悟之光闪烁'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'structure_oriental_pavilion') {
    pool = ['📜 研读古老图纸', '📖 藏经阁墨香阵阵', '🏮 阁楼越建越高啦'];
  } else if (code === 'structure_scholar_cabin') {
    pool = ['✉️ 寄信给未来的自己', '🕯️ 滴一滴火漆印', '📬 期待拆信那天'];
  } else if (code === 'structure_glass_greenhouse') {
    pool = ['🧪 以太晶液轻响', '🌿 温室里暖融融', '⚗️ 炼金微光氤氲'];
    accent = 0x6ee7b7;
  } else if (code === 'structure_windmill_mill') {
    pool = ['🌾 风车转得真欢', '💨 海风刚刚好', '🥖 闻到烘焙麦香'];
  } else if (code === 'structure_balloon_mooring') {
    pool = ['🎈 真想坐热气球', '☁️ 云端视野一定棒', '🧭 随时准备起航'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'structure_treehouse_study') {
    pool = ['🌳 树冠里好安静', '📖 秘密书屋真惬意', '💡 提灯暖暖亮着'];
    accent = 0x6ee7b7;
  } else if (code === 'wonder_citizen_hall') {
    pool = ['🏠 回驿馆歇歇脚', '🍵 驿馆热茶真香', '👋 欢迎新邻居！'];
  } else if (code === 'wonder_pioneer_academy') {
    pool = ['🎓 学院钟声响啦', '📐 钻研营造与星象', '📚 赚够经验来转职！'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code === 'wonder_grand_clocktower') {
    pool = ['🕰️ 大钟楼好壮观！', '✨ 每一块砖都闪耀', '🔔 期待钟声响彻主岛'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_granary') {
    pool = ['🌾 物产库里满是麦香', '🍵 煮壶热茶犒劳大家', '📦 分类存好备远航'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_pasture') {
    pool = ['🐑 云绒小羊软乎乎', '🐄 晨露鲜奶真醇香', '🐔 星羽母鸡下蛋啦'];
    accent = 0x6ee7b7;
  } else if (code === 'wonder_market') {
    pool = ['🛒 集市今天真热闹', '🌱 挑些新种子回来', '💰 卖了满满一筐作物'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_kitchen') {
    pool = ['🥖 烤炉飘出麦香啦', '🍲 锅里炖着热浓汤', '🎂 想尝星穹幻彩蛋糕'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'wonder_tavern') {
    pool = ['🍽️ 暖灯小馆真温馨', '😋 吃饱喝足好幸福', '🕯️ 今晚一起聚餐呀'];
    accent = TERRA_PALETTE.amberGold;
  } else if (code === 'structure_star_wheat_field') {
    pool = ['🌾 星麦穗泛着金光', '☀️ 专注越久长得越快', '💧 给星麦浇点星泉水'];
    accent = 0x6ee7b7;
  } else if (code.startsWith('civ_clockwork') || code === 'monument_clockwork') {
    pool = ['⚙️ 黄铜齿轮咔哒响', '🔧 蒸汽工艺真精密'];
  } else if (code.startsWith('civ_arcane') || code === 'monument_arcane') {
    pool = ['🔮 紫晶共鸣好神奇', '✨ 浮空奥术微光'];
    accent = 0xc084fc;
  } else if (code.startsWith('civ_oriental') || code === 'monument_oriental') {
    pool = ['🏮 飞檐古韵真雅致', '🎋 青瓦朱墙如画'];
  } else if (code.startsWith('civ_cyber') || code === 'monument_cyber') {
    pool = ['💠 全息光幕太酷了', '⚡ 霓虹电路脉动'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code.startsWith('civ_classical') || code === 'monument_classical') {
    pool = ['🏛️ 白石柱廊好庄严', '🌿 漫步哲人广场'];
  } else if (code.startsWith('civ_abyssal') || code === 'monument_abyssal') {
    pool = ['🐚 荧光珊瑚轻摇', '🫧 深海蓝光好梦幻'];
    accent = 0x5eead4;
  } else if (code.startsWith('civ_orbital') || code === 'monument_orbital') {
    pool = ['🛸 星环轨道信号稳', '🛰️ 微重力穹顶真妙'];
    accent = TERRA_PALETTE.aetherCyan;
  } else if (code.startsWith('civ_nordic') || code === 'monument_nordic') {
    pool = ['❄️ 卢恩石碑泛冰光', '🔥 巨木长厅暖烘烘'];
    accent = 0x93c5fd;
  } else if (code === 'nature_luminous_willow' || code === 'light_firefly_lantern') {
    pool = isNightMode
      ? ['✨ 萤火虫在飞舞！', '🌿 荧光柳枝好美']
      : ['🌿 树荫下歇一会', '🍃 轻风拂过柳梢'];
    accent = 0x6ee7b7;
  }

  if (!pool) {
    pool = isNightMode
      ? ['🌙 星夜真安静呀', '✨ 散步赏星光', '🏮 灯火温柔亮着']
      : ['🌿 草地软绵绵的', '☀️ 今天天气真好', '🎶 哼着小曲散步'];
  }
  return {
    text: pool[Math.floor(Math.random() * pool.length)]!,
    accent,
  };
}

const CITIZEN_WALK_SEQ: readonly number[] = [0, 1, 2, 1];
const CITIZEN_SPRITE_SIZE = 34;
const NAV_MIN_X = -544;
const NAV_MIN_Y = -432;
const NAV_CELL = 16;
const NAV_COLS = 68;
const NAV_ROWS = 54;

/**
 * 【Homeland 母港】专属场景渲染系统：
 * 1. 手绘真实地表贴图平滑混合 + 更小巧丰富的无草皮森林树丛与接触柔影；
 * 2. 完整 2.5D 等距 Y 轴深度排序（所有树木、建筑、城墙、星辉灵兽与帆船按脚底 Y 坐标正确前后遮挡）；
 * 3. 手绘风格的发光石板路、悬浮光轨与黑曜石城墙连接段（彻底告别纯色矢量线条）；
 * 4. 支持移动已建造建筑位置、可堆叠建筑分体式「下层基座 + 顶层屋顶」加减层渲染；
 * 5. 云朵战争迷雾覆盖主岛未探索区域，运动满 3 次自动拨云开拓新领地。
 */
export class HomelandSceneSystem {
  public readonly container: Container;

  private readonly atlas: TerraSpriteAtlas;
  private readonly glowCyanTexture: Texture;
  private readonly glowAmberTexture: Texture;
  private readonly glowEmeraldTexture: Texture;

  private readonly terrainLayer: Container;
  private readonly roadLayer: Container;
  /** 统一 Y-Sorted 立体实体层：植被 + 建筑 + 城墙 + 星辉灵兽 + 探索者帆船 */
  private readonly entitiesLayer: Container;
  private readonly fogSystem: FogOfWarSystem;
  private readonly nightGlowLayer: Container;
  private readonly previewLayer: Container;
  private readonly previewRange: Graphics;
  private readonly previewLinks: Graphics;
  private readonly previewGhost: Sprite;
  private readonly previewCostPill: Container;
  private readonly previewCostBg: Graphics;
  private readonly previewCostText: Text;
  private readonly rtsOverlayLayer: Container;
  private readonly marqueeGraphics: Graphics;
  private readonly burstLayer: Container;

  private floraSprites: FloraPropRig[] = [];
  private dynamicEntities: Container[] = [];
  private burstMotes: BurstMote[] = [];
  private rtsRipples: RtsCommandRipple[] = [];
  private citizenRigs = new Map<string, CitizenWalkerRig>();
  private lastHandledRtsSeq = 0;
  private buildProgressAccum = new Map<string, number>();
  private buildCommitTimerSec = 0;
  private farmGrowthAccum = new Map<string, number>();
  private farmCommitTimerSec = 0;
  private citizenLandmarks: readonly CitizenLandmark[] = [];
  private activeContinentNames: readonly string[] = [];
  private activeStudyCompanionId: string | null = null;
  private cachedNightMode = true;
  private cachedExpansionCount = 2;
  private buildingObstacles: ObstacleEllipse[] = [];
  private wallSegmentObstacles: ObstacleSegment[] = [];
  private floraObstacles: ObstacleCircle[] = [];
  private roadSegmentHints: ObstacleSegment[] = [];
  private navWalkable = new Uint8Array(NAV_COLS * NAV_ROWS);
  private navMoveCost = new Float32Array(NAV_COLS * NAV_ROWS);
  private navWalkableCells: number[] = [];

  private spiritRigs: {
    readonly container: Container;
    readonly baseX: number;
    readonly baseY: number;
    readonly wanderRadiusX: number;
    readonly wanderRadiusY: number;
    readonly phase: number;
  }[] = [];
  private shipContainer: Container | null = null;
  private shipWakeGraphics: Graphics | null = null;
  private shipPhaseProgress = 0;
  private floraBuilt = false;

  private elapsedSec = 0;

  constructor(
    renderer: Renderer,
    atlas: TerraSpriteAtlas,
    glowCyanTexture: Texture,
    glowAmberTexture: Texture,
    glowEmeraldTexture: Texture,
  ) {
    this.atlas = atlas;
    this.glowCyanTexture = glowCyanTexture;
    this.glowAmberTexture = glowAmberTexture;
    this.glowEmeraldTexture = glowEmeraldTexture;

    this.container = new Container();
    this.container.sortableChildren = true;

    // 1. 手绘真实多群系地表 + 碧蓝海湾地形层
    this.terrainLayer = new Container();
    this.terrainLayer.zIndex = 4;
    this.container.addChild(this.terrainLayer);
    this.buildTerrainBase();

    // 2. 地面铺装层（手绘发光石板路 & 悬浮光轨连接段）
    this.roadLayer = new Container();
    this.roadLayer.zIndex = 12;
    this.container.addChild(this.roadLayer);

    // 3. 统一 Y 轴深度排序立体实体层（彻底消除后方物件遮挡前方物件的透视穿帮）
    this.entitiesLayer = new Container();
    this.entitiesLayer.zIndex = 18;
    this.entitiesLayer.sortableChildren = true;
    this.container.addChild(this.entitiesLayer);

    // 5. 云朵战争迷雾层
    this.fogSystem = new FogOfWarSystem(renderer);
    this.fogSystem.container.zIndex = 22;
    this.container.addChild(this.fogSystem.container);

    // 6. 夜间柔和光源光晕层
    this.nightGlowLayer = new Container();
    this.nightGlowLayer.zIndex = 24;
    this.nightGlowLayer.eventMode = 'none';
    this.container.addChild(this.nightGlowLayer);

    // 7. 自由建造 / 移动建筑实时光标预览层
    this.previewLayer = new Container();
    this.previewLayer.zIndex = 28;
    this.previewLayer.eventMode = 'none';
    this.previewLayer.visible = false;

    this.previewRange = new Graphics();
    this.previewLinks = new Graphics();
    this.previewGhost = new Sprite(atlas.buildings.structure);
    this.previewGhost.anchor.set(0.5, 0.72);
    this.previewGhost.width = 58;
    this.previewGhost.height = 58;
    this.previewGhost.alpha = 0.82;

    this.previewCostPill = new Container();
    this.previewCostPill.visible = false;
    this.previewCostBg = new Graphics();
    this.previewCostText = new Text({
      text: '',
      style: {
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: 11,
        fontWeight: '600',
        fill: 0xfef3c7,
      },
    });
    this.previewCostText.anchor.set(0.5);
    this.previewCostPill.addChild(this.previewCostBg, this.previewCostText);

    this.previewLayer.addChild(
      this.previewRange,
      this.previewLinks,
      this.previewGhost,
      this.previewCostPill,
    );
    this.container.addChild(this.previewLayer);

    // 7.5 RTS 框选矩形与指令涟漪层
    this.rtsOverlayLayer = new Container();
    this.rtsOverlayLayer.zIndex = 29;
    this.rtsOverlayLayer.eventMode = 'none';
    this.marqueeGraphics = new Graphics();
    this.rtsOverlayLayer.addChild(this.marqueeGraphics);
    this.container.addChild(this.rtsOverlayLayer);

    // 8. 星尘爆发粒子层
    this.burstLayer = new Container();
    this.burstLayer.zIndex = 30;
    this.burstLayer.eventMode = 'none';
    this.container.addChild(this.burstLayer);
  }

  private buildTerrainBase(): void {
    const tex = getOrCreateHomelandTerrainTexture();
    const sprite = new Sprite(tex);
    sprite.anchor.set(0.5);
    sprite.position.set(0, 0);
    sprite.width = HOMELAND_TERRAIN_WORLD_W;
    sprite.height = HOMELAND_TERRAIN_WORLD_H;
    this.terrainLayer.addChild(sprite);
  }

  private ensureFloraPropsBuilt(): void {
    if (this.floraBuilt) {
      return;
    }
    this.floraBuilt = true;
    const props = getHomelandFloraProps();
    for (const prop of props) {
      const variants = this.atlas.biomePropVariants[prop.biomeType];
      const tex =
        variants[prop.variantIndex % variants.length] ??
        this.atlas.biomeProps[prop.biomeType];

      const wrap = new Container();
      wrap.position.set(prop.x, prop.y);
      wrap.zIndex = Math.round(prop.y);

      // 柔和地面接触阴影，让无草皮林木自然“长”在手绘地面上
      const size = 36 * prop.scale;
      const shadow = new Sprite(this.atlas.contactShadow);
      shadow.anchor.set(0.5);
      shadow.position.set(0, 2);
      shadow.width = size * 0.85;
      shadow.height = size * 0.42;
      shadow.alpha = 0.65;

      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5, 0.88);
      sprite.width = size;
      sprite.height = size;
      sprite.tint = prop.tint;
      if (prop.flipX) {
        sprite.scale.x *= -1;
      }

      wrap.addChild(shadow, sprite);
      this.entitiesLayer.addChild(wrap);
      this.floraSprites.push({
        container: wrap,
        x: prop.x,
        y: prop.y,
        obstacleRadius: Math.max(13, 13 * prop.scale + 5),
      });
    }
  }

  public resetFog(): void {
    this.fogSystem.resetZones();
  }

  public sync(state: WorldStoreState): void {
    this.ensureFloraPropsBuilt();

    const homelandBuildings = state.buildings.filter(
      (b) => !b.isDeleted && b.locationId === 'homeland',
    );

    const nightTint = state.isNightMode ? 0xc2d4ee : 0xffffff;
    this.terrainLayer.children.forEach((child) => {
      if (child instanceof Sprite) {
        child.tint = nightTint;
      }
    });

    // 自动避让：若玩家在森林处铺设了道路、城墙或落成了建筑，自动隐藏紧贴其下与路缘的野生树丛避免穿模
    const buildingFootprints = homelandBuildings.map((b) => {
      const pos = getBuildingWorldPosition(b);
      const scale = getBuildingVisualScale(b.moduleCode);
      return {
        x: pos.x,
        y: pos.y,
        clearRadius: Math.max(18, Math.round(30 * scale)),
      };
    });
    const homelandLinks = state.homelandLinks ?? [];
    const roadEdgesForClear = buildExplicitConnections(
      homelandBuildings,
      homelandLinks,
      'road',
    ).edges;
    const wallEdgesForClear = buildExplicitConnections(
      homelandBuildings,
      homelandLinks,
      'wall',
    ).edges;
    const allSegments = [...roadEdgesForClear, ...wallEdgesForClear];

    for (const flora of this.floraSprites) {
      const fx = flora.x;
      const fy = flora.y;
      const blockedByNode = buildingFootprints.some(
        (p) => Math.hypot(p.x - fx, p.y - fy) < p.clearRadius,
      );
      const blockedBySeg =
        !blockedByNode &&
        allSegments.some(
          (e) =>
            pointToSegmentDist(fx, fy - 5, e.ax, e.ay, e.bx, e.by) < 24,
        );
      flora.container.visible = !(blockedByNode || blockedBySeg);
      flora.container.alpha = state.isNightMode ? 0.92 : 1.0;
    }

    // 1. 同步 Homeland 云朵迷雾驱散区
    const expansionZones = getHomelandExpansionZones(
      state.habitState.islandExpansionCount,
    );
    const fogTargets: FogClearTarget[] = expansionZones.map((zone, idx) => ({
      id: zone.id,
      x: zone.x,
      y: zone.y,
      radius: zone.radius,
      strength: 1.0,
      color: idx === 0 ? TERRA_PALETTE.aetherCyan : TERRA_PALETTE.amberGold,
    }));

    for (const b of homelandBuildings) {
      const def = getBlueprintDef(b.moduleCode);
      if (!def?.emitsLight && b.moduleType !== 'wonder') {
        continue;
      }
      const pos = getBuildingWorldPosition(b);
      fogTargets.push({
        id: `homeland-light:${b.id}`,
        x: pos.x,
        y: pos.y,
        radius: b.moduleType === 'wonder' ? 165 : 132,
        strength: 0.94,
        color: TERRA_PALETTE.amberGold,
      });
    }
    this.fogSystem.syncClearTargets(fogTargets);

    // 2. 清理上一帧动态实体（保留静态林木），重建 Y-Sorted 建筑、城墙与活体生物
    for (const ent of this.dynamicEntities) {
      this.entitiesLayer.removeChild(ent);
      ent.destroy({ children: true });
    }
    this.dynamicEntities = [];

    this.renderHandDrawnRoadAndWallNetworks(
      homelandBuildings,
      homelandLinks,
      state.selectedBuildingId,
      state.movingBuildingId,
      state.selectedLinkId,
      state.buildChainAnchorId,
      state.interactionMode !== 'build' && !state.movingBuildingId,
    );
    this.renderModularBuildings(
      homelandBuildings,
      state.selectedBuildingId,
      state.movingBuildingId,
    );
    this.renderNightLightHalos(homelandBuildings, state.isNightMode);
    this.syncLivingActors(state);
    this.rebuildCitizenNavMap(
      state,
      homelandBuildings,
      roadEdgesForClear,
      wallEdgesForClear,
    );
    this.syncCitizens(state, homelandBuildings);

    // 3. 响应来自 UI 指令栏或大工程面板的 RTS 调度命令
    const cmd = state.rtsCommandEvent;
    if (cmd && cmd.seq > this.lastHandledRtsSeq) {
      this.lastHandledRtsSeq = cmd.seq;
      this.executeRtsCommand(
        cmd.citizenIds,
        cmd.kind,
        cmd.x,
        cmd.y,
        cmd.targetBuildingId ?? null,
      );
    }
  }

  /** 绘制实时 RTS 框选青色半透明矩形 */
  public updateBoxSelectMarquee(
    startX: number,
    startY: number,
    currX: number,
    currY: number,
  ): void {
    const minX = Math.min(startX, currX);
    const minY = Math.min(startY, currY);
    const w = Math.abs(currX - startX);
    const h = Math.abs(currY - startY);
    this.marqueeGraphics.clear();
    if (w < 3 && h < 3) return;
    this.marqueeGraphics
      .rect(minX, minY, w, h)
      .fill({ color: TERRA_PALETTE.aetherCyan, alpha: 0.16 })
      .stroke({ width: 1.6, color: TERRA_PALETTE.aetherCyan, alpha: 0.92 });
  }

  public clearBoxSelectMarquee(): void {
    this.marqueeGraphics.clear();
  }

  /** 松开框选矩形时，选中框内全部主城居民 */
  public finishBoxSelectMarquee(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    didDrag: boolean,
  ): void {
    this.marqueeGraphics.clear();
    if (!didDrag) return;
    const minX = Math.min(startX, endX) - 10;
    const maxX = Math.max(startX, endX) + 10;
    const minY = Math.min(startY, endY) - 18;
    const maxY = Math.max(startY, endY) + 10;
    const picked: string[] = [];
    for (const rig of this.citizenRigs.values()) {
      if (rig.x >= minX && rig.x <= maxX && rig.y >= minY && rig.y <= maxY) {
        picked.push(rig.id);
      }
    }
    const store = useWorldStore.getState();
    store.selectCitizens(picked);
    if (picked.length > 0) {
      for (const id of picked) {
        const rig = this.citizenRigs.get(id);
        if (rig) {
          this.spawnBurstMotes(rig.x, rig.y - 8, TERRA_PALETTE.aetherCyan, 4);
        }
      }
      store.setBuildFeedback(
        `已框选 ${picked.length} 位居民！右键空地行军、右键/点击工地开工建造，或右键「拓荒学院」前往转职。`,
      );
    }
  }

  /** 经典 RTS 右键调度：对已选中的居民发布行军 / 建造 / 前往学院指令 */
  public handleRightClick(worldX: number, worldY: number): void {
    const state = useWorldStore.getState();
    if (
      state.worldView.kind !== 'homeland' ||
      state.interactionMode !== 'explore' ||
      state.movingBuildingId
    ) {
      return;
    }
    if (state.selectedCitizenIds.length === 0) {
      return;
    }
    const hitBuilding = this.hitTestHomelandBuilding(state, worldX, worldY);
    if (hitBuilding && isBuildingActiveConstructionSite(hitBuilding)) {
      const pos = getBuildingWorldPosition(hitBuilding);
      this.executeRtsCommand(state.selectedCitizenIds, 'build', pos.x, pos.y, hitBuilding.id);
      return;
    }
    if (hitBuilding && isFarmlandBuilding(hitBuilding) && isBuildingCompleted(hitBuilding)) {
      if (hitBuilding.plantedCropId) {
        const pos = getBuildingWorldPosition(hitBuilding);
        this.executeRtsCommand(state.selectedCitizenIds, 'farm', pos.x, pos.y, hitBuilding.id);
      } else {
        state.selectBuilding(hitBuilding.id);
        state.setBuildFeedback('🌱 这块农田尚未播种，请在右侧记录板选择种子播种后再派居民照料！');
      }
      return;
    }
    if (
      hitBuilding &&
      hitBuilding.moduleCode === 'wonder_pioneer_academy' &&
      isBuildingCompleted(hitBuilding)
    ) {
      const pos = getBuildingWorldPosition(hitBuilding);
      this.executeRtsCommand(
        state.selectedCitizenIds,
        'visit_academy',
        pos.x,
        pos.y,
        hitBuilding.id,
      );
      return;
    }
    this.executeRtsCommand(state.selectedCitizenIds, 'move', worldX, worldY, null);
  }

  private hitTestHomelandBuilding(
    state: WorldStoreState,
    worldX: number,
    worldY: number,
  ): HomelandBuilding | null {
    const homelandBuildings = state.buildings
      .filter((b) => !b.isDeleted && b.locationId === 'homeland')
      .map((b) => ({ b, pos: getBuildingWorldPosition(b) }))
      .sort((a, c) => c.pos.y - a.pos.y);

    for (const { b, pos } of homelandBuildings) {
      const dx = worldX - pos.x;
      const dy = worldY - pos.y;
      let hit = false;
      if (b.moduleType === 'wall') {
        hit = Math.abs(dx) <= 22 && dy >= -34 && dy <= 14;
      } else if (b.moduleType === 'road') {
        hit = Math.hypot(dx, dy) <= 17;
      } else {
        const scale = getBuildingVisualScale(b.moduleCode);
        const halfW = Math.max(15, 28 * scale);
        const topH = Math.max(24, 48 * scale);
        const botH = Math.max(10, 16 * scale);
        const extraStackH = Math.max(0, (b.stackLevel - 1) * 18 * scale);
        hit = Math.abs(dx) <= halfW && dy >= -topH - extraStackH && dy <= botH;
      }
      if (hit) {
        return b;
      }
    }
    return null;
  }

  private spawnRtsRipple(x: number, y: number, color: number): void {
    const g = new Graphics();
    g.position.set(x, y);
    this.rtsOverlayLayer.addChild(g);
    this.rtsRipples.push({
      graphics: g,
      x,
      y,
      color,
      age: 0,
      maxAge: 0.62,
    });
  }

  private updateRtsRipples(dtSec: number): void {
    if (this.rtsRipples.length === 0) return;
    const alive: RtsCommandRipple[] = [];
    for (const rip of this.rtsRipples) {
      rip.age += dtSec;
      if (rip.age >= rip.maxAge) {
        rip.graphics.destroy();
        continue;
      }
      const t = rip.age / rip.maxAge;
      const r = 6 + t * 24;
      const alpha = (1 - t) * 0.9;
      rip.graphics.clear();
      rip.graphics
        .ellipse(0, 0, r, r * 0.56)
        .stroke({ width: 2.2 * (1 - t * 0.4), color: rip.color, alpha });
      if (t < 0.45) {
        rip.graphics
          .circle(0, 0, 3.2 * (1 - t))
          .fill({ color: rip.color, alpha: alpha * 0.9 });
      }
      alive.push(rip);
    }
    this.rtsRipples = alive;
  }

  /** 为选定居民规划编队/工地/学院寻路并弹出 RTS 响应反馈 */
  private executeRtsCommand(
    citizenIds: readonly string[],
    kind: 'move' | 'build' | 'visit_academy' | 'farm',
    targetX: number,
    targetY: number,
    targetBuildingId: string | null,
  ): void {
    const rigs = citizenIds
      .map((id) => this.citizenRigs.get(id))
      .filter((r): r is CitizenWalkerRig => Boolean(r));
    if (rigs.length === 0) return;

    const rippleColor =
      kind === 'build'
        ? TERRA_PALETTE.amberGold
        : kind === 'visit_academy'
          ? TERRA_PALETTE.aetherCyan
          : kind === 'farm'
            ? 0x34d399
            : 0x34d399;
    this.spawnRtsRipple(targetX, targetY, rippleColor);

    const state = useWorldStore.getState();
    const targetBuilding = targetBuildingId
      ? state.buildings.find((b) => b.id === targetBuildingId && !b.isDeleted) ?? null
      : null;

    rigs.forEach((rig, idx) => {
      if (targetBuilding && (kind === 'build' || kind === 'farm' || kind === 'visit_academy')) {
        this.dispatchRigToBuilding(rig, targetBuilding, kind, idx);
      } else {
        const ringRadius = rigs.length === 1 ? 0 : 16;
        const angle = (Math.PI * 2 * idx) / Math.max(1, rigs.length) + 0.35;
        const desiredX = targetX + Math.cos(angle) * ringRadius;
        const desiredY = targetY + Math.sin(angle) * ringRadius * 0.72;
        this.dispatchRigToPoint(rig, desiredX, desiredY, 'march', null);
      }

      if (idx === 0) {
        const line =
          kind === 'build'
            ? '🔨 收到！立刻开工建造'
            : kind === 'visit_academy'
              ? '🎓 马上前往拓荒学院！'
              : kind === 'farm'
                ? targetBuilding && isFarmlandRipe(targetBuilding)
                  ? '🌾 收到，前去收割星麦！'
                  : '💧 收到，前去照料星麦田！'
                : '🏃 收到，正在前往！';
        this.showCitizenBubble(rig, line, 2.5, rippleColor);
      }
    });

    const label = targetBuilding?.label ?? '目标位置';
    const rigIds = rigs.map((r) => r.id);
    if (kind === 'farm' && targetBuildingId) {
      state.setCitizenAssignedFarm(rigIds, targetBuildingId);
    } else if (kind === 'build' && targetBuildingId) {
      state.setCitizenAssignedBuild(rigIds, targetBuildingId);
    } else {
      state.setCitizenAssignedFarm(rigIds, null);
      state.setCitizenAssignedBuild(rigIds, null);
    }
    if (kind === 'build') {
      state.setBuildFeedback(`🔨 已指派 ${rigs.length} 位居民前往「${label}」加速施工！`);
    } else if (kind === 'visit_academy') {
      state.setBuildFeedback(`🎓 已指派 ${rigs.length} 位居民前往「拓荒学院」研修转职`);
    } else if (kind === 'farm') {
      const ripe = targetBuilding ? isFarmlandRipe(targetBuilding) : false;
      state.setBuildFeedback(
        ripe
          ? `🌾 已指派 ${rigs.length} 位居民前往「${label}」收割成熟星麦！`
          : `💧 已指派 ${rigs.length} 位居民前往「${label}」照料催熟星麦！`,
      );
    }
  }

  /**
   * 统一处理母港画布点击（移动、建造/链式起止、探索态选中建筑/连接段或点击空地取消选中），
   * 彻底消除 Pixi pointertap 与 DOM pointerup 竞态导致的误取消或无法选中问题。
   */
  public handleCanvasTap(worldX: number, worldY: number): void {
    const state = useWorldStore.getState();
    if (state.worldView.kind !== 'homeland') {
      return;
    }

    // 1. 正在移动已有建筑
    if (state.movingBuildingId) {
      const res = state.moveBuilding(state.movingBuildingId, worldX, worldY);
      if (res.ok) {
        this.spawnBurstMotes(worldX, worldY - 10, TERRA_PALETTE.amberGold, 12);
      }
      return;
    }

    // 2. 正在自由落位新建筑（含道路/城墙既有节点起笔、链式延伸、既有节点直连收口）
    if (state.interactionMode === 'build' && state.activeBuildBrush) {
      const res = state.placeHomelandModule(worldX, worldY, state.activeBuildBrush);
      if (res.ok) {
        this.spawnBurstMotes(worldX, worldY - 10, TERRA_PALETTE.aetherCyan, 12);
      }
      return;
    }

    // 3. 探索模式：先支持移动端/快捷点击指派已选居民，再命中建筑 -> 连接段 -> 空白处取消选中
    const hitBuilding = this.hitTestHomelandBuilding(state, worldX, worldY);

    if (state.selectedCitizenIds.length > 0) {
      if (hitBuilding && isBuildingActiveConstructionSite(hitBuilding)) {
        const pos = getBuildingWorldPosition(hitBuilding);
        this.executeRtsCommand(state.selectedCitizenIds, 'build', pos.x, pos.y, hitBuilding.id);
        return;
      }
      if (
        hitBuilding &&
        isFarmlandBuilding(hitBuilding) &&
        isBuildingCompleted(hitBuilding) &&
        hitBuilding.plantedCropId
      ) {
        const pos = getBuildingWorldPosition(hitBuilding);
        this.executeRtsCommand(state.selectedCitizenIds, 'farm', pos.x, pos.y, hitBuilding.id);
        return;
      }
      if (
        hitBuilding &&
        hitBuilding.moduleCode === 'wonder_pioneer_academy' &&
        isBuildingCompleted(hitBuilding) &&
        state.rtsBoxSelectMode
      ) {
        const pos = getBuildingWorldPosition(hitBuilding);
        this.executeRtsCommand(
          state.selectedCitizenIds,
          'visit_academy',
          pos.x,
          pos.y,
          hitBuilding.id,
        );
        return;
      }
      if (!hitBuilding && state.rtsBoxSelectMode) {
        this.executeRtsCommand(state.selectedCitizenIds, 'move', worldX, worldY, null);
        return;
      }
    }

    if (hitBuilding) {
      if (state.selectedCitizenIds.length > 0) {
        state.clearSelectedCitizens();
      }
      state.selectBuilding(hitBuilding.id);
      return;
    }

    const homelandBuildings = state.buildings
      .filter((b) => !b.isDeleted && b.locationId === 'homeland')
      .map((b) => ({ b, pos: getBuildingWorldPosition(b) }))
      .sort((a, c) => c.pos.y - a.pos.y);

    // 3b. 其次命中道路或城墙连接段
    const homelandLinks = state.homelandLinks ?? [];
    const byId = new Map<string, { readonly x: number; readonly y: number }>();
    for (const item of homelandBuildings) {
      byId.set(item.b.id, item.pos);
    }

    let bestLinkId: string | null = null;
    let bestDist = Infinity;
    for (const link of homelandLinks) {
      const pa = byId.get(link.fromId);
      const pb = byId.get(link.toId);
      if (!pa || !pb) continue;
      const dist =
        link.kind === 'wall'
          ? Math.min(
              pointToSegmentDist(worldX, worldY, pa.x, pa.y, pb.x, pb.y),
              pointToSegmentDist(worldX, worldY + 10, pa.x, pa.y, pb.x, pb.y),
            )
          : pointToSegmentDist(worldX, worldY, pa.x, pa.y, pb.x, pb.y);
      if (dist <= 14 && dist < bestDist) {
        bestDist = dist;
        bestLinkId = link.id;
      }
    }
    if (bestLinkId) {
      state.selectLink(bestLinkId);
      return;
    }

    // 3c. 点击空白处 -> 取消选中居民、建筑或连接段
    if (state.selectedCitizenIds.length > 0) {
      state.clearSelectedCitizens();
    }
    if (state.selectedBuildingId || state.selectedLinkId) {
      state.clearHomelandSelection();
    }
  }

  /**
   * 每帧跟随鼠标实时预览自由建造或移动建筑的外观、合法判定圈与邻近路网自动拼接线。
   */
  public updateCursorPreview(
    cursorWorldX: number,
    cursorWorldY: number,
    state: WorldStoreState,
  ): void {
    if (state.worldView.kind !== 'homeland') {
      this.previewLayer.visible = false;
      return;
    }

    const movingBuilding = state.movingBuildingId
      ? state.buildings.find((b) => b.id === state.movingBuildingId && !b.isDeleted) ?? null
      : null;

    const activeBrush =
      state.interactionMode === 'build' ? state.activeBuildBrush : null;

    if (!movingBuilding && !activeBrush) {
      this.previewLayer.visible = false;
      return;
    }

    const moduleCode = movingBuilding?.moduleCode ?? activeBrush!.moduleCode;
    const moduleType = movingBuilding?.moduleType ?? activeBrush!.moduleType;
    const rotation = movingBuilding?.rotation ?? state.buildRotation;

    const def = getBlueprintDef(moduleCode);
    const homelandBuildings = state.buildings.filter(
      (b) =>
        !b.isDeleted &&
        b.locationId === 'homeland' &&
        b.id !== movingBuilding?.id,
    );
    const unlockedZones = getHomelandExpansionZones(
      state.habitState.islandExpansionCount,
    );
    const fogScale = def?.requiresCoastline ? 1.12 : 0.96;
    const inUnlockedFog =
      unlockedZones.some(
        (z) => Math.hypot(cursorWorldX - z.x, cursorWorldY - z.y) <= z.radius * fogScale,
      ) ||
      homelandBuildings.some((b) => {
        const bDef = getBlueprintDef(b.moduleCode);
        if (!bDef?.emitsLight && b.moduleType !== 'wonder') {
          return false;
        }
        const pos = getBuildingWorldPosition(b);
        return Math.hypot(cursorWorldX - pos.x, cursorWorldY - pos.y) <= 135;
      });

    const sample = sampleHomelandTerrain(cursorWorldX, cursorWorldY);
    const minElev = moduleType === 'road' ? -0.14 : 0.01;
    const terrainValid = def?.requiresCoastline
      ? sampleHomelandCoastline(cursorWorldX, cursorWorldY).isCoastline
      : sample.elevation >= minElev;
    const existingLinks = state.homelandLinks ?? [];

    // 链式建造预览：识别光标是否命中既有同类节点（城墙按 44×44 精灵真实包围盒，道路按半径 24px）
    const isChainableBrush =
      !movingBuilding && (moduleType === 'road' || moduleType === 'wall');
    const chainAnchor =
      isChainableBrush && state.buildChainAnchorId
        ? homelandBuildings.find(
            (b) => b.id === state.buildChainAnchorId && b.moduleType === moduleType,
          ) ?? null
        : null;

    const hitExistingPeer = isChainableBrush
      ? homelandBuildings.find((b) => {
          if (b.moduleType !== moduleType) return false;
          const bp = getBuildingWorldPosition(b);
          const dx = cursorWorldX - bp.x;
          const dy = cursorWorldY - bp.y;
          if (moduleType === 'wall') {
            // 对齐 build-wall.png (44×44, anchor 0.5/0.74)：x ∈ [-22, 22], y ∈ [-34, 14]
            return Math.abs(dx) <= 22 && dy >= -34 && dy <= 14;
          }
          return Math.hypot(dx, dy) <= 24;
        }) ?? null
      : null;

    // 悬停在既有同类节点上时：
    // - 若尚未起笔 -> 作为「起笔」吸附（绿色）；
    // - 若已有起点且悬停在另一个既有同类节点上（无论本轮是否新建过）-> 作为「直接连线并终止本轮建造」吸附（琥珀金）。
    const isHoverStartExisting = Boolean(
      hitExistingPeer && (!chainAnchor || hitExistingPeer.id === chainAnchor.id),
    );
    const snapCloseTarget =
      hitExistingPeer && chainAnchor && hitExistingPeer.id !== chainAnchor.id
        ? hitExistingPeer
        : null;
    const snappedNode = snapCloseTarget ?? (isHoverStartExisting ? hitExistingPeer : null);

    const previewTargetPos = snappedNode
      ? getBuildingWorldPosition(snappedNode)
      : { x: cursorWorldX, y: cursorWorldY };

    // 按连接段实际长度计算实时总费用（节点费 + 连接段长度费）
    const anchorPosForCost = chainAnchor ? getBuildingWorldPosition(chainAnchor) : null;
    const previewLinkDist =
      anchorPosForCost && !isHoverStartExisting
        ? Math.hypot(
            previewTargetPos.x - anchorPosForCost.x,
            previewTargetPos.y - anchorPosForCost.y,
          )
        : 0;
    const previewLinkCost =
      anchorPosForCost && !isHoverStartExisting
        ? computeHomelandLinkCost(moduleCode, previewLinkDist)
        : null;
    const previewTotalCost = movingBuilding
      ? {}
      : snapCloseTarget && previewLinkCost
        ? previewLinkCost
        : previewLinkCost && def
          ? mergeResourceCosts(def.cost, previewLinkCost)
          : def?.cost ?? {};
    const affordable = movingBuilding
      ? true
      : canAffordCost(state.habitState.resources, previewTotalCost);

    // 检查光标落点是否与既有连接段过近（吸附既有节点时跳过）
    let blockedByLink = false;
    if (!snappedNode) {
      const bMap = new Map<string, HomelandBuilding>();
      for (const b of homelandBuildings) bMap.set(b.id, b);
      const ptClear = moduleType === 'road' || moduleType === 'wall' ? 16 : 24;
      for (const link of existingLinks) {
        if (
          chainAnchor &&
          (link.fromId === chainAnchor.id || link.toId === chainAnchor.id)
        ) {
          continue;
        }
        const la = bMap.get(link.fromId);
        const lb = bMap.get(link.toId);
        if (!la || !lb) continue;
        const pa = getBuildingWorldPosition(la);
        const pb = getBuildingWorldPosition(lb);
        if (
          pointToSegmentDist(cursorWorldX, cursorWorldY, pa.x, pa.y, pb.x, pb.y) <
          ptClear
        ) {
          blockedByLink = true;
          break;
        }
      }
    }

    let chainClear = true;
    if (chainAnchor && !isHoverStartExisting) {
      const anchorPos = getBuildingWorldPosition(chainAnchor);
      const check = validateHomelandLinkClearance(
        anchorPos,
        previewTargetPos,
        chainAnchor.id,
        snapCloseTarget ? snapCloseTarget.id : null,
        homelandBuildings,
        existingLinks,
      );
      chainClear = check.ok;
    }

    const canPlace = isHoverStartExisting
      ? true
      : snapCloseTarget
        ? chainClear && affordable
        : affordable &&
          inUnlockedFog &&
          terrainValid &&
          !blockedByLink &&
          chainClear;

    const tex =
      this.atlas.buildingByCode[moduleCode] ?? this.atlas.buildings[moduleType];
    const scale = getBuildingVisualScale(moduleCode);
    this.previewGhost.texture = tex;
    this.previewGhost.width = 56 * scale;
    this.previewGhost.height = 56 * scale;
    this.previewGhost.scale.x =
      Math.abs(this.previewGhost.scale.x) *
      (rotation === 90 || rotation === 270 ? -1 : 1);
    // 吸附既有节点（起笔或收口）时隐藏虚影，仅显示清晰吸附环与连接预览线
    this.previewGhost.alpha = snappedNode ? 0 : canPlace ? 0.84 : 0.36;
    this.previewGhost.tint = canPlace ? 0xffffff : 0xfca5a5;

    const color = canPlace
      ? isHoverStartExisting
        ? 0x34d399
        : snapCloseTarget || movingBuilding
          ? TERRA_PALETTE.amberGold
          : TERRA_PALETTE.aetherCyan
      : 0xf87171;
    this.previewRange.clear();
    this.previewRange
      .circle(0, 0, snappedNode ? 22 : Math.max(14, 28 * scale))
      .fill({ color, alpha: snappedNode ? 0.18 : 0.12 })
      .stroke({ width: snappedNode ? 2.2 : 1.6, color, alpha: 0.9 });

    this.previewLinks.clear();
    if (chainAnchor && !isHoverStartExisting) {
      const anchorPos = getBuildingWorldPosition(chainAnchor);
      const relX = anchorPos.x - previewTargetPos.x;
      const relY = anchorPos.y - previewTargetPos.y;
      this.previewLinks
        .moveTo(0, 0)
        .lineTo(relX, relY)
        .stroke({
          width: 4,
          color: canPlace
            ? snapCloseTarget
              ? TERRA_PALETTE.amberGold
              : 0x34d399
            : 0xf87171,
          alpha: 0.82,
          cap: 'round',
        });

      const costStr = formatResourceCostShort(previewTotalCost);
      const pillLabel = affordable
        ? `${Math.round(previewLinkDist)}m · 需 ${costStr}`
        : `资源不足 · 需 ${costStr}`;
      this.previewCostText.text = pillLabel;
      this.previewCostText.style.fill = affordable ? 0xfef3c7 : 0xfecaca;
      const pillW = Math.max(82, this.previewCostText.width + 18);
      const pillH = 22;
      this.previewCostBg.clear();
      this.previewCostBg
        .roundRect(-pillW / 2, -pillH / 2, pillW, pillH, 11)
        .fill({ color: affordable ? 0x0b1224 : 0x450a0a, alpha: 0.88 })
        .stroke({
          width: 1.2,
          color: affordable ? TERRA_PALETTE.amberGold : 0xf87171,
          alpha: 0.85,
        });
      this.previewCostPill.position.set(relX * 0.5, relY * 0.5 - 18);
      this.previewCostPill.visible = true;
    } else {
      this.previewCostPill.visible = false;
    }

    this.previewLayer.visible = true;
    this.previewLayer.position.set(previewTargetPos.x, previewTargetPos.y);
  }

  public update(dtSec: number): void {
    this.elapsedSec += dtSec;

    this.fogSystem.update(dtSec);

    for (const rig of this.spiritRigs) {
      rig.container.x =
        rig.baseX + Math.sin(this.elapsedSec * 0.55 + rig.phase) * rig.wanderRadiusX;
      rig.container.y =
        rig.baseY + Math.cos(this.elapsedSec * 0.8 + rig.phase) * rig.wanderRadiusY;
      rig.container.zIndex = Math.round(rig.container.y);
    }

    this.updateExplorerShip(dtSec);
    this.updateCitizens(dtSec);
    this.updateRtsRipples(dtSec);

    if (this.nightGlowLayer.visible) {
      this.nightGlowLayer.alpha = 0.82 + 0.18 * Math.sin(this.elapsedSec * 1.9);
    }

    this.updateBurstMotes(dtSec);
  }

  /**
   * 手绘风格道路 & 黑曜石城墙连接段渲染（严格基于玩家显式链式建造生成的 HomelandLink，不再自动连接）
   */
  private renderHandDrawnRoadAndWallNetworks(
    buildings: readonly HomelandBuilding[],
    links: readonly HomelandLink[],
    selectedBuildingId: string | null,
    movingBuildingId: string | null,
    selectedLinkId: string | null,
    buildChainAnchorId: string | null,
    linksInteractive: boolean,
  ): void {
    for (const child of this.roadLayer.removeChildren()) {
      child.destroy({ children: true });
    }

    const roads = buildings.filter((b) => b.moduleType === 'road');
    const walls = buildings.filter((b) => b.moduleType === 'wall');

    const roadNet = buildExplicitConnections(roads, links, 'road');
    const wallNet = buildExplicitConnections(walls, links, 'wall');

    // 1. 手绘有机鹅卵石路 & 悬浮以太光轨网络
    const roadNetworkContainer = buildHandInkedRoadNetwork(
      roads,
      roadNet,
      selectedBuildingId,
      movingBuildingId,
      selectedLinkId,
      buildChainAnchorId,
      linksInteractive,
    );
    this.roadLayer.addChild(roadNetworkContainer);

    // 2. 手绘 2.5D 黑曜石城墙段（精准连接两座堡垒 PNG 立方体对应外壁顶点，探索态支持点击选中删除）
    for (const edge of wallNet.edges) {
      const wallSeg = createHandInkedWallSegment(
        edge,
        selectedLinkId,
        linksInteractive,
      );
      this.entitiesLayer.addChild(wallSeg);
      this.dynamicEntities.push(wallSeg);
    }

    for (const wall of walls) {
      const pos = getBuildingWorldPosition(wall);
      const isSelected = selectedBuildingId === wall.id;
      const isMoving = movingBuildingId === wall.id;
      const isChainAnchor = buildChainAnchorId === wall.id;

      const wallWrap = new Container();
      wallWrap.position.set(pos.x, pos.y);
      wallWrap.zIndex = Math.round(pos.y);
      wallWrap.alpha = isMoving ? 0.42 : 1;
      wallWrap.eventMode = 'static';
      wallWrap.cursor = 'pointer';

      const shadow = new Sprite(this.atlas.contactShadow);
      shadow.anchor.set(0.5);
      shadow.position.set(0, 3);
      shadow.width = 44;
      shadow.height = 20;
      shadow.alpha = 0.72;

      if (isChainAnchor) {
        const anchorRing = new Graphics();
        anchorRing
          .ellipse(0, 2, 18, 11)
          .stroke({ width: 2.2, color: 0x34d399, alpha: 0.95 });
        wallWrap.addChild(anchorRing);
      }

      const pillar = new Sprite(this.atlas.buildings.wall);
      pillar.anchor.set(0.5, 0.74);
      pillar.width = 44;
      pillar.height = 44;
      if (isSelected) {
        pillar.tint = 0xbae6fd;
      }

      wallWrap.addChild(shadow, pillar);
      this.entitiesLayer.addChild(wallWrap);
      this.dynamicEntities.push(wallWrap);
    }
  }

  /**
   * 渲染模块化主体建筑（纳入 Y-Sorted 立体层；堆叠建筑自动采用「下层基础贴图堆高 + 顶层独立屋顶盖」）
   */
  private renderModularBuildings(
    buildings: readonly HomelandBuilding[],
    selectedBuildingId: string | null,
    movingBuildingId: string | null,
  ): void {
    const nonAutoTile = buildings.filter(
      (b) => b.moduleType !== 'road' && b.moduleType !== 'wall',
    );

    for (const building of nonAutoTile) {
      const pos = getBuildingWorldPosition(building);
      const group = new Container();
      group.position.set(pos.x, pos.y);
      group.zIndex = Math.round(pos.y);
      group.alpha = movingBuildingId === building.id ? 0.42 : 1;
      group.eventMode = 'static';
      group.cursor = 'pointer';

      const scale = getBuildingVisualScale(building.moduleCode);
      const isSelected = selectedBuildingId === building.id;
      if (isSelected) {
        const aura = new Sprite(this.glowCyanTexture);
        aura.anchor.set(0.5);
        aura.width = 78 * scale;
        aura.height = 78 * scale;
        aura.alpha = 0.82;
        group.addChild(aura);
      }

      // 柔和接地阴影
      const shadow = new Sprite(this.atlas.contactShadow);
      shadow.anchor.set(0.5);
      shadow.position.set(0, 4 * scale);
      shadow.width = 56 * scale;
      shadow.height = 26 * scale;
      shadow.alpha = 0.72;
      group.addChild(shadow);

      const def = getBlueprintDef(building.moduleCode);
      const stackSpec = this.atlas.stackLayers[building.moduleCode];
      const layers = def?.stackable ? Math.min(Math.max(1, building.stackLevel), 4) : 1;
      const flipScale = building.rotation === 90 || building.rotation === 270 ? -1 : 1;
      const completed = isBuildingCompleted(building);
      const activeSite = isBuildingActiveConstructionSite(building);
      const awaitingFunding = isGrandProjectAwaitingFunding(building);

      if (!completed) {
        const tex =
          this.atlas.buildingByCode[building.moduleCode] ??
          this.atlas.buildings[building.moduleType];
        const spriteSize = 58 * scale;
        const pct = Math.max(0, Math.min(100, building.constructionProgress ?? 0));
        const totalStages = building.projectTotalStages ?? def?.grandProjectStages?.length ?? 6;
        const stageIdx = building.projectStage ?? 0;
        const revealFrac = def?.isGrandProject
          ? Math.max(
              0.12,
              Math.min(1, (stageIdx + (activeSite ? pct / 100 : 0)) / Math.max(1, totalStages)),
            )
          : Math.max(0.14, Math.min(1, pct / 100));

        // 1) 蓝图半透明剪影底稿
        const ghost = new Sprite(tex);
        ghost.anchor.set(0.5, 0.78);
        ghost.width = spriteSize;
        ghost.height = spriteSize;
        ghost.scale.x = Math.abs(ghost.scale.x) * flipScale;
        ghost.alpha = 0.28;
        ghost.tint = 0x7dd3fc;
        group.addChild(ghost);

        // 2) 自底向上逐层显现的实景主体（使用垂直遮罩精确裁剪）
        const solid = new Sprite(tex);
        solid.anchor.set(0.5, 0.78);
        solid.width = spriteSize;
        solid.height = spriteSize;
        solid.scale.x = Math.abs(solid.scale.x) * flipScale;
        const maskH = spriteSize * revealFrac;
        const bottomY = spriteSize * 0.22;
        const clipMask = new Graphics();
        clipMask.rect(-spriteSize * 0.6, bottomY - maskH, spriteSize * 1.2, maskH + 4).fill(0xffffff);
        solid.mask = clipMask;
        group.addChild(clipMask, solid);

        // 3) 手绘木质施工脚手架与交叉斜撑
        const scaffold = new Graphics();
        const halfW = 20 * scale;
        const topY = -36 * scale * Math.max(0.45, revealFrac + 0.15);
        const baseY = 6 * scale;
        // 立柱
        scaffold
          .moveTo(-halfW, baseY)
          .lineTo(-halfW, topY)
          .moveTo(halfW, baseY)
          .lineTo(halfW, topY)
          .stroke({ width: 2.2, color: 0xb45309, alpha: 0.92 });
        // 横梁与 X 型斜撑
        const midY = (baseY + topY) * 0.52;
        scaffold
          .moveTo(-halfW - 3, baseY - 4)
          .lineTo(halfW + 3, baseY - 4)
          .moveTo(-halfW - 2, midY)
          .lineTo(halfW + 2, midY)
          .moveTo(-halfW, baseY - 4)
          .lineTo(halfW, midY)
          .moveTo(halfW, baseY - 4)
          .lineTo(-halfW, midY)
          .stroke({ width: 1.5, color: 0xf59e0b, alpha: 0.8 });
        group.addChild(scaffold);

        // 4) 工地进度条 / 等待注资标签
        const barW = Math.max(46, 48 * scale);
        const pillY = 12 * scale;
        const hud = new Graphics();
        if (awaitingFunding) {
          hud
            .roundRect(-barW * 0.78, pillY - 8, barW * 1.56, 16, 8)
            .fill({ color: 0x0b1326, alpha: 0.9 })
            .stroke({ width: 1.2, color: TERRA_PALETTE.amberGold, alpha: 0.9 });
          const badge = new Text({
            text: `✨ 待注资 ${stageIdx}/${totalStages}`,
            style: {
              fontFamily: 'system-ui, -apple-system, sans-serif',
              fontSize: 9.5,
              fontWeight: '700',
              fill: 0xfde68a,
            },
          });
          badge.anchor.set(0.5);
          badge.position.set(0, pillY);
          group.addChild(hud, badge);
        } else {
          hud
            .roundRect(-barW / 2 - 2, pillY - 4, barW + 4, 8, 4)
            .fill({ color: 0x070b16, alpha: 0.88 })
            .stroke({ width: 1, color: TERRA_PALETTE.amberGold, alpha: 0.7 });
          if (pct > 1) {
            hud
              .roundRect(-barW / 2, pillY - 2, Math.max(3, (barW * pct) / 100), 4, 2)
              .fill({ color: TERRA_PALETTE.amberGold, alpha: 0.95 });
          }
          const lbl = new Text({
            text: def?.isGrandProject
              ? `🔨 ${stageIdx + 1}/${totalStages} · ${Math.round(pct)}%`
              : `🔨 施工 ${Math.round(pct)}%`,
            style: {
              fontFamily: 'system-ui, -apple-system, sans-serif',
              fontSize: 9,
              fontWeight: '700',
              fill: 0xfef3c7,
              stroke: { color: 0x070b16, width: 2.2 },
            },
          });
          lbl.anchor.set(0.5, 0);
          lbl.position.set(0, pillY + 6);
          group.addChild(hud, lbl);
        }
      } else if (layers > 1 && stackSpec) {
        // 按每种建筑实测像素比例精确匹配下层基座与顶层屋顶尺寸与层高
        const isGreenhouse = building.moduleCode === 'structure_glass_greenhouse';
        const isCabin = building.moduleCode === 'structure_scholar_cabin';

        const baseSize = (isGreenhouse ? 58 : isCabin ? 50 : 53) * scale;
        const topSize = (isGreenhouse ? 59 : isCabin ? 60 : 62) * scale;
        const floorStepY = (isGreenhouse ? 17 : isCabin ? 19 : 21) * scale;
        // 温室顶盖仅为玻璃穹顶（不含墙体），因此需要绘制 layers 个下层花房；
        // 木屋与廊亭顶层已含一层完整墙柱，因此下方绘制 layers - 1 个下层基座。
        const baseCount = isGreenhouse ? layers : layers - 1;

        for (let i = 0; i < baseCount; i += 1) {
          const baseSprite = new Sprite(stackSpec.base);
          baseSprite.anchor.set(0.5, 0.76);
          baseSprite.position.set(0, -i * floorStepY);
          baseSprite.width = baseSize;
          baseSprite.height = baseSize;
          baseSprite.scale.x = Math.abs(baseSprite.scale.x) * flipScale;
          group.addChild(baseSprite);
        }

        const topSprite = new Sprite(stackSpec.top);
        topSprite.anchor.set(0.5, 0.78);
        const topY = isGreenhouse
          ? -(baseCount - 1) * floorStepY - 11 * scale
          : -baseCount * floorStepY + 2 * scale;
        topSprite.position.set(0, topY);
        topSprite.width = topSize;
        topSprite.height = topSize;
        topSprite.scale.x = Math.abs(topSprite.scale.x) * flipScale;
        group.addChild(topSprite);
      } else {
        const tex =
          this.atlas.buildingByCode[building.moduleCode] ??
          this.atlas.buildings[building.moduleType];
        const sprite = new Sprite(tex);
        sprite.anchor.set(0.5, 0.78);
        sprite.width = 58 * scale;
        sprite.height = 58 * scale;
        sprite.scale.x = Math.abs(sprite.scale.x) * flipScale;

        // 若为已竣工的拓荒农田，按「未播种休耕 -> 生长中 -> 金黄待收割」呈现视觉与标签
        if (def?.isFarmland) {
          const plantedId = building.plantedCropId ?? null;
          const plantedDef = plantedId ? getWarehouseItemDef(plantedId) : undefined;
          const growth = Math.max(0, Math.min(100, building.cropGrowth ?? 0));
          const ripe = Boolean(plantedId) && growth >= 100;
          const granaryReady = hasBuiltGranary(buildings);

          if (!plantedId) {
            sprite.tint = 0x9ca3af;
            sprite.alpha = 0.86;
            sprite.height = 58 * scale * 0.72;
            group.addChild(sprite);

            const pillY = 10 * scale;
            const pillBg = new Graphics();
            const pillText = new Text({
              text: '🌱 待播种',
              style: {
                fontFamily: 'system-ui, -apple-system, sans-serif',
                fontSize: 8.5,
                fontWeight: '700',
                fill: 0xe2e8f0,
              },
            });
            pillText.anchor.set(0.5);
            pillText.position.set(0, pillY);
            const pw = pillText.width + 10;
            pillBg
              .roundRect(-pw / 2, pillY - 7, pw, 14, 7)
              .fill({ color: 0x0b1326, alpha: 0.85 })
              .stroke({ width: 1, color: 0x94a3b8, alpha: 0.65 });
            group.addChild(pillBg, pillText);
          } else if (!ripe) {
            sprite.tint = growth < 40 ? 0xa7f3d0 : 0xd9f99d;
            sprite.height = 58 * scale * (0.76 + 0.24 * (growth / 100));
            group.addChild(sprite);

            const barW = 42 * scale;
            const pillY = 10 * scale;
            const hud = new Graphics();
            hud
              .roundRect(-barW / 2 - 2, pillY - 3.5, barW + 4, 7, 3.5)
              .fill({ color: 0x070b16, alpha: 0.85 })
              .stroke({ width: 1, color: 0x34d399, alpha: 0.7 });
            if (growth > 1) {
              hud
                .roundRect(-barW / 2, pillY - 1.5, Math.max(3, (barW * growth) / 100), 3, 1.5)
                .fill({ color: 0x34d399, alpha: 0.95 });
            }
            const lbl = new Text({
              text: `${plantedDef?.icon ?? '🌱'} ${Math.round(growth)}%`,
              style: {
                fontFamily: 'system-ui, -apple-system, sans-serif',
                fontSize: 8.5,
                fontWeight: '700',
                fill: 0xd1fae5,
                stroke: { color: 0x070b16, width: 2 },
              },
            });
            lbl.anchor.set(0.5, 0);
            lbl.position.set(0, pillY + 5);
            group.addChild(hud, lbl);
          } else {
            const ripeAura = new Sprite(this.glowAmberTexture);
            ripeAura.anchor.set(0.5);
            ripeAura.width = 74 * scale;
            ripeAura.height = 52 * scale;
            ripeAura.alpha = 0.55;
            group.addChild(ripeAura, sprite);

            const pillY = 11 * scale;
            const pillBg = new Graphics();
            const pillText = new Text({
              text: granaryReady
                ? `${plantedDef?.icon ?? '🌾'} 待收割`
                : '⚠️ 需建物产库',
              style: {
                fontFamily: 'system-ui, -apple-system, sans-serif',
                fontSize: 9,
                fontWeight: '700',
                fill: granaryReady ? 0xfef3c7 : 0xfecaca,
              },
            });
            pillText.anchor.set(0.5);
            pillText.position.set(0, pillY);
            const pw = pillText.width + 12;
            pillBg
              .roundRect(-pw / 2, pillY - 7.5, pw, 15, 7.5)
              .fill({ color: 0x0b1326, alpha: 0.9 })
              .stroke({
                width: 1.2,
                color: granaryReady ? TERRA_PALETTE.amberGold : 0xf87171,
                alpha: 0.9,
              });
            group.addChild(pillBg, pillText);
          }
        } else {
          group.addChild(sprite);
          if (building.moduleCode === 'wonder_pasture') {
            const readyAnimals = (useWorldStore.getState().granaryState?.pastureAnimals ?? []).filter(
              (a) => a.stage === 'adult' && a.produceProgress >= 100,
            ).length;
            if (readyAnimals > 0) {
              const pillY = 12 * scale;
              const pillBg = new Graphics();
              const pillText = new Text({
                text: `🥛 可收集 ×${readyAnimals}`,
                style: {
                  fontFamily: 'system-ui, -apple-system, sans-serif',
                  fontSize: 9,
                  fontWeight: '700',
                  fill: 0xfef3c7,
                },
              });
              pillText.anchor.set(0.5);
              pillText.position.set(0, pillY);
              const pw = pillText.width + 12;
              pillBg
                .roundRect(-pw / 2, pillY - 7.5, pw, 15, 7.5)
                .fill({ color: 0x0b1326, alpha: 0.9 })
                .stroke({ width: 1.2, color: TERRA_PALETTE.amberGold, alpha: 0.9 });
              group.addChild(pillBg, pillText);
            }
          }
        }
      }

      this.entitiesLayer.addChild(group);
      this.dynamicEntities.push(group);
    }
  }

  /** 夜间模式下所有光源、荧光植被与暖窗建筑散发柔和呼吸光晕 */
  private renderNightLightHalos(
    buildings: readonly HomelandBuilding[],
    isNightMode: boolean,
  ): void {
    for (const child of this.nightGlowLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    this.nightGlowLayer.visible = isNightMode;
    if (!isNightMode) {
      return;
    }

    for (const building of buildings) {
      const def = getBlueprintDef(building.moduleCode);
      if (!def?.emitsLight) {
        continue;
      }
      const pos = getBuildingWorldPosition(building);
      const tex =
        def.emitsLight === 'warm'
          ? this.glowAmberTexture
          : def.emitsLight === 'emerald'
            ? this.glowEmeraldTexture
            : this.glowCyanTexture;
      const scale = getBuildingVisualScale(building.moduleCode);
      const size =
        building.moduleType === 'light'
          ? 124 * Math.max(0.65, scale)
          : building.moduleType === 'road'
            ? 64
            : 96 * Math.min(1.6, scale);

      const halo = new Sprite(tex);
      halo.anchor.set(0.5);
      halo.position.set(
        pos.x,
        pos.y - (building.stackLevel - 1) * 16 * scale - 8 * scale,
      );
      halo.width = size;
      halo.height = size;
      halo.alpha = building.moduleType === 'light' ? 0.74 : 0.45;
      this.nightGlowLayer.addChild(halo);
    }
  }

  /** 渲染星辉灵兽（极低概率随机出现、可多只、无底部文字）与探索者帆船（无底部文字） */
  private syncLivingActors(state: WorldStoreState): void {
    this.spiritRigs = [];
    this.shipContainer = null;
    this.shipWakeGraphics = null;

    // 1. 黄金生机期极低概率随机出没的星辉灵兽（支持同时存在多只，不显示底部文字）
    if (state.habitState.vitalityStatus === 'golden' && state.activeSpirits.length > 0) {
      for (const sp of state.activeSpirits) {
        const spirit = new Container();
        spirit.position.set(sp.baseX, sp.baseY);
        spirit.zIndex = Math.round(sp.baseY);
        spirit.eventMode = 'static';
        spirit.cursor = 'pointer';

        const shadow = new Sprite(this.atlas.contactShadow);
        shadow.anchor.set(0.5);
        shadow.position.set(0, 6);
        shadow.width = 40;
        shadow.height = 18;
        shadow.alpha = 0.6;

        const aura = new Sprite(this.glowAmberTexture);
        aura.anchor.set(0.5);
        aura.width = 74;
        aura.height = 74;
        aura.alpha = 0.52;

        const deer = new Sprite(this.atlas.spiritDeer);
        deer.anchor.set(0.5, 0.8);
        deer.width = 50;
        deer.height = 50;

        spirit.addChild(shadow, aura, deer);
        spirit.on('pointerover', () => {
          deer.width = 56;
          deer.height = 56;
        });
        spirit.on('pointerout', () => {
          deer.width = 50;
          deer.height = 50;
        });
        spirit.on('pointertap', (ev) => {
          ev.stopPropagation();
          markHomelandEntityTap();
          const reward = useWorldStore.getState().harvestSpiritCreature(sp.id);
          if (reward) {
            this.spawnBurstMotes(spirit.x, spirit.y, TERRA_PALETTE.amberGold, 14);
          }
        });

        this.entitiesLayer.addChild(spirit);
        this.dynamicEntities.push(spirit);
        this.spiritRigs.push({
          container: spirit,
          baseX: sp.baseX,
          baseY: sp.baseY,
          wanderRadiusX: sp.wanderRadiusX,
          wanderRadiusY: sp.wanderRadiusY,
          phase: sp.phase,
        });
      }
    }

    // 2. 探索者帆船（始终自动跟随「星海船坞」建筑停泊在其邻近海域侧，随船坞移动而同步迁港）
    const harborDock = state.buildings.find(
      (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_harbor_dock',
    );
    const dockPos = harborDock
      ? getBuildingWorldPosition(harborDock)
      : DEFAULT_HARBOR_DOCK_POS;
    const shipAnchor = getShipAnchorForDock(dockPos.x, dockPos.y);

    const wakeWrap = new Container();
    wakeWrap.zIndex = -999;
    const wake = new Graphics();
    wakeWrap.addChild(wake);
    this.entitiesLayer.addChild(wakeWrap);
    this.dynamicEntities.push(wakeWrap);
    this.shipWakeGraphics = wake;

    const ship = new Container();
    ship.position.set(shipAnchor.shipX, shipAnchor.shipY);
    ship.zIndex = Math.round(shipAnchor.shipY);
    ship.eventMode = 'static';
    ship.cursor = 'pointer';

    const fleetStatus = state.habitState.fleetStatus;
    if (fleetStatus === 'returned' || fleetStatus === 'sailing') {
      const sailGlow = new Sprite(
        fleetStatus === 'returned' ? this.glowAmberTexture : this.glowCyanTexture,
      );
      sailGlow.anchor.set(0.5);
      sailGlow.width = 104;
      sailGlow.height = 104;
      sailGlow.alpha = 0.72;
      ship.addChild(sailGlow);
    }

    const shipSprite = new Sprite(this.atlas.explorerShip);
    shipSprite.anchor.set(0.5, 0.72);
    shipSprite.width = 78;
    shipSprite.height = 78;
    ship.addChild(shipSprite);

    ship.on('pointerover', () => {
      shipSprite.width = 86;
      shipSprite.height = 86;
    });
    ship.on('pointerout', () => {
      shipSprite.width = 78;
      shipSprite.height = 78;
    });
    ship.on('pointertap', (ev) => {
      ev.stopPropagation();
      markHomelandEntityTap();
      const latest = useWorldStore.getState();
      if (latest.habitState.fleetStatus === 'returned') {
        latest.openFleetBlindBox();
        this.spawnBurstMotes(ship.x, ship.y, TERRA_PALETTE.amberGold, 20);
      } else if (latest.habitState.fleetStatus === 'sailing') {
        latest.setBuildFeedback('探索者帆船星海远航中，将于今日 24:00 自动返航并带回随机奖励');
      } else {
        latest.setBuildFeedback('完成今日全部脑力劳动项目后，探索者帆船将自动启航');
      }
    });

    this.entitiesLayer.addChild(ship);
    this.dynamicEntities.push(ship);
    this.shipContainer = ship;
  }

  /**
   * 重建主岛居民避障与 A* 导航网格：
   * 将所有非道路建筑底座、城墙与城墙连接段、可见树木/岩石、水域海岸以及未开拓迷雾全部标记为不可通行，
   * 并对黄土小径与石板路赋予更低移动代价，让居民自然沿路漫步、绕开一切障碍不穿模。
   */
  private rebuildCitizenNavMap(
    state: WorldStoreState,
    homelandBuildings: readonly HomelandBuilding[],
    roadEdges: readonly { readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number }[],
    wallEdges: readonly { readonly ax: number; readonly ay: number; readonly bx: number; readonly by: number }[],
  ): void {
    this.cachedExpansionCount = state.habitState.islandExpansionCount;
    const unlockedZones = getHomelandExpansionZones(this.cachedExpansionCount);

    // 1. 建筑与城墙节点地面碰撞椭圆（排除可踩踏的道路/小径）
    const bObs: ObstacleEllipse[] = [];
    for (const b of homelandBuildings) {
      if (b.moduleType === 'road') continue;
      const pos = getBuildingWorldPosition(b);
      if (b.moduleType === 'wall') {
        bObs.push({ cx: pos.x, cy: pos.y - 4, rx: 21, ry: 15 });
      } else {
        const scale = getBuildingVisualScale(b.moduleCode);
        const isSmallLight = b.moduleCode === 'light_firefly_lantern';
        const rx = isSmallLight ? 13 : Math.max(16, Math.round(24 * scale + 4));
        const ry = isSmallLight ? 10 : Math.max(12, Math.round(14 * scale + 4));
        bObs.push({
          cx: pos.x,
          cy: pos.y - Math.round(4 * scale),
          rx,
          ry,
        });
      }
    }
    this.buildingObstacles = bObs;

    // 2. 黑曜石城墙连接段禁行区
    this.wallSegmentObstacles = wallEdges.map((e) => ({
      ax: e.ax,
      ay: e.ay,
      bx: e.bx,
      by: e.by,
      clearance: 16,
    }));

    // 3. 可见的野生树木与岩石禁行圆
    const fObs: ObstacleCircle[] = [];
    for (const f of this.floraSprites) {
      if (!f.container.visible) continue;
      fObs.push({ x: f.x, y: f.y - 2, r: f.obstacleRadius });
    }
    this.floraObstacles = fObs;

    // 4. 道路/小径偏好线段（A* 寻路权重更低，引导居民顺着修好的路走）
    this.roadSegmentHints = roadEdges.map((e) => ({
      ax: e.ax,
      ay: e.ay,
      bx: e.bx,
      by: e.by,
      clearance: 16,
    }));

    // 5. 逐格烘焙 68×54 导航网格
    this.navWalkable.fill(0);
    this.navMoveCost.fill(1.0);
    const walkableList: number[] = [];

    for (let row = 0; row < NAV_ROWS; row += 1) {
      const wy = NAV_MIN_Y + (row + 0.5) * NAV_CELL;
      for (let col = 0; col < NAV_COLS; col += 1) {
        const wx = NAV_MIN_X + (col + 0.5) * NAV_CELL;
        const idx = row * NAV_COLS + col;

        // 须位于已驱散迷雾区域
        const inFog = unlockedZones.some(
          (z) => Math.hypot(wx - z.x, wy - z.y) <= z.radius * 0.88,
        );
        if (!inFog) continue;

        if (!this.isPointClearForCitizen(wx, wy)) continue;

        this.navWalkable[idx] = 1;
        walkableList.push(idx);

        // 若落在已铺设的道路/小径上，降低寻路代价以优先沿路漫步
        const onRoad = this.roadSegmentHints.some(
          (seg) => pointToSegmentDist(wx, wy, seg.ax, seg.ay, seg.bx, seg.by) <= seg.clearance,
        );
        this.navMoveCost[idx] = onRoad ? 0.55 : 1.0;
      }
    }
    this.navWalkableCells = walkableList;
  }

  /** 精确判断任意世界坐标是否对居民安全可站立/通过（避开水域、建筑、城墙、树、石头） */
  private isPointClearForCitizen(wx: number, wy: number): boolean {
    // 1. 水域与浅滩海岸避让（比普通陆地更保守，防止脚踩进水）
    if (sampleHomelandTerrain(wx, wy).elevation < 0.068) {
      return false;
    }
    // 2. 所有非道路建筑与城墙柱底座椭圆碰撞
    for (const obs of this.buildingObstacles) {
      const nx = (wx - obs.cx) / obs.rx;
      const ny = (wy - obs.cy) / obs.ry;
      if (nx * nx + ny * ny < 1) {
        return false;
      }
    }
    // 3. 城墙连接段碰撞
    for (const seg of this.wallSegmentObstacles) {
      if (pointToSegmentDist(wx, wy, seg.ax, seg.ay, seg.bx, seg.by) < seg.clearance) {
        return false;
      }
    }
    // 4. 可见树木与石头碰撞
    for (const f of this.floraObstacles) {
      const dx = wx - f.x;
      const dy = wy - f.y;
      if (dx * dx + dy * dy < f.r * f.r) {
        return false;
      }
    }
    return true;
  }

  /** 校验两点连线沿途每 6px 是否全程无障碍（用于路径拉直与新建筑落位后的路径失效检测） */
  private isSegmentClearForCitizen(
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): boolean {
    const dist = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(2, Math.ceil(dist / 6));
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      if (!this.isPointClearForCitizen(ax + (bx - ax) * t, ay + (by - ay) * t)) {
        return false;
      }
    }
    return true;
  }

  private worldToNavCell(wx: number, wy: number): { readonly col: number; readonly row: number } {
    const col = Math.max(0, Math.min(NAV_COLS - 1, Math.floor((wx - NAV_MIN_X) / NAV_CELL)));
    const row = Math.max(0, Math.min(NAV_ROWS - 1, Math.floor((wy - NAV_MIN_Y) / NAV_CELL)));
    return { col, row };
  }

  private navCellToWorld(col: number, row: number): CitizenWaypoint {
    return {
      x: NAV_MIN_X + (col + 0.5) * NAV_CELL,
      y: NAV_MIN_Y + (row + 0.5) * NAV_CELL,
    };
  }

  /** 查找距离给定点最近的无障碍可站立坐标（用于居民出生与玩家刚放建筑在居民脚下时安全避让） */
  private findNearestClearPoint(wx: number, wy: number): CitizenWaypoint {
    if (this.isPointClearForCitizen(wx, wy)) {
      return { x: wx, y: wy };
    }
    let bestX = wx;
    let bestY = wy;
    let bestD2 = Infinity;
    for (const idx of this.navWalkableCells) {
      const row = Math.floor(idx / NAV_COLS);
      const col = idx - row * NAV_COLS;
      const pt = this.navCellToWorld(col, row);
      const d2 = (pt.x - wx) * (pt.x - wx) + (pt.y - wy) * (pt.y - wy);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = pt.x;
        bestY = pt.y;
      }
    }
    return { x: bestX, y: bestY };
  }

  /** 查找距离世界坐标最近的可通行导航格索引（避免起终点贴边时 A* 误判不可达） */
  private findNearestWalkableCellIdx(wx: number, wy: number): number {
    const base = this.worldToNavCell(wx, wy);
    const baseIdx = base.row * NAV_COLS + base.col;
    if (this.navWalkable[baseIdx] === 1) {
      return baseIdx;
    }
    // 优先 1~4 格局部螺旋搜索，极快定位最近相邻可走格
    let bestIdx = -1;
    let bestD2 = Infinity;
    for (let rad = 1; rad <= 5; rad += 1) {
      for (let dr = -rad; dr <= rad; dr += 1) {
        for (let dc = -rad; dc <= rad; dc += 1) {
          if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
          const nr = base.row + dr;
          const nc = base.col + dc;
          if (nr < 0 || nr >= NAV_ROWS || nc < 0 || nc >= NAV_COLS) continue;
          const idx = nr * NAV_COLS + nc;
          if (this.navWalkable[idx] !== 1) continue;
          const pt = this.navCellToWorld(nc, nr);
          const d2 = (pt.x - wx) * (pt.x - wx) + (pt.y - wy) * (pt.y - wy);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = idx;
          }
        }
      }
      if (bestIdx !== -1) {
        return bestIdx;
      }
    }
    for (const idx of this.navWalkableCells) {
      const r = Math.floor(idx / NAV_COLS);
      const c = idx - r * NAV_COLS;
      const pt = this.navCellToWorld(c, r);
      const d2 = (pt.x - wx) * (pt.x - wx) + (pt.y - wy) * (pt.y - wy);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  /** 为目标建筑在四周 16 个方位挑选距离居民最近且可通行的最优落脚点（支持多人自动错开站位） */
  private findApproachPointForBuilding(
    building: HomelandBuilding,
    fromX: number,
    fromY: number,
    slotIdx = 0,
  ): CitizenWaypoint {
    const pos = getBuildingWorldPosition(building);
    const scale = getBuildingVisualScale(building.moduleCode);
    const baseRx = Math.max(24, Math.round(28 * scale + 10));
    const baseRy = Math.max(18, Math.round(18 * scale + 10));
    const slotAngleBias = ((slotIdx % 8) * Math.PI) / 4;
    const rings: readonly (readonly [number, number])[] = [
      [baseRx, baseRy],
      [baseRx + 14, baseRy + 12],
      [baseRx + 28, baseRy + 22],
    ];

    let bestPt: CitizenWaypoint | null = null;
    let bestScore = Infinity;

    for (let ringIdx = 0; ringIdx < rings.length; ringIdx += 1) {
      const [rx, ry] = rings[ringIdx]!;
      for (let i = 0; i < 16; i += 1) {
        const ang = (Math.PI * 2 * i) / 16 + slotAngleBias * 0.25;
        const cx = pos.x + Math.cos(ang) * rx;
        const cy = pos.y + Math.sin(ang) * ry;
        if (!this.isPointClearForCitizen(cx, cy)) continue;
        const cell = this.worldToNavCell(cx, cy);
        const idx = cell.row * NAV_COLS + cell.col;
        if (this.navWalkable[idx] !== 1) continue;
        const distFromRig = Math.hypot(cx - fromX, cy - fromY);
        const slotPenalty = slotIdx > 0 ? Math.abs(Math.sin((ang - slotAngleBias) * 0.5)) * 18 : 0;
        const score = distFromRig + ringIdx * 14 + slotPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestPt = { x: cx, y: cy };
        }
      }
      if (bestPt) {
        return bestPt;
      }
    }

    const fallbackAng = Math.atan2(fromY - pos.y, fromX - pos.x);
    return this.findNearestClearPoint(
      pos.x + Math.cos(fallbackAng) * baseRx,
      pos.y + Math.sin(fallbackAng) * baseRy,
    );
  }

  /** 统一指派居民前往某点（用于行军移动），内置全图 A* 与目标坐标记忆 */
  private dispatchRigToPoint(
    rig: CitizenWalkerRig,
    targetX: number,
    targetY: number,
    taskKind: CitizenTaskKind,
    targetBuildingId: string | null,
  ): void {
    const safeTarget = this.findNearestClearPoint(targetX, targetY);
    const path = this.findCitizenPath(rig.x, rig.y, safeTarget.x, safeTarget.y);
    rig.taskKind = taskKind;
    rig.targetBuildingId = targetBuildingId;
    rig.startX = rig.x;
    rig.startY = rig.y;
    rig.goalX = safeTarget.x;
    rig.goalY = safeTarget.y;
    rig.replanRetries = 0;
    rig.waypoints = path.length > 0 ? path : [{ x: safeTarget.x, y: safeTarget.y }];
    rig.mode = 'walking';
    rig.strideAccum = 0;
  }

  /** 统一指派居民前往目标建筑干活（施工/农田/学院）：若已在施工/照料半径内直接开工，否则 16 方位最优 A* 寻路 */
  private dispatchRigToBuilding(
    rig: CitizenWalkerRig,
    building: HomelandBuilding,
    taskKind: 'build' | 'farm' | 'visit_academy',
    slotIdx = 0,
  ): void {
    const bp = getBuildingWorldPosition(building);
    const bScale = getBuildingVisualScale(building.moduleCode);
    const arrivalRadius = Math.max(62, 48 * bScale + 22);

    rig.taskKind = taskKind;
    rig.targetBuildingId = building.id;
    rig.replanRetries = 0;

    if (
      (taskKind === 'build' || taskKind === 'farm') &&
      Math.hypot(bp.x - rig.x, bp.y - rig.y) <= arrivalRadius
    ) {
      rig.waypoints = [];
      rig.goalX = rig.x;
      rig.goalY = rig.y;
      if (taskKind === 'build') {
        rig.mode = 'hammering';
        rig.buildSparkCooldown = 0.15;
      } else {
        rig.mode = 'farming';
        rig.farmHarvestTimerSec = 0;
        rig.buildSparkCooldown = 0.2;
      }
      return;
    }

    const approach = this.findApproachPointForBuilding(building, rig.x, rig.y, slotIdx);
    const path = this.findCitizenPath(rig.x, rig.y, approach.x, approach.y);
    rig.startX = rig.x;
    rig.startY = rig.y;
    rig.goalX = approach.x;
    rig.goalY = approach.y;
    rig.waypoints = path.length > 0 ? path : [{ x: approach.x, y: approach.y }];
    rig.mode = 'walking';
    rig.strideAccum = 0;
  }

  /**
   * 8 方向二叉堆全图 A* 避障寻路 + 视线拉直平滑：
   * - 起终点自动吸附最近可通行格，彻底消除贴边寻路返回空数组的问题；
   * - 全图 3672 格搜索预算配合二叉堆（<0.3ms），跨岛远距离也能一次算出完整绕障路径；
   * - 若终点确实被完全围死，自动寻路至最贴近终点的可达格，绝不直接穿墙或放弃任务。
   */
  private findCitizenPath(
    startX: number,
    startY: number,
    goalX: number,
    goalY: number,
  ): CitizenWaypoint[] {
    // 若直线全程无障碍且距离较短，直接平滑直行
    if (
      Math.hypot(goalX - startX, goalY - startY) <= 110 &&
      this.isSegmentClearForCitizen(startX, startY, goalX, goalY)
    ) {
      return [{ x: goalX, y: goalY }];
    }

    const startIdx = this.findNearestWalkableCellIdx(startX, startY);
    const goalIdx = this.findNearestWalkableCellIdx(goalX, goalY);
    if (startIdx < 0 || goalIdx < 0) {
      return [];
    }
    if (startIdx === goalIdx) {
      return [{ x: goalX, y: goalY }];
    }

    const goalRow = Math.floor(goalIdx / NAV_COLS);
    const goalCol = goalIdx - goalRow * NAV_COLS;

    const total = NAV_COLS * NAV_ROWS;
    const gScore = new Float32Array(total);
    gScore.fill(Infinity);
    const fScore = new Float32Array(total);
    fScore.fill(Infinity);
    const cameFrom = new Int32Array(total);
    cameFrom.fill(-1);
    const closed = new Uint8Array(total);
    const inOpen = new Uint8Array(total);

    // 轻量二叉最小堆（按 fScore 升序）
    const heap: number[] = [];
    const heapPush = (node: number): void => {
      heap.push(node);
      let idx = heap.length - 1;
      while (idx > 0) {
        const parent = (idx - 1) >> 1;
        if (fScore[heap[parent]!]! <= fScore[heap[idx]!]!) break;
        const tmp = heap[parent]!;
        heap[parent] = heap[idx]!;
        heap[idx] = tmp;
        idx = parent;
      }
    };
    const heapPop = (): number => {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let idx = 0;
        const len = heap.length;
        while (true) {
          const left = idx * 2 + 1;
          const right = left + 1;
          let smallest = idx;
          if (left < len && fScore[heap[left]!]! < fScore[heap[smallest]!]!) {
            smallest = left;
          }
          if (right < len && fScore[heap[right]!]! < fScore[heap[smallest]!]!) {
            smallest = right;
          }
          if (smallest === idx) break;
          const tmp = heap[idx]!;
          heap[idx] = heap[smallest]!;
          heap[smallest] = tmp;
          idx = smallest;
        }
      }
      return top;
    };

    const heuristic = (idx: number): number => {
      const r = Math.floor(idx / NAV_COLS);
      const c = idx - r * NAV_COLS;
      return Math.hypot(c - goalCol, r - goalRow) * 0.85;
    };

    gScore[startIdx] = 0;
    fScore[startIdx] = heuristic(startIdx);
    inOpen[startIdx] = 1;
    heapPush(startIdx);

    const dirs: readonly { readonly dc: number; readonly dr: number; readonly step: number }[] = [
      { dc: 1, dr: 0, step: 1 },
      { dc: -1, dr: 0, step: 1 },
      { dc: 0, dr: 1, step: 1 },
      { dc: 0, dr: -1, step: 1 },
      { dc: 1, dr: 1, step: 1.414 },
      { dc: -1, dr: 1, step: 1.414 },
      { dc: 1, dr: -1, step: 1.414 },
      { dc: -1, dr: -1, step: 1.414 },
    ];

    let found = false;
    let closestIdx = startIdx;
    let closestDist = heuristic(startIdx);
    let iterations = 0;
    const maxIterations = total;

    while (heap.length > 0 && iterations < maxIterations) {
      const curr = heapPop();
      if (closed[curr] === 1) continue;
      iterations += 1;
      inOpen[curr] = 0;

      if (curr === goalIdx) {
        found = true;
        closestIdx = goalIdx;
        break;
      }
      closed[curr] = 1;

      const h = heuristic(curr);
      if (h < closestDist) {
        closestDist = h;
        closestIdx = curr;
      }

      const cr = Math.floor(curr / NAV_COLS);
      const cc = curr - cr * NAV_COLS;

      for (const d of dirs) {
        const nc = cc + d.dc;
        const nr = cr + d.dr;
        if (nc < 0 || nc >= NAV_COLS || nr < 0 || nr >= NAV_ROWS) continue;
        const nIdx = nr * NAV_COLS + nc;
        if (closed[nIdx] === 1 || this.navWalkable[nIdx] === 0) continue;

        // 禁止斜穿障碍物拐角：对角移动要求相邻两正交格也可通行
        if (d.dc !== 0 && d.dr !== 0) {
          if (
            this.navWalkable[cr * NAV_COLS + nc] === 0 ||
            this.navWalkable[nr * NAV_COLS + cc] === 0
          ) {
            continue;
          }
        }

        const tentativeG = gScore[curr]! + d.step * this.navMoveCost[nIdx]!;
        if (tentativeG < gScore[nIdx]!) {
          cameFrom[nIdx] = curr;
          gScore[nIdx] = tentativeG;
          fScore[nIdx] = tentativeG + heuristic(nIdx);
          inOpen[nIdx] = 1;
          heapPush(nIdx);
        }
      }
    }

    const endTraceIdx = found ? goalIdx : closestIdx;
    if (endTraceIdx === startIdx) {
      return [];
    }

    // 回溯原始格子路径
    const rawPath: CitizenWaypoint[] = [];
    let trace = endTraceIdx;
    while (trace !== -1 && trace !== startIdx) {
      const r = Math.floor(trace / NAV_COLS);
      const c = trace - r * NAV_COLS;
      rawPath.push(this.navCellToWorld(c, r));
      trace = cameFrom[trace]!;
    }
    rawPath.reverse();
    if (rawPath.length === 0) {
      return [];
    }
    if (found && this.isPointClearForCitizen(goalX, goalY)) {
      rawPath[rawPath.length - 1] = { x: goalX, y: goalY };
    }

    // 视线拉直（String Pulling），去掉网格锯齿，保留自然流畅绕障拐点
    const smoothed: CitizenWaypoint[] = [];
    let anchorX = startX;
    let anchorY = startY;
    let i = 0;
    while (i < rawPath.length) {
      let furthest = i;
      for (let j = rawPath.length - 1; j > i; j -= 1) {
        const cand = rawPath[j]!;
        if (this.isSegmentClearForCitizen(anchorX, anchorY, cand.x, cand.y)) {
          furthest = j;
          break;
        }
      }
      const picked = rawPath[furthest]!;
      smoothed.push(picked);
      anchorX = picked.x;
      anchorY = picked.y;
      i = furthest + 1;
    }

    return smoothed;
  }

  /**
   * 同步主岛居民实体（保留已有居民的平滑漫步状态，若新建筑/城墙挡住去路则自动避让重规划）
   */
  private syncCitizens(
    state: WorldStoreState,
    homelandBuildings: readonly HomelandBuilding[],
  ): void {
    this.cachedNightMode = state.isNightMode;
    this.activeStudyCompanionId = state.studyCompanionId ?? null;
    this.activeContinentNames = state.continents
      .filter((c) => !c.isDeleted)
      .map((c) => c.name);
    this.citizenLandmarks = homelandBuildings
      .filter((b) => b.moduleType !== 'wall' && b.moduleType !== 'road')
      .map((b) => {
        const pos = getBuildingWorldPosition(b);
        return {
          x: pos.x,
          y: pos.y,
          moduleCode: b.moduleCode,
          label: b.label ?? b.moduleCode,
        };
      });

    const citizens: readonly HomelandCitizen[] = state.citizens ?? [];
    const activeIds = new Set(citizens.map((c) => c.id));

    // 1. 移除已离开的居民
    for (const [id, rig] of this.citizenRigs.entries()) {
      if (!activeIds.has(id)) {
        this.entitiesLayer.removeChild(rig.container);
        rig.container.destroy({ children: true });
        this.citizenRigs.delete(id);
      }
    }

    // 2. 新增居民或校验既有居民状态、职业、选中圈、云端农田/施工指派与新障碍避让
    const selectedSet = new Set(state.selectedCitizenIds);
    const activeFarmsMap = new Map<string, HomelandBuilding>();
    const activeSitesMap = new Map<string, HomelandBuilding>();
    for (const b of state.buildings) {
      if (isFarmlandGrowing(b) || isFarmlandRipe(b)) {
        activeFarmsMap.set(b.id, b);
      }
      if (isBuildingActiveConstructionSite(b)) {
        activeSitesMap.set(b.id, b);
      }
    }
    for (let i = 0; i < citizens.length; i += 1) {
      const c = citizens[i]!;
      const existing = this.citizenRigs.get(c.id);
      const isCompanion = this.activeStudyCompanionId === c.id;
      const prof: CitizenProfession = c.profession ?? 'novice';
      const profTier: 1 | 2 = c.professionTier ?? 1;
      const profMeta = CITIZEN_PROFESSION_META[prof];
      const desiredTagText = isCompanion ? `★ ${c.name}` : c.name;
      const desiredBadge = prof === 'novice' ? '' : profMeta.icon;
      const isSelected = selectedSet.has(c.id);

      if (existing) {
        existing.role = c.role;
        existing.outfit = c.outfit;
        existing.profession = prof;
        existing.professionTier = profTier;
        existing.selectionRing.visible = isSelected;
        existing.profBadge.text = desiredBadge;
        existing.profBadge.visible = desiredBadge.length > 0;
        if (existing.name !== c.name || existing.nameTag.text !== desiredTagText) {
          existing.name = c.name;
          existing.nameTag.text = desiredTagText;
          existing.nameTag.style.fill = isCompanion ? 0xfbbf24 : 0xfef3c7;
        }
        if (isSelected && !existing.bubbleContainer.visible) {
          existing.nameTag.visible = true;
        } else if (!isSelected) {
          existing.nameTag.visible = false;
        }
        // 若玩家刚在居民脚下放下建筑/城墙，自动平滑迁至最近安全空地；若正在执行任务则原地重算路径绝不中断！
        if (!this.isPointClearForCitizen(existing.x, existing.y)) {
          const safe = this.findNearestClearPoint(existing.x, existing.y);
          existing.x = safe.x;
          existing.y = safe.y;
          existing.container.position.set(safe.x, safe.y);
          existing.container.zIndex = Math.round(safe.y);
          if (existing.taskKind === 'wander') {
            existing.waypoints = [];
            existing.mode = 'idle';
            existing.idleRemainingSec = 0.4;
          } else if (existing.mode === 'walking') {
            const replanned = this.findCitizenPath(
              existing.x,
              existing.y,
              existing.goalX,
              existing.goalY,
            );
            if (replanned.length > 0) {
              existing.waypoints = replanned;
            }
          }
        } else if (existing.mode === 'walking' && existing.waypoints.length > 0) {
          // 仅检测新障碍阻断：漫步居民停下重选，工作/行军居民立刻 A* 绕路绝不切回 idle/wander！
          let prevX = existing.x;
          let prevY = existing.y;
          let blocked = false;
          for (const wp of existing.waypoints) {
            if (!this.isSegmentClearForCitizen(prevX, prevY, wp.x, wp.y)) {
              blocked = true;
              break;
            }
            prevX = wp.x;
            prevY = wp.y;
          }
          if (blocked) {
            if (existing.taskKind === 'wander') {
              existing.waypoints = [];
              existing.mode = 'idle';
              existing.idleRemainingSec = 0.25;
            } else {
              const replanned = this.findCitizenPath(
                existing.x,
                existing.y,
                existing.goalX,
                existing.goalY,
              );
              if (replanned.length > 0) {
                existing.waypoints = replanned;
              }
            }
          }
        }

        // 同步云端/持久化记录的「当前建造工地」与「当前照料农田」状态（跨端拉取后自动恢复继续干活）
        const syncedSite = c.assignedBuildId ? activeSitesMap.get(c.assignedBuildId) : undefined;
        const syncedFarm = c.assignedFarmId ? activeFarmsMap.get(c.assignedFarmId) : undefined;
        if (syncedSite) {
          if (existing.taskKind !== 'build' || existing.targetBuildingId !== syncedSite.id) {
            this.dispatchRigToBuilding(existing, syncedSite, 'build', i);
          }
        } else if (syncedFarm) {
          if (existing.taskKind !== 'farm' || existing.targetBuildingId !== syncedFarm.id) {
            this.dispatchRigToBuilding(existing, syncedFarm, 'farm', i);
          }
        } else if (
          (!c.assignedFarmId && existing.taskKind === 'farm') ||
          (!c.assignedBuildId && existing.taskKind === 'build')
        ) {
          existing.mode = 'idle';
          existing.taskKind = 'wander';
          existing.targetBuildingId = null;
          existing.farmHarvestTimerSec = 0;
          existing.waypoints = [];
          existing.idleRemainingSec = 0.8;
        }
        continue;
      }

      const frames = this.atlas.citizenFrames[c.outfit] ?? this.atlas.citizenFrames.scholar;
      const wrap = new Container();
      const scatterAngle = (i * 2.39996) % (Math.PI * 2);
      const initialSyncedSite = c.assignedBuildId ? activeSitesMap.get(c.assignedBuildId) : undefined;
      const initialSyncedFarm = !initialSyncedSite && c.assignedFarmId
        ? activeFarmsMap.get(c.assignedFarmId)
        : undefined;
      const initialAnchorBuilding = initialSyncedSite ?? initialSyncedFarm;
      const initialAnchorPos = initialAnchorBuilding
        ? getBuildingWorldPosition(initialAnchorBuilding)
        : null;
      const initialAnchorScale = initialAnchorBuilding
        ? getBuildingVisualScale(initialAnchorBuilding.moduleCode)
        : 1;
      const rawSpawnX = initialAnchorPos
        ? initialAnchorPos.x + Math.cos(scatterAngle) * Math.max(30, 32 * initialAnchorScale + 8)
        : c.homeX + Math.cos(scatterAngle) * 32;
      const rawSpawnY = initialAnchorPos
        ? initialAnchorPos.y + Math.sin(scatterAngle) * Math.max(24, 24 * initialAnchorScale + 6)
        : c.homeY + Math.sin(scatterAngle) * 22;
      const safeSpawn = this.findNearestClearPoint(rawSpawnX, rawSpawnY);
      const spawnX = safeSpawn.x;
      const spawnY = safeSpawn.y;
      wrap.position.set(spawnX, spawnY);
      wrap.zIndex = Math.round(spawnY);
      wrap.eventMode = 'static';
      wrap.cursor = 'pointer';

      // RTS 脚下青色发光选中圈
      const selectionRing = new Graphics();
      selectionRing
        .ellipse(0, 1, 13.5, 6.8)
        .fill({ color: TERRA_PALETTE.aetherCyan, alpha: 0.16 })
        .stroke({ width: 1.8, color: TERRA_PALETTE.aetherCyan, alpha: 0.95 });
      selectionRing.visible = isSelected;

      const shadow = new Sprite(this.atlas.contactShadow);
      shadow.anchor.set(0.5);
      shadow.position.set(0, 1);
      shadow.width = 18;
      shadow.height = 8.5;
      shadow.alpha = 0.56;

      const sprite = new Sprite(frames[3]);
      sprite.anchor.set(0.5, 0.92);
      sprite.width = CITIZEN_SPRITE_SIZE;
      sprite.height = CITIZEN_SPRITE_SIZE;

      const profBadge = new Text({
        text: desiredBadge,
        style: {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 9.5,
        },
      });
      profBadge.anchor.set(0.5, 1);
      profBadge.position.set(10, -CITIZEN_SPRITE_SIZE + 8);
      profBadge.visible = desiredBadge.length > 0;

      const nameTag = new Text({
        text: desiredTagText,
        style: {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 9.5,
          fontWeight: '600',
          fill: isCompanion ? 0xfbbf24 : 0xfef3c7,
          stroke: { color: 0x070b16, width: 2.5 },
        },
      });
      nameTag.anchor.set(0.5, 1);
      nameTag.position.set(0, -CITIZEN_SPRITE_SIZE + 2);
      nameTag.visible = isSelected;

      // 地标互动 & 相遇打招呼悬浮气泡
      const bubbleContainer = new Container();
      bubbleContainer.position.set(0, -CITIZEN_SPRITE_SIZE - 8);
      bubbleContainer.visible = false;
      const bubbleBg = new Graphics();
      const bubbleText = new Text({
        text: '',
        style: {
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 9.5,
          fontWeight: '600',
          fill: 0xfef9c3,
        },
      });
      bubbleText.anchor.set(0.5, 0.5);
      bubbleContainer.addChild(bubbleBg, bubbleText);

      wrap.addChild(selectionRing, shadow, sprite, profBadge, nameTag, bubbleContainer);

      wrap.on('pointerover', () => {
        if (!bubbleContainer.visible) {
          nameTag.visible = true;
        }
      });
      wrap.on('pointerout', () => {
        if (!useWorldStore.getState().selectedCitizenIds.includes(c.id)) {
          nameTag.visible = false;
        }
      });
      wrap.on('pointertap', (ev) => {
        ev.stopPropagation();
        markHomelandEntityTap();
        const latest = useWorldStore.getState();
        if (latest.interactionMode === 'build' || latest.movingBuildingId) {
          return;
        }
        const clickedRig = this.citizenRigs.get(c.id);
        const liveCitizen = (latest.citizens ?? []).find((item) => item.id === c.id);
        const liveProf = liveCitizen?.profession ?? 'novice';
        const liveProfMeta = CITIZEN_PROFESSION_META[liveProf];
        latest.selectCitizens([c.id]);
        latest.setBuildFeedback(
          `已选中「${liveCitizen?.name ?? c.name} · ${liveProfMeta.icon} ${liveCitizen?.role ?? c.role}」——右键空地行军、右键/点击工地开工，或使用底部 RTS 指令栏！`,
        );
        if (clickedRig) {
          this.showCitizenBubble(
            clickedRig,
            liveProf === 'builder' ? '🔨 工匠待命中！' : `👋 ${clickedRig.name}待命中！`,
            2.6,
            TERRA_PALETTE.aetherCyan,
          );
        }
      });

      this.entitiesLayer.addChild(wrap);

      const rig: CitizenWalkerRig = {
        id: c.id,
        name: c.name,
        role: c.role,
        outfit: c.outfit,
        profession: prof,
        professionTier: profTier,
        container: wrap,
        selectionRing,
        sprite,
        shadow,
        profBadge,
        nameTag,
        bubbleContainer,
        bubbleBg,
        bubbleText,
        x: spawnX,
        y: spawnY,
        startX: spawnX,
        startY: spawnY,
        goalX: spawnX,
        goalY: spawnY,
        replanRetries: 0,
        waypoints: [],
        baseSpeed: 22 + Math.random() * 6,
        facing: Math.random() > 0.5 ? 1 : -1,
        mode: initialSyncedSite ? 'hammering' : initialSyncedFarm ? 'farming' : 'idle',
        taskKind: initialSyncedSite ? 'build' : initialSyncedFarm ? 'farm' : 'wander',
        targetBuildingId: initialAnchorBuilding ? initialAnchorBuilding.id : null,
        buildSparkCooldown: 0.4,
        farmHarvestTimerSec: 0,
        idleRemainingSec: 0.6 + Math.random() * 2.0,
        strideAccum: 0,
        walkSeqIdx: 0,
        phaseOffset: Math.random() * Math.PI * 2,
        bubbleRemainingSec: 0,
        bubbleDurationSec: 3.6,
        bubbleCooldownSec: 2.5 + Math.random() * 4.5,
        chatCooldownSec: 6 + Math.random() * 8,
      };
      this.citizenRigs.set(c.id, rig);
    }
  }

  /** 在居民头顶弹出带尖角的深空玻璃微表情互动气泡 */
  private showCitizenBubble(
    rig: CitizenWalkerRig,
    text: string,
    durationSec: number = 3.6,
    accentColor: number = TERRA_PALETTE.amberGold,
  ): void {
    rig.bubbleText.text = text;
    const padX = 7;
    const w = Math.max(44, rig.bubbleText.width + padX * 2);
    const h = 18;
    rig.bubbleBg.clear();
    rig.bubbleBg
      .roundRect(-w / 2, -h, w, h, 9)
      .fill({ color: 0x0b1326, alpha: 0.88 })
      .stroke({ width: 1.0, color: accentColor, alpha: 0.68 });
    // 底部小尖角
    rig.bubbleBg
      .poly([-3.5, 0, 3.5, 0, 0, 4.5])
      .fill({ color: 0x0b1326, alpha: 0.88 });
    rig.bubbleText.position.set(0, -h / 2);
    rig.bubbleContainer.visible = true;
    rig.bubbleContainer.alpha = 1;
    rig.bubbleContainer.scale.set(0.65);
    rig.nameTag.visible = false;
    rig.bubbleRemainingSec = durationSec;
    rig.bubbleDurationSec = durationSec;
    rig.bubbleCooldownSec = durationSec + 7 + Math.random() * 8;
  }

  /** 查找距离居民最近的特色地标（用于驻足时触发情景互动气泡） */
  private findNearestLandmark(x: number, y: number, maxDist: number = 82): CitizenLandmark | null {
    let best: CitizenLandmark | null = null;
    let bestD = maxDist;
    for (const lm of this.citizenLandmarks) {
      const d = Math.hypot(lm.x - x, lm.y - y);
      if (d < bestD) {
        bestD = d;
        best = lm;
      }
    }
    return best;
  }

  /** 为居民挑选下一个保证无障碍且可达的漫步终点，并返回 A* 平滑航点列 */
  private planCitizenWalkPath(rig: CitizenWalkerRig): CitizenWaypoint[] {
    if (this.navWalkableCells.length === 0) {
      return [];
    }

    for (let attempt = 0; attempt < 22; attempt += 1) {
      let cx: number;
      let cy: number;
      if (this.citizenLandmarks.length > 0 && Math.random() < 0.65) {
        const lm =
          this.citizenLandmarks[
            Math.floor(Math.random() * this.citizenLandmarks.length)
          ]!;
        const ang = Math.random() * Math.PI * 2;
        const offset = 38 + Math.random() * 44;
        cx = lm.x + Math.cos(ang) * offset;
        cy = lm.y + Math.sin(ang) * offset * 0.8;
      } else {
        const cellIdx =
          this.navWalkableCells[
            Math.floor(Math.random() * this.navWalkableCells.length)
          ]!;
        const row = Math.floor(cellIdx / NAV_COLS);
        const col = cellIdx - row * NAV_COLS;
        const pt = this.navCellToWorld(col, row);
        cx = pt.x + (Math.random() - 0.5) * 6;
        cy = pt.y + (Math.random() - 0.5) * 6;
      }

      const dFromCurr = Math.hypot(cx - rig.x, cy - rig.y);
      if (dFromCurr < 36 || dFromCurr > 280) continue;
      if (!this.isPointClearForCitizen(cx, cy)) continue;

      const path = this.findCitizenPath(rig.x, rig.y, cx, cy);
      if (path.length > 0) {
        return path;
      }
    }

    return [];
  }

  /** 每帧驱动居民步态动画（A* 避障航点 + 逐帧精确防穿模护栏 + 步频锁定不打滑） */
  private updateCitizens(dtSec: number): void {
    // 刷新主岛前台活跃心跳，通知后台离线经济引擎避免与 60fps 帧循环重复累加
    markHomelandSceneLiveTick();
    if (this.citizenRigs.size === 0) return;
    const clampedDt = Math.min(dtSec, 0.08);
    const rigs = Array.from(this.citizenRigs.values());

    const state = useWorldStore.getState();
    const activeSites = state.buildings.filter((b) => isBuildingActiveConstructionSite(b));
    const activeSiteMap = new Map<string, HomelandBuilding>();
    for (const site of activeSites) {
      activeSiteMap.set(site.id, site);
    }
    const ripeFarms = state.buildings.filter((b) => isFarmlandRipe(b));
    const growingFarms = state.buildings.filter((b) => isFarmlandGrowing(b));
    const allFarmsMap = new Map<string, HomelandBuilding>();
    for (const f of [...ripeFarms, ...growingFarms]) {
      allFarmsMap.set(f.id, f);
    }
    const granaryCap = computeHomelandGrainCapacity(state.buildings);
    const granaryBuilt = granaryCap > 0 || hasBuiltGranary(state.buildings);
    const granaryHasRoom =
      granaryCap > 0 && computeWarehouseUsedSlots(state.granaryState?.items) < granaryCap;
    const teaMult = isTeaBuffActive(state.granaryState) ? 1.5 : 1.0;
    const liveCitizenMap = new Map<string, HomelandCitizen>();
    for (const c of state.citizens ?? []) {
      liveCitizenMap.set(c.id, c);
    }

    // 所有已竣工已播种成长中的农田均享有全天候自然生长（已调整为原本的 1/10：0.022%/秒）
    for (const gf of growingFarms) {
      const prev = this.farmGrowthAccum.get(gf.id) ?? 0;
      this.farmGrowthAccum.set(gf.id, prev + FARMLAND_NATURAL_GROWTH_PER_SEC * clampedDt);
    }

    /** 居民完工后自动寻找地图上其他待完成的工作（工地或农田）并立刻前往 */
    const tryAutoChainNextWork = (
      rig: (typeof rigs)[number],
      liveCitizen: HomelandCitizen | undefined,
      preferKind: 'build' | 'farm',
      excludeId?: string | null,
    ): boolean => {
      if (!liveCitizen) return false;
      const latestState = useWorldStore.getState();
      const latestCap = computeHomelandGrainCapacity(latestState.buildings);
      const latestHasRoom =
        latestCap > 0 &&
        computeWarehouseUsedSlots(latestState.granaryState?.items) < latestCap;
      const picked = pickNextHomelandWorkForCitizen({
        citizen: liveCitizen,
        buildings: latestState.buildings,
        citizens: latestState.citizens ?? [],
        granaryBuilt: latestCap > 0,
        granaryHasRoom: latestHasRoom,
        preferKind,
        originPos: { x: rig.x, y: rig.y },
        excludeBuildingId: excludeId ?? null,
      });
      if (!picked) return false;
      this.dispatchRigToBuilding(rig, picked.building, picked.kind);
      if (picked.kind === 'build') {
        useWorldStore.getState().setCitizenAssignedBuild([rig.id], picked.building.id);
        this.showCitizenBubble(rig, '🔨 完工啦，接着去下一个工地！', 2.6, TERRA_PALETTE.amberGold);
      } else {
        useWorldStore.getState().setCitizenAssignedFarm([rig.id], picked.building.id);
        this.showCitizenBubble(
          rig,
          isFarmlandRipe(picked.building)
            ? '🌾 这边好了，顺便去收下一块田！'
            : '💧 这边好了，去照料下一块农田！',
          2.6,
          0x34d399,
        );
      }
      return true;
    };

    for (const rig of rigs) {
      const liveCitizen = liveCitizenMap.get(rig.id);
      const contentMult =
        liveCitizen && isCitizenContent(liveCitizen) ? CITIZEN_CONTENT_WORK_MULTIPLIER : 1.0;
      const frames =
        this.atlas.citizenFrames[rig.outfit] ?? this.atlas.citizenFrames.scholar;

      if (rig.selectionRing.visible) {
        const pulse = 1 + Math.sin(this.elapsedSec * 5.2 + rig.phaseOffset) * 0.08;
        rig.selectionRing.scale.set(pulse);
      }

      // 更新气泡冷却与平滑弹入/漂浮/淡出动画
      if (rig.bubbleCooldownSec > 0) rig.bubbleCooldownSec -= clampedDt;
      if (rig.chatCooldownSec > 0) rig.chatCooldownSec -= clampedDt;
      if (rig.bubbleRemainingSec > 0) {
        rig.bubbleRemainingSec -= clampedDt;
        if (rig.bubbleRemainingSec <= 0) {
          rig.bubbleContainer.visible = false;
        } else {
          const elapsedBubble = rig.bubbleDurationSec - rig.bubbleRemainingSec;
          const popScale =
            elapsedBubble < 0.22
              ? 0.65 + (elapsedBubble / 0.22) * 0.4
              : elapsedBubble < 0.34
                ? 1.05 - ((elapsedBubble - 0.22) / 0.12) * 0.05
                : 1.0;
          rig.bubbleContainer.scale.set(popScale);
          rig.bubbleContainer.y =
            -CITIZEN_SPRITE_SIZE -
            8 +
            Math.sin(this.elapsedSec * 2.8 + rig.phaseOffset) * 1.4;
          rig.bubbleContainer.alpha =
            rig.bubbleRemainingSec < 0.45
              ? Math.max(0, rig.bubbleRemainingSec / 0.45)
              : 1;
        }
      }

      // 正在工地施工敲打模式
      if (rig.mode === 'hammering') {
        const prevSiteId = rig.targetBuildingId;
        const site = prevSiteId ? activeSiteMap.get(prevSiteId) : undefined;
        if (!site) {
          useWorldStore.getState().setCitizenAssignedBuild([rig.id], null);
          if (tryAutoChainNextWork(rig, liveCitizen, 'build', prevSiteId)) {
            continue;
          }
          rig.mode = 'idle';
          rig.taskKind = 'wander';
          rig.targetBuildingId = null;
          rig.idleRemainingSec = 1.2;
          continue;
        }
        const sitePos = getBuildingWorldPosition(site);
        rig.facing = sitePos.x >= rig.x ? 1 : -1;
        const swing = Math.sin(this.elapsedSec * 12 + rig.phaseOffset);
        const hop = Math.max(0, swing) * 3.2;
        const scaleAbsX = CITIZEN_SPRITE_SIZE / Math.max(1, frames[0].width);
        const scaleAbsY = CITIZEN_SPRITE_SIZE / Math.max(1, frames[0].height);
        rig.sprite.texture = swing > 0 ? frames[0] : frames[2];
        rig.sprite.scale.set(scaleAbsX * rig.facing, scaleAbsY);
        rig.sprite.y = -hop;
        rig.sprite.rotation = swing * 0.14 * rig.facing;
        rig.shadow.width = 18;
        rig.shadow.height = 8.5;

        rig.buildSparkCooldown -= clampedDt;
        if (rig.buildSparkCooldown <= 0) {
          rig.buildSparkCooldown = 0.42 + Math.random() * 0.25;
          const sparkX = rig.x + (sitePos.x - rig.x) * 0.42;
          const sparkY = rig.y - 10 + (sitePos.y - rig.y) * 0.25;
          this.spawnBurstMotes(sparkX, sparkY, TERRA_PALETTE.amberGold, 2);
        }

        const profMeta = CITIZEN_PROFESSION_META[rig.profession];
        const speedMult =
          rig.professionTier >= 2
            ? profMeta.masterBuildSpeedMultiplier
            : profMeta.buildSpeedMultiplier;
        const durationSec = Math.max(8, site.constructionDurationSec ?? 20);
        const deltaProg = (100 / durationSec) * speedMult * teaMult * contentMult * clampedDt;
        const prevAccum = this.buildProgressAccum.get(site.id) ?? 0;
        this.buildProgressAccum.set(site.id, prevAccum + deltaProg);
        continue;
      }

      // 正在农田耕作照料或收割模式
      if (rig.mode === 'farming') {
        const prevFarmId = rig.targetBuildingId;
        const farm = prevFarmId ? allFarmsMap.get(prevFarmId) : undefined;
        if (!farm) {
          useWorldStore.getState().setCitizenAssignedFarm([rig.id], null);
          if (tryAutoChainNextWork(rig, liveCitizen, 'farm', prevFarmId)) {
            continue;
          }
          rig.mode = 'idle';
          rig.taskKind = 'wander';
          rig.targetBuildingId = null;
          rig.farmHarvestTimerSec = 0;
          rig.idleRemainingSec = 1.2;
          continue;
        }
        const farmPos = getBuildingWorldPosition(farm);
        rig.facing = farmPos.x >= rig.x ? 1 : -1;
        const swing = Math.sin(this.elapsedSec * 9.5 + rig.phaseOffset);
        const hop = Math.max(0, swing) * 2.2;
        const scaleAbsX = CITIZEN_SPRITE_SIZE / Math.max(1, frames[0].width);
        const scaleAbsY = CITIZEN_SPRITE_SIZE / Math.max(1, frames[0].height);
        rig.sprite.texture = swing > 0 ? frames[1] : frames[3];
        rig.sprite.scale.set(scaleAbsX * rig.facing, scaleAbsY);
        rig.sprite.y = -hop;
        rig.sprite.rotation = swing * 0.1 * rig.facing;
        rig.shadow.width = 18;
        rig.shadow.height = 8.5;

        const isFarmer = rig.profession === 'farmer';
        const farmerTier = rig.professionTier ?? 1;

        if (isFarmlandRipe(farm)) {
          // 成熟星麦：挥镰收割倒计时完成后入仓（未建成谷仓则散落提示）
          rig.buildSparkCooldown -= clampedDt;
          if (rig.buildSparkCooldown <= 0) {
            rig.buildSparkCooldown = 0.36;
            this.spawnBurstMotes(
              rig.x + (farmPos.x - rig.x) * 0.4,
              rig.y - 8,
              TERRA_PALETTE.amberGold,
              2,
            );
          }
          const harvestDur = isFarmer ? (farmerTier >= 2 ? 0.9 : 1.2) : 1.8;
          rig.farmHarvestTimerSec += clampedDt * teaMult * contentMult;
          if (rig.farmHarvestTimerSec >= harvestDur) {
            rig.farmHarvestTimerSec = 0;
            const res = useWorldStore.getState().harvestFarmland(farm.id, rig.id);
            if (res.ok) {
              this.farmGrowthAccum.delete(farm.id);
              const refreshedFarm = useWorldStore
                .getState()
                .buildings.find((b) => b.id === farm.id && !b.isDeleted);
              if (
                refreshedFarm &&
                (isFarmlandGrowing(refreshedFarm) || isFarmlandRipe(refreshedFarm))
              ) {
                allFarmsMap.set(farm.id, refreshedFarm);
              } else {
                allFarmsMap.delete(farm.id);
              }

              if (res.noGranary) {
                this.showCitizenBubble(rig, '⚠️ 没建物产库，作物散落了！', 3.4, 0xf87171);
              } else if (res.granaryFull) {
                this.showCitizenBubble(
                  rig,
                  res.replanted ? '⚠️ 物产库存满，已续种继续照料' : '⚠️ 丰饶物产库存满啦！',
                  3.2,
                  TERRA_PALETTE.amberGold,
                );
              } else {
                this.spawnBurstMotes(farmPos.x, farmPos.y - 14, TERRA_PALETTE.amberGold, 14);
                this.showCitizenBubble(
                  rig,
                  res.replanted
                    ? `🌱 收获 +${res.stored} ${res.cropName ?? '作物'}并续种，继续照料！`
                    : `🌾 收获 +${res.stored} ${res.cropName ?? '作物'}入库！`,
                  3.2,
                  TERRA_PALETTE.amberGold,
                );
              }
            }

            const latestFarm = allFarmsMap.get(farm.id);
            if (latestFarm && latestFarm.autoReplant && isFarmlandGrowing(latestFarm)) {
              // 开启自动续种且已成功续种：照料居民留在农田继续照料下一茬
              rig.mode = 'farming';
              rig.taskKind = 'farm';
              rig.targetBuildingId = farm.id;
              rig.farmHarvestTimerSec = 0;
              rig.buildSparkCooldown = 0.25;
            } else {
              useWorldStore.getState().setCitizenAssignedFarm([rig.id], null);
              if (!tryAutoChainNextWork(rig, liveCitizen, 'farm', farm.id)) {
                rig.mode = 'idle';
                rig.taskKind = 'wander';
                rig.targetBuildingId = null;
                rig.idleRemainingSec = 1.4;
              }
            }
          }
        } else {
          // 生长中作物：浇水照料加速催熟（已同步调整为原本的 1/10）
          rig.farmHarvestTimerSec = 0;
          rig.buildSparkCooldown -= clampedDt;
          if (rig.buildSparkCooldown <= 0) {
            rig.buildSparkCooldown = 0.55;
            this.spawnBurstMotes(
              rig.x + (farmPos.x - rig.x) * 0.4,
              rig.y - 8,
              0x34d399,
              2,
            );
          }
          const tendSpeed =
            getCitizenFarmTendSpeedPerSec(rig.profession, farmerTier) * teaMult * contentMult;
          const prevG = this.farmGrowthAccum.get(farm.id) ?? 0;
          this.farmGrowthAccum.set(farm.id, prevG + tendSpeed * clampedDt);
        }
        continue;
      }

      if (rig.mode === 'idle') {
        // 若仍有未完成的工作指令（防止任何瞬时停顿被自由漫步劫持），立即恢复奔赴目标；若原目标已完工则自动接续下一项！
        if (rig.taskKind === 'build' && rig.targetBuildingId) {
          const prevId = rig.targetBuildingId;
          const pendingSite = activeSiteMap.get(prevId);
          if (pendingSite) {
            this.dispatchRigToBuilding(rig, pendingSite, 'build');
            continue;
          }
          useWorldStore.getState().setCitizenAssignedBuild([rig.id], null);
          if (tryAutoChainNextWork(rig, liveCitizen, 'build', prevId)) {
            continue;
          }
          rig.taskKind = 'wander';
          rig.targetBuildingId = null;
        }
        if (rig.taskKind === 'farm' && rig.targetBuildingId) {
          const prevId = rig.targetBuildingId;
          const pendingFarm = allFarmsMap.get(prevId);
          if (pendingFarm) {
            this.dispatchRigToBuilding(rig, pendingFarm, 'farm');
            continue;
          }
          useWorldStore.getState().setCitizenAssignedFarm([rig.id], null);
          if (tryAutoChainNextWork(rig, liveCitizen, 'farm', prevId)) {
            continue;
          }
          rig.taskKind = 'wander';
          rig.targetBuildingId = null;
        }

        // 营造工匠空闲时自动分散寻找人手最少/最近的未完工工地前往施工！
        if (rig.profession === 'builder' && rig.taskKind === 'wander' && activeSites.length > 0 && liveCitizen) {
          const picked = pickNextHomelandWorkForCitizen({
            citizen: liveCitizen,
            buildings: state.buildings,
            citizens: state.citizens ?? [],
            granaryBuilt,
            granaryHasRoom,
            preferKind: 'build',
            originPos: { x: rig.x, y: rig.y },
          });
          if (picked && picked.kind === 'build') {
            this.dispatchRigToBuilding(rig, picked.building, 'build');
            useWorldStore.getState().setCitizenAssignedBuild([rig.id], picked.building.id);
            if (rig.bubbleRemainingSec <= 0) {
              this.showCitizenBubble(rig, '🔨 发现新工地，我去帮忙！', 2.6, TERRA_PALETTE.amberGold);
            }
            continue;
          }
        }

        // 拓荒农夫空闲时自动分散巡田：建成谷仓且有余量时优先收割成熟田，否则照料无人看管的成长中农田！
        if (rig.profession === 'farmer' && rig.taskKind === 'wander' && liveCitizen) {
          const picked = pickNextHomelandWorkForCitizen({
            citizen: liveCitizen,
            buildings: state.buildings,
            citizens: state.citizens ?? [],
            granaryBuilt,
            granaryHasRoom,
            preferKind: 'farm',
            originPos: { x: rig.x, y: rig.y },
          });
          if (picked && picked.kind === 'farm') {
            this.dispatchRigToBuilding(rig, picked.building, 'farm');
            useWorldStore.getState().setCitizenAssignedFarm([rig.id], picked.building.id);
            if (rig.bubbleRemainingSec <= 0) {
              this.showCitizenBubble(
                rig,
                isFarmlandRipe(picked.building) ? '🌾 星麦熟啦，前去收割！' : '💧 去照料星麦田啦',
                2.5,
                0x34d399,
              );
            }
            continue;
          }
        }

        rig.idleRemainingSec -= clampedDt;
        rig.sprite.texture = frames[3];
        const breath = 1 + Math.sin(this.elapsedSec * 2.4 + rig.phaseOffset) * 0.018;
        const scaleAbsX = CITIZEN_SPRITE_SIZE / Math.max(1, frames[3].width);
        const scaleAbsY = CITIZEN_SPRITE_SIZE / Math.max(1, frames[3].height);
        rig.sprite.scale.set(scaleAbsX * rig.facing, scaleAbsY * breath);
        rig.sprite.y = 0;
        rig.sprite.rotation = 0;
        rig.shadow.width = 18;
        rig.shadow.height = 8.5;

        if (rig.idleRemainingSec <= 0) {
          const path = this.planCitizenWalkPath(rig);
          if (path.length > 0) {
            rig.taskKind = 'wander';
            rig.targetBuildingId = null;
            rig.startX = rig.x;
            rig.startY = rig.y;
            rig.waypoints = path;
            rig.mode = 'walking';
            rig.strideAccum = 0;
          } else {
            rig.idleRemainingSec = 1.8 + Math.random() * 2.2;
          }
        }
        continue;
      }

      const currentTarget = rig.waypoints[0];
      if (!currentTarget) {
        rig.mode = 'idle';
        rig.idleRemainingSec = 2.4 + Math.random() * 4.0;
        continue;
      }

      const dx = currentTarget.x - rig.x;
      const dy = currentTarget.y - rig.y;
      const distToWp = Math.hypot(dx, dy);
      const isFinalWp = rig.waypoints.length === 1;

      if (distToWp <= (isFinalWp ? 2.8 : 6.0)) {
        rig.waypoints.shift();
        if (rig.waypoints.length === 0) {
          rig.x = currentTarget.x;
          rig.y = currentTarget.y;
          rig.container.position.set(rig.x, rig.y);
          rig.container.zIndex = Math.round(rig.y);

          if (rig.taskKind === 'build' && rig.targetBuildingId && activeSiteMap.has(rig.targetBuildingId)) {
            rig.mode = 'hammering';
            rig.buildSparkCooldown = 0.15;
            if (rig.bubbleRemainingSec <= 0) {
              this.showCitizenBubble(rig, '🔨 叮当叮当施工中！', 2.4, TERRA_PALETTE.amberGold);
            }
            continue;
          }

          if (rig.taskKind === 'farm' && rig.targetBuildingId && allFarmsMap.has(rig.targetBuildingId)) {
            rig.mode = 'farming';
            rig.farmHarvestTimerSec = 0;
            rig.buildSparkCooldown = 0.2;
            const targetFarm = allFarmsMap.get(rig.targetBuildingId)!;
            if (rig.bubbleRemainingSec <= 0) {
              this.showCitizenBubble(
                rig,
                isFarmlandRipe(targetFarm) ? '🌾 挥镰收割星麦中！' : '💧 悉心浇灌星麦中！',
                2.4,
                isFarmlandRipe(targetFarm) ? TERRA_PALETTE.amberGold : 0x34d399,
              );
            }
            continue;
          }

          if (rig.taskKind === 'visit_academy' && rig.targetBuildingId) {
            const academyId = rig.targetBuildingId;
            rig.taskKind = 'wander';
            rig.targetBuildingId = null;
            rig.mode = 'idle';
            rig.idleRemainingSec = 3.5;
            this.showCitizenBubble(rig, '🎓 抵达拓荒学院啦！', 2.8, TERRA_PALETTE.aetherCyan);
            useWorldStore.getState().openFunctionalBuilding(academyId);
            continue;
          }

          rig.taskKind = 'wander';
          rig.targetBuildingId = null;
          rig.mode = 'idle';
          rig.idleRemainingSec = 3.2 + Math.random() * 4.0;

          // 抵达地标或景点停步时触发情景互动气泡，并轻转身朝向附近地标
          if (rig.bubbleCooldownSec <= 0 && rig.bubbleRemainingSec <= 0) {
            const nearLm = this.findNearestLandmark(rig.x, rig.y, 86);
            if (nearLm) {
              rig.facing = nearLm.x >= rig.x ? 1 : -1;
            }
            const isComp = this.activeStudyCompanionId === rig.id;
            if (isComp && Math.random() < 0.28) {
              const compLines = [
                '📖 随时准备陪你专注！',
                '✨ 下次一起点亮新灯塔',
                '💛 并肩探索最开心啦',
              ];
              this.showCitizenBubble(
                rig,
                compLines[Math.floor(Math.random() * compLines.length)]!,
                3.8,
                TERRA_PALETTE.amberGold,
              );
            } else {
              const bubble = pickLandmarkInteractionBubble(
                nearLm,
                this.activeContinentNames,
                this.cachedNightMode,
              );
              this.showCitizenBubble(rig, bubble.text, 3.8, bubble.accent);
            }
          }
          continue;
        }
        continue;
      }

      // 两位漫步居民迎面近距离相遇时，短暂驻足面向彼此打招呼聊天（仅限自由漫步，不打断 RTS 指令）
      if (rig.taskKind === 'wander' && rig.chatCooldownSec <= 0 && rig.bubbleRemainingSec <= 0) {
        const peer = rigs.find(
          (other) =>
            other.id !== rig.id &&
            other.taskKind === 'wander' &&
            other.chatCooldownSec <= 0 &&
            other.bubbleRemainingSec <= 0 &&
            Math.hypot(other.x - rig.x, other.y - rig.y) <= 28,
        );
        if (peer) {
          const pair =
            CITIZEN_SOCIAL_PAIRS[
              Math.floor(Math.random() * CITIZEN_SOCIAL_PAIRS.length)
            ]!;
          rig.facing = peer.x >= rig.x ? 1 : -1;
          peer.facing = rig.x >= peer.x ? 1 : -1;
          rig.mode = 'idle';
          peer.mode = 'idle';
          rig.waypoints = [];
          peer.waypoints = [];
          rig.idleRemainingSec = 2.8;
          peer.idleRemainingSec = 3.1;
          rig.chatCooldownSec = 26 + Math.random() * 14;
          peer.chatCooldownSec = 26 + Math.random() * 14;
          this.showCitizenBubble(rig, pair[0], 2.7, TERRA_PALETTE.amberGold);
          this.showCitizenBubble(peer, pair[1], 3.0, TERRA_PALETTE.aetherCyan);
          continue;
        }
      }

      // 干活居民靠近目标建筑（剩余 ≤2 航点）时立即无缝开工，避免在最后几像素打转
      if (rig.taskKind === 'build' && rig.targetBuildingId && rig.waypoints.length <= 2) {
        const site = activeSiteMap.get(rig.targetBuildingId);
        if (site) {
          const sp = getBuildingWorldPosition(site);
          const bScale = getBuildingVisualScale(site.moduleCode);
          if (Math.hypot(sp.x - rig.x, sp.y - rig.y) <= Math.max(62, 48 * bScale + 22)) {
            rig.waypoints = [];
            rig.mode = 'hammering';
            rig.buildSparkCooldown = 0.15;
            if (rig.bubbleRemainingSec <= 0) {
              this.showCitizenBubble(rig, '🔨 叮当叮当施工中！', 2.4, TERRA_PALETTE.amberGold);
            }
            continue;
          }
        }
      }
      if (rig.taskKind === 'farm' && rig.targetBuildingId && rig.waypoints.length <= 2) {
        const farm = allFarmsMap.get(rig.targetBuildingId);
        if (farm) {
          const fp = getBuildingWorldPosition(farm);
          const bScale = getBuildingVisualScale(farm.moduleCode);
          if (Math.hypot(fp.x - rig.x, fp.y - rig.y) <= Math.max(62, 48 * bScale + 22)) {
            rig.waypoints = [];
            rig.mode = 'farming';
            rig.farmHarvestTimerSec = 0;
            rig.buildSparkCooldown = 0.2;
            if (rig.bubbleRemainingSec <= 0) {
              this.showCitizenBubble(
                rig,
                isFarmlandRipe(farm) ? '🌾 挥镰收割中！' : '💧 悉心照料农田中！',
                2.4,
                isFarmlandRipe(farm) ? TERRA_PALETTE.amberGold : 0x34d399,
              );
            }
            continue;
          }
        }
      }

      const distFromStart = Math.hypot(rig.x - rig.startX, rig.y - rig.startY);
      const accelFactor = Math.min(1, Math.max(0.5, distFromStart / 12));
      const decelFactor = isFinalWp ? Math.min(1, Math.max(0.45, distToWp / 16)) : 1;
      const taskSpeedBoost = rig.taskKind === 'wander' ? 1.0 : 1.38;
      const speed = rig.baseSpeed * taskSpeedBoost * Math.min(accelFactor, decelFactor);
      const step = Math.min(distToWp, speed * clampedDt);

      const baseVx = (dx / distToWp) * step;
      const baseVy = (dy / distToWp) * step;
      let vx = baseVx;
      let vy = baseVy;

      // 仅对自由漫步居民施加轻微同伴避让，绝不把正在赶赴工地/农田的居民推偏撞墙！
      if (rig.taskKind === 'wander') {
        for (const other of rigs) {
          if (other.id === rig.id) continue;
          const ox = rig.x - other.x;
          const oy = rig.y - other.y;
          const od = Math.hypot(ox, oy);
          if (od > 0.1 && od < 18) {
            const push = ((18 - od) / 18) * 10 * clampedDt;
            vx += (ox / od) * push;
            vy += (oy / od) * push;
          }
        }
      }

      let nextX = rig.x + vx;
      let nextY = rig.y + vy;
      if (!this.isPointClearForCitizen(nextX, nextY)) {
        // 先尝试去掉同伴推力后的纯航线步进
        if (this.isPointClearForCitizen(rig.x + baseVx, rig.y + baseVy)) {
          vx = baseVx;
          vy = baseVy;
          nextX = rig.x + vx;
          nextY = rig.y + vy;
        } else {
          // 1. 干活居民若已靠近目标建筑（含较大容错半径），直接就地开工，绝不打转！
          if (rig.taskKind === 'build' && rig.targetBuildingId) {
            const site = activeSiteMap.get(rig.targetBuildingId);
            if (site) {
              const sp = getBuildingWorldPosition(site);
              const bScale = getBuildingVisualScale(site.moduleCode);
              if (Math.hypot(sp.x - rig.x, sp.y - rig.y) <= Math.max(82, 56 * bScale + 30)) {
                rig.waypoints = [];
                rig.mode = 'hammering';
                rig.buildSparkCooldown = 0.15;
                continue;
              }
            }
          }
          if (rig.taskKind === 'farm' && rig.targetBuildingId) {
            const farm = allFarmsMap.get(rig.targetBuildingId);
            if (farm) {
              const fp = getBuildingWorldPosition(farm);
              const bScale = getBuildingVisualScale(farm.moduleCode);
              if (Math.hypot(fp.x - rig.x, fp.y - rig.y) <= Math.max(82, 56 * bScale + 30)) {
                rig.waypoints = [];
                rig.mode = 'farming';
                rig.farmHarvestTimerSec = 0;
                rig.buildSparkCooldown = 0.2;
                continue;
              }
            }
          }

          // 2. 工作/行军任务遇障时：先原地吸附安全格并重新计算 A* 绕障路径（最多重试 3 次），绝不中途放弃去聊天！
          if (rig.taskKind !== 'wander') {
            const safeNow = this.findNearestClearPoint(rig.x, rig.y);
            rig.x = safeNow.x;
            rig.y = safeNow.y;
            rig.container.position.set(rig.x, rig.y);
            rig.container.zIndex = Math.round(rig.y);

            if (rig.replanRetries < 3) {
              rig.replanRetries += 1;
              let replanGoalX = rig.goalX;
              let replanGoalY = rig.goalY;
              if (rig.taskKind === 'build' && rig.targetBuildingId) {
                const site = activeSiteMap.get(rig.targetBuildingId);
                if (site) {
                  const pt = this.findApproachPointForBuilding(site, rig.x, rig.y, rig.replanRetries);
                  replanGoalX = pt.x;
                  replanGoalY = pt.y;
                }
              } else if (rig.taskKind === 'farm' && rig.targetBuildingId) {
                const farm = allFarmsMap.get(rig.targetBuildingId);
                if (farm) {
                  const pt = this.findApproachPointForBuilding(farm, rig.x, rig.y, rig.replanRetries);
                  replanGoalX = pt.x;
                  replanGoalY = pt.y;
                }
              }
              const replanned = this.findCitizenPath(rig.x, rig.y, replanGoalX, replanGoalY);
              if (replanned.length > 0) {
                rig.goalX = replanGoalX;
                rig.goalY = replanGoalY;
                rig.waypoints = replanned;
                continue;
              }
            }

            // 若目标确实被完全封闭围死且已重试多次，才温和结束本次指令
            rig.waypoints = [];
            rig.mode = 'idle';
            if (rig.taskKind === 'farm') {
              useWorldStore.getState().setCitizenAssignedFarm([rig.id], null);
            } else if (rig.taskKind === 'build') {
              useWorldStore.getState().setCitizenAssignedBuild([rig.id], null);
            }
            rig.taskKind = 'wander';
            rig.targetBuildingId = null;
            rig.idleRemainingSec = 1.0;
            continue;
          }

          rig.waypoints = [];
          rig.mode = 'idle';
          rig.idleRemainingSec = 0.45 + Math.random() * 0.5;
          continue;
        }
      }

      rig.x = nextX;
      rig.y = nextY;
      if (Math.abs(vx) > 0.08) {
        rig.facing = vx >= 0 ? 1 : -1;
      }

      const movedDist = Math.hypot(vx, vy);
      rig.strideAccum += movedDist;
      const stepUnitPx = 8.4;
      while (rig.strideAccum >= stepUnitPx) {
        rig.strideAccum -= stepUnitPx;
        rig.walkSeqIdx = (rig.walkSeqIdx + 1) % CITIZEN_WALK_SEQ.length;
      }

      const frameIdx = CITIZEN_WALK_SEQ[rig.walkSeqIdx] ?? 0;
      const tex = frames[frameIdx] ?? frames[0];
      rig.sprite.texture = tex;

      const phase =
        ((rig.walkSeqIdx + rig.strideAccum / stepUnitPx) / CITIZEN_WALK_SEQ.length) *
        Math.PI *
        2;
      const stepLift = Math.abs(Math.sin(phase)) * 2.1;
      const scaleAbsX = CITIZEN_SPRITE_SIZE / Math.max(1, tex.width);
      const scaleAbsY = CITIZEN_SPRITE_SIZE / Math.max(1, tex.height);
      rig.sprite.scale.set(scaleAbsX * rig.facing, scaleAbsY);
      rig.sprite.y = -stepLift;
      rig.sprite.rotation = Math.sin(phase) * 0.032 * rig.facing;

      // 抬脚瞬间地面投影略微收缩，增强立体踩地感
      const shadowScale = 1 - (stepLift / 2.1) * 0.14;
      rig.shadow.width = 18 * shadowScale;
      rig.shadow.height = 8.5 * shadowScale;

      rig.container.position.set(rig.x, rig.y);
      rig.container.zIndex = Math.round(rig.y);
    }

    // 节流提交居民敲打累积的施工进度至全局 store（每 0.35s 刷新一次，兼顾丝滑动画与低开销）
    if (this.buildProgressAccum.size > 0) {
      this.buildCommitTimerSec += clampedDt;
      if (this.buildCommitTimerSec >= 0.35) {
        this.buildCommitTimerSec = 0;
        const store = useWorldStore.getState();
        const entries = Array.from(this.buildProgressAccum.entries());
        this.buildProgressAccum.clear();
        for (const [buildingId, delta] of entries) {
          const site = activeSiteMap.get(buildingId);
          const res = store.advanceBuildingConstruction(buildingId, delta);
          if ((res.completed || res.stageCompleted) && site) {
            const pos = getBuildingWorldPosition(site);
            this.spawnBurstMotes(pos.x, pos.y - 20, TERRA_PALETTE.amberGold, 18);
            this.spawnBurstMotes(pos.x, pos.y - 24, TERRA_PALETTE.aetherCyan, 10);
            for (const rig of rigs) {
              if (rig.targetBuildingId === buildingId) {
                rig.mode = 'idle';
                rig.taskKind = 'wander';
                rig.targetBuildingId = null;
                rig.idleRemainingSec = 1.6;
                this.showCitizenBubble(
                  rig,
                  res.completed ? '🎉 终于完工啦！' : `✨ 第 ${res.stageCompleted} 阶段完工！`,
                  3.2,
                  TERRA_PALETTE.amberGold,
                );
              }
            }
          }
        }
      }
    }

    // 节流提交农田生长增量至全局 store（每 0.85s 刷新一次）
    if (this.farmGrowthAccum.size > 0) {
      this.farmCommitTimerSec += clampedDt;
      if (this.farmCommitTimerSec >= 0.85) {
        this.farmCommitTimerSec = 0;
        const deltas: Record<string, number> = {};
        for (const [id, d] of this.farmGrowthAccum.entries()) {
          if (d > 0) deltas[id] = d;
        }
        this.farmGrowthAccum.clear();
        useWorldStore.getState().advanceFarmlandGrowth(deltas);
      }
    }
  }

  private updateExplorerShip(dtSec: number): void {
    if (!this.shipContainer) {
      return;
    }
    const state = useWorldStore.getState();
    const fleetStatus = state.habitState.fleetStatus;
    const harborDock = state.buildings.find(
      (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_harbor_dock',
    );
    const dockPos = harborDock
      ? getBuildingWorldPosition(harborDock)
      : DEFAULT_HARBOR_DOCK_POS;
    const shipAnchor = getShipAnchorForDock(dockPos.x, dockPos.y);
    const dockX = shipAnchor.shipX;
    const dockY = shipAnchor.shipY;
    const waveBob = Math.sin(this.elapsedSec * 2.1) * 3.5;

    this.shipWakeGraphics?.clear();

    if (fleetStatus === 'sailing') {
      this.shipPhaseProgress = Math.min(1, this.shipPhaseProgress + dtSec * 0.25);
    } else {
      this.shipPhaseProgress = Math.max(0, this.shipPhaseProgress - dtSec * 0.6);
    }

    const sx = dockX + shipAnchor.sailDirX * this.shipPhaseProgress * 125;
    const sy = dockY + shipAnchor.sailDirY * this.shipPhaseProgress * 95 + waveBob;
    this.shipContainer.position.set(sx, sy);
    this.shipContainer.zIndex = Math.round(sy);

    if (fleetStatus === 'sailing') {
      this.shipWakeGraphics
        ?.moveTo(dockX, dockY + 10)
        .lineTo(sx, sy + 8)
        .stroke({ width: 3, color: TERRA_PALETTE.aetherCyan, alpha: 0.45 });
    }
  }

  private spawnBurstMotes(x: number, y: number, tint: number, count: number): void {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.3;
      const spd = 35 + Math.random() * 55;
      const mote = new Sprite(this.atlas.stardustOrb);
      mote.anchor.set(0.5);
      mote.position.set(x, y);
      mote.width = 14;
      mote.height = 14;
      mote.tint = tint;
      this.burstLayer.addChild(mote);

      this.burstMotes.push({
        sprite: mote,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 18,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.3,
      });
    }
  }

  private updateBurstMotes(dtSec: number): void {
    if (this.burstMotes.length === 0) {
      return;
    }
    const alive: BurstMote[] = [];
    for (const mote of this.burstMotes) {
      mote.life += dtSec;
      if (mote.life >= mote.maxLife) {
        mote.sprite.destroy();
        continue;
      }
      const t = mote.life / mote.maxLife;
      mote.sprite.x += mote.vx * dtSec;
      mote.sprite.y += mote.vy * dtSec;
      mote.vy += 45 * dtSec;
      mote.sprite.alpha = 1 - t;
      alive.push(mote);
    }
    this.burstMotes = alive;
  }

  public destroy(): void {
    this.fogSystem.destroy();
    this.container.destroy({ children: true });
  }
}
