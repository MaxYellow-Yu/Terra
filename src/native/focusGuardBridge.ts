import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

const GUARD_RULES_STORAGE_KEY = 'terra-focus-guard-rules-v1';

export interface DistractionEventPayload {
  readonly processName: string;
  readonly windowTitle: string;
  readonly anchorTitle: string;
  readonly targetKey: string;
  readonly platform: string;
}

export interface AndroidPermissionStatus {
  readonly usageStatsGranted: boolean;
  readonly overlayGranted: boolean;
  readonly notificationsGranted?: boolean;
  readonly batteryOptimizationIgnored?: boolean;
  readonly accessibilityEnabled?: boolean;
  readonly guardRunning?: boolean;
  readonly shieldActive?: boolean;
  readonly localFocusActive?: boolean;
  readonly remoteFocusActive?: boolean;
  readonly blockedCount?: number;
  readonly lastObservedPackage?: string;
  readonly lastCloudPollStatus?: string;
  readonly lastGuardDebugNote?: string;
  readonly feedCurtainCanReadContent?: boolean;
  readonly feedCurtainStatusNote?: string;
  readonly recordAudioGranted?: boolean;
  readonly lectureListenRunning?: boolean;
  readonly platform: 'android' | 'windows' | 'web';
}

export interface FeedCurtainConfig {
  readonly enabled: boolean;
  readonly blockXhs: boolean;
  readonly blockBilibili: boolean;
  readonly blockWeChatChannels: boolean;
  readonly passDurationMinutes: number;
  readonly weChatPassMinutes: number;
}

export const DEFAULT_FEED_CURTAIN_CONFIG: FeedCurtainConfig = {
  enabled: true,
  blockXhs: true,
  blockBilibili: true,
  blockWeChatChannels: true,
  passDurationMinutes: 10,
  weChatPassMinutes: 3,
};

export interface InstalledAndroidApp {
  readonly packageName: string;
  readonly label: string;
  readonly isUserApp: boolean;
}

export interface FocusGuardRules {
  readonly enabled: boolean;
  readonly alwaysOnAndroid: boolean;
  readonly blockedProcesses: readonly string[];
  readonly blockedKeywords: readonly string[];
  readonly blockedAndroidPackages: readonly string[];
  readonly feedCurtain: FeedCurtainConfig;
}

export const DEFAULT_FOCUS_GUARD_RULES: FocusGuardRules = {
  enabled: true,
  alwaysOnAndroid: false,
  blockedProcesses: [
    'steam.exe',
    'epicgameslauncher.exe',
    'discord.exe',
    'wechat.exe',
    'qq.exe',
    'douyin.exe',
    'bilibili.exe',
  ],
  blockedKeywords: [
    'bilibili',
    '哔哩哔哩',
    'youtube',
    '知乎',
    '微博',
    '小红书',
    '抖音',
    'twitch',
    'reddit',
  ],
  blockedAndroidPackages: [
    'tv.danmaku.bili',
    'com.ss.android.ugc.aweme',
    'com.xingin.xhs',
    'com.zhihu.android',
    'com.sina.weibo',
    'com.google.android.youtube',
    'com.tencent.mm',
    'com.tencent.mobileqq',
  ],
  feedCurtain: DEFAULT_FEED_CURTAIN_CONFIG,
};

export interface PermissionRequestResult {
  readonly ok: boolean;
  readonly message: string;
}

