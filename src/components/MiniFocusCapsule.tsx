import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  CheckCircle2,
  Feather,
  Maximize2,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  clearDesktopTavernEmptyAlert,
  getMiniFocusSnapshotFromNative,
  hideMiniCapsuleWindow,
  resizeMiniCapsuleWindow,
  sendMiniCapsuleAction,
  type AutoCaptureSuggestion,
  type MiniFocusStatePayload,
  type TavernAlertPayload,
} from '@/native/desktopCompanionBridge';

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeWallElapsed(state: MiniFocusStatePayload): number {
  if (!state.active) return 0;
  if (state.startedAt) {
    const ms = Date.parse(state.startedAt);
    if (!Number.isNaN(ms)) {
      return Math.max(state.elapsedSeconds, Math.floor((Date.now() - ms) / 1000));
    }
  }
  return Math.max(0, Math.floor(state.elapsedSeconds));
}

/**
 * 独立桌面迷你悬浮胶囊窗口（`index.html?mode=mini-focus`）
 * - 专注期间：极简置顶小胶囊，展示实时计时，支持一键打开结算/主城或拖动到屏幕任意角落；
 * - 无感捕获触发时：温和角落卡片，支持「一键收进 Terra（不切窗口）」「多选归属补录」「忽略」；
 * - 空闲呼出时：一键盲开专注或快速补录。
 */
