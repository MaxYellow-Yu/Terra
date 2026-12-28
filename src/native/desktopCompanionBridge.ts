import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { detectRuntimePlatform, isTauriRuntime } from './focusGuardBridge';

const DESKTOP_COMPANION_STORAGE_KEY = 'terra-desktop-companion-v1';

export interface DesktopCompanionConfig {
  readonly minimizeToTrayOnClose: boolean;
  readonly autoCaptureEnabled: boolean;
  /** 连续专注满多少分钟后触发无感捕获认领（默认 15 分钟） */
  readonly autoCaptureMinMinutes: number;
  /** 视为学习/工作的桌面进程白名单（小写 .exe） */
  readonly workProcesses: readonly string[];
  /** 浏览器标题中包含这些关键词时视为学习/工作页面 */
  readonly workBrowserKeywords: readonly string[];
}

export const DEFAULT_DESKTOP_COMPANION_CONFIG: DesktopCompanionConfig = {
  minimizeToTrayOnClose: true,
  autoCaptureEnabled: true,
  autoCaptureMinMinutes: 15,
  workProcesses: [
    'code.exe',
    'cursor.exe',
    'obsidian.exe',
    'notion.exe',
    'typora.exe',
    'logseq.exe',
    'winword.exe',
    'excel.exe',
    'powerpnt.exe',
    'wps.exe',
    'acrobat.exe',
    'acrord32.exe',
    'foxitpdfreader.exe',
    'sumatrapdf.exe',
    'zotero.exe',
    'cajviewer.exe',
    'matlab.exe',
    'pycharm64.exe',
    'idea64.exe',
    'clion64.exe',
    'devenv.exe',
    'anki.exe',
    'xmind.exe',
    'onenote.exe',
    'windowsterminal.exe',
    'alacritty.exe',
  ],
  workBrowserKeywords: [
    'arxiv',
    'github',
    'leetcode',
    'overleaf',
    'stackoverflow',
    'stack overflow',
    'scholar',
    '知网',
    '万方',
    '维普',
    '论文',
    'coursera',
    'mooc',
    'mdn',
    'docs',
    'documentation',
    '.pdf',
    'pdf',
    'notebooklm',
  ],
};

export interface MiniFocusStatePayload {
  readonly active: boolean;
  readonly anchorTitle: string;
  readonly phase: string;
  readonly startedAt: string | null;
  readonly elapsedSeconds: number;
  readonly isBlindMode: boolean;
}

export interface AutoCaptureSuggestion {
  readonly id: string;
  readonly processName: string;
  readonly appLabel: string;
  readonly durationMinutes: number;
  readonly startedAtIso: string;
  readonly endedAtIso: string;
}

export interface AutoCaptureStatus {
  readonly enabled: boolean;
  readonly thresholdMinutes: number;
  readonly currentAppLabel: string;
  readonly currentProcessName: string;
  readonly accumulatedSeconds: number;
  readonly idleSeconds: number;
  readonly isTrackingWorkApp: boolean;
  readonly hotkeyRegistered: boolean;
  readonly pendingSuggestions: readonly AutoCaptureSuggestion[];
}

export interface MiniCapsuleActionPayload {
  readonly action:
    | 'start_blind'
    | 'finish_focus'
    | 'open_main'
    | 'open_retro'
    | 'claim_capture_quick'
    | 'claim_capture_assign'
    | 'dismiss_capture';
  readonly suggestionId?: string;
}

export function isDesktopTauriRuntime(): boolean {
  return isTauriRuntime() && detectRuntimePlatform() === 'windows';
}

export function loadDesktopCompanionConfig(): DesktopCompanionConfig {
  if (typeof window === 'undefined') return DEFAULT_DESKTOP_COMPANION_CONFIG;
  try {
    const raw = window.localStorage.getItem(DESKTOP_COMPANION_STORAGE_KEY);
    if (!raw) return DEFAULT_DESKTOP_COMPANION_CONFIG;
    const parsed = JSON.parse(raw) as Partial<DesktopCompanionConfig>;
    return {
      minimizeToTrayOnClose:
        parsed.minimizeToTrayOnClose ?? DEFAULT_DESKTOP_COMPANION_CONFIG.minimizeToTrayOnClose,
      autoCaptureEnabled:
        parsed.autoCaptureEnabled ?? DEFAULT_DESKTOP_COMPANION_CONFIG.autoCaptureEnabled,
      autoCaptureMinMinutes:
        typeof parsed.autoCaptureMinMinutes === 'number' && parsed.autoCaptureMinMinutes >= 5
          ? Math.min(120, Math.round(parsed.autoCaptureMinMinutes))
          : DEFAULT_DESKTOP_COMPANION_CONFIG.autoCaptureMinMinutes,
      workProcesses:
        Array.isArray(parsed.workProcesses) && parsed.workProcesses.length > 0
          ? parsed.workProcesses
          : DEFAULT_DESKTOP_COMPANION_CONFIG.workProcesses,
      workBrowserKeywords:
        Array.isArray(parsed.workBrowserKeywords) && parsed.workBrowserKeywords.length > 0
          ? parsed.workBrowserKeywords
          : DEFAULT_DESKTOP_COMPANION_CONFIG.workBrowserKeywords,
    };
  } catch {
    return DEFAULT_DESKTOP_COMPANION_CONFIG;
  }
}

