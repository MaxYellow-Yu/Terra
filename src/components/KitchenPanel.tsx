import { useState } from 'react';
import { ChefHat, Flame, Heart, Lock } from 'lucide-react';
import {
  computeWarehouseUsedSlots,
  CULINARY_RECIPES,
  getWarehouseItemDef,
  isAgroItemUnlocked,
} from '@/db/agroCatalog';
import { computeHomelandGrainCapacity } from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import type { WarehouseItemId } from '@/types/world';

const TIER_META = {
  basic: { label: '家常初级', cls: 'bg-emerald-500/18 text-emerald-200 border-emerald-400/35' },
  advanced: { label: '进阶料理', cls: 'bg-sky-500/18 text-sky-200 border-sky-400/35' },
  gourmet: { label: '传奇珍馐', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/45' },
} as const;

export function KitchenPanel() {
  const buildings = useWorldStore((s) => s.buildings);
  const granary = useWorldStore((s) => s.granaryState);
  const cookDish = useWorldStore((s) => s.cookDish);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const items = granary?.items ?? {};
  const unlockedAgroIds = granary?.unlockedAgroIds ?? [];
  const warehouseCap = computeHomelandGrainCapacity(buildings);
  const warehouseUsed = computeWarehouseUsedSlots(items);

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-br from-[#231710]/95 to-[#0D1324]/95 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/15">
            <ChefHat className="h-6 w-6 text-[#F59E0B]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">星火厨房 · 料理合成工坊</h3>
            <p className="mt-0.5 text-[11px] text-[#94A3B8]">
              将初级作物与畜牧产物烹制为高阶美食并存入「丰饶物产库」，再摆上「暖灯小馆」大幅提升居民幸福度！
            </p>
          </div>
        </div>
        <span className="rounded-full border border-white/12 bg-white/5 px-3 py-1 font-mono text-[11px] text-[#CBD5E1]">
          物产库 {warehouseUsed}/{warehouseCap}
        </span>
      </div>

      {warehouseCap <= 0 && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200">
          ⚠️ 请先建成「丰饶物产库」，烹调完成的高级料理需存放在物产库中！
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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {CULINARY_RECIPES.map((recipe) => {
          const unlocked = isAgroItemUnlocked(recipe.id, unlockedAgroIds);
          const tierMeta = TIER_META[recipe.tier];
          const ownedDish = items[recipe.id] ?? 0;
          const canCookOnce =
            unlocked &&
            warehouseCap > 0 &&
            Object.entries(recipe.ingredients).every(
              ([id, q]) => (items[id as WarehouseItemId] ?? 0) >= (q ?? 0),
            );
          const canCookTriple =
            unlocked &&
            warehouseCap > 0 &&
            Object.entries(recipe.ingredients).every(
              ([id, q]) => (items[id as WarehouseItemId] ?? 0) >= (q ?? 0) * 3,
            );

          return (
            <div
              key={recipe.id}
              className={`flex flex-col justify-between rounded-2xl border p-3.5 ${
                unlocked
                  ? 'border-[#F4EFE6]/12 bg-[#10192D]/85'
                  : 'border-[#F4EFE6]/8 bg-[#0B1222]/60 opacity-75'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-lg">{recipe.icon}</span>
                    <span className="text-xs font-bold text-white">{recipe.name}</span>
                    <span className={`rounded-full border px-1.5 py-0.2 text-[9.5px] font-semibold ${tierMeta.cls}`}>
                      {tierMeta.label}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-500/18 px-2 py-0.5 text-[10px] font-bold text-rose-200">
                    <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                    +{recipe.happinessBoost}
                  </span>
                </div>

                <p className="mt-1.5 text-[11px] text-[#CBD5E1]">{recipe.description}</p>

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {Object.entries(recipe.ingredients).map(([ingId, reqQty]) => {
                    const def = getWarehouseItemDef(ingId as WarehouseItemId);
                    const have = items[ingId as WarehouseItemId] ?? 0;
                    const enough = have >= (reqQty ?? 0);
                    return (
                      <span
                        key={ingId}
                        className={`rounded-lg border px-2 py-0.5 text-[10px] ${
                          enough
                            ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-200'
                            : 'border-white/10 bg-white/5 text-[#94A3B8]'
                        }`}
                      >
                        {def?.icon ?? ''} {def?.name ?? ingId} {have}/{reqQty}
                      </span>
                    );
                  })}
                </div>

                <div className="mt-2 text-[10.5px] text-[#94A3B8]">
                  每次产出 <strong className="text-[#FDE68A]">{recipe.outputQty} 份</strong> · 物产库已有{' '}
                  <strong className="text-white">{ownedDish} 份</strong>
                </div>
              </div>

              <div className="mt-3 flex items-center gap-2 border-t border-white/8 pt-2.5">
                {!unlocked ? (
                  <div className="flex w-full items-center justify-center gap-1.5 py-1 text-[11px] text-[#94A3B8]">
                    <Lock className="h-3.5 w-3.5 text-[#F59E0B]" />
                    <span>通过远航帆船或大陆宝箱解锁食谱</span>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={!canCookOnce}
                      onClick={() => {
                        const res = cookDish(recipe.id, 1);
                        setFeedback({
                          ok: res.ok,
                          text: res.ok
                            ? `${recipe.icon} 烹调出 ${recipe.outputQty} 份「${recipe.name}」并存入物产库！`
                            : res.reason ?? '烹调失败',
                        });
                      }}
                      className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] py-1.5 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Flame className="h-3.5 w-3.5" />
                      <span>烹调 ×1（得 {recipe.outputQty} 份）</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canCookTriple}
                      onClick={() => {
                        const res = cookDish(recipe.id, 3);
                        setFeedback({
                          ok: res.ok,
                          text: res.ok
                            ? `${recipe.icon} 批量烹调出 ${recipe.outputQty * 3} 份「${recipe.name}」！`
                            : res.reason ?? '烹调失败',
                        });
                      }}
                      className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1.5 text-xs font-semibold text-[#FDE68A] transition hover:bg-[#F59E0B]/25 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      ×3
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
