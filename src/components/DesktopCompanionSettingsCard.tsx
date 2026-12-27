import { useEffect, useState } from 'react';
import {
  Keyboard,
  Radar,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  getAutoCaptureStatusFromNative,
  loadDesktopCompanionConfig,
  saveDesktopCompanionConfig,
  showMiniCapsuleWindow,
  syncDesktopCompanionConfig,
  triggerAutoCapturePreviewInNative,
  type AutoCaptureStatus,
  type DesktopCompanionConfig,
} from '@/native/desktopCompanionBridge';

function parseCsvList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

function formatSecsShort(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m} 分 ${String(r).padStart(2, '0')} 秒`;
}

/**
 * Windows 桌面零摩擦专注伴随设置卡片：
 * - 系统托盘常驻与关闭最小化到托盘；
 * - 全局快捷键（Alt+Shift+F 盲开/结算，Alt+Shift+L 极速补录）+ 一键呼出迷你悬浮胶囊；
 * - 学习/工作软件后台无感专注捕获（白名单进程、浏览器学习关键词、触发阈值、实时状态监测与预览测试）。
 */
export function DesktopCompanionSettingsCard() {
  const [cfg, setCfg] = useState<DesktopCompanionConfig>(() =>
    loadDesktopCompanionConfig(),
  );
  const [workProcText, setWorkProcText] = useState(() =>
    loadDesktopCompanionConfig().workProcesses.join(', '),
  );
  const [workKwText, setWorkKwText] = useState(() =>
    loadDesktopCompanionConfig().workBrowserKeywords.join(', '),
  );
  const [status, setStatus] = useState<AutoCaptureStatus | null>(null);
  const [savedHint, setSavedHint] = useState<string | null>(null);

  const refreshStatus = async () => {
    const res = await getAutoCaptureStatusFromNative();
    if (res) setStatus(res);
  };

  useEffect(() => {
    void refreshStatus();
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const commitConfig = async (next: DesktopCompanionConfig, hintText?: string) => {
    setCfg(next);
    saveDesktopCompanionConfig(next);
    await syncDesktopCompanionConfig(next);
    if (hintText) {
      setSavedHint(hintText);
      window.setTimeout(() => setSavedHint(null), 2400);
    }
    void refreshStatus();
  };

  const handleSaveWhitelists = () => {
    const next: DesktopCompanionConfig = {
      ...cfg,
      workProcesses: parseCsvList(workProcText),
      workBrowserKeywords: parseCsvList(workKwText),
    };
    void commitConfig(next, '桌面伴随与无感捕获规则已生效 ✓');
  };

  return (
    <div className="space-y-3.5 rounded-2xl border border-[#38BDF8]/32 bg-[#0B1528] p-3.5">
      {/* 标题与快捷操作 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-semibold text-[#E0F2FE]">
            <Radar className="h-4 w-4 shrink-0 text-[#38BDF8]" />
            <span>桌面零摩擦专注伴随（托盘 · 全局快捷键 · 无感捕获）</span>
          </div>
          <div className="mt-0.5 text-[10.5px] leading-relaxed text-[#94A3B8]">
            不用切进 Terra 主窗口也能随时开表，忘了开表也会在检测到连续学习/工作后温和提醒一键认领。
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void showMiniCapsuleWindow()}
            className="inline-flex items-center gap-1 rounded-xl bg-[#38BDF8]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/35 transition hover:bg-[#38BDF8]/30"
          >
            <Zap className="h-3 w-3" />
            <span>呼出迷你胶囊</span>
          </button>
          <button
            type="button"
            onClick={() => void triggerAutoCapturePreviewInNative('Obsidian', 24)}
            className="inline-flex items-center gap-1 rounded-xl bg-[#F59E0B]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 transition hover:bg-[#F59E0B]/30"
          >
            <Sparkles className="h-3 w-3" />
            <span>预览捕获弹窗</span>
          </button>
        </div>
      </div>

      {/* 全局快捷键说明与托盘开关 */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-[#F4EFE6]/10 bg-[#070D1B]/85 px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E2E8F0]">
            <Keyboard className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>全局快捷键</span>
            {status?.hotkeyRegistered && (
              <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.2 text-[9.5px] text-emerald-300">
                已注册
              </span>
            )}
          </div>
          <div className="mt-1.5 space-y-1 text-[10.5px] text-[#94A3B8]">
            <div>
              <kbd className="rounded border border-white/15 bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-[#BAE6FD]">
                Alt+Shift+F
              </kbd>{' '}
              零切换盲开专注（浮出胶囊）/ 呼出结算
            </div>
            <div>
              <kbd className="rounded border border-white/15 bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-[#FDE68A]">
                Alt+Shift+L
              </kbd>{' '}
              立刻打开 3 秒「补录航海日志」
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#070D1B]/85 px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-[#E2E8F0]">
                点关闭按钮时隐藏到系统托盘
              </div>
              <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                保持后台轻驻，快捷键与无感捕获随时在线
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                void commitConfig({
                  ...cfg,
                  minimizeToTrayOnClose: !cfg.minimizeToTrayOnClose,
                })
              }
              className={`shrink-0 rounded-lg px-2.5 py-1 text-[10.5px] font-semibold transition ${
                cfg.minimizeToTrayOnClose
                  ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/45'
                  : 'bg-[#1E293B] text-[#94A3B8]'
              }`}
            >
              {cfg.minimizeToTrayOnClose ? '已开启' : '已关闭'}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-[#E2E8F0]">
                学习/工作软件无感专注捕获
              </div>
              <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                仅本地识别窗口名，绝不上传任何隐私
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                void commitConfig({
                  ...cfg,
                  autoCaptureEnabled: !cfg.autoCaptureEnabled,
                })
              }
              className={`shrink-0 rounded-lg px-2.5 py-1 text-[10.5px] font-semibold transition ${
                cfg.autoCaptureEnabled
                  ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/45'
                  : 'bg-[#1E293B] text-[#94A3B8]'
              }`}
            >
              {cfg.autoCaptureEnabled ? '已开启' : '已暂停'}
            </button>
          </div>
        </div>
      </div>

      {/* 触发阈值与实时监测状态 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#070D1B]/85 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] text-[#94A3B8]">连续投入触发认领阈值：</span>
          {[10, 15, 20, 30].map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() =>
                void commitConfig(
                  { ...cfg, autoCaptureMinMinutes: mins },
                  `已设为连续 ${mins} 分钟触发无感认领`,
                )
              }
              className={`rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition ${
                cfg.autoCaptureMinMinutes === mins
                  ? 'bg-[#38BDF8] text-[#070B16]'
                  : 'bg-[#1E293B] text-[#CBD5E1] hover:bg-[#334155]'
              }`}
            >
              {mins} 分钟
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void refreshStatus()}
          className="inline-flex items-center gap-1 text-[10px] text-[#7DD3FC] hover:text-white"
        >
          <RefreshCw className="h-3 w-3" />
          <span>刷新监测</span>
        </button>
      </div>

      {status && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[#38BDF8]/20 bg-[#38BDF8]/[0.06] px-3 py-1.5 text-[10.5px] text-[#BAE6FD]">
          <span>
            状态：{status.isTrackingWorkApp ? '🟢 正在捕获专注' : '⚪ 待命中'}
          </span>
          <span>
            已累计：{formatSecsShort(status.accumulatedSeconds)} / {status.thresholdMinutes} 分钟
          </span>
          {status.currentProcessName && (
            <span className="font-mono text-[#94A3B8]">
              最近前台：{status.currentAppLabel || status.currentProcessName}
            </span>
          )}
        </div>
      )}

      {/* 白名单编辑 */}
      <div className="space-y-2">
        <label className="block space-y-1">
          <span className="text-[10.5px] font-medium text-[#CBD5E1]">
            学习/工作进程白名单（逗号分隔，命中即自动计入无感专注）
          </span>
          <textarea
            rows={2}
            value={workProcText}
            onChange={(e) => setWorkProcText(e.target.value)}
            className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 font-mono text-[11px] text-white focus:border-[#38BDF8]/60 focus:outline-none"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[10.5px] font-medium text-[#CBD5E1]">
            浏览器学习标签页关键词（逗号分隔，如 arxiv、github、知网、pdf）
          </span>
          <input
            value={workKwText}
            onChange={(e) => setWorkKwText(e.target.value)}
            className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-[11px] text-white focus:border-[#38BDF8]/60 focus:outline-none"
          />
        </label>

        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[11px] text-emerald-300">{savedHint ?? ''}</span>
          <button
            type="button"
            onClick={handleSaveWhitelists}
            className="rounded-xl bg-[#38BDF8] px-3.5 py-1.5 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#7DD3FC]"
          >
            保存无感捕获白名单
          </button>
        </div>
      </div>
    </div>
  );
}