interface TerraAndroidGuardNative {
  checkPermissions(): string;
  requestUsageStatsPermission(): string;
  requestOverlayPermission(): string;
  requestIgnoreBatteryOptimizations?(): string;
  requestAccessibilityPermission?(): string;
  requestAutoStartSettings?(): string;
  startFocusGuard(anchorTitle: string, blockedPackagesJson: string): string;
  updateFocusGuardRules?(blockedPackagesJson: string): string;
  stopFocusGuard(): string;
  configureCloudFocusSync?(configJson: string): string;
  getNativeRefreshedAuthTokens?(): string;
  syncWebViewAuthTokens?(accessToken: string, refreshToken: string): string;
  getInstalledApps?(): string;
  syncSmartReminders?(remindersJson: string): string;
  postSystemNotification?(title: string, body: string, dedupeKey: string): string;
  syncTavernEmptyAlert?(triggerAtMs: number, title: string, body: string): string;
  sendTestReminderNotification?(): string;
  requestNotificationPermission?(): string;
  updateFeedCurtainConfig?(configJson: string): string;
  getFeedCurtainStatus?(): string;
  previewFeedCurtainBreathing?(): string;
  previewBreathingOverlay(anchorTitle: string, targetLabel: string): string;
  setKeepScreenOn?(enabled: boolean): string;
  hasRecordAudioPermission?(): boolean;
  requestRecordAudioPermission?(): string;
  startLectureListen?(configJson: string): string;
  pauseLectureListen?(paused: boolean): string;
  stopLectureListen?(): string;
  getLectureListenSnapshot?(): string;
  postLectureAlertNotification?(title: string, body: string, urgent: boolean): string;
  syncTodayTasksWidget?(dateYmd: string, tasksJson: string): string;
  consumePendingWidgetFocus?(): string;
}

let activeScreenWakeLock: WakeLockSentinel | null = null;

interface TerraWindowWithAndroidBridge extends Window {
  readonly TerraAndroidGuard?: TerraAndroidGuardNative;
}

function getAndroidNativeBridge(): TerraAndroidGuardNative | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as TerraWindowWithAndroidBridge).TerraAndroidGuard;
  return candidate ?? null;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window || getAndroidNativeBridge() !== null;
}

export function detectRuntimePlatform(): 'windows' | 'android' | 'web' {
  if (getAndroidNativeBridge() !== null) return 'android';
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) return 'android';
  if (isTauriRuntime()) return 'windows';
  return 'web';
}

export function loadFocusGuardRules(): FocusGuardRules {
  if (typeof window === 'undefined') return DEFAULT_FOCUS_GUARD_RULES;
  try {
    const raw = window.localStorage.getItem(GUARD_RULES_STORAGE_KEY);
    if (!raw) return DEFAULT_FOCUS_GUARD_RULES;
    const parsed = JSON.parse(raw) as Partial<FocusGuardRules>;
    const rawCurtain = parsed.feedCurtain as Partial<FeedCurtainConfig> | undefined;
    return {
      enabled: parsed.enabled ?? DEFAULT_FOCUS_GUARD_RULES.enabled,
      alwaysOnAndroid: parsed.alwaysOnAndroid ?? DEFAULT_FOCUS_GUARD_RULES.alwaysOnAndroid,
      blockedProcesses: parsed.blockedProcesses ?? DEFAULT_FOCUS_GUARD_RULES.blockedProcesses,
      blockedKeywords: parsed.blockedKeywords ?? DEFAULT_FOCUS_GUARD_RULES.blockedKeywords,
      blockedAndroidPackages:
        parsed.blockedAndroidPackages ?? DEFAULT_FOCUS_GUARD_RULES.blockedAndroidPackages,
      feedCurtain: {
        enabled: rawCurtain?.enabled ?? DEFAULT_FEED_CURTAIN_CONFIG.enabled,
        blockXhs: rawCurtain?.blockXhs ?? DEFAULT_FEED_CURTAIN_CONFIG.blockXhs,
        blockBilibili: rawCurtain?.blockBilibili ?? DEFAULT_FEED_CURTAIN_CONFIG.blockBilibili,
        blockWeChatChannels:
          rawCurtain?.blockWeChatChannels ?? DEFAULT_FEED_CURTAIN_CONFIG.blockWeChatChannels,
        passDurationMinutes:
          typeof rawCurtain?.passDurationMinutes === 'number'
            ? rawCurtain.passDurationMinutes
            : DEFAULT_FEED_CURTAIN_CONFIG.passDurationMinutes,
        weChatPassMinutes:
          typeof rawCurtain?.weChatPassMinutes === 'number'
            ? rawCurtain.weChatPassMinutes
            : DEFAULT_FEED_CURTAIN_CONFIG.weChatPassMinutes,
      },
    };
  } catch {
    return DEFAULT_FOCUS_GUARD_RULES;
  }
}

