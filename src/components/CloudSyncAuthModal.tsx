import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  ExternalLink,
  Github,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  Shield,
  Smartphone,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import {
  isPowerSyncConfigured,
  isSupabaseConfigured,
  signInWithEmail,
  signInWithGitHub,
  signOutSupabase,
  signUpWithEmail,
} from '@/db/supabaseClient';
import {
  getTerraPowerSyncDb,
  pushSnapshotToPowerSync,
  startPowerSyncBridge,
  stopPowerSyncBridge,
} from '@/db/powerSyncManager';
import {
  checkAndroidGuardPermissions,
  detectRuntimePlatform,
  loadFocusGuardRules,
  requestAndroidOverlayPermission,
  requestAndroidUsageStatsPermission,
  saveFocusGuardRules,
  triggerNativeBreathingPreview,
  type AndroidPermissionStatus,
  type FocusGuardRules,
} from '@/native/focusGuardBridge';
import { useWorldStore } from '@/store/useWorldStore';

interface CloudSyncAuthModalProps {
  readonly open: boolean;
  readonly initialTab?: 'auth' | 'guard';
  readonly session: Session | null;
  readonly onClose: () => void;
  readonly onPreviewBreathingGuard: () => void;
}

/**
 * 跨端云同步（Supabase Auth + PowerSync SQLite）与双端原生防干扰（Windows / Android）统一配置弹窗
 */
