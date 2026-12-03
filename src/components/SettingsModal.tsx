import { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Activity,
  BatteryCharging,
  BookOpen,
  Calendar,
  Castle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  Compass,
  ExternalLink,
  Flame,
  Footprints,
  Github,
  History,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Shield,
  Ship,
  Smartphone,
  Sparkles,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { getLocalDateString, type SettingsModalTab } from '@/db/mockStore';
import {
  isSupabaseConfigured,
  signInWithEmail,
  signInWithGitHub,
  signOutSupabase,
  signUpWithEmail,
} from '@/db/supabaseClient';
import {
  deleteSyncBackup,
  forcePullCloudSync,
  forcePushCloudSync,
  listSyncBackups,
  restoreSyncBackup,
  startPowerSyncBridge,
  stopPowerSyncBridge,
  type SyncBackupEntry,
} from '@/db/powerSyncManager';
import {
  checkAndroidGuardPermissions,
  detectRuntimePlatform,
  getInstalledAndroidApps,
  loadFocusGuardRules,
  requestAndroidBatteryOptimizationIgnore,
  requestAndroidOverlayPermission,
  requestAndroidUsageStatsPermission,
  saveFocusGuardRules,
  startNativeFocusGuard,
  stopNativeFocusGuard,
  triggerNativeBreathingPreview,
  updateNativeFocusGuardRules,
  type AndroidPermissionStatus,
  type FocusGuardRules,
  type InstalledAndroidApp,
} from '@/native/focusGuardBridge';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BIOME_META,
  BOUNTY_DIFFICULTY_META,
  CIVILIZATION_STYLE_META,
  type BiomeType,
  type BountyDifficulty,
  type CivilizationStyle,
  type HabitCategory,
} from '@/types/world';

export type UnifiedSettingsTab = SettingsModalTab;
type MobileCourseAccordion = 'subject' | 'chapter' | 'bounty';

interface SettingsModalProps {
  readonly session?: Session | null;
  readonly onPreviewBreathingGuard?: () => void;
}

const CIVILIZATION_ENTRIES = Object.entries(CIVILIZATION_STYLE_META) as readonly [
  CivilizationStyle,
  (typeof CIVILIZATION_STYLE_META)[CivilizationStyle],
][];

const BIOME_ENTRIES = Object.entries(BIOME_META) as readonly [
  BiomeType,
  (typeof BIOME_META)[BiomeType],
][];

const DIFFICULTY_LIST: readonly BountyDifficulty[] = ['easy', 'medium', 'hard', 'epic'];

const DARK_DIFFICULTY_CLASSES: Readonly<Record<BountyDifficulty, string>> = {
  easy: 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35',
  medium: 'bg-sky-500/20 text-sky-200 border border-sky-400/35',
  hard: 'bg-amber-500/22 text-amber-200 border border-amber-400/40',
  epic: 'bg-purple-500/22 text-purple-200 border border-purple-400/40',
};