export function saveFocusGuardRules(rules: FocusGuardRules): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(GUARD_RULES_STORAGE_KEY, JSON.stringify(rules));
    window.dispatchEvent(new Event('terra:guard-rules-updated'));
  }
}

export interface AndroidCloudFocusSyncPayload {
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly userId: string;
  readonly blockedPackages: readonly string[];
  readonly guardEnabled: boolean;
  readonly alwaysOnAndroid: boolean;
  readonly localFocusActive: boolean;
  readonly localAnchorTitle: string;
}

/** 将防推荐流帷幕配置（小红书 / B站 / 微信视频号 + 放行时长）同步至 Android 原生服务 */
export function syncAndroidFeedCurtainConfig(config: FeedCurtainConfig): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.updateFeedCurtainConfig) {
    return false;
  }
  try {
    return bridge.updateFeedCurtainConfig(JSON.stringify(config)) === 'ok';
  } catch (err) {
    console.warn('[TerraFeedCurtain] updateFeedCurtainConfig failed:', err);
    return false;
  }
}

/** 预览 Android 防推荐流帷幕放行到期后的「10 秒呼吸缓冲」实色遮罩 */
export function previewAndroidFeedCurtainBreathing(): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.previewFeedCurtainBreathing) {
    return false;
  }
  try {
    return bridge.previewFeedCurtainBreathing() === 'shown';
  } catch {
    return false;
  }
}

/** 将云端会话与防干扰配置下发至 Android 原生后台服务，支持息屏/后台常驻监听电脑端专注并自动唤起 */
export function syncAndroidCloudFocusConfig(payload: AndroidCloudFocusSyncPayload): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.configureCloudFocusSync) {
    return false;
  }
  try {
    return bridge.configureCloudFocusSync(JSON.stringify(payload)) === 'ok';
  } catch (err) {
    console.warn('[TerraFocusGuard] configureCloudFocusSync failed:', err);
    return false;
  }
}

export interface NativeRefreshedAuthTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly updatedAtMs: number;
}

/** 同步读取 Android 原生后台服务在 WebView 休眠期间轮换的新 Supabase token（若无则返回 null） */
export function readNativeRefreshedAuthTokens(): NativeRefreshedAuthTokens | null {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.getNativeRefreshedAuthTokens) {
    return null;
  }
  try {
    const raw = bridge.getNativeRefreshedAuthTokens();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeRefreshedAuthTokens>;
    if (
      typeof parsed.accessToken === 'string' &&
      parsed.accessToken.length > 0 &&
      typeof parsed.refreshToken === 'string' &&
      parsed.refreshToken.length > 0
    ) {
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** 将 WebView 侧最新 Supabase token 实时同步回 Android 原生服务，避免单次 refresh_token 并发冲突 */
export function pushWebViewAuthTokensToNative(accessToken: string, refreshToken: string): void {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.syncWebViewAuthTokens || !accessToken || !refreshToken) {
    return;
  }
  try {
    bridge.syncWebViewAuthTokens(accessToken, refreshToken);
  } catch {
    // 忽略非 Android 环境或桥接异常
  }
}

/** 启动双端原生防干扰监听（Windows SetWinEventHook / Android ForegroundService + UsageStatsManager） */
export async function startNativeFocusGuard(
  anchorTitle: string,
  rules: FocusGuardRules = loadFocusGuardRules(),
): Promise<boolean> {
  if (!rules.enabled || !isTauriRuntime()) {
    return false;
  }
  const platform = detectRuntimePlatform();
  try {
    if (platform === 'android') {
      const bridge = getAndroidNativeBridge();
      if (bridge) {
        bridge.startFocusGuard(anchorTitle, JSON.stringify(rules.blockedAndroidPackages));
        return true;
      }
      await invoke('plugin:terra-focus-guard|startFocusGuard', {
        anchorTitle,
        blockedPackages: rules.blockedAndroidPackages,
      });
      return true;
    } else {
      await invoke('start_focus_guard', {
        anchorTitle,
        blockedProcesses: rules.blockedProcesses,
        blockedKeywords: rules.blockedKeywords,
      });
      return true;
    }
  } catch (err) {
    console.warn('[TerraFocusGuard] Native start fallback:', err);
    return false;
  }
}

/** 若 Android 护航服务正在运行，热更新其屏蔽包名列表 */
export async function updateNativeFocusGuardRules(
  rules: FocusGuardRules = loadFocusGuardRules(),
): Promise<void> {
  const bridge = getAndroidNativeBridge();
  if (bridge?.updateFocusGuardRules) {
    try {
      bridge.updateFocusGuardRules(JSON.stringify(rules.blockedAndroidPackages));
    } catch {
      // 忽略热更新异常
    }
  }
}

/** 停止双端原生防干扰监听 */
export async function stopNativeFocusGuard(): Promise<void> {
  if (!isTauriRuntime()) return;
  const platform = detectRuntimePlatform();
  try {
    if (platform === 'android') {
      const bridge = getAndroidNativeBridge();
      if (bridge) {
        bridge.stopFocusGuard();
        return;
      }
      await invoke('plugin:terra-focus-guard|stopFocusGuard');
    } else {
      await invoke('stop_focus_guard');
    }
  } catch {
    // 忽略非原生环境的停止调用
  }
}

/** 通知 Windows 原生全屏呼吸遮罩用户的自主选择（回到工作台 / 仍要进入） */
export async function resolveNativeBreathingGuard(
  action: 'return' | 'proceed',
  targetKey?: string | null,
): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke('resolve_breathing_guard', {
      action,
      targetKey: targetKey ?? null,
    });
  } catch {
    // 浏览器环境静默忽略
  }
}