export function saveDesktopCompanionConfig(cfg: DesktopCompanionConfig): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(DESKTOP_COMPANION_STORAGE_KEY, JSON.stringify(cfg));
  window.dispatchEvent(new Event('terra:desktop-companion-updated'));
}

export async function syncDesktopCompanionConfig(
  cfg: DesktopCompanionConfig = loadDesktopCompanionConfig(),
): Promise<boolean> {
  if (!isDesktopTauriRuntime()) return false;
  try {
    await invoke('configure_desktop_companion', { config: cfg });
    return true;
  } catch (err) {
    console.warn('[TerraDesktopCompanion] configure failed:', err);
    return false;
  }
}

export async function syncMiniFocusStateToNative(
  payload: MiniFocusStatePayload,
): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('sync_mini_focus_state', { payload });
  } catch {
    // 忽略非桌面环境或窗口未就绪时的同步异常
  }
}

export interface TavernAlertPayload {
  readonly title: string;
  readonly body: string;
  readonly atMs: number;
}

export async function getMiniFocusSnapshotFromNative(): Promise<{
  readonly focusState: MiniFocusStatePayload;
  readonly latestSuggestion: AutoCaptureSuggestion | null;
  readonly tavernAlert: TavernAlertPayload | null;
} | null> {
  if (!isDesktopTauriRuntime()) return null;
  try {
    return await invoke('get_mini_capsule_snapshot');
  } catch {
    return null;
  }
}

export async function shrinkMainToMiniCapsule(): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('shrink_to_mini_capsule');
  } catch (err) {
    console.warn('[TerraDesktopCompanion] shrink_to_mini_capsule failed:', err);
  }
}

export async function showMiniCapsuleWindow(): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('show_mini_capsule');
  } catch {
    // ignore
  }
}

export async function hideMiniCapsuleWindow(): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('hide_mini_capsule');
  } catch {
    // ignore
  }
}

export async function resizeMiniCapsuleWindow(
  width: number,
  height: number,
): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('resize_mini_capsule', { width, height });
  } catch {
    // ignore
  }
}

export async function sendMiniCapsuleAction(
  payload: MiniCapsuleActionPayload,
): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('mini_capsule_action', {
      action: payload.action,
      suggestionId: payload.suggestionId ?? null,
    });
  } catch (err) {
    console.warn('[TerraDesktopCompanion] mini_capsule_action failed:', err);
  }
}

export async function getAutoCaptureStatusFromNative(): Promise<AutoCaptureStatus | null> {
  if (!isDesktopTauriRuntime()) return null;
  try {
    return await invoke<AutoCaptureStatus>('get_auto_capture_status');
  } catch {
    return null;
  }
}

export async function dismissAutoCaptureSuggestionInNative(id: string): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('dismiss_auto_capture_suggestion', { id });
  } catch {
    // ignore
  }
}

export async function triggerAutoCapturePreviewInNative(
  appLabel = 'Obsidian',
  durationMinutes = 24,
): Promise<boolean> {
  if (!isDesktopTauriRuntime()) return false;
  try {
    await invoke('trigger_auto_capture_preview', { appLabel, durationMinutes });
    return true;
  } catch {
    return false;
  }
}

export async function notifyDesktopTavernEmpty(
  title: string,
  body: string,
): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('notify_tavern_empty', { title, body });
  } catch {
    // ignore
  }
}

export async function clearDesktopTavernEmptyAlert(): Promise<void> {
  if (!isDesktopTauriRuntime()) return;
  try {
    await invoke('clear_tavern_empty_alert');
  } catch {
    // ignore
  }
}

export async function listenDesktopCompanionEvents(handlers: {
  readonly onHotkeyToggleFocus?: () => void;
  readonly onOpenRetroLog?: () => void;
  readonly onMiniCapsuleAction?: (payload: MiniCapsuleActionPayload) => void;
  readonly onAutoCaptureSuggestion?: (suggestion: AutoCaptureSuggestion) => void;
}): Promise<UnlistenFn> {
  if (!isDesktopTauriRuntime()) {
    return () => {};
  }
  const unlisteners: UnlistenFn[] = [];
  if (handlers.onHotkeyToggleFocus) {
    unlisteners.push(
      await listen('terra://hotkey-toggle-focus', () => {
        handlers.onHotkeyToggleFocus?.();
      }),
    );
  }
  if (handlers.onOpenRetroLog) {
    unlisteners.push(
      await listen('terra://open-retro-log', () => {
        handlers.onOpenRetroLog?.();
      }),
    );
  }
  if (handlers.onMiniCapsuleAction) {
    unlisteners.push(
      await listen<MiniCapsuleActionPayload>('terra://mini-capsule-action', (ev) => {
        if (ev.payload) handlers.onMiniCapsuleAction?.(ev.payload);
      }),
    );
  }
  if (handlers.onAutoCaptureSuggestion) {
    unlisteners.push(
      await listen<AutoCaptureSuggestion>('terra://auto-capture-suggestion', (ev) => {
        if (ev.payload) handlers.onAutoCaptureSuggestion?.(ev.payload);
      }),
    );
  }
  return () => {
    for (const un of unlisteners) {
      un();
    }
  };
}
