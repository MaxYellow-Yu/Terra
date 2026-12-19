import {
  Application,
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  Texture,
} from 'pixi.js';
import { useWorldStore } from '@/store/useWorldStore';
import type { WorldStoreState } from '@/store/useWorldStore';
import { getCityBountyBubbleSummary } from '@/utils/bountyUrgency';
import { resolveOverviewContinentPositions } from '@/utils/continentLayout';
import type { WorldViewState } from '@/db/mockStore';
import {
  BIOME_META,
  CIVILIZATION_STYLE_META,
  type Continent,
  type ContinentRuin,
  type WorldNode,
} from '@/types/world';
import {
  CONTINENT_CHUNK_WORLD_SIZE,
  getContinentChunkProps,
  getOrCreateContinentChunkTexture,
  sampleContinentBiome,
} from './biomeGenerator';
import { CameraController } from './CameraController';
import { FogOfWarSystem } from './FogOfWarSystem';
import { HomelandSceneSystem } from './HomelandSceneSystem';
import { getLastHomelandEntityTapAt } from './handDrawnNetworks';
import { ObeliskSystem } from './ObeliskSystem';
import { hexStringToNumber, TERRA_PALETTE } from './palette';
import { loadTerraSpriteAtlas, type TerraSpriteAtlas } from './spriteLoader';

interface StarParticle {
  readonly sprite: Sprite;
  readonly baseAlpha: number;
  readonly phase: number;
  readonly speed: number;
}

interface FogPuff {
  readonly sprite: Sprite;
  readonly baseX: number;
  readonly baseY: number;
  readonly driftAmp: number;
  readonly phase: number;
  readonly speed: number;
}

interface FloatingRig {
  readonly container: Container;
  readonly baseY: number;
  readonly phase: number;
  readonly amp: number;
}

export interface TerraEngineCallbacks {
  readonly onRequestPlantNode?: (
    mode: 'plant_beacon' | 'plant_city' | 'plant_wonder',
    continentId: string,
    worldX: number,
    worldY: number,
  ) => void;
  readonly onRequestCompleteObeliskLink?: (
    sourceNode: WorldNode,
    targetNode: WorldNode,
  ) => void;
}

function createSoftRadialTexture(
  size: number,
  innerColor: string,
  midColor: string,
  outerColor: string,
): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, innerColor);
    grad.addColorStop(0.45, midColor);
    grad.addColorStop(1, outerColor);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(canvas);
}

/** 生成向上丝滑消散的传送石碑以太光柱纹理 */
function createVerticalBeamTexture(width: number, height: number): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const vGrad = ctx.createLinearGradient(0, height, 0, 0);
    vGrad.addColorStop(0, 'rgba(186, 230, 253, 0.85)');
    vGrad.addColorStop(0.35, 'rgba(56, 189, 248, 0.36)');
    vGrad.addColorStop(0.75, 'rgba(56, 189, 248, 0.1)');
    vGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');

    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, width, height);

    // 横向羽化遮罩
    ctx.globalCompositeOperation = 'destination-in';
    const hGrad = ctx.createLinearGradient(0, 0, width, 0);
    hGrad.addColorStop(0, 'rgba(0,0,0,0)');
    hGrad.addColorStop(0.35, 'rgba(0,0,0,0.45)');
    hGrad.addColorStop(0.5, 'rgba(0,0,0,1)');
    hGrad.addColorStop(0.65, 'rgba(0,0,0,0.45)');
    hGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, width, height);
  }
  return Texture.from(canvas);
}

/** 创建带深空磨砂底板的清晰地图铭牌，避免文字在树冠或光晕上难以阅读 */
function createNameplatePill(
  text: string,
  accentColor: number,
  isHighlighted: boolean,
  subtitle?: string,
): Container {
  const pill = new Container();

  const title = new Text({
    text,
    style: new TextStyle({
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      fontSize: 11.5,
      fontWeight: isHighlighted ? '600' : '500',
      fill: isHighlighted ? 0xffffff : TERRA_PALETTE.parchment,
    }),
  });
  title.anchor.set(0.5, 0);

  let subText: Text | null = null;
  if (subtitle) {
    subText = new Text({
      text: subtitle,
      style: new TextStyle({
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: 9.5,
        fontWeight: '400',
        fill: 0xbae6fd,
      }),
    });
    subText.anchor.set(0.5, 0);
    subText.position.set(0, 15);
  }

  const contentW = Math.max(title.width, subText?.width ?? 0);
  const padX = 10;
  const padY = 4;
  const boxW = contentW + padX * 2;
  const boxH = (subText ? 29 : 16) + padY * 2;

  const bg = new Graphics();
  bg.roundRect(-boxW / 2, -padY, boxW, boxH, 9)
    .fill({ color: 0x090e1c, alpha: isHighlighted ? 0.92 : 0.82 })
    .stroke({
      width: isHighlighted ? 1.4 : 1,
      color: accentColor,
      alpha: isHighlighted ? 0.85 : 0.38,
    });

  pill.addChild(bg, title);
  if (subText) {
    pill.addChild(subText);
  }
  return pill;
}

function viewKey(view: WorldViewState): string {
  return view.kind === 'continent' ? `continent:${view.continentId}` : view.kind;
}

/**
 * 《拓荒 / Terra》PixiJS v8 双层世界架构渲染引擎
 *
 * 严格遵循 PRD §2.1 空间拓扑：
 * 1. `overview`（世界星海总览）：居中 Homeland 母港，四周悬浮独立知识大陆与领航灯塔；
 *    点击任意大陆或母港后放大进入对应详图。
 * 2. `continent`（大陆内部探索视图）：展开整片大陆地形与战争迷雾 RenderTexture，
 *    允许放置/点亮灯塔与城市、触发连锁发现、建立双生石碑、并独立点击查阅塔周顿悟微缩建筑与塔下怪兽遗骸。
 * 3. `homeland`（母港详图）：放大展示 Homeland 浮岛与等距模块化沙盒建造网格。
 */
export class TerraMapEngine {
  private readonly hostElement: HTMLElement;
  private readonly callbacks: TerraEngineCallbacks;
  private app: Application | null = null;
  private atlas: TerraSpriteAtlas | null = null;

  private overviewLayer: Container | null = null;
  private homelandLayer: Container | null = null;
  private continentLayer: Container | null = null;

  // Continent 视图子图层
  private continentTerrainLayer: Container | null = null;
  private continentPropsLayer: Container | null = null;
  private nodesUnderFogLayer: Container | null = null;
  private nodesOverFogLayer: Container | null = null;
  private plantPreviewLayer: Container | null = null;
  private plantPreviewRange: Graphics | null = null;
  private plantPreviewGhost: Sprite | null = null;

  private activeContinentRef: Continent | null = null;
  private renderedChunkRangeKey = '';
  private renderedChunks = new Map<
    string,
    { readonly terrain: Sprite; readonly props: Container }
  >();

  // Homeland 专属场景子系统
  private homelandSystem: HomelandSceneSystem | null = null;

  private camera: CameraController | null = null;
  private fogSystem: FogOfWarSystem | null = null;
  private obeliskSystem: ObeliskSystem | null = null;

  private fogPuffTexture: Texture | null = null;
  private nebulaTexture: Texture | null = null;
  private glowCyanTexture: Texture | null = null;
  private glowAmberTexture: Texture | null = null;
  private glowEmeraldTexture: Texture | null = null;
  private verticalBeamTexture: Texture | null = null;

  private stars: StarParticle[] = [];
  private fogPuffs: FogPuff[] = [];
  private floatingRigs: FloatingRig[] = [];
  private pulsingLights: Sprite[] = [];
  private cityBountyBubbles: {
    readonly container: Container;
    readonly baseY: number;
    readonly phase: number;
    readonly urgentRing: Graphics | null;
  }[] = [];

  private cursorWorldX = 0;
  private cursorWorldY = 0;
  private lastEntityTapAt = 0;
  private unsubscribeStore: (() => void) | null = null;
  private elapsedTime = 0;
  private isDestroyed = false;

  private lastViewKey = '';
  private lastFlyNonce = 0;
  private readonly onResizeBound: () => void;

  constructor(hostElement: HTMLElement, callbacks: TerraEngineCallbacks = {}) {
    this.hostElement = hostElement;
    this.callbacks = callbacks;
    this.onResizeBound = this.handleResize.bind(this);
  }