export function CloudSyncAuthModal({
  open,
  initialTab = 'auth',
  session,
  onClose,
  onPreviewBreathingGuard,
}: CloudSyncAuthModalProps) {
  const [tab, setTab] = useState<'auth' | 'guard'>(initialTab);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [guardRules, setGuardRules] = useState<FocusGuardRules>(() => loadFocusGuardRules());
  const [procInput, setProcInput] = useState(() =>
    loadFocusGuardRules().blockedProcesses.join(', '),
  );
  const [kwInput, setKwInput] = useState(() =>
    loadFocusGuardRules().blockedKeywords.join(', '),
  );
  const [pkgInput, setPkgInput] = useState(() =>
    loadFocusGuardRules().blockedAndroidPackages.join(', '),
  );
  const [androidPerms, setAndroidPerms] = useState<AndroidPermissionStatus>({
    usageStatsGranted: false,
    overlayGranted: false,
    platform: detectRuntimePlatform(),
  });
  const [guardSavedHint, setGuardSavedHint] = useState<string | null>(null);
  const [permFeedback, setPermFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const syncState = useWorldStore((s) => s.syncState);
  const extractSnapshot = useWorldStore((s) => s.extractSnapshot);

  useEffect(() => {
    if (!open) {
      return;
    }
    setTab(initialTab);
    const refreshPerms = () => {
      void checkAndroidGuardPermissions().then(setAndroidPerms);
    };
    refreshPerms();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshPerms();
      }
    };
    window.addEventListener('focus', refreshPerms);
    window.addEventListener('terra:android-resume', refreshPerms);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', refreshPerms);
      window.removeEventListener('terra:android-resume', refreshPerms);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [open, initialTab]);

  if (!open) {
    return null;
  }

  const handleEmailAuth = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    if (!email.trim() || password.length < 6) {
      setAuthError('请输入有效邮箱与至少 6 位密码');
      return;
    }
    setBusy(true);
    try {
      if (authMode === 'login') {
        const res = await signInWithEmail(email, password);
        if (!res.ok) {
          setAuthError(res.error ?? '登录失败');
        } else {
          setAuthMessage('登录成功，正在启动 PowerSync 跨端实时同步...');
          if (res.session?.user.id) {
            void startPowerSyncBridge(res.session.user.id);
          }
        }
      } else {
        const res = await signUpWithEmail(email, password);
        if (!res.ok) {
          setAuthError(res.error ?? '注册失败');
        } else if (res.needsConfirmation) {
          setAuthMessage('注册成功！请查收邮箱验证链接后登录。');
        } else {
          setAuthMessage('注册并登录成功，云同步已启动！');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGitHubAuth = async () => {
    setAuthError(null);
    setAuthMessage(null);
    setBusy(true);
    try {
      const res = await signInWithGitHub();
      if (!res.ok) {
        setAuthError(res.error ?? 'GitHub OAuth 启动失败');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForceSync = async () => {
    if (!session?.user.id) return;
    setBusy(true);
    setAuthError(null);
    try {
      await pushSnapshotToPowerSync(
        getTerraPowerSyncDb(),
        extractSnapshot(),
        session.user.id,
      );
      setAuthMessage('已将本地最新探索与建造进度写入 PowerSync SQLite 同步队列');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '同步写入失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await stopPowerSyncBridge();
      await signOutSupabase();
      setAuthMessage('已安全退出，当前切换回离线本地模式');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGuardRules = () => {
    const parseList = (raw: string) =>
      raw
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
    const next: FocusGuardRules = {
      enabled: guardRules.enabled,
      alwaysOnAndroid: guardRules.alwaysOnAndroid,
      blockedProcesses: parseList(procInput),
      blockedKeywords: parseList(kwInput),
      blockedAndroidPackages: parseList(pkgInput),
      feedCurtain: guardRules.feedCurtain,
    };
    setGuardRules(next);
    saveFocusGuardRules(next);
    setGuardSavedHint('防干扰拦截规则已保存，将在下次进入专注时生效');
    window.setTimeout(() => setGuardSavedHint(null), 2600);
  };

  const handleRequestUsageStats = async () => {
    const res = await requestAndroidUsageStatsPermission();
    setPermFeedback({ ok: res.ok, text: res.message });
    void checkAndroidGuardPermissions().then(setAndroidPerms);
  };

  const handleRequestOverlay = async () => {
    const res = await requestAndroidOverlayPermission();
    setPermFeedback({ ok: res.ok, text: res.message });
    void checkAndroidGuardPermissions().then(setAndroidPerms);
  };

  const handleRefreshPerms = () => {
    void checkAndroidGuardPermissions().then((next) => {
      setAndroidPerms(next);
      setPermFeedback({
        ok: true,
        text: `已刷新状态：使用情况访问（${next.usageStatsGranted ? '已授权' : '未授权'}）· 悬浮窗（${next.overlayGranted ? '已授权' : '未授权'}）`,
      });
    });
  };

  const handleTestBreathingOverlay = async () => {
    const openedNative = await triggerNativeBreathingPreview(
      'CSAPP Cache Lab · 矩阵分块优化',
      '哔哩哔哩 - 推荐视频',
    );
    if (!openedNative) {
      onClose();
      onPreviewBreathingGuard();
    }
  };

  const configured = isSupabaseConfigured();
  const psConfigured = isPowerSyncConfigured();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2.5 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="跨端云同步与原生防干扰中心"
    >
      <div className="relative flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0C1324]/96 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.8)] sm:max-h-[88vh]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-[#F4EFE6]/10 px-4 py-3 sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#38BDF8] ring-1 ring-[#38BDF8]/30 sm:h-9 sm:w-9">
              {tab === 'auth' ? <Cloud className="h-4 w-4" /> : <Shield className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white">跨端实时同步 & 原生防干扰</h2>
              <p className="truncate text-[10.5px] text-[#94A3B8] sm:text-[11px]">
                Supabase + PowerSync · 双端 10 秒呼吸减速带
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
            aria-label="关闭弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab 切换 */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 p-2">
          <button
            type="button"
            onClick={() => setTab('auth')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
              tab === 'auth'
                ? 'bg-[#38BDF8]/20 text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                : 'text-[#94A3B8] hover:bg-[#F4EFE6]/6 hover:text-white'
            }`}
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>账号与云同步</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('guard')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
              tab === 'guard'
                ? 'bg-[#F59E0B]/20 text-[#FEF3C7] ring-1 ring-[#F59E0B]/40'
                : 'text-[#94A3B8] hover:bg-[#F4EFE6]/6 hover:text-white'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            <span>防干扰 & 权限</span>
          </button>
        </div>

        {/* 内容区 */}
        <div className="overflow-y-auto p-3.5 text-xs sm:p-5">
          {tab === 'auth' ? (
            <div className="space-y-4">
              {/* 同步状态卡 */}
              <div className="flex items-center justify-between rounded-2xl border border-[#F4EFE6]/12 bg-[#111B31]/80 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  {session && psConfigured ? (
                    <Wifi className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <CloudOff className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  )}
                  <div>
                    <div className="font-semibold text-white">
                      {session
                        ? `已登录：${session.user.email ?? session.user.id.slice(0, 8)}`
                        : '登录后自动开启多端实时云同步'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {session
                        ? `PowerSync SQLite：状态 ${syncState} · Windows / Android <1s 双向同步`
                        : '云同步服务已内置就绪 · 支持离线读写与联网自动同步'}
                    </div>
                  </div>
                </div>
              </div>

              {authError && (
                <div className="rounded-xl border border-red-400/35 bg-red-500/12 px-3.5 py-2 text-[11px] text-red-200">
                  {authError}
                </div>
              )}
              {authMessage && (
                <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3.5 py-2 text-[11px] text-emerald-200">
                  {authMessage}
                </div>
              )}

              {session ? (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleForceSync()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-[#070B16] transition hover:bg-[#7DD3FC] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                    <span>立即写入 SQLite 同步队列</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSignOut()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/12 px-4 py-2 text-xs font-medium text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>退出云账号</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAuthMode('login')}
                      className={`rounded-lg px-3 py-1 text-[11px] font-semibold transition ${
                        authMode === 'login'
                          ? 'bg-[#F4EFE6]/16 text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      邮箱登录
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthMode('register')}
                      className={`rounded-lg px-3 py-1 text-[11px] font-semibold transition ${
                        authMode === 'register'
                          ? 'bg-[#F4EFE6]/16 text-white'
                          : 'text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      注册新账号
                    </button>
                  </div>

                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="邮箱地址"
                      className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                  </div>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="密码（至少 6 位）"
                      className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="submit"
                      disabled={busy || !configured}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#38BDF8] py-2.5 text-xs font-semibold text-[#070B16] transition hover:bg-[#7DD3FC] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{authMode === 'login' ? '邮箱登录并持久化 Session' : '注册拓荒者账号'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={busy || !configured}
                      onClick={() => void handleGitHubAuth()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#F4EFE6]/18 bg-[#162038] py-2.5 text-xs font-semibold text-white transition hover:bg-[#1E2C4A] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Github className="h-3.5 w-3.5" />
                      <span>使用 GitHub 登录</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* 总开关 + 即时体验按钮 */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F59E0B]/28 bg-[#F59E0B]/10 px-4 py-3">
                <div>
                  <div className="font-semibold text-[#FEF3C7]">
                    专注模式「10 秒呼吸减速带」原生防干扰
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#FDE68A]/75">
                    Windows 使用 `SetWinEventHook` 监听前台切换；Android 使用 `UsageStatsManager` + 悬浮窗
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setGuardRules((prev) => ({ ...prev, enabled: !prev.enabled }))
                    }
                    className={`rounded-xl px-3 py-1.5 text-[11px] font-semibold transition ${
                      guardRules.enabled
                        ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/45'
                        : 'bg-[#1E293B] text-[#94A3B8]'
                    }`}
                  >
                    {guardRules.enabled ? '已开启' : '已暂停'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTestBreathingOverlay()}
                    className="rounded-xl bg-[#38BDF8]/22 px-3 py-1.5 text-[11px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32"
                  >
                    预览 10 秒呼吸遮罩
                  </button>
                </div>
              </div>

              {/* Android 双权限引导卡片 */}
              <div className="space-y-2.5 rounded-2xl border border-[#F4EFE6]/12 bg-[#10192D] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Smartphone className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                    <span>Android 原生权限引导</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRefreshPerms}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-2 py-1 text-[10.5px] text-[#CBD5E1] transition hover:bg-[#F4EFE6]/14 hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新状态
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1C] px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="font-medium text-[#E2E8F0]">1. 使用情况访问权限</div>
                      <div className="text-[10px] text-[#94A3B8]">
                        UsageStatsManager 监测前台包名
                      </div>
                    </div>
                    {androidPerms.usageStatsGranted ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/18 px-2.5 py-1 text-[10.5px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> 已授权
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleRequestUsageStats()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#38BDF8]/25 px-3 py-1.5 text-[11px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 active:scale-95 hover:bg-[#38BDF8]/35"
                      >
                        去授权 <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1C] px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="font-medium text-[#E2E8F0]">2. 置顶悬浮窗权限</div>
                      <div className="text-[10px] text-[#94A3B8]">
                        SYSTEM_ALERT_WINDOW 呼吸遮罩
                      </div>
                    </div>
                    {androidPerms.overlayGranted ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/18 px-2.5 py-1 text-[10.5px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" /> 已授权
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleRequestOverlay()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F59E0B]/25 px-3 py-1.5 text-[11px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 active:scale-95 hover:bg-[#F59E0B]/35"
                      >
                        去授权 <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {permFeedback && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
                      permFeedback.ok
                        ? 'border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#BAE6FD]'
                        : 'border-amber-400/35 bg-amber-500/12 text-amber-200'
                    }`}
                  >
                    {permFeedback.text}
                  </div>
                )}
              </div>

              {/* 规则配置 */}
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">
                    Windows 预设干扰进程名（逗号分隔）
                  </span>
                  <input
                    value={procInput}
                    onChange={(e) => setProcInput(e.target.value)}
                    className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">
                    浏览器娱乐标签页关键词（逗号分隔）
                  </span>
                  <input
                    value={kwInput}
                    onChange={(e) => setKwInput(e.target.value)}
                    className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">
                    Android 干扰应用包名（逗号分隔）
                  </span>
                  <input
                    value={pkgInput}
                    onChange={(e) => setPkgInput(e.target.value)}
                    className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                </label>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-emerald-300">{guardSavedHint ?? ''}</span>
                  <button
                    type="button"
                    onClick={handleSaveGuardRules}
                    className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
                  >
                    保存双端防干扰规则
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
