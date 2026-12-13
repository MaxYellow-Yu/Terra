import { useWorldStore } from '@/store/useWorldStore';

/** 以太结晶（青色微光晶簇） */
function AetherCrystalIcon() {
  return (
    <svg viewBox="0 0 32 32" className="h-5 w-5 lg:h-7 lg:w-7 drop-shadow-[0_0_8px_rgba(56,189,248,0.65)]" aria-hidden="true">
      <defs>
        <linearGradient id="aetherMain" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="45%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id="aetherSide" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="100%" stopColor="#0369A1" />
        </linearGradient>
      </defs>
      {/* Left crystal */}
      <polygon points="8,11 12,15 11,26 5,24 5,15" fill="url(#aetherSide)" stroke="#082F49" strokeWidth="1.2" strokeLinejoin="round" />
      {/* Right crystal */}
      <polygon points="24,12 27,16 26,25 20,26 20,16" fill="url(#aetherSide)" stroke="#082F49" strokeWidth="1.2" strokeLinejoin="round" />
      {/* Center tall crystal */}
      <polygon points="16,3 22,11 20,28 12,28 10,11" fill="url(#aetherMain)" stroke="#082F49" strokeWidth="1.3" strokeLinejoin="round" />
      {/* Inner facet highlight */}
      <polygon points="16,5 19,11 16,25 13,11" fill="#E0F2FE" fillOpacity="0.45" />
    </svg>
  );
}

/** 灵感星尘（琥珀金色四角星） */
function StardustIcon() {
  return (
    <svg viewBox="0 0 32 32" className="h-5 w-5 lg:h-7 lg:w-7 drop-shadow-[0_0_8px_rgba(245,158,11,0.65)]" aria-hidden="true">
      <defs>
        <radialGradient id="stardustCore" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#FEF3C7" />
          <stop offset="45%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#D97706" />
        </radialGradient>
      </defs>
      <path
        d="M16 3 L19.2 12.2 L28.5 16 L19.2 19.8 L16 29 L12.8 19.8 L3.5 16 L12.8 12.2 Z"
        fill="url(#stardustCore)"
        stroke="#451A03"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="2.6" fill="#FFFBEB" fillOpacity="0.85" />
      <circle cx="24" cy="8" r="1.3" fill="#FDE68A" />
      <circle cx="8" cy="24" r="1.1" fill="#FDE68A" />
    </svg>
  );
}

/** 黑曜石碎块（暗曜棱晶） */
function ObsidianShardIcon() {
  return (
    <svg viewBox="0 0 32 32" className="h-5 w-5 lg:h-7 lg:w-7 drop-shadow-[0_0_6px_rgba(148,163,184,0.35)]" aria-hidden="true">
      <defs>
        <linearGradient id="obsidianFace" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#64748B" />
          <stop offset="45%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#090D16" />
        </linearGradient>
      </defs>
      <polygon points="10,12 13,16 12,26 7,24 7,16" fill="#1E293B" stroke="#020617" strokeWidth="1.2" strokeLinejoin="round" />
      <polygon points="17,4 24,11 22,27 13,27 12,12" fill="url(#obsidianFace)" stroke="#020617" strokeWidth="1.3" strokeLinejoin="round" />
      <polygon points="17,6 20,12 16,23 14,13" fill="#94A3B8" fillOpacity="0.32" />
      <path d="M17 5 L18.5 11" stroke="#CBD5E1" strokeWidth="1" strokeLinecap="round" strokeOpacity="0.65" />
    </svg>
  );
}

/** 顿悟碎片（紫金星棱晶：每记录 1 条顿悟产出 1 枚，用于开启大陆宝箱） */
function InsightShardIcon() {
  return (
    <svg viewBox="0 0 32 32" className="h-5 w-5 lg:h-7 lg:w-7 drop-shadow-[0_0_8px_rgba(192,132,252,0.7)]" aria-hidden="true">
      <defs>
        <linearGradient id="insightShardGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F5D0FE" />
          <stop offset="48%" stopColor="#C084FC" />
          <stop offset="100%" stopColor="#7E22CE" />
        </linearGradient>
      </defs>
      <polygon
        points="16,3 25,13 16,29 7,13"
        fill="url(#insightShardGrad)"
        stroke="#3B0764"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <polygon points="16,5 20.5,13 16,25 11.5,13" fill="#FAE8FF" fillOpacity="0.4" />
      <circle cx="24" cy="7" r="1.4" fill="#FDE68A" />
      <circle cx="8" cy="23" r="1.1" fill="#E9D5FF" />
    </svg>
  );
}

/**
 * 左上角资源胶囊（复刻概念图深空玻璃药丸）
 */
export function ResourcePill() {
  const resources = useWorldStore((s) => s.habitState.resources);
  const insightShards = resources.insightShards ?? 0;

  return (
    <div
      className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-[#F4EFE6]/16 bg-[#0F1729]/82 px-2.5 py-1.5 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.52)] lg:gap-4 lg:bg-[#0F1729]/78 lg:px-4 lg:py-2.5"
      aria-label="同源基建资源"
    >
      <div className="flex items-center gap-1 lg:gap-2" title="以太结晶【专注产出】：由专注时长产出，用于开垦基建、铺路、学院与大工程施工">
        <AetherCrystalIcon />
        <span className="font-mono text-xs font-medium tracking-wide text-[#F4EFE6] lg:text-sm">
          {resources.aether}
        </span>
      </div>

      <div className="flex items-center gap-1 lg:gap-2" title="灵感星尘【思考产出】：由顿悟笔记、点亮灯塔与脑力帆船产出，用于文明建筑、灯光氛围与奇观星辉">
        <StardustIcon />
        <span className="font-mono text-xs font-medium tracking-wide text-[#F4EFE6] lg:text-sm">
          {resources.stardust}
        </span>
      </div>

      <div className="flex items-center gap-1 lg:gap-2" title="黑曜石碎块【交付与克制产出】：由完成赏金任务与格挡走神杂念产出，用于黑曜石城墙、奇观地基与守城防线">
        <ObsidianShardIcon />
        <span className="font-mono text-xs font-medium tracking-wide text-[#F4EFE6] lg:text-sm">
          {resources.obsidian}
        </span>
      </div>

      <div
        className="flex items-center gap-1 border-l border-[#F4EFE6]/14 pl-2 lg:gap-1.5 lg:pl-3"
        title="顿悟碎片：每记录 1 条顿悟获得 1 枚，开启大陆遗迹宝箱需消耗 1 枚"
      >
        <InsightShardIcon />
        <span className="font-mono text-xs font-medium tracking-wide text-[#F3E8FF] lg:text-sm">
          {insightShards}
        </span>
      </div>
    </div>
  );
}