export function MiniFocusCapsule() {
  const [focusState, setFocusState] = useState<MiniFocusStatePayload>({
    active: false,
    anchorTitle: '',
    phase: 'idle',
    startedAt: null,
    elapsedSeconds: 0,
    isBlindMode: false,
  });
  const [suggestion, setSuggestion] = useState<AutoCaptureSuggestion | null>(null);
  const [tavernAlert, setTavernAlert] = useState<TavernAlertPayload | null>(null);
  const [nowTick, setNowTick] = useState(0);
  const [claimedToast, setClaimedToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getMiniFocusSnapshotFromNative().then((snap) => {
      if (!active || !snap) return;
      setFocusState(snap.focusState);
      setSuggestion(snap.latestSuggestion);
      setTavernAlert(snap.tavernAlert);
    });

    const unlistenPromises = [
      listen<MiniFocusStatePayload>('terra://mini-focus-state', (ev) => {
        if (!active || !ev.payload) return;
        setFocusState(ev.payload);
      }),
      listen<AutoCaptureSuggestion | null>('terra://mini-capture-update', (ev) => {
        if (!active) return;
        setSuggestion(ev.payload ?? null);
      }),
      listen<TavernAlertPayload | null>('terra://mini-tavern-alert', (ev) => {
        if (!active) return;
        setTavernAlert(ev.payload ?? null);
      }),
    ];

    return () => {
      active = false;
      for (const p of unlistenPromises) {
        void p.then((un) => un());
      }
    };
  }, []);

  useEffect(() => {
    if (!focusState.active) return;
    const timer = window.setInterval(() => setNowTick((v) => v + 1), 1000);
    return () => window.clearInterval(timer);
  }, [focusState.active]);

  // 按当前展示形态自动微调胶囊尺寸
  const showTavernCard = !focusState.active && Boolean(tavernAlert) && !claimedToast;
  const showCaptureCard = !focusState.active && !showTavernCard && Boolean(suggestion) && !claimedToast;
  useEffect(() => {
    if (showTavernCard || showCaptureCard) {
      void resizeMiniCapsuleWindow(348, 126);
    } else if (focusState.active) {
      void resizeMiniCapsuleWindow(296, 56);
    } else {
      void resizeMiniCapsuleWindow(284, 56);
    }
  }, [showTavernCard, showCaptureCard, focusState.active, claimedToast]);

  const handleStartDrag = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    void getCurrentWindow().startDragging();
  };

  void nowTick;
  const elapsed = computeWallElapsed(focusState);
  const isCruise = elapsed >= 5 * 60;

  // 1. 一键认领成功反馈态（1.6 秒后自动隐身，不打断当前工作）
  if (claimedToast) {
    return (
      <div
        onMouseDown={handleStartDrag}
        className="flex h-screen w-screen cursor-grab items-center justify-between gap-2 rounded-2xl border border-emerald-400/50 bg-[#0A1624] px-3.5 text-xs text-emerald-100 select-none"
      >
        <div className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span className="truncate">{claimedToast}</span>
        </div>
      </div>
    );
  }

  // 1.5 暖灯小馆食物耗尽桌面角落提醒态
  if (showTavernCard && tavernAlert) {
    return (
      <div
        onMouseDown={handleStartDrag}
        className="flex h-screen w-screen cursor-grab flex-col justify-between rounded-2xl border border-rose-400/55 bg-gradient-to-br from-[#24131B] to-[#0B0F1A] px-3.5 py-2.5 text-[#F4EFE6] select-none"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[11.5px] font-bold text-rose-200">
              {tavernAlert.title}
            </div>
            <div className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-[#CBD5E1]/85">
              {tavernAlert.body}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setTavernAlert(null);
              void clearDesktopTavernEmptyAlert();
              void hideMiniCapsuleWindow();
            }}
            aria-label="关闭提醒"
            className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setTavernAlert(null);
              void clearDesktopTavernEmptyAlert();
              void sendMiniCapsuleAction({ action: 'open_main' });
            }}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-2.5 py-1.5 text-[11px] font-bold text-[#1A120B] transition hover:brightness-110"
          >
            <span>打开主城去补货</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTavernAlert(null);
              void clearDesktopTavernEmptyAlert();
              void hideMiniCapsuleWindow();
            }}
            className="rounded-xl border border-white/14 px-2.5 py-1.5 text-[10.5px] text-[#CBD5E1] transition hover:bg-white/10"
          >
            知道了
          </button>
        </div>
      </div>
    );
  }

  // 2. 桌面无感捕获认领态
  if (showCaptureCard && suggestion) {
    return (
      <div
        onMouseDown={handleStartDrag}
        className="flex h-screen w-screen cursor-grab flex-col justify-between rounded-2xl border border-[#F59E0B]/50 bg-gradient-to-br from-[#131C30] to-[#080D19] px-3.5 py-2.5 text-[#F4EFE6] select-none"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span className="truncate">
                捕获到你在 {suggestion.appLabel} 投入了 {suggestion.durationMinutes} 分钟
              </span>
            </div>
            <div className="mt-0.5 text-[10px] text-[#94A3B8]">
              不打扰你干活，点一下即可把这段心血收进 Terra 领资源
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const id = suggestion.id;
              setSuggestion(null);
              void sendMiniCapsuleAction({ action: 'dismiss_capture', suggestionId: id });
              void hideMiniCapsuleWindow();
            }}
            aria-label="忽略此次捕获"
            className="rounded-lg p-1 text-[#64748B] transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const id = suggestion.id;
              const mins = suggestion.durationMinutes;
              setSuggestion(null);
              setClaimedToast(`已将 ${mins} 分钟专注收进 Terra ✓`);
              void sendMiniCapsuleAction({ action: 'claim_capture_quick', suggestionId: id });
              window.setTimeout(() => {
                setClaimedToast(null);
                void hideMiniCapsuleWindow();
              }, 1600);
            }}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-2.5 py-1.5 text-[11px] font-bold text-[#1A120B] transition hover:brightness-110"
          >
            <Zap className="h-3 w-3" />
            <span>一键收进 Terra</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const id = suggestion.id;
              setSuggestion(null);
              void sendMiniCapsuleAction({ action: 'claim_capture_assign', suggestionId: id });
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#BAE6FD] transition hover:bg-[#38BDF8]/25"
          >
            <Feather className="h-3 w-3" />
            <span>选归属</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const id = suggestion.id;
              setSuggestion(null);
              void sendMiniCapsuleAction({ action: 'dismiss_capture', suggestionId: id });
              void hideMiniCapsuleWindow();
            }}
            className="rounded-xl border border-white/12 px-2 py-1.5 text-[10.5px] text-[#94A3B8] transition hover:bg-white/10 hover:text-white"
          >
            忽略
          </button>
        </div>
      </div>
    );
  }

  // 3. 专注进行中迷你胶囊
  if (focusState.active) {
    return (
      <div
        onMouseDown={handleStartDrag}
        className={`flex h-screen w-screen cursor-grab items-center justify-between gap-2 rounded-2xl border px-3 text-[#F4EFE6] select-none ${
          isCruise
            ? 'border-[#F59E0B]/55 bg-gradient-to-r from-[#111B30] to-[#1A1820]'
            : 'border-[#38BDF8]/50 bg-gradient-to-r from-[#0C1629] to-[#101C33]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              isCruise
                ? 'bg-[#F59E0B] shadow-[0_0_10px_#F59E0B]'
                : 'bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]'
            }`}
          />
          <span className="font-mono text-sm font-bold tracking-wider text-white">
            {formatClock(elapsed)}
          </span>
          <span className="truncate text-[11px] text-[#CBD5E1]/85">
            {focusState.isBlindMode ? '自由探索' : focusState.anchorTitle || '专注中'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void sendMiniCapsuleAction({ action: 'finish_focus' })}
            className="rounded-lg bg-[#38BDF8] px-2.5 py-1 text-[11px] font-bold text-[#070B16] transition hover:bg-[#7DD3FC]"
            title="结束本次专注并选择归属领奖 (Alt+Shift+F)"
          >
            结算
          </button>
          <button
            type="button"
            onClick={() => void sendMiniCapsuleAction({ action: 'open_main' })}
            className="rounded-lg border border-white/14 bg-white/6 p-1 text-[#CBD5E1] transition hover:bg-white/14 hover:text-white"
            title="展开 Terra 主窗口"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void hideMiniCapsuleWindow()}
            className="rounded-lg p-1 text-[#64748B] transition hover:bg-white/10 hover:text-white"
            title="隐藏悬浮胶囊（后台继续计时）"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // 4. 空闲极速启动胶囊
  return (
    <div
      onMouseDown={handleStartDrag}
      className="flex h-screen w-screen cursor-grab items-center justify-between gap-1.5 rounded-2xl border border-[#38BDF8]/40 bg-gradient-to-r from-[#0C1526] to-[#131E34] px-2.5 text-[#F4EFE6] select-none"
    >
      <button
        type="button"
        onClick={() => void sendMiniCapsuleAction({ action: 'start_blind' })}
        className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-[#0EA5E9] to-[#38BDF8] px-2.5 py-1.5 text-[11px] font-bold text-[#070B16] transition hover:brightness-110"
      >
        <Zap className="h-3.5 w-3.5" />
        <span>一键盲开专注</span>
      </button>
      <button
        type="button"
        onClick={() => void sendMiniCapsuleAction({ action: 'open_retro' })}
        className="inline-flex items-center gap-1 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-1.5 text-[11px] font-semibold text-[#FDE68A] transition hover:bg-[#F59E0B]/25"
        title="事后补录刚刚的专注 (Alt+Shift+L)"
      >
        <Feather className="h-3 w-3" />
        <span>补录</span>
      </button>
      <button
        type="button"
        onClick={() => void sendMiniCapsuleAction({ action: 'open_main' })}
        className="rounded-lg border border-white/14 bg-white/6 p-1.5 text-[#CBD5E1] transition hover:bg-white/14 hover:text-white"
        title="打开主城"
      >
        <Maximize2 className="h-3 w-3" />
      </button>
      <button
        type="button"
        onClick={() => void hideMiniCapsuleWindow()}
        className="rounded-lg p-1 text-[#64748B] transition hover:bg-white/10 hover:text-white"
        title="隐藏胶囊"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
