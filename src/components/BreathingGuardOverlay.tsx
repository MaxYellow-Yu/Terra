import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowLeft, Compass, Shield, Wind, X } from 'lucide-react';
import {
  resolveNativeBreathingGuard,
  type DistractionEventPayload,
} from '@/native/focusGuardBridge';

interface BreathingGuardOverlayProps {
  /** 是否作为 Tauri 独立置顶浮窗运行（index.html?mode=breathing-guard） */
  readonly standalone?: boolean;
  readonly anchorTitle?: string;
  readonly targetLabel?: string;
  readonly targetKey?: string | null;
  readonly onClose?: (action: 'return' | 'proceed') => void;
}

const TOTAL_SECONDS = 10;
const RING_R = 76;
const RING_C = 2 * Math.PI * RING_R;

/**
 * 居中置顶深色「10 秒呼吸减速带」组件：
 * - 在 Windows Tauri 端作为独立居中深色浮窗（560×540）呈现，绝不锁死全屏与桌面；
 * - 在 Web / 预览模式下作为居中半透明覆盖层呈现；
 * - 支持复用窗口时自动重置 10 秒呼吸倒计时、拖动顶部区域以及按 Esc / 点击右上角「×」随时关闭。
 */
export function BreathingGuardOverlay({
  standalone = false,
  anchorTitle: propAnchor,
  targetLabel: propTarget,
  targetKey: propKey,
  onClose,
}: BreathingGuardOverlayProps) {
  const initialParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;

  const [anchorTitle, setAnchorTitle] = useState<string>(
    propAnchor || initialParams?.get('anchor') || '当前专注探索任务',
  );
  const [targetLabel, setTargetLabel] = useState<string>(
    propTarget || initialParams?.get('target') || '外部娱乐窗口',
  );
  const [targetKey, setTargetKey] = useState<string | null>(
    propKey ?? initialParams?.get('key') ?? null,
  );
  const [sessionNonce, setSessionNonce] = useState<number>(0);
  const [remaining, setRemaining] = useState<number>(TOTAL_SECONDS);

  useEffect(() => {
    if (propAnchor !== undefined) {
      setAnchorTitle(propAnchor || '当前专注探索任务');
    }
    if (propTarget !== undefined) {
      setTargetLabel(propTarget || '外部娱乐窗口');
    }
    if (propKey !== undefined) {
      setTargetKey(propKey);
    }
  }, [propAnchor, propTarget, propKey]);

  // 独立浮窗被复用唤起时，实时接收 Rust 推送的最新焦点信息并重置 10 秒倒计时
  useEffect(() => {
    if (!standalone) {
      return;
    }
    let unlisten: (() => void) | null = null;
    void listen<DistractionEventPayload>('terra://breathing-guard-update', (ev) => {
      const p = ev.payload;
      setAnchorTitle(p.anchorTitle || '当前专注探索任务');
      setTargetLabel(p.windowTitle || p.processName || '外部娱乐窗口');
      setTargetKey(p.targetKey || null);
      setSessionNonce((n) => n + 1);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {
        // 忽略非 Tauri 环境异常
      });

    return () => {
      unlisten?.();
    };
  }, [standalone]);

  useEffect(() => {
    setRemaining(TOTAL_SECONDS);
    const id = window.setInterval(() => {
      setRemaining((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [anchorTitle, targetLabel, sessionNonce]);

  const handleAction = useCallback(
    async (action: 'return' | 'proceed') => {
      if (standalone) {
        try {
          await resolveNativeBreathingGuard(action, targetKey);
        } catch {
          // 兜底直接退出全屏并隐藏当前遮罩窗，避免任何极端情况下无法退出
          try {
            const win = getCurrentWindow();
            await win.setFullscreen(false);
            await win.setAlwaysOnTop(false);
            await win.hide();
          } catch {
            window.close();
          }
        }
      }
      onClose?.(action);
    },
    [standalone, targetKey, onClose],
  );

  // 支持按 Esc 随时收起呼吸浮窗并返回工作台
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        void handleAction('return');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAction]);

  const elapsed = TOTAL_SECONDS - remaining;
  const progress = Math.min(1, elapsed / TOTAL_SECONDS);
  const dashOffset = RING_C * (1 - progress);
  // 前 4 秒吸气扩张，后 6 秒呼气舒缓收缩
  const isInhale = remaining > 6;
  const breathScale = remaining === 0 ? 1 : isInhale ? 1.12 : 0.9;

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center select-none text-[#F4EFE6] ${
        standalone
          ? 'bg-[#070B16] px-6 py-8'
          : 'bg-[#070B16]/88 px-6 backdrop-blur-xl'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="10 秒呼吸减速带"
    >
      {/* 仅在 Web 预览浮层提供右上角关闭按钮；Windows 原生防干扰窗不可拖动、全屏覆盖，需点击「回到工作台」或完成 10 秒倒计时 */}
      {!standalone && (
        <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4 py-3">
          <span className="text-[10.5px] font-medium tracking-wider text-[#64748B]">
            预览模式 · 按 Esc 返回
          </span>
          <button
            type="button"
            onClick={() => void handleAction('return')}
            aria-label="关闭呼吸减速带"
            title="关闭并返回工作台 (Esc)"
            className="rounded-lg border border-[#F4EFE6]/12 bg-[#0F172A]/85 p-1.5 text-[#94A3B8] transition hover:border-[#38BDF8]/40 hover:bg-[#1E293B] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="w-full max-w-md text-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3.5 py-1 text-[11px] font-medium tracking-wider text-[#7DD3FC]">
          <Shield className="h-3.5 w-3.5" />
          <span>10 秒呼吸减速带 · 元认知缓冲</span>
        </div>

        <h1 className="mt-3.5 line-clamp-2 text-lg font-bold tracking-tight text-[#F4EFE6] sm:text-xl">
          你正在专注：{anchorTitle}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
          检测到即将切换至 <span className="font-medium text-[#E2E8F0]">{targetLabel}</span>
          。没有惩罚与羞辱——先跟随圆环深呼吸 10 秒，再自主决定下一步。
        </p>

        {/* 10 秒呼吸圆环 */}
        <div className="relative mx-auto my-6 flex h-44 w-44 items-center justify-center">
          <div
            className="absolute inset-4 rounded-full bg-[#38BDF8]/18 blur-2xl transition-transform duration-[4000ms] ease-in-out"
            style={{ transform: `scale(${breathScale})` }}
          />
          <svg
            viewBox="0 0 200 200"
            className="h-full w-full -rotate-90 drop-shadow-[0_0_24px_rgba(56,189,248,0.45)]"
            aria-hidden="true"
          >
            <circle
              cx="100"
              cy="100"
              r={RING_R}
              fill="none"
              stroke="rgba(148,163,184,0.18)"
              strokeWidth="6"
            />
            <circle
              cx="100"
              cy="100"
              r={RING_R}
              fill="none"
              stroke="#38BDF8"
              strokeWidth="6.5"
              strokeLinecap="round"
              strokeDasharray={RING_C}
              strokeDashoffset={dashOffset}
              className="transition-[stroke-dashoffset] duration-1000 ease-linear"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <Wind className="mb-1 h-5 w-5 text-[#7DD3FC]" />
            <div className="text-3xl font-bold tabular-nums text-white">
              {remaining > 0 ? `${remaining}s` : '✓'}
            </div>
            <div className="mt-1 text-xs font-medium text-[#BAE6FD]">
              {remaining === 0 ? '呼吸完成' : isInhale ? '缓缓吸气...' : '放松呼气...'}
            </div>
          </div>
        </div>

        {/* 双自主决策按钮 */}
        <div className="flex flex-col items-center justify-center gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={() => void handleAction('return')}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#38BDF8] px-5 py-2.5 text-sm font-semibold text-[#070B16] shadow-[0_0_24px_rgba(56,189,248,0.4)] transition hover:bg-[#7DD3FC] sm:w-auto"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>回到工作台</span>
          </button>

          <button
            type="button"
            disabled={remaining > 0}
            onClick={() => void handleAction('proceed')}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl border border-[#F4EFE6]/18 bg-[#141D32]/85 px-5 py-2.5 text-sm font-medium text-[#F4EFE6]/90 transition hover:border-[#F4EFE6]/35 hover:bg-[#1C2845] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
          >
            <Compass className="h-4 w-4 text-[#94A3B8]" />
            <span>{remaining > 0 ? `仍要进入 (${remaining}s)` : '仍要进入（5 分钟免扰）'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
