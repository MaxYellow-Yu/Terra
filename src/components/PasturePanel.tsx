import { useState } from 'react';
import { Heart, PackageCheck, Sparkles } from 'lucide-react';
import {
  getLivestockSpeciesDef,
  getWarehouseItemDef,
  LIVESTOCK_CATALOG,
} from '@/db/agroCatalog';
import {
  computeHomelandGrainCapacity,
  computeHomelandPastureCapacity,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import type { WarehouseItemId } from '@/types/world';

export function PasturePanel() {
  const buildings = useWorldStore((s) => s.buildings);
  const granary = useWorldStore((s) => s.granaryState);
  const collectPastureProduce = useWorldStore((s) => s.collectPastureProduce);
  const collectAllPastureProduce = useWorldStore((s) => s.collectAllPastureProduce);
  const harvestAllFinalPastureAnimals = useWorldStore((s) => s.harvestAllFinalPastureAnimals);
  const breedPastureSpecies = useWorldStore((s) => s.breedPastureSpecies);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const animals = granary?.pastureAnimals ?? [];
  const items = granary?.items ?? {};
  const pastureCap = computeHomelandPastureCapacity(buildings);
  const warehouseCap = computeHomelandGrainCapacity(buildings);
  const readyProduceCount = animals.filter((a) => {
    const sp = getLivestockSpeciesDef(a.speciesId);
    if (!sp || a.stage !== 'adult') return false;
    return (a.produceCyclesDone ?? 0) < sp.maxProduceCycles && a.produceProgress >= 100;
  }).length;
  const readyFinalCount = animals.filter((a) => {
    const sp = getLivestockSpeciesDef(a.speciesId);
    if (!sp || a.stage !== 'adult') return false;
    return (a.produceCyclesDone ?? 0) >= sp.maxProduceCycles;
  }).length;

  const speciesCounts = new Map<string, { adults: number; readyParents: number; total: number }>();
  const nowMs = Date.now();
  for (const a of animals) {
    const entry = speciesCounts.get(a.speciesId) ?? { adults: 0, readyParents: 0, total: 0 };
    entry.total += 1;
    if (a.stage === 'adult') {
      entry.adults += 1;
      if (nowMs - (a.lastBredAtMs ?? 0) >= 60_000) {
        entry.readyParents += 1;
      }
    }
    speciesCounts.set(a.speciesId, entry);
  }

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
      {/* 顶部牧场概览 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-400/30 bg-gradient-to-br from-[#0F241F]/95 to-[#0B1222]/95 p-4">
        <div>
          <h3 className="text-base font-bold text-white">星辉牧场畜栏（{animals.length}/{pastureCap}）</h3>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">
            成年个体产出有限次数畜产后将进入出栏态，可最终收获鸡肉、牛肉等肉类并腾出畜栏；出栏前可先用同种成年 ≥ 2 只繁育新幼崽！
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={readyProduceCount === 0}
            onClick={() => {
              const res = collectAllPastureProduce();
              setFeedback({
                ok: res.ok,
                text: res.ok
                  ? `🥛 已一键收集 ${res.totalStored} 份常规畜牧产物存入丰饶物产库！`
                  : res.reason ?? '暂无可收集产物',
              });
            }}
            className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-3 py-2 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <PackageCheck className="h-4 w-4" />
            <span>一键收畜产（{readyProduceCount}）</span>
          </button>
          {readyFinalCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const res = harvestAllFinalPastureAnimals();
                setFeedback({
                  ok: res.ok,
                  text: res.ok
                    ? `🥩 已收获 ${res.harvestedAnimals} 只出栏牲畜，共入库 ${res.totalStored} 份肉类/珍品！`
                    : res.reason ?? '暂无可出栏牲畜',
                });
              }}
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-amber-500 px-3 py-2 text-xs font-bold text-white shadow transition hover:brightness-110"
            >
              <span>🥩 一键收出栏肉类（{readyFinalCount}）</span>
            </button>
          )}
        </div>
      </div>

      {warehouseCap <= 0 && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200">
          ⚠️ 主岛尚未建成「丰饶物产库」，牧场产出的蛋、奶、云绒毛需先建成物产库才可收集入库！
        </div>
      )}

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

      {/* 繁殖区（已有成年对子的品种） */}
      {LIVESTOCK_CATALOG.some((sp) => (speciesCounts.get(sp.id)?.adults ?? 0) >= 2) && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#FDE68A]">
            <Heart className="h-3.5 w-3.5 fill-rose-400 text-rose-400" />
            <span>牧场繁育区（成年同种 ≥ 2 只即可繁育幼崽）</span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {LIVESTOCK_CATALOG.filter((sp) => (speciesCounts.get(sp.id)?.adults ?? 0) >= 2).map(
              (sp) => {
                const counts = speciesCounts.get(sp.id)!;
                const feedDesc = Object.entries(sp.breedFeedCost)
                  .map(([fid, q]) => {
                    const fDef = getWarehouseItemDef(fid as WarehouseItemId);
                    return `${fDef?.icon ?? ''}${fDef?.name ?? fid} ×${q}（现有 ${items[fid as WarehouseItemId] ?? 0}）`;
                  })
                  .join(' · ');
                const hasFeed = Object.entries(sp.breedFeedCost).every(
                  ([fid, q]) => (items[fid as WarehouseItemId] ?? 0) >= (q ?? 0),
                );
                const canBreed =
                  animals.length < pastureCap && counts.readyParents >= 2 && hasFeed;
                return (
                  <div
                    key={sp.id}
                    className="flex flex-col justify-between rounded-2xl border border-rose-400/30 bg-rose-500/[0.08] p-3"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs font-bold text-white">
                        <span>
                          {sp.icon} {sp.name}（成年 {counts.adults} 只）
                        </span>
                        <span className="text-[10px] text-rose-200">
                          {counts.readyParents >= 2 ? '可繁育' : '冷却中'}
                        </span>
                      </div>
                      <div className="mt-1 text-[10.5px] text-[#CBD5E1]">饲料：{feedDesc}</div>
                    </div>
                    <button
                      type="button"
                      disabled={!canBreed}
                      onClick={() => {
                        const res = breedPastureSpecies(sp.id);
                        setFeedback({
                          ok: res.ok,
                          text: res.ok
                            ? `💕 新的「${sp.babyName}」在牧场诞生啦！`
                            : res.reason ?? '无法繁育',
                        });
                      }}
                      className="mt-2.5 w-full rounded-xl bg-rose-500/25 py-1.5 text-xs font-bold text-rose-100 ring-1 ring-rose-400/45 transition hover:bg-rose-500/35 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {animals.length >= pastureCap
                        ? '牧场已满（增建牧场扩容）'
                        : `繁育 1 只「${sp.babyName}」`}
                    </button>
                  </div>
                );
              },
            )}
          </div>
        </div>
      )}

      {/* 牲畜个体列表 */}
      {animals.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#F4EFE6]/15 bg-[#0C1324]/60 py-10 text-center">
          <Sparkles className="h-8 w-8 text-[#64748B]" />
          <div className="text-xs font-semibold text-[#CBD5E1]">星辉牧场还是空荡荡的</div>
          <p className="max-w-sm text-[11px] text-[#94A3B8]">
            前往「拓荒集市」购买星羽雏鸡、云绒羊羔或晨露牛犊，它们将直接送入牧场茁壮成长！
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {animals.map((animal) => {
            const spDef = getLivestockSpeciesDef(animal.speciesId);
            const prodDef = spDef ? getWarehouseItemDef(spDef.productItemId) : undefined;
            const finalDef = spDef ? getWarehouseItemDef(spDef.finalHarvestItemId) : undefined;
            const isAdult = animal.stage === 'adult';
            const maxCycles = spDef?.maxProduceCycles ?? 4;
            const cyclesDone = animal.produceCyclesDone ?? 0;
            const remainingCycles = Math.max(0, maxCycles - cyclesDone);
            const isFinalStage = isAdult && cyclesDone >= maxCycles;
            const canCollect = isAdult && (isFinalStage || animal.produceProgress >= 100);
            const pct = Math.round(
              isFinalStage ? 100 : isAdult ? animal.produceProgress : animal.growthProgress,
            );
            return (
              <div
                key={animal.id}
                className={`rounded-2xl border p-3 transition ${
                  isFinalStage
                    ? 'border-rose-400/55 bg-gradient-to-br from-rose-500/14 to-amber-500/10'
                    : canCollect
                      ? 'border-[#F59E0B]/55 bg-[#F59E0B]/10'
                      : 'border-[#F4EFE6]/12 bg-[#10182C]/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{spDef?.icon ?? '🐑'}</span>
                    <div>
                      <div className="text-xs font-bold text-white">{animal.name}</div>
                      <div className="text-[10px] text-[#94A3B8]">
                        {isFinalStage
                          ? `产期圆满 · 出栏收获 ${finalDef?.icon ?? '🥩'}${finalDef?.name ?? '肉类'} ×${spDef?.finalHarvestYield ?? 2}`
                          : isAdult
                            ? `成年 · 产 ${prodDef?.icon ?? ''}${prodDef?.name ?? ''} ×${spDef?.productYield ?? 1}（余 ${remainingCycles}/${maxCycles} 次）`
                            : `幼年期 · 成年后可产 ${maxCycles} 次，最终产${finalDef?.name ?? '肉类'}`}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                      isFinalStage
                        ? 'bg-rose-500/25 text-rose-100'
                        : canCollect
                          ? 'bg-[#F59E0B]/25 text-[#FEF3C7]'
                          : isAdult
                            ? 'bg-[#38BDF8]/15 text-[#BAE6FD]'
                            : 'bg-emerald-500/18 text-emerald-200'
                    }`}
                  >
                    {isFinalStage ? '可出栏' : canCollect ? '可收集' : `${pct}%`}
                  </span>
                </div>

                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#070B16]">
                  <div
                    className={`h-full rounded-full transition-all ${
                      isFinalStage
                        ? 'bg-gradient-to-r from-rose-400 to-amber-400'
                        : canCollect
                          ? 'bg-[#F59E0B]'
                          : isAdult
                            ? 'bg-[#38BDF8]'
                            : 'bg-emerald-400'
                    }`}
                    style={{ width: `${Math.max(4, pct)}%` }}
                  />
                </div>

                {canCollect && (
                  <button
                    type="button"
                    onClick={() => {
                      const res = collectPastureProduce(animal.id);
                      setFeedback({
                        ok: res.ok,
                        text: res.ok
                          ? res.isFinalHarvest
                            ? `${res.itemIcon ?? '🥩'} 已出栏收获 +${res.stored}「${res.itemName}」并腾出 1 个畜栏！`
                            : res.reachedFinalStage
                              ? `${res.itemIcon ?? '🥛'} 收集最后一次 +${res.stored}「${res.itemName}」，现在可收获肉类出栏或先繁育！`
                              : `${res.itemIcon ?? '🥛'} 已收集 +${res.stored}「${res.itemName}」存入物产库！`
                          : res.reason ?? '收集失败',
                      });
                    }}
                    className={`mt-2.5 w-full rounded-xl py-1.5 text-xs font-bold transition ${
                      isFinalStage
                        ? 'bg-gradient-to-r from-rose-500/35 to-amber-500/35 text-rose-100 ring-1 ring-rose-400/55 hover:brightness-110'
                        : 'bg-[#F59E0B]/25 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 hover:bg-[#F59E0B]/35'
                    }`}
                  >
                    {isFinalStage
                      ? `收获 ${finalDef?.icon ?? '🥩'}${finalDef?.name ?? '肉类'} ×${spDef?.finalHarvestYield ?? 2}（出栏腾栏）`
                      : `收集 ${prodDef?.icon ?? ''}${prodDef?.name} ×${spDef?.productYield ?? 1}（余 ${remainingCycles} 次）`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
