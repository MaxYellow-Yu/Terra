import { ArrowLeft, Castle, Compass, Crown, Flame, Link2 } from 'lucide-react';
import { selectSelectedNode, useWorldStore } from '@/store/useWorldStore';
import { SandboxBuilder } from './SandboxBuilder';

/**
 * 底部居中上下文动作栏：
 * - 星海总览（overview）：简洁单行引导条；
 * - 大陆详图（continent）：「插下观测灯塔」「规划课程城市」「建立双生石碑」「返回星海总览」；
 * - 母港详图（homeland）：呈现无限模块化沙盒建造工具栏（SandboxBuilder）。
 */
export function ModularBuildDock() {
  const worldView = useWorldStore((s) => s.worldView);
  const interactionMode = useWorldStore((s) => s.interactionMode);
  const selectedNode = useWorldStore(selectSelectedNode);

  const setInteractionMode = useWorldStore((s) => s.setInteractionMode);
  const clearPendingChapterToPlace = useWorldStore((s) => s.clearPendingChapterToPlace);
  const startObeliskLink = useWorldStore((s) => s.startObeliskLink);
  const enterOverview = useWorldStore((s) => s.enterOverview);
  const enterHomeland = useWorldStore((s) => s.enterHomeland);
  const continents = useWorldStore((s) => s.continents);
  const enterContinent = useWorldStore((s) => s.enterContinent);

  // 1. 世界星海总览底部引导条
  if (worldView.kind === 'overview') {
    const primaryContinent = continents.find((c) => !c.isDeleted);
    return (
      <div className="pointer-events-auto no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap rounded-2xl border border-[#F4EFE6]/16 bg-[#0F1729]/86 px-2.5 py-1.5 text-[11px] text-[#F4EFE6]/85 backdrop-blur-xl shadow-[0_12px_40px_rgba(0,0,0,0.58)] sm:gap-2 sm:px-4 sm:py-2 sm:text-xs">
        <Compass className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] sm:h-4 sm:w-4" />
        <span className="hidden sm:inline">星海总览 · 点击大陆放大探索，点击母港建造</span>
        <span className="sm:hidden">点击浮岛进入</span>
        {primaryContinent && (
          <button
            type="button"
            onClick={() => enterContinent(primaryContinent.id)}
            className="shrink-0 rounded-lg bg-[#F59E0B]/22 px-2.5 py-1 text-[11px] font-medium text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 transition hover:bg-[#F59E0B]/35 sm:ml-1"
          >
            {primaryContinent.name}
          </button>
        )}
        <button
          type="button"
          onClick={() => enterHomeland()}
          className="shrink-0 rounded-lg bg-[#38BDF8]/18 px-2.5 py-1 text-[11px] font-medium text-[#E0F2FE] ring-1 ring-[#38BDF8]/35 transition hover:bg-[#38BDF8]/30"
        >
          母港建造
        </button>
      </div>
    );
  }

  // 2. 大陆内部探索动作栏
  if (worldView.kind === 'continent') {
    const isPlantBeacon = interactionMode === 'plant_beacon';
    const isPlantCity = interactionMode === 'plant_city';
    const isPlantWonder = interactionMode === 'plant_wonder';
    const isLinking = interactionMode === 'link_obelisk';

    return (
      <div className="pointer-events-auto no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto whitespace-nowrap rounded-2xl border border-[#F4EFE6]/16 bg-[#0F1729]/88 px-2 py-1.5 backdrop-blur-xl shadow-[0_14px_44px_rgba(0,0,0,0.62)] sm:gap-2 sm:px-3.5 sm:py-2.5">
        <button
          type="button"
          onClick={() => enterOverview()}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] text-[#F4EFE6]/85 transition hover:bg-[#F4EFE6]/12 hover:text-white sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs"
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">星海总览</span>
          <span className="sm:hidden">总览</span>
        </button>

        <div className="h-4 w-px shrink-0 bg-[#F4EFE6]/15 sm:h-5" />

        <button
          type="button"
          onClick={() =>
            setInteractionMode(isPlantBeacon ? 'explore' : 'plant_beacon')
          }
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs ${
            isPlantBeacon
              ? 'bg-[#38BDF8] text-[#070B16] shadow-[0_0_16px_rgba(56,189,248,0.6)]'
              : 'border border-[#38BDF8]/35 bg-[#38BDF8]/15 text-[#E0F2FE] hover:bg-[#38BDF8]/25'
          }`}
        >
          <Flame className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">{isPlantBeacon ? '取消插灯塔' : '插下观测灯塔'}</span>
          <span className="sm:hidden">{isPlantBeacon ? '取消灯塔' : '插灯塔'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (isPlantCity) {
              setInteractionMode('explore');
              clearPendingChapterToPlace();
            } else {
              clearPendingChapterToPlace();
              setInteractionMode('plant_city');
            }
          }}
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs ${
            isPlantCity
              ? 'bg-[#F59E0B] text-[#070B16] shadow-[0_0_16px_rgba(245,158,11,0.55)]'
              : 'border border-[#F59E0B]/35 bg-[#F59E0B]/15 text-[#FEF3C7] hover:bg-[#F59E0B]/25'
          }`}
        >
          <Castle className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">{isPlantCity ? '取消安放城市' : '安放城市'}</span>
          <span className="sm:hidden">{isPlantCity ? '取消城市' : '建城市'}</span>
        </button>

        <button
          type="button"
          onClick={() =>
            setInteractionMode(isPlantWonder ? 'explore' : 'plant_wonder')
          }
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs ${
            isPlantWonder
              ? 'bg-purple-400 text-[#12071F] shadow-[0_0_16px_rgba(192,132,252,0.55)]'
              : 'border border-purple-400/35 bg-purple-500/15 text-purple-100 hover:bg-purple-500/25'
          }`}
        >
          <Crown className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">{isPlantWonder ? '取消安放奇观' : '安放奇观'}</span>
          <span className="sm:hidden">{isPlantWonder ? '取消奇观' : '建奇观'}</span>
        </button>

        <button
          type="button"
          disabled={!selectedNode}
          onClick={() => {
            if (isLinking) {
              setInteractionMode('explore');
            } else if (selectedNode) {
              startObeliskLink(selectedNode.id);
            }
          }}
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs ${
            isLinking
              ? 'bg-[#38BDF8] text-[#070B16]'
              : 'border border-[#F4EFE6]/16 bg-[#1A2438]/80 text-[#F4EFE6]/90 hover:border-[#38BDF8]/45'
          }`}
        >
          <Link2 className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
          <span className="hidden sm:inline">{isLinking ? '取消连线' : '双生石碑连线'}</span>
          <span className="sm:hidden">{isLinking ? '取消连线' : '石碑连线'}</span>
        </button>
      </div>
    );
  }

  // 3. Homeland 母港详图：无限模块化沙盒建造工具栏
  return <SandboxBuilder />;
}
