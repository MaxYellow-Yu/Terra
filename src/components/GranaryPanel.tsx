import { useState } from 'react';
import { Coffee, Compass, Package, Shield, Sparkles, Wheat } from 'lucide-react';
import { getBuildingWorldPosition } from '@/canvas/autoTile';
import {
  computeWarehouseUsedSlots,
  getWarehouseItemDef,
  WAREHOUSE_CATEGORY_META,
  WAREHOUSE_ITEMS,
} from '@/db/agroCatalog';
import {
  computeHomelandGrainCapacity,
  isBuildingCompleted,
  isFarmlandBuilding,
  isFarmlandRipe,
  isTeaBuffActive,
} from '@/db/buildingCatalog';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import type { HomelandGranaryState, WarehouseItemCategory } from '@/types/world';

interface GranaryPanelProps {
  readonly onCloseModal: () => void;
}

const EMPTY_GRANARY: HomelandGranaryState = {
  storedGrain: 0,
  items: {},
  tavernMenu: {},
  pastureAnimals: [],
  unlockedAgroIds: [],
  fleetRationStacks: 0,
  teaBuffExpiresAt: null,
  battleRations: 0,
  lastTeaPartyDate: null,
  totalGrainHarvested: 0,
};

const EMPTY_CITIZENS: readonly never[] = [];
type WarehouseTab = WarehouseItemCategory | 'workshop';