/** 在原生端唤起真实的置顶全屏 10 秒呼吸减速带窗口（Windows 独立置顶窗 / Android 原生悬浮窗） */
export async function triggerNativeBreathingPreview(
  anchorTitle: string,
  targetLabel: string,
): Promise<boolean> {
  const bridge = getAndroidNativeBridge();
  if (bridge) {
    try {
      const res = bridge.previewBreathingOverlay(anchorTitle, targetLabel);
      return res === 'shown';
    } catch {
      return false;
    }
  }
  if (!isTauriRuntime()) return false;
  try {
    await invoke('trigger_breathing_guard_preview', {
      anchorTitle,
      targetLabel,
    });
    return true;
  } catch {
    return false;
  }
}

/** 获取 Android 本机可启动应用列表（供一键勾选屏蔽） */
export function getInstalledAndroidApps(): InstalledAndroidApp[] {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.getInstalledApps) {
    return [];
  }
  try {
    const raw = bridge.getInstalledApps();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is InstalledAndroidApp =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as InstalledAndroidApp).packageName === 'string' &&
          typeof (item as InstalledAndroidApp).label === 'string',
      )
      .map((item) => ({
        packageName: item.packageName,
        label: item.label,
        isUserApp: Boolean(item.isUserApp),
      }));
  } catch {
    return [];
  }
}

