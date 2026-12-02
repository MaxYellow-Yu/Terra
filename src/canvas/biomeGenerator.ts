import { Texture } from 'pixi.js';
import type { BiomeType, Continent } from '@/types/world';

/** 无边界大陆分块渲染尺寸（世界单位 & 纹理分辨率） */
export const CONTINENT_CHUNK_WORLD_SIZE = 720;
const CONTINENT_CHUNK_TEX_SIZE = 288;

/** Homeland 母港主岛与海洋世界覆盖范围（居中于 (0, 0)） */
export const HOMELAND_TERRAIN_WORLD_W = 2400;
export const HOMELAND_TERRAIN_WORLD_H = 1600;
const HOMELAND_TEX_W = 960;
const HOMELAND_TEX_H = 640;

/** 手绘无缝地面贴图在世界坐标中的平铺跨度（像素） */
const GROUND_TILE_WORLD_SPAN = 260;

interface RGB {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface GroundPixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

interface BiomeClimateProfile {
  readonly id: BiomeType;
  /** Minecraft 风格三维气候参数：温度 T / 湿度 H / 奇异度 W ∈ [-1, 1] */
  readonly temp: number;
  readonly humid: number;
  readonly weird: number;
  /** 暗空图册协调亮度系数（避免雪原/盐湖过曝喧宾夺主） */
  readonly luminanceScale: number;
  readonly fallbackColor: RGB;
}

const BIOME_GROUND_URLS: Readonly<Record<BiomeType, string>> = {
  emerald_plains: '/assets/grounds/ground-emerald-plains.png',
  geometric_basalt: '/assets/grounds/ground-geometric-basalt.png',
  luminous_mushroom: '/assets/grounds/ground-luminous-mushroom.png',
  permafrost_crystal: '/assets/grounds/ground-permafrost-crystal.png',
  lava_obsidian: '/assets/grounds/ground-lava-obsidian.png',
  sky_archipelago: '/assets/grounds/ground-sky-archipelago.png',
  golden_wheat: '/assets/grounds/ground-golden-wheat.png',
  mirror_salt_lake: '/assets/grounds/ground-mirror-salt-lake.png',
  sakura_valley: '/assets/grounds/ground-sakura-valley.png',
  stardust_crater: '/assets/grounds/ground-stardust-crater.png',
};

const BIOME_PROFILES: readonly BiomeClimateProfile[] = [
  {
    id: 'emerald_plains',
    temp: 0.15,
    humid: 0.35,
    weird: -0.25,
    luminanceScale: 0.62,
    fallbackColor: { r: 42, g: 96, b: 68 },
  },
  {
    id: 'geometric_basalt',
    temp: -0.1,
    humid: -0.3,
    weird: 0.1,
    luminanceScale: 0.72,
    fallbackColor: { r: 48, g: 58, b: 74 },
  },
  {
    id: 'luminous_mushroom',
    temp: 0.25,
    humid: 0.85,
    weird: 0.65,
    luminanceScale: 0.78,
    fallbackColor: { r: 30, g: 72, b: 92 },
  },
  {
    id: 'permafrost_crystal',
    temp: -0.85,
    humid: 0.2,
    weird: 0.25,
    luminanceScale: 0.54,
    fallbackColor: { r: 78, g: 118, b: 148 },
  },
  {
    id: 'lava_obsidian',
    temp: 0.9,
    humid: -0.8,
    weird: 0.55,
    luminanceScale: 0.84,
    fallbackColor: { r: 62, g: 34, b: 32 },
  },
  {
    id: 'sky_archipelago',
    temp: -0.2,
    humid: 0.55,
    weird: 0.8,
    luminanceScale: 0.52,
    fallbackColor: { r: 66, g: 92, b: 124 },
  },
  {
    id: 'golden_wheat',
    temp: 0.65,
    humid: -0.15,
    weird: -0.45,
    luminanceScale: 0.62,
    fallbackColor: { r: 124, g: 94, b: 44 },
  },
  {
    id: 'mirror_salt_lake',
    temp: -0.4,
    humid: -0.65,
    weird: -0.1,
    luminanceScale: 0.52,
    fallbackColor: { r: 88, g: 112, b: 132 },
  },
  {
    id: 'sakura_valley',
    temp: 0.4,
    humid: 0.6,
    weird: 0.15,
    luminanceScale: 0.64,
    fallbackColor: { r: 94, g: 64, b: 78 },
  },
  {
    id: 'stardust_crater',
    temp: -0.5,
    humid: 0.1,
    weird: 0.9,
    luminanceScale: 0.76,
    fallbackColor: { r: 52, g: 46, b: 92 },
  },
];

const PROFILE_BY_ID = new Map<BiomeType, BiomeClimateProfile>(
  BIOME_PROFILES.map((p) => [p.id, p]),
);

const groundPixelBuffers = new Map<BiomeType, GroundPixelBuffer>();
let groundPreloadPromise: Promise<void> | null = null;

function loadImageToPixelBuffer(url: string): Promise<GroundPixelBuffer | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const size = 160;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0, size, size);
      const imgData = ctx.getImageData(0, 0, size, size);
      resolve({ width: size, height: size, data: imgData.data });
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * 预加载全部 10 种手绘无缝地面贴图至内存像素缓冲，
 * 供多生物群系高斯权重融合采样器直接混合真实手绘水彩笔触。
 */
