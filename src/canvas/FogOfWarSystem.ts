import {
  Container,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
  type Renderer,
} from 'pixi.js';
import type { WorldNode } from '@/types/world';

/** 战争迷雾在世界坐标系中的覆盖范围（足够覆盖无边界探索视口） */
const FOG_WORLD_W = 4800;
const FOG_WORLD_H = 3400;
/** 离屏云海遮罩缩放比（0.28x = 1344x952，云朵体积细腻且 GPU 重绘仅需数毫秒） */
const FOG_TEX_SCALE = 0.28;
const FOG_CANVAS_W = Math.round(FOG_WORLD_W * FOG_TEX_SCALE);
const FOG_CANVAS_H = Math.round(FOG_WORLD_H * FOG_TEX_SCALE);

export interface FogClearTarget {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly strength?: number;
  readonly color?: number;
}

interface AnimatedClearZone {
  x: number;
  y: number;
  currentRadius: number;
  targetRadius: number;
  strength: number; // 1.0 = lit 完全驱散, 0.36..0.68 = misty 朦胧探明
}

interface ShockwaveRing {
  readonly x: number;
  readonly y: number;
  readonly maxRadius: number;
  readonly color: number;
  elapsed: number;
  readonly duration: number;
}

function seededRand(i: number, salt: number): number {
  let n = Math.imul(i + 1, 374761393) + Math.imul(salt + 1, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * 预烘焙一层富含体积感、明暗层次与月光云冠的积云战争迷雾底图，
 * 避免每帧重新生成海量云团，确保缩放与开图动画维持 60fps 流畅度。
 */
function buildVolumetricCloudCanopyCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = FOG_CANVAS_W;
  canvas.height = FOG_CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return canvas;
  }

  // 1. 深空暮蓝云海基底（遮蔽未探索区域，但保留柔和天空云雾色温而非死黑矩形）
  ctx.fillStyle = 'rgba(13, 21, 39, 0.90)';
  ctx.fillRect(0, 0, FOG_CANVAS_W, FOG_CANVAS_H);

  // 2. 下层厚重暗云团（积云底部阴影面）
  for (let i = 0; i < 240; i += 1) {
    const cx = seededRand(i, 11) * FOG_CANVAS_W;
    const cy = seededRand(i, 23) * FOG_CANVAS_H;
    const rad = 42 + seededRand(i, 37) * 70;

    const grad = ctx.createRadialGradient(cx, cy + rad * 0.14, rad * 0.08, cx, cy, rad);
    grad.addColorStop(0, 'rgba(20, 34, 62, 0.82)');
    grad.addColorStop(0.55, 'rgba(15, 25, 48, 0.52)');
    grad.addColorStop(1, 'rgba(13, 21, 39, 0)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. 中层棉絮云朵团簇（四连球状云团拼出清晰蓬松云朵轮廓）
  for (let i = 0; i < 280; i += 1) {
    const bx = seededRand(i, 53) * FOG_CANVAS_W;
    const by = seededRand(i, 67) * FOG_CANVAS_H;
    const baseR = 24 + seededRand(i, 83) * 42;

    const puffs = [
      { ox: 0, oy: 0, r: baseR },
      { ox: -baseR * 0.6, oy: baseR * 0.18, r: baseR * 0.78 },
      { ox: baseR * 0.58, oy: baseR * 0.16, r: baseR * 0.76 },
      { ox: -baseR * 0.22, oy: -baseR * 0.36, r: baseR * 0.72 },
    ];

    for (const puff of puffs) {
      const px = bx + puff.ox;
      const py = by + puff.oy;
      const grad = ctx.createRadialGradient(
        px - puff.r * 0.2,
        py - puff.r * 0.24,
        puff.r * 0.08,
        px,
        py,
        puff.r,
      );
      grad.addColorStop(0, 'rgba(92, 124, 174, 0.56)');
      grad.addColorStop(0.52, 'rgba(54, 80, 126, 0.34)');
      grad.addColorStop(1, 'rgba(24, 38, 66, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, puff.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. 顶层月光银边云冠（柔和冷银/羊皮微白云顶高光，呈现清晰翻涌云海质感）
  for (let i = 0; i < 220; i += 1) {
    const cx = seededRand(i, 101) * FOG_CANVAS_W;
    const cy = seededRand(i, 127) * FOG_CANVAS_H;
    const rad = 18 + seededRand(i, 149) * 34;

    const grad = ctx.createRadialGradient(
      cx - rad * 0.22,
      cy - rad * 0.24,
      2,
      cx,
      cy,
      rad,
    );
    grad.addColorStop(0, 'rgba(226, 238, 252, 0.32)');
    grad.addColorStop(0.45, 'rgba(148, 180, 222, 0.18)');
    grad.addColorStop(1, 'rgba(60, 88, 128, 0)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvas;
}

/**
 * 云朵战争迷雾系统（Cloud Fog of War）
 *
 * 采用 PixiJS v8 `RenderTexture` 管线：
 * - 未探索区域呈现富含明暗体积感的多层星海云朵；
 * - 已探索区（大陆节点 / Homeland 中心与运动开拓区）以多瓣“拨开云雾”柔化渐变擦除，
 *   边缘自然如散开的云絮，并支持开图扩散波纹动画。
 */
export class FogOfWarSystem {
  public readonly container: Container;

  private readonly renderer: Renderer;
  private readonly fogRenderTexture: RenderTexture;
  private readonly fogDisplaySprite: Sprite;
  private readonly shockwaveGraphics: Graphics;

  private readonly cloudCanopyCanvas: HTMLCanvasElement;
  private readonly offscreenCanvas: HTMLCanvasElement;
  private readonly offscreenCtx: CanvasRenderingContext2D | null;
  private readonly offscreenTexture: Texture;
  private readonly compositeStage: Container;
  private readonly compositeSprite: Sprite;

  private zones = new Map<string, AnimatedClearZone>();
  private shockwaves: ShockwaveRing[] = [];
  private worldOriginX = 0;
  private worldOriginY = 0;
  private isDirty = true;

  constructor(renderer: Renderer) {
    this.renderer = renderer;
    this.container = new Container();
    this.container.zIndex = 22;

    // 1. 预烘焙体积云海纹理 & 动态擦除离屏画布
    this.cloudCanopyCanvas = buildVolumetricCloudCanopyCanvas();
    this.offscreenCanvas = document.createElement('canvas');
    this.offscreenCanvas.width = FOG_CANVAS_W;
    this.offscreenCanvas.height = FOG_CANVAS_H;
    this.offscreenCtx = this.offscreenCanvas.getContext('2d');
    this.offscreenTexture = Texture.from(this.offscreenCanvas);

    // 2. PixiJS RenderTexture 渲染管线
    this.compositeStage = new Container();
    this.compositeSprite = new Sprite(this.offscreenTexture);
    this.compositeStage.addChild(this.compositeSprite);

    this.fogRenderTexture = RenderTexture.create({
      width: FOG_CANVAS_W,
      height: FOG_CANVAS_H,
      antialias: true,
    });

    // 3. 场景中承载云海战争迷雾的显示精灵
    this.fogDisplaySprite = new Sprite(this.fogRenderTexture);
    this.fogDisplaySprite.anchor.set(0.5);
    this.fogDisplaySprite.position.set(0, 0);
    this.fogDisplaySprite.width = FOG_WORLD_W;
    this.fogDisplaySprite.height = FOG_WORLD_H;
    this.fogDisplaySprite.eventMode = 'none';
    this.container.addChild(this.fogDisplaySprite);

    // 4. 拨开云雾扩散冲击波层
    this.shockwaveGraphics = new Graphics();
    this.shockwaveGraphics.eventMode = 'none';
    this.container.addChild(this.shockwaveGraphics);
  }

  /** 切换大陆或母港视图时清空旧视野缓存，防止跨场景残留视野 */
  public resetZones(): void {
    this.zones.clear();
    this.shockwaves = [];
    this.worldOriginX = 0;
    this.worldOriginY = 0;
    this.fogDisplaySprite.position.set(0, 0);
    this.isDirty = true;
  }

  /**
   * 跟随无边界大陆镜头中心自动平移云海纹理覆盖域，确保任意方向无限平移永不露边。
   */
  public syncCameraCenter(centerWorldX: number, centerWorldY: number): void {
    const dx = Math.abs(centerWorldX - this.worldOriginX);
    const dy = Math.abs(centerWorldY - this.worldOriginY);
    if (dx > 900 || dy > 650) {
      this.worldOriginX = Math.round(centerWorldX / 600) * 600;
      this.worldOriginY = Math.round(centerWorldY / 450) * 450;
      this.fogDisplaySprite.position.set(this.worldOriginX, this.worldOriginY);
      this.isDirty = true;
    }
  }

  /** 同步大陆节点列表生成的云海驱散目标 */
  public syncNodes(
    nodes: readonly WorldNode[],
    radiusMultiplier: number,
  ): void {
    const targets: FogClearTarget[] = [];

    for (const node of nodes) {
      if (node.isDeleted) {
        continue;
      }
      const effectiveRadius = Math.round(node.fogRadius * radiusMultiplier);
      const targetRadius =
        node.status === 'lit'
          ? effectiveRadius
          : node.status === 'misty'
            ? Math.round(effectiveRadius * 0.58)
            : 0;
      const strength =
        node.status === 'lit'
          ? 1.0
          : node.status === 'misty'
            ? node.nodeType === 'city'
              ? 0.68
              : 0.45
            : 0;

      targets.push({
        id: node.id,
        x: node.x,
        y: node.y,
        radius: targetRadius,
        strength,
        color: node.nodeType === 'city' ? 0xf59e0b : 0x38bdf8,
      });
    }

    this.syncClearTargets(targets);
  }

  /** 同步任意自定义清晰探索区列表（用于 Homeland 中心 + 主岛未探索开拓区域驱散） */
  public syncClearTargets(targets: readonly FogClearTarget[]): void {
    const seenIds = new Set<string>();

    for (const target of targets) {
      seenIds.add(target.id);
      const strength = target.strength ?? 1.0;
      const existing = this.zones.get(target.id);

      if (!existing) {
        // 初次载入时直接呈现已有区域；若在运行期新增非中心探索区，则触发平滑拨云动画
        const isDynamicUnlock =
          this.zones.size > 0 && target.radius > 0 && strength >= 0.85;
        this.zones.set(target.id, {
          x: target.x,
          y: target.y,
          currentRadius: isDynamicUnlock ? 24 : target.radius,
          targetRadius: target.radius,
          strength,
        });
        this.isDirty = true;
        if (isDynamicUnlock) {
          this.triggerShockwave(
            target.x,
            target.y,
            target.radius,
            target.color ?? 0x38bdf8,
          );
        }
      } else {
        const justExpanded = target.radius > existing.targetRadius + 8;
        if (
          existing.x !== target.x ||
          existing.y !== target.y ||
          existing.targetRadius !== target.radius ||
          existing.strength !== strength
        ) {
          existing.x = target.x;
          existing.y = target.y;
          existing.targetRadius = target.radius;
          existing.strength = strength;
          this.isDirty = true;

          if (justExpanded && strength >= 0.8) {
            this.triggerShockwave(
              target.x,
              target.y,
              target.radius,
              target.color ?? 0x38bdf8,
            );
          }
        }
      }
    }

    for (const id of this.zones.keys()) {
      if (!seenIds.has(id)) {
        this.zones.delete(id);
        this.isDirty = true;
      }
    }
  }

  /** 触发一圈向外扩散的拨云光环波纹 */
  public triggerShockwave(
    x: number,
    y: number,
    maxRadius: number,
    color: number = 0x38bdf8,
  ): void {
    this.shockwaves.push({
      x,
      y,
      maxRadius,
      color,
      elapsed: 0,
      duration: 1.05,
    });
  }

  public update(dtSec: number): void {
    let anyAnimating = false;
    for (const zone of this.zones.values()) {
      const diff = zone.targetRadius - zone.currentRadius;
      if (Math.abs(diff) > 0.6) {
        zone.currentRadius += diff * Math.min(1, dtSec * 4.2);
        anyAnimating = true;
      } else if (zone.currentRadius !== zone.targetRadius) {
        zone.currentRadius = zone.targetRadius;
        anyAnimating = true;
      }
    }

    if (this.isDirty || anyAnimating) {
      this.redrawFogRenderTexture();
      this.isDirty = false;
    }

    this.shockwaveGraphics.clear();
    if (this.shockwaves.length > 0) {
      const alive: ShockwaveRing[] = [];
      for (const wave of this.shockwaves) {
        wave.elapsed += dtSec;
        const t = wave.elapsed / wave.duration;
        if (t >= 1) {
          continue;
        }
        const eased = 1 - Math.pow(1 - t, 3);
        const radius = 16 + wave.maxRadius * eased;
        const alpha = (1 - t) * 0.78;
        this.shockwaveGraphics
          .circle(wave.x, wave.y, radius)
          .stroke({ width: 3.5 * (1 - t * 0.5), color: wave.color, alpha });
        this.shockwaveGraphics
          .circle(wave.x, wave.y, radius * 0.92)
          .stroke({ width: 1.4, color: 0xf4efe6, alpha: alpha * 0.6 });
        alive.push(wave);
      }
      this.shockwaves = alive;
    }
  }

  private redrawFogRenderTexture(): void {
    const ctx = this.offscreenCtx;
    if (!ctx) {
      return;
    }

    // 1. 铺上预烘焙好的蓬松云海迷雾层
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, FOG_CANVAS_W, FOG_CANVAS_H);
    ctx.drawImage(this.cloudCanopyCanvas, 0, 0);

    // 2. 使用多云瓣“拨开云朵”柔和擦除已探索区域，边缘呈现天然絮状云边而非硬圆框
    ctx.globalCompositeOperation = 'destination-out';
    let zoneSeed = 1;
    for (const zone of this.zones.values()) {
      zoneSeed += 1;
      if (zone.currentRadius <= 1 || zone.strength <= 0) {
        continue;
      }

      const cx = (zone.x - this.worldOriginX + FOG_WORLD_W * 0.5) * FOG_TEX_SCALE;
      const cy = (zone.y - this.worldOriginY + FOG_WORLD_H * 0.5) * FOG_TEX_SCALE;
      const r = zone.currentRadius * FOG_TEX_SCALE;

      // 主核心清晰开阔区
      const coreGrad = ctx.createRadialGradient(cx, cy, r * 0.34, cx, cy, r * 0.96);
      coreGrad.addColorStop(0, `rgba(0, 0, 0, ${zone.strength})`);
      coreGrad.addColorStop(0.65, `rgba(0, 0, 0, ${zone.strength * 0.88})`);
      coreGrad.addColorStop(0.88, `rgba(0, 0, 0, ${zone.strength * 0.34})`);
      coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.96, 0, Math.PI * 2);
      ctx.fill();

      // 外围 10 个波浪状拨云瓣，让迷雾交界宛如云朵自然散开
      for (let k = 0; k < 10; k += 1) {
        const angle = (k / 10) * Math.PI * 2 + seededRand(zoneSeed, k * 7) * 0.35;
        const lobeDist = r * (0.48 + seededRand(zoneSeed + k, 19) * 0.16);
        const lobeRad = r * (0.38 + seededRand(zoneSeed + k, 41) * 0.14);
        const lx = cx + Math.cos(angle) * lobeDist;
        const ly = cy + Math.sin(angle) * lobeDist;

        const lobeGrad = ctx.createRadialGradient(lx, ly, lobeRad * 0.18, lx, ly, lobeRad);
        lobeGrad.addColorStop(0, `rgba(0, 0, 0, ${zone.strength * 0.78})`);
        lobeGrad.addColorStop(0.62, `rgba(0, 0, 0, ${zone.strength * 0.38})`);
        lobeGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.fillStyle = lobeGrad;
        ctx.beginPath();
        ctx.arc(lx, ly, lobeRad, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. 同步离屏画布到 PixiJS RenderTexture
    this.offscreenTexture.source.update();
    this.renderer.render({
      container: this.compositeStage,
      target: this.fogRenderTexture,
      clear: true,
    });
  }

  public destroy(): void {
    this.compositeStage.destroy({ children: true });
    this.offscreenTexture.destroy(true);
    this.fogRenderTexture.destroy(true);
    this.container.destroy({ children: true });
  }
}
