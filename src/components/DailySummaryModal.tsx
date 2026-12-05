import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Castle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Crown,
  Flame,
  Footprints,
  Moon,
  ScrollText,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BOUNTY_DIFFICULTY_META,
  type DailyActivityRecord,
  type DailyCompletedHabitEntry,
} from '@/types/world';

const EMPTY_CUSTOM_HABITS: readonly never[] = [];
const EMPTY_DAILY_STATS: Readonly<Record<string, DailyActivityRecord>> = {};

function formatFocusSummary(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (hrs > 0) {
    return `${hrs} 小时 ${mins} 分钟`;
  }
  if (mins > 0) {
    return `${mins} 分钟`;
  }
  return safe > 0 ? `${safe} 秒` : '0 分钟';
}

function formatChineseDate(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  const [y, m, d] = parts;
  return `${y} 年 ${Number(m)} 月 ${Number(d)} 日`;
}

function getDailyTitle(record: DailyActivityRecord, completedHabitsCount: number): {
  readonly label: string;
  readonly quote: string;
} {
  const mins = record.focusSeconds / 60;
  const explored = record.litNodes.length + record.completedBounties.length;
  if (mins >= 180 || explored >= 5) {
    return {
      label: '星海拓荒宗师',
      quote: '璀璨的一日！你的星火足以照亮整片未知大陆。',
    };
  }
  if (mins >= 90 || explored >= 3) {
    return {
      label: '深潜心流学者',
      quote: '沉稳而深邃的推进，每一分钟都凝结成坚实的领地。',
    };
  }
  if (mins >= 30 || explored >= 1 || completedHabitsCount >= 2) {
    return {
      label: '稳健星海行者',
      quote: '步履不停，微光成河，今日的积累已悄悄生根发芽。',
    };
  }
  return {
    label: '宁静休整之夜',
    quote: '好好休息也是远征的一部分，明天继续从容启航吧。',
  };
}

/**
 * 【星露谷风格 · 星海一日结算页面】
 * 每日 24:00 之后首次打开任意端应用自动弹出（也可在观象台主动回看任意日期手账）：
 * 展示当日资源收获、点亮的灯塔/城邦/奇观、完成的赏金任务、当日专注时长与习惯完成情况。
 */
