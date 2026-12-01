/**
 * 《拓荒 / Terra》深空羊皮纸与微光美学色板（PixiJS 数值色）
 */
export const TERRA_PALETTE = {
  deepSpace: 0x0b0f19,
  deepSpaceSoft: 0x111827,
  parchment: 0xf4efe6,
  parchmentMuted: 0x9ca3af,
  aetherCyan: 0x38bdf8,
  amberGold: 0xf59e0b,
  brassBronze: 0xd97706,
  obsidianDark: 0x334155,
  obsidianGlow: 0x94a3b8,
  emeraldMist: 0x10b981,
  arcaneViolet: 0xa78bfa,
} as const;

/** 将 #RRGGBB 字符串安全转换为 PixiJS 24 位数值色 */
export function hexStringToNumber(hex: string, fallback: number = TERRA_PALETTE.aetherCyan): number {
  const normalized = hex.replace(/^#/, '');
  const parsed = Number.parseInt(normalized, 16);
  return Number.isNaN(parsed) ? fallback : parsed;
}
