import { useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Activity,
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  Feather,
  LayoutGrid,
  MessageSquareHeart,
  ScrollText,
  Settings,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  getLocalDateString,
  predictTavernEmptyAtMs,
  type FocusSettlementSummary,
} from '@/db/mockStore';
import { WorldCanvas } from '@/canvas';
import {
  BountyOverviewModal,
  BreathingGuardOverlay,
  DailyHabitsCard,
  DailySummaryModal,
  FocusSanctum,
  HabitEnginePanel,
  HomelandBuildingModal,
  HomelandRtsBar,
  LectureFloatingPill,
  ModularBuildDock,
  ParchmentClipboard,
  ResidentDialogueDrawer,
  ResourcePill,
  RetroFocusModal,
  SettingsModal,
  SmartRemindersModal,
  WorldTitleHeader,
  type RetroFocusInitialDraft,
} from '@/components';
import { MobileWorldNavBar } from '@/components/WorldTitleHeader';
import {
  adoptNativeRefreshedSessionIfNeeded,
  getCurrentSession,
  getSupabaseClient,
  getSyncConfig,
} from '@/db/supabaseClient';
import {
  startPowerSyncBridge,
  stopPowerSyncBridge,
  syncOnAppResume,
} from '@/db/powerSyncManager';
import {
  clearDesktopTavernEmptyAlert,
  dismissAutoCaptureSuggestionInNative,
  getAutoCaptureStatusFromNative,
  isDesktopTauriRuntime,
  listenDesktopCompanionEvents,
  loadDesktopCompanionConfig,
  notifyDesktopTavernEmpty,
  syncDesktopCompanionConfig,
  syncMiniFocusStateToNative,
  type AutoCaptureSuggestion,
} from '@/native/desktopCompanionBridge';
import {
  consumeAndroidPendingWidgetFocus,
  detectRuntimePlatform,
  loadFocusGuardRules,
  postAndroidSystemNotification,
  startNativeFocusGuard,
  stopNativeFocusGuard,
  syncAndroidCloudFocusConfig,
  syncAndroidFeedCurtainConfig,
  syncAndroidSmartReminders,
  syncAndroidTavernEmptyAlert,
  syncAndroidTodayTasksWidget,
} from '@/native/focusGuardBridge';
import { useWorldStore } from '@/store/useWorldStore';
import {
  isTaskRolledOver,
  isTaskScheduledOnDate,
  sortBountiesByUrgency,
} from '@/utils/bountyUrgency';
import { buildOrderedTodayWidgetTasks } from '@/utils/scheduleOrder';

