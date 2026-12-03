import {
  Activity,
  Check,
  Clock,
  Compass,
  Flame,
  Gift,
  Settings,
  Ship,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { computeFleetVoyageMultiplier, getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';

function getRemainingGoldenHours(expiresAt: string | null): number {
  if (!expiresAt) {
    return 0;
  }
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / (60 * 60 * 1000)));
}

function formatReturnCountdown(returnAt: string | null): string {
  if (!returnAt) return '预计今日 24:00 自动返航';
  const diffMs = new Date(returnAt).getTime() - Date.now();
  if (diffMs <= 0) return '船队即将靠岸返航';
  const totalMins = Math.ceil(diffMs / 60_000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `今日 24:00 自动返航（剩余 ${hrs} 小时 ${mins} 分钟）`;
}

interface HabitEnginePanelProps {
  readonly inline?: boolean;
}

/**
 * 【Homeland 母港】动态习惯代谢引擎面板（HabitEnginePanel）+ 远航盲盒开箱弹窗
 *
 * 1. 体力劳动：当日完成任意 1 项即激活 24h 黄金生机期与主岛迷雾开拓进度；
 * 2. 脑力劳动：当日完成全部脑力项目后探索者帆船启航，至 24:00 自动返航并带回随机盲盒奖励；
 * 3. 项目增删统一收口在「设置 → 习惯事件设置」中管理。
 */
const EMPTY_CUSTOM_HABITS: readonly never[] = [];

export function HabitEnginePanel({ inline = false }: HabitEnginePanelProps = {}) {
  const worldView = useWorldStore((s) => s.worldView);
  const habitState = useWorldStore((s) => s.habitState);
  const customHabits = useWorldStore((s) => s.customHabits ?? EMPTY_CUSTOM_HABITS);
  const activeSpirits = useWorldStore((s) => s.activeSpirits);
  const latestFleetLoot = useWorldStore((s) => s.latestFleetLoot);

  const toggleCustomHabitToday = useWorldStore((s) => s.toggleCustomHabitToday);
  const startHabitFocusSession = useWorldStore((s) => s.startHabitFocusSession);
  const openFleetBlindBox = useWorldStore((s) => s.openFleetBlindBox);
  const harvestSpiritCreature = useWorldStore((s) => s.harvestSpiritCreature);
  const clearFleetLootModal = useWorldStore((s) => s.clearFleetLootModal);
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);

  const todayStr = getLocalDateString();
  const physicalItems = customHabits.filter((h) => h.category === 'physical');
  const mentalItems = customHabits.filter((h) => h.category === 'mental');
  const physicalDoneCount = physicalItems.filter((h) => h.lastCompletedDate === todayStr).length;
  const mentalDoneCount = mentalItems.filter((h) => h.lastCompletedDate === todayStr).length;
  const allDoneCount = physicalDoneCount + mentalDoneCount;
  const todayCompletionRatio = customHabits.length > 0 ? allDoneCount / customHabits.length : 1;
  const voyageFocusSec =
    habitState.fleetStatus === 'returned' || habitState.fleetVoyageDate === todayStr
      ? (habitState.fleetFocusSeconds ?? 0)
      : 0;
  const voyageRatio =
    habitState.fleetStatus === 'returned'
      ? (habitState.fleetCompletionRatio ?? todayCompletionRatio)
      : habitState.fleetStatus === 'sailing'
        ? (habitState.fleetVoyageDate === todayStr
            ? todayCompletionRatio
            : (habitState.fleetCompletionRatio ?? todayCompletionRatio))
        : todayCompletionRatio;
  const voyagePreview = computeFleetVoyageMultiplier(voyageFocusSec, voyageRatio);
  const voyageFocusMins = Math.round(voyagePreview.focusMinutes);

  const isGolden = habitState.vitalityStatus === 'golden';
  const remainingHours = getRemainingGoldenHours(habitState.vitalityExpiresAt);
  const progressMod3 = habitState.exerciseStreakCounter % 3;
  const remainingForNextIsland = 3 - progressMod3;

  return (
    <>
      {/* Homeland 专属动态习惯代谢控制台（桌面端左上固定；移动端内嵌于习惯抽屉） */}
      {worldView.kind === 'homeland' && (
        <aside
          className={
            inline
              ? 'pointer-events-auto w-full space-y-2.5'
              : 'pointer-events-auto fixed left-4 top-[82px] z-20 hidden max-h-[calc(100vh-110px)] w-[264px] space-y-2.5 overflow-y-auto pr-0.5 lg:block sm:left-5'
          }
          aria-label="动态习惯代谢引擎"
        >
          {/* 1. 体力劳动卡片：任意 1 项即激活生机与主岛开拓 */}
          <section className="rounded-2xl border border-[#F59E0B]/28 bg-[#0E1627]/84 p-3.5 text-xs text-[#F4EFE6] backdrop-blur-xl shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 font-semibold text-[#FEF3C7]">
                <Activity className="h-3.5 w-3.5 text-[#F59E0B]" />
                体力劳动 · 任选 1 项
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'habits')}
                className="inline-flex items-center gap-0.5 rounded-md bg-[#F4EFE6]/8 px-1.5 py-0.5 text-[10px] text-[#CBD5E1] hover:bg-[#F4EFE6]/16 hover:text-white"
              >
                <Settings className="h-2.5 w-2.5" /> 管理
              </button>
            </div>

            {/* 24h 黄金生机状态 */}
            <div className="mt-2 rounded-xl border border-[#F59E0B]/22 bg-[#F59E0B]/10 px-2.5 py-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 font-medium text-[#FDE68A]">
                  <Sun className="h-3.5 w-3.5 text-[#F59E0B]" />
                  {isGolden ? `黄金生机剩余 ${remainingHours}h` : '常规态'}
                </span>
                <span className="text-[10px] text-[#F4EFE6]/75">
                  {isGolden ? '掉落 +25%' : '完成1项激活'}
                </span>
              </div>

              {isGolden && activeSpirits.length > 0 ? (
                <button
                  type="button"
                  onClick={() => harvestSpiritCreature(activeSpirits[0]?.id)}
                  className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-[#F59E0B]/24 py-1 text-[10.5px] font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/36"
                >
                  <Sparkles className="h-3 w-3" />
                  林间偶现 {activeSpirits.length} 只星辉灵兽 · 拾取微光
                </button>
              ) : isGolden ? (
                <div className="mt-1 text-[10px] text-[#FDE68A]/70">
                  生机期间森林有极小概率偶现星辉灵兽
                </div>
              ) : null}
            </div>

            {/* 满 3 天达标驱散新迷雾 */}
            <div className="mt-2">
              <div className="flex items-center justify-between text-[10px] text-[#F4EFE6]/70">
                <span>主岛迷雾开拓进度</span>
                <span>还差 {remainingForNextIsland} 天达标</span>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1.5">
                {[0, 1, 2].map((step) => {
                  const filled = step < progressMod3;
                  return (
                    <div
                      key={step}
                      className={`h-1.5 rounded-full transition-all ${
                        filled
                          ? 'bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.75)]'
                          : 'bg-[#F4EFE6]/14'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* 今日体力打卡清单 */}
            <div className="mt-2.5 space-y-1">
              {physicalItems.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true, 'habits')}
                  className="w-full rounded-lg border border-dashed border-[#F4EFE6]/16 py-2 text-center text-[10.5px] text-[#7DD3FC] hover:bg-[#F4EFE6]/6"
                >
                  前往设置添加体力习惯
                </button>
              ) : (
                physicalItems.map((item) => {
                  const done = item.lastCompletedDate === todayStr;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleCustomHabitToday(item.id)}
                      className="flex w-full items-center gap-2 rounded-lg border border-[#F4EFE6]/10 bg-[#080E1C]/75 px-2 py-1.5 text-left transition hover:border-[#38BDF8]/35"
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                          done
                            ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                            : 'border-[#F4EFE6]/30'
                        }`}
                      >
                        {done && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                      <span
                        className={`truncate text-[11px] ${
                          done ? 'text-[#F4EFE6]/45 line-through' : 'text-[#FEF3C7]'
                        }`}
                      >
                        {item.name}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* 2. 脑力劳动卡片：专注任意项目或完成全部后帆船启航，24:00 按专注时长与全部习惯完成率带回奖励 */}
          <section className="rounded-2xl border border-[#38BDF8]/25 bg-[#0E1627]/84 p-3.5 text-xs text-[#F4EFE6] backdrop-blur-xl shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 font-semibold text-[#E0F2FE]">
                <Ship className="h-3.5 w-3.5 text-[#38BDF8]" />
                脑力劳动 · 专注即启航
              </span>
              <span className="rounded-full bg-[#38BDF8]/15 px-2 py-0.5 text-[10px] text-[#7DD3FC]">
                {habitState.fleetStatus === 'returned'
                  ? '已返航'
                  : habitState.fleetStatus === 'sailing'
                    ? '远航中'
                    : `${mentalDoneCount}/${mentalItems.length}`}
              </span>
            </div>

            <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#F4EFE6]/65">
              {habitState.fleetStatus === 'returned'
                ? '探索者帆船已满载归航！点击港口帆船或下方按钮开启盲盒。'
                : habitState.fleetStatus === 'sailing'
                  ? formatReturnCountdown(habitState.fleetReturnAt)
                  : '在任意脑力习惯上专注一次，帆船即启航；24:00 返航奖品取决于专注时长与全部习惯完成率。'}
            </p>

            {/* 今日脑力打卡 + 唤起专注清单 */}
            <div className="mt-2 space-y-1">
              {mentalItems.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true, 'habits')}
                  className="w-full rounded-lg border border-dashed border-[#F4EFE6]/16 py-2 text-center text-[10.5px] text-[#FDE68A] hover:bg-[#F4EFE6]/6"
                >
                  前往设置添加脑力习惯
                </button>
              ) : (
                mentalItems.map((item) => {
                  const done = item.lastCompletedDate === todayStr;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-1.5 rounded-lg border border-[#F4EFE6]/10 bg-[#080E1C]/75 px-2 py-1 transition hover:border-[#F59E0B]/35"
                    >
                      <button
                        type="button"
                        onClick={() => toggleCustomHabitToday(item.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                            done
                              ? 'border-[#F59E0B] bg-[#F59E0B] text-[#070B16]'
                              : 'border-[#F4EFE6]/30'
                          }`}
                        >
                          {done && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span
                          className={`truncate text-[11px] ${
                            done ? 'text-[#F4EFE6]/45 line-through' : 'text-[#E0F2FE]'
                          }`}
                        >
                          {item.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startHabitFocusSession(item.id)}
                        title={`进入「${item.name}」专注页面，结束后帆船启航并提升返航收获`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-[#F59E0B]/35 bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FDE68A] transition hover:border-[#F59E0B]/60 hover:bg-[#F59E0B]/28"
                      >
                        <Flame className="h-2.5 w-2.5" />
                        <span>专注</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {habitState.fleetStatus === 'sailing' && (
              <div className="mt-2.5 space-y-1 rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2.5 py-2 text-[10px] text-[#BAE6FD]">
                <div className="flex items-center justify-between font-medium">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3 text-[#38BDF8]" />
                    星海远航中 · 预计倍率
                  </span>
                  <span className="font-mono font-bold text-[#FDE68A]">
                    {voyagePreview.multiplier.toFixed(2)}x
                  </span>
                </div>
                <div className="flex items-center justify-between text-[9.5px] text-[#BAE6FD]/80">
                  <span>习惯专注 {voyageFocusMins} 分钟</span>
                  <span>全部习惯 {voyagePreview.completionPercent}%</span>
                </div>
              </div>
            )}

            {habitState.fleetStatus === 'returned' && (
              <div className="mt-2.5 space-y-1.5">
                <div className="flex items-center justify-between rounded-lg border border-[#F59E0B]/28 bg-[#F59E0B]/10 px-2.5 py-1 text-[9.5px] text-[#FDE68A]">
                  <span>
                    专注 {voyageFocusMins}m · 习惯 {voyagePreview.completionPercent}%
                  </span>
                  <span className="font-mono font-bold">
                    {voyagePreview.multiplier.toFixed(2)}x 收获
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openFleetBlindBox()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] py-2 text-[11.5px] font-semibold text-[#1A120B] shadow-[0_0_20px_rgba(245,158,11,0.38)] transition hover:brightness-110"
                >
                  <Gift className="h-3.5 w-3.5" />
                  开启探索者返航盲盒
                </button>
              </div>
            )}
          </section>
        </aside>
      )}

      {/* 探索者帆船返航盲盒开箱弹窗（仅由根实例挂载，避免重复渲染） */}
      {!inline && latestFleetLoot && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#050812]/78 p-4 backdrop-blur-xl">
          <div className="animate-terra-chest-burst relative w-full max-w-md rounded-3xl border border-[#38BDF8]/35 bg-gradient-to-b from-[#131C30] to-[#0B0F19] p-6 text-center text-[#F4EFE6] shadow-[0_24px_80px_rgba(0,0,0,0.78)]">
            <button
              type="button"
              onClick={() => clearFleetLootModal()}
              className="absolute right-4 top-4 rounded-lg p-1 text-[#F4EFE6]/50 hover:bg-[#F4EFE6]/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/14 px-3 py-1 text-[11px] font-medium text-[#BAE6FD]">
              <Ship className="h-3.5 w-3.5" />
              <span>探索者帆船远航盲盒</span>
            </div>

            <img
              src="/assets/sprites/explorer-ship.png"
              alt="探索者帆船"
              className="mx-auto my-3 h-24 w-24 object-contain drop-shadow-[0_8px_22px_rgba(56,189,248,0.35)]"
            />

            <h3 className="text-base font-semibold text-[#FEF3C7]">
              {latestFleetLoot.headline}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#F4EFE6]/72">
              {latestFleetLoot.detail}
            </p>

            {/* 航程专注与习惯完成率倍率明细 */}
            {typeof latestFleetLoot.voyageMultiplier === 'number' && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-[#F59E0B]/28 bg-[#F59E0B]/10 px-3 py-1.5 text-[11px] text-[#FDE68A]">
                <span>习惯专注 {latestFleetLoot.voyageFocusMinutes ?? 0} 分钟</span>
                <span className="opacity-45">·</span>
                <span>习惯完成率 {latestFleetLoot.voyageCompletionPercent ?? 0}%</span>
                <span className="opacity-45">·</span>
                <span className="font-mono font-bold text-[#FEF3C7]">
                  综合倍率 {latestFleetLoot.voyageMultiplier.toFixed(2)}x
                </span>
              </div>
            )}

            {/* 远航物资掉落 */}
            <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl border border-[#F4EFE6]/10 bg-[#F4EFE6]/[0.04] p-3">
              <div>
                <div className="text-[10px] text-[#F4EFE6]/55">以太结晶</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[#38BDF8]">
                  +{latestFleetLoot.earnedAether}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#F4EFE6]/55">灵感星尘</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-[#F59E0B]">
                  +{latestFleetLoot.earnedStardust}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#F4EFE6]/55">黑曜石碎块</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-slate-300">
                  +{latestFleetLoot.earnedObsidian}
                </div>
              </div>
            </div>

            <div className="mt-4 flex gap-2">
              {latestFleetLoot.rewardKind === 'treasure_clue' &&
                latestFleetLoot.treasureContinentId && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = latestFleetLoot.treasureContinentId!;
                      clearFleetLootModal();
                      enterContinent(targetId);
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/18 py-2.5 text-xs font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/30"
                  >
                    <Compass className="h-3.5 w-3.5" />
                    前往藏宝大陆
                  </button>
                )}
              <button
                type="button"
                onClick={() => clearFleetLootModal()}
                className="flex-1 rounded-xl bg-[#38BDF8]/22 py-2.5 text-xs font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 transition hover:bg-[#38BDF8]/32"
              >
                收下远航物资
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
