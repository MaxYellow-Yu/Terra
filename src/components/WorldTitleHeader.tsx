import { ArrowLeft, Compass, Globe2, Home, RefreshCw } from 'lucide-react';
import { syncNowWithCloud } from '@/db/powerSyncManager';
import { useWorldStore } from '@/store/useWorldStore';
import { BIOME_META, CIVILIZATION_STYLE_META } from '@/types/world';

/**
 * 顶部居中世界层级导航与标题栏：
 * - 星海总览（overview）：展示「认知拓荒 / 星海总览」，列出母港与各大知识大陆，点击放大进入。
 * - 大陆详图（continent）：显示当前大陆名称与文明地貌，并提供「← 返回星海总览」按钮。
 * - 母港详图（homeland）：显示「Homeland · 开拓者母港」与「← 返回星海总览」按钮。
 */
export function WorldTitleHeader() {
  const worldView = useWorldStore((s) => s.worldView);
  const continents = useWorldStore((s) => s.continents);
  const habitState = useWorldStore((s) => s.habitState);
  const enterOverview = useWorldStore((s) => s.enterOverview);
  const enterHomeland = useWorldStore((s) => s.enterHomeland);
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const syncState = useWorldStore((s) => s.syncState);

  const visibleContinents = continents.filter((c) => !c.isDeleted);
  const activeContinent =
    worldView.kind === 'continent'
      ? visibleContinents.find((c) => c.id === worldView.continentId) ?? null
      : null;

  const heading =
    worldView.kind === 'overview'
      ? '认知拓荒'
      : worldView.kind === 'homeland'
        ? '开拓者母港'
        : (activeContinent?.name ?? '未知大陆');

  const subtitle =
    worldView.kind === 'overview'
      ? '星海总览 · 点击大陆放大探索，点击母港自由建造'
      : worldView.kind === 'homeland'
        ? `Homeland · 已开拓主岛区域 ×${habitState.islandExpansionCount}`
        : activeContinent
          ? `${CIVILIZATION_STYLE_META[activeContinent.civilizationStyle].label} · ${BIOME_META[activeContinent.biomeType].label}`
          : '';

  return (
    <div className="pointer-events-none flex flex-col items-center text-center">
      <h1 className="text-[24px] font-medium tracking-[0.14em] text-[#F4EFE6] drop-shadow-[0_2px_18px_rgba(56,189,248,0.22)]">
        {heading}
      </h1>
      <p className="mt-0.5 text-[11px] tracking-[0.08em] text-[#F4EFE6]/62">
        {subtitle}
      </p>

      {/* 层级面包屑与快捷切换胶囊 */}
      <div className="pointer-events-auto mt-2 flex items-center gap-1 rounded-full border border-[#F4EFE6]/12 bg-[#0B0F19]/75 px-1.5 py-1 backdrop-blur-md shadow-lg">
        {worldView.kind !== 'overview' ? (
          <button
            type="button"
            onClick={() => enterOverview()}
            className="inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/20 px-2.5 py-0.5 text-[11px] font-medium text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 transition hover:bg-[#38BDF8]/32"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>返回星海总览</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#38BDF8]/20 px-2.5 py-0.5 text-[11px] font-medium text-[#E0F2FE] ring-1 ring-[#38BDF8]/40">
            <Globe2 className="h-3 w-3" />
            <span>星海总览</span>
          </span>
        )}

        <div className="mx-0.5 h-3.5 w-px bg-[#F4EFE6]/15" />

        <button
          type="button"
          onClick={() => enterHomeland()}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] transition ${
            worldView.kind === 'homeland'
              ? 'bg-[#38BDF8]/20 text-[#F4EFE6] ring-1 ring-[#38BDF8]/40'
              : 'text-[#F4EFE6]/60 hover:text-[#F4EFE6]'
          }`}
        >
          <Home className="h-3 w-3" />
          <span>母港</span>
        </button>

        {visibleContinents.map((continent) => {
          const isCurrent =
            worldView.kind === 'continent' && worldView.continentId === continent.id;
          return (
            <button
              key={continent.id}
              type="button"
              onClick={() => enterContinent(continent.id)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] transition ${
                isCurrent
                  ? 'bg-[#F59E0B]/22 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45'
                  : 'text-[#F4EFE6]/60 hover:text-[#F4EFE6]'
              }`}
            >
              <Compass className="h-3 w-3" />
              <span>{continent.name}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => void syncNowWithCloud()}
          title="立即刷新并与云端同步最新数据"
          className="ml-0.5 rounded-full p-1 text-[#F4EFE6]/55 transition hover:bg-[#38BDF8]/18 hover:text-[#7DD3FC]"
        >
          <RefreshCw className={`h-3 w-3 ${syncState === 'connecting' ? 'animate-spin text-[#38BDF8]' : ''}`} />
        </button>
      </div>
    </div>
  );
}

/**
 * 移动端顶部单行可横向滑动的世界层级导航条（< md 显示）
 */
export function MobileWorldNavBar() {
  const worldView = useWorldStore((s) => s.worldView);
  const continents = useWorldStore((s) => s.continents);
  const enterOverview = useWorldStore((s) => s.enterOverview);
  const enterHomeland = useWorldStore((s) => s.enterHomeland);
  const enterContinent = useWorldStore((s) => s.enterContinent);

  const visibleContinents = continents.filter((c) => !c.isDeleted);

  return (
    <nav
      className="pointer-events-auto no-scrollbar flex w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-[#F4EFE6]/14 bg-[#0B0F19]/82 px-2 py-1.5 backdrop-blur-xl shadow-lg"
      aria-label="世界层级切换"
    >
      <button
        type="button"
        onClick={() => enterOverview()}
        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
          worldView.kind === 'overview'
            ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
            : 'bg-[#F4EFE6]/6 text-[#F4EFE6]/75'
        }`}
      >
        {worldView.kind !== 'overview' ? (
          <>
            <ArrowLeft className="h-3 w-3" />
            <span>总览</span>
          </>
        ) : (
          <>
            <Globe2 className="h-3 w-3" />
            <span>星海总览</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => enterHomeland()}
        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
          worldView.kind === 'homeland'
            ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
            : 'bg-[#F4EFE6]/6 text-[#F4EFE6]/75'
        }`}
      >
        <Home className="h-3 w-3" />
        <span>母港</span>
      </button>

      {visibleContinents.map((continent) => {
        const isCurrent =
          worldView.kind === 'continent' && worldView.continentId === continent.id;
        return (
          <button
            key={continent.id}
            type="button"
            onClick={() => enterContinent(continent.id)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              isCurrent
                ? 'bg-[#F59E0B]/24 text-[#FEF3C7] ring-1 ring-[#F59E0B]/50'
                : 'bg-[#F4EFE6]/6 text-[#F4EFE6]/75'
            }`}
          >
            <Compass className="h-3 w-3" />
            <span>{continent.name}</span>
          </button>
        );
      })}
    </nav>
  );
}
