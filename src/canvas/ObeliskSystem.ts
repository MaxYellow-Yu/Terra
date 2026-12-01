import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import type { TeleportObelisk, WorldNode } from '@/types/world';
import { TERRA_PALETTE } from './palette';

interface AnimatedObeliskLink {
  readonly obelisk: TeleportObelisk;
  readonly nodeA: WorldNode;
  readonly nodeB: WorldNode;
  readonly ax: number;
  readonly ay: number;
  readonly cx: number;
  readonly cy: number;
  readonly bx: number;
  readonly by: number;
  readonly orbs: readonly {
    readonly sprite: Sprite;
    readonly offset: number;
    readonly direction: 1 | -1;
    readonly speed: number;
  }[];
}

function evalQuadBezier(
  ax: number,
  ay: number,
  cx: number,
  cy: number,
  bx: number,
  by: number,
  t: number,
): { x: number; y: number } {
  const inv = 1 - t;
  return {
    x: inv * inv * ax + 2 * inv * t * cx + t * t * bx,
    y: inv * inv * ay + 2 * inv * t * cy + t * t * by,
  };
}

/**
 * 双生传送石碑渲染与星光粒子流系统（全手绘精灵版）
 *
 * - 两端使用手绘符文尖碑精灵 `obelisk-pillar.svg`，弧线中点使用手绘星象罗盘徽章 `obelisk-sigil.svg`；
 * - 沿二次贝塞尔星光弧线驱动柔和发光星尘精灵双向流动；
 * - 点击石碑或星象徽章触发镜头平滑飞跃至对端节点。
 */
export class ObeliskSystem {
  public readonly container: Container;

  private pillarTexture: Texture;
  private readonly sigilTexture: Texture;
  private readonly stardustTexture: Texture;

  private readonly arcLayer: Graphics;
  private readonly particleLayer: Container;
  private readonly interactiveLayer: Container;
  private readonly previewLayer: Graphics;
  private readonly previewCursorSprite: Sprite;

  private links: AnimatedObeliskLink[] = [];
  private elapsedSec = 0;

  public onLeapToNode?: (targetNode: WorldNode) => void;

  constructor(
    pillarTexture: Texture,
    sigilTexture: Texture,
    stardustTexture: Texture,
  ) {
    this.pillarTexture = pillarTexture;
    this.sigilTexture = sigilTexture;
    this.stardustTexture = stardustTexture;

    this.container = new Container();
    this.container.zIndex = 25;

    this.arcLayer = new Graphics();
    this.arcLayer.eventMode = 'none';
    this.container.addChild(this.arcLayer);

    this.particleLayer = new Container();
    this.particleLayer.eventMode = 'none';
    this.container.addChild(this.particleLayer);

    this.previewLayer = new Graphics();
    this.previewLayer.eventMode = 'none';
    this.container.addChild(this.previewLayer);

    this.previewCursorSprite = new Sprite(this.sigilTexture);
    this.previewCursorSprite.anchor.set(0.5);
    this.previewCursorSprite.width = 24;
    this.previewCursorSprite.height = 24;
    this.previewCursorSprite.visible = false;
    this.previewCursorSprite.eventMode = 'none';
    this.container.addChild(this.previewCursorSprite);

    this.interactiveLayer = new Container();
    this.container.addChild(this.interactiveLayer);
  }