export function App() {
  const focusPhase = useWorldStore((s) => s.focusSession.phase);
  const focusAnchorTitle = useWorldStore((s) => s.focusSession.anchorTitle);
  const focusStartedAt = useWorldStore((s) => s.focusSession.startedAt);
  const focusElapsedSeconds = useWorldStore((s) => s.focusSession.elapsedSeconds);
  const focusIsBlindMode = useWorldStore((s) => Boolean(s.focusSession.isBlindMode));
  const worldView = useWorldStore((s) => s.worldView);
  const selectedNodeId = useWorldStore((s) => s.selectedNodeId);
  const selectedBuildingId = useWorldStore((s) => s.selectedBuildingId);
  const selectedLinkId = useWorldStore((s) => s.selectedLinkId);
  const selectionTapNonce = useWorldStore((s) => s.selectionTapNonce);
  const inspectedTerrain = useWorldStore((s) => s.inspectedTerrain);
  const inspectedEcology = useWorldStore((s) => s.inspectedEcology);
  const movingBuildingId = useWorldStore((s) => s.movingBuildingId);
  const movingNodeId = useWorldStore((s) => s.movingNodeId);
  const interactionMode = useWorldStore((s) => s.interactionMode);
  const activeBuildBrush = useWorldStore((s) => s.activeBuildBrush);
  const fleetStatus = useWorldStore((s) => s.habitState.fleetStatus);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const bounties = useWorldStore((s) => s.bounties);
  const nodes = useWorldStore((s) => s.nodes);
  const buildings = useWorldStore((s) => s.buildings);
  const citizens = useWorldStore((s) => s.citizens);
  const granaryState = useWorldStore((s) => s.granaryState);
  const openFunctionalBuilding = useWorldStore((s) => s.openFunctionalBuilding);
  const enterHomeland = useWorldStore((s) => s.enterHomeland);
  const scheduleTaskOrder = useWorldStore((s) => s.scheduleTaskOrder);
  const smartReminders = useWorldStore((s) => s.smartReminders);
  const hasHydrated = useWorldStore((s) => s.hasHydrated);
  const syncState = useWorldStore((s) => s.syncState);
  const dailyBriefingCache = useWorldStore((s) => s.dailyBriefingCache);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const startBountyFocusSession = useWorldStore((s) => s.startBountyFocusSession);
  const startBlindFocusSession = useWorldStore((s) => s.startBlindFocusSession);
  const recordRetroFocusLog = useWorldStore((s) => s.recordRetroFocusLog);
  const isInSanctum = focusPhase === 'takeoff' || focusPhase === 'cruise';
  const hasTodayBriefing = dailyBriefingCache?.dateYmd === getLocalDateString();

  const [session, setSession] = useState<Session | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [previewBreathingOpen, setPreviewBreathingOpen] = useState(false);
  const [bountyOverviewOpen, setBountyOverviewOpen] = useState(false);
  const [retroModalOpen, setRetroModalOpen] = useState(false);
  const [retroInitialDraft, setRetroInitialDraft] = useState<RetroFocusInitialDraft | null>(null);
  const [pendingCaptures, setPendingCaptures] = useState<readonly AutoCaptureSuggestion[]>([]);
  const [tavernEmptyBanner, setTavernEmptyBanner] = useState<{
    readonly title: string;
    readonly body: string;
  } | null>(null);
  const [mobileDrawer, setMobileDrawer] = useState<'clipboard' | 'habits' | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const pendingCapturesRef = useRef<readonly AutoCaptureSuggestion[]>([]);
  pendingCapturesRef.current = pendingCaptures;

  const scheduleStats = useMemo(() => {
    const todayYmd = getLocalDateString();
    const evaluated = sortBountiesByUrgency(bounties);
    const activeBounties = evaluated.filter((e) => e.bounty.status === 'active');
    const urgent = activeBounties.filter((e) => e.isUrgent);
    const todayBounties = activeBounties.filter((e) =>
      isTaskScheduledOnDate(e.bounty.scheduledDates, false, todayYmd, todayYmd),
    );
    const todayNodes = nodes.filter(
      (n) =>
        !n.isDeleted &&
        n.status !== 'lit' &&
        isTaskScheduledOnDate(n.scheduledDates, false, todayYmd, todayYmd),
    );
    const rolledOverCount =
      activeBounties.filter((e) =>
        isTaskRolledOver(e.bounty.scheduledDates, false, todayYmd),
      ).length +
      nodes.filter(
        (n) =>
          !n.isDeleted &&
          n.status !== 'lit' &&
          isTaskRolledOver(n.scheduledDates, false, todayYmd),
      ).length;
    return {
      todayCount: todayBounties.length + todayNodes.length,
      urgentCount: urgent.length,
      rolledOverCount,
    };
  }, [bounties, nodes]);

  const viewKey =
    worldView.kind === 'continent'
      ? `continent:${worldView.continentId}`
      : worldView.kind;
  const lastViewKeyRef = useRef(viewKey);
  const prevSelectionSigRef = useRef('');

  // 1. Supabase Session 持久化监听 + 双通道实时同步桥接
  useEffect(() => {
    let mounted = true;
    void getCurrentSession()
      .then((initial) => {
        if (!mounted) return;
        setSession(initial);
        setSessionChecked(true);
        if (initial?.user.id) {
          void startPowerSyncBridge(initial.user.id);
        }
      })
      .catch(() => {
        if (mounted) {
          setSessionChecked(true);
        }
      });

    const client = getSupabaseClient();
    if (!client) {
      return () => {
        mounted = false;
      };
    }

    const { data: sub } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setSessionChecked(true);
      if (nextSession?.user.id) {
        void startPowerSyncBridge(nextSession.user.id);
      } else {
        void stopPowerSyncBridge();
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  // 2. 专注模式切换、规则变更或登录态变化时，同步双端原生防干扰与 Android 后台云端专注联动
  //    注意：必须等待 sessionChecked === true 后再下发，防止冷启动前 200ms 误传空凭证杀掉后台护航服务！
  useEffect(() => {
    if (!sessionChecked) {
      return;
    }
    const syncNativeGuard = () => {
      const rules = loadFocusGuardRules();
      const platform = detectRuntimePlatform();
      if (platform === 'android') {
        syncAndroidFeedCurtainConfig(rules.feedCurtain);
        const cfg = getSyncConfig();
        const synced = syncAndroidCloudFocusConfig({
          supabaseUrl: session?.access_token ? cfg.supabaseUrl : '',
          supabaseAnonKey: session?.access_token ? cfg.supabaseAnonKey : '',
          accessToken: session?.access_token ?? '',
          refreshToken: session?.refresh_token ?? '',
          userId: session?.user.id ?? '',
          blockedPackages: rules.blockedAndroidPackages,
          guardEnabled: rules.enabled,
          alwaysOnAndroid: rules.alwaysOnAndroid,
          localFocusActive: isInSanctum,
          localAnchorTitle: focusAnchorTitle || '当前专注探索任务',
        });
        if (synced) {
          return;
        }
      }

      const shouldKeepRunning =
        isInSanctum ||
        (platform === 'android' && rules.enabled && rules.alwaysOnAndroid);
      if (shouldKeepRunning) {
        void startNativeFocusGuard(focusAnchorTitle || '当前专注探索任务', rules);
      } else {
        void stopNativeFocusGuard();
      }
    };

    syncNativeGuard();
    window.addEventListener('terra:guard-rules-updated', syncNativeGuard);
    return () => {
      window.removeEventListener('terra:guard-rules-updated', syncNativeGuard);
    };
  }, [isInSanctum, focusAnchorTitle, session, sessionChecked]);

  // 2.1 智能手机提醒列表变更或水合完成后，自动下发至 Android 原生 AlarmManager 通知调度器
  useEffect(() => {
    if (!hasHydrated) return;
    if (detectRuntimePlatform() !== 'android') return;
    const syncReminders = () => {
      const list = useWorldStore.getState().smartReminders ?? [];
      syncAndroidSmartReminders(JSON.stringify(list));
    };
    syncReminders();
    window.addEventListener('terra:android-resume', syncReminders);
    return () => {
      window.removeEventListener('terra:android-resume', syncReminders);
    };
  }, [hasHydrated, smartReminders]);

  // 2.2 将当日排期任务（按用户自定义拖拽顺序）实时同步至 Android 2×2 桌面小组件
  useEffect(() => {
    if (!hasHydrated) return;
    if (detectRuntimePlatform() !== 'android') return;
    const pushWidgetTasks = () => {
      const s = useWorldStore.getState();
      const todayYmd = getLocalDateString();
      const tasks = buildOrderedTodayWidgetTasks({
        todayYmd,
        continents: s.continents,
        chapters: s.chapters,
        nodes: s.nodes,
        bounties: s.bounties,
        scheduleTaskOrder: s.scheduleTaskOrder,
      });
      syncAndroidTodayTasksWidget(todayYmd, JSON.stringify(tasks));
    };
    pushWidgetTasks();
    window.addEventListener('terra:android-resume', pushWidgetTasks);
    return () => {
      window.removeEventListener('terra:android-resume', pushWidgetTasks);
    };
  }, [hasHydrated, continents, chapters, nodes, bounties, scheduleTaskOrder]);

  // 2.3 监听从 Android 2×2 桌面小组件一键点击某个当日任务进入专注的深链请求
  useEffect(() => {
    if (!hasHydrated) return;
    if (detectRuntimePlatform() !== 'android') return;
    const handleWidgetFocusLaunch = () => {
      const pending = consumeAndroidPendingWidgetFocus();
      if (!pending) return;
      setBountyOverviewOpen(false);
      setMobileDrawer(null);
      if (pending.taskType === 'blind') {
        startBlindFocusSession(pending.taskTitle || undefined);
      } else if (pending.taskType === 'node') {
        startFocusSession(pending.taskId);
      } else {
        startBountyFocusSession(pending.taskId);
      }
    };
    handleWidgetFocusLaunch();
    window.addEventListener('terra:widget-start-focus', handleWidgetFocusLaunch);
    window.addEventListener('terra:android-resume', handleWidgetFocusLaunch);
    return () => {
      window.removeEventListener('terra:widget-start-focus', handleWidgetFocusLaunch);
      window.removeEventListener('terra:android-resume', handleWidgetFocusLaunch);
    };
  }, [hasHydrated, startFocusSession, startBountyFocusSession, startBlindFocusSession]);

  // 2.4 Windows 桌面伴随系统：同步托盘/无感捕获配置 + 同步实时专注态至悬浮迷你胶囊 + 监听全局快捷键与认领事件
  useEffect(() => {
    if (!isDesktopTauriRuntime()) return;
    const pushCompanionConfig = () => {
      void syncDesktopCompanionConfig(loadDesktopCompanionConfig());
    };
    pushCompanionConfig();
    void getAutoCaptureStatusFromNative().then((st) => {
      if (st?.pendingSuggestions?.length) {
        setPendingCaptures(st.pendingSuggestions);
      }
    });
    window.addEventListener('terra:desktop-companion-updated', pushCompanionConfig);

    let unlisten: (() => void) | null = null;
    void listenDesktopCompanionEvents({
      onHotkeyToggleFocus: () => {
        const s = useWorldStore.getState();
        const activeNow =
          s.focusSession.phase === 'takeoff' || s.focusSession.phase === 'cruise';
        if (activeNow) {
          window.dispatchEvent(new Event('terra:open-focus-settle'));
        } else {
          s.startBlindFocusSession();
        }
      },
      onOpenRetroLog: () => {
        setRetroInitialDraft(null);
        setRetroModalOpen(true);
      },
      onAutoCaptureSuggestion: (suggestion) => {
        setPendingCaptures((prev) => [
          ...prev.filter((item) => item.id !== suggestion.id),
          suggestion,
        ]);
      },
      onMiniCapsuleAction: (payload) => {
        const s = useWorldStore.getState();
        if (payload.action === 'start_blind') {
          s.startBlindFocusSession();
        } else if (payload.action === 'finish_focus') {
          window.dispatchEvent(new Event('terra:open-focus-settle'));
        } else if (payload.action === 'open_retro') {
          setRetroInitialDraft(null);
          setRetroModalOpen(true);
        } else if (payload.action === 'dismiss_capture' && payload.suggestionId) {
          setPendingCaptures((prev) => prev.filter((item) => item.id !== payload.suggestionId));
        } else if (payload.action === 'claim_capture_quick' && payload.suggestionId) {
          const target = pendingCapturesRef.current.find(
            (item) => item.id === payload.suggestionId,
          );
          if (target) {
            const summary = s.recordRetroFocusLog({
              durationMinutes: target.durationMinutes,
              attributions: [],
              source: 'auto_capture',
              appName: target.appLabel,
            });
            setPendingCaptures((prev) => prev.filter((item) => item.id !== target.id));
            if (summary) {
              window.dispatchEvent(
                new CustomEvent<FocusSettlementSummary>('terra:show-focus-summary', {
                  detail: summary,
                }),
              );
            }
          }
        } else if (payload.action === 'claim_capture_assign' && payload.suggestionId) {
          const target = pendingCapturesRef.current.find(
            (item) => item.id === payload.suggestionId,
          );
          if (target) {
            setRetroInitialDraft({
              durationMinutes: target.durationMinutes,
              source: 'auto_capture',
              appName: target.appLabel,
              suggestionId: target.id,
            });
            setRetroModalOpen(true);
          }
        }
      },
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      window.removeEventListener('terra:desktop-companion-updated', pushCompanionConfig);
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isDesktopTauriRuntime()) return;
    void syncMiniFocusStateToNative({
      active: isInSanctum,
      anchorTitle: focusAnchorTitle,
      phase: focusPhase,
      startedAt: focusStartedAt,
      elapsedSeconds: focusElapsedSeconds,
      isBlindMode: focusIsBlindMode,
    });
  }, [
    isInSanctum,
    focusAnchorTitle,
    focusPhase,
    focusStartedAt,
    focusElapsedSeconds,
    focusIsBlindMode,
  ]);

  // 2.2 Android 从后台返回或被电脑端跨端专注唤醒时，执行安全同步（优先同步专注态，绝不覆盖未上传的本地世界改动）
  useEffect(() => {
    if (!session?.user.id) {
      return;
    }
    const uid = session.user.id;
    let lastSyncAt = 0;
    const handleWakeSync = () => {
      const now = Date.now();
      if (now - lastSyncAt < 800) return;
      lastSyncAt = now;
      void adoptNativeRefreshedSessionIfNeeded().then(() => syncOnAppResume(uid));
    };
    window.addEventListener('terra:android-resume', handleWakeSync);
    window.addEventListener('terra:cloud-focus-wakeup', handleWakeSync);
    return () => {
      window.removeEventListener('terra:android-resume', handleWakeSync);
      window.removeEventListener('terra:cloud-focus-wakeup', handleWakeSync);
    };
  }, [session?.user.id]);

  // 2.5 定时巡检习惯生命周期与全天候离线/在线居民资源消耗
  //     关键防覆写保护：已登录状态下必须等待首次云端拉取完成（synced/offline）后再运行首轮补算，彻底杜绝冷启动在旧本地快照上提前演算！
  useEffect(() => {
    const canRunNow = () => {
      if (!useWorldStore.getState().hasHydrated) return false;
      if (!sessionChecked) return false;
      if (session?.user.id && syncState !== 'synced' && syncState !== 'offline') {
        return false;
      }
      return true;
    };
    const runTick = () => {
      if (canRunNow()) {
        useWorldStore.getState().tickHabitLifecycle();
      }
    };
    const timer = window.setInterval(runTick, 20_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runTick();
      }
    };
    window.addEventListener('terra:android-resume', runTick);
    document.addEventListener('visibilitychange', onVisibility);
    if (hasHydrated && canRunNow()) {
      runTick();
    }
    return () => {
      window.removeEventListener('terra:android-resume', runTick);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hasHydrated, sessionChecked, session?.user.id, syncState]);

  // 2.6 暖灯小馆食物耗尽双端实时通知 + Android 离线精确预约（即便 App 彻底关闭，在最后一道菜被吃完时手机依然准时推送通知）
  useEffect(() => {
    const onTavernEmpty = (ev: Event) => {
      const detail = (ev as CustomEvent<{ title?: string; body?: string; atMs?: number }>).detail;
      const title = detail?.title || '🍽️ 暖灯小馆存粮已耗尽';
      const body =
        detail?.body || '餐台上的食物已被居民吃光啦！快回主城做饭补货，避免幸福度下降。';
      const atMs = detail?.atMs ?? Date.now();

      setTavernEmptyBanner({ title, body });

      const platform = detectRuntimePlatform();
      if (platform === 'android') {
        postAndroidSystemNotification(title, body, `tavern_empty:${atMs}`);
      } else {
        void notifyDesktopTavernEmpty(title, body);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            try {
              new Notification(title, { body });
            } catch {
              // ignore
            }
          } else if (Notification.permission === 'default') {
            void Notification.requestPermission().then((perm) => {
              if (perm === 'granted') {
                try {
                  new Notification(title, { body });
                } catch {
                  // ignore
                }
              }
            });
          }
        }
      }
    };
    window.addEventListener('terra:tavern-empty', onTavernEmpty);
    return () => {
      window.removeEventListener('terra:tavern-empty', onTavernEmpty);
    };
  }, []);

  const lastScheduledTavernEmptyAtRef = useRef<number>(-1);
  useEffect(() => {
    if (!hasHydrated) return;
    const menuValues = Object.values(granaryState?.tavernMenu ?? {});
    const totalDishes = menuValues.reduce(
      (sum, q) => sum + (typeof q === 'number' && q > 0 ? Math.floor(q) : 0),
      0,
    );
    if (totalDishes > 0 && tavernEmptyBanner) {
      setTavernEmptyBanner(null);
      void clearDesktopTavernEmptyAlert();
    }
    if (detectRuntimePlatform() !== 'android') return;

    const predictedMs = predictTavernEmptyAtMs({
      buildings,
      citizens: citizens ?? [],
      granaryState,
    });
    const nextScheduleMs = predictedMs ?? 0;
    // 允许 90 秒内抖动防重，避免每次 20s tick 反复重写闹钟
    if (
      lastScheduledTavernEmptyAtRef.current >= 0 &&
      Math.abs(nextScheduleMs - lastScheduledTavernEmptyAtRef.current) < 90_000 &&
      (nextScheduleMs === 0) === (lastScheduledTavernEmptyAtRef.current === 0)
    ) {
      return;
    }
    lastScheduledTavernEmptyAtRef.current = nextScheduleMs;
    syncAndroidTavernEmptyAlert(
      nextScheduleMs,
      '🍽️ 暖灯小馆存粮已耗尽',
      `餐台上的美食已被 ${Math.max(1, (citizens ?? []).length)} 位居民吃光啦！快回主城补充美食以免幸福度下降。`,
    );
  }, [hasHydrated, buildings, citizens, granaryState, tavernEmptyBanner]);

  // 3. 移动端：切换视图或进入放置/移动模式时自动收起抽屉，保证画布视野清晰
  useEffect(() => {
    if (lastViewKeyRef.current !== viewKey) {
      lastViewKeyRef.current = viewKey;
      setMobileDrawer(null);
      prevSelectionSigRef.current = `${selectedNodeId ?? ''}|${selectedBuildingId ?? ''}|${selectedLinkId ?? ''}|${inspectedTerrain ? `${inspectedTerrain.x},${inspectedTerrain.y}` : ''}|${inspectedEcology ? inspectedEcology.kind : ''}|${selectionTapNonce}`;
    }
  }, [viewKey, selectedNodeId, selectedBuildingId, selectedLinkId, inspectedTerrain, inspectedEcology, selectionTapNonce]);

  useEffect(() => {
    if (movingBuildingId || movingNodeId || interactionMode !== 'explore' || activeBuildBrush) {
      setMobileDrawer(null);
    }
  }, [movingBuildingId, movingNodeId, interactionMode, activeBuildBrush]);

  // 4. 移动端：在当前视图内主动点选（含再次点击已选中的）建筑/节点/连接段/生态时，顺滑弹出记录板抽屉
  useEffect(() => {
    const sig = `${selectedNodeId ?? ''}|${selectedBuildingId ?? ''}|${selectedLinkId ?? ''}|${inspectedTerrain ? `${inspectedTerrain.x},${inspectedTerrain.y}` : ''}|${inspectedEcology ? inspectedEcology.kind : ''}|${selectionTapNonce}`;
    if (prevSelectionSigRef.current === '') {
      prevSelectionSigRef.current = sig;
      return;
    }
    if (sig === prevSelectionSigRef.current) {
      return;
    }
    prevSelectionSigRef.current = sig;

    const hasSelection = Boolean(
      selectedNodeId || selectedBuildingId || selectedLinkId || inspectedTerrain || inspectedEcology,
    );
    if (
      hasSelection &&
      typeof window !== 'undefined' &&
      (window.innerWidth < 1024 || window.innerHeight < 580) &&
      interactionMode === 'explore' &&
      !activeBuildBrush &&
      !movingBuildingId &&
      !movingNodeId
    ) {
      setMobileDrawer('clipboard');
    }
  }, [
    selectedNodeId,
    selectedBuildingId,
    selectedLinkId,
    inspectedTerrain,
    inspectedEcology,
    selectionTapNonce,
    interactionMode,
    activeBuildBrush,
    movingBuildingId,
    movingNodeId,
  ]);

  const hasActiveSelection = Boolean(
    selectedNodeId || selectedBuildingId || selectedLinkId || inspectedTerrain,
  );

  return (
    <main className="relative h-full w-full overflow-hidden bg-[#070B16] text-[#F4EFE6]">
      {/* 底层：PixiJS v8 开放世界画布（进入专注潜行时退居幕后并高斯模糊，移动端加深模糊以凸显磨砂通透感） */}
      <div
        className={`fixed inset-0 transition-all duration-500 ${
          isInSanctum ? 'scale-[1.03] blur-xl sm:scale-[1.02] sm:blur-md' : 'scale-100 blur-0'
        }`}
      >
        <WorldCanvas />
      </div>

      {/* 世界探索 HUD 覆盖层（专注潜行时静默退隐，零视觉干扰） */}
      <div
        className={`pointer-events-none fixed inset-0 z-20 transition-opacity duration-300 ${
          isInSanctum ? 'opacity-0' : 'opacity-100'
        }`}
      >
        {/* ==================== 桌面端 (>= lg) 四角沉浸布局 ==================== */}
        <div className="fixed left-5 top-5 hidden flex-wrap items-center gap-2 lg:flex">
          <ResourcePill />

          {/* 零摩擦双入口：一键盲开专注（无需选目标） + 3 秒补录航程 */}
          <div className="pointer-events-auto inline-flex items-center overflow-hidden rounded-2xl border border-[#38BDF8]/40 bg-[#0D1A2E]/88 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.52)]">
            <button
              type="button"
              onClick={() => startBlindFocusSession()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#E0F2FE] transition hover:bg-[#38BDF8]/22 hover:text-white"
              title="一键盲开自由专注（不用提前选城邦或任务，先干 5 分钟试试，结束时可多选归档；桌面端也可随时按 Alt+Shift+F）"
            >
              <Zap className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>闪电专注</span>
            </button>
            <span className="h-4 w-px bg-[#38BDF8]/25" />
            <button
              type="button"
              onClick={() => {
                setRetroInitialDraft(null);
                setRetroModalOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-2.5 text-xs font-medium text-[#FDE68A] transition hover:bg-[#F59E0B]/18 hover:text-white"
              title="事后补录刚刚忘了计时的专注（支持多选归档多个任务，桌面端快捷键 Alt+Shift+L）"
            >
              <Feather className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span>补录</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setBountyOverviewOpen(true)}
            className={`pointer-events-auto relative inline-flex items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.52)] transition ${
              scheduleStats.urgentCount > 0
                ? 'border-red-400/50 bg-red-950/65 text-red-100 hover:border-red-400 hover:bg-red-900/75'
                : scheduleStats.rolledOverCount > 0
                  ? 'border-fuchsia-400/55 bg-fuchsia-950/65 text-fuchsia-100 hover:border-fuchsia-300'
                  : 'border-[#F4EFE6]/16 bg-[#0F1729]/78 text-[#F4EFE6]/90 hover:border-[#38BDF8]/45 hover:bg-[#16233E]/90 hover:text-white'
            }`}
            title="打开星历日程总览（查看今日排期、城邦/灯塔/奇观探索与赏金任务）"
            aria-label="打开星历日程总览"
          >
            {scheduleStats.urgentCount > 0 ? (
              <AlertTriangle className="h-4 w-4 text-red-400" />
            ) : (
              <CalendarDays className="h-4 w-4 text-[#38BDF8]" />
            )}
            <span>日程总览</span>
            {scheduleStats.urgentCount > 0 ? (
              <span className="rounded-full bg-red-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white shadow-[0_0_10px_rgba(239,68,68,0.8)]">
                紧急 {scheduleStats.urgentCount}
              </span>
            ) : scheduleStats.rolledOverCount > 0 ? (
              <span className="rounded-full bg-fuchsia-500/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                顺延 {scheduleStats.rolledOverCount}
              </span>
            ) : scheduleStats.todayCount > 0 ? (
              <span className="rounded-full bg-[#38BDF8]/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#BAE6FD]">
                今日 {scheduleStats.todayCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => openResidentDialogue()}
            className="pointer-events-auto relative inline-flex items-center gap-1.5 rounded-2xl border border-[#F59E0B]/35 bg-[#12192E]/84 px-3.5 py-2.5 text-xs font-medium text-[#FEF3C7] backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.52)] transition hover:border-[#F59E0B]/70 hover:bg-[#1D243C]/92 hover:text-white"
            title="打开居民伴读对话（每日早报 / 辅助提灯塔 / 水课划重点 / 一句话排期 / 顺延拆小 / AI 提醒管理 / Obsidian 笔记上下文）"
            aria-label="打开居民伴读对话"
          >
            <MessageSquareHeart className="h-4 w-4 text-[#F59E0B]" />
            <span>伴读对话</span>
            {!hasTodayBriefing && (
              <span className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_8px_#F59E0B]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="pointer-events-auto relative inline-flex items-center gap-1.5 rounded-2xl border border-[#F4EFE6]/16 bg-[#0F1729]/78 px-3.5 py-2.5 text-xs font-medium text-[#F4EFE6]/90 backdrop-blur-xl shadow-[0_8px_32px_rgba(0,0,0,0.52)] transition hover:border-[#38BDF8]/45 hover:bg-[#16233E]/90 hover:text-white"
            title="打开设置（科目与章节 / 习惯设置 / AI笔记 / 智能提醒 / 账号云同步 / 防干扰与权限）"
            aria-label="打开设置"
          >
            <Settings className="h-4 w-4 text-[#38BDF8]" />
            <span>设置</span>
            <span
              className={`h-2 w-2 rounded-full ${
                session ? 'bg-emerald-400 shadow-[0_0_8px_#34D399]' : 'bg-[#F59E0B]'
              }`}
            />
          </button>
        </div>

        {/* 桌面端顶部居中世界层级标题与导航 */}
        <div className="fixed left-1/2 top-5 hidden -translate-x-1/2 lg:block">
          <WorldTitleHeader />
        </div>

        {/* 桌面端右上每日习惯卡片 */}
        <div className="fixed right-5 top-5 hidden lg:block">
          <DailyHabitsCard />
        </div>

        {/* 桌面端右中：古铜夹羊皮纸探索记录板 */}
        <div className="fixed right-5 top-[178px] hidden lg:block">
          <ParchmentClipboard />
        </div>

        {/* Homeland 专属左侧动态习惯代谢引擎（桌面显示固定面板 + 全局盲盒弹窗） */}
        <HabitEnginePanel />

        {/* ==================== 移动端 (< lg，兼容竖屏与横屏) 零堆叠清爽布局 ==================== */}
        <div className="fixed inset-x-2.5 top-2 z-20 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between lg:hidden">
          {/* 竖屏第 1 行 / 横屏左侧：紧凑资源胶囊 + 统一设置按钮 */}
          <div className="flex items-center justify-between gap-1.5 sm:shrink-0">
            <ResourcePill />

            {/* 竖屏右侧统一「设置」按钮 */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="pointer-events-auto relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#F4EFE6]/16 bg-[#0F1729]/84 px-3 text-xs font-medium text-[#F4EFE6] backdrop-blur-xl shadow-md active:scale-95 sm:hidden"
              aria-label="打开设置"
            >
              <Settings className="h-4 w-4 text-[#38BDF8]" />
              <span>设置</span>
              <span
                className={`h-2 w-2 rounded-full ${
                  session ? 'bg-emerald-400' : 'bg-[#F59E0B]'
                }`}
              />
            </button>
          </div>

          {/* 竖屏第 2 行 / 横屏居中：单行可滑世界层级切换条 */}
          <div className="min-w-0 sm:flex-1 sm:max-w-[460px]">
            <MobileWorldNavBar />
          </div>

          {/* 横屏最右侧统一「设置」按钮 */}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="pointer-events-auto relative hidden h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#F4EFE6]/16 bg-[#0F1729]/84 px-3 text-xs font-medium text-[#F4EFE6] backdrop-blur-xl shadow-md active:scale-95 sm:inline-flex"
            aria-label="打开设置"
          >
            <Settings className="h-4 w-4 text-[#38BDF8]" />
            <span>设置</span>
            <span
              className={`h-2 w-2 rounded-full ${
                session ? 'bg-emerald-400' : 'bg-[#F59E0B]'
              }`}
            />
          </button>
        </div>

        {/* 移动端右侧极简悬浮胶囊：仅常驻「盲开、日程、伴读」三项核心入口，其余工具美观折叠收纳进「更多」 */}
        {mobileMoreOpen && (
          <button
            type="button"
            aria-label="收起更多工具"
            onClick={() => setMobileMoreOpen(false)}
            className="pointer-events-auto fixed inset-0 z-19 bg-transparent lg:hidden"
          />
        )}
        <div className="pointer-events-auto fixed right-2.5 top-[98px] z-20 flex flex-col items-stretch gap-2 sm:top-[56px] lg:hidden">
          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              setMobileDrawer(null);
              startBlindFocusSession();
            }}
            className="relative inline-flex w-full items-center gap-1.5 rounded-2xl border border-[#38BDF8]/55 bg-[#0C1C33]/92 px-3 py-2 text-[11px] font-bold text-[#E0F2FE] backdrop-blur-xl shadow-lg transition active:scale-95"
          >
            <Zap className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
            <span>盲开</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              setMobileDrawer(null);
              setBountyOverviewOpen(true);
            }}
            className={`relative inline-flex w-full items-center gap-1.5 rounded-2xl border px-3 py-2 text-[11px] font-semibold backdrop-blur-xl shadow-lg transition active:scale-95 ${
              scheduleStats.urgentCount > 0
                ? 'border-red-400/60 bg-red-950/85 text-red-100'
                : scheduleStats.rolledOverCount > 0
                  ? 'border-fuchsia-400/60 bg-fuchsia-950/85 text-fuchsia-100'
                  : 'border-[#F4EFE6]/18 bg-[#0F1729]/84 text-[#F4EFE6]/90'
            }`}
          >
            {scheduleStats.urgentCount > 0 ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
            ) : (
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
            )}
            <span>日程</span>
            {scheduleStats.urgentCount > 0 ? (
              <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-white">
                {scheduleStats.urgentCount}
              </span>
            ) : scheduleStats.rolledOverCount > 0 ? (
              <span className="ml-auto rounded-full bg-fuchsia-500 px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-white">
                {scheduleStats.rolledOverCount}
              </span>
            ) : scheduleStats.todayCount > 0 ? (
              <span className="ml-auto rounded-full bg-[#38BDF8]/25 px-1.5 py-0.2 font-mono text-[9.5px] text-[#BAE6FD]">
                {scheduleStats.todayCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              setMobileDrawer(null);
              openResidentDialogue();
            }}
            className="relative inline-flex w-full items-center gap-1.5 rounded-2xl border border-[#F59E0B]/45 bg-[#12192E]/88 px-3 py-2 text-[11px] font-semibold text-[#FEF3C7] backdrop-blur-xl shadow-lg transition active:scale-95"
          >
            <MessageSquareHeart className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
            <span>伴读</span>
            {!hasTodayBriefing && (
              <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[#F59E0B] shadow-[0_0_6px_#F59E0B]" />
            )}
          </button>

          {/* 折叠收纳按钮：与上方按键保持完全一致的宽度、字号与图标对齐 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMobileMoreOpen((v) => !v)}
              aria-expanded={mobileMoreOpen}
              className={`relative inline-flex w-full items-center gap-1.5 rounded-2xl border px-3 py-2 text-[11px] font-semibold backdrop-blur-xl shadow-lg transition active:scale-95 ${
                mobileMoreOpen
                  ? 'border-[#38BDF8]/55 bg-[#11203B]/95 text-[#E0F2FE]'
                  : 'border-[#F4EFE6]/18 bg-[#0F1729]/84 text-[#F4EFE6]/90'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
              <span>{mobileMoreOpen ? '收起' : '更多'}</span>
              <span className="ml-auto inline-flex items-center gap-1">
                {!mobileMoreOpen && (fleetStatus === 'returned' || hasActiveSelection) && (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      fleetStatus === 'returned'
                        ? 'bg-[#F59E0B] shadow-[0_0_6px_#F59E0B]'
                        : 'bg-[#38BDF8] shadow-[0_0_6px_#38BDF8]'
                    }`}
                  />
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[#94A3B8] transition-transform duration-200 ${
                    mobileMoreOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {mobileMoreOpen && (
              <div className="absolute right-0 top-full mt-1.5 flex min-w-full flex-col gap-1.5 rounded-2xl border border-[#F4EFE6]/16 bg-[#0A1120]/94 p-1.5 shadow-[0_16px_44px_rgba(0,0,0,0.75)] backdrop-blur-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setMobileDrawer(null);
                    setRetroInitialDraft(null);
                    setRetroModalOpen(true);
                  }}
                  className="inline-flex w-full items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#F59E0B]/30 bg-[#1B1710]/85 px-3 py-2 text-[11px] font-semibold text-[#FDE68A] transition active:scale-95"
                >
                  <Feather className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span>补录航程</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setMobileDrawer((prev) => (prev === 'habits' ? null : 'habits'));
                  }}
                  className={`inline-flex w-full items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-[11px] font-semibold transition active:scale-95 ${
                    mobileDrawer === 'habits'
                      ? 'border-[#38BDF8]/55 bg-[#38BDF8]/25 text-white'
                      : 'border-[#F4EFE6]/12 bg-[#10192E]/85 text-[#E2E8F0]'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                  <span>每日习惯</span>
                  {fleetStatus === 'returned' && (
                    <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[#F59E0B] shadow-[0_0_6px_#F59E0B]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setMobileDrawer((prev) => (prev === 'clipboard' ? null : 'clipboard'));
                  }}
                  className={`inline-flex w-full items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-[11px] font-semibold transition active:scale-95 ${
                    mobileDrawer === 'clipboard'
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/25 text-[#FEF3C7]'
                      : 'border-[#F4EFE6]/12 bg-[#10192E]/85 text-[#E2E8F0]'
                  }`}
                >
                  <ScrollText className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span>记录板</span>
                  {hasActiveSelection && (
                    <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-[#38BDF8] shadow-[0_0_6px_#38BDF8]" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 移动端底部滑出抽屉（点击外部蒙层即可一键关闭） */}
        {mobileDrawer && (
          <div className="pointer-events-auto fixed inset-0 z-30 flex flex-col justify-end lg:hidden">
            <button
              type="button"
              aria-label="关闭抽屉"
              onClick={() => setMobileDrawer(null)}
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
            />
            <div className="relative z-10 mx-auto mb-2 w-full max-w-lg px-2">
              {mobileDrawer === 'clipboard' ? (
                <ParchmentClipboard
                  mobileSheet
                  onClose={() => setMobileDrawer(null)}
                />
              ) : (
                <div className="max-h-[76vh] overflow-y-auto rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1222]/96 p-3.5 shadow-[0_20px_60px_rgba(0,0,0,0.8)]">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-xs font-bold text-[#F4EFE6]">
                      每日习惯 & 代谢引擎
                    </span>
                    <button
                      type="button"
                      onClick={() => setMobileDrawer(null)}
                      aria-label="关闭习惯面板"
                      className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    <DailyHabitsCard fullWidth />
                    {worldView.kind === 'homeland' && <HabitEnginePanel inline />}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 主城经典 RTS 框选与居民指挥条 */}
        <HomelandRtsBar />

        {/* 底部居中：上下文动作栏 / Homeland 无限模块化沙盒建造栏 */}
        <div className="fixed inset-x-2 bottom-2.5 z-20 flex justify-center lg:inset-x-auto lg:bottom-5 lg:left-1/2 lg:-translate-x-1/2">
          <ModularBuildDock />
        </div>
      </div>

      {/* 统一「设置」弹窗（科目与赏金 / 习惯事件 / 账号云同步 / 防干扰与权限） */}
      <SettingsModal
        session={session}
        onPreviewBreathingGuard={() => setPreviewBreathingOpen(true)}
      />

      {/* 全局作业赏金总览弹窗（按紧急日期排序） */}
      <BountyOverviewModal
        open={bountyOverviewOpen}
        onClose={() => setBountyOverviewOpen(false)}
      />

      {/* 主城功能建筑交互面板（博物院/观象台/炼金温室/时光邮局/荣光纪念厅/悬赏公会/蓝图藏经阁） */}
      <HomelandBuildingModal />

      {/* 居民 AI 伴读对话抽屉（支持零 API 本地模式 + OpenAI 兼容模型 + Obsidian 笔记上下文） */}
      <ResidentDialogueDrawer />

      {/* 水课代听迷你悬浮胶囊（关闭抽屉或切入专注界面时保持后台代听状态可见） */}
      <LectureFloatingPill />

      {/* 手机智能提醒管理中心（支持手动 + AI 自动增删改，同步至 Android 原生系统通知推送） */}
      <SmartRemindersModal />

      {/* 每日 24:00 后首次打开弹出的星露谷风一日结算手账 */}
      {!isInSanctum && <DailySummaryModal />}

      {/* Web 预览态 10 秒呼吸减速带全屏半透明遮罩 */}
      {previewBreathingOpen && (
        <BreathingGuardOverlay
          anchorTitle={focusAnchorTitle || 'CSAPP Cache Lab · 矩阵分块优化'}
          targetLabel="哔哩哔哩 - 推荐视频"
          onClose={() => setPreviewBreathingOpen(false)}
        />
      )}

      {/* 暖灯小馆存粮耗尽醒目提醒横幅（一键直达主城暖灯小馆补货） */}
      {!isInSanctum && tavernEmptyBanner && (
        <div className="pointer-events-auto fixed left-1/2 top-[76px] z-30 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-rose-400/55 bg-gradient-to-r from-[#28131E]/96 to-[#141628]/96 px-4 py-2.5 text-xs text-rose-100 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.72)]">
          <span className="font-bold text-rose-200">{tavernEmptyBanner.title}</span>
          <span className="text-[11px] text-rose-100/85">{tavernEmptyBanner.body}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTavernEmptyBanner(null);
                void clearDesktopTavernEmptyAlert();
                enterHomeland();
                const tavern = buildings.find(
                  (b) => !b.isDeleted && b.locationId === 'homeland' && b.moduleCode === 'wonder_tavern',
                );
                if (tavern) {
                  openFunctionalBuilding(tavern.id);
                }
              }}
              className="rounded-xl bg-[#F59E0B] px-2.5 py-1 text-[11px] font-bold text-[#1A120B] transition hover:brightness-110"
            >
              前往小馆补货
            </button>
            <button
              type="button"
              onClick={() => {
                setTavernEmptyBanner(null);
                void clearDesktopTavernEmptyAlert();
              }}
              aria-label="关闭小馆耗尽提醒"
              className="rounded-lg p-1 text-rose-200/70 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 桌面端无感捕获待认领横幅（主界面内兜底展示，避免错过角落胶囊） */}
      {!isInSanctum && pendingCaptures.length > 0 && (() => {
        const latest = pendingCaptures[pendingCaptures.length - 1]!;
        return (
          <div className="pointer-events-auto fixed left-1/2 top-[76px] z-30 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#F59E0B]/45 bg-[#10182B]/95 px-4 py-2.5 text-xs text-[#FEF3C7] backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.72)]">
            <Sparkles className="h-4 w-4 shrink-0 text-[#F59E0B]" />
            <span>
              无感捕获：刚才在 <strong>{latest.appLabel}</strong> 投入了{' '}
              <strong>{latest.durationMinutes} 分钟</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const summary = recordRetroFocusLog({
                    durationMinutes: latest.durationMinutes,
                    attributions: [],
                    source: 'auto_capture',
                    appName: latest.appLabel,
                  });
                  setPendingCaptures((prev) => prev.filter((item) => item.id !== latest.id));
                  void dismissAutoCaptureSuggestionInNative(latest.id);
                  if (summary) {
                    window.dispatchEvent(
                      new CustomEvent<FocusSettlementSummary>('terra:show-focus-summary', {
                        detail: summary,
                      }),
                    );
                  }
                }}
                className="rounded-xl bg-[#F59E0B] px-2.5 py-1 text-[11px] font-bold text-[#1A120B] transition hover:brightness-110"
              >
                一键收进 Terra
              </button>
              <button
                type="button"
                onClick={() => {
                  setRetroInitialDraft({
                    durationMinutes: latest.durationMinutes,
                    source: 'auto_capture',
                    appName: latest.appLabel,
                    suggestionId: latest.id,
                  });
                  setRetroModalOpen(true);
                }}
                className="rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-2.5 py-1 text-[11px] font-semibold text-[#BAE6FD] transition hover:bg-[#38BDF8]/25"
              >
                多选归属
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingCaptures((prev) => prev.filter((item) => item.id !== latest.id));
                  void dismissAutoCaptureSuggestionInNative(latest.id);
                }}
                aria-label="忽略此次无感捕获"
                className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* 事后补录航程弹窗（3 秒补记刚刚忘了计时的专注，支持一次多选归属） */}
      <RetroFocusModal
        open={retroModalOpen}
        initialDraft={retroInitialDraft}
        onClose={() => {
          setRetroModalOpen(false);
          setRetroInitialDraft(null);
        }}
        onLogged={(summary, suggestionId) => {
          if (suggestionId) {
            setPendingCaptures((prev) => prev.filter((item) => item.id !== suggestionId));
            void dismissAutoCaptureSuggestionInNative(suggestionId);
          }
          window.dispatchEvent(
            new CustomEvent<FocusSettlementSummary>('terra:show-focus-summary', {
              detail: summary,
            }),
          );
        }}
      />

      {/* 沉浸潜行专注模式（Focus Sanctum）与赏金盲盒开箱仪式 */}
      <FocusSanctum />
    </main>
  );
}

export default App;