  public async mount(): Promise<void> {
    const app = new Application();
    await app.init({
      resizeTo: this.hostElement,
      background: 0x070b16,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });

    if (this.isDestroyed) {
      app.destroy(true, { children: true });
      return;
    }

    this.app = app;
    this.hostElement.appendChild(app.canvas);

    this.fogPuffTexture = createSoftRadialTexture(
      256,
      'rgba(46, 58, 80, 0.44)',
      'rgba(22, 32, 50, 0.22)',
      'rgba(10, 15, 28, 0)',
    );
    this.nebulaTexture = createSoftRadialTexture(
      512,
      'rgba(56, 189, 248, 0.14)',
      'rgba(79, 70, 229, 0.08)',
      'rgba(7, 11, 22, 0)',
    );
    this.glowCyanTexture = createSoftRadialTexture(
      256,
      'rgba(56, 189, 248, 0.42)',
      'rgba(56, 189, 248, 0.12)',
      'rgba(56, 189, 248, 0)',
    );
    this.glowAmberTexture = createSoftRadialTexture(
      256,
      'rgba(245, 158, 11, 0.4)',
      'rgba(245, 158, 11, 0.12)',
      'rgba(245, 158, 11, 0)',
    );
    this.glowEmeraldTexture = createSoftRadialTexture(
      256,
      'rgba(52, 211, 153, 0.42)',
      'rgba(16, 185, 129, 0.14)',
      'rgba(16, 185, 129, 0)',
    );
    this.verticalBeamTexture = createVerticalBeamTexture(72, 220);

    const atlas = await loadTerraSpriteAtlas();
    if (this.isDestroyed) {
      atlas.dispose();
      return;
    }
    this.atlas = atlas;

    const cosmosLayer = new Container();
    const worldLayer = new Container();
    worldLayer.sortableChildren = true;

    app.stage.addChild(cosmosLayer);
    app.stage.addChild(worldLayer);

    this.buildCosmosBackground(cosmosLayer, atlas.stardustOrb);

    // 三大独立视图场景容器，按 worldView 互斥切换，绝不混杂
    const overviewLayer = new Container();
    overviewLayer.sortableChildren = true;
    worldLayer.addChild(overviewLayer);
    this.overviewLayer = overviewLayer;

    const homelandLayer = new Container();
    homelandLayer.sortableChildren = true;
    worldLayer.addChild(homelandLayer);
    this.homelandLayer = homelandLayer;

    const continentLayer = new Container();
    continentLayer.sortableChildren = true;
    worldLayer.addChild(continentLayer);
    this.continentLayer = continentLayer;

    this.setupContinentSubLayers(continentLayer, atlas);
    this.setupHomelandSubLayers(homelandLayer, atlas);

    // 跨端多点触控与镜头飞跃控制器
    const camera = new CameraController(this.hostElement, worldLayer);
    camera.shouldSuppressContextMenu = () =>
      useWorldStore.getState().worldView.kind === 'homeland';
    camera.shouldStartBoxSelect = (ev) => {
      const st = useWorldStore.getState();
      if (
        st.worldView.kind !== 'homeland' ||
        st.interactionMode !== 'explore' ||
        Boolean(st.movingBuildingId)
      ) {
        return false;
      }
      return ev.shiftKey || st.rtsBoxSelectMode;
    };
    camera.onBoxSelectMove = (sx, sy, cx, cy) => {
      this.homelandSystem?.updateBoxSelectMarquee(sx, sy, cx, cy);
    };
    camera.onBoxSelectCancel = () => {
      this.homelandSystem?.clearBoxSelectMarquee();
    };
    camera.onBoxSelectEnd = (sx, sy, ex, ey, didDrag) => {
      this.homelandSystem?.finishBoxSelectMarquee(sx, sy, ex, ey, didDrag);
    };
    camera.onWorldRightClick = (wx, wy) => {
      const st = useWorldStore.getState();
      if (st.worldView.kind === 'homeland') {
        this.homelandSystem?.handleRightClick(Math.round(wx), Math.round(wy));
      }
    };
    camera.onWorldHover = (wx, wy) => {
      this.cursorWorldX = wx;
      this.cursorWorldY = wy;
    };
    camera.onWorldTap = (wx, wy) => {
      const state = useWorldStore.getState();
      if (state.worldView.kind === 'homeland') {
        if (performance.now() - getLastHomelandEntityTapAt() <= 95) {
          return;
        }
        this.homelandSystem?.handleCanvasTap(Math.round(wx), Math.round(wy));
        return;
      }
      if (state.worldView.kind === 'continent' && state.movingNodeId) {
        state.moveNode(
          state.movingNodeId,
          Math.round(wx),
          Math.round(wy),
          state.worldView.continentId,
        );
        return;
      }
      if (
        state.worldView.kind === 'continent' &&
        (state.interactionMode === 'plant_beacon' ||
          state.interactionMode === 'plant_city' ||
          state.interactionMode === 'plant_wonder')
      ) {
        this.callbacks.onRequestPlantNode?.(
          state.interactionMode,
          state.worldView.continentId,
          Math.round(wx),
          Math.round(wy),
        );
        return;
      }

      // 大陆探索模式下点击空白处：
      // - 点击战争迷雾 -> 退出当前节点/群系选中；
      // - 点击已探索地形 -> 在信息栏显示该坐标位置的群系信息。
      if (
        state.worldView.kind === 'continent' &&
        state.interactionMode === 'explore' &&
        performance.now() - this.lastEntityTapAt > 95
      ) {
        const continentId = state.worldView.continentId;
        const continent = state.continents.find(
          (c) => c.id === continentId && !c.isDeleted,
        );
        if (!continent) {
          return;
        }
        const radiusMult =
          state.habitState.vitalityStatus === 'hibernating' ? 0.7 : 1.0;
        const cNodes = state.nodes.filter(
          (n) => n.continentId === continentId && !n.isDeleted && n.status !== 'hidden',
        );
        const isExplored = cNodes.some((n) => {
          const r =
            n.fogRadius *
            radiusMult *
            (n.status === 'lit' ? 0.96 : 0.56);
          return Math.hypot(wx - n.x, wy - n.y) <= r;
        });

        if (!isExplored) {
          state.selectNode(null);
        } else {
          const sample = sampleContinentBiome(
            continent.id,
            continent.biomeType,
            wx,
            wy,
          );
          state.inspectContinentTerrain({
            continentId,
            x: Math.round(wx),
            y: Math.round(wy),
            biomeType: sample.dominantBiome,
            elevation: sample.elevation,
          });
        }
      }
    };
    camera.attach();
    this.camera = camera;

    window.addEventListener('resize', this.onResizeBound);

    this.syncFromStore(useWorldStore.getState(), true);
    this.unsubscribeStore = useWorldStore.subscribe((nextState) => {
      this.syncFromStore(nextState, false);
    });

    app.ticker.add((ticker) => {
      this.animateFrame(ticker.deltaMS / 1000);
    });
  }

  public destroy(): void {
    this.isDestroyed = true;
    window.removeEventListener('resize', this.onResizeBound);
    this.camera?.detach();
    this.camera = null;

    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }

    this.fogSystem?.destroy();
    this.fogSystem = null;
    this.obeliskSystem?.destroy();
    this.obeliskSystem = null;
    this.homelandSystem?.destroy();
    this.homelandSystem = null;
    this.atlas?.dispose();
    this.atlas = null;

    this.fogPuffTexture?.destroy(true);
    this.nebulaTexture?.destroy(true);
    this.glowCyanTexture?.destroy(true);
    this.glowAmberTexture?.destroy(true);
    this.glowEmeraldTexture?.destroy(true);
    this.verticalBeamTexture?.destroy(true);