  public sync(
    obelisks: readonly TeleportObelisk[],
    nodes: readonly WorldNode[],
    selectedNodeId: string | null,
    pillarTextureOverride?: Texture,
  ): void {
    if (pillarTextureOverride) {
      this.pillarTexture = pillarTextureOverride;
    }
    const nodeMap = new Map<string, WorldNode>(
      nodes.filter((n) => !n.isDeleted).map((n) => [n.id, n]),
    );

    for (const child of this.interactiveLayer.removeChildren()) {
      child.destroy({ children: true });
    }
    for (const child of this.particleLayer.removeChildren()) {
      child.destroy({ children: true });
    }

    this.arcLayer.clear();
    this.links = [];

    for (const obelisk of obelisks) {
      if (obelisk.isDeleted) {
        continue;
      }
      const nodeA = nodeMap.get(obelisk.nodeAId);
      const nodeB = nodeMap.get(obelisk.nodeBId);
      if (!nodeA || !nodeB) {
        continue;
      }

      const ax = nodeA.x + 42;
      const ay = nodeA.y - 26;
      const bx = nodeB.x - 42;
      const by = nodeB.y - 26;

      const midX = (ax + bx) * 0.5;
      const midY = (ay + by) * 0.5;
      const dx = bx - ax;
      const dy = by - ay;
      const dist = Math.max(Math.hypot(dx, dy), 1);
      const archLift = Math.min(105, dist * 0.24);
      // 始终向画布上方拱起星光弧线，避开节点下方的铭牌与塔下遗骸区
      let nx = -dy / dist;
      let ny = dx / dist;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      const cx = midX + nx * archLift;
      const cy = midY + ny * archLift;

      const isHighlighted =
        selectedNodeId === nodeA.id || selectedNodeId === nodeB.id;

      // 三层柔和星光连线
      this.arcLayer
        .moveTo(ax, ay)
        .quadraticCurveTo(cx, cy, bx, by)
        .stroke({
          width: isHighlighted ? 7 : 5,
          color: TERRA_PALETTE.aetherCyan,
          alpha: isHighlighted ? 0.22 : 0.12,
        });

      this.arcLayer
        .moveTo(ax, ay)
        .quadraticCurveTo(cx, cy, bx, by)
        .stroke({
          width: isHighlighted ? 2.4 : 1.7,
          color: 0x7dd3fc,
          alpha: isHighlighted ? 0.85 : 0.58,
        });

      this.arcLayer
        .moveTo(ax, ay)
        .quadraticCurveTo(cx, cy, bx, by)
        .stroke({
          width: 0.9,
          color: 0xe0f2fe,
          alpha: isHighlighted ? 0.9 : 0.45,
        });

      // 两端手绘双生符文尖碑精灵
      const pillarA = this.createObeliskPillarSprite(ax, ay, () => {
        this.onLeapToNode?.(nodeB);
      });
      const pillarB = this.createObeliskPillarSprite(bx, by, () => {
        this.onLeapToNode?.(nodeA);
      });
      this.interactiveLayer.addChild(pillarA, pillarB);

      // 中点手绘星象罗盘跃迁徽章
      const midPoint = evalQuadBezier(ax, ay, cx, cy, bx, by, 0.5);
      const midRune = this.createMidSigilSprite(midPoint.x, midPoint.y, () => {
        const dest = selectedNodeId === nodeA.id ? nodeB : nodeA;
        this.onLeapToNode?.(dest);
      });
      this.interactiveLayer.addChild(midRune);

      // 创建 6 颗柔和发光星尘流动粒子精灵
      const offsets = [0, 0.16, 0.33, 0.5, 0.67, 0.84];
      const orbs = offsets.map((offset, idx) => {
        const orb = new Sprite(this.stardustTexture);
        orb.anchor.set(0.5);
        const sz = idx % 2 === 0 ? 15 : 11;
        orb.width = sz;
        orb.height = sz;
        this.particleLayer.addChild(orb);
        return {
          sprite: orb,
          offset,
          direction: (idx % 2 === 0 ? 1 : -1) as 1 | -1,
          speed: 0.24 + (idx % 3) * 0.04,
        };
      });

      this.links.push({
        obelisk,
        nodeA,
        nodeB,
        ax,
        ay,
        cx,
        cy,
        bx,
        by,
        orbs,
      });
    }
  }

  public renderLinkPreview(
    sourceNode: WorldNode | null,
    cursorWorldX: number,
    cursorWorldY: number,
  ): void {
    this.previewLayer.clear();
    if (!sourceNode) {
      this.previewCursorSprite.visible = false;
      return;
    }

    const ax = sourceNode.x;
    const ay = sourceNode.y;
    const cx = (ax + cursorWorldX) * 0.5;
    const cy = (ay + cursorWorldY) * 0.5 - 55;

    this.previewLayer
      .moveTo(ax, ay)
      .quadraticCurveTo(cx, cy, cursorWorldX, cursorWorldY)
      .stroke({ width: 2.2, color: 0x38bdf8, alpha: 0.72 });

    this.previewCursorSprite.visible = true;
    this.previewCursorSprite.position.set(cursorWorldX, cursorWorldY);
    this.previewCursorSprite.rotation = this.elapsedSec * 1.4;
  }

  public update(dtSec: number): void {
    this.elapsedSec += dtSec;

    for (const link of this.links) {
      for (const orb of link.orbs) {
        const raw = (this.elapsedSec * orb.speed * orb.direction + orb.offset) % 1;
        const t = raw < 0 ? raw + 1 : raw;
        const pt = evalQuadBezier(
          link.ax,
          link.ay,
          link.cx,
          link.cy,
          link.bx,
          link.by,
          t,
        );
        orb.sprite.position.set(pt.x, pt.y);
        orb.sprite.alpha = Math.sin(t * Math.PI) * 0.96;
      }
    }
  }

  private createObeliskPillarSprite(
    x: number,
    y: number,
    onClick: () => void,
  ): Sprite {
    const sprite = new Sprite(this.pillarTexture);
    sprite.anchor.set(0.5, 0.72);
    sprite.position.set(x, y);
    const baseScale = 58 / Math.max(this.pillarTexture.width, this.pillarTexture.height, 1);
    sprite.scale.set(baseScale);
    sprite.eventMode = 'static';
    sprite.cursor = 'pointer';

    sprite.on('pointerover', () => {
      sprite.scale.set(baseScale * 1.16);
    });
    sprite.on('pointerout', () => {
      sprite.scale.set(baseScale);
    });
    sprite.on('pointertap', (ev) => {
      ev.stopPropagation();
      onClick();
    });

    return sprite;
  }

  private createMidSigilSprite(
    x: number,
    y: number,
    onClick: () => void,
  ): Sprite {
    const sprite = new Sprite(this.sigilTexture);
    sprite.anchor.set(0.5);
    sprite.position.set(x, y);
    sprite.width = 28;
    sprite.height = 28;
    sprite.eventMode = 'static';
    sprite.cursor = 'pointer';

    sprite.on('pointerover', () => {
      sprite.width = 34;
      sprite.height = 34;
    });
    sprite.on('pointerout', () => {
      sprite.width = 28;
      sprite.height = 28;
    });
    sprite.on('pointertap', (ev) => {
      ev.stopPropagation();
      onClick();
    });

    return sprite;
  }

  public destroy(): void {
    this.container.destroy({ children: true });
  }
}
