import { useState } from 'react';
import { Coffee, Compass, Shield, Sparkles, Wheat } from 'lucide-react';
import { getBuildingWorldPosition } from '@/canvas/autoTile';
import {
  computeHomelandGrainCapacity,
  isBuildingCompleted,
  isFarmlandBuilding,
  isFarmlandRipe,
  isTeaBuffActive,
} from '@/db/buildingCatalog';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import type { HomelandGranaryState } from '@/types/world';

interface GranaryPanelProps {
  readonly onCloseModal: () => void;
}

const EMPTY_GRANARY: HomelandGranaryState = {
  storedGrain: 0,
  fleetRationStacks: 0,
  teaBuffExpiresAt: null,
  battleRations: 0,
  lastTeaPartyDate: null,
  totalGrainHarvested: 0,
};

const EMPTY_CITIZENS: readonly never[] = [];

export function GranaryPanel({ onCloseModal }: GranaryPanelProps) {
  const buildings = useWorldStore((s) => s.buildings);
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const granary = useWorldStore((s) => s.granaryState ?? EMPTY_GRANARY);
  const packFleetRations = useWorldStore((s) => s.packFleetRations);
  const brewArtisanTea = useWorldStore((s) => s.brewArtisanTea);
  const craftBattleRations = useWorldStore((s) => s.craftBattleRations);
  const hostHarvestTeaParty = useWorldStore((s) => s.hostHarvestTeaParty);
  const selectCitizens = useWorldStore((s) => s.selectCitizens);
  const issueRtsCommand = useWorldStore((s) => s.issueRtsCommand);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const capacity = computeHomelandGrainCapacity(buildings);
  const fillPct = capacity > 0 ? Math.min(100, Math.round((granary.storedGrain / capacity) * 100)) : 0;
  const teaActive = isTeaBuffActive(granary);
  const teaRemainingMin =
    teaActive && granary.teaBuffExpiresAt
      ? Math.max(1, Math.ceil((new Date(granary.teaBuffExpiresAt).getTime() - Date.now()) / 60000))
      : 0;
  const todayStr = getLocalDateString();
  const teaPartyDoneToday = granary.lastTeaPartyDate === todayStr;

  const farmlands = buildings.filter(
    (b) => !b.isDeleted && b.locationId === 'homeland' && isFarmlandBuilding(b),
  );
  const ripeCount = farmlands.filter((f) => isFarmlandRipe(f)).length;
  const farmers = citizens.filter((c) => c.profession === 'farmer');

  const dispatchToFarm = (farmId: string) => {
    const farm = farmlands.find((f) => f.id === farmId);
    if (!farm || citizens.length === 0) return;
    const crew = farmers.length > 0 ? farmers : citizens;
    const ids = crew.map((c) => c.id);
    const pos = getBuildingWorldPosition(farm);
    selectCitizens(ids);
    issueRtsCommand({
      citizenIds: ids,
      kind: 'farm',
      x: pos.x,
      y: pos.y,
      targetBuildingId: farm.id,
    });
    onCloseModal();
  };

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
      {/* 顶部存粮总览卡 */}
      <div className="rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-br from-[#1B1726]/95 to-[#0D1324]/95 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/15">
              <Wheat className="h-6 w-6 text-[#F59E0B]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">星麦谷仓储粮总览</h3>
                {teaActive && (
                  <span className="rounded-full border border-emerald-400/45 bg-emerald-500/18 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                    🍵 热茶鼓舞中（剩 {teaRemainingMin} 分钟）
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                累计入仓 {granary.totalGrainHarvested} 粮 · 叠建谷仓至 4 层或增建分仓均可提升存粮上限
              </p>
            </div>
          </div>

          <div className="text-right">
            <div className="font-mono text-xl font-bold text-[#FDE68A]">
              {granary.storedGrain} <span className="text-xs font-normal text-[#94A3B8]">/ {capacity} 粮</span>
            </div>
            <div className="text-[10.5px] text-[#94A3B8]">
              战备军粮 {granary.battleRations} 份 · 帆船干粮 {granary.fleetRationStacks}/2 份
            </div>
          </div>
        </div>

        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#070B16] ring-1 ring-white/10">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#FDE68A] transition-all duration-500"
            style={{ width: `${Math.max(2, fillPct)}%` }}
          />
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            feedback.ok
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
              : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* 四大粮食加工与增益工坊 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* 1. 远航干粮 */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#38BDF8]/25 bg-[#10192D]/85 p-3.5">
          <div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Compass className="h-4 w-4 text-[#38BDF8]" />
                补给远航干粮
              </span>
              <span className="rounded-full bg-[#38BDF8]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#BAE6FD]">
                {granary.fleetRationStacks}/2 份
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
              为探索者帆船装配耐存星麦干粮，下次返航开箱时额外提升{' '}
              <strong className="text-[#FDE68A]">+25% 灵感星尘</strong> 收益（单次航程最高叠加 2 份共 +50%）。
            </p>
          </div>
          <button
            type="button"
            disabled={granary.storedGrain < 30 || granary.fleetRationStacks >= 2}
            onClick={() => {
              const res = packFleetRations();
              setFeedback({
                ok: res.ok,
                text: res.ok ? '⛵ 远航干粮已装船，静待探索者帆船满载而归！' : res.reason ?? '操作失败',
              });
            }}
            className="mt-3 w-full rounded-xl bg-[#38BDF8]/22 py-2 text-xs font-bold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {granary.fleetRationStacks >= 2 ? '本次航程干粮已备满' : '消耗 30 粮装配干粮'}
          </button>
        </div>

        {/* 2. 工匠热茶 */}
        <div className="flex flex-col justify-between rounded-2xl border border-emerald-400/25 bg-[#10192D]/85 p-3.5">
          <div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Coffee className="h-4 w-4 text-emerald-400" />
                冲泡工匠热茶
              </span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                {teaActive ? `生效中 ${teaRemainingMin}m` : '10 分钟增益'}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
              用烘焙星麦冲泡全岛热茶，接下来 10 分钟所有居民的{' '}
              <strong className="text-emerald-300">建筑施工与农田照料效率 +50%</strong>（可续杯延长时间）。
            </p>
          </div>
          <button
            type="button"
            disabled={granary.storedGrain < 20}
            onClick={() => {
              const res = brewArtisanTea();
              setFeedback({
                ok: res.ok,
                text: res.ok ? '🍵 星麦热茶香飘满主岛，全员效率 +50%！' : res.reason ?? '操作失败',
              });
            }}
            className="mt-3 w-full rounded-xl bg-emerald-500/22 py-2 text-xs font-bold text-emerald-100 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/32 disabled:cursor-not-allowed disabled:opacity-45"
          >
            消耗 20 粮冲泡全岛热茶
          </button>
        </div>

        {/* 3. 战备军粮（三期衔接） */}
        <div className="flex flex-col justify-between rounded-2xl border border-rose-400/25 bg-[#10192D]/85 p-3.5">
          <div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Shield className="h-4 w-4 text-rose-300" />
                烘焙战备军粮
              </span>
              <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-200">
                已储备 {granary.battleRations} 份
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
              将星麦压制成耐储军粮，专为三期「黑曜城墙守城战」准备：开战时可为前排守夜卫士与后排星辉学者提供持久补给与士气加成！
            </p>
          </div>
          <button
            type="button"
            disabled={granary.storedGrain < 40}
            onClick={() => {
              const res = craftBattleRations();
              setFeedback({
                ok: res.ok,
                text: res.ok ? '🛡️ 已入库 1 份战备军粮！' : res.reason ?? '操作失败',
              });
            }}
            className="mt-3 w-full rounded-xl bg-rose-500/22 py-2 text-xs font-bold text-rose-100 ring-1 ring-rose-400/40 transition hover:bg-rose-500/32 disabled:cursor-not-allowed disabled:opacity-45"
          >
            消耗 40 粮储备 1 份军粮
          </button>
        </div>

        {/* 4. 主岛丰收茶会 */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#F59E0B]/30 bg-[#10192D]/85 p-3.5">
          <div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Sparkles className="h-4 w-4 text-[#F59E0B]" />
                主岛丰收茶会
              </span>
              <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FDE68A]">
                {teaPartyDoneToday ? '今日已举办' : '每日 1 次'}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
              用现烤星麦点心招待全岛居民！主岛全部 {citizens.length} 位居民立刻获得{' '}
              <strong className="text-[#FDE68A]">+15 EXP 与 +8 亲密值</strong>，加速学院转职成长！
            </p>
          </div>
          <button
            type="button"
            disabled={granary.storedGrain < 60 || teaPartyDoneToday || citizens.length === 0}
            onClick={() => {
              const res = hostHarvestTeaParty();
              setFeedback({
                ok: res.ok,
                text: res.ok
                  ? `🎉 主岛丰收茶会圆满举行，全体居民 +15 EXP · +8 亲密！`
                  : res.reason ?? '操作失败',
              });
            }}
            className="mt-3 w-full rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] py-2 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {teaPartyDoneToday ? '今日已举办茶会' : '消耗 60 粮举办丰收茶会'}
          </button>
        </div>
      </div>

      {/* 主岛星麦农田清单 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-[#E2E8F0]">
          <span>
            主岛星麦农田（共 {farmlands.length} 块 · {ripeCount} 块已成熟待收割）
          </span>
          <span className="text-[10.5px] font-normal text-[#94A3B8]">
            每次专注结算都会用星光大幅催熟全部农田
          </span>
        </div>

        {farmlands.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#F4EFE6]/15 bg-[#0C1324]/60 p-4 text-center text-xs text-[#94A3B8]">
            主岛尚未开垦「星麦农田」——在底部建造栏的「建筑」分类中即可铺设（仅需 18 以太）。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {farmlands.map((farm, idx) => {
              const built = isBuildingCompleted(farm);
              const ripe = isFarmlandRipe(farm);
              const pct = Math.round(farm.cropGrowth ?? 0);
              return (
                <div
                  key={farm.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/12 bg-[#10182C]/80 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">
                      星麦农田 #{idx + 1}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                      {!built
                        ? `施工中 ${Math.round(farm.constructionProgress ?? 0)}%`
                        : ripe
                          ? '🌾 已成熟，随时可收割入仓'
                          : `🌱 生长中 ${pct}%（已累计收获 ${farm.totalHarvests ?? 0} 次）`}
                    </div>
                  </div>
                  {built && (
                    <button
                      type="button"
                      onClick={() => dispatchToFarm(farm.id)}
                      className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                        ripe
                          ? 'bg-[#F59E0B]/25 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 hover:bg-[#F59E0B]/35'
                          : 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/35 hover:bg-emerald-500/30'
                      }`}
                    >
                      {ripe ? '派人收割' : '派人照料'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