const CATEGORY_TABS: readonly WarehouseItemCategory[] = [
  'seed',
  'crop',
  'livestock_product',
  'dish',
];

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

  const [activeTab, setActiveTab] = useState<WarehouseTab>('crop');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const items = granary.items ?? {};
  const usedSlots = computeWarehouseUsedSlots(items);
  const capacity = computeHomelandGrainCapacity(buildings);
  const fillPct = capacity > 0 ? Math.min(100, Math.round((usedSlots / capacity) * 100)) : 0;
  const wheatCount = items.crop_star_wheat ?? 0;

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
  const farmers = citizens.filter((c) => c.profession === 'farmer');

  const dispatchToFarm = (farmId: string) => {
    const farm = farmlands.find((f) => f.id === farmId);
    if (!farm || citizens.length === 0 || !farm.plantedCropId) return;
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

  const countInCategory = (cat: WarehouseItemCategory) =>
    WAREHOUSE_ITEMS.filter((i) => i.category === cat).reduce(
      (sum, i) => sum + (items[i.id] ?? 0),
      0,
    );

  const visibleItems =
    activeTab === 'workshop'
      ? []
      : WAREHOUSE_ITEMS.filter((i) => i.category === activeTab && (items[i.id] ?? 0) > 0);

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
      {/* 顶部丰饶物产库总览 */}
      <div className="rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-br from-[#1B1726]/95 to-[#0D1324]/95 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/15">
              <Package className="h-6 w-6 text-[#F59E0B]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-white">丰饶物产库 · 分类仓储中心</h3>
                {teaActive && (
                  <span className="rounded-full border border-emerald-400/45 bg-emerald-500/18 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                    🍵 热茶鼓舞中（剩 {teaRemainingMin} 分钟）
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                分类存放种子、农田作物、畜牧产物与高级料理（购入的幼年牲畜直接进星辉牧场，不占库位）
              </p>
            </div>
          </div>

          <div className="text-right">
            <div className="font-mono text-xl font-bold text-[#FDE68A]">
              {usedSlots} <span className="text-xs font-normal text-[#94A3B8]">/ {capacity} 格</span>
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

      {/* 分类标签页：种子 / 作物 / 畜牧产物 / 料理佳肴 / 增益工坊 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORY_TABS.map((cat) => {
          const meta = WAREHOUSE_CATEGORY_META[cat];
          const totalQty = countInCategory(cat);
          return (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setActiveTab(cat);
                setFeedback(null);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                activeTab === cat
                  ? 'bg-[#F59E0B]/22 text-[#FEF3C7] ring-1 ring-[#F59E0B]/50'
                  : 'bg-white/5 text-[#94A3B8] hover:bg-white/10 hover:text-white'
              }`}
            >
              {meta.icon} {meta.label} ({totalQty})
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            setActiveTab('workshop');
            setFeedback(null);
          }}
          className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
            activeTab === 'workshop'
              ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/50'
              : 'bg-white/5 text-[#94A3B8] hover:bg-white/10 hover:text-white'
          }`}
        >
          ✨ 星麦增益工坊（星麦 {wheatCount}）
        </button>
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

      {/* 分类库存网格 */}
      {activeTab !== 'workshop' ? (
        visibleItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#F4EFE6]/15 bg-[#0C1324]/60 p-6 text-center text-xs text-[#94A3B8]">
            当前「{WAREHOUSE_CATEGORY_META[activeTab].label}」分类暂无库存。
            {activeTab === 'seed'
              ? '前往「拓荒集市」购买种子后将自动存入此处！'
              : activeTab === 'crop'
                ? '在「拓荒农田」播种并收割成熟作物后将存入此处！'
                : activeTab === 'livestock_product'
                  ? '在「星辉牧场」驯养成年牲畜并收集畜产后将存入此处！'
                  : '在「星火厨房」合成高级料理后将存入此处，再摆上「暖灯小馆」供居民享用！'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {visibleItems.map((item) => {
              const qty = items[item.id] ?? 0;
              return (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-2.5 rounded-2xl border border-[#F4EFE6]/12 bg-[#10182C]/85 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                      <span className="text-base">{item.icon}</span>
                      <span>{item.name}</span>
                    </div>
                    <p className="mt-1 text-[10.5px] leading-relaxed text-[#94A3B8]">
                      {item.description}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-2 text-[10px]">
                      {item.sellPriceAether && (
                        <span className="text-[#38BDF8]">集市收购价 {item.sellPriceAether} 以太</span>
                      )}
                      {item.happinessBoost && (
                        <span className="text-rose-300">食用 +{item.happinessBoost} 幸福度</span>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/15 px-2.5 py-1 font-mono text-xs font-bold text-[#FDE68A]">
                    ×{qty}
                  </span>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* 星麦增益工坊 */
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                为探索者帆船装配星麦干粮，下次返航开箱额外提升{' '}
                <strong className="text-[#FDE68A]">+25% 灵感星尘</strong>（最高叠加 2 份共 +50%）。
              </p>
            </div>
            <button
              type="button"
              disabled={wheatCount < 6 || granary.fleetRationStacks >= 2}
              onClick={() => {
                const res = packFleetRations();
                setFeedback({
                  ok: res.ok,
                  text: res.ok ? '⛵ 远航干粮已装船！' : res.reason ?? '操作失败',
                });
              }}
              className="mt-3 w-full rounded-xl bg-[#38BDF8]/22 py-2 text-xs font-bold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {granary.fleetRationStacks >= 2 ? '本次航程干粮已备满' : '消耗 6 束星麦装配干粮'}
            </button>
          </div>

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
                接下来 10 分钟全岛{' '}
                <strong className="text-emerald-300">建筑施工、农田生长与牧场产出速度 +50%</strong>！
              </p>
            </div>
            <button
              type="button"
              disabled={wheatCount < 4}
              onClick={() => {
                const res = brewArtisanTea();
                setFeedback({
                  ok: res.ok,
                  text: res.ok ? '🍵 星麦热茶香飘满主岛，全员效率 +50%！' : res.reason ?? '操作失败',
                });
              }}
              className="mt-3 w-full rounded-xl bg-emerald-500/22 py-2 text-xs font-bold text-emerald-100 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/32 disabled:cursor-not-allowed disabled:opacity-45"
            >
              消耗 4 束星麦冲泡全岛热茶
            </button>
          </div>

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
                压制耐储军粮，为三期「黑曜城墙守城战」提前备战，支援守夜卫士与星辉学者！
              </p>
            </div>
            <button
              type="button"
              disabled={wheatCount < 8}
              onClick={() => {
                const res = craftBattleRations();
                setFeedback({
                  ok: res.ok,
                  text: res.ok ? '🛡️ 已入库 1 份战备军粮！' : res.reason ?? '操作失败',
                });
              }}
              className="mt-3 w-full rounded-xl bg-rose-500/22 py-2 text-xs font-bold text-rose-100 ring-1 ring-rose-400/40 transition hover:bg-rose-500/32 disabled:cursor-not-allowed disabled:opacity-45"
            >
              消耗 8 束星麦储备 1 份军粮
            </button>
          </div>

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
                招待全部 {citizens.length} 位居民！立刻全员获得{' '}
                <strong className="text-[#FDE68A]">+15 EXP · +8 亲密 · +25 幸福度</strong>！
              </p>
            </div>
            <button
              type="button"
              disabled={wheatCount < 10 || teaPartyDoneToday || citizens.length === 0}
              onClick={() => {
                const res = hostHarvestTeaParty();
                setFeedback({
                  ok: res.ok,
                  text: res.ok
                    ? '🎉 主岛丰收茶会圆满举行，全体居民 +15 EXP · +8 亲密 · +25 幸福！'
                    : res.reason ?? '操作失败',
                });
              }}
              className="mt-3 w-full rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] py-2 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {teaPartyDoneToday ? '今日已举办茶会' : '消耗 10 束星麦举办丰收茶会'}
            </button>
          </div>
        </div>
      )}

      {/* 底部农田概览 */}
      {farmlands.length > 0 && (
        <div className="space-y-2 border-t border-white/8 pt-3">
          <div className="flex items-center justify-between text-xs font-bold text-[#E2E8F0]">
            <span className="flex items-center gap-1.5">
              <Wheat className="h-3.5 w-3.5 text-[#F59E0B]" />
              主岛农田状态（共 {farmlands.length} 块）
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {farmlands.map((farm, idx) => {
              const built = isBuildingCompleted(farm);
              const plantedDef = farm.plantedCropId
                ? getWarehouseItemDef(farm.plantedCropId)
                : undefined;
              const ripe = isFarmlandRipe(farm);
              const pct = Math.round(farm.cropGrowth ?? 0);
              return (
                <div
                  key={farm.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/12 bg-[#10182C]/80 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">
                      农田 #{idx + 1} {plantedDef ? `· ${plantedDef.icon}${plantedDef.name}` : ''}
                    </div>
                    <div className="text-[10.5px] text-[#94A3B8]">
                      {!built
                        ? `施工中 ${Math.round(farm.constructionProgress ?? 0)}%`
                        : !farm.plantedCropId
                          ? '🌱 未播种（点击地图农田选择种子）'
                          : ripe
                            ? '🌾 已成熟待收割'
                            : `🌱 生长中 ${pct}%`}
                    </div>
                  </div>
                  {built && farm.plantedCropId && (
                    <button
                      type="button"
                      onClick={() => dispatchToFarm(farm.id)}
                      className="shrink-0 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/35 transition hover:bg-emerald-500/30"
                    >
                      {ripe ? '派人收割' : '派人照料'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