/** 查询 Android UsageStats、悬浮窗、电池优化与前台护航服务状态 */
export async function checkAndroidGuardPermissions(): Promise<AndroidPermissionStatus> {
  const bridge = getAndroidNativeBridge();
  if (bridge) {
    try {
      const parsed = JSON.parse(bridge.checkPermissions()) as Partial<AndroidPermissionStatus>;
      return {
        usageStatsGranted: Boolean(parsed.usageStatsGranted),
        overlayGranted: Boolean(parsed.overlayGranted),
        notificationsGranted:
          typeof parsed.notificationsGranted === 'boolean' ? parsed.notificationsGranted : true,
        batteryOptimizationIgnored: Boolean(parsed.batteryOptimizationIgnored),
        accessibilityEnabled: Boolean(parsed.accessibilityEnabled),
        guardRunning: Boolean(parsed.guardRunning),
        shieldActive: Boolean(parsed.shieldActive),
        localFocusActive: Boolean(parsed.localFocusActive),
        remoteFocusActive: Boolean(parsed.remoteFocusActive),
        blockedCount: typeof parsed.blockedCount === 'number' ? parsed.blockedCount : 0,
        lastObservedPackage:
          typeof parsed.lastObservedPackage === 'string' ? parsed.lastObservedPackage : '',
        lastCloudPollStatus:
          typeof parsed.lastCloudPollStatus === 'string' ? parsed.lastCloudPollStatus : '',
        lastGuardDebugNote:
          typeof parsed.lastGuardDebugNote === 'string' ? parsed.lastGuardDebugNote : '',
        feedCurtainCanReadContent: Boolean(parsed.feedCurtainCanReadContent),
        feedCurtainStatusNote:
          typeof parsed.feedCurtainStatusNote === 'string' ? parsed.feedCurtainStatusNote : '',
        platform: 'android',
      };
    } catch {
      return { usageStatsGranted: false, overlayGranted: false, platform: 'android' };
    }
  }

  const platform = detectRuntimePlatform();
  if (!isTauriRuntime() || platform !== 'android') {
    return {
      usageStatsGranted: platform === 'windows',
      overlayGranted: platform === 'windows',
      batteryOptimizationIgnored: true,
      guardRunning: false,
      platform,
    };
  }
  try {
    return await invoke<AndroidPermissionStatus>('plugin:terra-focus-guard|checkPermissions');
  } catch {
    return { usageStatsGranted: false, overlayGranted: false, platform: 'android' };
  }
}

