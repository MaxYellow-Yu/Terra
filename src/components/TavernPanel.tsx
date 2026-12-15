import { useState } from 'react';
import { AlertTriangle, Heart, Sparkles, UtensilsCrossed } from 'lucide-react';
import { getWarehouseItemDef, WAREHOUSE_ITEMS } from '@/db/agroCatalog';
import {
  CITIZEN_EAT_HAPPINESS_THRESHOLD,
  formatAfterglowDuration,
  getCitizenOutfitMeta,
  isCitizenContent,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import type { TavernServingMode, WarehouseItemId } from '@/types/world';

const EMPTY_CITIZENS: readonly never[] = [];

export function TavernPanel() {
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const granary = useWorldStore((s) => s.granaryState);
  const stockTavernFood = useWorldStore((s) => s.stockTavernFood);
  const removeTavernFood = useWorldStore((s) => s.removeTavernFood);
  const setTavernServingMode = useWorldStore((s) => s.setTavernServingMode);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const items = granary?.items ?? {};
  const tavernMenu = granary?.tavernMenu ?? {};
  const servingMode: TavernServingMode = granary?.tavernServingMode ?? 'smart';

  const menuEntries = Object.entries(tavernMenu)
    .filter(([, qty]) => (qty ?? 0) > 0)
    .map(([id, qty]) => ({
      def: getWarehouseItemDef(id as WarehouseItemId),
      qty: qty ?? 0,
    }))
    .filter((e): e is { def: NonNullable<typeof e.def>; qty: number } => Boolean(e.def))
    .sort((a, b) => (b.def.happinessBoost ?? 0) - (a.def.happinessBoost ?? 0));

  const totalServings = menuEntries.reduce((sum, e) => sum + e.qty, 0);

  const stockableFoods = WAREHOUSE_ITEMS.filter(
    (item) => (item.happinessBoost ?? 0) > 0 && (items[item.id] ?? 0) > 0,
  ).sort((a, b) => (b.happinessBoost ?? 0) - (a.happinessBoost ?? 0));

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
      {/* 顶部供餐规则与餐台总量 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-br from-[#211824]/95 to-[#0D1324]/95 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/15">
            <UtensilsCrossed className="h-6 w-6 text-[#F59E0B]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">暖灯小馆 · 居民餐馆与幸福度中心</h3>
            <p className="mt-0.5 text-[11px] text-[#94A3B8]">
              幸福度仅在 ≤ {CITIZEN_EAT_HAPPINESS_THRESHOLD} 时才会进食（满值绝不浪费，专注与离线期间暂停）。溢出幸福自动转为「美食余韵」锁定满幸福且不耗食物；幸福 ≥ 90 或余韵生效时触发「心满意足」（主城干活 +20% · 伴读经验亲密 +15%）。
            </p>
          </div>
        </div>
        <span
          className={`rounded-full border px-3 py-1 font-mono text-xs font-bold ${
            totalServings > 0
              ? 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200'
              : 'border-rose-400/45 bg-rose-500/18 text-rose-200'
          }`}
        >
          餐台存餐 {totalServings} 份
        </span>
      </div>

      {/* 供餐策略切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F4EFE6]/12 bg-[#0E162B]/85 px-3.5 py-2.5 text-xs">
        <div>
          <div className="font-bold text-[#FDE68A]">小馆供餐策略</div>
          <div className="text-[10.5px] text-[#94A3B8]">
            {servingMode === 'smart'
              ? '日常省粮：按居民幸福度缺口智能匹配最贴合菜品，不浪费高阶盛宴'
              : '盛宴狂欢：优先享用顶级料理，把溢出幸福转化为超长「美食余韵」锁满护盾'}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#070B16] p-1">
          <button
            type="button"
            onClick={() => setTavernServingMode('smart')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
              servingMode === 'smart'
                ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50'
                : 'text-[#94A3B8] hover:text-white'
            }`}
          >
            🌿 日常省粮
          </button>
          <button
            type="button"
            onClick={() => setTavernServingMode('feast')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
              servingMode === 'feast'
                ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                : 'text-[#94A3B8] hover:text-white'
            }`}
          >
            🎉 盛宴狂欢
          </button>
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

      {/* 1. 全岛居民幸福度一览 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-[#E2E8F0]">
          <span>主岛居民幸福度（{citizens.length} 人）</span>
          <span className="text-[10.5px] font-normal text-[#94A3B8]">
            溢出幸福转余韵护盾 · 归零离岛可在驿馆请回
          </span>
        </div>
        {citizens.length === 0 ? (
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            主岛当前暂无居民。请返回主岛界面点击底部「点亮港灯免费召唤新拓荒者」重新迎回伙伴！
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {citizens.map((c) => {
              const happy = Math.max(0, Math.min(100, Math.round(c.happiness ?? 80)));
              const afterglowSec = Math.max(0, c.afterglowSeconds ?? 0);
              const content = isCitizenContent(c);
              const isDanger = happy <= 30 && afterglowSec <= 0;
              const isWarn = !isDanger && happy <= 55 && afterglowSec <= 0;
              return (
                <div
                  key={c.id}
                  className={`flex items-center gap-2.5 rounded-xl border p-2.5 ${
                    isDanger
                      ? 'border-rose-400/50 bg-rose-500/12'
                      : afterglowSec > 0
                        ? 'border-amber-400/45 bg-gradient-to-r from-[#23192F]/85 to-[#121930]/85'
                        : 'border-[#F4EFE6]/12 bg-[#10182C]/80'
                  }`}
                >
                  <img
                    src={getCitizenOutfitMeta(c.outfit).avatarPath}
                    alt={c.name}
                    className="h-10 w-10 shrink-0 rounded-xl border border-white/15 bg-[#070B16] object-contain p-0.5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1 text-xs">
                      <span className="truncate font-bold text-white">
                        {c.name} <span className="font-normal text-[#94A3B8]">· {c.role}</span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-0.5 font-mono text-[11px] font-bold ${
                          isDanger
                            ? 'text-rose-300'
                            : isWarn
                              ? 'text-amber-300'
                              : afterglowSec > 0
                                ? 'text-[#FDE68A]'
                                : 'text-emerald-300'
                        }`}
                      >
                        {isDanger ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : afterglowSec > 0 ? (
                          <Sparkles className="h-3 w-3" />
                        ) : (
                          <Heart className="h-3 w-3 fill-current" />
                        )}
                        {happy}/100
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#070B16]">
                      <div
                        className={`h-full rounded-full transition-all ${
                          isDanger
                            ? 'bg-rose-400'
                            : isWarn
                              ? 'bg-amber-400'
                              : afterglowSec > 0
                                ? 'bg-gradient-to-r from-amber-400 to-fuchsia-400'
                                : 'bg-emerald-400'
                        }`}
                        style={{ width: `${Math.max(3, happy)}%` }}
                      />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {afterglowSec > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/40 bg-amber-500/18 px-1.5 py-0.5 font-semibold text-[#FDE68A]">
                          ✨ 美食余韵 {formatAfterglowDuration(afterglowSec)}（不耗粮）
                        </span>
                      )}
                      {content && (
                        <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-200">
                          💛 心满意足 +20%效率
                        </span>
                      )}
                      <span className="text-[#94A3B8]">
                        {c.lastMealName ? `上顿：${c.lastMealName}` : '尚未用餐'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. 当前餐台供餐区 */}
      <div className="space-y-2">
        <h4 className="text-xs font-bold text-[#FDE68A]">
          当前餐台供餐区（
          {servingMode === 'smart'
            ? '日常省粮：缺口智能挑菜'
            : '盛宴狂欢：优先顶级菜转超长余韵'}
          ）
        </h4>
        {menuEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-rose-400/35 bg-rose-500/[0.06] p-3.5 text-center text-xs text-rose-200">
            餐台目前空空如也！请从下方「丰饶物产库」上架料理或食材，避免居民幸福度下降。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {menuEntries.map(({ def, qty }) => (
              <div
                key={def.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/[0.08] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">
                    {def.icon} {def.name} <span className="font-mono text-[#FDE68A]">×{qty}</span>
                  </div>
                  <div className="text-[10.5px] text-emerald-200">
                    每份恢复 +{def.happinessBoost} 幸福度
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const res = removeTavernFood(def.id, 1);
                    if (!res.ok && res.reason) {
                      setFeedback({ ok: false, text: res.reason });
                    }
                  }}
                  className="shrink-0 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[10.5px] text-[#CBD5E1] transition hover:bg-white/12"
                >
                  撤回 1 份
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. 从丰饶物产库上架食物 */}
      <div className="space-y-2">
        <h4 className="text-xs font-bold text-[#E2E8F0]">从「丰饶物产库」上架供餐</h4>
        {stockableFoods.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#F4EFE6]/15 bg-[#0C1324]/60 p-4 text-center text-xs text-[#94A3B8]">
            物产库中暂无可食用料理或作物。前往「星火厨房」烹调高级料理，或在农田收获作物后再来上架！
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {stockableFoods.map((food) => {
              const owned = items[food.id] ?? 0;
              const isDish = food.category === 'dish';
              return (
                <div
                  key={food.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/12 bg-[#10182C]/85 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                      <span>{food.icon}</span>
                      <span className="truncate">{food.name}</span>
                      <span className="font-mono text-[#94A3B8]">({owned})</span>
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[#CBD5E1]">
                      {isDish ? '🍲 精制料理' : '🌱 初级食材'} ·{' '}
                      <strong className="text-rose-300">+{food.happinessBoost} 幸福度</strong>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const res = stockTavernFood(food.id, 1);
                        setFeedback({
                          ok: res.ok,
                          text: res.ok ? `🍽️ 已上架 1 份「${food.name}」` : res.reason ?? '上架失败',
                        });
                      }}
                      className="rounded-lg bg-[#38BDF8]/22 px-2.5 py-1.5 text-[11px] font-bold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32"
                    >
                      上架 1
                    </button>
                    {owned >= 5 && (
                      <button
                        type="button"
                        onClick={() => {
                          const res = stockTavernFood(food.id, 5);
                          setFeedback({
                            ok: res.ok,
                            text: res.ok ? `🍽️ 已上架 5 份「${food.name}」` : res.reason ?? '上架失败',
                          });
                        }}
                        className="rounded-lg bg-[#38BDF8]/12 px-2 py-1.5 text-[11px] font-semibold text-[#BAE6FD] ring-1 ring-[#38BDF8]/30 transition hover:bg-[#38BDF8]/22"
                      >
                        ×5
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
