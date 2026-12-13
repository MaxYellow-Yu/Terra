import { Coffee, GraduationCap, Hammer, MousePointerSquareDashed, Users, Wheat, X } from 'lucide-react';
import { getBuildingWorldPosition } from '@/canvas/autoTile';
import {
  computeHomelandGrainCapacity,
  getCitizenOutfitMeta,
  isBuildingActiveConstructionSite,
  isBuildingCompleted,
  isFarmlandBuilding,
  isFarmlandRipe,
  isTeaBuffActive,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import { CITIZEN_PROFESSION_META } from '@/types/world';

const EMPTY_CITIZENS: readonly never[] = [];

/**
 * 主岛经典 RTS 框选与居民指挥浮条：
 * - 常驻小胶囊：「框选指挥」开关（PC 可随时按住 Shift 框选，移动端一键开启单指框选与点地行军）
 * - 选中居民时展开：展示已选编队、一键派往最近工地、一键前往拓荒学院、全选工匠/全体
 */
export function HomelandRtsBar() {
  const worldView = useWorldStore((s) => s.worldView);
  const interactionMode = useWorldStore((s) => s.interactionMode);
  const movingBuildingId = useWorldStore((s) => s.movingBuildingId);
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const buildings = useWorldStore((s) => s.buildings);
  const selectedCitizenIds = useWorldStore((s) => s.selectedCitizenIds);
  const rtsBoxSelectMode = useWorldStore((s) => s.rtsBoxSelectMode);
  const granaryState = useWorldStore((s) => s.granaryState);

  const setRtsBoxSelectMode = useWorldStore((s) => s.setRtsBoxSelectMode);
  const selectCitizens = useWorldStore((s) => s.selectCitizens);
  const clearSelectedCitizens = useWorldStore((s) => s.clearSelectedCitizens);
  const issueRtsCommand = useWorldStore((s) => s.issueRtsCommand);
  const openFunctionalBuilding = useWorldStore((s) => s.openFunctionalBuilding);

  if (
    worldView.kind !== 'homeland' ||
    interactionMode !== 'explore' ||
    Boolean(movingBuildingId) ||
    citizens.length === 0
  ) {
    return null;
  }

  const selectedCitizens = citizens.filter((c) => selectedCitizenIds.includes(c.id));
  const activeSites = buildings.filter((b) => isBuildingActiveConstructionSite(b));
  const builtAcademy = buildings.find(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.moduleCode === 'wonder_pioneer_academy' &&
      isBuildingCompleted(b),
  );
  const builders = citizens.filter((c) => c.profession === 'builder');
  const farmers = citizens.filter((c) => c.profession === 'farmer');
  const completedFarms = buildings.filter(
    (b) => !b.isDeleted && b.locationId === 'homeland' && isFarmlandBuilding(b) && isBuildingCompleted(b),
  );
  const ripeFarms = completedFarms.filter((b) => isFarmlandRipe(b));
  const builtGranary = buildings.find(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.moduleCode === 'wonder_granary' &&
      isBuildingCompleted(b),
  );
  const grainCapacity = computeHomelandGrainCapacity(buildings);
  const storedGrain = granaryState?.storedGrain ?? 0;
  const teaActive = isTeaBuffActive(granaryState);

  const dispatchToFarm = () => {
    const farm = ripeFarms[0] ?? completedFarms[0];
    if (!farm || selectedCitizenIds.length === 0) return;
    const pos = getBuildingWorldPosition(farm);
    issueRtsCommand({
      citizenIds: selectedCitizenIds,
      kind: 'farm',
      x: pos.x,
      y: pos.y,
      targetBuildingId: farm.id,
    });
  };

  const dispatchToNearestSite = () => {
    const site = activeSites[0];
    if (!site || selectedCitizenIds.length === 0) return;
    const pos = getBuildingWorldPosition(site);
    issueRtsCommand({
      citizenIds: selectedCitizenIds,
      kind: 'build',
      x: pos.x,
      y: pos.y,
      targetBuildingId: site.id,
    });
  };

  const dispatchToAcademy = () => {
    if (!builtAcademy || selectedCitizenIds.length === 0) return;
    const pos = getBuildingWorldPosition(builtAcademy);
    issueRtsCommand({
      citizenIds: selectedCitizenIds,
      kind: 'visit_academy',
      x: pos.x,
      y: pos.y,
      targetBuildingId: builtAcademy.id,
    });
  };

  return (
    <div className="pointer-events-none fixed inset-x-2 bottom-[4.7rem] z-20 flex flex-col items-center gap-2 lg:bottom-[5.2rem]">
      {/* 已选居民 RTS 指令栏 */}
      {selectedCitizens.length > 0 && (
        <div className="pointer-events-auto flex max-w-[94vw] flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#38BDF8]/45 bg-[#091122]/94 px-3 py-2 text-xs text-[#F4EFE6] shadow-[0_12px_36px_rgba(0,0,0,0.68)] backdrop-blur-xl">
          <div className="flex items-center gap-1.5">
            <div className="flex -space-x-1.5">
              {selectedCitizens.slice(0, 4).map((c) => (
                <img
                  key={c.id}
                  src={getCitizenOutfitMeta(c.outfit).avatarPath}
                  alt={c.name}
                  className="h-6 w-6 rounded-full border border-[#38BDF8]/65 bg-[#070B16] object-contain"
                />
              ))}
            </div>
            <div className="leading-tight">
              <div className="font-bold text-[#E0F2FE]">
                {selectedCitizens.length === 1
                  ? `${selectedCitizens[0]!.name} · ${CITIZEN_PROFESSION_META[selectedCitizens[0]!.profession ?? 'novice'].icon}${selectedCitizens[0]!.role}`
                  : `已选中 ${selectedCitizens.length} 位居民`}
              </div>
              <div className="text-[10px] text-[#94A3B8]">
                {rtsBoxSelectMode
                  ? '点击空地行军 · 点击工地建造'
                  : '右键空地行军 · 右键/点击工地开工'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeSites.length > 0 && (
              <button
                type="button"
                onClick={dispatchToNearestSite}
                className="flex items-center gap-1 rounded-xl bg-[#F59E0B]/22 px-2.5 py-1.5 text-[11px] font-semibold text-[#FDE68A] ring-1 ring-[#F59E0B]/45 transition hover:bg-[#F59E0B]/32"
              >
                <Hammer className="h-3.5 w-3.5" />
                <span>派往工地（{activeSites.length}）</span>
              </button>
            )}

            {completedFarms.length > 0 && (
              <button
                type="button"
                onClick={dispatchToFarm}
                className="flex items-center gap-1 rounded-xl bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/30"
              >
                <Wheat className="h-3.5 w-3.5" />
                <span>
                  {ripeFarms.length > 0
                    ? `收割星麦（${ripeFarms.length}）`
                    : `照料农田（${completedFarms.length}）`}
                </span>
              </button>
            )}

            {builtAcademy && (
              <button
                type="button"
                onClick={dispatchToAcademy}
                className="flex items-center gap-1 rounded-xl bg-[#38BDF8]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#BAE6FD] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/30"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                <span>前往学院</span>
              </button>
            )}

            {builders.length > 0 && (
              <button
                type="button"
                onClick={() => selectCitizens(builders.map((b) => b.id))}
                className="rounded-xl border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] text-[#CBD5E1] transition hover:bg-white/12"
              >
                全选工匠({builders.length})
              </button>
            )}

            {farmers.length > 0 && (
              <button
                type="button"
                onClick={() => selectCitizens(farmers.map((f) => f.id))}
                className="rounded-xl border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] text-[#CBD5E1] transition hover:bg-white/12"
              >
                全选农夫({farmers.length})
              </button>
            )}

            <button
              type="button"
              onClick={() => selectCitizens(citizens.map((c) => c.id))}
              className="flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] text-[#CBD5E1] transition hover:bg-white/12"
            >
              <Users className="h-3 w-3" />
              <span>全选({citizens.length})</span>
            </button>

            <button
              type="button"
              onClick={clearSelectedCitizens}
              aria-label="取消选中居民"
              className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* RTS 框选指挥模式 & 存粮状态胶囊 */}
      <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5">
        <button
          type="button"
          onClick={() => setRtsBoxSelectMode(!rtsBoxSelectMode)}
          title="开启后直接拖拽即可框选居民；PC 端也可随时按住 Shift + 左键拖拽框选"
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold shadow-lg backdrop-blur-md transition ${
            rtsBoxSelectMode
              ? 'border-[#38BDF8]/80 bg-[#0284C7]/35 text-[#E0F2FE] ring-2 ring-[#38BDF8]/35'
              : 'border-[#F4EFE6]/16 bg-[#0B1120]/82 text-[#CBD5E1] hover:border-[#38BDF8]/45 hover:text-white'
          }`}
        >
          <MousePointerSquareDashed className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>{rtsBoxSelectMode ? 'RTS 框选指挥中（拖拽框选）' : 'RTS 框选指挥'}</span>
        </button>

        {builtGranary && grainCapacity > 0 && (
          <button
            type="button"
            onClick={() => openFunctionalBuilding(builtGranary.id)}
            title="点击打开星麦谷仓：制作远航干粮、工匠热茶、战备军粮或举办丰收茶会"
            className="flex items-center gap-1.5 rounded-full border border-[#F59E0B]/45 bg-[#0B1120]/85 px-3 py-1 text-[11px] font-semibold text-[#FDE68A] shadow-lg backdrop-blur-md transition hover:border-[#F59E0B]/80 hover:bg-[#1B1726]/90"
          >
            <Wheat className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span className="font-mono">
              存粮 {storedGrain}/{grainCapacity}
            </span>
            {teaActive && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/25 px-1.5 py-0.2 text-[9.5px] text-emerald-200">
                <Coffee className="h-2.5 w-2.5" />
                +50%
              </span>
            )}
          </button>
        )}

        {ripeFarms.length > 0 && selectedCitizens.length === 0 && (
          <button
            type="button"
            onClick={() => {
              const crew = farmers.length > 0 ? farmers : citizens;
              const ids = crew.map((c) => c.id);
              const farm = ripeFarms[0]!;
              const pos = getBuildingWorldPosition(farm);
              selectCitizens(ids);
              issueRtsCommand({
                citizenIds: ids,
                kind: 'farm',
                x: pos.x,
                y: pos.y,
                targetBuildingId: farm.id,
              });
            }}
            className="flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-100 shadow-lg backdrop-blur-md transition hover:bg-emerald-500/30"
          >
            <Wheat className="h-3.5 w-3.5" />
            <span>
              {builtGranary
                ? `一键收割星麦（${ripeFarms.length}块成熟）`
                : `星麦已熟（需先建星麦谷仓）`}
            </span>
          </button>
        )}

        {activeSites.length > 0 && selectedCitizens.length === 0 && (
          <button
            type="button"
            onClick={() => {
              const crew = builders.length > 0 ? builders : citizens;
              const ids = crew.map((c) => c.id);
              const site = activeSites[0]!;
              const pos = getBuildingWorldPosition(site);
              selectCitizens(ids);
              issueRtsCommand({
                citizenIds: ids,
                kind: 'build',
                x: pos.x,
                y: pos.y,
                targetBuildingId: site.id,
              });
            }}
            className="flex items-center gap-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/18 px-3 py-1 text-[11px] font-semibold text-[#FDE68A] shadow-lg backdrop-blur-md transition hover:bg-[#F59E0B]/28"
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>一键派人施工（{activeSites.length}处工地）</span>
          </button>
        )}
      </div>
    </div>
  );
}