export async function requestAndroidUsageStatsPermission(): Promise<PermissionRequestResult> {
  const bridge = getAndroidNativeBridge();
  if (bridge) {
    try {
      const res = bridge.requestUsageStatsPermission();
      if (res === 'ok') {
        return {
          ok: true,
          message: '已打开系统「使用情况访问权限」设置，请在列表中开启 拓荒 · Terra 后返回。',
        };
      }
      return {
        ok: false,
        message: `无法直接打开系统权限页（${res}），请前往系统设置 → 隐私/安全 → 使用情况访问权限手动开启。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `调用原生权限跳转失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (detectRuntimePlatform() !== 'android') {
    return { ok: false, message: '当前为非 Android 环境，无需申请 Android 系统权限。' };
  }
  if (!isTauriRuntime()) {
    return { ok: false, message: '请在 Android 原生安装包内点击授权。' };
  }
  try {
    await invoke('plugin:terra-focus-guard|requestUsageStatsPermission');
    return { ok: true, message: '已请求打开系统使用情况访问权限页。' };
  } catch (err) {
    return {
      ok: false,
      message: `系统权限页唤起失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function requestAndroidOverlayPermission(): Promise<PermissionRequestResult> {
  const bridge = getAndroidNativeBridge();
  if (bridge) {
    try {
      const res = bridge.requestOverlayPermission();
      if (res === 'ok') {
        return {
          ok: true,
          message: '已打开系统「悬浮窗权限」设置，请允许 拓荒 · Terra 显示在其他应用上层后返回。',
        };
      }
      return {
        ok: false,
        message: `无法直接打开悬浮窗设置页（${res}），请前往应用管理 → 拓荒 · Terra → 悬浮窗权限手动开启。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `调用悬浮窗权限跳转失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (detectRuntimePlatform() !== 'android') {
    return { ok: false, message: '当前为非 Android 环境，无需申请 Android 悬浮窗权限。' };
  }
  if (!isTauriRuntime()) {
    return { ok: false, message: '请在 Android 原生安装包内点击授权。' };
  }
  try {
    await invoke('plugin:terra-focus-guard|requestOverlayPermission');
    return { ok: true, message: '已请求打开系统悬浮窗权限页。' };
  } catch (err) {
    return {
      ok: false,
      message: `悬浮窗权限页唤起失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function requestAndroidBatteryOptimizationIgnore(): Promise<PermissionRequestResult> {
  const bridge = getAndroidNativeBridge();
  if (bridge?.requestIgnoreBatteryOptimizations) {
    try {
      const res = bridge.requestIgnoreBatteryOptimizations();
      if (res === 'ok') {
        return {
          ok: true,
          message: '已打开后台电池优化设置，请允许 拓荒 · Terra 后台运行以防止系统冻结拦截服务。',
        };
      }
      return {
        ok: false,
        message: `无法打开电池优化页（${res}），请在手机管家中允许 拓荒 · Terra 后台活动。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `打开后台保活设置失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return { ok: false, message: '当前环境无需配置 Android 电池优化豁免。' };
}

export async function requestAndroidAccessibilityPermission(): Promise<PermissionRequestResult> {
  const bridge = getAndroidNativeBridge();
  if (bridge?.requestAccessibilityPermission) {
    try {
      const res = bridge.requestAccessibilityPermission();
      if (res === 'ok') {
        return {
          ok: true,
          message:
            '已打开系统「无障碍」设置，请在已安装的服务中开启「拓荒 · 专注极速防干扰」（仅读取包名，0 延迟防华为/鸿蒙锁屏冻结）。',
        };
      }
      return {
        ok: false,
        message: `无法打开无障碍设置页（${res}），请前往系统设置 → 辅助功能 → 无障碍手动开启「拓荒 · 专注极速防干扰」。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `打开无障碍设置失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return { ok: false, message: '当前环境无需配置 Android 无障碍极速拦截。' };
}

export async function requestAndroidAutoStartSettings(): Promise<PermissionRequestResult> {
  const bridge = getAndroidNativeBridge();
  if (bridge?.requestAutoStartSettings) {
    try {
      const res = bridge.requestAutoStartSettings();
      if (res === 'ok') {
        return {
          ok: true,
          message:
            '已打开「应用启动管理」，请将 拓荒 · Terra 设为「手动管理」并开启「允许后台活动」，防止锁屏后被系统冻结。',
        };
      }
      return {
        ok: false,
        message: `无法直接跳转应用启动管理（${res}），请在系统设置 → 应用和服务 → 应用启动管理中将 拓荒 设为手动管理。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `打开应用启动管理失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return { ok: false, message: '当前环境无需配置应用启动管理。' };
}

/** 将最新智能提醒列表下发至 Android 原生 AlarmManager + 通知中心 */
export function syncAndroidSmartReminders(remindersJson: string): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.syncSmartReminders) {
    return false;
  }
  try {
    return bridge.syncSmartReminders(remindersJson).startsWith('ok');
  } catch (err) {
    console.warn('[TerraReminder] syncSmartReminders failed:', err);
    return false;
  }
}

/** 在手机端立即发送一条测试通知，验证系统通知渠道已开启 */
export function sendAndroidTestReminderNotification(): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.sendTestReminderNotification) {
    return false;
  }
  try {
    return bridge.sendTestReminderNotification() === 'ok';
  } catch {
    return false;
  }
}

/** 请求 Android 通知权限并跳转系统通知设置页 */
export async function requestAndroidNotificationPermission(): Promise<PermissionRequestResult> {
  const bridge = getAndroidNativeBridge();
  if (bridge?.requestNotificationPermission) {
    try {
      const res = bridge.requestNotificationPermission();
      if (res === 'ok') {
        return {
          ok: true,
          message: '已打开系统通知权限设置，请确保允许「拓荒 · Terra」发送锁屏与横幅通知。',
        };
      }
      return {
        ok: false,
        message: `无法直接打开通知设置（${res}），请在系统设置 → 通知管理中开启 拓荒 · Terra。`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `打开通知设置失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return { ok: false, message: '当前为非 Android 环境，提醒已同步至云端并将在手机端推送。' };
}

/**
 * 专注模式屏幕常亮控制：
 * - Android 原生：通过 WebView Bridge 切换 Activity `FLAG_KEEP_SCREEN_ON`；
 * - Windows WebView2 / 现代浏览器：通过标准 Screen Wake Lock API (`navigator.wakeLock.request('screen')`) 阻止息屏。
 */
export async function setFocusScreenKeepAwake(enabled: boolean): Promise<boolean> {
  let keptAwake = false;

  const bridge = getAndroidNativeBridge();
  if (bridge?.setKeepScreenOn) {
    try {
      const res = bridge.setKeepScreenOn(enabled);
      keptAwake = res === 'on';
    } catch {
      // 回退到 Web Wake Lock
    }
  }

  if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && navigator.wakeLock) {
    if (enabled) {
      try {
        if (!activeScreenWakeLock || activeScreenWakeLock.released) {
          const sentinel = await navigator.wakeLock.request('screen');
          activeScreenWakeLock = sentinel;
          sentinel.addEventListener('release', () => {
            if (activeScreenWakeLock === sentinel) {
              activeScreenWakeLock = null;
            }
          });
        }
        keptAwake = true;
      } catch {
        // 某些 WebView 或后台标签页不允许申请 Web Wake Lock，静默忽略
      }
    } else if (activeScreenWakeLock) {
      const sentinel = activeScreenWakeLock;
      activeScreenWakeLock = null;
      try {
        await sentinel.release();
      } catch {
        // 忽略重复释放异常
      }
    }
  }

  return enabled ? keptAwake : true;
}

/** 订阅来自 Rust / Kotlin 原生后端的干扰切换事件 */
export async function listenNativeDistractionEvents(
  handler: (payload: DistractionEventPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  try {
    return await listen<DistractionEventPayload>('terra://distraction-detected', (ev) => {
      handler(ev.payload);
    });
  } catch {
    return () => {};
  }
}

// ============================================================================
// 水课代听（Android 原生锁屏/后台录音切片 + 静音震动重点通知桥接）
// ============================================================================

export interface AndroidLectureListenNativeConfig {
  readonly courseTitle: string;
  readonly citizenName: string;
  readonly asrEndpoint: string;
  readonly asrApiKey: string;
  readonly asrModel: string;
  readonly asrPreset: string;
  readonly llmBaseUrl: string;
  readonly llmApiKey: string;
  readonly llmModel: string;
  readonly llmEnabled: boolean;
  readonly urgentKeywords: readonly string[];
  readonly customKeywords: readonly string[];
  readonly chunkSeconds: number;
  readonly vibrateOnly: boolean;
}

export interface AndroidLectureNativeSegment {
  readonly id: string;
  readonly elapsedSec: number;
  readonly createdAt: string;
  readonly text: string;
  readonly matchedKeywords?: readonly string[];
}

export interface AndroidLectureNativeAlert {
  readonly id: string;
  readonly elapsedSec: number;
  readonly createdAt: string;
  readonly level: 'urgent' | 'important';
  readonly source: 'keyword' | 'ai';
  readonly title: string;
  readonly snippet: string;
  readonly keywords?: readonly string[];
}

export interface AndroidLectureNativeSnapshot {
  readonly running: boolean;
  readonly paused: boolean;
  readonly courseTitle: string;
  readonly startedAtMs: number;
  readonly elapsedSec: number;
  readonly statusNote: string;
  readonly audioLevel: number;
  readonly segments: readonly AndroidLectureNativeSegment[];
  readonly alerts: readonly AndroidLectureNativeAlert[];
  readonly skippedSilenceChunks: number;
  readonly transcribedChunks: number;
  readonly lastError: string;
}

export function isAndroidLectureNativeAvailable(): boolean {
  const bridge = getAndroidNativeBridge();
  return Boolean(bridge?.startLectureListen && bridge?.getLectureListenSnapshot);
}

export function hasAndroidRecordAudioPermission(): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.hasRecordAudioPermission) return true;
  try {
    return bridge.hasRecordAudioPermission();
  } catch {
    return false;
  }
}

export function requestAndroidRecordAudioPermission(): PermissionRequestResult {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.requestRecordAudioPermission) {
    return { ok: false, message: '当前平台无需 Android 原生麦克风权限' };
  }
  try {
    const res = bridge.requestRecordAudioPermission();
    if (res === 'granted') {
      return { ok: true, message: '已获得麦克风录音权限，可直接开启后台代听' };
    }
    if (res === 'requested') {
      return { ok: true, message: '已弹出系统麦克风授权请求，请在弹窗中允许「拓荒 · Terra」录音' };
    }
    return { ok: false, message: `麦克风授权返回：${res}` };
  } catch (err) {
    return {
      ok: false,
      message: `申请麦克风权限失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function startAndroidLectureListen(
  config: AndroidLectureListenNativeConfig,
): { readonly ok: boolean; readonly message: string } {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.startLectureListen) {
    return { ok: false, message: '当前设备未启用 Android 原生后台代听服务' };
  }
  try {
    const res = bridge.startLectureListen(JSON.stringify(config));
    if (res === 'ok') {
      return { ok: true, message: 'Android 原生息屏后台代听已启动' };
    }
    if (res === 'no_record_permission') {
      return { ok: false, message: '缺少麦克风录音权限，请先允许录音后再开始代听' };
    }
    return { ok: false, message: res || '启动原生后台代听失败' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export function pauseAndroidLectureListen(paused: boolean): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.pauseLectureListen) return false;
  try {
    return bridge.pauseLectureListen(paused) === 'ok';
  } catch {
    return false;
  }
}

export function stopAndroidLectureListen(): AndroidLectureNativeSnapshot | null {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.stopLectureListen) return null;
  try {
    const raw = bridge.stopLectureListen();
    if (!raw) return null;
    return JSON.parse(raw) as AndroidLectureNativeSnapshot;
  } catch {
    return null;
  }
}

export function getAndroidLectureListenSnapshot(): AndroidLectureNativeSnapshot | null {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.getLectureListenSnapshot) return null;
  try {
    const raw = bridge.getLectureListenSnapshot();
    if (!raw) return null;
    return JSON.parse(raw) as AndroidLectureNativeSnapshot;
  } catch {
    return null;
  }
}

export function postAndroidLectureAlertNotification(
  title: string,
  body: string,
  urgent: boolean,
): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.postLectureAlertNotification) return false;
  try {
    return bridge.postLectureAlertNotification(title, body, urgent) === 'ok';
  } catch {
    return false;
  }
}

// ============================================================================
// Android 2×2 桌面小组件（当日安排任务实时同步 + 一键点击任务启动专注）
// ============================================================================

export interface PendingWidgetFocusLaunch {
  readonly taskType: 'bounty' | 'node' | 'blind';
  readonly taskId: string;
  readonly taskTitle: string;
}

export function syncAndroidTodayTasksWidget(dateYmd: string, tasksJson: string): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.syncTodayTasksWidget) return false;
  try {
    return bridge.syncTodayTasksWidget(dateYmd, tasksJson) === 'ok';
  } catch {
    return false;
  }
}

export function consumeAndroidPendingWidgetFocus(): PendingWidgetFocusLaunch | null {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.consumePendingWidgetFocus) return null;
  try {
    const raw = bridge.consumePendingWidgetFocus();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingWidgetFocusLaunch>;
    if (!parsed.taskId) return null;
    return {
      taskType:
        parsed.taskType === 'blind'
          ? 'blind'
          : parsed.taskType === 'node'
            ? 'node'
            : 'bounty',
      taskId: parsed.taskId,
      taskTitle: parsed.taskTitle ?? '',
    };
  } catch {
    return null;
  }
}

// ============================================================================
// 暖灯小馆存粮耗尽通知（Android 立即通知 + 离线 AlarmManager 精准预约 / Desktop 系统通知）
// ============================================================================

export function postAndroidSystemNotification(
  title: string,
  body: string,
  dedupeKey: string,
): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.postSystemNotification) return false;
  try {
    return bridge.postSystemNotification(title, body, dedupeKey) === 'ok';
  } catch {
    return false;
  }
}

export function syncAndroidTavernEmptyAlert(
  triggerAtMs: number,
  title: string,
  body: string,
): boolean {
  const bridge = getAndroidNativeBridge();
  if (!bridge?.syncTavernEmptyAlert) return false;
  try {
    return bridge.syncTavernEmptyAlert(Math.floor(triggerAtMs), title, body) === 'ok';
  } catch {
    return false;
  }
}
