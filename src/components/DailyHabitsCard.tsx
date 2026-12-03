import { useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Flame,
  Footprints,
  Settings,
  Ship,
  Sparkles,
} from 'lucide-react';
import { computeFleetVoyageMultiplier, getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import type { HabitCategory } from '@/types/world';

interface DailyHabitsCardProps {
  readonly fullWidth?: boolean;
}

function formatCountdownToReturn(returnIso: string | null): string {
  if (!returnIso) return '24:00 返航';
  const diffMs = new Date(returnIso).getTime() - Date.now();
  if (diffMs <= 0) return '即将返航';
  const totalMins = Math.ceil(diffMs / 60_000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return hrs > 0 ? `24:00 返航 · 剩 ${hrs}h${mins}m` : `24:00 返航 · 剩 ${mins}m`;
}

/**
 * 右上角「每日习惯」深空玻璃卡片：
 * - 体力习惯：当日完成任意 1 项即激活 24h 黄金生机与主岛开拓进度；
 * - 脑力习惯：可点击「专注」唤起沉浸专注页面，在任意脑力习惯上专注过帆船即启航，24:00 按专注时长与全部习惯完成率带回奖励；
 * - 点击右上角设置图标可直达「设置 → 习惯事件设置」自由增删习惯项目。
 */
const EMPTY_CUSTOM_HABITS: readonly never[] = [];

export function DailyHabitsCard({ fullWidth = false }: DailyHabitsCardProps = {}) {
  const habitState = useWorldStore((s) => s.habitState);
  const customHabits = useWorldStore((s) => s.customHabits ?? EMPTY_CUSTOM_HABITS);
  const toggleCustomHabitToday = useWorldStore((s) => s.toggleCustomHabitToday);
  const startHabitFocusSession = useWorldStore((s) => s.startHabitFocusSession);
  const openFleetBlindBox = useWorldStore((s) => s.openFleetBlindBox);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);

  const [expandedCat, setExpandedCat] = useState<HabitCategory | null>(null);

  const todayStr = getLocalDateString();
  const physicalItems = customHabits.filter((h) => h.category === 'physical');
  const mentalItems = customHabits.filter((h) => h.category === 'mental');
  const physicalDoneCount = physicalItems.filter((h) => h.lastCompletedDate === todayStr).length;
  const mentalDoneCount = mentalItems.filter((h) => h.lastCompletedDate === todayStr).length;
  const physicalActivatedToday = physicalDoneCount > 0;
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

  const handleToggleExpand = (cat: HabitCategory) => {
    setExpandedCat((prev) => (prev === cat ? null : cat));
  };

  const renderProgressDots = (
    items: typeof physicalItems,
    activeColorClass: string,
  ) => {
    const visible = items.slice(0, 5);
    const overflow = items.length - visible.length;
    if (visible.length === 0) {
      return <span className="text-[10px] text-[#F4EFE6]/45">未设项目</span>;
    }
    return (
      <span className="flex items-center gap-1">
        {visible.map((item) => {
          const done = item.lastCompletedDate === todayStr;
          return (
            <span
              key={item.id}
              title={`${item.name}（${done ? '今日已完成' : '待完成'}）`}
              className={`h-2.5 w-2.5 rounded-full transition-all ${
                done ? activeColorClass : 'bg-[#F4EFE6]/18'
              }`}
            />
          );
        })}
        {overflow > 0 && (
          <span className="text-[9.5px] text-[#F4EFE6]/55">+{overflow}</span>
        )}
      </span>
    );
  };

  const renderExpandedChecklist = (cat: HabitCategory) => {
    const list = cat === 'physical' ? physicalItems : mentalItems;
    const isPhysical = cat === 'physical';
    return (
      <div className="mt-1.5 space-y-1.5 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1C]/85 p-2">
        <div className="flex items-center justify-between gap-1 text-[10px] text-[#94A3B8]">
          <span>
            {isPhysical
              ? '完成任意 1 项即激活生机与开拓'
              : '专注任意 1 项或全完成即启航'}
          </span>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'habits')}
            className="shrink-0 text-[#38BDF8] hover:underline"
          >
            编辑项目
          </button>
        </div>

        {list.length === 0 ? (
          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'habits')}
            className="w-full rounded-lg border border-dashed border-[#F4EFE6]/16 py-1.5 text-center text-[10.5px] text-[#7DD3FC] hover:bg-[#F4EFE6]/5"
          >
            前往「设置 → 习惯事件设置」添加项目
          </button>
        ) : (
          <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
            {list.map((item) => {
              const done = item.lastCompletedDate === todayStr;
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-1 rounded-lg px-1 py-0.5 transition hover:bg-[#F4EFE6]/6"
                >
                  <button
                    type="button"
                    onClick={() => toggleCustomHabitToday(item.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-0.5 py-0.5 text-left"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                        done
                          ? isPhysical
                            ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                            : 'border-[#F59E0B] bg-[#F59E0B] text-[#070B16]'
                          : 'border-[#F4EFE6]/30 bg-transparent'
                      }`}
                    >
                      {done && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                    <span
                      className={`truncate text-[11px] ${
                        done ? 'text-[#F4EFE6]/50 line-through' : 'text-[#F4EFE6]/90'
                      }`}
                    >
                      {item.name}
                    </span>
                  </button>
                  {!isPhysical && (
                    <button
                      type="button"
                      onClick={() => startHabitFocusSession(item.id)}
                      title={`进入「${item.name}」沉浸专注，结算后帆船启航并提升返航收获`}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#FDE68A] transition hover:border-[#F59E0B]/60 hover:bg-[#F59E0B]/26"
                    >
                      <Flame className="h-2.5 w-2.5" />
                      <span>专注</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      className={`pointer-events-auto rounded-2xl border border-[#F4EFE6]/16 bg-[#0F1729]/82 px-3.5 py-3 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.52)] ${
        fullWidth ? 'w-full' : 'w-[248px]'
      }`}
      aria-label="每日习惯代谢引擎"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-medium tracking-wide text-[#F4EFE6]/90">
          每日习惯
        </span>
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-[#38BDF8]/12 px-2 py-0.5 text-[10px] text-[#38BDF8]">
            主岛已拓 ×{habitState.islandExpansionCount}
          </span>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'habits')}
            title="前往设置管理体力与脑力习惯项目"
            aria-label="管理习惯项目"
            className="rounded-md p-1 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        {/* 体力劳动行（任意 1 项即激活） */}
        <div>
          <button
            type="button"
            onClick={() => handleToggleExpand('physical')}
            className="group flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-left transition hover:bg-[#F4EFE6]/8"
            title="点击展开体力劳动清单（完成任意 1 项即可激活 24h 生机与开拓）"
          >
            <span className="flex items-center gap-1.5 text-xs text-[#F4EFE6]/85 group-hover:text-white">
              <Footprints className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>体力</span>
              <span
                className={`text-[10px] ${
                  physicalActivatedToday ? 'font-medium text-emerald-300' : 'text-[#F4EFE6]/50'
                }`}
              >
                {physicalActivatedToday ? '已激活' : '任选1项'}
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              {renderProgressDots(
                physicalItems,
                'bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.85)]',
              )}
              <ChevronDown
                className={`h-3.5 w-3.5 text-[#94A3B8] transition-transform ${
                  expandedCat === 'physical' ? 'rotate-180 text-[#38BDF8]' : ''
                }`}
              />
            </span>
          </button>
          {expandedCat === 'physical' && renderExpandedChecklist('physical')}
        </div>

        {/* 脑力劳动行（专注任意 1 项或完成全部后帆船启航） */}
        <div>
          <button
            type="button"
            onClick={() => handleToggleExpand('mental')}
            className="group flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-left transition hover:bg-[#F4EFE6]/8"
            title="点击展开脑力劳动清单（专注任意 1 项或完成全部即可令帆船启航）"
          >
            <span className="flex items-center gap-1.5 text-xs text-[#F4EFE6]/85 group-hover:text-white">
              <BookOpen className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span>脑力</span>
              <span className="font-mono text-[10px] text-[#F4EFE6]/50">
                {mentalDoneCount}/{mentalItems.length}
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              {renderProgressDots(
                mentalItems,
                'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.75)]',
              )}
              <ChevronDown
                className={`h-3.5 w-3.5 text-[#94A3B8] transition-transform ${
                  expandedCat === 'mental' ? 'rotate-180 text-[#F59E0B]' : ''
                }`}
              />
            </span>
          </button>
          {expandedCat === 'mental' && renderExpandedChecklist('mental')}
        </div>
      </div>

      {/* 远航船队与生机状态 */}
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#F4EFE6]/10 pt-2 text-[10px] text-[#F4EFE6]/65">
        <span className="flex min-w-0 items-center gap-1 truncate">
          <Ship className="h-3 w-3 shrink-0 text-[#38BDF8]" />
          <span className="truncate">
            {habitState.fleetStatus === 'returned'
              ? `帆船已返航 · ${voyagePreview.multiplier.toFixed(2)}x`
              : habitState.fleetStatus === 'sailing'
                ? `${formatCountdownToReturn(habitState.fleetReturnAt)} · ${voyagePreview.multiplier.toFixed(2)}x`
                : '任意脑力专注即可启航'}
          </span>
        </span>
        {habitState.fleetStatus === 'returned' ? (
          <button
            type="button"
            onClick={() => openFleetBlindBox()}
            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[#F59E0B]/25 px-2 py-0.5 font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 hover:bg-[#F59E0B]/35"
          >
            <Sparkles className="h-2.5 w-2.5" /> 开箱
          </button>
        ) : (
          <span className="shrink-0 text-[#F59E0B]/85">
            {habitState.vitalityStatus === 'golden' ? '生机 +25%' : '常规态'}
          </span>
        )}
      </div>
    </section>
  );
}