    if (this.app) {
      const canvas = this.app.canvas;
      this.app.destroy(true, { children: true });
      if (canvas.parentElement === this.hostElement) {
        this.hostElement.removeChild(canvas);
      }
      this.app = null;
    }
  }

  private setupContinentSubLayers(
    continentLayer: Container,
    atlas: TerraSpriteAtlas,
  ): void {
    const terrainLayer = new Container();
    terrainLayer.zIndex = 5;
    continentLayer.addChild(terrainLayer);
    this.continentTerrainLayer = terrainLayer;

    const propsLayer = new Container();
    propsLayer.zIndex = 9;
    propsLayer.sortableChildren = true;
    continentLayer.addChild(propsLayer);
    this.continentPropsLayer = propsLayer;

    const nodesUnderFogLayer = new Container();
    nodesUnderFogLayer.zIndex = 18;
    nodesUnderFogLayer.sortableChildren = true;
    continentLayer.addChild(nodesUnderFogLayer);
    this.nodesUnderFogLayer = nodesUnderFogLayer;

    if (this.app) {
      const fogSystem = new FogOfWarSystem(this.app.renderer);
      fogSystem.container.zIndex = 22;
      continentLayer.addChild(fogSystem.container);
      this.fogSystem = fogSystem;
    }

    const nodesOverFogLayer = new Container();
    nodesOverFogLayer.zIndex = 24;
    nodesOverFogLayer.sortableChildren = true;
    continentLayer.addChild(nodesOverFogLayer);
    this.nodesOverFogLayer = nodesOverFogLayer;

    const obeliskSystem = new ObeliskSystem(
      atlas.obeliskPillar,
      atlas.obeliskSigil,
      atlas.stardustOrb,
    );
    obeliskSystem.onLeapToNode = (destNode) => {
      const store = useWorldStore.getState();
      store.selectNode(destNode.id);
      this.camera?.flyTo(destNode.x, destNode.y, {
        zoom: 1.24,
        isObeliskLeap: true,
      });
      this.fogSystem?.triggerShockwave(destNode.x, destNode.y, 78, 0x38bdf8);
    };
    continentLayer.addChild(obeliskSystem.container);
    this.obeliskSystem = obeliskSystem;

    // 选址插灯塔 / 新建城市预览层
    const plantPreviewLayer = new Container();
    plantPreviewLayer.zIndex = 27;
    plantPreviewLayer.eventMode = 'none';
    plantPreviewLayer.visible = false;

    const plantPreviewRange = new Graphics();
    const plantPreviewGhost = new Sprite(atlas.nodeBeacon);
    plantPreviewGhost.anchor.set(0.5, 0.62);
    plantPreviewGhost.alpha = 0.82;
    plantPreviewLayer.addChild(plantPreviewRange, plantPreviewGhost);

    continentLayer.addChild(plantPreviewLayer);
    this.plantPreviewLayer = plantPreviewLayer;
    this.plantPreviewRange = plantPreviewRange;
    this.plantPreviewGhost = plantPreviewGhost;
  }

  private setupHomelandSubLayers(
    homelandLayer: Container,
    atlas: TerraSpriteAtlas,
  ): void {
    if (
      !this.app ||
      !this.glowCyanTexture ||
      !this.glowAmberTexture ||
      !this.glowEmeraldTexture
    ) {
      return;
    }
    const homelandSystem = new HomelandSceneSystem(
      this.app.renderer,
      atlas,
      this.glowCyanTexture,
      this.glowAmberTexture,
      this.glowEmeraldTexture,
    );
    homelandLayer.addChild(homelandSystem.container);
    this.homelandSystem = homelandSystem;
  }

  private syncFromStore(state: WorldStoreState, isInitialMount: boolean): void {
    const nextKey = viewKey(state.worldView);
    const viewChanged = nextKey !== this.lastViewKey;
    this.lastViewKey = nextKey;

    if (this.overviewLayer) {
      this.overviewLayer.visible = state.worldView.kind === 'overview';
    }
    if (this.homelandLayer) {
      this.homelandLayer.visible = state.worldView.kind === 'homeland';
    }
    if (this.continentLayer) {
      this.continentLayer.visible = state.worldView.kind === 'continent';
    }

    // 切换视图时的平滑缩放过场（桌面端给右侧羊皮纸面板留出视觉偏置，移动端横竖屏均居中自适应缩放）
    if (viewChanged) {
      const viewW = this.app?.screen.width ?? window.innerWidth;
      const viewH = this.app?.screen.height ?? window.innerHeight;
      const isCompact = viewW < 1024 || viewH < 580;

      if (state.worldView.kind === 'overview') {
        const targetX = isCompact ? -14 : 52;
        const targetY = isCompact ? 0 : 6;
        const fitW = (viewW - 24) / 820;
        const fitH = (viewH - 120) / 420;
        const targetZoom = isCompact
          ? Math.max(0.45, Math.min(0.84, Math.min(fitW, fitH)))
          : 0.96;
        if (isInitialMount) {
          this.camera?.setImmediateCenter(targetX, targetY, targetZoom);
        } else {
          this.camera?.setImmediateCenter(targetX, targetY, targetZoom * 1.18);
          this.camera?.flyTo(targetX, targetY, { zoom: targetZoom, durationSec: 0.58 });
        }
      } else if (state.worldView.kind === 'homeland') {
        this.homelandSystem?.resetFog();
        const targetZoom = isCompact
          ? Math.max(0.54, Math.min(0.84, Math.min(viewW / 560, viewH / 480)))
          : 0.94;
        this.camera?.setImmediateCenter(0, 4, targetZoom * 0.84);
        this.camera?.flyTo(0, 4, { zoom: targetZoom, durationSec: 0.62 });
      } else {
        this.fogSystem?.resetZones();
        this.renderedChunkRangeKey = '';
        const targetX = isCompact ? 0 : 65;
        const targetY = isCompact ? 0 : -4;
        const targetZoom = isCompact
          ? Math.max(0.6, Math.min(0.86, Math.min(viewW / 540, viewH / 460)))
          : 0.9;
        this.camera?.setImmediateCenter(targetX, targetY, targetZoom * 0.78);
        this.camera?.flyTo(targetX, targetY, { zoom: targetZoom, durationSec: 0.68 });
      }
    }

    // 外部飞跃请求（仅在大陆详图下生效，例如石碑跃迁）
    if (
      state.worldView.kind === 'continent' &&
      state.cameraFlyRequest &&
      state.cameraFlyRequest.nonce !== this.lastFlyNonce
    ) {
      this.lastFlyNonce = state.cameraFlyRequest.nonce;
      this.camera?.flyTo(state.cameraFlyRequest.x, state.cameraFlyRequest.y, {
        zoom: state.cameraFlyRequest.zoom ?? 1.22,
        isObeliskLeap: state.cameraFlyRequest.isObeliskLeap ?? false,
      });
      if (state.cameraFlyRequest.isObeliskLeap) {
        this.fogSystem?.triggerShockwave(
          state.cameraFlyRequest.x,
          state.cameraFlyRequest.y,
          78,
          0x38bdf8,
        );
      }
    }

    // 依据当前视图刷新内容
    if (state.worldView.kind === 'overview') {
      this.renderOverviewScene(state);
    } else if (state.worldView.kind === 'homeland') {
      this.homelandSystem?.sync(state);
    } else {
      this.renderContinentScene(state, state.worldView.continentId);
    }
  }

  // ==========================================================================
  // 视图 1：世界星海总览（仅展示中心 Homeland 母港 + 四周独立知识大陆，绝不显示单个灯塔）
  // 所有光晕/光柱均绑定为对应浮岛容器的子节点，随浮岛同步浮动，彻底消除灯光与贴图错位。
  // ==========================================================================

  private renderOverviewScene(state: WorldStoreState): void {
    if (!this.overviewLayer || !this.atlas) {
      return;
    }

    for (const child of this.overviewLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    this.floatingRigs = [];
    this.fogPuffs = [];
    this.pulsingLights = [];

    const atlas = this.atlas;

    // 1. 外围星海柔雾
    if (this.fogPuffTexture) {
      const fogLayer = new Container();
      fogLayer.zIndex = 2;
      this.overviewLayer.addChild(fogLayer);

      const puffSpecs = [
        { x: -375, y: -125, scale: 1.55, alpha: 0.58 },
        { x: -245, y: -205, scale: 1.38, alpha: 0.48 },
        { x: 305, y: -155, scale: 1.48, alpha: 0.52 },
        { x: 215, y: -225, scale: 1.28, alpha: 0.42 },
        { x: -135, y: 185, scale: 1.35, alpha: 0.34 },
        { x: 155, y: 180, scale: 1.35, alpha: 0.34 },
      ];
      puffSpecs.forEach((spec, idx) => {
        const puff = new Sprite(this.fogPuffTexture!);
        puff.anchor.set(0.5);
        puff.position.set(spec.x, spec.y);
        puff.scale.set(spec.scale * 1.25, spec.scale * 0.82);
        puff.alpha = spec.alpha;
        fogLayer.addChild(puff);
        this.fogPuffs.push({
          sprite: puff,
          baseX: spec.x,
          baseY: spec.y,
          driftAmp: 10 + (idx % 3) * 4,
          phase: idx * 1.15,
          speed: 0.22 + (idx % 3) * 0.08,
        });
      });
    }

    // 2. 中央 Homeland 开拓者母港（海湾微光挂在母港容器内部，与浮岛完全同步浮动）
    const homelandRig = this.createOverviewLandmark({
      texture: atlas.homelandIsland,
      x: 0,
      y: 16,
      targetWidth: 405,
      zIndex: 16,
      bobAmp: 2.5,
      bobPhase: 0,
      title: 'Homeland · 开拓者母港',
      subtitle: `已拓区域 ×${state.habitState.islandExpansionCount} · 点击放大建造`,
      accentColor: TERRA_PALETTE.aetherCyan,
      alwaysShowLabel: false,
      attachGlow: (container) => {
        if (this.glowCyanTexture) {
          const coveGlow = new Sprite(this.glowCyanTexture);
          coveGlow.anchor.set(0.5);
          coveGlow.position.set(-44, 42);
          coveGlow.scale.set(1.6, 1.1);
          coveGlow.alpha = 0.38;
          container.addChildAt(coveGlow, 0);
        }
      },
      onClick: () => {
        useWorldStore.getState().enterHomeland();
      },
    });
    this.overviewLayer.addChild(homelandRig.container);
    this.floatingRigs.push(homelandRig);

    // 3. 外围独立知识大陆缩略浮岛（自动防重合排布，确保同类型或多座大陆绝不重叠）
    const activeContinents = state.continents.filter((c) => !c.isDeleted);
    const resolvedPositions = resolveOverviewContinentPositions(activeContinents);
    activeContinents.forEach((continent, idx) => {
      const cNodes = state.nodes.filter(
        (n) => n.continentId === continent.id && !n.isDeleted,
      );
      const litCount = cNodes.filter((n) => n.status === 'lit').length;
      const styleMeta = CIVILIZATION_STYLE_META[continent.civilizationStyle];
      const accent = hexStringToNumber(styleMeta.accentColor, TERRA_PALETTE.amberGold);
      const styleSprites = atlas.civStyles[continent.civilizationStyle];
      const tex = styleSprites.floatingIsland;
      const targetWidth = 236;
      const pos = resolvedPositions.get(continent.id) ?? continent.worldAnchor;

      const rig = this.createOverviewLandmark({
        texture: tex,
        x: pos.x,
        y: pos.y,
        targetWidth,
        zIndex: 12 + idx,
        bobAmp: 3.2,
        bobPhase: 1.1 + idx * 1.7,
        title: continent.name,
        subtitle: `${styleMeta.label} · ${litCount}/${cNodes.length} 已点亮 · 点击进入`,
        accentColor: accent,
        alwaysShowLabel: true,
        attachGlow: (container) => {
          const glowTex =
            continent.civilizationStyle === 'clockwork' ||
            continent.civilizationStyle === 'oriental' ||
            continent.civilizationStyle === 'classical' ||
            continent.civilizationStyle === 'nordic'
              ? this.glowAmberTexture
              : this.glowCyanTexture;
          if (glowTex) {
            const halo = new Sprite(glowTex);
            halo.anchor.set(0.5);
            halo.position.set(0, 6);
            halo.scale.set(1.2, 0.88);
            halo.alpha = 0.36;
            container.addChildAt(halo, 0);
            this.pulsingLights.push(halo);
          }
        },
        onClick: () => {
          useWorldStore.getState().enterContinent(continent.id);
        },
      });
      this.overviewLayer?.addChild(rig.container);
      this.floatingRigs.push(rig);
    });
  }

  private createOverviewLandmark(opts: {
    readonly texture: Texture;
    readonly x: number;
    readonly y: number;
    readonly targetWidth: number;
    readonly zIndex: number;
    readonly bobAmp: number;
    readonly bobPhase: number;
    readonly title: string;
    readonly subtitle: string;
    readonly accentColor: number;
    readonly alwaysShowLabel: boolean;
    readonly attachGlow?: (container: Container) => void;
    readonly onClick: () => void;
  }): FloatingRig {
    const container = new Container();
    container.position.set(opts.x, opts.y);
    container.zIndex = opts.zIndex;

    const sprite = new Sprite(opts.texture);
    sprite.anchor.set(0.5);
    const baseScale = opts.targetWidth / Math.max(opts.texture.width, 1);
    sprite.scale.set(baseScale);
    sprite.eventMode = 'static';
    sprite.cursor = 'pointer';

    const labelOffsetY = (opts.texture.height * baseScale) * 0.45 + 10;
    const plate = createNameplatePill(opts.title, opts.accentColor, false, opts.subtitle);
    plate.position.set(0, labelOffsetY);
    plate.alpha = opts.alwaysShowLabel ? 0.94 : 0;

    sprite.on('pointerover', () => {
      sprite.scale.set(baseScale * 1.045);
      plate.alpha = 1;
      plate.scale.set(1.04);
    });
    sprite.on('pointerout', () => {
      sprite.scale.set(baseScale);
      plate.alpha = opts.alwaysShowLabel ? 0.94 : 0;
      plate.scale.set(1);
    });
    sprite.on('pointertap', (ev) => {
      ev.stopPropagation();
      opts.onClick();
    });

    container.addChild(sprite, plate);
    opts.attachGlow?.(container);

    return {
      container,
      baseY: opts.y,
      phase: opts.bobPhase,
      amp: opts.bobAmp,
    };
  }

  // ==========================================================================
  // 视图 2：大陆内部探索视图（放大进入大陆后，才可放置/点亮灯塔与查阅塔下生态）
  // ==========================================================================

  private renderContinentScene(state: WorldStoreState, continentId: string): void {
    const continent = state.continents.find(
      (c) => c.id === continentId && !c.isDeleted,
    );
    if (!continent || !this.atlas) {
      return;
    }

    this.renderContinentTerrain(continent);

    const continentNodes = state.nodes.filter(
      (n) => n.continentId === continentId && !n.isDeleted,
    );
    const continentNodeIds = new Set(continentNodes.map((n) => n.id));
    const continentObelisks = state.obelisks.filter(
      (o) => !o.isDeleted && (continentNodeIds.has(o.nodeAId) || continentNodeIds.has(o.nodeBId)),
    );

    // 1. 云朵战争迷雾 RenderTexture 覆盖大陆全部未探索区域，仅按当前大陆 lit 节点拨开云雾
    const radiusMult = state.habitState.vitalityStatus === 'hibernating' ? 0.7 : 1.0;
    this.fogSystem?.syncNodes(continentNodes, radiusMult);

    // 2. 渲染当前大陆探索节点（按当前大陆文明风格使用专属纯透明建筑贴图）+ 随机古老遗迹宝箱
    const continentRuins = state.ruins.filter((r) => r.continentId === continentId);
    const styleSprites = this.atlas.civStyles[continent.civilizationStyle];
    this.renderContinentNodes(
      continentNodes,
      continentRuins,
      continent,
      state,
      this.atlas,
    );

    // 3. 渲染当前大陆双生传送石碑星光连线（使用当前文明风格专属传送石碑贴图）
    this.obeliskSystem?.sync(
      continentObelisks,
      continentNodes,
      state.selectedNodeId,
      styleSprites.obelisk,
    );
  }

  /**
   * 渲染无边界多生物群系流式分块地形与分离式群系植被贴图：
   * 除 Homeland 以外的所有大陆均无任何海岸边界限制，随镜头平移缩放无限延展平滑群系地貌。
   */
  private renderContinentTerrain(continent: Continent): void {
    if (!this.continentTerrainLayer || !this.continentPropsLayer) {
      return;
    }

    const continentChanged =
      this.activeContinentRef?.id !== continent.id ||
      this.activeContinentRef?.biomeType !== continent.biomeType;

    if (continentChanged) {
      for (const child of this.continentTerrainLayer.removeChildren()) {
        child.destroy({ children: true });
      }
      for (const child of this.continentPropsLayer.removeChildren()) {
        child.destroy({ children: true });
      }
      this.renderedChunks.clear();
      this.renderedChunkRangeKey = '';
      this.activeContinentRef = continent;
    }

    this.updateBorderlessContinentChunks();
  }

  /**
   * 依据当前相机视口动态加载/卸载无边界大陆地形分块与对应群系植被精灵，确保任意方向无限探索无缝隙。
   */
  private updateBorderlessContinentChunks(): void {
    if (
      !this.continentTerrainLayer ||
      !this.continentPropsLayer ||
      !this.activeContinentRef ||
      !this.atlas ||
      !this.camera
    ) {
      return;
    }

    const bounds = this.camera.getVisibleWorldBounds();
    const minCx = Math.floor((bounds.minX - 240) / CONTINENT_CHUNK_WORLD_SIZE);
    const maxCx = Math.floor((bounds.maxX + 240) / CONTINENT_CHUNK_WORLD_SIZE);
    const minCy = Math.floor((bounds.minY - 240) / CONTINENT_CHUNK_WORLD_SIZE);
    const maxCy = Math.floor((bounds.maxY + 240) / CONTINENT_CHUNK_WORLD_SIZE);

    const rangeKey = `${this.activeContinentRef.id}:${minCx}:${maxCx}:${minCy}:${maxCy}`;
    if (rangeKey === this.renderedChunkRangeKey) {
      return;
    }
    this.renderedChunkRangeKey = rangeKey;

    const neededKeys = new Set<string>();
    const continent = this.activeContinentRef;
    const atlas = this.atlas;

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const key = `${cx}:${cy}`;
        neededKeys.add(key);
        if (this.renderedChunks.has(key)) {
          continue;
        }

        const chunkTex = getOrCreateContinentChunkTexture(continent, cx, cy);
        const terrainSprite = new Sprite(chunkTex);
        terrainSprite.position.set(
          cx * CONTINENT_CHUNK_WORLD_SIZE,
          cy * CONTINENT_CHUNK_WORLD_SIZE,
        );
        terrainSprite.width = CONTINENT_CHUNK_WORLD_SIZE;
        terrainSprite.height = CONTINENT_CHUNK_WORLD_SIZE;
        this.continentTerrainLayer.addChild(terrainSprite);

        const propsGroup = new Container();
        propsGroup.sortableChildren = true;
        const props = getContinentChunkProps(continent, cx, cy);
        for (const prop of props) {
          const variants = atlas.biomePropVariants[prop.biomeType];
          const propTex =
            variants[prop.variantIndex % variants.length] ??
            atlas.biomeProps[prop.biomeType];
          const sz = 36 * prop.scale;

          const wrap = new Container();
          wrap.position.set(prop.x, prop.y);
          wrap.zIndex = Math.round(prop.y);

          const shadow = new Sprite(atlas.contactShadow);
          shadow.anchor.set(0.5);
          shadow.position.set(0, 2);
          shadow.width = sz * 0.85;
          shadow.height = sz * 0.42;
          shadow.alpha = 0.62;

          const sp = new Sprite(propTex);
          sp.anchor.set(0.5, 0.88);
          sp.width = sz;
          sp.height = sz;
          sp.tint = prop.tint;
          if (prop.flipX) {
            sp.scale.x *= -1;
          }

          wrap.addChild(shadow, sp);
          propsGroup.addChild(wrap);
        }
        propsGroup.zIndex = cy;
        this.continentPropsLayer.addChild(propsGroup);

        this.renderedChunks.set(key, {
          terrain: terrainSprite,
          props: propsGroup,
        });
      }
    }

    // 卸载远离视口的分块，保持内存轻盈
    for (const [key, entry] of this.renderedChunks.entries()) {
      if (!neededKeys.has(key)) {
        entry.terrain.destroy();
        entry.props.destroy({ children: true });
        this.renderedChunks.delete(key);
      }
    }
  }

  private renderContinentNodes(
    nodes: readonly WorldNode[],
    ruins: readonly ContinentRuin[],
    continent: Continent,
    state: WorldStoreState,
    atlas: TerraSpriteAtlas,
  ): void {
    if (!this.nodesUnderFogLayer || !this.nodesOverFogLayer) {
      return;
    }

    for (const child of this.nodesUnderFogLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    for (const child of this.nodesOverFogLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    this.cityBountyBubbles = [];

    const litNodes = nodes.filter((n) => n.status === 'lit');
    const radiusMult = state.habitState.vitalityStatus === 'hibernating' ? 0.7 : 1.0;

    // 1. 渲染随机古老遗迹（位于已探索视野内时显露在迷雾上方，可点击开启随机宝箱）
    for (const ruin of ruins) {
      const isExplored = litNodes.some(
        (lit) =>
          Math.hypot(ruin.x - lit.x, ruin.y - lit.y) <= lit.fogRadius * radiusMult,
      );
      const ruinGroup = this.createRuinSprite(ruin, atlas, isExplored);
      if (isExplored) {
        this.nodesOverFogLayer.addChild(ruinGroup);
      } else {
        this.nodesUnderFogLayer.addChild(ruinGroup);
      }
    }

    // 2. 渲染城市、灯塔与奇观：
    //    - 未探索城市（hidden / misty）置于迷雾上方并呈半透明显示，支持随时点击查看赏金任务并唤起专注；
    //    - 已点亮节点以完整色彩显示并附带塔周顿悟微缩建筑与塔下怪兽遗骸。
    for (const node of nodes) {
      if (node.status === 'hidden' && node.nodeType === 'city') {
        const translucentCity = this.createTranslucentUnexploredCity(
          node,
          continent,
          state,
          atlas,
        );
        this.nodesOverFogLayer.addChild(translucentCity);
      } else if (node.status === 'hidden') {
        const hiddenMarker = this.createTranslucentUnexploredCity(
          node,
          continent,
          state,
          atlas,
        );
        this.nodesUnderFogLayer.addChild(hiddenMarker);
      } else {
        const marker = this.createContinentNodeGroup(node, continent, state, atlas);
        this.nodesOverFogLayer.addChild(marker);
      }
    }
  }

  /** 随机古老遗迹精灵：未开启时散发暖金宝箱微光，点击开启宝箱掉落随机宝物 */
  private createRuinSprite(
    ruin: ContinentRuin,
    atlas: TerraSpriteAtlas,
    isExplored: boolean,
  ): Container {
    const group = new Container();
    group.position.set(ruin.x, ruin.y);
    group.zIndex = Math.round(ruin.y);

    const tex = ruin.opened ? atlas.ruinOpened : atlas.ruinChest;
    const sprite = new Sprite(tex);
    sprite.anchor.set(0.5, 0.62);
    const baseSize = ruin.opened ? 64 : 74;
    sprite.width = baseSize;
    sprite.height = baseSize;

    if (!ruin.opened && isExplored && this.glowAmberTexture) {
      const aura = new Sprite(this.glowAmberTexture);
      aura.anchor.set(0.5);
      aura.width = 96;
      aura.height = 96;
      aura.alpha = 0.65;
      group.addChild(aura);
    }

    group.addChild(sprite);

    if (isExplored) {
      const biomeLabel = BIOME_META[ruin.biomeType].label;
      const plate = createNameplatePill(
        ruin.opened ? `${ruin.title}（已开启）` : `✦ ${ruin.title} · 稀有宝箱`,
        ruin.opened ? 0x64748b : TERRA_PALETTE.amberGold,
        !ruin.opened,
        ruin.opened ? biomeLabel : `${biomeLabel} · 消耗 1 顿悟碎片开启`,
      );
      plate.position.set(0, 34);
      plate.alpha = ruin.opened ? 0.72 : 0.96;
      group.addChild(plate);

      if (!ruin.opened) {
        group.eventMode = 'static';
        group.cursor = 'pointer';
        group.on('pointerover', () => {
          sprite.width = baseSize * 1.1;
          sprite.height = baseSize * 1.1;
        });
        group.on('pointerout', () => {
          sprite.width = baseSize;
          sprite.height = baseSize;
        });
        group.on('pointertap', (ev) => {
          ev.stopPropagation();
          this.lastEntityTapAt = performance.now();
          useWorldStore.getState().openContinentRuin(ruin.id);
        });
      }
    } else {
      sprite.alpha = 0.45;
      group.eventMode = 'none';
    }

    return group;
  }

  /**
   * 透过战争迷雾显示为半透明的「未探索城市」：
   * 默认半透明（alpha ≈ 0.52），点击即可查看对应章节赏金任务并直接唤起专注页面。
   */
  private createTranslucentUnexploredCity(
    node: WorldNode,
    continent: Continent,
    state: WorldStoreState,
    atlas: TerraSpriteAtlas,
  ): Container {
    const group = new Container();
    group.position.set(node.x, node.y);
    group.zIndex = Math.round(node.y);
    group.eventMode = 'static';
    group.cursor = state.interactionMode === 'link_obelisk' ? 'crosshair' : 'pointer';

    const isSelected = state.selectedNodeId === node.id;
    const isBeingMoved = state.movingNodeId === node.id;
    if (isBeingMoved) {
      group.alpha = 0.38;
    }

    if (isSelected && this.glowAmberTexture) {
      const aura = new Sprite(this.glowAmberTexture);
      aura.anchor.set(0.5);
      aura.width = 136;
      aura.height = 136;
      aura.alpha = 0.55;
      group.addChild(aura);
    }

    const styleSprites = atlas.civStyles[continent.civilizationStyle];
    const hiddenTex =
      node.nodeType === 'city'
        ? styleSprites.city
        : node.nodeType === 'wonder'
          ? styleSprites.wonder
          : styleSprites.beacon;
    const citySprite = new Sprite(hiddenTex);
    citySprite.anchor.set(0.5, 0.56);
    const baseScale =
      142 / Math.max(hiddenTex.width, hiddenTex.height, 1);
    citySprite.scale.set(baseScale);
    citySprite.tint = 0x9eb4ce;
    // 核心视觉要求：透过战争迷雾显示为半透明
    citySprite.alpha = isSelected ? 0.68 : 0.5;
    group.addChild(citySprite);

    const bountySummary = getCityBountyBubbleSummary(node, state.bounties);

    if (node.nodeType === 'city' && bountySummary.activeCount > 0) {
      const bubble = this.createCityBountyBubble(
        bountySummary.activeCount,
        bountySummary.hasUrgent,
        node.x * 0.03 + node.y * 0.02,
      );
      group.addChild(bubble);
    }

    const plate = createNameplatePill(
      `◇ ${node.title}`,
      bountySummary.hasUrgent ? 0xf87171 : TERRA_PALETTE.amberGold,
      isSelected || bountySummary.hasUrgent,
      bountySummary.hasUrgent
        ? `紧急 · ${bountySummary.urgentCount}/${bountySummary.activeCount} 项赏金待攻坚`
        : bountySummary.activeCount > 0
          ? `未探索 · ${bountySummary.activeCount} 项赏金待攻坚`
          : '未探索 · 点击查看任务',
    );
    plate.position.set(0, 56);
    plate.alpha = isSelected ? 0.96 : 0.76;
    group.addChild(plate);

    group.on('pointerover', () => {
      citySprite.alpha = 0.74;
      plate.alpha = 1;
    });
    group.on('pointerout', () => {
      citySprite.alpha = isSelected ? 0.68 : 0.5;
      plate.alpha = isSelected ? 0.96 : 0.76;
    });
    group.on('pointertap', (ev) => {
      const latest = useWorldStore.getState();
      if (latest.movingNodeId) {
        return;
      }
      ev.stopPropagation();
      this.lastEntityTapAt = performance.now();
      if (latest.interactionMode === 'link_obelisk' && latest.obeliskLinkSourceId) {
        if (latest.obeliskLinkSourceId !== node.id) {
          const sourceNode = latest.nodes.find((n) => n.id === latest.obeliskLinkSourceId);
          if (sourceNode) {
            this.callbacks.onRequestCompleteObeliskLink?.(sourceNode, node);
            return;
          }
        }
      }
      latest.selectNode(node.id);
    });

    return group;
  }

  /**
   * 渲染大陆内单个已显露节点（城市 / 观测灯塔 / 奇观）及其**独立可点击的塔下生态**：
   * - 塔周外圈（半径 76px）：每条 `AhaNote` 渲染一座可点击的手绘顿悟微缩书斋，悬停微光提示，点击弹出该条顿悟全文；
   * - 塔基下方（y = +56px）：每条走神拦截渲染一枚可点击的黑曜石怪兽遗骸，点击弹出该条杂念格挡档案。
   */
  private createContinentNodeGroup(
    node: WorldNode,
    continent: Continent,
    state: WorldStoreState,
    atlas: TerraSpriteAtlas,
  ): Container {
    const group = new Container();
    group.position.set(node.x, node.y);
    group.zIndex = Math.round(node.y);

    const isSelected = state.selectedNodeId === node.id;
    const isBeingMoved = state.movingNodeId === node.id;
    if (isBeingMoved) {
      group.alpha = 0.38;
    }
    const isLinkSource = state.obeliskLinkSourceId === node.id;
    const isLit = node.status === 'lit';
    const inspected = state.inspectedEcology;

    // 1. 柔和视野范围圈与选中氛围光晕
    if (isSelected || isLinkSource) {
      const auraTex =
        node.nodeType === 'city' || node.nodeType === 'wonder'
          ? this.glowAmberTexture
          : this.glowCyanTexture;
      if (auraTex) {
        const aura = new Sprite(auraTex);
        aura.anchor.set(0.5);
        aura.width = 164;
        aura.height = 164;
        aura.alpha = isLinkSource ? 0.92 : 0.72;
        group.addChild(aura);
      }
    }

    if (isSelected || node.status === 'misty') {
      const rangeOutline = new Graphics();
      rangeOutline.circle(0, 0, node.fogRadius).stroke({
        width: 1.2,
        color: node.nodeType === 'city' ? TERRA_PALETTE.amberGold : TERRA_PALETTE.aetherCyan,
        alpha: isSelected ? 0.28 : 0.16,
      });
      group.addChild(rangeOutline);
    }

    // 2. 节点主建筑手绘精灵（严格按当前大陆文明风格选用专属纯透明 PNG）
    const styleSprites = atlas.civStyles[continent.civilizationStyle];
    let mainTexture: Texture;
    let targetMaxDim = 128;
    if (node.nodeType === 'city') {
      mainTexture = styleSprites.city;
      targetMaxDim = 148;
    } else if (node.nodeType === 'wonder') {
      mainTexture = styleSprites.wonder;
      targetMaxDim = 136;
    } else {
      mainTexture = styleSprites.beacon;
      targetMaxDim = 130;
    }

    const mainSprite = new Sprite(mainTexture);
    mainSprite.anchor.set(0.5, 0.56);
    const baseScale = targetMaxDim / Math.max(mainTexture.width, mainTexture.height, 1);
    mainSprite.scale.set(baseScale);
    if (!isLit) {
      mainSprite.tint = 0x8ea4bf;
      mainSprite.alpha = 0.88;
    }
    if (state.movingNodeId === node.id) {
      group.alpha = 0.38;
    }

    mainSprite.eventMode = 'static';
    mainSprite.cursor =
      state.interactionMode === 'link_obelisk' || Boolean(state.movingNodeId)
        ? 'crosshair'
        : 'pointer';
    mainSprite.on('pointerover', () => {
      mainSprite.scale.set(baseScale * 1.06);
    });
    mainSprite.on('pointerout', () => {
      mainSprite.scale.set(baseScale);
    });
    mainSprite.on('pointertap', (ev) => {
      const latest = useWorldStore.getState();
      if (latest.movingNodeId) {
        return;
      }
      ev.stopPropagation();
      this.lastEntityTapAt = performance.now();
      if (latest.interactionMode === 'link_obelisk' && latest.obeliskLinkSourceId) {
        if (latest.obeliskLinkSourceId !== node.id) {
          const sourceNode = latest.nodes.find((n) => n.id === latest.obeliskLinkSourceId);
          if (sourceNode) {
            this.callbacks.onRequestCompleteObeliskLink?.(sourceNode, node);
            return;
          }
        }
      }
      latest.selectNode(node.id);
    });
    group.addChild(mainSprite);

    // 2.5 城邦顶部悬浮赏金气泡框（普通赏金呈暖羊皮纸卷轴徽标；存在已过紧急日期的作业则以炽红脉动「!」特别醒目提示）
    if (node.nodeType === 'city') {
      const bountySummary = getCityBountyBubbleSummary(node, state.bounties);
      if (bountySummary.activeCount > 0) {
        const bubble = this.createCityBountyBubble(
          bountySummary.activeCount,
          bountySummary.hasUrgent,
          node.x * 0.03 + node.y * 0.02,
        );
        bubble.eventMode = 'static';
        bubble.cursor = 'pointer';
        bubble.on('pointertap', (ev) => {
          ev.stopPropagation();
          this.lastEntityTapAt = performance.now();
          useWorldStore.getState().selectNode(node.id);
        });
        group.addChild(bubble);
      }
    }

    // 3. 塔周独立可点击的「顿悟微缩建筑」（干净分布于塔周庭院外圈，绝不压在塔身上）
    const ahaNotes = node.ahaNotes.slice(0, 6);
    ahaNotes.forEach((note, idx) => {
      const spreadAngle =
        ahaNotes.length === 1
          ? -Math.PI * 0.78
          : -Math.PI * 0.92 + (idx / (ahaNotes.length - 1)) * (Math.PI * 0.84);
      const bx = Math.cos(spreadAngle) * 80;
      const by = Math.sin(spreadAngle) * 52 - 6;

      const isThisAhaInspected =
        inspected?.kind === 'aha' &&
        inspected.nodeId === node.id &&
        inspected.noteId === note.id;

      const miniWrap = new Container();
      miniWrap.position.set(bx, by);
      miniWrap.eventMode = 'static';
      miniWrap.cursor = 'pointer';

      if (this.glowAmberTexture) {
        const padGlow = new Sprite(this.glowAmberTexture);
        padGlow.anchor.set(0.5);
        padGlow.width = isThisAhaInspected ? 56 : 40;
        padGlow.height = isThisAhaInspected ? 56 : 40;
        padGlow.alpha = isThisAhaInspected ? 0.95 : 0.45;
        miniWrap.addChild(padGlow);
      }

      const house = new Sprite(atlas.ecoAhaBuilding);
      house.anchor.set(0.5, 0.7);
      house.width = 36;
      house.height = 36;
      miniWrap.addChild(house);

      const hoverHint = createNameplatePill('顿悟建筑 · 点击查阅', TERRA_PALETTE.amberGold, true);
      hoverHint.position.set(0, -34);
      hoverHint.alpha = 0;
      miniWrap.addChild(hoverHint);

      miniWrap.on('pointerover', () => {
        house.width = 43;
        house.height = 43;
        hoverHint.alpha = 1;
      });
      miniWrap.on('pointerout', () => {
        house.width = 36;
        house.height = 36;
        hoverHint.alpha = 0;
      });
      miniWrap.on('pointertap', (ev) => {
        ev.stopPropagation();
        this.lastEntityTapAt = performance.now();
        useWorldStore.getState().inspectEcology({
          kind: 'aha',
          nodeId: node.id,
          noteId: note.id,
        });
      });

      group.addChild(miniWrap);
    });

    // 4. 塔下独立可点击的「元认知格挡怪物遗骸」（整齐陈列于塔基下方战利品带）
    const relicDisplayCount = Math.min(
      Math.max(node.blockedDistractionsCount, node.brainDumps.length),
      5,
    );
    for (let i = 0; i < relicDisplayCount; i += 1) {
      const dump = node.brainDumps[i] ?? null;
      const rx = (i - (relicDisplayCount - 1) / 2) * 30;
      const ry = 56;

      const isThisRelicInspected =
        inspected?.kind === 'distraction' &&
        inspected.nodeId === node.id &&
        inspected.index === i;

      const relicWrap = new Container();
      relicWrap.position.set(rx, ry);
      relicWrap.eventMode = 'static';
      relicWrap.cursor = 'pointer';

      if (this.glowCyanTexture && isThisRelicInspected) {
        const ring = new Sprite(this.glowCyanTexture);
        ring.anchor.set(0.5);
        ring.width = 46;
        ring.height = 46;
        ring.alpha = 0.9;
        relicWrap.addChild(ring);
      }

      const relic = new Sprite(atlas.ecoMonsterRelic);
      relic.anchor.set(0.5, 0.65);
      relic.width = 28;
      relic.height = 28;
      relicWrap.addChild(relic);

      const hoverHint = createNameplatePill('杂念遗骸 · 点击查阅', 0xa78bfa, true);
      hoverHint.position.set(0, -30);
      hoverHint.alpha = 0;
      relicWrap.addChild(hoverHint);

      relicWrap.on('pointerover', () => {
        relic.width = 34;
        relic.height = 34;
        hoverHint.alpha = 1;
      });
      relicWrap.on('pointerout', () => {
        relic.width = 28;
        relic.height = 28;
        hoverHint.alpha = 0;
      });
      relicWrap.on('pointertap', (ev) => {
        ev.stopPropagation();
        this.lastEntityTapAt = performance.now();
        useWorldStore.getState().inspectEcology({
          kind: 'distraction',
          nodeId: node.id,
          dumpId: dump?.id ?? null,
          index: i,
        });
      });

      group.addChild(relicWrap);
    }

    // 5. 带深空磨砂底板的清晰铭牌（置于遗骸带下方，绝不遮挡任何元素）
    const accent =
      node.nodeType === 'city' || node.nodeType === 'wonder'
        ? TERRA_PALETTE.amberGold
        : TERRA_PALETTE.aetherCyan;
    const plate = createNameplatePill(
      node.status === 'misty' ? `✦ ${node.title}（待点亮）` : node.title,
      accent,
      isSelected,
    );
    plate.position.set(0, relicDisplayCount > 0 ? 78 : 54);
    plate.eventMode = 'static';
    plate.cursor = 'pointer';
    plate.on('pointertap', (ev) => {
      ev.stopPropagation();
      this.lastEntityTapAt = performance.now();
      useWorldStore.getState().selectNode(node.id);
    });
    group.addChild(plate);

    return group;
  }

  // ==========================================================================
  // 公共星空背景 & 逐帧动画驱动
  // ==========================================================================

  private buildCosmosBackground(layer: Container, stardustTex: Texture): void {
    if (!this.app) {
      return;
    }
    const w = Math.max(this.app.screen.width, 1440);
    const h = Math.max(this.app.screen.height, 900);

    if (this.nebulaTexture) {
      const nebulaSpecs = [
        { x: w * 0.72, y: h * 0.78, scaleX: 1.7, scaleY: 1.1, alpha: 0.9, tint: 0x38bdf8 },
        { x: w * 0.56, y: h * 0.62, scaleX: 1.4, scaleY: 0.95, alpha: 0.7, tint: 0x6366f1 },
        { x: w * 0.22, y: h * 0.34, scaleX: 1.3, scaleY: 0.9, alpha: 0.55, tint: 0x1e3a5f },
        { x: w * 0.84, y: h * 0.25, scaleX: 1.1, scaleY: 0.8, alpha: 0.5, tint: 0x0ea5e9 },
      ];
      for (const spec of nebulaSpecs) {
        const s = new Sprite(this.nebulaTexture);
        s.anchor.set(0.5);
        s.position.set(spec.x, spec.y);
        s.scale.set(spec.scaleX, spec.scaleY);
        s.alpha = spec.alpha;
        s.tint = spec.tint;
        layer.addChild(s);
      }
    }

    this.stars = [];
    for (let i = 0; i < 200; i += 1) {
      const seed = (i * 9301 + 49297) % 233280;
      const rx = ((seed * 17) % 10000) / 10000;
      const ry = ((seed * 31 + i * 79) % 10000) / 10000;
      const size = i % 19 === 0 ? 10 : i % 7 === 0 ? 6.5 : 4;
      const baseAlpha = i % 11 === 0 ? 0.9 : 0.32 + (i % 5) * 0.12;

      const star = new Sprite(stardustTex);
      star.anchor.set(0.5);
      star.width = size;
      star.height = size;
      star.tint = i % 13 === 0 ? 0xbae6fd : i % 17 === 0 ? 0xfde68a : 0xf4efe6;
      star.position.set(rx * w, ry * h);
      star.alpha = baseAlpha;
      layer.addChild(star);

      this.stars.push({
        sprite: star,
        baseAlpha,
        phase: (i * 0.73) % (Math.PI * 2),
        speed: 0.6 + (i % 5) * 0.35,
      });
    }
  }

  private animateFrame(dt: number): void {
    this.elapsedTime += dt;

    for (const star of this.stars) {
      const wave = 0.72 + 0.28 * Math.sin(this.elapsedTime * star.speed + star.phase);
      star.sprite.alpha = star.baseAlpha * wave;
    }

    const state = useWorldStore.getState();

    if (state.worldView.kind === 'overview') {
      for (const puff of this.fogPuffs) {
        puff.sprite.x =
          puff.baseX + Math.sin(this.elapsedTime * puff.speed + puff.phase) * puff.driftAmp;
        puff.sprite.y =
          puff.baseY +
          Math.cos(this.elapsedTime * puff.speed * 0.7 + puff.phase) * (puff.driftAmp * 0.35);
      }
      for (const rig of this.floatingRigs) {
        rig.container.y =
          rig.baseY + Math.sin(this.elapsedTime * 1.1 + rig.phase) * rig.amp;
      }
      const pulse = 0.8 + 0.2 * Math.sin(this.elapsedTime * 2.1);
      for (const light of this.pulsingLights) {
        light.alpha = 0.68 * pulse;
      }
    }

    this.camera?.update(dt);

    if (state.worldView.kind === 'homeland') {
      this.homelandSystem?.update(dt);
      this.homelandSystem?.updateCursorPreview(
        this.cursorWorldX,
        this.cursorWorldY,
        state,
      );
    } else if (state.worldView.kind === 'continent') {
      this.updateBorderlessContinentChunks();
      if (this.camera) {
        const b = this.camera.getVisibleWorldBounds();
        this.fogSystem?.syncCameraCenter((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5);
      }
      this.fogSystem?.update(dt);
      this.obeliskSystem?.update(dt);
      for (const bubble of this.cityBountyBubbles) {
        bubble.container.y =
          bubble.baseY + Math.sin(this.elapsedTime * 2.6 + bubble.phase) * 3.2;
        if (bubble.urgentRing) {
          const wave = 0.5 + 0.5 * Math.sin(this.elapsedTime * 5.2 + bubble.phase);
          bubble.urgentRing.scale.set(0.96 + wave * 0.22);
          bubble.urgentRing.alpha = 0.25 + (1 - wave) * 0.65;
        }
      }
      this.renderContinentCursorPreviews(state);
    }
  }

  /**
   * 城市顶部赏金任务气泡框：
   * - 普通待办赏金：暖羊皮纸气泡 + 手绘卷轴小图标（多项时附带数量徽标）；
   * - 存在已过紧急日期的紧急赏金：炽红告警气泡 + 脉动红光圈 + 醒目「!」角标。
   */
  private createCityBountyBubble(
    activeCount: number,
    hasUrgent: boolean,
    phase: number,
  ): Container {
    const bubble = new Container();
    const baseY = -88;
    bubble.position.set(0, baseY);

    const hasCountText = activeCount > 1;
    const w = hasUrgent
      ? hasCountText
        ? 60
        : 48
      : hasCountText
        ? 52
        : 38;
    const h = 28;
    const halfW = w / 2;

    let urgentRing: Graphics | null = null;
    if (hasUrgent) {
      urgentRing = new Graphics();
      urgentRing
        .roundRect(-halfW - 4, -h - 4, w + 8, h + 8, 15)
        .stroke({ width: 2.2, color: 0xf87171, alpha: 0.85 });
      bubble.addChild(urgentRing);
    }

    // 气泡主体 + 底部指向三角尾翼
    const bg = new Graphics();
    bg.roundRect(-halfW, -h + 2, w, h, 12).fill({ color: 0x050812, alpha: 0.42 });
    bg.roundRect(-halfW, -h, w, h, 12)
      .fill({ color: hasUrgent ? 0x7f1d1d : 0xfdf3d7, alpha: 0.96 })
      .stroke({
        width: hasUrgent ? 2.1 : 1.7,
        color: hasUrgent ? 0xf87171 : 0xd97706,
        alpha: 0.98,
      });
    bg.moveTo(-5, 0)
      .lineTo(0, 6.5)
      .lineTo(5, 0)
      .closePath()
      .fill({ color: hasUrgent ? 0x7f1d1d : 0xfdf3d7, alpha: 0.96 });
    bg.moveTo(-5, 0)
      .lineTo(0, 6.5)
      .lineTo(5, 0)
      .stroke({
        width: hasUrgent ? 1.9 : 1.5,
        color: hasUrgent ? 0xf87171 : 0xd97706,
        alpha: 0.98,
      });
    bubble.addChild(bg);

    // 内部手绘赏金卷轴小图标
    const iconCenterX = hasCountText || hasUrgent ? -halfW + 14 : 0;
    const iconCenterY = -h / 2;
    const scrollIcon = new Graphics();
    // 卷轴纸面
    scrollIcon
      .roundRect(iconCenterX - 6.5, iconCenterY - 7, 13, 14, 2.5)
      .fill({ color: hasUrgent ? 0xfef2f2 : 0xf5deb3, alpha: 1 })
      .stroke({
        width: 1.3,
        color: hasUrgent ? 0xfca5a5 : 0x78350f,
        alpha: 0.95,
      });
    // 上下卷轴木轴
    scrollIcon
      .roundRect(iconCenterX - 8, iconCenterY - 8.5, 16, 3, 1.5)
      .fill({ color: hasUrgent ? 0xfbbf24 : 0xb45309, alpha: 1 });
    scrollIcon
      .roundRect(iconCenterX - 8, iconCenterY + 5.5, 16, 3, 1.5)
      .fill({ color: hasUrgent ? 0xfbbf24 : 0xb45309, alpha: 1 });
    // 卷轴文字横线与火漆印
    scrollIcon
      .moveTo(iconCenterX - 3.5, iconCenterY - 2)
      .lineTo(iconCenterX + 3.5, iconCenterY - 2)
      .moveTo(iconCenterX - 3.5, iconCenterY + 1)
      .lineTo(iconCenterX + 2, iconCenterY + 1)
      .stroke({ width: 1.2, color: hasUrgent ? 0x991b1b : 0x78350f, alpha: 0.9 });
    scrollIcon
      .circle(iconCenterX + 2.8, iconCenterY + 3.2, 2.1)
      .fill({ color: hasUrgent ? 0xef4444 : 0xd97706, alpha: 1 });
    bubble.addChild(scrollIcon);

    if (hasUrgent) {
      // 紧急「!」红色圆标
      const alertX = hasCountText ? 2 : halfW - 12;
      const alertG = new Graphics();
      alertG
        .circle(alertX, iconCenterY, 7.2)
        .fill({ color: 0xef4444, alpha: 1 })
        .stroke({ width: 1.2, color: 0xfef2f2, alpha: 0.95 });
      bubble.addChild(alertG);

      const bang = new Text({
        text: '!',
        style: new TextStyle({
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: 11,
          fontWeight: '800',
          fill: 0xffffff,
        }),
      });
      bang.anchor.set(0.5);
      bang.position.set(alertX, iconCenterY - 0.5);
      bubble.addChild(bang);
    }

    if (hasCountText) {
      const countText = new Text({
        text: `${activeCount}`,
        style: new TextStyle({
          fontFamily: 'ui-monospace, SFMono-Regular, monospace',
          fontSize: 11,
          fontWeight: '700',
          fill: hasUrgent ? 0xfef2f2 : 0x78350f,
        }),
      });
      countText.anchor.set(0.5);
      countText.position.set(halfW - 11, iconCenterY);
      bubble.addChild(countText);
    }

    this.cityBountyBubbles.push({
      container: bubble,
      baseY,
      phase,
      urgentRing,
    });

    return bubble;
  }

  private renderContinentCursorPreviews(state: WorldStoreState): void {
    if (
      this.plantPreviewLayer &&
      this.plantPreviewRange &&
      this.plantPreviewGhost &&
      this.atlas
    ) {
      const movingNode = state.movingNodeId
        ? state.nodes.find((n) => n.id === state.movingNodeId && !n.isDeleted) ?? null
        : null;

      if (movingNode) {
        const isCity = movingNode.nodeType === 'city';
        const isWonder = movingNode.nodeType === 'wonder';
        const mult = state.habitState.vitalityStatus === 'hibernating' ? 0.7 : 1.0;
        const radius = Math.round(movingNode.fogRadius * mult);
        const activeStyleSprites = this.activeContinentRef
          ? this.atlas.civStyles[this.activeContinentRef.civilizationStyle]
          : this.atlas.civStyles.clockwork;
        const tex = isCity
          ? activeStyleSprites.city
          : isWonder
            ? activeStyleSprites.wonder
            : activeStyleSprites.beacon;
        const color = isCity
          ? TERRA_PALETTE.amberGold
          : isWonder
            ? 0xc084fc
            : TERRA_PALETTE.aetherCyan;

        this.plantPreviewGhost.texture = tex;
        const s = (isCity ? 132 : 112) / Math.max(tex.width, tex.height, 1);
        this.plantPreviewGhost.scale.set(s);

        this.plantPreviewLayer.visible = true;
        this.plantPreviewLayer.position.set(this.cursorWorldX, this.cursorWorldY);

        this.plantPreviewRange.clear();
        this.plantPreviewRange
          .circle(0, 0, radius)
          .fill({ color, alpha: 0.11 })
          .stroke({ width: 1.8, color, alpha: 0.8 });
      } else if (
        state.interactionMode === 'plant_beacon' ||
        state.interactionMode === 'plant_city' ||
        state.interactionMode === 'plant_wonder'
      ) {
        const isCity = state.interactionMode === 'plant_city';
        const isWonder = state.interactionMode === 'plant_wonder';
        const mult = state.habitState.vitalityStatus === 'hibernating' ? 0.7 : 1.0;
        const radius = Math.round(state.beaconDraftRadius * mult);
        const activeStyleSprites = this.activeContinentRef
          ? this.atlas.civStyles[this.activeContinentRef.civilizationStyle]
          : this.atlas.civStyles.clockwork;
        const tex = isCity
          ? activeStyleSprites.city
          : isWonder
            ? activeStyleSprites.wonder
            : activeStyleSprites.beacon;
        const color = isCity
          ? TERRA_PALETTE.amberGold
          : isWonder
            ? 0xc084fc
            : TERRA_PALETTE.aetherCyan;

        this.plantPreviewGhost.texture = tex;
        const s = (isCity ? 132 : 112) / Math.max(tex.width, tex.height, 1);
        this.plantPreviewGhost.scale.set(s);

        this.plantPreviewLayer.visible = true;
        this.plantPreviewLayer.position.set(this.cursorWorldX, this.cursorWorldY);

        this.plantPreviewRange.clear();
        this.plantPreviewRange
          .circle(0, 0, radius)
          .fill({ color, alpha: 0.09 })
          .stroke({ width: 1.6, color, alpha: 0.72 });
      } else {
        this.plantPreviewLayer.visible = false;
      }
    }

    if (this.obeliskSystem) {
      if (state.interactionMode === 'link_obelisk' && state.obeliskLinkSourceId) {
        const source =
          state.nodes.find((n) => n.id === state.obeliskLinkSourceId && !n.isDeleted) ?? null;
        this.obeliskSystem.renderLinkPreview(source, this.cursorWorldX, this.cursorWorldY);
      } else {
        this.obeliskSystem.renderLinkPreview(null, 0, 0);
      }
    }
  }

  private handleResize(): void {
    if (!this.app) {
      return;
    }
    this.app.resize();
  }
}
