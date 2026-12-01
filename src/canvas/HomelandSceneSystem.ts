import {
  Container,
  Graphics,
  Sprite,
  type Renderer,
  type Texture,
} from 'pixi.js';
import {
  canAffordCost,
  getBlueprintDef,
  getBuildingVisualScale,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import type { WorldStoreState } from '@/store/useWorldStore';
import type { HomelandBuilding, HomelandLink } from '@/types/world';
import {
  buildExplicitConnections,
  getBuildingWorldPosition,
  pointToSegmentDist,
  validateHomelandLinkClearance,
} from './autoTile';
import {
  getHomelandExpansionZones,
  getHomelandFloraProps,
  getOrCreateHomelandTerrainTexture,
  HOMELAND_TERRAIN_WORLD_H,
  HOMELAND_TERRAIN_WORLD_W,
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
  private readonly burstLayer: Container;

  private floraSprites: Container[] = [];
  private dynamicEntities: Container[] = [];
  private burstMotes: BurstMote[] = [];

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
    this.previewLayer.addChild(this.previewRange, this.previewLinks, this.previewGhost);
    this.container.addChild(this.previewLayer);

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
      this.floraSprites.push(wrap);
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

    for (const floraWrap of this.floraSprites) {
      const fx = floraWrap.x;
      const fy = floraWrap.y;
      const blockedByNode = buildingFootprints.some(
        (p) => Math.hypot(p.x - fx, p.y - fy) < p.clearRadius,
      );
      const blockedBySeg =
        !blockedByNode &&
        allSegments.some(
          (e) =>
            pointToSegmentDist(fx, fy - 5, e.ax, e.ay, e.bx, e.by) < 24,
        );
      floraWrap.visible = !(blockedByNode || blockedBySeg);
      floraWrap.alpha = state.isNightMode ? 0.92 : 1.0;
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

    // 3. 探索模式：按前端到后端顺序精确命中建筑 -> 连接段 -> 空白处取消选中
    const homelandBuildings = state.buildings
      .filter((b) => !b.isDeleted && b.locationId === 'homeland')
      .map((b) => ({ b, pos: getBuildingWorldPosition(b) }))
      .sort((a, c) => c.pos.y - a.pos.y);

    // 3a. 优先命中建筑/城墙塔/道路节点（前排优先）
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
        state.selectBuilding(b.id);
        return;
      }
    }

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

    // 3c. 点击空白处 -> 取消选中建筑或连接段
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
    const affordable = movingBuilding
      ? true
      : def
        ? canAffordCost(state.habitState.resources, def.cost)
        : true;

    const homelandBuildings = state.buildings.filter(
      (b) =>
        !b.isDeleted &&
        b.locationId === 'homeland' &&
        b.id !== movingBuilding?.id,
    );
    const unlockedZones = getHomelandExpansionZones(
      state.habitState.islandExpansionCount,
    );
    const inUnlockedFog =
      unlockedZones.some(
        (z) => Math.hypot(cursorWorldX - z.x, cursorWorldY - z.y) <= z.radius * 0.96,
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
        ? chainClear
        : affordable &&
          inUnlockedFog &&
          sample.elevation >= minElev &&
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
      this.previewLinks
        .moveTo(0, 0)
        .lineTo(
          anchorPos.x - previewTargetPos.x,
          anchorPos.y - previewTargetPos.y,
        )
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

      if (layers > 1 && stackSpec) {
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
        group.addChild(sprite);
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

    // 2. 探索者帆船（停泊/扬帆于西南避风港湾，不显示底部文字）
    const wakeWrap = new Container();
    wakeWrap.zIndex = -999;
    const wake = new Graphics();
    wakeWrap.addChild(wake);
    this.entitiesLayer.addChild(wakeWrap);
    this.dynamicEntities.push(wakeWrap);
    this.shipWakeGraphics = wake;

    const ship = new Container();
    ship.position.set(-168, 96);
    ship.zIndex = Math.round(96);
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

  private updateExplorerShip(dtSec: number): void {
    if (!this.shipContainer) {
      return;
    }
    const fleetStatus = useWorldStore.getState().habitState.fleetStatus;
    const dockX = -168;
    const dockY = 96;
    const waveBob = Math.sin(this.elapsedSec * 2.1) * 3.5;

    this.shipWakeGraphics?.clear();

    if (fleetStatus === 'sailing') {
      this.shipPhaseProgress = Math.min(1, this.shipPhaseProgress + dtSec * 0.25);
    } else {
      this.shipPhaseProgress = Math.max(0, this.shipPhaseProgress - dtSec * 0.6);
    }

    const sx = dockX - this.shipPhaseProgress * 120;
    const sy = dockY + this.shipPhaseProgress * 70 + waveBob;
    this.shipContainer.position.set(sx, sy);
    this.shipContainer.zIndex = Math.round(sy);

    if (fleetStatus === 'sailing') {
      this.shipWakeGraphics
        ?.moveTo(dockX, dockY + 10)
        .lineTo(sx + 16, sy + 8)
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
