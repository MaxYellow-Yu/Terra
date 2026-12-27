import {
  BellRing,
  Coffee,
  GraduationCap,
  Hammer,
  Heart,
  MessageSquareHeart,
  MousePointerSquareDashed,
  Users,
  Wheat,
  X,
} from 'lucide-react';
import { getBuildingWorldPosition } from '@/canvas/autoTile';
import { computeWarehouseUsedSlots } from '@/db/agroCatalog';
import {
  computeHomelandGrainCapacity,
  getCitizenOutfitMeta,
  isBuildingActiveConstructionSite,
  isBuildingCompleted,
  isCitizenContent,
  isFarmlandBuilding,
  isFarmlandRipe,
  isTeaBuffActive,
} from '@/db/buildingCatalog';
import { isCitizenBusyWithTask } from '@/db/mockStore';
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
  const homelandDockMode = useWorldStore((s) => s.homelandDockMode);
  const granaryState = useWorldStore((s) => s.granaryState);
  const lastBuildFeedback = useWorldStore((s) => s.lastBuildFeedback);

  const setRtsBoxSelectMode = useWorldStore((s) => s.setRtsBoxSelectMode);
  const setHomelandDockMode = useWorldStore((s) => s.setHomelandDockMode);
  const selectCitizens = useWorldStore((s) => s.selectCitizens);
  const clearSelectedCitizens = useWorldStore((s) => s.clearSelectedCitizens);
  const issueRtsCommand = useWorldStore((s) => s.issueRtsCommand);
  const openFunctionalBuilding = useWorldStore((s) => s.openFunctionalBuilding);
  const recallPioneerAtHarbor = useWorldStore((s) => s.recallPioneerAtHarbor);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);

  if (
    worldView.kind !== 'homeland' ||
    homelandDockMode === 'build' ||
    interactionMode !== 'explore' ||
    Boolean(movingBuildingId)
  ) {
    return null;
  }

  // 防死锁保护：当全部居民因幸福度归零离开且可能尚未建成「拓荒驿馆」时，保留同级「模块化建造」与免费召唤入口
  if (citizens.length === 0) {
    return (
      <div className="pointer-events-none fixed inset-x-2 bottom-2.5 z-20 flex flex-col items-center gap-2 lg:bottom-5">
        {lastBuildFeedback && (
          <div className="pointer-events-auto max-w-[92vw] rounded-full border border-[#38BDF8]/35 bg-[#0B0F19]/92 px-3.5 py-1 text-center text-[11px] text-[#E0F2FE] shadow-lg backdrop-blur-md">
            {lastBuildFeedback}
          </div>
        )}
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setHomelandDockMode('build')}
            className="flex items-center gap-1.5 rounded-full border border-[#F4EFE6]/18 bg-[#0F1729]/88 px-3.5 py-2 text-xs font-semibold text-[#F4EFE6] shadow-lg backdrop-blur-xl transition hover:border-[#38BDF8]/50"
          >
            <Hammer className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>模块化建造</span>
          </button>
          <button
            type="button"
            onClick={() => recallPioneerAtHarbor()}
            className="flex items-center gap-2 rounded-full border border-[#F59E0B]/70 bg-gradient-to-r from-[#B45309]/95 to-[#D97706]/95 px-4 py-2 text-xs font-bold text-[#FEF3C7] shadow-[0_12px_36px_rgba(245,158,11,0.38)] backdrop-blur-md transition hover:brightness-110"
          >
            <BellRing className="h-4 w-4 animate-bounce" />
            <span>主岛暂无居民 · 点亮港灯免费召唤新拓荒者</span>
          </button>
        </div>
      </div>
    );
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
  const idleCitizens = citizens.filter((c) => !isCitizenBusyWithTask(c, buildings));
  const idleBuilders = idleCitizens.filter((c) => c.profession === 'builder');
  const idleFarmers = idleCitizens.filter((c) => c.profession === 'farmer');
  const completedFarms = buildings.filter(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      isFarmlandBuilding(b) &&
      isBuildingCompleted(b) &&
      Boolean(b.plantedCropId),
  );
  const ripeFarms = completedFarms.filter((b) => isFarmlandRipe(b));
  const builtGranary = buildings.find(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.moduleCode === 'wonder_granary' &&
      isBuildingCompleted(b),
  );
  const builtTavern = buildings.find(
    (b) =>
      !b.isDeleted &&
      b.locationId === 'homeland' &&
      b.moduleCode === 'wonder_tavern' &&
      isBuildingCompleted(b),
  );
  const grainCapacity = computeHomelandGrainCapacity(buildings);
  const storedUsed = computeWarehouseUsedSlots(granaryState?.items);
  const teaActive = isTeaBuffActive(granaryState);
  const minHappiness = Math.min(...citizens.map((c) => Math.round(c.happiness ?? 80)));
  const avgHappiness = Math.round(
    citizens.reduce((sum, c) => sum + (c.happiness ?? 80), 0) / Math.max(1, citizens.length),
  );
  const contentCount = citizens.filter((c) => isCitizenContent(c)).length;
  const allContent = citizens.length > 0 && contentCount === citizens.length;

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

  // 收起态（homelandDockMode === 'none'）：呈现同级入口按钮「模块化建造」与「RTS 框选指挥」+ 精简状态胶囊，永不重叠
  if (homelandDockMode === 'none') {
    return (
      <div className="pointer-events-none fixed inset-x-2 bottom-2.5 z-20 flex flex-col items-center gap-1.5 lg:bottom-5">
        {lastBuildFeedback && (
          <div className="pointer-events-auto max-w-[92vw] rounded-full border border-[#38BDF8]/35 bg-[#0B0F19]/92 px-3.5 py-1 text-center text-[11px] text-[#E0F2FE] shadow-lg backdrop-blur-md">
            {lastBuildFeedback}
          </div>
        )}
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            onClick={() => setHomelandDockMode('build')}
            className="flex items-center gap-1.5 rounded-full border border-[#F4EFE6]/18 bg-[#0F1729]/88 px-3.5 py-1.5 text-xs font-semibold text-[#F4EFE6] shadow-lg backdrop-blur-xl transition hover:border-[#38BDF8]/50 hover:text-white"
          >
            <Hammer className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>模块化建造</span>
          </button>

          <button
            type="button"
            onClick={() => setHomelandDockMode('rts')}
            title="展开 RTS 框选指挥栏（点选/拖拽框选居民并指派施工、农田与学院）"
            className="flex items-center gap-1.5 rounded-full border border-[#F4EFE6]/18 bg-[#0F1729]/88 px-3.5 py-1.5 text-xs font-semibold text-[#F4EFE6] shadow-lg backdrop-blur-xl transition hover:border-[#38BDF8]/50 hover:text-white"
          >
            <MousePointerSquareDashed className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>RTS 框选指挥</span>
          </button>

          {builtGranary && grainCapacity > 0 && (
            <button
              type="button"
              onClick={() => openFunctionalBuilding(builtGranary.id)}
              title="点击打开丰饶物产库：分类查看种子、作物、畜产、料理及增益工坊"
              className="flex items-center gap-1.5 rounded-full border border-[#F59E0B]/45 bg-[#0B1120]/85 px-3 py-1.5 text-[11px] font-semibold text-[#FDE68A] shadow-lg backdrop-blur-md transition hover:border-[#F59E0B]/80"
            >
              <Wheat className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span className="font-mono">
                物产库 {storedUsed}/{grainCapacity}
              </span>
              {teaActive && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/25 px-1.5 py-0.2 text-[9.5px] text-emerald-200">
                  <Coffee className="h-2.5 w-2.5" />
                  +50%
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (builtTavern) openFunctionalBuilding(builtTavern.id);
            }}
            title={
              builtTavern
                ? allContent
                  ? '全城心满意足！主城建造/农田/牧场 +20% 效率，伴读经验亲密 +15% · 点击打开暖灯小馆'
                  : '点击打开暖灯小馆，上架美食提升居民幸福度与美食余韵'
                : '建造「暖灯小馆」并上架美食可维持居民幸福度'
            }
            className={`flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold shadow-lg backdrop-blur-md transition ${
              minHappiness <= 30
                ? 'border-rose-400/75 bg-rose-500/25 text-rose-100 animate-pulse'
                : allContent
                  ? 'border-amber-400/60 bg-amber-500/18 text-[#FDE68A] hover:border-amber-300/80'
                  : 'border-[#F4EFE6]/16 bg-[#0B1120]/82 text-[#E2E8F0] hover:border-rose-400/45'
            }`}
          >
            <Heart
              className={`h-3 w-3 ${
                minHappiness <= 30
                  ? 'fill-rose-400 text-rose-300'
                  : allContent
                    ? 'fill-amber-400 text-amber-300'
                    : 'fill-emerald-400 text-emerald-300'
              }`}
            />
            <span className="font-mono">幸福 {avgHappiness}</span>
            {minHappiness <= 30 ? (
              <span className="text-[10px]">(偏低!)</span>
            ) : allContent ? (
              <span className="text-[10px] text-amber-200">✨+20%</span>
            ) : null}
          </button>
        </div>
      </div>
    );
  }

  // RTS 指挥态（homelandDockMode === 'rts'）：独占底部栏位，与模块化建造栏严格互斥不重叠
  return (
    <div className="pointer-events-none fixed inset-x-2 bottom-2.5 z-20 flex flex-col items-center gap-2 lg:bottom-5">
      {lastBuildFeedback && (
        <div className="pointer-events-auto max-w-[92vw] rounded-full border border-[#38BDF8]/35 bg-[#0B0F19]/92 px-3.5 py-1 text-center text-[11px] text-[#E0F2FE] shadow-lg backdrop-blur-md">
          {lastBuildFeedback}
        </div>
      )}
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
            <button
              type="button"
              onClick={() =>
                openResidentDialogue({ citizenId: selectedCitizens[0]!.id })
              }
              className="flex items-center gap-1 rounded-xl bg-gradient-to-r from-[#F59E0B]/28 to-[#38BDF8]/24 px-2.5 py-1.5 text-[11px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/50 transition hover:brightness-110"
            >
              <MessageSquareHeart className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span>
                {selectedCitizens.length === 1
                  ? `与 ${selectedCitizens[0]!.name} 对话`
                  : '与领队对话'}
              </span>
            </button>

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

            {idleCitizens.length > 0 && (
              <button
                type="button"
                onClick={() => selectCitizens(idleCitizens.map((c) => c.id))}
                className="rounded-xl border border-emerald-400/35 bg-emerald-500/14 px-2 py-1.5 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/24"
              >
                选空闲({idleCitizens.length})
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

      {/* RTS 框选指挥模式 & 快捷编队/切回建造底座 */}
      <div className="pointer-events-auto flex max-w-[96vw] flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-[#38BDF8]/30 bg-[#0F1729]/90 px-3 py-2 shadow-[0_14px_44px_rgba(0,0,0,0.68)] backdrop-blur-xl">
        <button
          type="button"
          onClick={() => setRtsBoxSelectMode(!rtsBoxSelectMode)}
          title="开启后直接拖拽即可框选居民；PC 端也可随时按住 Shift + 左键拖拽框选"
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold shadow transition ${
            rtsBoxSelectMode
              ? 'border-[#38BDF8]/80 bg-[#0284C7]/35 text-[#E0F2FE] ring-2 ring-[#38BDF8]/35'
              : 'border-[#F4EFE6]/16 bg-[#0B1120]/82 text-[#CBD5E1] hover:border-[#38BDF8]/45 hover:text-white'
          }`}
        >
          <MousePointerSquareDashed className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>{rtsBoxSelectMode ? '拖拽框选中（点此关闭）' : '开启拖拽框选'}</span>
        </button>

        {selectedCitizens.length === 0 && idleCitizens.length > 0 && (
          <button
            type="button"
            onClick={() => selectCitizens(idleCitizens.map((c) => c.id))}
            className="flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
          >
            <Users className="h-3 w-3 text-emerald-300" />
            <span>选空闲({idleCitizens.length})</span>
          </button>
        )}

        {selectedCitizens.length === 0 && (
          <button
            type="button"
            onClick={() => selectCitizens(citizens.map((c) => c.id))}
            className="flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] transition hover:bg-white/12 hover:text-white"
          >
            <Users className="h-3 w-3 text-[#38BDF8]" />
            <span>全选居民({citizens.length})</span>
          </button>
        )}

        {completedFarms.length > 0 && selectedCitizens.length === 0 && (
          <button
            type="button"
            disabled={idleCitizens.length === 0}
            onClick={() => {
              const crew = idleFarmers.length > 0 ? idleFarmers : idleCitizens;
              if (crew.length === 0) return;
              const ids = crew.map((c) => c.id);
              const farm = ripeFarms[0] ?? completedFarms[0]!;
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
            className="flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-100 shadow transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Wheat className="h-3.5 w-3.5" />
            <span>
              {idleCitizens.length === 0
                ? '农活（无空闲居民）'
                : ripeFarms.length > 0
                  ? builtGranary
                    ? `一键派空闲收割（${idleFarmers.length > 0 ? idleFarmers.length : idleCitizens.length}人）`
                    : `作物已熟（需建物产库）`
                  : `一键派空闲照料农田（${idleFarmers.length > 0 ? idleFarmers.length : idleCitizens.length}人）`}
            </span>
          </button>
        )}

        {activeSites.length > 0 && selectedCitizens.length === 0 && (
          <button
            type="button"
            disabled={idleCitizens.length === 0}
            onClick={() => {
              const crew = idleBuilders.length > 0 ? idleBuilders : idleCitizens;
              if (crew.length === 0) return;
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
            className="flex items-center gap-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/18 px-3 py-1 text-[11px] font-semibold text-[#FDE68A] shadow transition hover:bg-[#F59E0B]/28 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>
              {idleCitizens.length === 0
                ? `施工（无空闲居民）`
                : `一键派空闲施工（${idleBuilders.length > 0 ? idleBuilders.length : idleCitizens.length}人）`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setHomelandDockMode('build')}
          title="切换至模块化建造栏（自动收起 RTS 指挥栏）"
          className="flex items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2.5 py-1 text-[11px] font-semibold text-[#BAE6FD] transition hover:bg-[#38BDF8]/22"
        >
          <Hammer className="h-3 w-3 text-[#38BDF8]" />
          <span>切至建造</span>
        </button>

        <button
          type="button"
          onClick={() => setHomelandDockMode('none')}
          title="收起 RTS 指挥栏"
          className="rounded-full p-1 text-[#94A3B8] transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
