import { useState } from 'react';
import { CheckCircle2, Hammer, Lock, Sparkles, Users } from 'lucide-react';
import { getBuildingWorldPosition } from '@/canvas/autoTile';
import {
  canAffordCost,
  formatResourceCostShort,
  getBlueprintDef,
  isBuildingActiveConstructionSite,
  isBuildingCompleted,
  isGrandProjectAwaitingFunding,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import type { HomelandBuilding } from '@/types/world';

interface GrandProjectPanelProps {
  readonly building: HomelandBuilding;
  readonly onCloseModal: () => void;
}

const EMPTY_CITIZENS: readonly never[] = [];

export function GrandProjectPanel({ building, onCloseModal }: GrandProjectPanelProps) {
  const resources = useWorldStore((s) => s.habitState.resources);
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const fundGrandProjectNextStage = useWorldStore((s) => s.fundGrandProjectNextStage);
  const selectCitizens = useWorldStore((s) => s.selectCitizens);
  const issueRtsCommand = useWorldStore((s) => s.issueRtsCommand);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const def = getBlueprintDef(building.moduleCode);
  const stages = def?.grandProjectStages ?? [];
  const totalStages = building.projectTotalStages ?? stages.length;
  const completedStages = Math.min(totalStages, building.projectStage ?? 0);
  const completed = isBuildingCompleted(building);
  const activeSite = isBuildingActiveConstructionSite(building);
  const awaitingFunding = isGrandProjectAwaitingFunding(building);
  const stageProgress = Math.round(building.constructionProgress ?? 0);
  const nextStageDef = stages[completedStages] ?? null;

  const overallPercent = completed
    ? 100
    : Math.round(
        ((completedStages + (activeSite ? stageProgress / 100 : 0)) /
          Math.max(1, totalStages)) *
          100,
      );

  const builders = citizens.filter((c) => c.profession === 'builder');

  const dispatchCrewToBuild = (onlyBuilders: boolean) => {
    const crew = onlyBuilders && builders.length > 0 ? builders : citizens;
    if (crew.length === 0) {
      setFeedback({
        ok: false,
        text: '主岛尚未招募居民，请先前往「拓荒驿馆」招募居民前来施工！',
      });
      return;
    }
    const pos = getBuildingWorldPosition(building);
    const ids = crew.map((c) => c.id);
    selectCitizens(ids);
    issueRtsCommand({
      citizenIds: ids,
      kind: 'build',
      x: pos.x,
      y: pos.y,
      targetBuildingId: building.id,
    });
    onCloseModal();
  };

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
      {/* 顶部总览进度卡 */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[#38BDF8]/30 bg-gradient-to-br from-[#0F1B33]/95 to-[#0B1224]/95 p-4 sm:flex-row sm:items-center">
        <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl border border-[#F59E0B]/35 bg-[#070B16]/85 p-2">
          <img
            src={def?.previewPath ?? '/assets/sprites/build-grand-clocktower.png'}
            alt={building.label ?? def?.label ?? '大型工程'}
            className="h-full w-full object-contain"
          />
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white">
                {building.label ?? def?.label ?? '星辉大钟楼'}
              </h3>
              <p className="text-[11px] text-[#94A3B8]">
                {completed
                  ? '全部 6 个建造阶段圆满竣工！永恒星辉照耀母港。'
                  : awaitingFunding
                    ? `已完成 ${completedStages}/${totalStages} 阶段，等待投入第 ${completedStages + 1} 阶段建材。`
                    : `第 ${completedStages + 1}/${totalStages} 阶段「${nextStageDef?.title ?? ''}」施工中（${stageProgress}%）`}
              </p>
            </div>
            <span className="rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-3 py-1 font-mono text-xs font-bold text-[#BAE6FD]">
              总进度 {overallPercent}%
            </span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#070B16] ring-1 ring-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#0284C7] via-[#38BDF8] to-[#F59E0B] transition-all duration-500"
              style={{ width: `${Math.max(4, overallPercent)}%` }}
            />
          </div>

          {/* 操作按钮区 */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {awaitingFunding && nextStageDef && (
              <button
                type="button"
                disabled={!canAffordCost(resources, nextStageDef.cost)}
                onClick={() => {
                  const res = fundGrandProjectNextStage(building.id);
                  setFeedback({
                    ok: res.ok,
                    text: res.ok
                      ? `🔨 已注资开启第 ${res.stageIndex} 阶段施工！营造工匠已动身开工。`
                      : res.reason ?? '资源不足',
                  });
                }}
                className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-4 py-2 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  投入 {formatResourceCostShort(nextStageDef.cost)} 开启第 {completedStages + 1} 阶段
                </span>
              </button>
            )}

            {activeSite && (
              <>
                <button
                  type="button"
                  onClick={() => dispatchCrewToBuild(true)}
                  className="flex items-center gap-1.5 rounded-xl bg-[#38BDF8]/22 px-3.5 py-2 text-xs font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 transition hover:bg-[#38BDF8]/32"
                >
                  <Hammer className="h-3.5 w-3.5" />
                  <span>
                    {builders.length > 0
                      ? `召唤全部营造工匠施工（${builders.length}人）`
                      : `召唤全体居民前来施工（${citizens.length}人）`}
                  </span>
                </button>
                {builders.length > 0 && citizens.length > builders.length && (
                  <button
                    type="button"
                    onClick={() => dispatchCrewToBuild(false)}
                    className="flex items-center gap-1.5 rounded-xl border border-[#F4EFE6]/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#CBD5E1] transition hover:bg-white/10"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>全体总动员（{citizens.length}人）</span>
                  </button>
                )}
              </>
            )}
          </div>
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

      {/* 六阶段工程蓝图时间轴 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-[#E2E8F0]">
          <span>分阶段筑造蓝图（方案 B 三源协同工程）</span>
          <span className="text-[10.5px] font-normal text-[#94A3B8]">
            当前库存：{resources.aether}以太 · {resources.stardust}星尘 · {resources.obsidian}黑曜
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {stages.map((st, idx) => {
            const isDone = idx < completedStages;
            const isCurrent = idx === completedStages && !completed;
            const isBuildingNow = isCurrent && activeSite;
            const isWaitingFund = isCurrent && awaitingFunding;
            const affordable = canAffordCost(resources, st.cost);

            return (
              <div
                key={st.title}
                className={`rounded-2xl border p-3 transition ${
                  isDone
                    ? 'border-emerald-400/35 bg-emerald-500/[0.08]'
                    : isCurrent
                      ? 'border-[#F59E0B]/55 bg-[#F59E0B]/[0.10]'
                      : 'border-[#F4EFE6]/10 bg-[#10182C]/65 opacity-75'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                        isDone
                          ? 'bg-emerald-500/25 text-emerald-200'
                          : isCurrent
                            ? 'bg-[#F59E0B]/25 text-[#FDE68A]'
                            : 'bg-white/10 text-[#94A3B8]'
                      }`}
                    >
                      {isDone ? <CheckCircle2 className="h-3.5 w-3.5" /> : idx + 1}
                    </span>
                    <span className="text-xs font-bold text-white">{st.title}</span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      isDone
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : isBuildingNow
                          ? 'bg-[#38BDF8]/20 text-[#BAE6FD]'
                          : isWaitingFund
                            ? 'bg-[#F59E0B]/22 text-[#FDE68A]'
                            : 'bg-white/5 text-[#64748B]'
                    }`}
                  >
                    {isDone
                      ? '已完工'
                      : isBuildingNow
                        ? `施工 ${stageProgress}%`
                        : isWaitingFund
                          ? '待注资'
                          : '未开启'}
                  </span>
                </div>

                <p className="mt-1.5 text-[11px] text-[#CBD5E1]">{st.summary}</p>

                <div className="mt-2 flex items-center justify-between text-[10.5px]">
                  <span
                    className={`font-mono ${
                      isDone
                        ? 'text-emerald-300/80'
                        : affordable
                          ? 'text-[#FDE68A]'
                          : 'text-[#94A3B8]'
                    }`}
                  >
                    {idx === 0 ? '奠基材料：' : '阶段建材：'}
                    {formatResourceCostShort(st.cost)}
                  </span>
                  {!isDone && !isCurrent && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-[#64748B]">
                      <Lock className="h-3 w-3" />
                      按序建造
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
