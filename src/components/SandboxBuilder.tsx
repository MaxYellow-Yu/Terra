import { useEffect, useState } from 'react';
import {
  Lock,
  Moon,
  MousePointerSquareDashed,
  RotateCw,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  BUILDING_CATALOG,
  canAffordCost,
  getBuildingPopulationBonus,
  getMaxPavilionLevel,
  isBlueprintUnlocked,
  type BuildingBlueprintDef,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import { CIVILIZATION_STYLE_META, type BuildingModuleType } from '@/types/world';

type BuilderCategory = 'all' | 'civ_style' | 'monument' | BuildingModuleType;

const CATEGORY_TABS: readonly {
  readonly id: BuilderCategory;
  readonly label: string;
}[] = [
  { id: 'all', label: '全部' },
  { id: 'road', label: '道路' },
  { id: 'wall', label: '城墙' },
  { id: 'structure', label: '建筑' },
  { id: 'civ_style', label: '文明图纸' },
  { id: 'monument', label: '通关纪念碑' },
  { id: 'nature', label: '景观' },
  { id: 'light', label: '光源' },
  { id: 'wonder', label: '奇观' },
];

function formatCompactCost(def: BuildingBlueprintDef): string {
  const parts: string[] = [];
  if (def.cost.aether) parts.push(`${def.cost.aether}以太`);
  if (def.cost.stardust) parts.push(`${def.cost.stardust}星尘`);
  if (def.cost.obsidian) parts.push(`${def.cost.obsidian}黑曜`);
  return parts.length > 0 ? parts.join('·') : '免费';
}

/**
 * 【Homeland 母港】底部无限模块化沙盒建造工具栏（SandboxBuilder）
 *
 * - 支持基础构件、五大特殊功能建筑（博物院/时光邮局/炼金温室/蓝图藏经阁/观象台）以及八大文明风格图纸解锁建造；
 * - 未解锁的文明风格图纸展示清晰锁态与获取线索（探索对应风格大陆开宝箱或完成赏金）。
 */
const EMPTY_CLEARED_CONTINENTS: readonly never[] = [];

export function SandboxBuilder() {
  const [activeCategory, setActiveCategory] = useState<BuilderCategory>('all');

  const homelandDockMode = useWorldStore((s) => s.homelandDockMode);
  const resources = useWorldStore((s) => s.habitState.resources);
  const buildings = useWorldStore((s) => s.buildings);
  const unlockedBlueprints = useWorldStore((s) => s.unlockedBlueprints);
  const clearedContinents = useWorldStore((s) => s.clearedContinents ?? EMPTY_CLEARED_CONTINENTS);
  const activeBuildBrush = useWorldStore((s) => s.activeBuildBrush);
  const buildRotation = useWorldStore((s) => s.buildRotation);
  const isNightMode = useWorldStore((s) => s.isNightMode);
  const lastBuildFeedback = useWorldStore((s) => s.lastBuildFeedback);

  const setHomelandDockMode = useWorldStore((s) => s.setHomelandDockMode);
  const setActiveBuildBrush = useWorldStore((s) => s.setActiveBuildBrush);
  const setBuildFeedback = useWorldStore((s) => s.setBuildFeedback);
  const cycleBuildRotation = useWorldStore((s) => s.cycleBuildRotation);
  const toggleNightMode = useWorldStore((s) => s.toggleNightMode);
  const clearBuildFeedback = useWorldStore((s) => s.clearBuildFeedback);

  // 快捷键：Esc 退出画笔，R 顺时针旋转 90°
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.target instanceof HTMLInputElement ||
        ev.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (ev.key === 'Escape' && activeBuildBrush) {
        setActiveBuildBrush(null);
      } else if (ev.key.toLowerCase() === 'r' && activeBuildBrush) {
        ev.preventDefault();
        cycleBuildRotation();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeBuildBrush, setActiveBuildBrush, cycleBuildRotation]);

  useEffect(() => {
    if (!lastBuildFeedback) {
      return;
    }
    const timer = window.setTimeout(() => {
      clearBuildFeedback();
    }, 3800);
    return () => window.clearTimeout(timer);
  }, [lastBuildFeedback, clearBuildFeedback]);

  const pavilionLevel = getMaxPavilionLevel(buildings);

  const filteredModules = BUILDING_CATALOG.filter((item) => {
    if (item.isPrebuiltCore) return false;
    // 严格藏经阁层数门控：藏经阁有几层，底部建造栏就仅展示并允许建造对应层数的文明图纸建筑
    if (item.requiredCivStyle && !item.isMonument) {
      const reqLvl = item.requiredPavilionLevel ?? 1;
      if (pavilionLevel < reqLvl) {
        return false;
      }
    }
    if (activeCategory === 'all') return true;
    if (activeCategory === 'monument') return Boolean(item.isMonument);
    if (activeCategory === 'civ_style') return Boolean(item.requiredCivStyle) && !item.isMonument;
    if (activeCategory === 'structure') {
      return (item.moduleType === 'structure' || Boolean(item.functionalKind)) && !item.isMonument;
    }
    return item.moduleType === activeCategory;
  });

  const selectedDef = activeBuildBrush
    ? BUILDING_CATALOG.find((item) => item.moduleCode === activeBuildBrush.moduleCode)
    : null;

  const handleToggleBrush = (def: BuildingBlueprintDef) => {
    if (!isBlueprintUnlocked(def, unlockedBlueprints, clearedContinents)) {
      const styleLabel = def.requiredCivStyle
        ? CIVILIZATION_STYLE_META[def.requiredCivStyle].label
        : '对应风格';
      if (def.isMonument) {
        setBuildFeedback(
          `「${def.label}」为大陆通关免费纪念碑：通关任意一座「${styleLabel}」大陆后自动解锁并免费建造！`,
        );
      } else {
        const reqLvl = def.requiredPavilionLevel ?? 1;
        const levelHint =
          pavilionLevel < reqLvl
            ? `需先将「东方蓝图藏经阁」加盖至 ${reqLvl} 层（当前 ${pavilionLevel} 层），再`
            : '请';
        setBuildFeedback(
          `「${def.label}」图纸尚未解锁：${levelHint}前往「${styleLabel}」大陆开宝箱、完成赏金或远航探索获得！`,
        );
      }
      return;
    }
    if (activeBuildBrush?.moduleCode === def.moduleCode) {
      setActiveBuildBrush(null);
    } else {
      setActiveBuildBrush({
        moduleType: def.moduleType,
        moduleCode: def.moduleCode,
        label: def.label,
      });
    }
  };

  // 互斥控制：仅在 homelandDockMode === 'build' 时展开模块化建造栏（收起态和 RTS 态由同级底部胶囊栏承载）
  if (homelandDockMode !== 'build') {
    return null;
  }

  return (
    <div className="pointer-events-auto flex w-full max-w-[calc(100vw-1rem)] flex-col items-center gap-1.5 sm:gap-2 lg:w-auto lg:max-w-[780px]">
      {/* 建造提示或状态反馈条 */}
      {(lastBuildFeedback || selectedDef) && (
        <div className="flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-2xl border border-[#38BDF8]/35 bg-[#0B0F19]/92 px-3 py-1 text-center text-[10.5px] text-[#E0F2FE] backdrop-blur-md shadow-lg sm:rounded-full sm:px-3.5 sm:text-[11px]">
          {lastBuildFeedback ? (
            <span>{lastBuildFeedback}</span>
          ) : selectedDef ? (
            <>
              <strong className="text-[#38BDF8]">{selectedDef.label}</strong>
              <span className="hidden text-[#F4EFE6]/75 sm:inline">{selectedDef.description}</span>
              <span className="rounded bg-[#F4EFE6]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#FDE68A]">
                {selectedDef.autoTile
                  ? '连接段按长度计费 · 点击主岛落位'
                  : `朝向 ${buildRotation}° · 点击主岛落位`}
              </span>
            </>
          ) : null}
        </div>
      )}

      {/* 主建造底座 */}
      <div className="relative w-full rounded-2xl border border-[#F4EFE6]/18 bg-[#0F1729]/88 px-2.5 pb-2.5 pt-2 backdrop-blur-xl shadow-[0_14px_44px_rgba(0,0,0,0.68)] sm:px-4 sm:pb-3 sm:pt-2.5">
        {/* 顶行：分类筛选 + 旋转按钮 + 昼夜光源切换 + 收起按钮 */}
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={`shrink-0 rounded-md px-2 py-0.5 text-[10.5px] transition ${
                  activeCategory === tab.id
                    ? 'bg-[#38BDF8]/22 font-medium text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                    : 'text-[#F4EFE6]/55 hover:bg-[#F4EFE6]/8 hover:text-[#F4EFE6]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => cycleBuildRotation()}
              title="顺时针旋转当前建造朝向（快捷键 R）"
              className="inline-flex items-center gap-1 rounded-md border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-1.5 py-0.5 text-[10px] text-[#F4EFE6]/80 transition hover:border-[#38BDF8]/40 hover:text-white sm:px-2 sm:text-[10.5px]"
            >
              <RotateCw className="h-3 w-3 text-[#38BDF8]" />
              <span>{buildRotation}°</span>
            </button>

            <button
              type="button"
              onClick={() => toggleNightMode()}
              title="切换夜间微光模式，观赏灯笼、荧光柳树与光轨的柔和光晕"
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition sm:px-2 sm:text-[10.5px] ${
                isNightMode
                  ? 'border-[#F59E0B]/40 bg-[#F59E0B]/16 text-[#FEF3C7]'
                  : 'border-[#F4EFE6]/14 bg-[#F4EFE6]/6 text-[#F4EFE6]/80 hover:text-white'
              }`}
            >
              {isNightMode ? (
                <>
                  <Moon className="h-3 w-3 text-[#F59E0B]" />
                  <span className="hidden sm:inline">夜间微光</span>
                </>
              ) : (
                <>
                  <Sun className="h-3 w-3 text-[#38BDF8]" />
                  <span className="hidden sm:inline">星昼</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setHomelandDockMode('rts')}
              title="切换至 RTS 框选指挥栏（自动收起建造栏）"
              className="inline-flex items-center gap-1 rounded-md border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#BAE6FD] transition hover:bg-[#38BDF8]/22 sm:px-2 sm:text-[10.5px]"
            >
              <MousePointerSquareDashed className="h-3 w-3 text-[#38BDF8]" />
              <span className="hidden sm:inline">RTS指挥</span>
            </button>

            <button
              type="button"
              onClick={() => setHomelandDockMode('none')}
              className="rounded-md p-1 text-[#F4EFE6]/70 transition hover:bg-[#F4EFE6]/14 hover:text-white"
              title="收起建造栏"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 模块化构件按钮行 */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {filteredModules.map((def) => {
            const unlocked = isBlueprintUnlocked(def, unlockedBlueprints, clearedContinents);
            const isSelected = activeBuildBrush?.moduleCode === def.moduleCode;
            const affordable = unlocked && canAffordCost(resources, def.cost);
            const popBonus = getBuildingPopulationBonus(def);

            return (
              <button
                key={def.moduleCode}
                type="button"
                onClick={() => handleToggleBrush(def)}
                title={
                  unlocked
                    ? `${def.label}（${formatCompactCost(def)}${popBonus > 0 ? ` · 人口上限+${popBonus}` : ''}）· ${def.description}`
                    : `未解锁 · ${def.description}`
                }
                className={`group relative flex w-[72px] shrink-0 flex-col items-center rounded-xl border px-1.5 py-1.5 transition-all ${
                  !unlocked
                    ? 'border-[#F4EFE6]/10 bg-[#0D1322]/75 text-[#94A3B8]'
                    : isSelected
                      ? 'border-[#38BDF8] bg-[#38BDF8]/22 text-white shadow-[0_0_16px_rgba(56,189,248,0.42)] -translate-y-0.5'
                      : affordable
                        ? 'border-[#F4EFE6]/16 bg-[#172236]/82 text-[#F4EFE6]/90 hover:border-[#F4EFE6]/45 hover:bg-[#20304A]'
                        : 'border-[#F4EFE6]/8 bg-[#121927]/60 text-[#F4EFE6]/45 opacity-65'
                }`}
              >
                {popBonus > 0 && (
                  <span
                    className="absolute left-1 top-1 rounded bg-emerald-500/25 px-1 py-0.5 text-[7.5px] font-bold leading-none text-emerald-200"
                    title={`建造后母港居民人口上限 +${popBonus}`}
                  >
                    +{popBonus}人
                  </span>
                )}
                {!unlocked ? (
                  <Lock className="absolute right-1 top-1 h-2.5 w-2.5 text-[#F59E0B]" />
                ) : def.functionalKind ? (
                  <Sparkles className="absolute right-1 top-1 h-2.5 w-2.5 text-[#38BDF8]" />
                ) : def.autoTile ? (
                  <span
                    className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#38BDF8]"
                    title="支持链式自动连接"
                  />
                ) : def.stackable ? (
                  <span
                    className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#F59E0B]"
                    title="支持垂直堆叠多层"
                  />
                ) : null}

                <img
                  src={def.previewPath}
                  alt={def.label}
                  className={`h-8 w-8 object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.45)] ${
                    unlocked ? '' : 'opacity-40 grayscale'
                  }`}
                />
                <span className="mt-0.5 truncate text-[10px] font-medium leading-tight">
                  {def.shortLabel}
                </span>
                <span className="mt-0.5 truncate text-[8.5px] leading-none text-[#F4EFE6]/55">
                  {unlocked ? formatCompactCost(def) : '探索解锁'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