export function DailySummaryModal() {
  const targetDate = useWorldStore((s) => s.pendingDailySummaryDate);
  const dailyStatsByDate = useWorldStore((s) => s.dailyStatsByDate ?? EMPTY_DAILY_STATS);
  const customHabits = useWorldStore((s) => s.customHabits ?? EMPTY_CUSTOM_HABITS);
  const habitLogs = useWorldStore((s) => s.habitLogs);
  const dismissDailySummary = useWorldStore((s) => s.dismissDailySummary);
  const openDailySummary = useWorldStore((s) => s.openDailySummary);

  // 星露谷式入场数字计数动画进度（0 -> 1）
  const [animProgress, setAnimProgress] = useState(0);

  useEffect(() => {
    if (!targetDate) {
      setAnimProgress(0);
      return;
    }
    let rafId = 0;
    const start = performance.now();
    const duration = 680;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3);
      setAnimProgress(eased);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [targetDate]);

  const availableDates = useMemo(() => {
    const set = new Set<string>(Object.keys(dailyStatsByDate));
    for (const log of habitLogs) {
      if (log.loggedDate) set.add(log.loggedDate);
    }
    if (targetDate) set.add(targetDate);
    return Array.from(set).sort();
  }, [dailyStatsByDate, habitLogs, targetDate]);

  if (!targetDate) {
    return null;
  }

  const todayStr = getLocalDateString();
  const isTodayPreview = targetDate === todayStr;

  const record: DailyActivityRecord = dailyStatsByDate[targetDate] ?? {
    date: targetDate,
    earnedAether: 0,
    earnedStardust: 0,
    earnedObsidian: 0,
    earnedInsightShards: 0,
    focusSeconds: 0,
    focusSessionsCount: 0,
    litNodes: [],
    completedBounties: [],
    completedHabits: [],
  };

  // 合并当日习惯完成记录（兼容既有 habitLogs）
  const mergedHabitsMap = new Map<string, DailyCompletedHabitEntry>();
  for (const h of record.completedHabits) {
    mergedHabitsMap.set(`${h.category}:${h.name}`, h);
  }
  for (const log of habitLogs) {
    if (log.loggedDate === targetDate) {
      mergedHabitsMap.set(`${log.category}:${log.habitName}`, {
        name: log.habitName,
        category: log.category,
      });
    }
  }
  const completedHabitNames = new Set(Array.from(mergedHabitsMap.values()).map((h) => h.name));
  const physicalHabits = customHabits.filter((h) => h.category === 'physical');
  const mentalHabits = customHabits.filter((h) => h.category === 'mental');
  const totalHabitCount = customHabits.length;
  const doneHabitCount = customHabits.filter((h) => completedHabitNames.has(h.name)).length;
  const habitPct =
    totalHabitCount > 0 ? Math.round((doneHabitCount / totalHabitCount) * 100) : 0;

  const litBeacons = record.litNodes.filter((n) => n.nodeType === 'beacon');
  const litCities = record.litNodes.filter((n) => n.nodeType === 'city');
  const litWonders = record.litNodes.filter((n) => n.nodeType === 'wonder');
  const rank = getDailyTitle(record, doneHabitCount);

  const curIdx = availableDates.indexOf(targetDate);
  const prevDate = curIdx > 0 ? availableDates[curIdx - 1] ?? null : null;
  const nextDate =
    curIdx >= 0 && curIdx < availableDates.length - 1 ? availableDates[curIdx + 1] ?? null : null;

  const shownAether = Math.round(record.earnedAether * animProgress);
  const shownStardust = Math.round(record.earnedStardust * animProgress);
  const shownObsidian = Math.round(record.earnedObsidian * animProgress);
  const shownShards = Math.round(record.earnedInsightShards * animProgress);

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-[75] flex items-center justify-center bg-[#040712]/84 p-3 backdrop-blur-xl sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="星海一日结算"
    >
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border-2 border-[#D99B43]/55 bg-gradient-to-b from-[#17192B] via-[#111526] to-[#0B0F1C] text-[#F4EFE6] shadow-[0_28px_90px_rgba(0,0,0,0.88),0_0_50px_rgba(245,158,11,0.14)]">
        {/* 顶栏：星夜木框羊皮纸仪态 */}
        <header className="relative border-b border-[#D99B43]/30 bg-gradient-to-r from-[#241B0F]/90 via-[#1B1729]/92 to-[#131C33]/90 px-5 py-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#F59E0B]/50 bg-[#F59E0B]/18 text-[#FDE68A] shadow-[0_0_20px_rgba(245,158,11,0.28)]">
                {isTodayPreview ? (
                  <Sun className="h-5 w-5 text-[#F59E0B]" />
                ) : (
                  <Moon className="h-5 w-5 text-[#FDE68A]" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold tracking-[0.16em] text-[#F59E0B]">
                    {isTodayPreview ? '今日实时手账' : '夜幕星海 · 一日结算'}
                  </span>
                  <span className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/16 px-2 py-0.5 text-[10px] font-bold text-[#FEF3C7]">
                    ✦ {rank.label}
                  </span>
                </div>
                <h2 className="mt-0.5 text-lg font-bold tracking-wide text-[#FEF3C7]">
                  {formatChineseDate(targetDate)}
                </h2>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {prevDate && (
                <button
                  type="button"
                  onClick={() => openDailySummary(prevDate)}
                  title={`查看前一日（${prevDate}）`}
                  className="rounded-lg border border-[#F4EFE6]/14 bg-[#0B1120]/70 p-1.5 text-[#CBD5E1] hover:border-[#F59E0B]/45 hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              )}
              {nextDate && (
                <button
                  type="button"
                  onClick={() => openDailySummary(nextDate)}
                  title={`查看后一日（${nextDate}）`}
                  className="rounded-lg border border-[#F4EFE6]/14 bg-[#0B1120]/70 p-1.5 text-[#CBD5E1] hover:border-[#F59E0B]/45 hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => dismissDailySummary()}
                aria-label="关闭一日结算"
                className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-[#E2E8F0]/78">“{rank.quote}”</p>
        </header>

        {/* 主结算明细卷轴 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* 1. 当日获得资源（星露谷式四格入库清单） */}
          <section className="rounded-2xl border border-[#D99B43]/30 bg-[#141A2E]/85 p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-bold text-[#FEF3C7]">
                <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
                当日资源入库
              </span>
              <span className="text-[10.5px] text-[#94A3B8]">
                总计 +{shownAether + shownStardust + shownObsidian} 份基建建材
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-[#38BDF8]/25 bg-[#0A1324] px-3 py-2 text-center">
                <div className="text-[10px] text-[#94A3B8]">以太结晶</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#38BDF8]">
                  +{shownAether}
                </div>
              </div>
              <div className="rounded-xl border border-[#F59E0B]/25 bg-[#19140C] px-3 py-2 text-center">
                <div className="text-[10px] text-[#94A3B8]">灵感星尘</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#F59E0B]">
                  +{shownStardust}
                </div>
              </div>
              <div className="rounded-xl border border-slate-400/25 bg-[#0F131D] px-3 py-2 text-center">
                <div className="text-[10px] text-[#94A3B8]">黑曜石碎块</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-slate-200">
                  +{shownObsidian}
                </div>
              </div>
              <div className="rounded-xl border border-purple-400/25 bg-[#161026] px-3 py-2 text-center">
                <div className="text-[10px] text-[#94A3B8]">顿悟碎片</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-purple-300">
                  +{shownShards}
                </div>
              </div>
            </div>
          </section>

          {/* 2. 当日专注时长 */}
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#38BDF8]/28 bg-[#0E182B]/90 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#38BDF8]/16 text-[#38BDF8]">
                <Clock className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="text-[10.5px] text-[#94A3B8]">当日沉浸专注时长</div>
                <div className="mt-0.5 text-base font-bold text-white">
                  {formatFocusSummary(record.focusSeconds)}
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-3 py-1.5 text-right">
              <div className="text-[10px] text-[#7DD3FC]">完成潜行场次</div>
              <div className="font-mono text-sm font-bold text-[#E0F2FE]">
                {record.focusSessionsCount} 场
              </div>
            </div>
          </section>

          {/* 3. 当日点亮的灯塔 / 城邦 / 奇观 与 完成的赏金任务 */}
          <section className="space-y-3 rounded-2xl border border-[#F4EFE6]/14 bg-[#10172A]/90 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-bold text-[#E0F2FE]">
                <Compass className="h-3.5 w-3.5 text-[#38BDF8]" />
                当日点亮与赏金战果
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-full bg-[#38BDF8]/15 px-2 py-0.5 text-[#7DD3FC]">
                  灯塔 ×{litBeacons.length}
                </span>
                <span className="rounded-full bg-[#F59E0B]/15 px-2 py-0.5 text-[#FDE68A]">
                  城邦 ×{litCities.length}
                </span>
                <span className="rounded-full bg-purple-500/18 px-2 py-0.5 text-purple-200">
                  奇观 ×{litWonders.length}
                </span>
                <span className="rounded-full bg-emerald-500/18 px-2 py-0.5 text-emerald-200">
                  赏金 ×{record.completedBounties.length}
                </span>
              </div>
            </div>

            {record.litNodes.length === 0 && record.completedBounties.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#F4EFE6]/12 bg-[#080E1C]/60 py-4 text-center text-[11px] text-[#94A3B8]">
                当日未点亮新节点或结清赏金，静心沉淀同样宝贵。
              </div>
            ) : (
              <div className="space-y-2">
                {record.litNodes.length > 0 && (
                  <div className="space-y-1">
                    {record.litNodes.map((node) => (
                      <div
                        key={node.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080F1E] px-3 py-1.5"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {node.nodeType === 'wonder' ? (
                            <Crown className="h-3.5 w-3.5 shrink-0 text-purple-300" />
                          ) : node.nodeType === 'city' ? (
                            <Castle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                          ) : (
                            <Flame className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                          )}
                          <span className="shrink-0 rounded bg-[#F4EFE6]/10 px-1.5 py-0.5 text-[9.5px] text-[#FDE68A]">
                            {node.nodeType === 'wonder'
                              ? '奇观'
                              : node.nodeType === 'city'
                                ? '城邦'
                                : '灯塔'}
                          </span>
                          <span className="truncate font-medium text-white">{node.title}</span>
                        </div>
                        <span className="shrink-0 text-[10px] text-[#94A3B8]">
                          {node.continentName}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {record.completedBounties.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {record.completedBounties.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-950/25 px-3 py-1.5"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <ScrollText className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-200">
                            赏金 · {BOUNTY_DIFFICULTY_META[b.difficulty].label}
                          </span>
                          <span className="truncate font-medium text-emerald-100">{b.title}</span>
                        </div>
                        <span className="shrink-0 text-[10px] font-semibold text-emerald-300">
                          ✓ 已结清
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. 当日习惯事件完成情况 */}
          <section className="space-y-2.5 rounded-2xl border border-emerald-400/22 bg-[#0E1828]/90 p-3.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-200">
                当日习惯事件完成情况（{doneHabitCount}/{totalHabitCount}）
              </span>
              <span className="font-mono text-xs font-bold text-emerald-300">{habitPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#070C17]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-[#38BDF8] to-[#F59E0B] transition-all duration-700"
                style={{ width: `${Math.round(habitPct * animProgress)}%` }}
              />
            </div>

            {totalHabitCount > 0 ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="space-y-1 rounded-xl border border-[#F4EFE6]/8 bg-[#080F1E]/85 p-2.5">
                  <div className="flex items-center gap-1 text-[10.5px] font-semibold text-[#7DD3FC]">
                    <Footprints className="h-3 w-3" />
                    体力习惯
                  </div>
                  {physicalHabits.map((h) => {
                    const done = completedHabitNames.has(h.name);
                    return (
                      <div key={h.id} className="flex items-center gap-1.5 text-[11px]">
                        <span
                          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded ${
                            done
                              ? 'bg-emerald-400 text-[#070B16]'
                              : 'border border-[#F4EFE6]/25'
                          }`}
                        >
                          {done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                        <span className={done ? 'text-emerald-200' : 'text-[#64748B]'}>
                          {h.name}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1 rounded-xl border border-[#F4EFE6]/8 bg-[#080F1E]/85 p-2.5">
                  <div className="flex items-center gap-1 text-[10.5px] font-semibold text-[#FDE68A]">
                    <BookOpen className="h-3 w-3" />
                    脑力习惯
                  </div>
                  {mentalHabits.map((h) => {
                    const done = completedHabitNames.has(h.name);
                    return (
                      <div key={h.id} className="flex items-center gap-1.5 text-[11px]">
                        <span
                          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded ${
                            done
                              ? 'bg-[#F59E0B] text-[#070B16]'
                              : 'border border-[#F4EFE6]/25'
                          }`}
                        >
                          {done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                        <span className={done ? 'text-[#FEF3C7]' : 'text-[#64748B]'}>
                          {h.name}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-[#94A3B8]">尚未配置习惯事件。</div>
            )}
          </section>
        </div>

        {/* 底部确认按钮 */}
        <footer className="border-t border-[#D99B43]/28 bg-[#0A0F1D]/95 px-5 py-3.5">
          <button
            type="button"
            onClick={() => dismissDailySummary()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#FBBF24] py-2.5 text-sm font-bold text-[#1A120B] shadow-[0_0_28px_rgba(245,158,11,0.38)] transition hover:brightness-110"
          >
            <Sparkles className="h-4 w-4" />
            <span>{isTodayPreview ? '收起今日手账' : '归档昨日手账 · 迎接新的一天'}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