function formatDeadlineDate(iso: string | null): string {
  if (!iso) {
    return '无截止日期';
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 10);
  }
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDefaultDeadlineInput(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseListString(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

/**
 * 统一「设置」弹窗（全端一致三大分栏）：
 * 1. 科目、章节与作业赏金设置（桌面三栏并排；移动端单展开手风琴，每次仅展开一项避免内容遮挡）
 * 2. 账号与云同步（内置 Supabase + PowerSync，仅需直接登录/注册）
 * 3. 防干扰 & 权限（Windows 进程/关键词 + Android 前台服务实时屏蔽、已装应用一键勾选与三项系统权限引导）
 */
const EMPTY_CUSTOM_HABITS: readonly never[] = [];

export function SettingsModal({
  session = null,
  onPreviewBreathingGuard,
}: SettingsModalProps = {}) {
  const isOpen = useWorldStore((s) => s.isSettingsOpen);
  const storeSettingsTab = useWorldStore((s) => s.settingsTab);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);

  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const bounties = useWorldStore((s) => s.bounties);
  const customHabits = useWorldStore((s) => s.customHabits ?? EMPTY_CUSTOM_HABITS);
  const syncState = useWorldStore((s) => s.syncState);
  const syncChannel = useWorldStore((s) => s.syncChannel);
  const syncError = useWorldStore((s) => s.syncError);
  const lastSyncedAt = useWorldStore((s) => s.lastSyncedAt);
  const focusAnchorTitle = useWorldStore((s) => s.focusSession.anchorTitle);
  const focusPhase = useWorldStore((s) => s.focusSession.phase);

  const createContinent = useWorldStore((s) => s.createContinent);
  const updateContinent = useWorldStore((s) => s.updateContinent);
  const deleteContinent = useWorldStore((s) => s.deleteContinent);
  const createChapter = useWorldStore((s) => s.createChapter);
  const updateChapter = useWorldStore((s) => s.updateChapter);
  const deleteChapter = useWorldStore((s) => s.deleteChapter);
  const startPlacingChapter = useWorldStore((s) => s.startPlacingChapter);
  const createBounty = useWorldStore((s) => s.createBounty);
  const updateBounty = useWorldStore((s) => s.updateBounty);
  const deleteBounty = useWorldStore((s) => s.deleteBounty);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const addCustomHabit = useWorldStore((s) => s.addCustomHabit);
  const updateCustomHabit = useWorldStore((s) => s.updateCustomHabit);
  const removeCustomHabit = useWorldStore((s) => s.removeCustomHabit);
  const toggleCustomHabitToday = useWorldStore((s) => s.toggleCustomHabitToday);

  // 顶部分栏
  const [activeTab, setActiveTab] = useState<UnifiedSettingsTab>(storeSettingsTab);
  // 移动端「科目/章节/作业」单展开手风琴状态
  const [mobileAccordion, setMobileAccordion] = useState<MobileCourseAccordion>('subject');
  // 习惯设置分栏表单
  const [newPhysicalHabitName, setNewPhysicalHabitName] = useState('');
  const [newMentalHabitName, setNewMentalHabitName] = useState('');

  // --- 分栏 1：科目 / 章节 / 作业状态 ---
  const activeContinents = continents.filter((c) => !c.isDeleted);
  const [selectedContinentId, setSelectedContinentId] = useState<string>(
    activeContinents[0]?.id ?? '',
  );
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');

  const [newSubjectName, setNewSubjectName] = useState('');
  const [newCivStyle, setNewCivStyle] = useState<CivilizationStyle>('clockwork');
  const [newBiome, setNewBiome] = useState<BiomeType>('emerald_plains');

  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [newChapterDesc, setNewChapterDesc] = useState('');

  const [newBountyTitle, setNewBountyTitle] = useState('');
  const [newBountyDeadline, setNewBountyDeadline] = useState(getDefaultDeadlineInput);
  const [newBountyDifficulty, setNewBountyDifficulty] = useState<BountyDifficulty>('medium');

  // --- 行内编辑状态：科目 / 章节 / 作业 / 习惯事件 ---
  const [editingContinentId, setEditingContinentId] = useState<string | null>(null);
  const [editContinentName, setEditContinentName] = useState('');
  const [editContinentCiv, setEditContinentCiv] = useState<CivilizationStyle>('clockwork');
  const [editContinentBiome, setEditContinentBiome] = useState<BiomeType>('emerald_plains');

  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [editChapterTitle, setEditChapterTitle] = useState('');
  const [editChapterDesc, setEditChapterDesc] = useState('');

  const [editingBountyId, setEditingBountyId] = useState<string | null>(null);
  const [editBountyTitle, setEditBountyTitle] = useState('');
  const [editBountyDeadline, setEditBountyDeadline] = useState('');
  const [editBountyDifficulty, setEditBountyDifficulty] = useState<BountyDifficulty>('medium');

  const [editingHabitId, setEditingHabitId] = useState<string | null>(null);
  const [editHabitName, setEditHabitName] = useState('');
  const [editHabitCategory, setEditHabitCategory] = useState<HabitCategory>('physical');

  // 删除二次确认弹窗（科目大陆 / 章节城邦 / 作业赏金 / 习惯事件）
  const [pendingDeleteConfirm, setPendingDeleteConfirm] = useState<{
    readonly title: string;
    readonly detail: string;
    readonly onConfirm: () => void;
  } | null>(null);

  // --- 分栏 2：账号与云同步状态 ---
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncBackups, setSyncBackups] = useState<readonly SyncBackupEntry[]>([]);

  // 移动端软键盘自适应：实时监听 visualViewport 可视区域，确保弹窗始终完整位于键盘上方
  const [viewportStyle, setViewportStyle] = useState<{
    readonly top: number;
    readonly height: number;
    readonly keyboardOpen: boolean;
  } | null>(null);

  // --- 分栏 3：防干扰 & 权限状态 ---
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
    batteryOptimizationIgnored: false,
    guardRunning: false,
    platform: detectRuntimePlatform(),
  });
  const [installedApps, setInstalledApps] = useState<readonly InstalledAndroidApp[]>([]);
  const [appSearch, setAppSearch] = useState('');
  const [guardSavedHint, setGuardSavedHint] = useState<string | null>(null);
  const [permFeedback, setPermFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(storeSettingsTab);
    setSyncBackups(listSyncBackups());
  }, [isOpen, storeSettingsTab]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'auth') return;
    setSyncBackups(listSyncBackups());
  }, [isOpen, activeTab, lastSyncedAt]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      setViewportStyle(null);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;

    const updateViewport = () => {
      const keyboardOpen = window.innerHeight - vv.height > 110;
      setViewportStyle({
        top: Math.max(0, Math.round(vv.offsetTop)),
        height: Math.max(260, Math.round(vv.height)),
        keyboardOpen,
      });
    };

    updateViewport();
    vv.addEventListener('resize', updateViewport);
    vv.addEventListener('scroll', updateViewport);
    return () => {
      vv.removeEventListener('resize', updateViewport);
      vv.removeEventListener('scroll', updateViewport);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const refreshPerms = () => {
      void checkAndroidGuardPermissions().then(setAndroidPerms);
    };
    refreshPerms();
    setInstalledApps(getInstalledAndroidApps());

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
  }, [isOpen]);

  // 选中大陆/章节自动合法化
  const resolvedContinentId = activeContinents.some((c) => c.id === selectedContinentId)
    ? selectedContinentId
    : (activeContinents[0]?.id ?? '');

  const continentChapters = chapters.filter(
    (ch) => !ch.isDeleted && ch.continentId === resolvedContinentId,
  );

  const resolvedChapterId = continentChapters.some((ch) => ch.id === selectedChapterId)
    ? selectedChapterId
    : (continentChapters[0]?.id ?? '');

  useEffect(() => {
    if (resolvedContinentId !== selectedContinentId) {
      setSelectedContinentId(resolvedContinentId);
    }
  }, [resolvedContinentId, selectedContinentId]);

  useEffect(() => {
    if (resolvedChapterId !== selectedChapterId) {
      setSelectedChapterId(resolvedChapterId);
    }
  }, [resolvedChapterId, selectedChapterId]);

  const selectedPackageSet = useMemo(
    () => new Set(parseListString(pkgInput)),
    [pkgInput],
  );

  const filteredInstalledApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    if (!q) return installedApps;
    return installedApps.filter(
      (app) =>
        app.label.toLowerCase().includes(q) || app.packageName.toLowerCase().includes(q),
    );
  }, [installedApps, appSearch]);

  if (!isOpen) {
    return null;
  }

  const activeContinent =
    activeContinents.find((c) => c.id === resolvedContinentId) ?? null;
  const activeChapter =
    continentChapters.find((ch) => ch.id === resolvedChapterId) ?? null;

  const chapterBounties = activeChapter
    ? bounties.filter(
        (b) =>
          !b.isDeleted &&
          (b.chapterId === activeChapter.id ||
            (Boolean(activeChapter.placedNodeId) &&
              b.cityNodeId === activeChapter.placedNodeId)),
      )
    : [];

  // --- 分栏 1 处理器 ---
  const handleAddSubject = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSubjectName.trim();
    if (!title) return;
    const created = createContinent({
      name: title,
      civilizationStyle: newCivStyle,
      biomeType: newBiome,
    });
    if (created) {
      setSelectedContinentId(created.id);
      setNewSubjectName('');
    }
  };

  const handleAddChapter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContinent) return;
    const title = newChapterTitle.trim();
    if (!title) return;
    const created = createChapter({
      continentId: activeContinent.id,
      title,
      description: newChapterDesc.trim() || undefined,
    });
    if (created) {
      setSelectedChapterId(created.id);
      setNewChapterTitle('');
      setNewChapterDesc('');
    }
  };

  const handleAddBounty = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChapter) return;
    const title = newBountyTitle.trim();
    if (!title) return;
    const deadlineIso = newBountyDeadline
      ? new Date(`${newBountyDeadline}T23:59:00`).toISOString()
      : null;
    createBounty({
      chapterId: activeChapter.id,
      cityNodeId: activeChapter.placedNodeId ?? '',
      title,
      deadline: deadlineIso,
      difficulty: newBountyDifficulty,
    });
    setNewBountyTitle('');
  };

  // --- 分栏 2 处理器 ---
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

  const handleForcePushSync = async () => {
    if (!session?.user.id) return;
    setBusy(true);
    setAuthError(null);
    setAuthMessage(null);
    try {
      const res = await forcePushCloudSync(session.user.id);
      setSyncBackups(listSyncBackups());
      if (res.ok) {
        setAuthMessage(res.message);
      } else {
        setAuthError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForcePullSync = async () => {
    if (!session?.user.id) return;
    setBusy(true);
    setAuthError(null);
    setAuthMessage(null);
    try {
      const res = await forcePullCloudSync(session.user.id);
      setSyncBackups(listSyncBackups());
      if (res.ok) {
        setAuthMessage(res.message);
      } else {
        setAuthError(res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreBackup = async (backupId: string) => {
    setBusy(true);
    setAuthError(null);
    setAuthMessage(null);
    try {
      const res = await restoreSyncBackup(backupId, session?.user.id ?? null);
      setSyncBackups(listSyncBackups());
      if (res.ok) {
        setAuthMessage(res.message);
      } else {
        setAuthError(res.message);
      }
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

  // --- 分栏 3 处理器 ---
  const buildRulesFromInputs = (
    overrides?: Partial<Pick<FocusGuardRules, 'enabled' | 'alwaysOnAndroid'>>,
  ): FocusGuardRules => ({
    enabled: overrides?.enabled ?? guardRules.enabled,
    alwaysOnAndroid: overrides?.alwaysOnAndroid ?? guardRules.alwaysOnAndroid,
    blockedProcesses: parseListString(procInput),
    blockedKeywords: parseListString(kwInput),
    blockedAndroidPackages: parseListString(pkgInput),
  });

  const handleToggleAppPackage = (pkg: string) => {
    const current = parseListString(pkgInput);
    const exists = current.includes(pkg);
    const nextList = exists ? current.filter((p) => p !== pkg) : [...current, pkg];
    setPkgInput(nextList.join(', '));
    const nextRules: FocusGuardRules = {
      ...buildRulesFromInputs(),
      blockedAndroidPackages: nextList,
    };
    setGuardRules(nextRules);
    saveFocusGuardRules(nextRules);
    void updateNativeFocusGuardRules(nextRules);
    void checkAndroidGuardPermissions().then(setAndroidPerms);
  };

  const handleSaveGuardRules = async () => {
    const next = buildRulesFromInputs();
    setGuardRules(next);
    saveFocusGuardRules(next);
    await updateNativeFocusGuardRules(next);
    if (next.enabled && next.alwaysOnAndroid) {
      await startNativeFocusGuard(focusAnchorTitle || '全天候防干扰护航', next);
    }
    void checkAndroidGuardPermissions().then(setAndroidPerms);
    setGuardSavedHint('防干扰拦截规则已保存并同步生效');
    window.setTimeout(() => setGuardSavedHint(null), 2600);
  };

  const handleToggleAlwaysOnAndroid = async () => {
    const nextAlwaysOn = !guardRules.alwaysOnAndroid;
    const next = buildRulesFromInputs({
      enabled: nextAlwaysOn ? true : guardRules.enabled,
      alwaysOnAndroid: nextAlwaysOn,
    });
    setGuardRules(next);
    saveFocusGuardRules(next);

    if (nextAlwaysOn) {
      if (!androidPerms.usageStatsGranted || !androidPerms.overlayGranted) {
        setPermFeedback({
          ok: false,
          text: '请先授权下方「使用情况访问权限」与「置顶悬浮窗权限」，否则系统无法在后台拦截其他软件。',
        });
      }
      await startNativeFocusGuard(focusAnchorTitle || '全天候防干扰护航', next);
      setPermFeedback({
        ok: true,
        text: `已启动 Android 前台护航服务，正在实时监控 ${next.blockedAndroidPackages.length} 个屏蔽应用。`,
      });
    } else {
      const inFocus = focusPhase === 'takeoff' || focusPhase === 'cruise';
      if (!inFocus) {
        await stopNativeFocusGuard();
      }
      setPermFeedback({
        ok: true,
        text: '已切换为「仅专注期间拦截」模式。',
      });
    }
    window.setTimeout(() => {
      void checkAndroidGuardPermissions().then(setAndroidPerms);
    }, 350);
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

  const handleRequestBatteryIgnore = async () => {
    const res = await requestAndroidBatteryOptimizationIgnore();
    setPermFeedback({ ok: res.ok, text: res.message });
    void checkAndroidGuardPermissions().then(setAndroidPerms);
  };

  const handleRefreshPerms = () => {
    setInstalledApps(getInstalledAndroidApps());
    void checkAndroidGuardPermissions().then((next) => {
      setAndroidPerms(next);
      setPermFeedback({
        ok: true,
        text: `已刷新：使用情况(${next.usageStatsGranted ? '已授权' : '未授权'}) · 悬浮窗(${next.overlayGranted ? '已授权' : '未授权'}) · 护航服务(${next.guardRunning ? `运行中/${next.blockedCount ?? 0}个` : '未启动'})`,
      });
    });
  };

  const handleTestBreathingOverlay = async () => {
    const openedNative = await triggerNativeBreathingPreview(
      focusAnchorTitle || 'CSAPP Cache Lab · 矩阵分块优化',
      '哔哩哔哩 - 推荐视频',
    );
    if (!openedNative) {
      setSettingsOpen(false);
      onPreviewBreathingGuard?.();
    }
  };

  const selectedDiffMeta = BOUNTY_DIFFICULTY_META[newBountyDifficulty];
  const configured = isSupabaseConfigured();

  // --- 复用子区块渲染（桌面端三栏同时展开；移动端单展开手风琴） ---
  const renderSubjectBody = () => (
    <>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {activeContinents.map((continent) => {
          const isSelected = continent.id === resolvedContinentId;
          const isEditing = editingContinentId === continent.id;
          const chCount = chapters.filter(
            (ch) => !ch.isDeleted && ch.continentId === continent.id,
          ).length;

          if (isEditing) {
            return (
              <form
                key={continent.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!editContinentName.trim()) return;
                  updateContinent(continent.id, {
                    name: editContinentName,
                    civilizationStyle: editContinentCiv,
                    biomeType: editContinentBiome,
                  });
                  setEditingContinentId(null);
                }}
                className="space-y-2 rounded-xl border border-[#38BDF8]/55 bg-[#0D172B] p-2.5 shadow-sm"
              >
                <input
                  value={editContinentName}
                  onChange={(e) => setEditContinentName(e.target.value)}
                  placeholder="科目名称"
                  autoFocus
                  className="w-full rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1.5 text-xs text-[#F4EFE6] focus:border-[#38BDF8]/65 focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={editContinentCiv}
                    onChange={(e) => setEditContinentCiv(e.target.value as CivilizationStyle)}
                    aria-label="编辑文明建筑风格"
                    className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1 text-[11px] text-[#F4EFE6] focus:border-[#38BDF8]/60 focus:outline-none"
                  >
                    {CIVILIZATION_ENTRIES.map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={editContinentBiome}
                    onChange={(e) => setEditContinentBiome(e.target.value as BiomeType)}
                    aria-label="编辑主导生物群系"
                    className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1 text-[11px] text-[#F4EFE6] focus:border-[#38BDF8]/60 focus:outline-none"
                  >
                    {BIOME_ENTRIES.map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditingContinentId(null)}
                    className="rounded-lg border border-[#F4EFE6]/15 px-2.5 py-1 text-[10.5px] text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8]/24 px-2.5 py-1 text-[10.5px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 transition hover:bg-[#38BDF8]/35"
                  >
                    <Check className="h-3 w-3" />
                    保存
                  </button>
                </div>
              </form>
            );
          }

          return (
            <div
              key={continent.id}
              onClick={() => {
                setSelectedContinentId(continent.id);
                setSelectedChapterId('');
              }}
              className={`group flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 transition ${
                isSelected
                  ? 'border-[#38BDF8]/55 bg-[#38BDF8]/14 shadow-xs'
                  : 'border-[#F4EFE6]/10 bg-[#121A2E]/70 hover:border-[#F4EFE6]/24'
              }`}
            >
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[#F4EFE6]">
                  {continent.name}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-[#F4EFE6]/55">
                  {CIVILIZATION_STYLE_META[continent.civilizationStyle].label} ·{' '}
                  {BIOME_META[continent.biomeType].label} · {chCount} 章节
                </div>
              </div>
              <div className="ml-2 flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingContinentId(continent.id);
                    setEditContinentName(continent.name);
                    setEditContinentCiv(continent.civilizationStyle);
                    setEditContinentBiome(continent.biomeType);
                  }}
                  title="编辑科目大陆"
                  className="rounded-md p-1 text-[#F4EFE6]/55 opacity-100 transition hover:bg-[#38BDF8]/20 hover:text-[#7DD3FC] lg:opacity-65 lg:group-hover:opacity-100"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {activeContinents.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDeleteConfirm({
                        title: `确认删除科目大陆「${continent.name}」？`,
                        detail:
                          '删除后，该大陆下的所有章节城邦、灯塔、作业赏金、顿悟碎片、专注时长与通关记录将被一并清除且不再计入编年史统计。',
                        onConfirm: () => deleteContinent(continent.id),
                      });
                    }}
                    title="删除该科目大陆"
                    className="rounded-md p-1 text-[#F4EFE6]/45 opacity-100 transition hover:bg-red-500/20 hover:text-red-300 lg:opacity-65 lg:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <form
        onSubmit={handleAddSubject}
        className="mt-3 space-y-2 border-t border-[#F4EFE6]/10 pt-3"
      >
        <input
          value={newSubjectName}
          onChange={(e) => setNewSubjectName(e.target.value)}
          placeholder="输入新科目名称（如：概率论与数理统计）"
          className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1.5 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:border-[#38BDF8]/60 focus:outline-none"
        />
        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={newCivStyle}
            onChange={(e) => setNewCivStyle(e.target.value as CivilizationStyle)}
            aria-label="文明建筑风格"
            className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1.5 text-[11px] text-[#F4EFE6] focus:border-[#38BDF8]/60 focus:outline-none"
          >
            {CIVILIZATION_ENTRIES.map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
          <select
            value={newBiome}
            onChange={(e) => setNewBiome(e.target.value as BiomeType)}
            aria-label="主导生物群系"
            className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1.5 text-[11px] text-[#F4EFE6] focus:border-[#38BDF8]/60 focus:outline-none"
          >
            {BIOME_ENTRIES.map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#38BDF8]/20 py-1.5 text-xs font-medium text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/30"
        >
          <Plus className="h-3.5 w-3.5" />
          新增科目大陆
        </button>
      </form>
    </>
  );

  const renderChapterBody = () => (
    <>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {continentChapters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#121A2E]/40 p-4 text-center text-[11px] text-[#F4EFE6]/50">
            该科目下暂无章节。在下方录入课程章节后，即可在大陆上安放为城市。
          </div>
        ) : (
          continentChapters.map((chapter) => {
            const isSelected = chapter.id === resolvedChapterId;
            const isEditing = editingChapterId === chapter.id;
            const bCount = bounties.filter(
              (b) =>
                !b.isDeleted &&
                (b.chapterId === chapter.id ||
                  (Boolean(chapter.placedNodeId) &&
                    b.cityNodeId === chapter.placedNodeId)),
            ).length;
            const isPlaced = Boolean(chapter.placedNodeId);

            if (isEditing) {
              return (
                <form
                  key={chapter.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!editChapterTitle.trim()) return;
                    updateChapter(chapter.id, {
                      title: editChapterTitle,
                      description: editChapterDesc,
                    });
                    setEditingChapterId(null);
                  }}
                  className="space-y-2 rounded-xl border border-[#F59E0B]/55 bg-[#161926] p-2.5 shadow-sm"
                >
                  <input
                    value={editChapterTitle}
                    onChange={(e) => setEditChapterTitle(e.target.value)}
                    placeholder="章节名称"
                    autoFocus
                    className="w-full rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1.5 text-xs text-[#F4EFE6] focus:border-[#F59E0B]/65 focus:outline-none"
                  />
                  <input
                    value={editChapterDesc}
                    onChange={(e) => setEditChapterDesc(e.target.value)}
                    placeholder="可选章节备注"
                    className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1 text-[11px] text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:border-[#F59E0B]/60 focus:outline-none"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingChapterId(null)}
                      className="rounded-lg border border-[#F4EFE6]/15 px-2.5 py-1 text-[10.5px] text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/24 px-2.5 py-1 text-[10.5px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 transition hover:bg-[#F59E0B]/35"
                    >
                      <Check className="h-3 w-3" />
                      保存
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={chapter.id}
                onClick={() => setSelectedChapterId(chapter.id)}
                className={`group cursor-pointer rounded-xl border px-3 py-2.5 transition ${
                  isSelected
                    ? 'border-[#F59E0B]/55 bg-[#F59E0B]/12'
                    : 'border-[#F4EFE6]/10 bg-[#121A2E]/70 hover:border-[#F4EFE6]/24'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#F4EFE6]">
                      {chapter.title}
                    </div>
                    {chapter.description && (
                      <div className="mt-0.5 line-clamp-1 text-[10px] text-[#F4EFE6]/50">
                        {chapter.description}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingChapterId(chapter.id);
                        setEditChapterTitle(chapter.title);
                        setEditChapterDesc(chapter.description ?? '');
                      }}
                      title="编辑章节"
                      className="rounded-md p-1 text-[#F4EFE6]/55 opacity-100 transition hover:bg-[#F59E0B]/20 hover:text-[#FDE68A] lg:opacity-65 lg:group-hover:opacity-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeleteConfirm({
                          title: `确认删除章节城邦「${chapter.title}」？`,
                          detail:
                            '删除后，地图上对应的城邦节点及其关联的作业赏金任务也将一并移除。',
                          onConfirm: () => deleteChapter(chapter.id),
                        });
                      }}
                      title="删除章节"
                      className="rounded-md p-1 text-[#F4EFE6]/45 opacity-100 transition hover:bg-red-500/20 hover:text-red-300 lg:opacity-65 lg:group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-medium ${
                        isPlaced
                          ? 'bg-emerald-500/18 text-emerald-300'
                          : 'bg-[#F59E0B]/18 text-[#FCD34D]'
                      }`}
                    >
                      {isPlaced ? '已安放' : '未安放'}
                    </span>
                    <span className="text-[#F4EFE6]/55">{bCount} 项作业</span>
                  </div>

                  {activeContinent && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startPlacingChapter(activeContinent.id, chapter.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-medium text-[#FEF3C7] ring-1 ring-[#F59E0B]/35 transition hover:bg-[#F59E0B]/35"
                    >
                      <MapPin className="h-2.5 w-2.5" />
                      {isPlaced ? '移动位置' : '去大陆安放'}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleAddChapter}
        className="mt-3 space-y-2 border-t border-[#F4EFE6]/10 pt-3"
      >
        <input
          value={newChapterTitle}
          onChange={(e) => setNewChapterTitle(e.target.value)}
          disabled={!activeContinent}
          placeholder="输入新章节名称（如：第 4 章 处理器体系结构）"
          className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1.5 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:border-[#F59E0B]/60 focus:outline-none disabled:opacity-45"
        />
        <input
          value={newChapterDesc}
          onChange={(e) => setNewChapterDesc(e.target.value)}
          disabled={!activeContinent}
          placeholder="可选备注（如：流水线冒险与分支预测）"
          className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1.5 text-[11px] text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:border-[#F59E0B]/60 focus:outline-none disabled:opacity-45"
        />
        <button
          type="submit"
          disabled={!activeContinent}
          className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#F59E0B]/20 py-1.5 text-xs font-medium text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 transition hover:bg-[#F59E0B]/32 disabled:opacity-40"
        >
          <BookOpen className="h-3.5 w-3.5" />
          新增课程章节
        </button>
      </form>
    </>
  );

  const renderBountyBody = () => (
    <>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {!activeChapter ? (
          <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#121A2E]/40 p-4 text-center text-[11px] text-[#F4EFE6]/50">
            请先在「章节」栏选择或创建一个课程章节。
          </div>
        ) : chapterBounties.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#121A2E]/40 p-4 text-center text-[11px] text-[#F4EFE6]/50">
            该章节暂无作业赏金。在下方设定截止日期与难度后即可挂载。
          </div>
        ) : (
          chapterBounties.map((bounty) => {
            const diffKey = bounty.difficulty ?? 'medium';
            const diffMeta = BOUNTY_DIFFICULTY_META[diffKey];
            const isCompleted = bounty.status === 'completed';
            const isEditing = editingBountyId === bounty.id;

            if (isEditing) {
              const editDiffMeta = BOUNTY_DIFFICULTY_META[editBountyDifficulty];
              return (
                <form
                  key={bounty.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!editBountyTitle.trim()) return;
                    const deadlineIso = editBountyDeadline
                      ? new Date(`${editBountyDeadline}T23:59:00`).toISOString()
                      : null;
                    updateBounty(bounty.id, {
                      title: editBountyTitle,
                      deadline: deadlineIso,
                      difficulty: editBountyDifficulty,
                    });
                    setEditingBountyId(null);
                  }}
                  className="space-y-2 rounded-xl border border-emerald-400/50 bg-[#0D1A22] p-2.5 shadow-sm"
                >
                  <input
                    value={editBountyTitle}
                    onChange={(e) => setEditBountyTitle(e.target.value)}
                    placeholder="作业标题"
                    autoFocus
                    className="w-full rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1.5 text-xs text-[#F4EFE6] focus:border-emerald-400/65 focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    <label className="flex flex-1 items-center gap-1.5 rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1 text-[11px] text-[#F4EFE6]/75">
                      <Calendar className="h-3 w-3 shrink-0 text-[#38BDF8]" />
                      <span className="shrink-0">截止</span>
                      <input
                        type="date"
                        value={editBountyDeadline}
                        onChange={(e) => setEditBountyDeadline(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent text-[11px] text-[#F4EFE6] focus:outline-none [color-scheme:dark]"
                      />
                    </label>
                    {editBountyDeadline && (
                      <button
                        type="button"
                        onClick={() => setEditBountyDeadline('')}
                        title="清除截止日期"
                        className="rounded-lg border border-[#F4EFE6]/14 px-2 py-1 text-[10px] text-[#94A3B8] hover:text-white"
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[10px] text-[#F4EFE6]/55">
                      <span>难度</span>
                      <span>
                        +{editDiffMeta.reward.aether} 以太 / +{editDiffMeta.reward.stardust} 星尘 / +
                        {editDiffMeta.reward.obsidian} 黑曜
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {DIFFICULTY_LIST.map((diff) => {
                        const meta = BOUNTY_DIFFICULTY_META[diff];
                        const active = editBountyDifficulty === diff;
                        return (
                          <button
                            key={diff}
                            type="button"
                            onClick={() => setEditBountyDifficulty(diff)}
                            className={`rounded-lg py-1 text-[10.5px] font-medium transition ${
                              active
                                ? `${DARK_DIFFICULTY_CLASSES[diff]} ring-1 ring-[#F4EFE6]/45`
                                : 'border border-[#F4EFE6]/10 bg-[#F4EFE6]/5 text-[#F4EFE6]/70 hover:text-white'
                            }`}
                          >
                            {meta.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingBountyId(null)}
                      className="rounded-lg border border-[#F4EFE6]/15 px-2.5 py-1 text-[10.5px] text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/24 px-2.5 py-1 text-[10.5px] font-semibold text-emerald-100 ring-1 ring-emerald-400/45 transition hover:bg-emerald-500/35"
                    >
                      <Check className="h-3 w-3" />
                      保存
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={bounty.id}
                className="group rounded-xl border border-[#F4EFE6]/12 bg-[#121A2E]/78 p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`text-xs font-semibold leading-snug ${
                      isCompleted ? 'text-[#F4EFE6]/50 line-through' : 'text-[#F4EFE6]'
                    }`}
                  >
                    {bounty.title}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBountyId(bounty.id);
                        setEditBountyTitle(bounty.title);
                        setEditBountyDeadline(
                          bounty.deadline ? formatDeadlineDate(bounty.deadline) : '',
                        );
                        setEditBountyDifficulty(diffKey);
                      }}
                      title="编辑作业赏金"
                      className="rounded p-1 text-[#F4EFE6]/55 opacity-100 transition hover:bg-emerald-500/20 hover:text-emerald-200 lg:opacity-65 lg:group-hover:opacity-100"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDeleteConfirm({
                          title: `确认删除作业赏金「${bounty.title}」？`,
                          detail: '删除后该作业将从对应城邦与全局赏金总览中移除。',
                          onConfirm: () => deleteBounty(bounty.id),
                        })
                      }
                      title="删除此作业赏金"
                      className="rounded p-1 text-[#F4EFE6]/45 opacity-100 transition hover:bg-red-500/20 hover:text-red-300 lg:opacity-65 lg:group-hover:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${DARK_DIFFICULTY_CLASSES[diffKey]}`}
                  >
                    难度：{diffMeta.label}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F4EFE6]/8 px-2 py-0.5 text-[#F4EFE6]/70">
                    <Calendar className="h-2.5 w-2.5 text-[#38BDF8]" />
                    截止 {formatDeadlineDate(bounty.deadline)}
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between text-[10px]">
                  <span className="text-[#F4EFE6]/50">
                    奖励 +{bounty.rewardPreview?.aether ?? diffMeta.reward.aether} 以太 · +
                    {bounty.rewardPreview?.stardust ?? diffMeta.reward.stardust} 星尘
                  </span>
                  {isCompleted ? (
                    <span className="font-medium text-emerald-400">已完成</span>
                  ) : activeChapter.placedNodeId ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        startFocusSession(activeChapter.placedNodeId!, bounty.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[#38BDF8]/22 px-2 py-0.5 font-medium text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/35"
                    >
                      <Flame className="h-2.5 w-2.5" />
                      开启专注
                    </button>
                  ) : (
                    <span className="text-[#FCD34D]/80">安放城市后可专注</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <form
        onSubmit={handleAddBounty}
        className="mt-3 space-y-2 border-t border-[#F4EFE6]/10 pt-3"
      >
        <input
          value={newBountyTitle}
          onChange={(e) => setNewBountyTitle(e.target.value)}
          disabled={!activeChapter}
          placeholder="输入作业或实验标题（如：Lab 4 缓存优化）"
          className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1.5 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:border-emerald-400/60 focus:outline-none disabled:opacity-45"
        />

        <div className="flex items-center gap-2">
          <label className="flex flex-1 items-center gap-1.5 rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1 text-[11px] text-[#F4EFE6]/75">
            <Calendar className="h-3 w-3 shrink-0 text-[#38BDF8]" />
            <span className="shrink-0">截止</span>
            <input
              type="date"
              value={newBountyDeadline}
              onChange={(e) => setNewBountyDeadline(e.target.value)}
              disabled={!activeChapter}
              className="min-w-0 flex-1 bg-transparent text-[11px] text-[#F4EFE6] focus:outline-none [color-scheme:dark]"
            />
          </label>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[10px] text-[#F4EFE6]/55">
            <span>任务难度</span>
            <span>
              +{selectedDiffMeta.reward.aether} 以太 / +{selectedDiffMeta.reward.stardust} 星尘 / +
              {selectedDiffMeta.reward.obsidian} 黑曜石
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {DIFFICULTY_LIST.map((diff) => {
              const meta = BOUNTY_DIFFICULTY_META[diff];
              const active = newBountyDifficulty === diff;
              return (
                <button
                  key={diff}
                  type="button"
                  disabled={!activeChapter}
                  onClick={() => setNewBountyDifficulty(diff)}
                  className={`rounded-lg py-1 text-[11px] font-medium transition ${
                    active
                      ? `${DARK_DIFFICULTY_CLASSES[diff]} ring-1 ring-[#F4EFE6]/45`
                      : 'border border-[#F4EFE6]/10 bg-[#F4EFE6]/5 text-[#F4EFE6]/70 hover:text-white'
                  }`}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={!activeChapter}
          className="flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-500/20 py-1.5 text-xs font-medium text-emerald-100 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/32 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          添加作业赏金
        </button>
      </form>
    </>
  );

  return (
    <div
      className={`pointer-events-auto fixed left-0 right-0 z-50 flex justify-center bg-[#040710]/76 p-2 backdrop-blur-md sm:p-4 ${
        viewportStyle?.keyboardOpen ? 'items-start' : 'inset-y-0 items-center'
      }`}
      style={
        viewportStyle
          ? {
              top: `${viewportStyle.top}px`,
              height: `${viewportStyle.height}px`,
            }
          : undefined
      }
      onFocusCapture={(e) => {
        const target = e.target;
        if (
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement
        ) {
          window.setTimeout(() => {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 220);
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setSettingsOpen(false);
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
    >
      <div
        className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1120]/96 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.82)] lg:max-h-[88vh]"
        style={
          viewportStyle
            ? { maxHeight: `${Math.max(240, viewportStyle.height - 16)}px` }
            : undefined
        }
      >
        {/* 统一大标题：设置 */}
        <header className="flex items-center justify-between border-b border-[#F4EFE6]/12 px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/15 text-[#38BDF8]">
              <Settings className="h-4 w-4" />
            </div>
            <h2 className="text-base font-bold tracking-wide text-white">设置</h2>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="shrink-0 rounded-xl p-1.5 text-[#F4EFE6]/60 transition hover:bg-[#F4EFE6]/10 hover:text-white"
            aria-label="关闭设置"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* 四大分栏切换栏 */}
        <div className="grid grid-cols-4 gap-1 border-b border-[#F4EFE6]/10 bg-[#080D1A]/80 p-1.5 sm:gap-1.5 sm:p-2">
          <button
            type="button"
            onClick={() => setActiveTab('courses')}
            className={`flex items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-2 sm:text-xs ${
              activeTab === 'courses'
                ? 'bg-[#38BDF8]/20 text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                : 'text-[#94A3B8] hover:bg-[#F4EFE6]/6 hover:text-white'
            }`}
          >
            <Compass className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="hidden lg:inline">科目、章节与作业赏金设置</span>
            <span className="hidden sm:inline lg:hidden">科目与赏金</span>
            <span className="whitespace-nowrap sm:hidden">科目赏金</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('habits')}
            className={`flex items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-2 sm:text-xs ${
              activeTab === 'habits'
                ? 'bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40'
                : 'text-[#94A3B8] hover:bg-[#F4EFE6]/6 hover:text-white'
            }`}
          >
            <Activity className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="hidden sm:inline">习惯事件设置</span>
            <span className="whitespace-nowrap sm:hidden">习惯设置</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('auth')}
            className={`flex items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-2 sm:text-xs ${
              activeTab === 'auth'
                ? 'bg-[#38BDF8]/20 text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                : 'text-[#94A3B8] hover:bg-[#F4EFE6]/6 hover:text-white'
            }`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                session ? 'bg-emerald-400' : 'bg-[#F59E0B]'
              }`}
            />
            <Cloud className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="hidden sm:inline">账号与云同步</span>
            <span className="whitespace-nowrap sm:hidden">云同步</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('guard')}
            className={`flex items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-2 sm:text-xs ${
              activeTab === 'guard'
                ? 'bg-[#F59E0B]/20 text-[#FEF3C7] ring-1 ring-[#F59E0B]/40'
                : 'text-[#94A3B8] hover:bg-[#F4EFE6]/6 hover:text-white'
            }`}
          >
            <Shield className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
            <span className="hidden sm:inline">
              {androidPerms.platform === 'android' ? '防干扰 & 权限' : '防干扰设置'}
            </span>
            <span className="whitespace-nowrap sm:hidden">防干扰</span>
          </button>
        </div>

        {/* ==================== 分栏 1：科目、章节与作业赏金设置 ==================== */}
        {activeTab === 'courses' && (
          <>
            {/* 桌面端 (>= lg)：经典三栏并排 */}
            <div className="hidden min-h-0 flex-1 grid-cols-3 divide-x divide-[#F4EFE6]/10 overflow-hidden lg:grid">
              <section className="flex min-h-0 flex-col p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#BAE6FD]">
                    <Compass className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>1. 科目（对应大陆）</span>
                  </div>
                  <span className="rounded-full bg-[#F4EFE6]/8 px-2 py-0.5 text-[10px] text-[#F4EFE6]/60">
                    {activeContinents.length} 个
                  </span>
                </div>
                {renderSubjectBody()}
              </section>

              <section className="flex min-h-0 flex-col p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#FEF3C7]">
                    <Castle className="h-3.5 w-3.5 text-[#F59E0B]" />
                    <span>2. 章节（对应城市）</span>
                  </div>
                  <span className="truncate text-[10px] text-[#F4EFE6]/55">
                    {activeContinent ? activeContinent.name : '未选择科目'}
                  </span>
                </div>
                {renderChapterBody()}
              </section>

              <section className="flex min-h-0 flex-col p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                    <ScrollText className="h-3.5 w-3.5 text-emerald-400" />
                    <span>3. 作业（赏金任务）</span>
                  </div>
                  <span className="truncate text-[10px] text-[#F4EFE6]/55">
                    {activeChapter ? activeChapter.title : '未选择章节'}
                  </span>
                </div>
                {renderBountyBody()}
              </section>
            </div>

            {/* 移动端 / Android (< lg)：手风琴收缩布局，每次仅展开一项，内容完整清晰 */}
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-3 lg:hidden">
              {/* 手风琴 1：科目 */}
              <div
                className={`flex min-h-0 flex-col overflow-hidden rounded-2xl border transition-all ${
                  mobileAccordion === 'subject'
                    ? 'flex-1 border-[#38BDF8]/40 bg-[#0F182D]/90'
                    : 'shrink-0 border-[#F4EFE6]/12 bg-[#0E1526]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setMobileAccordion('subject')}
                  className="flex w-full shrink-0 items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Compass className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                    <span className="text-xs font-semibold text-[#BAE6FD]">
                      1. 科目（对应大陆）
                    </span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="max-w-[120px] truncate rounded-full bg-[#38BDF8]/12 px-2 py-0.5 text-[10px] text-[#7DD3FC]">
                      {activeContinent?.name ?? '未选择'} · {activeContinents.length}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform ${
                        mobileAccordion === 'subject' ? 'rotate-180 text-[#38BDF8]' : ''
                      }`}
                    />
                  </div>
                </button>
                {mobileAccordion === 'subject' && (
                  <div className="flex min-h-0 flex-1 flex-col border-t border-[#F4EFE6]/10 p-3">
                    {renderSubjectBody()}
                  </div>
                )}
              </div>

              {/* 手风琴 2：章节 */}
              <div
                className={`flex min-h-0 flex-col overflow-hidden rounded-2xl border transition-all ${
                  mobileAccordion === 'chapter'
                    ? 'flex-1 border-[#F59E0B]/40 bg-[#0F182D]/90'
                    : 'shrink-0 border-[#F4EFE6]/12 bg-[#0E1526]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setMobileAccordion('chapter')}
                  className="flex w-full shrink-0 items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Castle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <span className="text-xs font-semibold text-[#FEF3C7]">
                      2. 章节（对应城市）
                    </span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="max-w-[120px] truncate rounded-full bg-[#F59E0B]/12 px-2 py-0.5 text-[10px] text-[#FDE68A]">
                      {activeChapter?.title ?? '暂无章节'} · {continentChapters.length}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform ${
                        mobileAccordion === 'chapter' ? 'rotate-180 text-[#F59E0B]' : ''
                      }`}
                    />
                  </div>
                </button>
                {mobileAccordion === 'chapter' && (
                  <div className="flex min-h-0 flex-1 flex-col border-t border-[#F4EFE6]/10 p-3">
                    {renderChapterBody()}
                  </div>
                )}
              </div>

              {/* 手风琴 3：作业赏金 */}
              <div
                className={`flex min-h-0 flex-col overflow-hidden rounded-2xl border transition-all ${
                  mobileAccordion === 'bounty'
                    ? 'flex-1 border-emerald-400/40 bg-[#0F182D]/90'
                    : 'shrink-0 border-[#F4EFE6]/12 bg-[#0E1526]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setMobileAccordion('bounty')}
                  className="flex w-full shrink-0 items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ScrollText className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span className="text-xs font-semibold text-emerald-200">
                      3. 作业（赏金任务）
                    </span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="max-w-[120px] truncate rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] text-emerald-300">
                      {chapterBounties.length} 项赏金
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform ${
                        mobileAccordion === 'bounty' ? 'rotate-180 text-emerald-400' : ''
                      }`}
                    />
                  </div>
                </button>
                {mobileAccordion === 'bounty' && (
                  <div className="flex min-h-0 flex-1 flex-col border-t border-[#F4EFE6]/10 p-3">
                    {renderBountyBody()}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* ==================== 分栏 2：习惯事件设置 ==================== */}
        {activeTab === 'habits' && (() => {
          const todayStr = getLocalDateString();
          const physicalList = customHabits.filter((h) => h.category === 'physical');
          const mentalList = customHabits.filter((h) => h.category === 'mental');
          const physicalDone = physicalList.filter((h) => h.lastCompletedDate === todayStr).length;
          const mentalDone = mentalList.filter((h) => h.lastCompletedDate === todayStr).length;

          const handleAddPhysicalHabit = (e: React.FormEvent) => {
            e.preventDefault();
            if (!newPhysicalHabitName.trim()) return;
            addCustomHabit('physical', newPhysicalHabitName);
            setNewPhysicalHabitName('');
          };

          const handleAddMentalHabit = (e: React.FormEvent) => {
            e.preventDefault();
            if (!newMentalHabitName.trim()) return;
            addCustomHabit('mental', newMentalHabitName);
            setNewMentalHabitName('');
          };

          return (
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs sm:p-5">
              <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 lg:grid-cols-2">
                {/* 体力劳动习惯设置 */}
                <section className="flex flex-col rounded-2xl border border-[#38BDF8]/25 bg-[#0F182D]/85 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]">
                        <Footprints className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-[#E0F2FE]">体力劳动习惯</h3>
                        <p className="text-[10.5px] text-[#94A3B8]">
                          今日完成 <strong className="text-[#38BDF8]">任意 1 项</strong> 即可激活 24h 黄金生机与主岛开拓
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                        physicalDone > 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-[#F4EFE6]/10 text-[#94A3B8]'
                      }`}
                    >
                      {physicalDone > 0 ? `今日已激活 (${physicalDone}/${physicalList.length})` : `0/${physicalList.length}`}
                    </span>
                  </div>

                  <div className="mt-3 flex-1 space-y-1.5">
                    {physicalList.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#080E1C]/60 p-4 text-center text-[11px] text-[#94A3B8]">
                        暂无体力劳动项目，请在下方添加（如：跑步 5km、力量健身、跳绳）。
                      </div>
                    ) : (
                      physicalList.map((item) => {
                        const done = item.lastCompletedDate === todayStr;
                        const isEditing = editingHabitId === item.id;
                        if (isEditing) {
                          return (
                            <form
                              key={item.id}
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!editHabitName.trim()) return;
                                updateCustomHabit(item.id, {
                                  name: editHabitName,
                                  category: editHabitCategory,
                                });
                                setEditingHabitId(null);
                              }}
                              className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#38BDF8]/50 bg-[#0A1326] p-2"
                            >
                              <input
                                value={editHabitName}
                                onChange={(e) => setEditHabitName(e.target.value)}
                                placeholder="习惯名称"
                                autoFocus
                                className="min-w-[120px] flex-1 rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1 text-xs text-white focus:border-[#38BDF8]/65 focus:outline-none"
                              />
                              <select
                                value={editHabitCategory}
                                onChange={(e) =>
                                  setEditHabitCategory(e.target.value as HabitCategory)
                                }
                                aria-label="习惯分类"
                                className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1 text-[11px] text-[#E0F2FE] focus:border-[#38BDF8]/60 focus:outline-none"
                              >
                                <option value="physical">体力劳动</option>
                                <option value="mental">脑力劳动</option>
                              </select>
                              <button
                                type="submit"
                                className="inline-flex items-center gap-0.5 rounded-lg bg-[#38BDF8]/25 px-2 py-1 text-[11px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 hover:bg-[#38BDF8]/35"
                              >
                                <Check className="h-3 w-3" />
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingHabitId(null)}
                                className="rounded-lg border border-[#F4EFE6]/15 px-2 py-1 text-[11px] text-[#94A3B8] hover:text-white"
                              >
                                取消
                              </button>
                            </form>
                          );
                        }
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1C]/85 px-3 py-2.5"
                          >
                            <button
                              type="button"
                              onClick={() => toggleCustomHabitToday(item.id)}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              <span
                                className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                                  done
                                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                                    : 'border-[#F4EFE6]/30'
                                }`}
                              >
                                {done && <Check className="h-3 w-3 stroke-[3]" />}
                              </span>
                              <span
                                className={`truncate text-xs font-medium ${
                                  done ? 'text-[#94A3B8] line-through' : 'text-[#F4EFE6]'
                                }`}
                              >
                                {item.name}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingHabitId(item.id);
                                  setEditHabitName(item.name);
                                  setEditHabitCategory(item.category);
                                }}
                                title="编辑体力项目"
                                className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-[#38BDF8]/20 hover:text-[#7DD3FC]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingDeleteConfirm({
                                    title: `确认删除习惯事件「${item.name}」？`,
                                    detail: '删除后将不再显示在每日习惯打卡列表中（历史打卡日志会保留）。',
                                    onConfirm: () => removeCustomHabit(item.id),
                                  })
                                }
                                title="删除体力项目"
                                className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-red-500/20 hover:text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <form
                    onSubmit={handleAddPhysicalHabit}
                    className="mt-3 flex items-center gap-2 border-t border-[#F4EFE6]/10 pt-3"
                  >
                    <input
                      value={newPhysicalHabitName}
                      onChange={(e) => setNewPhysicalHabitName(e.target.value)}
                      placeholder="输入新体力项目（如：慢跑 30 分钟 / 游泳）"
                      className="min-w-0 flex-1 rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#38BDF8]/22 px-3 py-2 text-xs font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加
                    </button>
                  </form>
                </section>

                {/* 脑力劳动习惯设置 */}
                <section className="flex flex-col rounded-2xl border border-[#F59E0B]/25 bg-[#0F182D]/85 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F59E0B]/15 text-[#F59E0B]">
                        <Ship className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-[#FEF3C7]">脑力劳动习惯</h3>
                        <p className="text-[10.5px] text-[#94A3B8]">
                          在 <strong className="text-[#F59E0B]">任意脑力习惯</strong> 上专注过（或全完成）帆船即启航，24:00 按专注时长与全部习惯完成率带回奖励
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                        mentalList.length > 0 && mentalDone === mentalList.length
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-[#F59E0B]/15 text-[#FDE68A]'
                      }`}
                    >
                      {mentalDone}/{mentalList.length}
                    </span>
                  </div>

                  <div className="mt-3 flex-1 space-y-1.5">
                    {mentalList.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 bg-[#080E1C]/60 p-4 text-center text-[11px] text-[#94A3B8]">
                        暂无脑力劳动项目，请在下方添加（如：背单词、精读外刊、每日复盘）。
                      </div>
                    ) : (
                      mentalList.map((item) => {
                        const done = item.lastCompletedDate === todayStr;
                        const isEditing = editingHabitId === item.id;
                        if (isEditing) {
                          return (
                            <form
                              key={item.id}
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!editHabitName.trim()) return;
                                updateCustomHabit(item.id, {
                                  name: editHabitName,
                                  category: editHabitCategory,
                                });
                                setEditingHabitId(null);
                              }}
                              className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#F59E0B]/50 bg-[#18140C] p-2"
                            >
                              <input
                                value={editHabitName}
                                onChange={(e) => setEditHabitName(e.target.value)}
                                placeholder="习惯名称"
                                autoFocus
                                className="min-w-[120px] flex-1 rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1 text-xs text-white focus:border-[#F59E0B]/65 focus:outline-none"
                              />
                              <select
                                value={editHabitCategory}
                                onChange={(e) =>
                                  setEditHabitCategory(e.target.value as HabitCategory)
                                }
                                aria-label="习惯分类"
                                className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-1 text-[11px] text-[#FEF3C7] focus:border-[#F59E0B]/60 focus:outline-none"
                              >
                                <option value="physical">体力劳动</option>
                                <option value="mental">脑力劳动</option>
                              </select>
                              <button
                                type="submit"
                                className="inline-flex items-center gap-0.5 rounded-lg bg-[#F59E0B]/25 px-2 py-1 text-[11px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 hover:bg-[#F59E0B]/35"
                              >
                                <Check className="h-3 w-3" />
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingHabitId(null)}
                                className="rounded-lg border border-[#F4EFE6]/15 px-2 py-1 text-[11px] text-[#94A3B8] hover:text-white"
                              >
                                取消
                              </button>
                            </form>
                          );
                        }
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1C]/85 px-3 py-2.5"
                          >
                            <button
                              type="button"
                              onClick={() => toggleCustomHabitToday(item.id)}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              <span
                                className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                                  done
                                    ? 'border-[#F59E0B] bg-[#F59E0B] text-[#070B16]'
                                    : 'border-[#F4EFE6]/30'
                                }`}
                              >
                                {done && <Check className="h-3 w-3 stroke-[3]" />}
                              </span>
                              <span
                                className={`truncate text-xs font-medium ${
                                  done ? 'text-[#94A3B8] line-through' : 'text-[#F4EFE6]'
                                }`}
                              >
                                {item.name}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingHabitId(item.id);
                                  setEditHabitName(item.name);
                                  setEditHabitCategory(item.category);
                                }}
                                title="编辑脑力项目"
                                className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-[#F59E0B]/20 hover:text-[#FDE68A]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingDeleteConfirm({
                                    title: `确认删除习惯事件「${item.name}」？`,
                                    detail: '删除后将不再显示在每日习惯打卡列表中（历史打卡日志会保留）。',
                                    onConfirm: () => removeCustomHabit(item.id),
                                  })
                                }
                                title="删除脑力项目"
                                className="rounded-lg p-1 text-[#94A3B8] transition hover:bg-red-500/20 hover:text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <form
                    onSubmit={handleAddMentalHabit}
                    className="mt-3 flex items-center gap-2 border-t border-[#F4EFE6]/10 pt-3"
                  >
                    <input
                      value={newMentalHabitName}
                      onChange={(e) => setNewMentalHabitName(e.target.value)}
                      placeholder="输入新脑力项目（如：精读论文 / 刷算法题）"
                      className="min-w-0 flex-1 rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B]/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#F59E0B]/22 px-3 py-2 text-xs font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 transition hover:bg-[#F59E0B]/32"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加
                    </button>
                  </form>
                </section>
              </div>
            </div>
          );
        })()}

        {/* ==================== 分栏 3：账号与云同步 ==================== */}
        {activeTab === 'auth' && (() => {
          const syncBadge =
            syncState === 'synced'
              ? { label: '已同步', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35' }
              : syncState === 'connecting'
                ? { label: '同步中...', cls: 'bg-sky-500/20 text-sky-200 border-sky-400/35' }
                : syncState === 'offline'
                  ? { label: '同步异常', cls: 'bg-red-500/20 text-red-200 border-red-400/35' }
                  : { label: '离线本地', cls: 'bg-[#F4EFE6]/10 text-[#94A3B8] border-[#F4EFE6]/15' };
          const formattedSyncTime = lastSyncedAt
            ? new Date(lastSyncedAt).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })
            : null;

          return (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs sm:p-6">
            <div className="mx-auto max-w-xl space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#F4EFE6]/12 bg-[#111B31]/80 px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  {session && syncState === 'synced' ? (
                    <Wifi className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <CloudOff className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {session
                        ? `已登录：${session.user.email ?? session.user.id.slice(0, 8)}`
                        : '登录后自动开启多端实时云同步'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {session
                        ? `${syncChannel ?? 'Supabase 云端同步'}${formattedSyncTime ? ` · 最近同步 ${formattedSyncTime}` : ''}`
                        : '云同步服务已内置就绪 · 支持 Windows / Android 全量双向同步'}
                    </div>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${syncBadge.cls}`}
                >
                  {syncBadge.label}
                </span>
              </div>

              {syncError && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-500/12 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-100">
                  <div className="font-semibold text-amber-200">同步诊断提示</div>
                  <div className="mt-0.5 break-all text-amber-100/85">{syncError}</div>
                </div>
              )}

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
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleForcePushSync()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#070B16] transition hover:bg-[#7DD3FC] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                      <span>上传本机至云端</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleForcePullSync()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/18 px-3.5 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/28 disabled:opacity-50"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      <span>从云端拉取最新</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSignOut()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/12 px-3.5 py-2 text-xs font-medium text-red-200 transition hover:bg-red-500/20 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>退出云账号</span>
                    </button>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#94A3B8]">
                    提示：每次修改后 350ms 内会自动推送至云端，另一台设备会通过实时通道与 3.5 秒轻量巡检自动同步（无需手动点上传）；每次可能覆盖前系统均会自动留存下方历史快照。
                  </p>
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
                      <span>
                        {authMode === 'login' ? '邮箱登录并持久化 Session' : '注册拓荒者账号'}
                      </span>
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

              {/* 安全防误覆盖：历史同步快照与一键回退 */}
              <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0D1528]/82 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-[#38BDF8]" />
                    <div>
                      <div className="text-xs font-semibold text-[#E0F2FE]">
                        防误覆盖 · 历史快照回退
                      </div>
                      <div className="text-[10.5px] text-[#94A3B8]">
                        每次云端覆盖本地或冲突同步前自动备份，可随时一键回退（最多保留最近 8 条）
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#F4EFE6]/8 px-2 py-0.5 text-[10px] text-[#94A3B8]">
                    {syncBackups.length} 条
                  </span>
                </div>

                {syncBackups.length === 0 ? (
                  <div className="mt-2.5 rounded-xl border border-dashed border-[#F4EFE6]/12 bg-[#070B16]/55 p-3 text-center text-[11px] text-[#64748B]">
                    暂无自动备份记录。发生跨端同步覆盖或手动上传/拉取前，系统会自动生成保护快照。
                  </div>
                ) : (
                  <div className="mt-2.5 max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {syncBackups.map((bk) => {
                      const timeStr = new Date(bk.createdAt).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      });
                      return (
                        <div
                          key={bk.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#070B16]/80 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[11px] font-medium text-[#F4EFE6]">
                              {bk.reason}
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-[#94A3B8]">
                              {timeStr} · {bk.summary}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRestoreBackup(bk.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/20 px-2.5 py-1 text-[10.5px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 transition hover:bg-[#F59E0B]/32 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              回退
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setSyncBackups(deleteSyncBackup(bk.id))}
                              title="删除此备份"
                              className="rounded-lg p-1 text-[#64748B] transition hover:bg-red-500/20 hover:text-red-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
          );
        })()}

        {/* ==================== 分栏 4：防干扰（按当前运行端自动仅保留 Windows 或 Android 专属配置） ==================== */}
        {activeTab === 'guard' && (() => {
          const isAndroid = androidPerms.platform === 'android';
          return (
          <div className="min-h-0 flex-1 overflow-y-auto p-3.5 text-xs sm:p-5">
            <div className="mx-auto max-w-2xl space-y-4">
              {/* 总开关 + 呼吸遮罩预览（Android 端额外包含常驻护航） */}
              <div className="space-y-3 rounded-2xl border border-[#F59E0B]/28 bg-[#F59E0B]/10 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#FEF3C7]">
                      {isAndroid
                        ? 'Android 专注防干扰「10 秒呼吸减速带」'
                        : 'Windows 专注防干扰「10 秒呼吸减速带」'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#FDE68A]/75">
                      {isAndroid
                        ? '通过 Android 前台护航服务 + UsageStats + 置顶悬浮窗实时拦截干扰应用'
                        : '专注期间监听 Windows 前台窗口切换，进入预设进程或娱乐标签页时弹出 10 秒呼吸减速带'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next = buildRulesFromInputs({ enabled: !guardRules.enabled });
                        setGuardRules(next);
                        saveFocusGuardRules(next);
                      }}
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

                {/* Android 一键常驻护航开关（仅 Android 端显示） */}
                {isAndroid && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/12 bg-[#090F1E]/85 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-white">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            androidPerms.guardRunning
                              ? 'bg-emerald-400 shadow-[0_0_8px_#34D399]'
                              : 'bg-[#64748B]'
                          }`}
                        />
                        <span>
                          {androidPerms.guardRunning
                            ? `后台护航服务运行中（已布防 ${androidPerms.blockedCount || selectedPackageSet.size} 个应用）`
                            : '全天候后台护航（切到屏蔽软件立刻弹窗拦截）'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                        {guardRules.alwaysOnAndroid
                          ? '当前已开启常驻护航：切出到下方屏蔽列表中的任意软件均会弹出 10 秒呼吸遮罩'
                          : '默认仅在进入专注模式时启动；开启此开关可立即启用后台常驻拦截'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleAlwaysOnAndroid()}
                      className={`shrink-0 rounded-xl px-3 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
                        guardRules.alwaysOnAndroid || androidPerms.guardRunning
                          ? 'bg-emerald-500 text-[#070B16]'
                          : 'bg-[#F59E0B] text-[#070B16]'
                      }`}
                    >
                      {guardRules.alwaysOnAndroid ? '关闭常驻护航' : '立即开启护航'}
                    </button>
                  </div>
                )}
              </div>

              {/* Android 原生三项权限引导（仅 Android 端显示） */}
              {isAndroid && (
                <div className="space-y-2.5 rounded-2xl border border-[#F4EFE6]/12 bg-[#10192D] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <Smartphone className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                      <span>Android 原生权限与保活引导</span>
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

                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1C] px-3 py-2.5 sm:col-span-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 font-medium text-[#E2E8F0]">
                          <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" />
                          <span>3. 后台保活（忽略电池优化）</span>
                        </div>
                        <div className="text-[10px] text-[#94A3B8]">
                          防止鸿蒙/安卓系统冻结后台服务，确保切到其他应用时 1 秒内弹窗拦截
                        </div>
                      </div>
                      {androidPerms.batteryOptimizationIgnored ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/18 px-2.5 py-1 text-[10.5px] font-medium text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> 已豁免
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRequestBatteryIgnore()}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/40 active:scale-95"
                        >
                          去开启 <ExternalLink className="h-3 w-3" />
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
              )}

              {/* Android 本机已装应用一键勾选屏蔽器（仅 Android 端显示） */}
              {isAndroid && installedApps.length > 0 && (
                <div className="space-y-2.5 rounded-2xl border border-[#F4EFE6]/12 bg-[#10192D] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      点击勾选要屏蔽的本机应用（已选 {selectedPackageSet.size} 个）
                    </span>
                    <span className="text-[10px] text-[#94A3B8]">即时生效</span>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
                    <input
                      value={appSearch}
                      onChange={(e) => setAppSearch(e.target.value)}
                      placeholder="搜索应用名称或包名（如：哔哩哔哩、微信、抖音）"
                      className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B]/60 focus:outline-none"
                    />
                  </div>

                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {filteredInstalledApps.slice(0, 80).map((app) => {
                      const blocked = selectedPackageSet.has(app.packageName);
                      return (
                        <button
                          key={app.packageName}
                          type="button"
                          onClick={() => handleToggleAppPackage(app.packageName)}
                          className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] transition active:scale-95 ${
                            blocked
                              ? 'border-[#F59E0B]/60 bg-[#F59E0B]/22 font-semibold text-[#FEF3C7]'
                              : 'border-[#F4EFE6]/12 bg-[#080E1C] text-[#CBD5E1] hover:border-[#F4EFE6]/30'
                          }`}
                          title={app.packageName}
                        >
                          {blocked && <Check className="h-3 w-3 shrink-0 text-[#F59E0B]" />}
                          <span className="max-w-[110px] truncate">{app.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 当前平台专属防干扰规则配置 */}
              <div className="space-y-2.5">
                {isAndroid ? (
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-[#CBD5E1]">
                      Android 干扰应用包名（逗号分隔，可手动增删）
                    </span>
                    <input
                      value={pkgInput}
                      onChange={(e) => setPkgInput(e.target.value)}
                      className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
                    />
                  </label>
                ) : (
                  <>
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
                  </>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-emerald-300">{guardSavedHint ?? ''}</span>
                  <button
                    type="button"
                    onClick={() => void handleSaveGuardRules()}
                    className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
                  >
                    {isAndroid ? '保存 Android 防干扰规则' : '保存 Windows 防干扰规则'}
                  </button>
                </div>
              </div>
            </div>
          </div>
          );
        })()}
        {/* 删除二次确认弹窗 */}
        {pendingDeleteConfirm && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/76 p-4 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPendingDeleteConfirm(null);
              }
            }}
          >
            <div className="w-full max-w-sm rounded-2xl border border-red-400/35 bg-[#0E1628] p-5 text-xs text-[#F4EFE6] shadow-2xl">
              <div className="flex items-start gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-red-500/18 text-red-300">
                  <Trash2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white">
                    {pendingDeleteConfirm.title}
                  </h3>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#94A3B8]">
                    {pendingDeleteConfirm.detail}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingDeleteConfirm(null)}
                  className="rounded-xl border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-3.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] transition hover:bg-[#F4EFE6]/12 hover:text-white"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    pendingDeleteConfirm.onConfirm();
                    setPendingDeleteConfirm(null);
                  }}
                  className="rounded-xl bg-red-500 px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-red-400"
                >
                  确认删除
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
