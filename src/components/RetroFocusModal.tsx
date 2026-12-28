import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Feather,
  Sparkles,
  X,
} from 'lucide-react';
import {
  computeFocusDurationReward,
  type FocusAttributionTarget,
  type FocusSettlementSummary,
} from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import { FocusAttributionPicker } from './FocusAttributionPicker';

export interface RetroFocusInitialDraft {
  readonly durationMinutes?: number;
  readonly source?: 'manual' | 'auto_capture';
  readonly appName?: string;
  readonly label?: string;
  readonly suggestionId?: string;
}

interface RetroFocusModalProps {
  readonly open: boolean;
  readonly initialDraft?: RetroFocusInitialDraft | null;
  readonly onClose: () => void;
  readonly onLogged?: (
    summary: FocusSettlementSummary,
    suggestionId?: string,
  ) => void;
}

const PRESET_MINUTES = [15, 25, 30, 45, 60, 90] as const;

/**
 * 【事后补录航程弹窗 · RetroFocusModal】
 * 解决“忘了开 Terra 但已经认真干了一阵子”的脱节痛点：
 * 3 秒选时长 + 可多选归档任意城邦/灯塔/赏金/习惯（也可不选直接领自由探索奖）+ 一句话备忘。
 */
export function RetroFocusModal({
  open,
  initialDraft = null,
  onClose,
  onLogged,
}: RetroFocusModalProps) {
  const recordRetroFocusLog = useWorldStore((s) => s.recordRetroFocusLog);
  const habitState = useWorldStore((s) => s.habitState);

  const [minutes, setMinutes] = useState<number>(30);
  const [attributions, setAttributions] = useState<readonly FocusAttributionTarget[]>([]);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setMinutes(
      initialDraft?.durationMinutes
        ? Math.max(5, Math.min(360, Math.round(initialDraft.durationMinutes)))
        : 30,
    );
    setAttributions([]);
    setNote('');
  }, [open, initialDraft]);

  if (!open) return null;

  const safeMins = Math.max(5, Math.min(360, Math.round(minutes || 5)));
  const durationReward = computeFocusDurationReward(safeMins * 60);
  const goldenFactor = habitState.vitalityStatus === 'golden' ? 1.25 : 1;
  const previewAether = durationReward.qualified
    ? Math.round(durationReward.baseAether * goldenFactor)
    : Math.round(Math.max(3, Math.round(safeMins * 0.6)) * goldenFactor);
  const previewStardust = durationReward.qualified
    ? Math.round(durationReward.baseStardust * goldenFactor)
    : Math.round(Math.max(2, Math.round(safeMins * 0.4)) * goldenFactor);
  const previewObsidian = durationReward.qualified
    ? Math.round(durationReward.baseObsidian * goldenFactor)
    : Math.round(Math.max(1, Math.round(safeMins * 0.25)) * goldenFactor);

  const handleSubmit = () => {
    const summary = recordRetroFocusLog({
      durationMinutes: safeMins,
      attributions,
      label: initialDraft?.label,
      note: note.trim() || undefined,
      source: initialDraft?.source ?? 'manual',
      appName: initialDraft?.appName,
    });
    if (summary) {
      onLogged?.(summary, initialDraft?.suggestionId);
    }
    onClose();
  };

  const isAutoCapture = initialDraft?.source === 'auto_capture';

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/78 p-3.5 backdrop-blur-md">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#F59E0B]/35 bg-gradient-to-b from-[#131C30] to-[#090E1B] text-[#F4EFE6] shadow-[0_24px_80px_rgba(0,0,0,0.82)]">
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-3 border-b border-[#F4EFE6]/10 px-5 py-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#FDE68A]">
              <Feather className="h-3 w-3" />
              <span>{isAutoCapture ? '无感捕获 · 认领航程' : '补录航海日志'}</span>
            </div>
            <h2 className="mt-1.5 text-base font-semibold text-white">
              {isAutoCapture && initialDraft?.appName
                ? `你在 ${initialDraft.appName} 投入了 ${safeMins} 分钟`
                : '把刚刚忘了计时的专注收进 Terra'}
            </h2>
            <p className="mt-0.5 text-[11px] text-[#94A3B8]">
              只要真的投入了心血，事后补记也完全算数；支持一次多选多个中途切换过的任务。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭补录弹窗"
            className="rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体内容 */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          {/* 1. 时长速选 */}
          <div className="space-y-2 rounded-2xl border border-[#F4EFE6]/10 bg-[#070B16]/75 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#F4EFE6]">
                <Clock className="h-3.5 w-3.5 text-[#F59E0B]" />
                <span>刚刚大约专注了多久？</span>
              </span>
              <span className="font-mono text-xs font-bold text-[#FDE68A]">
                {safeMins} 分钟
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESET_MINUTES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setMinutes(preset)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                    safeMins === preset
                      ? 'bg-[#F59E0B] text-[#070B16] shadow-[0_0_16px_rgba(245,158,11,0.35)]'
                      : 'bg-[#121B2F] text-[#CBD5E1] hover:bg-[#1C2A47]'
                  }`}
                >
                  {preset} 分钟
                </button>
              ))}
              <div className="inline-flex items-center gap-1 rounded-xl border border-[#F4EFE6]/12 bg-[#0C1324] px-2 py-0.5">
                <input
                  type="number"
                  min={5}
                  max={360}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                  className="w-12 bg-transparent text-center font-mono text-[11px] text-white focus:outline-none"
                />
                <span className="text-[10px] text-[#94A3B8]">分</span>
              </div>
            </div>

            {/* 实时奖励预览 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/22 bg-[#F59E0B]/[0.07] px-3 py-1.5 text-[10.5px]">
              <span className="inline-flex items-center gap-1 text-[#FEF3C7]">
                <Sparkles className="h-3 w-3 text-[#F59E0B]" />
                {durationReward.qualified
                  ? `${durationReward.tierLabel} (${durationReward.flowMultiplier.toFixed(2)}x)`
                  : '基础探索收获'}
              </span>
              <span className="flex items-center gap-2.5 font-mono font-semibold">
                <span className="text-[#38BDF8]">+{previewAether} 以太</span>
                <span className="text-[#F59E0B]">+{previewStardust} 星尘</span>
                <span className="text-slate-300">+{previewObsidian} 黑曜石</span>
              </span>
            </div>
          </div>

          {/* 2. 多选归属选择器 */}
          <FocusAttributionPicker
            selected={attributions}
            onChange={setAttributions}
            compact
          />

          {/* 3. 可选一句话收获/顿悟备忘 */}
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[#CBD5E1]">
              顺手记一句收获或顿悟（选填，若勾选了城邦/灯塔将自动记为 Aha Note）
            </label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="比如：理清了动态规划状态转移方程，或者写完实验二..."
              className="w-full rounded-xl border border-[#F4EFE6]/12 bg-[#070B16]/85 px-3 py-2 text-xs text-[#F4EFE6] placeholder:text-[#64748B] focus:border-[#F59E0B]/55 focus:outline-none"
            />
          </div>
        </div>

        {/* 底部提交栏 */}
        <div className="flex items-center justify-end gap-2 border-t border-[#F4EFE6]/10 bg-[#070B16]/70 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#F4EFE6]/14 px-4 py-2 text-xs text-[#CBD5E1] transition hover:bg-[#F4EFE6]/8"
          >
            先不补了
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-5 py-2 text-xs font-semibold text-[#1A120B] shadow-[0_0_24px_rgba(245,158,11,0.38)] transition hover:brightness-110 active:scale-95"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>
              {(() => {
                if (attributions.length === 0) return `补录 ${safeMins}m 并领奖`;
                const doneCnt = attributions.filter((a) => a.markCompleted === true).length;
                if (doneCnt === 0) {
                  return `补录 ${safeMins}m · 仅记录 ${attributions.length} 项专注`;
                }
                if (doneCnt === attributions.length) {
                  return `补录 ${safeMins}m · 记录并完成 ${doneCnt} 项`;
                }
                return `补录 ${safeMins}m · 记录 ${attributions.length} 项（${doneCnt} 项完成）`;
              })()}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
