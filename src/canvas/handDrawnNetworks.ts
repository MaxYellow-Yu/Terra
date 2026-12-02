import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { HomelandBuilding } from '@/types/world';
import {
  getBuildingWorldPosition,
  type FreeformConnectionEdge,
  type FreeformConnectionResult,
} from './autoTile';

let lastHomelandEntityTapAt = 0;

/** 标记母港可点击实体刚响应过一次点击，避免同一次点击继续触发画布空白处回调 */
export function markHomelandEntityTap(): void {
  lastHomelandEntityTapAt = performance.now();
}

export function getLastHomelandEntityTapAt(): number {
  return lastHomelandEntityTapAt;
}

function hashInt(n: number): number {
  let x = (n | 0) * 374761393;
  x = ((x ^ (x >>> 13)) * 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967295;
}

/** 与 build-observatory / build-pavilion 暖灰石灰岩一致的柔和手绘色板 */
const STONE_FILLS: readonly number[] = [
  0xe4dac4,
  0xd9ccb2,
  0xebe2ce,
  0xcfc1a6,
  0xded2b8,
];

/** 严格取色自 build-wall.png 的暖灰风化石砖色板（去除了过饱和紫蓝色偏） */
const OBSIDIAN_BRICK_FILLS: readonly number[] = [
  0x57535c,
  0x4c4850,
  0x615d66,
  0x433f47,
  0x524e56,
];

const INK_WALL = 0x262126;
const INK_STONE = 0x5c4f3d;

let cachedStoneTex: Texture | null = null;
let cachedCobbleTex: Texture | null = null;

/**
 * 生成可无缝平铺的 128×128 手绘水彩风化石材噪点纹理（用于城墙与石板路填充），
 * 让程序化几何面拥有与 PNG 精灵一致的手绘水彩纸纹与风化肌理，消除塑料矢量感。
 */
function getPainterlyGrainTexture(kind: 'stone' | 'cobble'): Texture {
  if (kind === 'stone' && cachedStoneTex) return cachedStoneTex;
  if (kind === 'cobble' && cachedCobbleTex) return cachedCobbleTex;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // 亮白基准底色，配合 Pixi fill color 乘法着色保留完整明度
    ctx.fillStyle = kind === 'stone' ? '#efefef' : '#f5f2eb';
    ctx.fillRect(0, 0, size, size);

    // 1. 柔和手绘水彩晕染斑块（大中小三层低透明度色斑，模拟手绘上色笔触）
    for (let i = 0; i < 160; i += 1) {
      const x = hashInt(i * 19 + (kind === 'stone' ? 3 : 71)) * size;
      const y = hashInt(i * 37 + 11) * size;
      const r = 3 + hashInt(i * 53 + 5) * (kind === 'stone' ? 11 : 8);
      const dark = hashInt(i * 73 + 2) > 0.48;
      const alpha =
        kind === 'stone'
          ? 0.04 + hashInt(i * 89) * 0.07
          : 0.03 + hashInt(i * 89) * 0.055;
      ctx.fillStyle = dark
        ? `rgba(42, 36, 40, ${alpha.toFixed(3)})`
        : `rgba(255, 252, 245, ${(alpha * 1.15).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. 细腻风化微裂纹与矿物颗粒点
    for (let i = 0; i < 240; i += 1) {
      const x = hashInt(i * 101 + 17) * size;
      const y = hashInt(i * 131 + 29) * size;
      const w = 1 + hashInt(i * 17) * 2.2;
      const h = 1 + hashInt(i * 23) * 1.8;
      const isHighlight = hashInt(i * 41) > 0.65;
      ctx.fillStyle = isHighlight
        ? 'rgba(255, 255, 250, 0.14)'
        : 'rgba(30, 26, 28, 0.11)';
      ctx.fillRect(x, y, w, h);
    }

    // 3. 极细手绘石材风化划痕（仅石墙材质）
    if (kind === 'stone') {
      ctx.strokeStyle = 'rgba(35, 30, 34, 0.12)';
      ctx.lineWidth = 0.7;
      for (let i = 0; i < 28; i += 1) {
        const x = hashInt(i * 211 + 3) * size;
        const y = hashInt(i * 223 + 7) * size;
        const len = 4 + hashInt(i * 227) * 10;
        const ang = (hashInt(i * 229) - 0.5) * 1.2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }
    }
  }

  const tex = Texture.from(canvas);
  tex.source.addressMode = 'repeat';
  if (kind === 'stone') {
    cachedStoneTex = tex;
  } else {
    cachedCobbleTex = tex;
  }
  return tex;
}

interface Point2D {
  readonly x: number;
  readonly y: number;
}

interface TowerCubeVertices {
  readonly n: Point2D;
  readonly e: Point2D;
  readonly s: Point2D;
  readonly w: Point2D;
}

/**
 * 根据 `build-wall.png`（256×256 缩放至 44×44, anchor 0.5 / 0.74）逐像素实测标定，
 * 精确返回该堡垒等距立方体底面的 4 个固定顶点（N / E / S / W）：
 * - S_bot: norm (0.496, 0.934) -> (0, +8.5)
 * - W_bot: norm (0.172, 0.745) -> (-14.2, +0.2)
 * - E_bot: norm (0.822, 0.745) -> (+14.2, +0.2)
 * - N_bot: 等距对称点 -> (0, -8.1)
 */
function getTowerCubeVertices(cx: number, cy: number): TowerCubeVertices {
  return {
    n: { x: cx, y: cy - 8.1 },
    e: { x: cx + 14.2, y: cy + 0.2 },
    s: { x: cx, y: cy + 8.5 },
    w: { x: cx - 14.2, y: cy + 0.2 },
  };
}

function lerpPt(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * 严格使用两座立方体相对立面的 4 个固定顶点直接直线连接（绝不使用任意中点）：
 * 规范化后 A 为后方堡垒（ay <= by），B 为前方堡垒（by >= ay）：
 * - 右半区（bx >= ax）：连接 A 的 SE 面顶点 (S_A, E_A) -> B 的 NW 面顶点 (W_B, N_B)；
 * - 左半区（bx <  ax）：连接 A 的 SW 面顶点 (S_A, W_A) -> B 的 NE 面顶点 (E_B, N_B)。
 * 由于 (E_A - S_A) === (N_B - W_B) 且 (W_A - S_A) === (N_B - E_B)，
 * 无论两座堡垒处于何种角度，连接段必为严格平行四边形，两端 100% 严丝合缝贴合立方体对应立面，
 * 且绝不会越界遮挡后方堡垒的顶层城冠与其余侧面。
 */
function resolveCubeBridgeVertices(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { f1: Point2D; f2: Point2D; b1: Point2D; b2: Point2D } {
  const va = getTowerCubeVertices(ax, ay);
  const vb = getTowerCubeVertices(bx, by);
  // 极微内收 4%（约 0.5px），让城墙线条精准落入堡垒外轮廓墨线内侧
  const pad = 0.04;

  if (bx >= ax) {
    // SE 面 (S_A, E_A) -> NW 面 (W_B, N_B)
    return {
      f1: lerpPt(va.s, va.e, pad),
      f2: lerpPt(vb.w, vb.n, pad),
      b1: lerpPt(va.s, va.e, 1 - pad),
      b2: lerpPt(vb.w, vb.n, 1 - pad),
    };
  }
  // SW 面 (S_A, W_A) -> NE 面 (E_B, N_B)
  return {
    f1: lerpPt(va.s, va.w, pad),
    f2: lerpPt(vb.e, vb.n, pad),
    b1: lerpPt(va.s, va.w, 1 - pad),
    b2: lerpPt(vb.e, vb.n, 1 - pad),
  };
}

/**
 * 绘制精准连接两座堡垒 PNG 立方体固定顶点的「手绘 2.5D 直线黑曜石城墙段」：
 * - 直接锚定 `build-wall.png` 立方体 4 个固定顶点（N/E/S/W）并直线相连，绝不弯曲变形；
 * - 后方堡垒仅衔接的正面被自然遮挡，顶面城冠与其余侧面 100% 完整露出；
 * - 延续手绘水彩石纹、4 层暖灰手凿小石砖、刻纹符文槽与 0.52~0.72px 圆角细墨线。
 */
export function createHandInkedWallSegment(
  edge: FreeformConnectionEdge,
  selectedLinkId: string | null = null,
  isInteractive: boolean = true,
): Container {
  // 规范化：确保 A 为后方堡垒（ay <= by）
  const swap = edge.by < edge.ay || (edge.by === edge.ay && edge.bx < edge.ax);
  const ax = swap ? edge.bx : edge.ax;
  const ay = swap ? edge.by : edge.ay;
  const bx = swap ? edge.ax : edge.bx;
  const by = swap ? edge.ay : edge.by;

  const distRaw = Math.hypot(bx - ax, by - ay);
  const wrap = new Container();
  if (distRaw < 6) {
    return wrap;
  }

  // 真实 2.5D 遮挡排序：位于后方堡垒 A 之前、前方堡垒 B 之后
  wrap.zIndex = Math.round((ay + by) * 0.5) - 1;

  // 1. 精确求解两端立方体对应面的 4 个直连顶点
  const { f1, f2, b1, b2 } = resolveCubeBridgeVertices(ax, ay, bx, by);
  const fdx = f2.x - f1.x;
  const fdy = f2.y - f1.y;
  const dist = Math.hypot(fdx, fdy);
  if (dist < 4) {
    return wrap;
  }

  // 墙高 17.8px（逐像素实测对齐 build-wall.png y=135 符文槽上石檐），
  // 符文腰带距底 16.1px（对齐 y=145），严密贴合塔壁且绝不向上切入后方塔顶城垛
  const wallH = 17.8;
  const tx1 = b1.x - f1.x;
  const ty1 = b1.y - f1.y;
  const tx2 = b2.x - f2.x;
  const ty2 = b2.y - f2.y;

  const stoneTex = getPainterlyGrainTexture('stone');
  const g = new Graphics();

  // 2. 柔和接地投影
  const mid1x = (f1.x + b1.x) * 0.5;
  const mid1y = (f1.y + b1.y) * 0.5;
  const mid2x = (f2.x + b2.x) * 0.5;
  const mid2y = (f2.y + b2.y) * 0.5;
  g.moveTo(mid1x, mid1y + 2.4)
    .lineTo(mid2x, mid2y + 2.4)
    .stroke({ width: 15, color: 0x0d0f14, alpha: 0.22, cap: 'round' });

  // 3. 可见南向端面（陡角时补齐 3D 厚度）
  if (Math.abs(fdy) > 6) {
    const useEnd2 = f2.y >= f1.y;
    const ef = useEnd2 ? f2 : f1;
    const eb = useEnd2 ? b2 : b1;
    g.poly([ef.x, ef.y, eb.x, eb.y, eb.x, eb.y - wallH, ef.x, ef.y - wallH])
      .fill({ texture: stoneTex, color: 0x413d46, alpha: 1 })
      .stroke({
        width: 0.7,
        color: INK_WALL,
        alpha: 0.76,
        join: 'round',
        cap: 'round',
      });
  }

  // 4. 正面直线主立面基底 + 4 层手绘错缝风化小石砖
  g.poly([f1.x, f1.y, f2.x, f2.y, f2.x, f2.y - wallH, f1.x, f1.y - wallH]).fill({
    texture: stoneTex,
    color: 0x4e4a53,
    alpha: 1,
  });

  const courses = 4;
  const courseH = wallH / courses;
  const brickCount = Math.max(3, Math.round(dist / 9.2));

  for (let row = 0; row < courses; row += 1) {
    const yBot = -row * courseH;
    const yTop = -(row + 1) * courseH;
    const stagger = row % 2 === 0 ? 0 : 0.48;

    for (let col = -1; col <= brickCount; col += 1) {
      const t0 = Math.max(0, (col + stagger) / brickCount);
      const t1 = Math.min(1, (col + 1 + stagger) / brickCount);
      if (t1 - t0 < 0.02) continue;

      const bx0 = f1.x + fdx * t0;
      const by0 = f1.y + fdy * t0;
      const bx1 = f1.x + fdx * t1;
      const by1 = f1.y + fdy * t1;

      const fill =
        OBSIDIAN_BRICK_FILLS[
          Math.floor(
            hashInt(row * 97 + col * 31 + Math.round(ax + ay)) *
              OBSIDIAN_BRICK_FILLS.length,
          )
        ] ?? 0x4e4a53;

      g.poly([
        bx0,
        by0 + yBot,
        bx1,
        by1 + yBot,
        bx1,
        by1 + yTop,
        bx0,
        by0 + yTop,
      ])
        .fill({ texture: stoneTex, color: fill, alpha: 0.94 })
        .stroke({
          width: 0.5,
          color: 0x2b272e,
          alpha: 0.6,
          join: 'round',
        });
    }
  }

  // 墙脚轻微潮湿风化暗部（AO）
  g.poly([f1.x, f1.y, f2.x, f2.y, f2.x, f2.y - 4.0, f1.x, f1.y - 4.0]).fill({
    color: 0x1e1b22,
    alpha: 0.24,
  });

  // 5. 低调手绘紫罗兰刻纹符文槽（严格对齐 build-wall.png y=145 符文腰带，距墙顶 1.7px）
  if (Math.abs(fdx) > 10) {
    const runeY = -wallH + 1.7;
    g.moveTo(f1.x, f1.y + runeY - 1.4)
      .lineTo(f2.x, f2.y + runeY - 1.4)
      .stroke({ width: 0.68, color: 0x7b7582, alpha: 0.44, cap: 'round' });
    g.moveTo(f1.x, f1.y + runeY)
      .lineTo(f2.x, f2.y + runeY)
      .stroke({ width: 2.2, color: 0x27232e, alpha: 0.76, cap: 'round' });
    g.moveTo(f1.x, f1.y + runeY)
      .lineTo(f2.x, f2.y + runeY)
      .stroke({ width: 0.78, color: 0x7872b8, alpha: 0.52, cap: 'round' });

    const glyphCount = Math.max(3, Math.floor(dist / 6.5));
    for (let i = 1; i < glyphCount; i += 1) {
      const t = i / glyphCount;
      const rx = f1.x + fdx * t;
      const ry = f1.y + fdy * t + runeY;
      const tilt = (hashInt(i * 43 + Math.round(ax)) - 0.5) * 1.1;
      g.moveTo(rx - tilt, ry - 0.7)
        .lineTo(rx + tilt, ry + 0.7)
        .stroke({ width: 0.62, color: 0xb6b0e8, alpha: 0.54, cap: 'round' });
    }
  }

  // 6. 正面细墨轮廓线（圆角连接）
  g.poly([f1.x, f1.y, f2.x, f2.y, f2.x, f2.y - wallH, f1.x, f1.y - wallH]).stroke({
    width: 0.7,
    color: INK_WALL,
    alpha: 0.76,
    join: 'round',
    cap: 'round',
  });

  // 7. 城墙顶部直线石板走道（两端严格贴合两座立方体堡垒的对应面边线）
  g.poly([
    f1.x,
    f1.y - wallH,
    f2.x,
    f2.y - wallH,
    b2.x,
    b2.y - wallH,
    b1.x,
    b1.y - wallH,
  ])
    .fill({ texture: stoneTex, color: 0x6a6570, alpha: 1 })
    .stroke({
      width: 0.68,
      color: INK_WALL,
      alpha: 0.74,
      join: 'round',
      cap: 'round',
    });

  // 顶面前缘柔和受光石棱
  g.moveTo(f1.x, f1.y - wallH + 0.4)
    .lineTo(f2.x, f2.y - wallH + 0.4)
    .stroke({ width: 0.72, color: 0x8e8996, alpha: 0.42, cap: 'round' });

  // 走道中央微凹石道
  g.moveTo(mid1x, mid1y - wallH)
    .lineTo(mid2x, mid2y - wallH)
    .stroke({ width: 3.6, color: 0x4d4954, alpha: 0.52, cap: 'butt' });

  // 走道横向石板细缝
  const slabCount = Math.max(2, Math.floor(dist / 13));
  for (let i = 1; i < slabCount; i += 1) {
    const t = i / slabCount;
    const sfx = f1.x + fdx * t;
    const sfy = f1.y + fdy * t - wallH;
    const sbx = b1.x + (b2.x - b1.x) * t;
    const sby = b1.y + (b2.y - b1.y) * t - wallH;
    g.moveTo(sfx, sfy)
      .lineTo(sbx, sby)
      .stroke({ width: 0.5, color: 0x34303a, alpha: 0.54, cap: 'round' });
  }

  // 8. 沿直线女墙分布的手绘 3D 城垛（微倒角圆润石帽 + 极细圆角墨线）
  const clearMargin = 3.5;
  const usableMerlonSpan = dist - clearMargin * 2;
  const merlonPitch = 12.5;
  const merlonCount =
    usableMerlonSpan >= 6.5
      ? Math.max(1, Math.round(usableMerlonSpan / merlonPitch))
      : 0;
  const merlonH = 3.5;
  const merlonDepthFrac = 0.34;

  const drawMerlonRow = (
    rowFrac: number,
    frontShade: number,
    sideShade: number,
    topShade: number,
  ) => {
    if (merlonCount <= 0) return;

    const indices: number[] = [];
    for (let i = 0; i < merlonCount; i += 1) {
      indices.push(i);
    }
    if (fdy < 0) {
      indices.reverse();
    }

    const halfSpan = Math.min(3.3, (usableMerlonSpan / merlonCount) * 0.31);

    for (const i of indices) {
      const centerDist =
        clearMargin + ((i + 0.5) / merlonCount) * usableMerlonSpan;
      const tA = (centerDist - halfSpan) / dist;
      const tB = (centerDist + halfSpan) / dist;

      const txA = tx1 + (tx2 - tx1) * tA;
      const tyA = ty1 + (ty2 - ty1) * tA;
      const txB = tx1 + (tx2 - tx1) * tB;
      const tyB = ty1 + (ty2 - ty1) * tB;

      const ax0 = f1.x + fdx * tA + txA * rowFrac;
      const ay0 = f1.y + fdy * tA - wallH + tyA * rowFrac;
      const bx0 = f1.x + fdx * tB + txB * rowFrac;
      const by0 = f1.y + fdy * tB - wallH + tyB * rowFrac;

      const mtxA = txA * merlonDepthFrac;
      const mtyA = tyA * merlonDepthFrac;
      const mtxB = txB * merlonDepthFrac;
      const mtyB = tyB * merlonDepthFrac;

      // 微微内收顶部边缘（手凿微倒角，避免生硬锐角）
      const insetX = (bx0 - ax0) * 0.08;
      const insetY = (by0 - ay0) * 0.08;
      const tax = ax0 + insetX;
      const tay = ay0 + insetY - merlonH;
      const tbx = bx0 - insetX;
      const tby = by0 - insetY - merlonH;

      // 可见侧面
      if (Math.abs(fdy) > 4) {
        const useB = fdy > 0;
        const sx = useB ? bx0 : ax0;
        const sy = useB ? by0 : ay0;
        const tsx = useB ? tbx : tax;
        const tsy = useB ? tby : tay;
        const mtx = useB ? mtxB : mtxA;
        const mty = useB ? mtyB : mtyA;
        g.poly([sx, sy, sx + mtx, sy + mty, tsx + mtx, tsy + mty, tsx, tsy])
          .fill({ texture: stoneTex, color: sideShade, alpha: 1 })
          .stroke({
            width: 0.58,
            color: INK_WALL,
            alpha: 0.74,
            join: 'round',
            cap: 'round',
          });
      }

      // 城垛正面
      g.poly([ax0, ay0, bx0, by0, tbx, tby, tax, tay])
        .fill({ texture: stoneTex, color: frontShade, alpha: 1 })
        .stroke({
          width: 0.58,
          color: INK_WALL,
          alpha: 0.74,
          join: 'round',
          cap: 'round',
        });

      // 城垛顶面
      g.poly([
        tax,
        tay,
        tbx,
        tby,
        tbx + mtxB,
        tby + mtyB,
        tax + mtxA,
        tay + mtyA,
      ])
        .fill({ texture: stoneTex, color: topShade, alpha: 1 })
        .stroke({
          width: 0.56,
          color: INK_WALL,
          alpha: 0.72,
          join: 'round',
          cap: 'round',
        });
    }
  };

  drawMerlonRow(1 - merlonDepthFrac, 0x524e58, 0x423e48, 0x77727e);
  drawMerlonRow(0, 0x5d5864, 0x4a4650, 0x827d8a);

  // 选中态高亮边框
  if (selectedLinkId === edge.linkId) {
    g.poly([f1.x, f1.y, f2.x, f2.y, f2.x, f2.y - wallH, f1.x, f1.y - wallH]).stroke({
      width: 2.2,
      color: 0x38bdf8,
      alpha: 0.95,
      join: 'round',
      cap: 'round',
    });
    g.poly([
      f1.x,
      f1.y - wallH,
      f2.x,
      f2.y - wallH,
      b2.x,
      b2.y - wallH,
      b1.x,
      b1.y - wallH,
    ]).stroke({
      width: 2.2,
      color: 0x38bdf8,
      alpha: 0.95,
      join: 'round',
      cap: 'round',
    });
  }

  wrap.addChild(g);
  // 点击交互统一由 HomelandSceneSystem.handleCanvasTap 精确分发，此处仅保留探索态鼠标手型反馈
  wrap.eventMode = isInteractive ? 'static' : 'none';
  wrap.cursor = isInteractive ? 'pointer' : 'default';
  return wrap;
}

let cachedDirtPathTexture: Texture | null = null;

/**
 * 在离屏 Canvas 上通过「统一实心路径遮罩 + 连续高斯羽化 + source-atop 水彩土粒」绘制黄土小径：
 * - 全部小径节点与连段先合并为 100% 不透明的单一连续路径，彻底消除节点衔接处半透明叠色接缝；
 * - 再用连续高斯模糊分层晕染（草土柔边 → 暖黄沙土 → 中心明黄水彩土心），边缘与草地连续平滑过渡，零透明度突变！
 */
function createSeamlessDirtPathSprite(
  dirtEdges: readonly FreeformConnectionEdge[],
  dirtNodes: readonly HomelandBuilding[],
): Sprite | null {
  if (cachedDirtPathTexture) {
    cachedDirtPathTexture.destroy(true);
    cachedDirtPathTexture = null;
  }
  if (dirtEdges.length === 0 && dirtNodes.length === 0) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const e of dirtEdges) {
    includePt(e.ax, e.ay);
    includePt(e.bx, e.by);
  }
  for (const n of dirtNodes) {
    const p = getBuildingWorldPosition(n);
    includePt(p.x, p.y);
  }

  const pad = 42;
  minX = Math.floor(minX - pad);
  minY = Math.floor(minY - pad);
  maxX = Math.ceil(maxX + pad);
  maxY = Math.ceil(maxY + pad);

  const worldW = Math.max(16, maxX - minX);
  const worldH = Math.max(16, maxY - minY);
  const maxCanvasSide = 2048;
  const scale = Math.min(1.5, maxCanvasSide / Math.max(worldW, worldH));
  const cw = Math.max(16, Math.ceil(worldW * scale));
  const ch = Math.max(16, Math.ceil(worldH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cw;
  outCanvas.height = ch;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    return null;
  }

  // 辅助画布：先画统一 100% 不透明路径轮廓，再作为整体一次性高斯模糊输出，确保交叉口和节点零叠色接缝
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = cw;
  maskCanvas.height = ch;
  const maskCtx = maskCanvas.getContext('2d');
  if (!maskCtx) {
    return null;
  }

  const toLocalX = (wx: number) => (wx - minX) * scale;
  const toLocalY = (wy: number) => (wy - minY) * scale;

  /** 绘制整张小径网络为统一 100% 不透明单色实心路径（带极轻微自然手绘微曲，避免生硬直线） */
  const renderUnifiedSolidPath = (
    ctx: CanvasRenderingContext2D,
    colorCss: string,
    widthWorld: number,
  ) => {
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.fillStyle = colorCss;
    ctx.strokeStyle = colorCss;
    ctx.lineWidth = widthWorld * scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let eIdx = 0; eIdx < dirtEdges.length; eIdx += 1) {
      const e = dirtEdges[eIdx]!;
      const dx = e.bx - e.ax;
      const dy = e.by - e.ay;
      const dist = Math.hypot(dx, dy);
      ctx.beginPath();
      ctx.moveTo(toLocalX(e.ax), toLocalY(e.ay));
      if (dist >= 22) {
        const nx = -dy / dist;
        const ny = dx / dist;
        const steps = Math.max(2, Math.round(dist / 20));
        const seed = eIdx * 577 + Math.round(e.ax * 3 + e.ay * 5);
        for (let i = 1; i < steps; i += 1) {
          const t = i / steps;
          const sway = Math.sin(t * Math.PI) * (hashInt(seed + i * 19) - 0.5) * 3.4;
          const px = e.ax + dx * t + nx * sway;
          const py = e.ay + dy * t + ny * sway;
          ctx.lineTo(toLocalX(px), toLocalY(py));
        }
      }
      ctx.lineTo(toLocalX(e.bx), toLocalY(e.by));
      ctx.stroke();
    }

    const r = widthWorld * 0.5 * scale;
    for (const node of dirtNodes) {
      const p = getBuildingWorldPosition(node);
      ctx.beginPath();
      ctx.arc(toLocalX(p.x), toLocalY(p.y), r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // 分 4 层连续高斯羽化（从宽柔草土过渡到中心温暖明黄，每层均由统一实心遮罩模糊而成，零阶梯突变）
  const featherLayers: readonly {
    readonly color: string;
    readonly width: number;
    readonly blurWorld: number;
    readonly alpha: number;
  }[] = [
    { color: '#7e8645', width: 15.5, blurWorld: 7.5, alpha: 0.58 },
    { color: '#b49a4f', width: 12.6, blurWorld: 5.2, alpha: 0.78 },
    { color: '#d4b35f', width: 9.8, blurWorld: 3.2, alpha: 0.9 },
    { color: '#e6cb7b', width: 6.4, blurWorld: 1.9, alpha: 0.94 },
  ];

  for (const layer of featherLayers) {
    renderUnifiedSolidPath(maskCtx, layer.color, layer.width);
    outCtx.save();
    outCtx.globalAlpha = layer.alpha;
    outCtx.filter = `blur(${(layer.blurWorld * scale).toFixed(2)}px)`;
    outCtx.drawImage(maskCanvas, 0, 0);
    outCtx.restore();
  }

  // 在已羽化的连续土路 Alpha 内部（source-atop）轻洒柔和泥土水彩斑与细碎小土石，自动继承边缘渐隐
  outCtx.save();
  outCtx.globalCompositeOperation = 'source-atop';

  const drawOrganicSoilTexture = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    seedBase: number,
  ) => {
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 4) return;
    const nx = -dy / dist;
    const ny = dx / dist;
    const steps = Math.max(2, Math.round(dist / 7.5));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const px = ax + dx * t;
      const py = ay + dy * t;
      const s = seedBase + i * 47;

      // 柔和土色明暗水彩晕斑（极低透明度叠加，营造真实踩实黄土质感）
      const side = (hashInt(s + 1) - 0.5) * 8.5;
      const rx = (2.6 + hashInt(s + 2) * 3.0) * scale;
      const ry = (1.9 + hashInt(s + 3) * 2.2) * scale;
      const cx = toLocalX(px + nx * side);
      const cy = toLocalY(py + ny * side);
      const grad = outCtx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry));
      const warmTint = hashInt(s + 4) > 0.45 ? '244, 223, 152' : '188, 146, 74';
      grad.addColorStop(0, `rgba(${warmTint}, 0.28)`);
      grad.addColorStop(1, `rgba(${warmTint}, 0)`);
      outCtx.fillStyle = grad;
      outCtx.beginPath();
      outCtx.arc(cx, cy, Math.max(rx, ry), 0, Math.PI * 2);
      outCtx.fill();

      // 偶发细腻温润小砾石（仅在路面内柔和显现）
      if (hashInt(s + 5) > 0.66) {
        const pebSide = (hashInt(s + 6) - 0.5) * 7.5;
        const pr = (0.85 + hashInt(s + 7) * 0.65) * scale;
        outCtx.fillStyle =
          hashInt(s + 8) > 0.5 ? 'rgba(176, 134, 66, 0.42)' : 'rgba(246, 231, 178, 0.45)';
        outCtx.beginPath();
        outCtx.ellipse(
          toLocalX(px + nx * pebSide),
          toLocalY(py + ny * pebSide),
          pr * 1.25,
          pr * 0.85,
          hashInt(s + 9) * Math.PI,
          0,
          Math.PI * 2,
        );
        outCtx.fill();
      }
    }
  };

  for (let eIdx = 0; eIdx < dirtEdges.length; eIdx += 1) {
    const e = dirtEdges[eIdx]!;
    drawOrganicSoilTexture(
      e.ax,
      e.ay,
      e.bx,
      e.by,
      eIdx * 821 + Math.round(e.ax + e.ay),
    );
  }
  for (let nIdx = 0; nIdx < dirtNodes.length; nIdx += 1) {
    const p = getBuildingWorldPosition(dirtNodes[nIdx]!);
    drawOrganicSoilTexture(p.x - 4, p.y, p.x + 4, p.y, nIdx * 313 + Math.round(p.x + p.y));
  }
  outCtx.restore();

  const texture = Texture.from(outCanvas);
  cachedDirtPathTexture = texture;
  const sprite = new Sprite(texture);
  sprite.position.set(minX, minY);
  sprite.width = worldW;
  sprite.height = worldH;
  return sprite;
}

/**
 * 绘制自然融入草坪的「手绘水彩鹅卵石路 & 悬浮以太光轨网络」：
 * - 每块石板均填充手绘水彩石灰岩纸纹 + 极细圆角褐色墨线（0.55px）+ 立体微倒角阴影与暖高光；
 * - 彻底摒弃粗硬矢量轮廓，与周边手绘建筑、树木画风高度统一；
 * - 支持单独点选任意道路连接段进行高亮查看与删除，以及链式建造起止点交互。
 */
export function buildHandInkedRoadNetwork(
  roads: readonly HomelandBuilding[],
  roadNet: FreeformConnectionResult,
  selectedBuildingId: string | null,
  movingBuildingId: string | null,
  selectedLinkId: string | null = null,
  buildChainAnchorId: string | null = null,
  linksInteractive: boolean = true,
): Container {
  const container = new Container();
  if (roads.length === 0) {
    return container;
  }

  const cobbleTex = getPainterlyGrainTexture('cobble');
  const g = new Graphics();

  const dirtEdges: FreeformConnectionEdge[] = [];
  const stoneEdges: FreeformConnectionEdge[] = [];
  const railEdges: FreeformConnectionEdge[] = [];
  for (const edge of roadNet.edges) {
    const isRail =
      edge.a.moduleCode === 'road_floating_rail' ||
      edge.b.moduleCode === 'road_floating_rail';
    const isDirt =
      !isRail &&
      (edge.a.moduleCode === 'road_dirt_path' || edge.b.moduleCode === 'road_dirt_path') &&
      !(edge.a.moduleCode === 'road_glow_stone' && edge.b.moduleCode === 'road_glow_stone');
    if (isRail) {
      railEdges.push(edge);
    } else if (isDirt) {
      dirtEdges.push(edge);
    } else {
      stoneEdges.push(edge);
    }
  }

  // ==========================================================================
  // 0. 黄土小径：离屏统一遮罩 + 连续高斯羽化柔边，零透明度突变、零节点接缝
  // ==========================================================================
  const dirtNodes = roads.filter((r) => r.moduleCode === 'road_dirt_path');
  const dirtSprite = createSeamlessDirtPathSprite(dirtEdges, dirtNodes);
  if (dirtSprite) {
    container.addChild(dirtSprite);
  }

  // ==========================================================================
  // A. 发光石板路：柔和羽化草土过渡 + 水彩石灰岩鹅卵石 + 极细手绘墨线
  // ==========================================================================
  const stoneNodes = roads.filter(
    (r) => r.moduleCode !== 'road_floating_rail' && r.moduleCode !== 'road_dirt_path',
  );
  const vergePasses: readonly { width: number; color: number; alpha: number }[] = [
    { width: 28, color: 0x2a3726, alpha: 0.06 },
    { width: 22, color: 0x333f2b, alpha: 0.1 },
    { width: 17, color: 0x454d3d, alpha: 0.19 },
  ];
  for (const pass of vergePasses) {
    for (const edge of stoneEdges) {
      g.moveTo(edge.ax, edge.ay + 0.8)
        .lineTo(edge.bx, edge.by + 0.8)
        .stroke({
          width: pass.width,
          color: pass.color,
          alpha: pass.alpha,
          cap: 'round',
        });
    }
    for (const road of stoneNodes) {
      const pos = getBuildingWorldPosition(road);
      g.circle(pos.x, pos.y + 0.8, pass.width * 0.5).fill({
        color: pass.color,
        alpha: pass.alpha,
      });
    }
  }

  // 温润灰浆与内敛以太微光缝隙
  for (const edge of stoneEdges) {
    g.moveTo(edge.ax, edge.ay)
      .lineTo(edge.bx, edge.by)
      .stroke({ width: 13.5, color: 0x56645d, alpha: 0.3, cap: 'round' });
    g.moveTo(edge.ax, edge.ay)
      .lineTo(edge.bx, edge.by)
      .stroke({ width: 8.5, color: 0x99e9f2, alpha: 0.16, cap: 'round' });
  }
  for (const road of stoneNodes) {
    const pos = getBuildingWorldPosition(road);
    g.circle(pos.x, pos.y, 7).fill({ color: 0x56645d, alpha: 0.3 });
    g.circle(pos.x, pos.y, 4.5).fill({ color: 0x99e9f2, alpha: 0.16 });
  }

  // 手绘水彩石灰岩鹅卵石绘制函数（带轻微底侧厚度阴影 + 极细 0.55px 暖褐墨线）
  const drawCobbleStone = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    angle: number,
    seed: number,
  ) => {
    const color =
      STONE_FILLS[Math.floor(hashInt(seed) * STONE_FILLS.length)] ?? 0xe4dac4;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const pts: number[] = [];
    const shadowPts: number[] = [];
    for (let k = 0; k < 8; k += 1) {
      const a = (k / 8) * Math.PI * 2;
      const jitter = 0.88 + hashInt(seed * 13 + k * 7) * 0.18;
      const lx = Math.cos(a) * rx * jitter;
      const ly = Math.sin(a) * ry * jitter;
      const px = cx + lx * cos - ly * sin;
      const py = cy + lx * sin + ly * cos;
      pts.push(px, py);
      shadowPts.push(px + 0.5, py + 0.9);
    }

    // 1. 极柔底部厚度倒角阴影（让石块像嵌入草土中的立体薄石板）
    g.poly(shadowPts).fill({ color: 0x4d4336, alpha: 0.36 });

    // 2. 水彩纹理石面 + 极细圆角手绘褐墨线
    g.poly(pts)
      .fill({ texture: cobbleTex, color, alpha: 0.96 })
      .stroke({
        width: 0.55,
        color: INK_STONE,
        alpha: 0.62,
        join: 'round',
        cap: 'round',
      });

    // 3. 左上柔和受光石面反光
    g.ellipse(
      cx - rx * 0.22,
      cy - ry * 0.22,
      Math.max(0.9, rx * 0.34),
      Math.max(0.7, ry * 0.26),
    ).fill({
      color: 0xfffcf4,
      alpha: 0.32,
    });
  };

  for (let eIdx = 0; eIdx < stoneEdges.length; eIdx += 1) {
    const edge = stoneEdges[eIdx]!;
    const dx = edge.bx - edge.ax;
    const dy = edge.by - edge.ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 12) continue;
    const ux = dx / dist;
    const uy = dy / dist;
    const nx = -uy;
    const ny = ux;
    const angle = Math.atan2(dy, dx);

    const margin = Math.min(7.5, dist * 0.2);
    const usable = dist - margin * 2;
    const step = 9.4;
    const count = Math.max(1, Math.round(usable / step));

    for (let i = 0; i <= count; i += 1) {
      const d = margin + (usable * i) / Math.max(count, 1);
      const px = edge.ax + ux * d;
      const py = edge.ay + uy * d;
      const baseSeed = eIdx * 997 + i * 37 + Math.round(edge.ax + edge.ay);

      const staggerShift = (i % 2 === 0 ? 1 : -1) * 1.4;
      const sideOffset = 4.1 + (hashInt(baseSeed + 1) - 0.5) * 0.9;

      drawCobbleStone(
        px + nx * sideOffset + ux * staggerShift,
        py + ny * sideOffset + uy * staggerShift,
        4.5 + hashInt(baseSeed + 2) * 1.0,
        3.3 + hashInt(baseSeed + 3) * 0.8,
        angle + (hashInt(baseSeed + 4) - 0.5) * 0.22,
        baseSeed + 11,
      );
      drawCobbleStone(
        px - nx * sideOffset - ux * staggerShift,
        py - ny * sideOffset - uy * staggerShift,
        4.4 + hashInt(baseSeed + 5) * 1.0,
        3.2 + hashInt(baseSeed + 6) * 0.8,
        angle + (hashInt(baseSeed + 7) - 0.5) * 0.22,
        baseSeed + 23,
      );
    }
  }

  for (let rIdx = 0; rIdx < stoneNodes.length; rIdx += 1) {
    const road = stoneNodes[rIdx]!;
    const pos = getBuildingWorldPosition(road);
    const seed = rIdx * 541 + Math.round(pos.x * 3 + pos.y * 5);

    for (let k = 0; k < 5; k += 1) {
      const a = (k / 5) * Math.PI * 2 + hashInt(seed + k) * 0.25;
      drawCobbleStone(
        pos.x + Math.cos(a) * 5.9,
        pos.y + Math.sin(a) * 4.9,
        3.8,
        2.9,
        a,
        seed + k * 19,
      );
    }
    drawCobbleStone(pos.x, pos.y, 4.4, 3.5, 0.18, seed + 101);
  }

  // ==========================================================================
  // B. 悬浮以太光轨：手绘风化石枕 + 古旧黄铜扣件 + 水彩微光晶槽（贴合石板路与黑曜墙画风）
  // ==========================================================================
  const railNodes = roads.filter((r) => r.moduleCode === 'road_floating_rail');
  if (railEdges.length > 0 || railNodes.length > 0) {
    const stoneTex = getPainterlyGrainTexture('stone');

    // 1. 柔和羽化草土路基边缘（与石板路一致的自然融入感）
    const railVergePasses: readonly { width: number; color: number; alpha: number }[] = [
      { width: 27, color: 0x263226, alpha: 0.06 },
      { width: 21, color: 0x313b31, alpha: 0.12 },
      { width: 16.5, color: 0x3d4240, alpha: 0.22 },
    ];
    for (const pass of railVergePasses) {
      for (const edge of railEdges) {
        g.moveTo(edge.ax, edge.ay + 1.0)
          .lineTo(edge.bx, edge.by + 1.0)
          .stroke({
            width: pass.width,
            color: pass.color,
            alpha: pass.alpha,
            cap: 'round',
          });
      }
      for (const node of railNodes) {
        const pos = getBuildingWorldPosition(node);
        g.circle(pos.x, pos.y + 1.0, pass.width * 0.5).fill({
          color: pass.color,
          alpha: pass.alpha,
        });
      }
    }

    // 2. 手绘风化石枕与黄铜轨扣（带底部厚度阴影、水彩石纹与 0.55px 暖墨线）
    const drawHandInkedStoneBox = (
      cx: number,
      cy: number,
      ux: number,
      uy: number,
      nx: number,
      ny: number,
      halfLen: number,
      halfWid: number,
      fillColor: number,
      seed: number,
      inkColor: number = INK_WALL,
      strokeW: number = 0.55,
    ) => {
      const j = (k: number) => (hashInt(seed + k * 17) - 0.5) * 0.55;
      const c1x = cx - ux * halfLen - nx * halfWid + j(1);
      const c1y = cy - uy * halfLen - ny * halfWid + j(2);
      const c2x = cx + ux * halfLen - nx * halfWid + j(3);
      const c2y = cy + uy * halfLen - ny * halfWid + j(4);
      const c3x = cx + ux * halfLen + nx * halfWid + j(5);
      const c3y = cy + uy * halfLen + ny * halfWid + j(6);
      const c4x = cx - ux * halfLen + nx * halfWid + j(7);
      const c4y = cy - uy * halfLen + ny * halfWid + j(8);

      // 底部立体微倒角阴影
      g.poly([
        c1x + 0.5,
        c1y + 1.15,
        c2x + 0.5,
        c2y + 1.15,
        c3x + 0.5,
        c3y + 1.15,
        c4x + 0.5,
        c4y + 1.15,
      ]).fill({ color: 0x201d22, alpha: 0.36 });

      // 水彩石材填充 + 手绘圆角细墨线
      g.poly([c1x, c1y, c2x, c2y, c3x, c3y, c4x, c4y])
        .fill({ texture: stoneTex, color: fillColor, alpha: 0.96 })
        .stroke({
          width: strokeW,
          color: inkColor,
          alpha: 0.72,
          join: 'round',
          cap: 'round',
        });
    };

    const BRASS_FILLS: readonly number[] = [0xb99453, 0xa88242, 0xc49f5e];
    const BALLAST_FILLS: readonly number[] = [0x6f6a66, 0x7c756c, 0x625e5c, 0x877e71];

    for (let eIdx = 0; eIdx < railEdges.length; eIdx += 1) {
      const edge = railEdges[eIdx]!;
      const dx = edge.bx - edge.ax;
      const dy = edge.by - edge.ay;
      const dist = Math.hypot(dx, dy);
      if (dist < 6) continue;
      const ux = dx / dist;
      const uy = dy / dist;
      const nx = -uy;
      const ny = ux;
      const angle = Math.atan2(dy, dx);

      // 2a. 碎石路碴底床（温润灰褐小碎石，弱化硬直线感）
      const ballastStep = 7.5;
      const ballastCount = Math.max(2, Math.floor(dist / ballastStep));
      for (let i = 0; i <= ballastCount; i += 1) {
        const t = i / Math.max(ballastCount, 1);
        const seed = eIdx * 733 + i * 29 + Math.round(edge.ax + edge.ay);
        const bx = edge.ax + dx * t + nx * ((hashInt(seed + 1) - 0.5) * 6.5);
        const by = edge.ay + dy * t + ny * ((hashInt(seed + 2) - 0.5) * 6.5);
        const bColor =
          BALLAST_FILLS[Math.floor(hashInt(seed + 3) * BALLAST_FILLS.length)] ?? 0x6f6a66;
        g.ellipse(
          bx,
          by,
          2.0 + hashInt(seed + 4) * 1.4,
          1.4 + hashInt(seed + 5) * 0.9,
        )
          .fill({ texture: cobbleTex, color: bColor, alpha: 0.62 })
          .stroke({ width: 0.42, color: INK_WALL, alpha: 0.35 });
      }

      // 2b. 手绘风化石枕（逐根带随机微噪与水彩石纹）+ 两端古铜轨扣
      const sleeperMargin = Math.min(7, dist * 0.18);
      const sleeperUsable = Math.max(1, dist - sleeperMargin * 2);
      const sleeperStep = 9.8;
      const sleeperCount = Math.max(1, Math.round(sleeperUsable / sleeperStep));
      for (let i = 0; i <= sleeperCount; i += 1) {
        const d = sleeperMargin + (sleeperUsable * i) / Math.max(sleeperCount, 1);
        const px = edge.ax + ux * d;
        const py = edge.ay + uy * d;
        const seed = eIdx * 1019 + i * 43 + Math.round(edge.ax * 2 + edge.ay);
        const sleeperColor =
          OBSIDIAN_BRICK_FILLS[
            Math.floor(hashInt(seed) * OBSIDIAN_BRICK_FILLS.length)
          ] ?? 0x524e56;

        // 粗实风化石枕块
        drawHandInkedStoneBox(
          px,
          py,
          ux,
          uy,
          nx,
          ny,
          2.05,
          7.6,
          sleeperColor,
          seed + 5,
          INK_WALL,
          0.55,
        );

        // 枕石顶部微光斜边
        g.moveTo(px - nx * 6.2 - ux * 0.8, py - ny * 6.2 - uy * 0.8)
          .lineTo(px + nx * 6.2 - ux * 0.8, py + ny * 6.2 - uy * 0.8)
          .stroke({ width: 0.55, color: 0x9b959e, alpha: 0.34, cap: 'round' });

        // 两侧古旧黄铜轨扣（呼应 build-rail.png 的手绘黄铜铆钉扣）
        const brassColor =
          BRASS_FILLS[Math.floor(hashInt(seed + 9) * BRASS_FILLS.length)] ?? 0xb99453;
        for (const side of [-6.3, 6.3]) {
          const rx = px + nx * side;
          const ry = py + ny * side;
          g.circle(rx + 0.3, ry + 0.6, 1.55).fill({ color: 0x201c18, alpha: 0.35 });
          g.circle(rx, ry, 1.45)
            .fill({ texture: cobbleTex, color: brassColor, alpha: 0.96 })
            .stroke({ width: 0.48, color: 0x3b2c19, alpha: 0.78 });
          g.circle(rx - 0.35, ry - 0.35, 0.45).fill({ color: 0xfef3c7, alpha: 0.55 });
        }
      }

      // 2c. 两条平行手绘石铁轨槽 + 温润水彩光晶导槽（分段手绘，消除机械矢量感）
      const railSegStep = 14;
      const railSegCount = Math.max(1, Math.ceil(dist / railSegStep));
      for (const side of [-4.0, 4.0]) {
        // 整条轨身柔和贴地投影
        g.moveTo(edge.ax + nx * side + 0.5, edge.ay + ny * side + 1.3)
          .lineTo(edge.bx + nx * side + 0.5, edge.by + ny * side + 1.3)
          .stroke({ width: 3.4, color: 0x1a1920, alpha: 0.34, cap: 'round' });

        for (let s = 0; s < railSegCount; s += 1) {
          const t0 = s / railSegCount;
          const t1 = (s + 1) / railSegCount;
          const midT = (t0 + t1) * 0.5;
          const segLen = (dist * (t1 - t0)) * 0.5 + 0.35;
          const cx = edge.ax + dx * midT + nx * side;
          const cy = edge.ay + dy * midT + ny * side;
          const segSeed = eIdx * 577 + s * 61 + (side > 0 ? 13 : 29);

          // 手绘深岩灰铁轨外槽
          drawHandInkedStoneBox(
            cx,
            cy,
            ux,
            uy,
            nx,
            ny,
            segLen,
            1.65,
            0x4b4a54,
            segSeed,
            INK_WALL,
            0.52,
          );

          // 槽内柔光以太水晶条（低饱和水彩青光 + 中心暖白反光）
          const sx0 = edge.ax + dx * t0 + nx * side;
          const sy0 = edge.ay + dy * t0 + ny * side;
          const sx1 = edge.ax + dx * t1 + nx * side;
          const sy1 = edge.ay + dy * t1 + ny * side;
          g.moveTo(sx0, sy0)
            .lineTo(sx1, sy1)
            .stroke({ width: 1.75, color: 0x6dc9dc, alpha: 0.82, cap: 'round' });
          g.moveTo(sx0 - nx * 0.25, sy0 - ny * 0.25)
            .lineTo(sx1 - nx * 0.25, sy1 - ny * 0.25)
            .stroke({ width: 0.72, color: 0xdcf7fc, alpha: 0.78, cap: 'round' });
        }
      }

      // 轨间偶发古铜微齿轮装饰（每隔一定距离在中央石枕上点缀一枚小齿轮，呼应 build-rail.png）
      if (dist >= 28) {
        const midX = (edge.ax + edge.bx) * 0.5;
        const midY = (edge.ay + edge.by) * 0.5;
        g.circle(midX + 0.3, midY + 0.6, 2.3).fill({ color: 0x201c18, alpha: 0.32 });
        g.circle(midX, midY, 2.15)
          .fill({ texture: cobbleTex, color: 0xb68f4c, alpha: 0.94 })
          .stroke({ width: 0.52, color: 0x3b2c19, alpha: 0.78 });
        g.circle(midX, midY, 0.85)
          .fill({ color: 0x5c4726, alpha: 0.85 });
        // 两侧细黄铜联动杆微饰
        const rodHalf = Math.min(4.2, dist * 0.12);
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        g.moveTo(midX - cosA * rodHalf, midY - sinA * rodHalf)
          .lineTo(midX + cosA * rodHalf, midY + sinA * rodHalf)
          .stroke({ width: 0.6, color: 0xd8b97a, alpha: 0.52, cap: 'round' });
      }
    }

    // 3. 手绘八角风化石盘枢纽（替代扁平矢量圆，与石板路圆盘/城墙塔基协调统一）
    for (let nIdx = 0; nIdx < railNodes.length; nIdx += 1) {
      const road = railNodes[nIdx]!;
      const pos = getBuildingWorldPosition(road);
      const seed = nIdx * 613 + Math.round(pos.x * 3 + pos.y * 5);

      const octPts: number[] = [];
      const octShadowPts: number[] = [];
      for (let k = 0; k < 8; k += 1) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        const jitter = 0.93 + hashInt(seed + k * 11) * 0.12;
        const px = pos.x + Math.cos(a) * 9.2 * jitter;
        const py = pos.y + Math.sin(a) * 8.4 * jitter;
        octPts.push(px, py);
        octShadowPts.push(px + 0.6, py + 1.3);
      }

      // 落地柔和厚度阴影
      g.poly(octShadowPts).fill({ color: 0x1c1a20, alpha: 0.38 });

      // 风化石材八角底座 + 手绘细墨线
      g.poly(octPts)
        .fill({ texture: stoneTex, color: 0x57545e, alpha: 0.97 })
        .stroke({
          width: 0.65,
          color: INK_WALL,
          alpha: 0.78,
          join: 'round',
          cap: 'round',
        });

      // 古旧黄铜内环（略带手绘厚薄感）
      g.ellipse(pos.x, pos.y, 6.2, 5.6)
        .fill({ texture: cobbleTex, color: 0xaa8647, alpha: 0.92 })
        .stroke({ width: 0.55, color: 0x3b2c19, alpha: 0.78 });

      // 四角古铜铆钉
      for (let k = 0; k < 4; k += 1) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        g.circle(pos.x + Math.cos(a) * 7.2, pos.y + Math.sin(a) * 6.5, 1.05)
          .fill({ color: 0xc8a35f, alpha: 0.95 })
          .stroke({ width: 0.42, color: 0x3b2c19, alpha: 0.72 });
      }

      // 中心水彩发光水晶核 + 左上高光点
      g.ellipse(pos.x, pos.y, 3.8, 3.4)
        .fill({ color: 0x76cde0, alpha: 0.9 })
        .stroke({ width: 0.55, color: 0x264452, alpha: 0.76 });
      g.ellipse(pos.x - 1.0, pos.y - 0.9, 1.4, 1.0).fill({
        color: 0xeafbff,
        alpha: 0.72,
      });
    }
  }

  container.addChild(g);

  // 为每段道路连接段挂载可点击选中热区与选中态高亮（先于路点挂载，确保点击路点优先命中路点）
  for (const edge of roadNet.edges) {
    const dx = edge.bx - edge.ax;
    const dy = edge.by - edge.ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 10) continue;
    const ux = dx / dist;
    const uy = dy / dist;
    const nx = -uy;
    const ny = ux;

    const inset = Math.min(14, dist * 0.25);
    const sx = edge.ax + ux * inset;
    const sy = edge.ay + uy * inset;
    const ex = edge.bx - ux * inset;
    const ey = edge.by - uy * inset;
    const halfHit = 11;

    const linkHitWrap = new Container();
    linkHitWrap.eventMode = linksInteractive ? 'static' : 'none';
    linkHitWrap.cursor = linksInteractive ? 'pointer' : 'default';

    const linkHit = new Graphics();
    linkHit
      .poly([
        sx + nx * halfHit,
        sy + ny * halfHit,
        ex + nx * halfHit,
        ey + ny * halfHit,
        ex - nx * halfHit,
        ey - ny * halfHit,
        sx - nx * halfHit,
        sy - ny * halfHit,
      ])
      .fill({ color: 0xffffff, alpha: 0.001 });

    if (selectedLinkId === edge.linkId) {
      linkHit
        .moveTo(edge.ax, edge.ay)
        .lineTo(edge.bx, edge.by)
        .stroke({ width: 20, color: 0x38bdf8, alpha: 0.28, cap: 'round' });
      linkHit
        .poly([
          edge.ax + nx * 9,
          edge.ay + ny * 9,
          edge.bx + nx * 9,
          edge.by + ny * 9,
          edge.bx - nx * 9,
          edge.by - ny * 9,
          edge.ax - nx * 9,
          edge.ay - ny * 9,
        ])
        .stroke({ width: 2.0, color: 0x38bdf8, alpha: 0.95, join: 'round' });
    }

    linkHitWrap.addChild(linkHit);
    container.addChild(linkHitWrap);
  }

  // 为每个路点挂载透明交互热区（建造道路时点击既有路点触发链式起止连接，探索态点击选中建筑）
  for (const road of roads) {
    const pos = getBuildingWorldPosition(road);
    const isSelected = selectedBuildingId === road.id;
    const isMoving = movingBuildingId === road.id;
    const isChainAnchor = buildChainAnchorId === road.id;

    const hitWrap = new Container();
    hitWrap.position.set(pos.x, pos.y);
    hitWrap.eventMode = 'static';
    hitWrap.cursor = 'pointer';

    const hit = new Graphics();
    hit.circle(0, 0, 15).fill({ color: 0xffffff, alpha: 0.001 });
    if (isSelected || isMoving || isChainAnchor) {
      hit.circle(0, 0, 17).stroke({
        width: isChainAnchor ? 2.4 : 1.8,
        color: isMoving ? 0xf59e0b : isChainAnchor ? 0x34d399 : 0x38bdf8,
        alpha: 0.95,
      });
    }
    hitWrap.addChild(hit);
    container.addChild(hitWrap);
  }

  return container;
}