export function preloadBiomeGroundTextures(): Promise<void> {
  if (groundPreloadPromise) {
    return groundPreloadPromise;
  }
  const entries = Object.entries(BIOME_GROUND_URLS) as readonly [BiomeType, string][];
  groundPreloadPromise = Promise.all(
    entries.map(async ([biomeId, url]) => {
      const buf = await loadImageToPixelBuffer(url);
      if (buf) {
        groundPixelBuffers.set(biomeId, buf);
      }
    }),
  ).then(() => {
    // 贴图加载完毕后清空可能提前生成的占位缓存
    continentChunkCache.clear();
    cachedHomelandTerrainTexture = null;
  });
  return groundPreloadPromise;
}

/** 从手绘无缝地面贴图缓冲中进行周期双线性采样 */
function sampleGroundTileRGB(
  profile: BiomeClimateProfile,
  worldX: number,
  worldY: number,
): RGB {
  const buf = groundPixelBuffers.get(profile.id);
  if (!buf) {
    return profile.fallbackColor;
  }
  const w = buf.width;
  const h = buf.height;
  const u = (((worldX / GROUND_TILE_WORLD_SPAN) % 1) + 1) % 1;
  const v = (((worldY / GROUND_TILE_WORLD_SPAN) % 1) + 1) % 1;
  const fx = u * w;
  const fy = v * h;
  const x0 = Math.floor(fx) % w;
  const y0 = Math.floor(fy) % h;
  const x1 = (x0 + 1) % w;
  const y1 = (y0 + 1) % h;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const d = buf.data;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const lum = profile.luminanceScale;
  return {
    r: ((d[i00] ?? 0) * w00 + (d[i10] ?? 0) * w10 + (d[i01] ?? 0) * w01 + (d[i11] ?? 0) * w11) * lum,
    g: ((d[i00 + 1] ?? 0) * w00 + (d[i10 + 1] ?? 0) * w10 + (d[i01 + 1] ?? 0) * w01 + (d[i11 + 1] ?? 0) * w11) * lum,
    b: ((d[i00 + 2] ?? 0) * w00 + (d[i10 + 2] ?? 0) * w10 + (d[i01 + 2] ?? 0) * w01 + (d[i11 + 2] ?? 0) * w11) * lum,
  };
}

function hashStringSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 快速确定性 2D 网格哈希 ∈ [0, 1] */
function hash2D(ix: number, iy: number, seed: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** C2 连续 2D 值噪声 ∈ [-1, 1] */
function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const u = quintic(fx);
  const v = quintic(fy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  const lerped = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  return lerped * 2 - 1;
}

/** 多倍频分形布朗运动（fBm） */
function fbm2D(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise2D(x * freq, y * freq, seed + i * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export interface BiomeSample {
  readonly dominantBiome: BiomeType;
  readonly elevation: number;
  readonly color: RGB;
}

export interface BiomePropPlacement {
  readonly id: string;
  readonly biomeType: BiomeType;
  readonly variantIndex: number;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly flipX: boolean;
  readonly tint: number;
}

const NATURAL_PROP_TINTS: readonly number[] = [
  0xffffff,
  0xf2f7eb,
  0xe7f0e6,
  0xfaf2e8,
  0xedf2fa,
];

/**
 * 借鉴 Minecraft 1.18+ Multi-Noise Biome Source：
 * 对无边界大陆全局采样三维气候噪声，并直接对 10 种手绘真实地面贴图进行高斯 Softmax 融合，
 * 实现真实水彩笔触在群系边界的平滑自然过渡。
 */
export function sampleContinentBiome(
  continentId: string,
  primaryBiome: BiomeType,
  worldX: number,
  worldY: number,
): BiomeSample {
  const seed = hashStringSeed(continentId);
  const primary = PROFILE_BY_ID.get(primaryBiome) ?? BIOME_PROFILES[1]!;

  // 1. 域扭曲（Domain Warping）：群系交界呈自然蜿蜒流形
  const nx = worldX / 680;
  const ny = worldY / 680;
  const warpX = fbm2D(nx * 1.65, ny * 1.65, seed + 17, 3) * 0.28;
  const warpY = fbm2D(nx * 1.65 + 7.3, ny * 1.65 - 4.1, seed + 53, 3) * 0.28;

  const wx = nx + warpX;
  const wy = ny + warpY;

  // 2. 无边界起伏地貌高度场
  const baseHill = fbm2D(wx * 1.55, wy * 1.55, seed + 97, 4);
  const ridge = 1 - Math.abs(fbm2D(wx * 2.6 + 2.4, wy * 2.6 - 1.9, seed + 149, 2));
  const elevation = clamp(0.42 + baseHill * 0.42 + (ridge - 0.5) * 0.34, 0.05, 1.15);

  // 3. 三维气候噪声
  const temp = clamp(
    primary.temp * 0.42 + fbm2D(wx * 1.35 + 3.1, wy * 1.35 - 2.4, seed + 211, 3) * 0.96,
    -1,
    1,
  );
  const humid = clamp(
    primary.humid * 0.42 + fbm2D(wx * 1.35 - 5.2, wy * 1.35 + 4.7, seed + 307, 3) * 0.96,
    -1,
    1,
  );
  const weird = clamp(
    primary.weird * 0.45 + fbm2D(wx * 1.5 + 8.9, wy * 1.5 + 1.3, seed + 409, 3) * 0.9,
    -1,
    1,
  );

  // 4. 高斯 Softmax 平滑融合手绘地面贴图（只采样权重 > 0.025 的群系，兼顾画质与性能）
  const invTwoSigmaSq = 1 / (2 * 0.34 * 0.34);
  let totalWeight = 0;
  let rAcc = 0;
  let gAcc = 0;
  let bAcc = 0;

  let bestWeight = -1;
  let dominantBiome: BiomeType = primaryBiome;

  // 给 UV 叠加极轻微的域扭曲，消除长距离平铺的视觉重复感
  const sampleX = worldX + warpX * 42;
  const sampleY = worldY + warpY * 42;

  for (const profile of BIOME_PROFILES) {
    const dt = temp - profile.temp;
    const dh = humid - profile.humid;
    const dw = weird - profile.weird;
    const distSq = dt * dt + dh * dh + dw * dw * 0.7;
    const prior = profile.id === primaryBiome ? 1.32 : 1.0;
    const weight = Math.exp(-distSq * invTwoSigmaSq) * prior;

    if (weight > bestWeight) {
      bestWeight = weight;
      dominantBiome = profile.id;
    }
    if (weight < 0.025) {
      continue;
    }

    const texColor = sampleGroundTileRGB(profile, sampleX, sampleY);
    rAcc += texColor.r * weight;
    gAcc += texColor.g * weight;
    bAcc += texColor.b * weight;
    totalWeight += weight;
  }

  const invW = totalWeight > 0 ? 1 / totalWeight : 1;
  return {
    dominantBiome,
    elevation,
    color: {
      r: Math.round(rAcc * invW),
      g: Math.round(gAcc * invW),
      b: Math.round(bAcc * invW),
    },
  };
}

/** 分块纹理缓存 */
const continentChunkCache = new Map<string, Texture>();

export function getOrCreateContinentChunkTexture(
  continent: Continent,
  chunkX: number,
  chunkY: number,
): Texture {
  const cacheKey = `${continent.id}:${continent.biomeType}:${chunkX}:${chunkY}`;
  const cached = continentChunkCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const canvas = document.createElement('canvas');
  canvas.width = CONTINENT_CHUNK_TEX_SIZE;
  canvas.height = CONTINENT_CHUNK_TEX_SIZE;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const imgData = ctx.createImageData(
      CONTINENT_CHUNK_TEX_SIZE,
      CONTINENT_CHUNK_TEX_SIZE,
    );
    const data = imgData.data;

    const gridW = CONTINENT_CHUNK_TEX_SIZE + 2;
    const elevGrid = new Float32Array(gridW * gridW);

    const originWorldX = chunkX * CONTINENT_CHUNK_WORLD_SIZE;
    const originWorldY = chunkY * CONTINENT_CHUNK_WORLD_SIZE;
    const worldStep = CONTINENT_CHUNK_WORLD_SIZE / CONTINENT_CHUNK_TEX_SIZE;

    for (let gy = 0; gy < gridW; gy += 1) {
      const worldY = originWorldY + (gy - 1) * worldStep;
      for (let gx = 0; gx < gridW; gx += 1) {
        const worldX = originWorldX + (gx - 1) * worldStep;
        const sample = sampleContinentBiome(
          continent.id,
          continent.biomeType,
          worldX,
          worldY,
        );
        elevGrid[gy * gridW + gx] = sample.elevation;

        if (
          gx >= 1 &&
          gx <= CONTINENT_CHUNK_TEX_SIZE &&
          gy >= 1 &&
          gy <= CONTINENT_CHUNK_TEX_SIZE
        ) {
          const px = gx - 1;
          const py = gy - 1;
          const p = (py * CONTINENT_CHUNK_TEX_SIZE + px) * 4;
          data[p] = sample.color.r;
          data[p + 1] = sample.color.g;
          data[p + 2] = sample.color.b;
          data[p + 3] = 255;
        }
      }
    }

    // 柔和西北向地形明暗起伏，增强自然山坡立体感（不盖掉手绘地表笔触）
    for (let py = 0; py < CONTINENT_CHUNK_TEX_SIZE; py += 1) {
      const gy = py + 1;
      for (let px = 0; px < CONTINENT_CHUNK_TEX_SIZE; px += 1) {
        const gx = px + 1;
        const gIdx = gy * gridW + gx;
        const e = elevGrid[gIdx] ?? 0.5;
        const eL = elevGrid[gIdx - 1] ?? e;
        const eR = elevGrid[gIdx + 1] ?? e;
        const eU = elevGrid[gIdx - gridW] ?? e;
        const eD = elevGrid[gIdx + gridW] ?? e;

        const slopeX = (eR - eL) * 22;
        const slopeY = (eD - eU) * 22;
        const shade = clamp(1.0 + (-slopeX - slopeY) * 0.14, 0.82, 1.16);

        const p = (py * CONTINENT_CHUNK_TEX_SIZE + px) * 4;
        data[p] = clamp(Math.round((data[p] ?? 0) * shade), 0, 255);
        data[p + 1] = clamp(Math.round((data[p + 1] ?? 0) * shade), 0, 255);
        data[p + 2] = clamp(Math.round((data[p + 2] ?? 0) * shade), 0, 255);
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  const texture = Texture.from(canvas);
  continentChunkCache.set(cacheKey, texture);
  return texture;
}

/**
 * 为无边界大陆分块生成更小巧、更丰富且随机分布的群系植被/特征物件（含多变体索引与微调色温），
 * 搭配地面接触阴影自然融入背景手绘地形。
 */
export function getContinentChunkProps(
  continent: Continent,
  chunkX: number,
  chunkY: number,
): readonly BiomePropPlacement[] {
  const seed = hashStringSeed(`${continent.id}:props-v2`);
  const result: BiomePropPlacement[] = [];
  const cellsPerAxis = 5;
  const cellSize = CONTINENT_CHUNK_WORLD_SIZE / cellsPerAxis;
  const originX = chunkX * CONTINENT_CHUNK_WORLD_SIZE;
  const originY = chunkY * CONTINENT_CHUNK_WORLD_SIZE;

  for (let cy = 0; cy < cellsPerAxis; cy += 1) {
    for (let cx = 0; cx < cellsPerAxis; cx += 1) {
      const gx = chunkX * cellsPerAxis + cx;
      const gy = chunkY * cellsPerAxis + cy;
      const prob = hash2D(gx, gy, seed + 31);
      if (prob < 0.32) {
        continue;
      }

      const jx = (hash2D(gx, gy, seed + 71) - 0.5) * cellSize * 0.82;
      const jy = (hash2D(gx, gy, seed + 113) - 0.5) * cellSize * 0.82;
      const worldX = originX + (cx + 0.5) * cellSize + jx;
      const worldY = originY + (cy + 0.5) * cellSize + jy;

      const sample = sampleContinentBiome(
        continent.id,
        continent.biomeType,
        worldX,
        worldY,
      );
      const scale = 0.62 + hash2D(gx, gy, seed + 179) * 0.44;
      const flipX = hash2D(gx, gy, seed + 223) > 0.5;
      const variantIndex = Math.floor(hash2D(gx, gy, seed + 311) * 12);
      const tint =
        NATURAL_PROP_TINTS[
          Math.floor(hash2D(gx, gy, seed + 419) * NATURAL_PROP_TINTS.length)
        ] ?? 0xffffff;

      result.push({
        id: `${chunkX}:${chunkY}:${cx}:${cy}`,
        biomeType: sample.dominantBiome,
        variantIndex,
        x: Math.round(worldX),
        y: Math.round(worldY),
        scale,
        flipX,
        tint,
      });
    }
  }

  return result;
}

// ============================================================================
// Homeland 母港：真实手绘地表贴图融合 + 碧蓝海湾 + 更小更丰富的独立林木
// ============================================================================

export interface HomelandFogZone {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

const HOMELAND_SEED = 20261125;

export function sampleHomelandTerrain(
  worldX: number,
  worldY: number,
): { readonly elevation: number; readonly biomeType: BiomeType; readonly color: RGB } {
  const nx = worldX / 660;
  const ny = worldY / 450;

  const warpX = fbm2D(nx * 1.85, ny * 1.85, HOMELAND_SEED + 17, 3) * 0.22;
  const warpY = fbm2D(nx * 1.85 + 6.4, ny * 1.85 - 3.7, HOMELAND_SEED + 53, 3) * 0.22;
  const wx = nx + warpX;
  const wy = ny + warpY;

  const radialDist = Math.hypot(wx * 0.96, wy * 1.04);
  const coastNoise = fbm2D(wx * 2.2, wy * 2.2, HOMELAND_SEED + 97, 4) * 0.2;

  // 在西南中心偏下塑造避风港湾，让中心初始已探索圈 `(0,0)` 直接涵盖清晰碧蓝海洋水面
  const coveDx = (worldX + 165) / 172;
  const coveDy = (worldY - 96) / 128;
  const coveIndent = Math.exp(-(coveDx * coveDx + coveDy * coveDy)) * 0.72;

  const elevation = 1.0 - radialDist + coastNoise - coveIndent;

  // 海洋区域颜色（清澈碧蓝海湾向深海靛蓝平滑过渡）
  if (elevation <= 0) {
    const depth = clamp(-elevation, 0, 1.35);
    const wave =
      (Math.sin(worldX * 0.065 + worldY * 0.036 + coastNoise * 12) + 1) * 0.5;
    const shoreMix = Math.exp(-depth * 6.5);
    const r = Math.round(10 + shoreMix * 24 + wave * 9);
    const g = Math.round(32 + shoreMix * 96 + wave * 15);
    const b = Math.round(68 + shoreMix * 112 + wave * 18);
    return {
      elevation,
      biomeType: 'emerald_plains',
      color: { r, g, b },
    };
  }

  // 柔和沙滩浅滩带（与草地自然过渡）
  if (elevation < 0.055) {
    const sandMix = clamp(elevation / 0.055, 0, 1);
    const grass = sampleGroundTileRGB(
      PROFILE_BY_ID.get('emerald_plains')!,
      worldX + warpX * 36,
      worldY + warpY * 36,
    );
    const wave = (valueNoise2D(worldX * 0.14, worldY * 0.14, HOMELAND_SEED + 701) + 1) * 0.5;
    const sandR = 132 + wave * 12;
    const sandG = 122 + wave * 10;
    const sandB = 92 + wave * 6;
    return {
      elevation,
      biomeType: 'emerald_plains',
      color: {
        r: Math.round(sandR * (1 - sandMix) + grass.r * sandMix),
        g: Math.round(sandG * (1 - sandMix) + grass.g * sandMix),
        b: Math.round(sandB * (1 - sandMix) + grass.b * sandMix),
      },
    };
  }

  // 陆地区域：以手绘翡翠草地为主，外围平滑过渡至樱花溪谷、黄金麦坪、盐晶湾等群系
  const temp = clamp(
    0.18 + (worldY / 540) * 0.48 + fbm2D(wx * 1.4, wy * 1.4, HOMELAND_SEED + 211, 3) * 0.68,
    -1,
    1,
  );
  const humid = clamp(
    0.35 + (worldX / 680) * 0.25 + fbm2D(wx * 1.4 - 3.1, wy * 1.4 + 2.8, HOMELAND_SEED + 307, 3) * 0.68,
    -1,
    1,
  );
  const weird = clamp(
    -0.15 + fbm2D(wx * 1.6 + 5.2, wy * 1.6 - 1.9, HOMELAND_SEED + 409, 3) * 0.65,
    -1,
    1,
  );

  const invTwoSigmaSq = 1 / (2 * 0.36 * 0.36);
  let totalWeight = 0;
  let rAcc = 0;
  let gAcc = 0;
  let bAcc = 0;
  let bestWeight = -1;
  let dominantBiome: BiomeType = 'emerald_plains';

  const allowedHomelandBiomes: readonly BiomeClimateProfile[] = BIOME_PROFILES.filter(
    (b) =>
      b.id === 'emerald_plains' ||
      b.id === 'sakura_valley' ||
      b.id === 'golden_wheat' ||
      b.id === 'mirror_salt_lake' ||
      b.id === 'permafrost_crystal' ||
      b.id === 'luminous_mushroom',
  );

  const sampleX = worldX + warpX * 36;
  const sampleY = worldY + warpY * 36;

  for (const profile of allowedHomelandBiomes) {
    const dt = temp - profile.temp;
    const dh = humid - profile.humid;
    const dw = weird - profile.weird;
    const distSq = dt * dt + dh * dh + dw * dw * 0.6;
    const prior = profile.id === 'emerald_plains' ? 1.85 : 0.85;
    const weight = Math.exp(-distSq * invTwoSigmaSq) * prior;

    if (weight > bestWeight) {
      bestWeight = weight;
      dominantBiome = profile.id;
    }
    if (weight < 0.025) {
      continue;
    }

    const texColor = sampleGroundTileRGB(profile, sampleX, sampleY);
    rAcc += texColor.r * weight;
    gAcc += texColor.g * weight;
    bAcc += texColor.b * weight;
    totalWeight += weight;
  }

  const invW = totalWeight > 0 ? 1 / totalWeight : 1;
  return {
    elevation,
    biomeType: dominantBiome,
    color: {
      r: Math.round(rAcc * invW),
      g: Math.round(gAcc * invW),
      b: Math.round(bAcc * invW),
    },
  };
}

export function isHomelandLandAt(worldX: number, worldY: number): boolean {
  return sampleHomelandTerrain(worldX, worldY).elevation > 0.015;
}

export interface HomelandCoastlineSample {
  readonly isCoastline: boolean;
  readonly waterDirX: number;
  readonly waterDirY: number;
}

/**
 * 检测某坐标是否位于主岛「海陆衔接处」（海岸浅滩边缘），并计算朝向邻近海域的单位方向向量：
 * 用于星海船坞（wonder_harbor_dock）的放置/移动校验，以及让探索者帆船自动停泊在船坞旁的深水侧。
 */
export function sampleHomelandCoastline(
  worldX: number,
  worldY: number,
): HomelandCoastlineSample {
  const centerElev = sampleHomelandTerrain(worldX, worldY).elevation;
  let hasLand = centerElev > 0.015;
  let hasWater = centerElev <= 0.0;
  let minElev = Number.POSITIVE_INFINITY;
  let bestWaterDx = -0.82;
  let bestWaterDy = 0.57;

  const sampleR = 38;
  for (let i = 0; i < 12; i += 1) {
    const ang = (Math.PI * 2 * i) / 12;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const elev = sampleHomelandTerrain(worldX + dx * sampleR, worldY + dy * sampleR).elevation;
    if (elev > 0.02) {
      hasLand = true;
    }
    if (elev <= 0.0) {
      hasWater = true;
    }
    if (elev < minElev) {
      minElev = elev;
      bestWaterDx = dx;
      bestWaterDy = dy;
    }
  }

  const isCoastline =
    centerElev >= -0.14 && centerElev <= 0.22 && hasLand && hasWater;
  return {
    isCoastline,
    waterDirX: bestWaterDx,
    waterDirY: bestWaterDy,
  };
}

/** 依据星海船坞坐标，自动计算停泊在旁侧水域的探索者帆船锚点与离港航向 */
export function getShipAnchorForDock(
  dockX: number,
  dockY: number,
): {
  readonly shipX: number;
  readonly shipY: number;
  readonly sailDirX: number;
  readonly sailDirY: number;
} {
  const coast = sampleHomelandCoastline(dockX, dockY);
  const shipX = Math.round(dockX + coast.waterDirX * 52);
  const shipY = Math.round(dockY + coast.waterDirY * 42);
  return {
    shipX,
    shipY,
    sailDirX: coast.waterDirX,
    sailDirY: coast.waterDirY,
  };
}

/** 默认西南避风湾海岸线锚点（供星海船坞初次预生成使用） */
export const DEFAULT_HARBOR_DOCK_POS = { x: -136, y: 78 } as const;

let cachedHomelandTerrainTexture: Texture | null = null;

export function getOrCreateHomelandTerrainTexture(): Texture {
  if (cachedHomelandTerrainTexture) {
    return cachedHomelandTerrainTexture;
  }

  const canvas = document.createElement('canvas');
  canvas.width = HOMELAND_TEX_W;
  canvas.height = HOMELAND_TEX_H;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const imgData = ctx.createImageData(HOMELAND_TEX_W, HOMELAND_TEX_H);
    const data = imgData.data;
    const elevGrid = new Float32Array(HOMELAND_TEX_W * HOMELAND_TEX_H);

    for (let py = 0; py < HOMELAND_TEX_H; py += 1) {
      const worldY = (py / HOMELAND_TEX_H - 0.5) * HOMELAND_TERRAIN_WORLD_H;
      for (let px = 0; px < HOMELAND_TEX_W; px += 1) {
        const worldX = (px / HOMELAND_TEX_W - 0.5) * HOMELAND_TERRAIN_WORLD_W;
        const sample = sampleHomelandTerrain(worldX, worldY);
        const idx = py * HOMELAND_TEX_W + px;
        elevGrid[idx] = sample.elevation;

        const p = idx * 4;
        data[p] = sample.color.r;
        data[p + 1] = sample.color.g;
        data[p + 2] = sample.color.b;
        data[p + 3] = 255;
      }
    }

    for (let py = 1; py < HOMELAND_TEX_H - 1; py += 1) {
      for (let px = 1; px < HOMELAND_TEX_W - 1; px += 1) {
        const idx = py * HOMELAND_TEX_W + px;
        const e = elevGrid[idx] ?? 0;
        const eL = elevGrid[idx - 1] ?? e;
        const eR = elevGrid[idx + 1] ?? e;
        const eU = elevGrid[idx - HOMELAND_TEX_W] ?? e;
        const eD = elevGrid[idx + HOMELAND_TEX_W] ?? e;

        const slopeX = (eR - eL) * 20;
        const slopeY = (eD - eU) * 20;
        const shade =
          e > 0 ? clamp(1.0 + (-slopeX - slopeY) * 0.13, 0.84, 1.15) : 1.0;

        // 海岸浪花边线
        const isFoam = e > -0.025 && e <= 0.015;

        const p = idx * 4;
        let r = (data[p] ?? 0) * shade;
        let g = (data[p + 1] ?? 0) * shade;
        let b = (data[p + 2] ?? 0) * shade;

        if (isFoam) {
          r = r * 0.55 + 186 * 0.45;
          g = g * 0.55 + 230 * 0.45;
          b = b * 0.55 + 253 * 0.45;
        }

        data[p] = clamp(Math.round(r), 0, 255);
        data[p + 1] = clamp(Math.round(g), 0, 255);
        data[p + 2] = clamp(Math.round(b), 0, 255);
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  cachedHomelandTerrainTexture = Texture.from(canvas);
  return cachedHomelandTerrainTexture;
}

let cachedHomelandProps: readonly BiomePropPlacement[] | null = null;

/** 在 Homeland 主岛陆地上自然散布更小巧、更丰富的无草皮松树、橡树与苔石蕨丛 */
export function getHomelandFloraProps(): readonly BiomePropPlacement[] {
  if (cachedHomelandProps) {
    return cachedHomelandProps;
  }

  const props: BiomePropPlacement[] = [];
  const stepX = 56;
  const stepY = 50;

  for (let gy = -8; gy <= 8; gy += 1) {
    for (let gx = -12; gx <= 12; gx += 1) {
      const prob = hash2D(gx, gy, HOMELAND_SEED + 31);
      if (prob < 0.34) {
        continue;
      }
      const wx = gx * stepX + (hash2D(gx, gy, HOMELAND_SEED + 71) - 0.5) * 42;
      const wy = gy * stepY + (hash2D(gx, gy, HOMELAND_SEED + 113) - 0.5) * 38;

      // 保持核心广场区 `(0, 0)` 半径 115px 内相对开阔，便于展示初始建筑群与灵兽
      if (Math.hypot(wx, wy) < 115) {
        continue;
      }

      const sample = sampleHomelandTerrain(wx, wy);
      if (sample.elevation <= 0.08) {
        continue;
      }

      const variantIndex = Math.floor(hash2D(gx, gy, HOMELAND_SEED + 311) * 12);
      const tint =
        NATURAL_PROP_TINTS[
          Math.floor(hash2D(gx, gy, HOMELAND_SEED + 419) * NATURAL_PROP_TINTS.length)
        ] ?? 0xffffff;

      props.push({
        id: `homeland-prop:${gx}:${gy}`,
        biomeType: sample.biomeType,
        variantIndex,
        x: Math.round(wx),
        y: Math.round(wy),
        scale: 0.62 + hash2D(gx, gy, HOMELAND_SEED + 193) * 0.44,
        flipX: hash2D(gx, gy, HOMELAND_SEED + 251) > 0.5,
        tint,
      });
    }
  }

  cachedHomelandProps = props;
  return props;
}

const PRESET_HOMELAND_FRONTIERS: readonly Omit<HomelandFogZone, 'id'>[] = [
  { label: '西麓苍翠森林', x: -245, y: -115, radius: 215 },
  { label: '北崖星象台地', x: 65, y: -235, radius: 225 },
  { label: '东隅樱花溪谷', x: 305, y: -40, radius: 230 },
  { label: '南岸金麦台地', x: 185, y: 215, radius: 220 },
  { label: '西北林海秘境', x: -395, y: -215, radius: 220 },
  { label: '东北晶岩高岭', x: 365, y: -225, radius: 225 },
  { label: '东南镜盐浅湾', x: 405, y: 165, radius: 225 },
  { label: '西南海岸灯塔角', x: -345, y: 205, radius: 220 },
];

export function getHomelandExpansionZones(
  islandExpansionCount: number,
): readonly HomelandFogZone[] {
  const count = Math.max(1, islandExpansionCount);
  const zones: HomelandFogZone[] = [
    {
      id: '__homeland_center__',
      label: '母港核心森林与海湾',
      x: 0,
      y: 0,
      radius: 285,
    },
  ];

  for (let i = 1; i < count; i += 1) {
    const preset = PRESET_HOMELAND_FRONTIERS[i - 1];
    if (preset) {
      zones.push({
        id: `__homeland_frontier_${i}__`,
        ...preset,
      });
    } else {
      const idx = i - PRESET_HOMELAND_FRONTIERS.length;
      const angle = idx * 0.92;
      const dist = 480 + Math.floor(idx / 7) * 140;
      zones.push({
        id: `__homeland_frontier_${i}__`,
        label: `外围开拓区 #${i}`,
        x: Math.round(Math.cos(angle) * dist),
        y: Math.round(Math.sin(angle) * dist * 0.72),
        radius: 215,
      });
    }
  }

  return zones;
}
