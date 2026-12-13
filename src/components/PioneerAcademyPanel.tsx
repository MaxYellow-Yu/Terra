import { useMemo, useState } from 'react';
import { Award, CheckCircle2, GraduationCap, Heart, Sparkles, Star, Users } from 'lucide-react';
import {
  getCitizenLevelInfo,
  getCitizenOutfitMeta,
} from '@/db/buildingCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import {
  CITIZEN_PROFESSION_META,
  type CitizenProfession,
} from '@/types/world';

const OFFICIAL_PROFESSIONS: readonly Exclude<CitizenProfession, 'novice'>[] = [
  'builder',
  'scholar',
  'farmer',
  'guardian',
];

const EMPTY_CITIZENS: readonly never[] = [];

export function PioneerAcademyPanel() {
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const studyCompanionId = useWorldStore((s) => s.studyCompanionId ?? null);
  const selectedCitizenIds = useWorldStore((s) => s.selectedCitizenIds);
  const setStudyCompanion = useWorldStore((s) => s.setStudyCompanion);
  const graduateCitizenProfession = useWorldStore((s) => s.graduateCitizenProfession);
  const promoteCitizenProfessionTier = useWorldStore((s) => s.promoteCitizenProfessionTier);

  const initialCitizenId = useMemo(() => {
    if (selectedCitizenIds.length > 0) {
      const hit = citizens.find((c) => c.id === selectedCitizenIds[0]);
      if (hit) return hit.id;
    }
    if (studyCompanionId && citizens.some((c) => c.id === studyCompanionId)) {
      return studyCompanionId;
    }
    return citizens[0]?.id ?? null;
  }, [citizens, selectedCitizenIds, studyCompanionId]);

  const [activeCitizenId, setActiveCitizenId] = useState<string | null>(initialCitizenId);
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );

  const activeCitizen =
    citizens.find((c) => c.id === activeCitizenId) ?? citizens[0] ?? null;

  if (citizens.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-6 py-12 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#38BDF8]/30 bg-[#38BDF8]/10">
          <GraduationCap className="h-7 w-7 text-[#38BDF8]" />
        </div>
        <h3 className="text-base font-bold text-white">拓荒学院已开学，正静候首批学员</h3>
        <p className="max-w-md text-xs leading-relaxed text-[#94A3B8]">
          前往主岛的「拓荒驿馆」招募新居民后，新居民将作为「🌱 见习新民」入驻。
          设 TA 为专注伴读伙伴，通过真实专注积累经验值，即可回到这里毕业转职为营造工匠、星辉学者、拓荒农夫或守夜卫士！
        </p>
      </div>
    );
  }

  const currentProf: CitizenProfession = activeCitizen?.profession ?? 'novice';
  const currentTier: 1 | 2 = activeCitizen?.professionTier ?? 1;
  const currentProfMeta = CITIZEN_PROFESSION_META[currentProf];
  const currentExp = Math.max(0, Math.floor(activeCitizen?.exp ?? 0));
  const lvlInfo = getCitizenLevelInfo(currentExp);
  const isCompanion = Boolean(activeCitizen && studyCompanionId === activeCitizen.id);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* 左侧学员名册 */}
      <aside className="flex shrink-0 gap-2 overflow-x-auto border-b border-[#F4EFE6]/10 bg-[#080D1B]/70 p-3 md:w-64 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r">
        <div className="hidden items-center justify-between px-1 pb-1 text-[11px] font-semibold text-[#94A3B8] md:flex">
          <span className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-[#38BDF8]" />
            在校居民（{citizens.length}）
          </span>
          <span className="text-[10px] text-[#64748B]">点选研修</span>
        </div>

        {citizens.map((c) => {
          const prof: CitizenProfession = c.profession ?? 'novice';
          const tier: 1 | 2 = c.professionTier ?? 1;
          const pMeta = CITIZEN_PROFESSION_META[prof];
          const oMeta = getCitizenOutfitMeta(c.outfit);
          const isSelected = activeCitizen?.id === c.id;
          const isComp = studyCompanionId === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setActiveCitizenId(c.id);
                setFeedback(null);
              }}
              className={`flex shrink-0 items-center gap-2.5 rounded-2xl border p-2.5 text-left transition md:w-full ${
                isSelected
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/14 shadow-[0_0_18px_rgba(56,189,248,0.16)]'
                  : 'border-[#F4EFE6]/10 bg-[#10182C]/70 hover:border-[#F4EFE6]/25'
              }`}
            >
              <img
                src={oMeta.avatarPath}
                alt={c.name}
                className="h-10 w-10 shrink-0 rounded-xl border border-[#F4EFE6]/15 bg-[#070B16] object-contain p-0.5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="truncate text-xs font-bold text-white">{c.name}</span>
                  {isComp && (
                    <Star className="h-3 w-3 shrink-0 fill-[#F59E0B] text-[#F59E0B]" />
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[10px]">
                  <span className={`rounded-full border px-1.5 py-0.2 ${pMeta.accentClass}`}>
                    {pMeta.icon} {tier >= 2 ? pMeta.masterLabel : pMeta.label}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-[#38BDF8]">
                  可用经验：{Math.floor(c.exp ?? 0)} EXP
                </div>
              </div>
            </button>
          );
        })}
      </aside>

      {/* 右侧职业研修与晋升区 */}
      {activeCitizen && (
        <section className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* 当前学员档案卡 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F4EFE6]/12 bg-gradient-to-br from-[#121D36]/90 to-[#0C1324]/90 p-4">
            <div className="flex items-center gap-3">
              <img
                src={getCitizenOutfitMeta(activeCitizen.outfit).avatarPath}
                alt={activeCitizen.name}
                className="h-14 w-14 rounded-2xl border border-[#38BDF8]/35 bg-[#070B16] object-contain p-1"
              />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-white">{activeCitizen.name}</h3>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${currentProfMeta.accentClass}`}
                  >
                    {currentProfMeta.icon}{' '}
                    {currentTier >= 2 ? currentProfMeta.masterLabel : currentProfMeta.label}
                  </span>
                  <span className="rounded-full border border-[#F4EFE6]/15 bg-[#F4EFE6]/5 px-2 py-0.5 text-[10px] text-[#CBD5E1]">
                    Lv.{lvlInfo.level} · {lvlInfo.title}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-[#94A3B8]">
                  <span className="font-mono font-semibold text-[#38BDF8]">
                    可用经验：{currentExp} EXP
                  </span>
                  <span className="inline-flex items-center gap-1 text-rose-300">
                    <Heart className="h-3 w-3 fill-rose-400 text-rose-400" />
                    亲密 {Math.floor(activeCitizen.affinity ?? 0)}
                  </span>
                  <span>
                    施工效率：
                    <strong className="text-[#FDE68A]">
                      {(currentTier >= 2
                        ? currentProfMeta.masterBuildSpeedMultiplier
                        : currentProfMeta.buildSpeedMultiplier
                      ).toFixed(1)}
                      ×
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                setStudyCompanion(isCompanion ? null : activeCitizen.id)
              }
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                isCompanion
                  ? 'border-[#F59E0B]/55 bg-[#F59E0B]/18 text-[#FDE68A] hover:bg-[#F59E0B]/28'
                  : 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#BAE6FD] hover:bg-[#38BDF8]/25'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isCompanion ? '当前专注伴读伙伴' : '设为伴读赚取经验'}</span>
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

          {/* 大师阶位晋升卡（已就职正式职业且尚未达 2 阶时显示） */}
          {currentProf !== 'novice' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/35 bg-[#F59E0B]/[0.08] p-3.5">
              <div className="flex items-start gap-2.5">
                <Award className="mt-0.5 h-5 w-5 shrink-0 text-[#F59E0B]" />
                <div>
                  <div className="text-xs font-bold text-[#FEF3C7]">
                    {currentTier >= 2
                      ? `已达成大师阶位：${currentProfMeta.masterLabel}`
                      : `高阶大师晋升：${currentProfMeta.label} → ${currentProfMeta.masterLabel}`}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#FDE68A]/80">
                    {currentProf === 'builder'
                      ? '大营造师施工效率跃升至 3.5×，建造普通建筑与大型奇观神速完工！'
                      : currentProf === 'scholar'
                        ? '大星象学家伴读同行经验加成提升至 +35%！'
                        : currentProf === 'farmer'
                          ? '星田园艺师施工效率提升至 1.2×，二期星麦田收成大幅提高！'
                          : '黑曜统领施工效率提升至 1.0×，三期守城战获得强力城墙护盾光环！'}
                  </p>
                </div>
              </div>

              {currentTier >= 2 ? (
                <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  已满阶
                </span>
              ) : (
                <button
                  type="button"
                  disabled={currentExp < currentProfMeta.masterExpCost}
                  onClick={() => {
                    const res = promoteCitizenProfessionTier(activeCitizen.id);
                    setFeedback({
                      ok: res.ok,
                      text: res.ok
                        ? `🌟 「${activeCitizen.name}」成功晋升为「${currentProfMeta.masterLabel}」！`
                        : res.reason ?? '经验不足',
                    });
                  }}
                  className="shrink-0 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  消耗 {currentProfMeta.masterExpCost} EXP 晋升大师
                </button>
              )}
            </div>
          )}

          {/* 四大职业转职网格 */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h4 className="text-xs font-bold text-[#E2E8F0]">
                {currentProf === 'novice'
                  ? '选择毕业职业（首次转职仅需 25 EXP）'
                  : '跨院系进修转职（改换职业需 40 EXP）'}
              </h4>
              <span className="text-[10.5px] text-[#64748B]">
                转职消耗居民个人经验，保留亲密值与同行统计
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {OFFICIAL_PROFESSIONS.map((profId) => {
                const meta = CITIZEN_PROFESSION_META[profId];
                const isCurrent = currentProf === profId;
                const cost =
                  currentProf === 'novice' ? meta.firstGraduateExpCost : meta.switchExpCost;
                const canAfford = currentExp >= cost;

                return (
                  <div
                    key={profId}
                    className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                      isCurrent
                        ? 'border-emerald-400/50 bg-emerald-500/10'
                        : 'border-[#F4EFE6]/12 bg-[#10182C]/80 hover:border-[#38BDF8]/35'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-lg">{meta.icon}</span>
                          <div>
                            <div className="text-xs font-bold text-white">{meta.label}</div>
                            <div className="text-[10px] text-[#94A3B8]">
                              大师阶：{meta.masterLabel}
                            </div>
                          </div>
                        </div>
                        {profId === 'builder' && (
                          <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-semibold text-amber-200">
                            一期推荐
                          </span>
                        )}
                      </div>

                      <p className="mt-2 text-[11px] leading-relaxed text-[#CBD5E1]">
                        {meta.tagline}
                      </p>

                      <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
                        <span className="rounded-md bg-white/5 px-2 py-0.5 text-[#FDE68A]">
                          建造 {meta.buildSpeedMultiplier}× / {meta.masterBuildSpeedMultiplier}×
                        </span>
                        {meta.companionExpBonus > 0 && (
                          <span className="rounded-md bg-[#38BDF8]/15 px-2 py-0.5 text-[#BAE6FD]">
                            伴读 EXP +{Math.round(meta.companionExpBonus * 100)}% / +35%
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-white/8">
                      {isCurrent ? (
                        <div className="flex items-center justify-center gap-1.5 py-1 text-xs font-semibold text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          当前职业
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            const res = graduateCitizenProfession(activeCitizen.id, profId);
                            setFeedback({
                              ok: res.ok,
                              text: res.ok
                                ? `${meta.icon} 「${activeCitizen.name}」正式转职为「${meta.label}」！`
                                : res.reason ?? '经验不足',
                            });
                          }}
                          className={`w-full rounded-xl py-2 text-xs font-bold transition ${
                            canAfford
                              ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 hover:bg-[#38BDF8]/32'
                              : 'cursor-not-allowed bg-white/5 text-[#64748B]'
                          }`}
                        >
                          {canAfford
                            ? `${currentProf === 'novice' ? '毕业成为' : '转职为'} ${meta.label}（${cost} EXP）`
                            : `经验不足（需 ${cost} EXP，差 ${cost - currentExp}）`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
