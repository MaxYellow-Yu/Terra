import { useState } from 'react';
import { Coins, Lock, ShoppingBag, Sparkles, Store } from 'lucide-react';
import {
  computeWarehouseUsedSlots,
  isAgroItemUnlocked,
  LIVESTOCK_CATALOG,
  WAREHOUSE_CATEGORY_META,
  WAREHOUSE_ITEMS,
} from '@/db/agroCatalog';
import {
  computeHomelandGrainCapacity,
  computeHomelandPastureCapacity,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import type { WarehouseItemId } from '@/types/world';

type MarketTab = 'seeds' | 'livestock' | 'sell';

export function MarketPanel() {
  const buildings = useWorldStore((s) => s.buildings);
  const aether = useWorldStore((s) => s.habitState.resources.aether);
  const granary = useWorldStore((s) => s.granaryState);
  const buyMarketSeed = useWorldStore((s) => s.buyMarketSeed);
  const buyMarketLivestock = useWorldStore((s) => s.buyMarketLivestock);
  const sellWarehouseItem = useWorldStore((s) => s.sellWarehouseItem);

  const [tab, setTab] = useState<MarketTab>('seeds');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const items = granary?.items ?? {};
  const unlockedAgroIds = granary?.unlockedAgroIds ?? [];
  const pastureAnimals = granary?.pastureAnimals ?? [];
  const warehouseCap = computeHomelandGrainCapacity(buildings);
  const warehouseUsed = computeWarehouseUsedSlots(items);
  const pastureCap = computeHomelandPastureCapacity(buildings);

  const seedDefs = WAREHOUSE_ITEMS.filter((i) => i.category === 'seed');
  const sellableEntries = WAREHOUSE_ITEMS.filter(
    (i) => i.sellPriceAether && (items[i.id] ?? 0) > 0,
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* 顶部资金与容量状态条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F4EFE6]/10 bg-[#080D1B]/75 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'seeds', label: '🌱 购买种子' },
              { id: 'livestock', label: '🐑 购买幼年牲畜' },
              { id: 'sell', label: `💰 出售物产 (${sellableEntries.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setFeedback(null);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                tab === t.id
                  ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/50'
                  : 'bg-white/5 text-[#94A3B8] hover:bg-white/10 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1 font-mono font-bold text-[#38BDF8]">
            <Coins className="h-3.5 w-3.5" />
            {aether} 以太
          </span>
          <span className="text-[#94A3B8]">
            物产库 {warehouseUsed}/{warehouseCap}
          </span>
          <span className="text-[#94A3B8]">
            牧场 {pastureAnimals.length}/{pastureCap}
          </span>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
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

        {/* Tab 1: 购买作物种子（存入丰饶物产库） */}
        {tab === 'seeds' && (
          <div className="space-y-3">
            {warehouseCap <= 0 && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200">
                ⚠️ 主岛尚未建成「丰饶物产库」，购入的种子需要存放在物产库中，请先建造并完工「丰饶物产库」。
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {seedDefs.map((seed) => {
                const unlocked = isAgroItemUnlocked(seed.id, unlockedAgroIds);
                const owned = items[seed.id] ?? 0;
                const price = seed.buyPriceAether ?? 6;
                return (
                  <div
                    key={seed.id}
                    className={`flex flex-col justify-between rounded-2xl border p-3.5 ${
                      unlocked
                        ? 'border-[#F4EFE6]/12 bg-[#10192D]/85'
                        : 'border-[#F4EFE6]/8 bg-[#0B1222]/60 opacity-75'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                          <span className="text-base">{seed.icon}</span>
                          {seed.name}
                        </span>
                        <span className="rounded-full bg-[#38BDF8]/15 px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#BAE6FD]">
                          {price} 以太/粒
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
                        {seed.description}
                      </p>
                      <div className="mt-2 text-[10.5px] text-[#94A3B8]">
                        物产库已有：<strong className="text-[#FDE68A]">{owned} 粒</strong>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-2 border-t border-white/8 pt-2.5">
                      {!unlocked ? (
                        <div className="flex w-full items-center justify-center gap-1.5 py-1 text-[11px] text-[#94A3B8]">
                          <Lock className="h-3.5 w-3.5 text-[#F59E0B]" />
                          <span>远航帆船或大陆宝箱解锁</span>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={warehouseCap <= 0 || aether < price || warehouseUsed + 1 > warehouseCap}
                            onClick={() => {
                              const res = buyMarketSeed(seed.id, 1);
                              setFeedback({
                                ok: res.ok,
                                text: res.ok
                                  ? `${seed.icon} 已购入 1 粒「${seed.name}」存入物产库`
                                  : res.reason ?? '购买失败',
                              });
                            }}
                            className="flex-1 rounded-xl bg-[#38BDF8]/22 py-1.5 text-xs font-bold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            买 1 粒（{price}以太）
                          </button>
                          <button
                            type="button"
                            disabled={warehouseCap <= 0 || aether < price * 5 || warehouseUsed + 5 > warehouseCap}
                            onClick={() => {
                              const res = buyMarketSeed(seed.id, 5);
                              setFeedback({
                                ok: res.ok,
                                text: res.ok
                                  ? `${seed.icon} 已购入 5 粒「${seed.name}」存入物产库`
                                  : res.reason ?? '购买失败',
                              });
                            }}
                            className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-1.5 text-xs font-semibold text-[#BAE6FD] transition hover:bg-[#38BDF8]/22 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            ×5
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 2: 购买幼年牲畜（直接送入星辉牧场，不进入物产库） */}
        {tab === 'livestock' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2 text-[11px] text-emerald-200">
              <Sparkles className="mr-1.5 inline h-3.5 w-3.5" />
              购入的幼年牲畜会<strong>直接送入「星辉牧场」</strong>，不占用「丰饶物产库」格位（当前牧场 {pastureAnimals.length}/{pastureCap} 只）。
            </div>
            {pastureCap <= 0 && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200">
                ⚠️ 主岛尚未建成「星辉牧场」，请先在建造栏「奇观」建造并完工星辉牧场！
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {LIVESTOCK_CATALOG.map((sp) => {
                const unlocked = isAgroItemUnlocked(sp.id, unlockedAgroIds);
                const ownedCount = pastureAnimals.filter((a) => a.speciesId === sp.id).length;
                return (
                  <div
                    key={sp.id}
                    className={`flex flex-col justify-between rounded-2xl border p-3.5 ${
                      unlocked
                        ? 'border-[#F4EFE6]/12 bg-[#10192D]/85'
                        : 'border-[#F4EFE6]/8 bg-[#0B1222]/60 opacity-75'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                          <span className="text-lg">{sp.icon}</span>
                          {sp.babyName}（{sp.name}）
                        </span>
                        <span className="rounded-full bg-[#F59E0B]/18 px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#FDE68A]">
                          {sp.buyPriceAether} 以太
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#CBD5E1]">
                        {sp.description}
                      </p>
                      <div className="mt-2 text-[10.5px] text-[#94A3B8]">
                        牧场现有同种：<strong className="text-emerald-300">{ownedCount} 只</strong>
                      </div>
                    </div>

                    <div className="mt-3 border-t border-white/8 pt-2.5">
                      {!unlocked ? (
                        <div className="flex w-full items-center justify-center gap-1.5 py-1 text-[11px] text-[#94A3B8]">
                          <Lock className="h-3.5 w-3.5 text-[#F59E0B]" />
                          <span>远航帆船或大陆宝箱解锁</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            pastureCap <= 0 ||
                            pastureAnimals.length >= pastureCap ||
                            aether < sp.buyPriceAether
                          }
                          onClick={() => {
                            const res = buyMarketLivestock(sp.id);
                            setFeedback({
                              ok: res.ok,
                              text: res.ok
                                ? `${sp.icon} 已购入「${sp.babyName}」并直接送入星辉牧场！`
                                : res.reason ?? '购买失败',
                            });
                          }}
                          className="w-full rounded-xl bg-emerald-500/22 py-1.5 text-xs font-bold text-emerald-100 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/32 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          购入幼崽并送入牧场（{sp.buyPriceAether} 以太）
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 3: 出售物产库中的作物 / 畜牧产物 / 多余料理 */}
        {tab === 'sell' && (
          <div className="space-y-3">
            {sellableEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#F4EFE6]/15 bg-[#0C1324]/60 py-10 text-center">
                <Store className="h-8 w-8 text-[#64748B]" />
                <div className="text-xs font-semibold text-[#CBD5E1]">物产库暂无可出售商品</div>
                <p className="text-[11px] text-[#94A3B8]">
                  先在农田播种收割作物，或在星辉牧场收集蛋、奶、云绒毛后即可在此出售换取以太结晶！
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {sellableEntries.map((item) => {
                  const qty = items[item.id] ?? 0;
                  const price = item.sellPriceAether ?? 1;
                  const catMeta = WAREHOUSE_CATEGORY_META[item.category];
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col justify-between rounded-2xl border border-[#F4EFE6]/12 bg-[#10192D]/85 p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                            <span className="text-base">{item.icon}</span>
                            {item.name}
                            <span className="rounded-full bg-white/8 px-1.5 py-0.2 text-[9.5px] font-normal text-[#94A3B8]">
                              {catMeta.label}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-[#94A3B8]">
                            库存 <strong className="text-white">{qty}</strong> · 收购价{' '}
                            <strong className="text-[#38BDF8]">{price} 以太/份</strong>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center gap-1.5 border-t border-white/8 pt-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            const res = sellWarehouseItem(item.id as WarehouseItemId, 1);
                            if (res.ok) {
                              setFeedback({
                                ok: true,
                                text: `💰 出售 1 份「${item.name}」，获得 +${res.earnedAether} 以太`,
                              });
                            }
                          }}
                          className="flex-1 rounded-lg bg-[#F59E0B]/20 py-1.5 text-[11px] font-bold text-[#FDE68A] ring-1 ring-[#F59E0B]/40 transition hover:bg-[#F59E0B]/30"
                        >
                          卖 1（+{price}）
                        </button>
                        {qty >= 5 && (
                          <button
                            type="button"
                            onClick={() => {
                              const res = sellWarehouseItem(item.id as WarehouseItemId, 5);
                              if (res.ok) {
                                setFeedback({
                                  ok: true,
                                  text: `💰 出售 5 份「${item.name}」，获得 +${res.earnedAether} 以太`,
                                });
                              }
                            }}
                            className="rounded-lg bg-[#F59E0B]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#FDE68A] ring-1 ring-[#F59E0B]/30 transition hover:bg-[#F59E0B]/25"
                          >
                            ×5
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const res = sellWarehouseItem(item.id as WarehouseItemId, qty);
                            if (res.ok) {
                              setFeedback({
                                ok: true,
                                text: `💰 全部售出 ${qty} 份「${item.name}」，获得 +${res.earnedAether} 以太！`,
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-[#E2E8F0] transition hover:bg-white/12"
                        >
                          <ShoppingBag className="h-3 w-3" />
                          全卖
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
