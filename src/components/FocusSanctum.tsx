import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CalendarDays,
  Castle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Gift,
  Hammer,
  Heart,
  History,
  Layers,
  Lightbulb,
  ListTodo,
  MessageCircle,
  Minimize2,
  Moon,
  ScrollText,
  Shield,
  Ship,
  Sparkles,
  Star,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import {
  canAffordCost,
  computeCompanionFocusGrowth,
  formatResourceCostShort,
  getBlueprintDef,
  getCitizenAffinityInfo,
  getCitizenLevelInfo,
  getCitizenOutfitMeta,
  isCitizenContent,
  isGrandProjectAwaitingFunding,
} from '@/db/buildingCatalog';
import {
  isDesktopTauriRuntime,
  shrinkMainToMiniCapsule,
} from '@/native/desktopCompanionBridge';
import { setFocusScreenKeepAwake } from '@/native/focusGuardBridge';
import { useWorldStore } from '@/store/useWorldStore';
import {
  computeFocusDurationReward,
  getLocalDateString,
  type FocusAttributionTarget,
  type FocusSettlementSummary,
} from '@/db/mockStore';
import {
  BOUNTY_DIFFICULTY_META,
  getEffectiveBountyKind,
  STUDY_PLAN_SUBKIND_META,
  type WorldNodeType,
} from '@/types/world';
import {
  formatYmdShortLabel,
  getStudyPlanProgress,
  getTaskRolledOverDates,
  isTaskScheduledOnDate,
  isValidBountyRecord,
  sortBountiesByUrgency,
} from '@/utils/bountyUrgency';
import {
  applyCustomTaskOrder,
  getScheduleScopeKey,
  makeBountyTaskKey,
  makeNodeTaskKey,
} from '@/utils/scheduleOrder';
import { FocusAttributionPicker } from './FocusAttributionPicker';

const EMPTY_CITIZENS: readonly never[] = [];
const COMPANION_FOCUS_WHISPERS: readonly string[] = [
  '我在灯塔下安静陪着你，不必着急。',
  '一步一步慢慢推演就好，我帮你看守星火。',
  '专注时的星光特别温柔，继续保持这份节奏吧。',
  '哪怕只是理清一个小念头，也很值得庆祝。',
  '待会儿探索完，我们回主岛喝杯热茶吧。',
];

const TAKEOFF_SECONDS = 5 * 60; // 5 分钟无压起飞缓冲
const RING_RADIUS = 108;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const FOCUS_NODE_TYPE_LABELS: Readonly<Record<WorldNodeType, string>> = {
  beacon: '灯塔',
  city: '城邦',
  wonder: '奇观',
};

function formatFriendlyElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs} 小时 ${String(mins).padStart(2, '0')} 分`;
  }
  if (mins > 0) {
    return `${mins} 分 ${String(secs).padStart(2, '0')} 秒`;
  }
  return `${secs} 秒`;
}

/** 手绘风格城邦赏金盲盒宝箱（闭合 / 开启双态） */
function BountyChestIllustration({ opened }: { readonly opened: boolean }) {
  return (
    <svg viewBox="0 0 140 120" className="mx-auto h-28 w-32 drop-shadow-[0_10px_24px_rgba(245,158,11,0.32)]" aria-hidden="true">
      <defs>
        <radialGradient id="chestLight" cx="50%" cy="45%" r="52%">
          <stop offset="0%" stopColor="#FEF3C7" stopOpacity={opened ? '0.95' : '0.25'} />
          <stop offset="55%" stopColor="#38BDF8" stopOpacity={opened ? '0.45' : '0.08'} />
          <stop offset="100%" stopColor="#0B0F19" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="chestWood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5C4033" />
          <stop offset="100%" stopColor="#2E1E17" />
        </linearGradient>
        <linearGradient id="chestBrass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#78350F" />
        </linearGradient>
      </defs>

      <circle cx="70" cy="56" r="56" fill="url(#chestLight)" />

      {/* 开启时的璀璨星尘光束 */}
      {opened && (
        <g className="animate-terra-chest-burst">
          <polygon points="36,56 70,12 104,56" fill="#FEF3C7" fillOpacity="0.28" />
          <polygon points="48,56 70,18 92,56" fill="#7DD3FC" fillOpacity="0.34" />
          <circle cx="55" cy="30" r="3" fill="#FDE68A" />
          <circle cx="84" cy="26" r="2.5" fill="#7DD3FC" />
          <circle cx="70" cy="20" r="3.6" fill="#FFFFFF" />
        </g>
      )}

      {/* 宝箱箱盖（开启时向后掀开） */}
      <g
        style={{
          transformOrigin: '70px 54px',
          transform: opened ? 'translateY(-14px) rotate(-14deg)' : 'translateY(0px)',
          transition: 'transform 500ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <path
          d="M28,54 C28,34 112,34 112,54 Z"
          fill="url(#chestWood)"
          stroke="#1A120D"
          strokeWidth="2.6"
        />
        <path d="M46,39 V54 M94,39 V54" stroke="url(#chestBrass)" strokeWidth="6" />
        <path d="M28,54 H112" stroke="url(#chestBrass)" strokeWidth="4.5" />
      </g>

      {/* 宝箱主体 */}
      <rect
        x="28"
        y="54"
        width="84"
        height="46"
        rx="6"
        fill="url(#chestWood)"
        stroke="#1A120D"
        strokeWidth="2.6"
      />
      {/* 黄铜包边与黑曜石铆钉 */}
      <rect x="43" y="54" width="6" height="46" fill="url(#chestBrass)" stroke="#1A120D" strokeWidth="1.4" />
      <rect x="91" y="54" width="6" height="46" fill="url(#chestBrass)" stroke="#1A120D" strokeWidth="1.4" />
      <rect x="28" y="54" width="84" height="7" fill="url(#chestBrass)" stroke="#1A120D" strokeWidth="1.5" />
      {/* 中央符文锁扣 */}
      <rect x="61" y="51" width="18" height="20" rx="4" fill="url(#chestBrass)" stroke="#1A120D" strokeWidth="2" />
      <circle cx="70" cy="61" r="3.5" fill={opened ? '#38BDF8' : '#1E293B'} />
    </svg>
  );
}

/**
 * 【沉浸潜行专注模式 · FocusSanctum】
 *
 * 1. 复杂开放世界地图退居幕后并高斯模糊，中央呈现极度克制的深色专注画布；
 * 2. 5 分钟无压起飞呼吸微光进度环（默认隐藏精确秒数，满 5 分钟边缘微光提示自由巡航）；
 * 3. 底部双认知工具：杂念黑洞（全局 Cmd/Ctrl + K 一键唤起，回车触发护盾涟漪）& 顿悟碎片记录器；
 * 4. 结算仪式：确认问题解决后退出专注、主地图播放灯塔点亮与迷雾退散；若为城市作业赏金则触发盲盒开箱仪式。
 */
export function FocusSanctum() {
  const focusSession = useWorldStore((s) => s.focusSession);
  const habitState = useWorldStore((s) => s.habitState);
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const studyCompanionId = useWorldStore((s) => s.studyCompanionId ?? null);
  const tickFocusSession = useWorldStore((s) => s.tickFocusSession);
  const captureFocusBrainDump = useWorldStore((s) => s.captureFocusBrainDump);
  const captureFocusAhaNote = useWorldStore((s) => s.captureFocusAhaNote);
  const settleFocusSession = useWorldStore((s) => s.settleFocusSession);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);
  const bounties = useWorldStore((s) => s.bounties);
  const scheduleTaskOrder = useWorldStore((s) => s.scheduleTaskOrder);
  const toggleStudyPlanSubtask = useWorldStore((s) => s.toggleStudyPlanSubtask);
  const toggleCustomBountySubtask = useWorldStore((s) => s.toggleCustomBountySubtask);

  const studyCompanion = studyCompanionId
    ? citizens.find((c) => c.id === studyCompanionId) ?? null
    : null;
  const [companionWhisperIdx, setCompanionWhisperIdx] = useState(0);

  const brainDumpInputRef = useRef<HTMLInputElement | null>(null);
  const ahaInputRef = useRef<HTMLInputElement | null>(null);

  const [brainDumpText, setBrainDumpText] = useState('');
  const [ahaText, setAhaText] = useState('');
  const [showElapsedHint, setShowElapsedHint] = useState(false);
  const [shieldRipples, setShieldRipples] = useState<readonly number[]>([]);
  const [whisperBanner, setWhisperBanner] = useState<string | null>(null);
  const [activeToolHighlight, setActiveToolHighlight] = useState<'none' | 'dump' | 'aha'>('none');
  const [mobileViewport, setMobileViewport] = useState<{
    readonly top: number;
    readonly height: number;
    readonly keyboardOpen: boolean;
  } | null>(null);

  // 结算弹窗状态：确认弹窗 -> 赏金盲盒开箱 -> 主地图回报横幅
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showTaskSheet, setShowTaskSheet] = useState(false);
  const [taskSheetTab, setTaskSheetTab] = useState<'today' | 'all'>('today');
  const [selectedAttributions, setSelectedAttributions] = useState<
    readonly FocusAttributionTarget[]
  >([]);
  const [showExtraAttributions, setShowExtraAttributions] = useState(false);
  const [bountyChestSummary, setBountyChestSummary] = useState<FocusSettlementSummary | null>(null);
  const [chestOpened, setChestOpened] = useState(false);
  const [postExitToast, setPostExitToast] = useState<FocusSettlementSummary | null>(null);
  const [grandProjectInvestMsg, setGrandProjectInvestMsg] = useState<string | null>(null);

  const buildings = useWorldStore((s) => s.buildings);
  const resources = useWorldStore((s) => s.habitState.resources);
  const fundGrandProjectNextStage = useWorldStore((s) => s.fundGrandProjectNextStage);
  const awaitingGrandProject = buildings.find((b) => isGrandProjectAwaitingFunding(b)) ?? null;
  const awaitingGrandDef = awaitingGrandProject
    ? getBlueprintDef(awaitingGrandProject.moduleCode)
    : undefined;
  const awaitingStageIdx = awaitingGrandProject?.projectStage ?? 0;
  const awaitingStageDef = awaitingGrandDef?.grandProjectStages?.[awaitingStageIdx] ?? null;
  const canFundAwaitingGrand =
    Boolean(awaitingGrandProject && awaitingStageDef) &&
    canAffordCost(resources, awaitingStageDef!.cost);

  const isActive =
    focusSession.phase === 'takeoff' || focusSession.phase === 'cruise';
  const isCruise = focusSession.phase === 'cruise';
  const isBlindMode =
    Boolean(focusSession.isBlindMode) ||
    (!focusSession.nodeId && !focusSession.bountyId && !focusSession.habitId);
  const isBountyMode = focusSession.bountyId !== null;
  const isHabitMode = Boolean(focusSession.habitId) && !focusSession.nodeId;
  const isNoNodeMode = !focusSession.nodeId;
  const isDesktopNative = isDesktopTauriRuntime();

  // 专注期任务速览数据（同步最新动态顺延与拖拽顺序，不中断专注计时）
  const focusTaskOverview = useMemo(() => {
    const todayYmd = getLocalDateString();
    const activeContinents = continents.filter((c) => !c.isDeleted);
    const activeContinentIds = new Set(activeContinents.map((c) => c.id));
    const continentNameMap = new Map(activeContinents.map((c) => [c.id, c.name]));
    const activeNodes = nodes.filter(
      (n) => !n.isDeleted && activeContinentIds.has(n.continentId),
    );
    const activeNodeIds = new Set(activeNodes.map((n) => n.id));
    const activeChapterIds = new Set(
      chapters
        .filter((ch) => !ch.isDeleted && activeContinentIds.has(ch.continentId))
        .map((ch) => ch.id),
    );
    const validActiveBounties = bounties.filter(
      (b) =>
        b.status === 'active' &&
        isValidBountyRecord(b, activeContinentIds, activeNodeIds, activeChapterIds),
    );
    const sortedActiveBounties = sortBountiesByUrgency(validActiveBounties);

    const todayNodes = activeNodes.filter(
      (n) =>
        n.status !== 'lit' &&
        isTaskScheduledOnDate(n.scheduledDates, false, todayYmd, todayYmd),
    );
    const todayBounties = sortedActiveBounties.filter((entry) =>
      isTaskScheduledOnDate(entry.bounty.scheduledDates, false, todayYmd, todayYmd),
    );
    const scheduledAllNodes = activeNodes.filter(
      (n) => n.status !== 'lit' && Boolean(n.scheduledDates && n.scheduledDates.length > 0),
    );

    const todayCombined = applyCustomTaskOrder(
      [
        ...todayNodes.map((node) => ({
          key: makeNodeTaskKey(node.id),
          kind: 'node' as const,
          node,
        })),
        ...todayBounties.map((entry) => ({
          key: makeBountyTaskKey(entry.bounty.id),
          kind: 'bounty' as const,
          entry,
        })),
      ],
      scheduleTaskOrder?.[getScheduleScopeKey('day', todayYmd)],
    );

    const allCombined = applyCustomTaskOrder(
      [
        ...scheduledAllNodes.map((node) => ({
          key: makeNodeTaskKey(node.id),
          kind: 'node' as const,
          node,
        })),
        ...sortedActiveBounties.map((entry) => ({
          key: makeBountyTaskKey(entry.bounty.id),
          kind: 'bounty' as const,
          entry,
        })),
      ],
      scheduleTaskOrder?.[getScheduleScopeKey('all', todayYmd)],
    );

    const currentBounty = focusSession.bountyId
      ? bounties.find((b) => b.id === focusSession.bountyId && !b.isDeleted) ?? null
      : null;
    const currentNode = focusSession.nodeId
      ? activeNodes.find((n) => n.id === focusSession.nodeId) ?? null
      : null;

    return {
      todayYmd,
      activeNodes,
      continentNameMap,
      todayCombined,
      allCombined,
      currentBounty,
      currentNode,
    };
  }, [
    continents,
    chapters,
    nodes,
    bounties,
    scheduleTaskOrder,
    focusSession.bountyId,
    focusSession.nodeId,
  ]);

  // 监听来自迷你悬浮胶囊 / 全局快捷键的「打开结算确认框」指令
  useEffect(() => {
    const handleOpenSettle = () => {
      if (!isActive) return;
      tickFocusSession();
      setSelectedAttributions([]);
      setShowExtraAttributions(false);
      setShowConfirmModal(true);
    };
    const handleShowExternalSummary = (ev: Event) => {
      const detail = (ev as CustomEvent<FocusSettlementSummary>).detail;
      if (detail) {
        setPostExitToast(detail);
      }
    };
    window.addEventListener('terra:open-focus-settle', handleOpenSettle);
    window.addEventListener('terra:show-focus-summary', handleShowExternalSummary);
    return () => {
      window.removeEventListener('terra:open-focus-settle', handleOpenSettle);
      window.removeEventListener('terra:show-focus-summary', handleShowExternalSummary);
    };
  }, [isActive, tickFocusSession]);

  // 专注计时推进 + 息屏/切后台唤醒瞬间按墙钟时间戳补齐时长
  useEffect(() => {
    if (!isActive) {
      return;
    }
    const syncElapsedNow = () => {
      tickFocusSession();
    };
    syncElapsedNow();
    const timer = window.setInterval(syncElapsedNow, 1000);
    const handleVisibility = () => {
      if (!document.hidden) {
        syncElapsedNow();
        void setFocusScreenKeepAwake(true);
      }
    };
    const handleResume = () => {
      syncElapsedNow();
      void setFocusScreenKeepAwake(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('terra:android-resume', handleResume);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pageshow', handleResume);
      window.removeEventListener('terra:android-resume', handleResume);
    };
  }, [isActive, tickFocusSession]);

  // 专注期间保持屏幕常亮（Android FLAG_KEEP_SCREEN_ON + Web/Windows Screen Wake Lock），退出或卸载时自动释放
  useEffect(() => {
    if (!isActive) {
      void setFocusScreenKeepAwake(false);
      return;
    }
    void setFocusScreenKeepAwake(true);
    return () => {
      void setFocusScreenKeepAwake(false);
    };
  }, [isActive]);

  // 移动端软键盘自适应：实时监听 visualViewport 可视区域，防止输入杂念/顿悟时输入框被键盘遮挡
  useEffect(() => {
    if (!isActive || typeof window === 'undefined') {
      setMobileViewport(null);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;

    const updateViewport = () => {
      const isNarrow = window.innerWidth < 640;
      if (!isNarrow) {
        setMobileViewport(null);
        return;
      }
      const keyboardOpen = window.innerHeight - vv.height > 110;
      if (!keyboardOpen) {
        setMobileViewport(null);
        return;
      }
      setMobileViewport({
        top: Math.max(0, Math.round(vv.offsetTop)),
        height: Math.max(260, Math.round(vv.height)),
        keyboardOpen: true,
      });
    };

    updateViewport();
    vv.addEventListener('resize', updateViewport);
    vv.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      vv.removeEventListener('resize', updateViewport);
      vv.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [isActive]);

  // 全局快捷键：Cmd/Ctrl + K 一键唤起杂念黑洞，Cmd/Ctrl + J 唤起顿悟碎片
  useEffect(() => {
    if (!isActive) {
      return;
    }
    const handleKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.metaKey || ev.ctrlKey;
      if (mod && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setShowConfirmModal(false);
        setActiveToolHighlight('dump');
        brainDumpInputRef.current?.focus();
      } else if (mod && ev.key.toLowerCase() === 'j') {
        ev.preventDefault();
        setShowConfirmModal(false);
        setActiveToolHighlight('aha');
        ahaInputRef.current?.focus();
      } else if (ev.key === 'Escape' && showTaskSheet) {
        setShowTaskSheet(false);
      } else if (ev.key === 'Escape' && showConfirmModal) {
        setShowConfirmModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, showConfirmModal, showTaskSheet]);

  // 退出后的轻量收获提示（深度专注展示 8.5 秒，普通展示 5.5 秒后自动淡出）
  useEffect(() => {
    if (!postExitToast) {
      return;
    }
    const timer = window.setTimeout(
      () => {
        setPostExitToast(null);
      },
      postExitToast.durationQualified ? 8500 : 5500,
    );
    return () => window.clearTimeout(timer);
  }, [postExitToast]);

  const showWhisper = (msg: string) => {
    setWhisperBanner(msg);
    window.setTimeout(() => {
      setWhisperBanner((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  const handleSubmitBrainDump = (e: React.FormEvent) => {
    e.preventDefault();
    const text = brainDumpText.trim();
    if (!text) {
      return;
    }
    captureFocusBrainDump(text);
    setBrainDumpText('');

    // 触发柔和的护盾涟漪动画
    const rippleId = Date.now() + Math.random();
    setShieldRipples((prev) => [...prev, rippleId]);
    window.setTimeout(() => {
      setShieldRipples((prev) => prev.filter((id) => id !== rippleId));
    }, 1200);

    showWhisper(
      isNoNodeMode
        ? '元认知格挡 +1 · 杂念已封存至黑洞，结算将化作黑曜石'
        : '元认知格挡 +1 · 杂念已封存至黑洞，结算将化作塔下黑曜石',
    );
  };

  const handleSubmitAha = (e: React.FormEvent) => {
    e.preventDefault();
    const text = ahaText.trim();
    if (!text) {
      return;
    }
    captureFocusAhaNote(text);
    setAhaText('');
    showWhisper(
      isNoNodeMode
        ? '顿悟碎片已沉淀 · 结算将转化为灵感星尘与顿悟碎片'
        : '顿悟碎片已沉淀 · 结算将在塔周生长出微缩建筑',
    );
  };

  const handleSettle = (resolved: boolean) => {
    const summary = settleFocusSession(resolved, selectedAttributions);
    setShowConfirmModal(false);
    setShowTaskSheet(false);
    setSelectedAttributions([]);
    setShowExtraAttributions(false);
    setShowElapsedHint(false);
    setBrainDumpText('');
    setAhaText('');

    if (!summary) {
      return;
    }

    if (resolved && summary.bountyId) {
      setBountyChestSummary(summary);
      setChestOpened(false);
    } else {
      setPostExitToast(summary);
    }
  };

  // ==========================================================================
  // 退出后：城市作业赏金盲盒宝箱开箱仪式弹窗
  // ==========================================================================
  if (!isActive && bountyChestSummary) {
    return (
      <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#050812]/80 p-4 backdrop-blur-xl">
        <div className="relative w-full max-w-md rounded-3xl border border-[#F59E0B]/35 bg-gradient-to-b from-[#151C2E] to-[#0B0F19] p-6 text-center text-[#F4EFE6] shadow-[0_24px_80px_rgba(0,0,0,0.78)]">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-3 py-1 text-[11px] font-medium text-[#FDE68A]">
            <Gift className="h-3.5 w-3.5" />
            <span>城市作业赏金达成 · 城邦盲盒宝箱</span>
          </div>

          <div className="my-5">
            <BountyChestIllustration opened={chestOpened} />
          </div>

          {!chestOpened ? (
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-semibold tracking-wide text-[#F4EFE6]">
                  城邦铸造了你的战地防线
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#F4EFE6]/65">
                  点击开启城邦盲盒宝箱，领取同源基建资源与稀有模块化建筑蓝图。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChestOpened(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-6 py-2.5 text-xs font-semibold text-[#1A120B] shadow-[0_0_28px_rgba(245,158,11,0.45)] transition hover:brightness-110"
              >
                <Sparkles className="h-4 w-4" />
                <span>开启城邦盲盒宝箱</span>
              </button>
            </div>
          ) : (
            <div className="animate-terra-chest-burst space-y-4">
              <h3 className="text-lg font-semibold text-[#FEF3C7]">
                战利品已收入开拓者行囊
              </h3>

              {/* 资源掉落清单 */}
              {bountyChestSummary.durationQualified && bountyChestSummary.flowTierLabel && (
                <div className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/12 px-3 py-1 text-[11px] text-[#FDE68A]">
                  <Sparkles className="h-3 w-3 text-[#F59E0B]" />
                  <span>
                    连续专注 {Math.max(30, Math.round(bountyChestSummary.elapsedSeconds / 60))} 分钟 ·{' '}
                    {bountyChestSummary.flowTierLabel}
                    {bountyChestSummary.flowMultiplier
                      ? ` (${bountyChestSummary.flowMultiplier.toFixed(2)}x 心流加成)`
                      : ''}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5 rounded-2xl border border-[#F4EFE6]/10 bg-[#F4EFE6]/[0.04] p-3">
                <div>
                  <div className="text-[10px] text-[#F4EFE6]/55">以太结晶</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-[#38BDF8]">
                    +{bountyChestSummary.earnedAether}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#F4EFE6]/55">灵感星尘</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-[#F59E0B]">
                    +{bountyChestSummary.earnedStardust}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#F4EFE6]/55">黑曜石碎块</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-slate-300">
                    +{bountyChestSummary.earnedObsidian}
                  </div>
                </div>
              </div>

              {(bountyChestSummary.earnedInsightShards ?? 0) > 0 && (
                <div className="rounded-xl border border-purple-400/35 bg-purple-500/14 px-3.5 py-2 text-xs text-purple-200">
                  <Sparkles className="mr-1.5 inline h-3.5 w-3.5 text-purple-300" />
                  额外斩获稀世资源：<strong>+{bountyChestSummary.earnedInsightShards} 枚顿悟碎片</strong>
                </div>
              )}

              {(bountyChestSummary.farmlandsRipenedCount ?? 0) > 0 && (
                <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/14 px-3.5 py-2 text-xs text-emerald-200">
                  🌾 专注星光催熟了主岛 <strong>{bountyChestSummary.farmlandsRipenedCount} 块星麦农田</strong>，回主岛即可收割入仓！
                </div>
              )}

              {bountyChestSummary.unlockedBlueprintName && (
                <div className="rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3.5 py-2.5 text-xs text-[#BAE6FD]">
                  <Sparkles className="mr-1.5 inline h-3.5 w-3.5 text-[#38BDF8]" />
                  获得稀有建造图纸：<strong>{bountyChestSummary.unlockedBlueprintName}</strong>
                </div>
              )}

              {bountyChestSummary.companionReport && (
                <div className="flex items-center gap-3 rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-3 text-left">
                  <img
                    src={getCitizenOutfitMeta(bountyChestSummary.companionReport.outfit).avatarPath}
                    alt={bountyChestSummary.companionReport.citizenName}
                    className="h-11 w-11 shrink-0 rounded-xl border border-[#F59E0B]/35 bg-[#070B16] object-contain p-0.5"
                  />
                  <div className="min-w-0 flex-1 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#FEF3C7]">
                      <span>伴读伙伴「{bountyChestSummary.companionReport.citizenName}」</span>
                      <span className="text-[#38BDF8]">
                        +{bountyChestSummary.companionReport.earnedExp} 经验
                      </span>
                      <span className="text-rose-300">
                        +{bountyChestSummary.companionReport.earnedAffinity} 亲密
                      </span>
                      {bountyChestSummary.companionReport.leveledUp && (
                        <span className="rounded-full bg-[#F59E0B] px-1.5 py-0.5 text-[9.5px] font-bold text-[#070B16]">
                          升至 Lv.{bountyChestSummary.companionReport.newLevel}！
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[#FDE68A]/80">
                      “{bountyChestSummary.companionReport.encouragement}”
                    </p>
                  </div>
                </div>
              )}

              {awaitingGrandProject && awaitingStageDef && (
                <div className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3 text-left text-[11px]">
                  <div className="flex items-center justify-between gap-2 font-semibold text-[#E0F2FE]">
                    <span className="flex items-center gap-1.5">
                      <Hammer className="h-3.5 w-3.5 text-[#F59E0B]" />
                      大工程「{awaitingGrandProject.label ?? awaitingGrandDef?.label}」第 {awaitingStageIdx + 1} 阶段待开工
                    </span>
                    <span className="font-mono text-[10px] text-[#FDE68A]">
                      {formatResourceCostShort(awaitingStageDef.cost)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!canFundAwaitingGrand}
                    onClick={() => {
                      const res = fundGrandProjectNextStage(awaitingGrandProject.id);
                      if (res.ok) {
                        setGrandProjectInvestMsg(
                          `已投入本次收获开启「${awaitingStageDef.title}」施工！`,
                        );
                      }
                    }}
                    className="mt-2 w-full rounded-lg bg-[#F59E0B]/25 py-1.5 text-[11px] font-bold text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 transition hover:bg-[#F59E0B]/35 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {canFundAwaitingGrand
                      ? `投入本次收获推进第 ${awaitingStageIdx + 1} 阶段「${awaitingStageDef.title}」`
                      : `材料尚差一点（当前 ${resources.aether}以太·${resources.stardust}星尘·${resources.obsidian}黑曜）`}
                  </button>
                </div>
              )}
              {grandProjectInvestMsg && (
                <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-[11px] font-semibold text-emerald-200">
                  🔨 {grandProjectInvestMsg}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  const doneSummary = bountyChestSummary;
                  setBountyChestSummary(null);
                  setGrandProjectInvestMsg(null);
                  setPostExitToast(doneSummary);
                }}
                className="w-full rounded-xl bg-[#38BDF8]/22 py-2.5 text-xs font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 transition hover:bg-[#38BDF8]/32"
              >
                收下战利品并返回世界地图
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==========================================================================
  // 退出后：主地图上的轻量收获反馈条（不影响观摩灯塔点亮与迷雾退散动画）
  // ==========================================================================
  if (!isActive) {
    if (!postExitToast) {
      return null;
    }
    return (
      <div className="pointer-events-auto fixed bottom-22 left-1/2 z-40 flex max-w-[92vw] -translate-x-1/2 flex-col gap-2 rounded-2xl border border-[#38BDF8]/35 bg-[#0B1120]/94 px-4 py-3 text-xs text-[#F4EFE6] backdrop-blur-xl shadow-[0_12px_40px_rgba(0,0,0,0.65)]">
        <div className="flex items-center gap-3">
          <Sparkles className="h-4 w-4 shrink-0 text-[#38BDF8]" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium">
              {postExitToast.residentGreeting
                ? postExitToast.residentGreeting
                : postExitToast.habitId
                  ? postExitToast.fleetLaunchedNow
                    ? '探索者帆船已启航！24:00 按专注时长与习惯完成率带回奖励'
                    : '已计入今日远航专注时长，返航奖品将更丰厚'
                  : postExitToast.attributedLabels && postExitToast.attributedLabels.length > 0
                    ? `探索已结算并归档至：${postExitToast.attributedLabels.slice(0, 3).join('、')}${postExitToast.attributedLabels.length > 3 ? ` 等 ${postExitToast.attributedLabels.length} 项` : ''}`
                    : postExitToast.resolved
                      ? '探索圆满结算，星光已汇入主城'
                      : postExitToast.durationQualified
                        ? `连续专注 ${Math.max(30, Math.round(postExitToast.elapsedSeconds / 60))} 分钟，心流收获已全额入账`
                        : '已保存全部思考资产，祝你自由休息'}
            </span>
            {postExitToast.durationQualified && postExitToast.flowTierLabel && (
              <span className="rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-2 py-0.5 text-[10px] font-semibold text-[#FDE68A]">
                ✦ {postExitToast.flowTierLabel}
                {postExitToast.flowMultiplier
                  ? ` ${postExitToast.flowMultiplier.toFixed(2)}x`
                  : ''}
              </span>
            )}
            <span className="text-[11px] text-[#38BDF8]">+{postExitToast.earnedAether} 以太</span>
            <span className="text-[11px] text-[#F59E0B]">+{postExitToast.earnedStardust} 星尘</span>
            <span className="text-[11px] text-slate-300">+{postExitToast.earnedObsidian} 黑曜石</span>
            {(postExitToast.earnedInsightShards ?? postExitToast.ahaNotesAdded) > 0 && (
              <span className="text-[11px] text-[#E9D5FF]">
                +{postExitToast.earnedInsightShards ?? postExitToast.ahaNotesAdded} 顿悟碎片
                {postExitToast.nodeId && postExitToast.ahaNotesAdded > 0
                  ? ` · 新增 ${postExitToast.ahaNotesAdded} 座塔周建筑`
                  : ''}
              </span>
            )}
            {(postExitToast.farmlandsRipenedCount ?? 0) > 0 && (
              <span className="text-[11px] font-semibold text-emerald-300">
                🌾 催熟 {postExitToast.farmlandsRipenedCount} 块星麦农田
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setPostExitToast(null)}
            className="ml-auto rounded p-0.5 text-[#F4EFE6]/50 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {postExitToast.companionReport && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-2">
            <img
              src={getCitizenOutfitMeta(postExitToast.companionReport.outfit).avatarPath}
              alt={postExitToast.companionReport.citizenName}
              className="h-9 w-9 shrink-0 rounded-lg border border-[#F59E0B]/35 bg-[#070B16] object-contain p-0.5"
            />
            <div className="min-w-0 flex-1 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-[#FEF3C7]">
                  伴读「{postExitToast.companionReport.citizenName}」
                </span>
                <span className="font-mono text-[#38BDF8]">
                  +{postExitToast.companionReport.earnedExp} EXP
                </span>
                <span className="inline-flex items-center gap-0.5 font-mono text-rose-300">
                  <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                  +{postExitToast.companionReport.earnedAffinity} 亲密（{postExitToast.companionReport.affinityLabel}）
                </span>
                {postExitToast.companionReport.leveledUp && (
                  <span className="rounded-full bg-[#F59E0B] px-1.5 py-0.5 text-[9.5px] font-bold text-[#070B16]">
                    晋升 Lv.{postExitToast.companionReport.newLevel} {postExitToast.companionReport.levelTitle}！
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[10.5px] text-[#FDE68A]/85">
                “{postExitToast.companionReport.encouragement}”
              </div>
            </div>
          </div>
        )}
        {awaitingGrandProject && awaitingStageDef && canFundAwaitingGrand && (
          <button
            type="button"
            onClick={() => {
              const res = fundGrandProjectNextStage(awaitingGrandProject.id);
              if (res.ok) {
                setPostExitToast(null);
              }
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/18 px-3 py-1.5 text-[11px] font-bold text-[#FEF3C7] transition hover:bg-[#F59E0B]/28"
          >
            <Hammer className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span>
              投入本次收获推进「{awaitingGrandProject.label ?? awaitingGrandDef?.label}」第 {awaitingStageIdx + 1} 阶段（{formatResourceCostShort(awaitingStageDef.cost)}）
            </span>
          </button>
        )}
      </div>
    );
  }

  // ==========================================================================
  // 沉浸潜行专注主界面（Focus Sanctum Active）
  // ==========================================================================
  const takeoffProgress = Math.min(1, focusSession.elapsedSeconds / TAKEOFF_SECONDS);
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - takeoffProgress);
  const durationReward = computeFocusDurationReward(focusSession.elapsedSeconds);
  const isGoldenVitality = habitState.vitalityStatus === 'golden';
  const previewDurationAether = isGoldenVitality
    ? Math.round(durationReward.baseAether * 1.25)
    : durationReward.baseAether;
  const previewDurationStardust = isGoldenVitality
    ? Math.round(durationReward.baseStardust * 1.25)
    : durationReward.baseStardust;
  const previewDurationObsidian = isGoldenVitality
    ? Math.round(durationReward.baseObsidian * 1.25)
    : durationReward.baseObsidian;

  const isMobileKeyboardOpen =
    Boolean(mobileViewport?.keyboardOpen) || activeToolHighlight !== 'none';

  return (
    <div
      className="pointer-events-auto fixed left-0 right-0 z-50 flex flex-col justify-between overflow-hidden bg-[#050914]/94 backdrop-blur-3xl backdrop-saturate-150 transition-opacity duration-500 sm:inset-0 sm:bg-[#050812]/82 sm:backdrop-blur-2xl sm:backdrop-saturate-100"
      style={
        mobileViewport
          ? {
              top: `${mobileViewport.top}px`,
              height: `${mobileViewport.height}px`,
            }
          : { top: 0, bottom: 0 }
      }
      role="dialog"
      aria-modal="true"
      aria-label="沉浸潜行专注模式"
    >
      {/* 手机端专属高不透明度磨砂玻璃柔光与微颗粒质感层（桌面端自动隐藏） */}
      <div
        className="pointer-events-none fixed inset-0 sm:hidden"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 16%, rgba(148, 163, 184, 0.11) 0%, rgba(15, 23, 42, 0.06) 45%, rgba(3, 6, 14, 0.25) 100%), linear-gradient(180deg, rgba(255, 255, 255, 0.055) 0%, rgba(255, 255, 255, 0.012) 34%, rgba(5, 8, 18, 0.18) 100%)',
        }}
      />
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.065] mix-blend-overlay sm:hidden"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='0.85'/%3E%3C/svg%3E\")",
        }}
      />

      {/* 满 5 分钟进入自由巡航时，屏幕边缘泛起极柔和微光 */}
      {isCruise && (
        <div
          className="pointer-events-none fixed inset-0 animate-terra-cruise-edge"
          style={{
            boxShadow:
              'inset 0 0 95px rgba(56, 189, 248, 0.24), inset 0 0 28px rgba(245, 158, 11, 0.14)',
          }}
        />
      )}

      {/* 顶部栏：常驻好奇心问题锚点 / 作业目标 */}
      <header className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-1 sm:px-10 sm:pt-8 sm:pb-0">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[#F4EFE6]/55 sm:gap-2">
          {isBlindMode ? (
            <Zap className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] sm:h-4 sm:w-4" />
          ) : isHabitMode ? (
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#F59E0B] sm:h-4 sm:w-4" />
          ) : isBountyMode ? (
            <ScrollText className="h-3.5 w-3.5 shrink-0 text-[#F59E0B] sm:h-4 sm:w-4" />
          ) : (
            <Compass className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] sm:h-4 sm:w-4" />
          )}
          <span className="truncate text-[11px] tracking-[0.1em] sm:text-xs sm:tracking-[0.12em]">
            {isBlindMode
              ? '一键盲开 · 自由探索（干完再归档）'
              : isHabitMode
                ? '脑力习惯 · 沉浸潜行'
                : isBountyMode
                  ? '城市作业赏金 · 潜行攻坚'
                  : '观测灯塔 · 沉浸潜行'}
          </span>
          <span
            className="hidden items-center gap-1 rounded-full border border-[#F59E0B]/25 bg-[#F59E0B]/10 px-2 py-0.5 text-[10px] tracking-normal text-[#FDE68A]/85 sm:inline-flex"
            title="专注界面保持屏幕常亮；即使手动息屏或切后台，也会基于真实时间戳持续计时"
          >
            <Sun className="h-2.5 w-2.5 text-[#F59E0B]" />
            <span>常亮 · 息屏续计</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {isDesktopNative && (
            <button
              type="button"
              onClick={() => void shrinkMainToMiniCapsule()}
              className="hidden shrink-0 items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-1.5 text-xs font-medium text-[#BAE6FD] backdrop-blur-xl transition hover:border-[#38BDF8]/65 hover:bg-[#38BDF8]/22 sm:inline-flex"
              title="将主窗口隐藏至托盘，仅保留右上角迷你悬浮计时胶囊（可随时 Alt+Shift+F 呼出结算）"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>迷你胶囊</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setTaskSheetTab('today');
              setShowTaskSheet(true);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/14 px-2.5 py-1 text-[11px] font-medium text-[#E0F2FE] backdrop-blur-xl transition hover:border-[#38BDF8]/65 hover:bg-[#38BDF8]/24 sm:gap-1.5 sm:px-3.5 sm:py-1.5 sm:text-xs"
            title="不退出专注，随时查看当前任务详情、今日日程与全部待办（可直接勾选子任务）"
          >
            <ListTodo className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span className="sm:hidden">任务</span>
            <span className="hidden sm:inline">查看任务</span>
            {focusTaskOverview.todayCombined.length > 0 && (
              <span className="rounded-full bg-[#38BDF8]/28 px-1.5 py-0.2 font-mono text-[9.5px] font-bold text-[#E0F2FE]">
                {focusTaskOverview.todayCombined.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              openResidentDialogue({
                citizenId: studyCompanion?.id ?? null,
                action: 'chat',
              })
            }
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-2.5 py-1 text-[11px] font-medium text-[#FEF3C7] backdrop-blur-xl transition hover:border-[#F59E0B]/60 hover:bg-[#F59E0B]/24 sm:gap-1.5 sm:px-3.5 sm:py-1.5 sm:text-xs"
            title="随时与伴读居民对话、查阅 Obsidian 笔记或记下灯塔问题"
          >
            <MessageCircle className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span className="sm:hidden">对话</span>
            <span className="hidden sm:inline">居民对话</span>
          </button>

          <button
            type="button"
            onClick={() => {
              tickFocusSession();
              setSelectedAttributions([]);
              setShowExtraAttributions(false);
              setShowConfirmModal(true);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#F4EFE6]/18 bg-[#F4EFE6]/[0.09] px-3 py-1 text-[11px] font-medium text-[#F4EFE6]/92 backdrop-blur-xl transition hover:border-[#38BDF8]/45 hover:bg-[#38BDF8]/15 hover:text-white sm:gap-1.5 sm:px-4 sm:py-1.5 sm:text-xs"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>完成探索</span>
          </button>
        </div>
      </header>

      {/* 问题锚点标题 + 中央呼吸微光进度环（移动端软键盘弹起时自动收缩呼吸环，确保输入框稳居键盘上方） */}
      <main className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto overscroll-contain px-5 py-2 text-center sm:px-6 sm:py-0">
        {/* 问题 / 作业核心锚点 */}
        <div className="mb-3 max-w-2xl sm:mb-8">
          <h1 className="line-clamp-2 text-balance text-base font-medium leading-snug tracking-wide text-[#F4EFE6] sm:line-clamp-none sm:text-2xl sm:leading-relaxed">
            {focusSession.anchorTitle}
          </h1>
          {isCruise && (
            <div className="mt-2 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-0.5 text-[10.5px] text-[#BAE6FD] sm:mt-3 sm:px-3.5 sm:py-1 sm:text-[11px]">
              <Sparkles className="h-3 w-3 text-[#38BDF8]" />
              {durationReward.qualified ? (
                <span>
                  {durationReward.tierLabel} · 心流倍率{' '}
                  <strong className="font-mono text-[#FDE68A]">
                    {durationReward.flowMultiplier.toFixed(2)}x
                  </strong>
                  {durationReward.nextTierMinutes
                    ? ` · 满 ${durationReward.nextTierMinutes}m 跃升`
                    : ' · 传奇心流境界'}
                </span>
              ) : (
                <span>已进入自由巡航 · 满 30 分钟解锁非线性心流收获</span>
              )}
            </div>
          )}
        </div>

        {/* 极简呼吸微光环（手机端紧凑 188px，且在软键盘输入时收起让出可视空间） */}
        <div
          className={`relative items-center justify-center ${
            isMobileKeyboardOpen ? 'hidden sm:flex' : 'flex'
          } h-[188px] w-[188px] shrink-0 sm:h-[270px] sm:w-[270px]`}
        >
          {/* 杂念黑洞护盾涟漪动画层 */}
          {shieldRipples.map((id) => (
            <span
              key={id}
              className="pointer-events-none absolute inset-4 rounded-full border-2 border-[#38BDF8]/65 bg-[#38BDF8]/8 animate-terra-shield-ripple"
            />
          ))}

          {/* 柔和背景呼吸光晕 */}
          <div
            className="pointer-events-none absolute inset-5 rounded-full animate-terra-breathe sm:inset-6"
            style={{
              background: isCruise
                ? 'radial-gradient(circle, rgba(56,189,248,0.18) 0%, rgba(245,158,11,0.08) 48%, rgba(5,8,18,0) 74%)'
                : 'radial-gradient(circle, rgba(56,189,248,0.16) 0%, rgba(56,189,248,0.05) 52%, rgba(5,8,18,0) 74%)',
            }}
          />

          <svg viewBox="0 0 260 260" className="h-full w-full -rotate-90" aria-hidden="true">
            <defs>
              <linearGradient id="sanctumRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor={isCruise ? '#F59E0B' : '#7DD3FC'} />
              </linearGradient>
            </defs>

            {/* 底层极细轨道 */}
            <circle
              cx="130"
              cy="130"
              r={RING_RADIUS}
              fill="none"
              stroke="#F4EFE6"
              strokeOpacity="0.09"
              strokeWidth="3"
            />

            {/* 5 分钟无压起飞缓冲进度弧 */}
            <circle
              cx="130"
              cy="130"
              r={RING_RADIUS}
              fill="none"
              stroke="url(#sanctumRingGrad)"
              strokeWidth={isCruise ? '4' : '3.5'}
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={isCruise ? 0 : strokeDashoffset}
              style={{ transition: 'stroke-dashoffset 0.9s linear' }}
            />
          </svg>

          {/* 环心极简状态文字 */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 sm:px-8">
            <span className="text-xs font-medium tracking-[0.18em] text-[#F4EFE6]/92 sm:text-sm sm:tracking-[0.2em]">
              {isCruise ? '自由巡航' : '无压起飞'}
            </span>
            <span className="mt-1.5 text-[10px] leading-relaxed text-[#F4EFE6]/50 sm:mt-2 sm:text-[11px]">
              {isCruise
                ? '心流已接管 · 随时自主结算'
                : '前 5 分钟仅需轻触问题'}
            </span>
            {showElapsedHint && (
              <span className="mt-2 rounded-full bg-[#F4EFE6]/[0.07] px-2.5 py-0.5 text-[10px] text-[#F4EFE6]/65 sm:mt-2.5 sm:text-[10.5px]">
                已潜行 {formatFriendlyElapsed(focusSession.elapsedSeconds)}
              </span>
            )}
          </div>
        </div>

        {/* 极克制的可选时长窥视按钮 + 轻声回馈提示 */}
        <div
          className={`mt-2 flex flex-col items-center gap-1.5 sm:mt-4 sm:min-h-[28px] sm:gap-2 ${
            isMobileKeyboardOpen ? 'mt-1' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => setShowElapsedHint((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[#F4EFE6]/40 transition hover:text-[#F4EFE6]/75"
          >
            {showElapsedHint ? (
              <>
                <EyeOff className="h-3 w-3" /> 隐藏时长
              </>
            ) : (
              <>
                <Eye className="h-3 w-3" /> 轻瞥时长
              </>
            )}
          </button>

          {whisperBanner && (
            <div className="rounded-full border border-[#38BDF8]/25 bg-[#0F1729]/88 px-3.5 py-1 text-[11px] text-[#BAE6FD]">
              {whisperBanner}
            </div>
          )}

          {/* 专注伴读伙伴静谧陪伴卡片（手机输入时收起让位给输入框，避免挤压） */}
          {studyCompanion && (() => {
            const cMeta = getCitizenOutfitMeta(studyCompanion.outfit);
            const lvl = getCitizenLevelInfo(studyCompanion.exp);
            const aff = getCitizenAffinityInfo(studyCompanion.affinity);
            const scholarTier: 0 | 1 | 2 =
              studyCompanion.profession === 'scholar'
                ? (studyCompanion.professionTier ?? 1)
                : 0;
            const companionContent = isCitizenContent(studyCompanion);
            const liveGrowth = computeCompanionFocusGrowth(
              focusSession.elapsedSeconds,
              focusSession.pendingAhaNotes.length,
              false,
              scholarTier,
              companionContent,
            );
            const whisperText =
              COMPANION_FOCUS_WHISPERS[companionWhisperIdx % COMPANION_FOCUS_WHISPERS.length]!;

            return (
              <div
                onClick={() => setCompanionWhisperIdx((v) => v + 1)}
                role="button"
                tabIndex={0}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    setCompanionWhisperIdx((v) => v + 1);
                  }
                }}
                title="点击听伴读伙伴轻声说一句话，或点右侧按钮直接对话"
                className={`mt-0.5 w-full max-w-md cursor-pointer items-center gap-2.5 rounded-2xl border border-[#F59E0B]/30 bg-[#0D1528]/90 px-3 py-1.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_8px_24px_rgba(0,0,0,0.34)] backdrop-blur-2xl transition hover:border-[#F59E0B]/50 hover:bg-[#111B33]/92 sm:mt-1 sm:gap-3 sm:bg-[#0D1426]/82 sm:px-3.5 sm:py-2 ${
                  isMobileKeyboardOpen ? 'hidden sm:flex' : 'flex'
                }`}
              >
                <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#F59E0B]/35 bg-[#070B16]/90 shadow-[0_0_14px_rgba(245,158,11,0.18)] sm:h-11 sm:w-11">
                  <img
                    src={cMeta.avatarPath}
                    alt={studyCompanion.name}
                    className="h-8 w-8 object-contain sm:h-10 sm:w-10"
                  />
                  <span className="absolute -bottom-1 -right-1 rounded-full bg-[#F59E0B] px-1 py-0.2 font-mono text-[8px] font-bold text-[#070B16]">
                    Lv.{lvl.level}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-0.5 font-semibold text-[#FEF3C7]">
                      <Star className="h-2.5 w-2.5 fill-[#F59E0B] text-[#F59E0B]" />
                      {studyCompanion.name}
                    </span>
                    <span className="text-[10px] text-[#7DD3FC]">{lvl.title}</span>
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-300">
                      <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                      {aff.affinity}
                    </span>
                    {liveGrowth.earnedExp > 0 && (
                      <span className="rounded-full bg-emerald-500/18 px-1.5 py-0.5 font-mono text-[9.5px] text-emerald-300">
                        +{liveGrowth.earnedExp} EXP
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[10.5px] text-[#F4EFE6]/72">
                    “{whisperText}”
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openResidentDialogue({
                      citizenId: studyCompanion.id,
                      action: 'chat',
                    });
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/18 px-2.5 py-1 text-[11px] font-semibold text-[#FEF3C7] transition hover:bg-[#F59E0B]/30 active:scale-95 sm:py-1.5"
                >
                  <MessageCircle className="h-3 w-3" />
                  <span>对话</span>
                </button>
              </div>
            );
          })()}
        </div>
      </main>

      {/* 底部两大核心认知工具：杂念黑洞 (Ctrl/Cmd + K) & 顿悟碎片 (Ctrl/Cmd + J) */}
      <footer className="relative z-10 mx-auto w-full max-w-3xl shrink-0 px-3.5 pt-1 pb-3 sm:px-6 sm:pt-0 sm:pb-8">
        <div className="grid grid-cols-1 gap-2 sm:gap-3 md:grid-cols-2">
          {/* 1. 杂念黑洞（Brain Dump） */}
          <form
            onSubmit={handleSubmitBrainDump}
            className={`group flex flex-col gap-1 rounded-2xl border p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl transition sm:gap-1.5 sm:p-3 ${
              activeToolHighlight === 'dump'
                ? 'border-[#38BDF8]/60 bg-[#0D172B]/96 shadow-[0_0_24px_rgba(56,189,248,0.18)] sm:bg-[#0E182B]/90'
                : 'border-white/14 bg-[#0C1426]/92 hover:border-[#F4EFE6]/25 sm:border-[#F4EFE6]/12 sm:bg-[#0B1120]/75'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[#F4EFE6]/88">
                <Shield className="h-3.5 w-3.5 text-[#38BDF8]" />
                杂念黑洞 · Brain Dump
              </span>
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-[#38BDF8]/14 px-1.5 py-0.5 text-[10px] text-[#7DD3FC]">
                  格挡 {focusSession.pendingBrainDumps.length}
                </span>
                <kbd className="hidden rounded border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-1.5 py-0.5 font-mono text-[9.5px] text-[#F4EFE6]/55 sm:inline-block">
                  Ctrl+K
                </kbd>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={brainDumpInputRef}
                value={brainDumpText}
                onChange={(e) => setBrainDumpText(e.target.value)}
                onFocus={(e) => {
                  setActiveToolHighlight('dump');
                  const target = e.currentTarget;
                  window.setTimeout(() => {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 220);
                }}
                onBlur={() => setActiveToolHighlight('none')}
                placeholder="突发杂念？输入回车即刻封存，转化黑曜石..."
                className="flex-1 bg-transparent py-1 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!brainDumpText.trim()}
                onMouseDown={(e) => e.preventDefault()}
                className="rounded-lg bg-[#38BDF8]/18 px-2.5 py-1 text-[11px] font-medium text-[#BAE6FD] transition hover:bg-[#38BDF8]/30 disabled:opacity-30"
              >
                格挡
              </button>
            </div>
          </form>

          {/* 2. 顿悟碎片（Aha! Note） */}
          <form
            onSubmit={handleSubmitAha}
            className={`group flex flex-col gap-1 rounded-2xl border p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl transition sm:gap-1.5 sm:p-3 ${
              activeToolHighlight === 'aha'
                ? 'border-[#F59E0B]/60 bg-[#1B150C]/96 shadow-[0_0_24px_rgba(245,158,11,0.18)] sm:bg-[#1B150C]/88'
                : 'border-white/14 bg-[#0C1426]/92 hover:border-[#F4EFE6]/25 sm:border-[#F4EFE6]/12 sm:bg-[#0B1120]/75'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[#F4EFE6]/88">
                <Lightbulb className="h-3.5 w-3.5 text-[#F59E0B]" />
                顿悟碎片 · Aha! Note
              </span>
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] text-[#FDE68A]">
                  沉淀 {focusSession.pendingAhaNotes.length}
                </span>
                <kbd className="hidden rounded border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-1.5 py-0.5 font-mono text-[9.5px] text-[#F4EFE6]/55 sm:inline-block">
                  Ctrl+J
                </kbd>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={ahaInputRef}
                value={ahaText}
                onChange={(e) => setAhaText(e.target.value)}
                onFocus={(e) => {
                  setActiveToolHighlight('aha');
                  const target = e.currentTarget;
                  window.setTimeout(() => {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 220);
                }}
                onBlur={() => setActiveToolHighlight('none')}
                placeholder={
                  isNoNodeMode
                    ? '记下此刻的灵感或体悟，结算转化为星尘与顿悟碎片...'
                    : '记下推导结论或灵感，结算长出塔周建筑...'
                }
                className="flex-1 bg-transparent py-1 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!ahaText.trim()}
                onMouseDown={(e) => e.preventDefault()}
                className="rounded-lg bg-[#F59E0B]/20 px-2.5 py-1 text-[11px] font-medium text-[#FDE68A] transition hover:bg-[#F59E0B]/32 disabled:opacity-30"
              >
                沉淀
              </button>
            </div>
          </form>
        </div>
      </footer>

      {/* 专注期任务查看抽屉（不中断专注计时，随时查看今日排期/顺延/全部待办并勾选子任务） */}
      {showTaskSheet && (() => {
        const list =
          taskSheetTab === 'today'
            ? focusTaskOverview.todayCombined
            : focusTaskOverview.allCombined;
        const {
          todayYmd,
          activeNodes,
          continentNameMap,
          currentBounty,
          currentNode,
        } = focusTaskOverview;
        const currentBountyProgress = currentBounty
          ? getStudyPlanProgress(currentBounty, activeNodes)
          : null;

        return (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#040710]/76 p-3 backdrop-blur-md sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowTaskSheet(false);
              }
            }}
            role="dialog"
            aria-modal="true"
            aria-label="专注期任务清单"
          >
            <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1120]/96 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.85)]">
              <header className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/12 px-4 py-3.5 sm:px-5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#38BDF8]">
                    <ListTodo className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-white sm:text-base">
                      专注期任务清单
                    </h2>
                    <p className="truncate text-[10.5px] text-[#94A3B8]">
                      潜行计时持续进行中 · 可随时查看日程与勾选子任务，关闭即返回
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTaskSheet(false)}
                  aria-label="关闭专注期任务清单"
                  className="shrink-0 rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </header>

              {/* 当前正在专注的任务卡片（若存在绑定赏金或节点，优先展示详情与可勾选子任务） */}
              {(currentBounty || currentNode) && (
                <div className="border-b border-[#F4EFE6]/10 bg-[#081020]/90 px-4 py-3 sm:px-5">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#F59E0B]">
                    <Flame className="h-3 w-3" />
                    <span>当前专注锚点</span>
                  </div>
                  <div className="mt-1 text-xs font-bold text-white">
                    {currentBounty?.title ?? currentNode?.title}
                  </div>
                  {(currentBounty?.description || currentNode?.description) && (
                    <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {currentBounty?.description ?? currentNode?.description}
                    </p>
                  )}
                  {currentBounty && currentBountyProgress && currentBountyProgress.total > 0 && (
                    <div className="mt-2 space-y-1 rounded-xl border border-teal-400/20 bg-[#0B1628] p-2">
                      <div className="flex items-center justify-between text-[10px] text-teal-200">
                        <span>
                          子任务进度 {currentBountyProgress.done}/{currentBountyProgress.total}
                        </span>
                        <span className="font-mono">
                          {Math.round(
                            (currentBountyProgress.done / currentBountyProgress.total) * 100,
                          )}
                          %
                        </span>
                      </div>
                      <div className="max-h-28 space-y-1 overflow-y-auto pr-0.5">
                        {currentBountyProgress.targetNodes.map((nd) => {
                          const done = currentBountyProgress.doneNodeIds.has(nd.id);
                          return (
                            <button
                              key={nd.id}
                              type="button"
                              onClick={() => toggleStudyPlanSubtask(currentBounty.id, nd.id)}
                              className="flex w-full items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0E1A30] px-2 py-1 text-left text-[11px] transition hover:border-teal-400/40"
                            >
                              <span
                                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                  done
                                    ? 'border-teal-400 bg-teal-400 text-[#070B16]'
                                    : 'border-[#F4EFE6]/30'
                                }`}
                              >
                                {done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                              </span>
                              <span className="shrink-0 rounded bg-[#F4EFE6]/8 px-1 py-0.5 text-[9px] text-[#FDE68A]">
                                {FOCUS_NODE_TYPE_LABELS[nd.nodeType]}
                              </span>
                              <span
                                className={`truncate ${
                                  done ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                                }`}
                              >
                                {nd.title}
                              </span>
                            </button>
                          );
                        })}
                        {currentBountyProgress.customSubtasks.map((sub) => (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => toggleCustomBountySubtask(currentBounty.id, sub.id)}
                            className="flex w-full items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0E1A30] px-2 py-1 text-left text-[11px] transition hover:border-[#38BDF8]/40"
                          >
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                sub.completed
                                  ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                                  : 'border-[#F4EFE6]/30'
                              }`}
                            >
                              {sub.completed && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                            </span>
                            <span className="shrink-0 rounded bg-[#38BDF8]/14 px-1 py-0.5 text-[9px] text-[#7DD3FC]">
                              自建
                            </span>
                            <span
                              className={`truncate ${
                                sub.completed ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                              }`}
                            >
                              {sub.title}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 视角切换：今日日程 vs 全部待办 */}
              <div className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 px-4 py-2.5 sm:px-5">
                <div className="inline-flex rounded-xl border border-[#F4EFE6]/14 bg-[#0D1528] p-0.5">
                  <button
                    type="button"
                    onClick={() => setTaskSheetTab('today')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                      taskSheetTab === 'today'
                        ? 'bg-[#38BDF8] text-[#070B16]'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <CalendarDays className="h-3.5 w-3.5" />
                    <span>今日日程</span>
                    <span
                      className={`rounded-full px-1.5 font-mono text-[10px] ${
                        taskSheetTab === 'today'
                          ? 'bg-[#070B16]/20 text-[#070B16]'
                          : 'bg-[#F4EFE6]/10 text-[#CBD5E1]'
                      }`}
                    >
                      {focusTaskOverview.todayCombined.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaskSheetTab('all')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                      taskSheetTab === 'all'
                        ? 'bg-[#F59E0B] text-[#070B16]'
                        : 'text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <ScrollText className="h-3.5 w-3.5" />
                    <span>全部待办</span>
                    <span
                      className={`rounded-full px-1.5 font-mono text-[10px] ${
                        taskSheetTab === 'all'
                          ? 'bg-[#070B16]/20 text-[#070B16]'
                          : 'bg-[#F4EFE6]/10 text-[#CBD5E1]'
                      }`}
                    >
                      {focusTaskOverview.allCombined.length}
                    </span>
                  </button>
                </div>
                <span className="hidden text-[10.5px] text-[#64748B] sm:inline">
                  勾选子任务会实时保存，不退出当前专注
                </span>
              </div>

              {/* 任务列表主体 */}
              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5 sm:p-5">
                {list.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#F4EFE6]/14 bg-[#0D1528]/60 px-4 py-8 text-center text-xs text-[#94A3B8]">
                    {taskSheetTab === 'today'
                      ? '今日暂未安排日程任务，可切至「全部待办」查看所有悬赏与排期节点。'
                      : '当前没有待办任务，享受纯粹的自由探索吧！'}
                  </div>
                ) : (
                  list.map((item) => {
                    if (item.kind === 'node') {
                      const nd = item.node;
                      const rolledDates = getTaskRolledOverDates(
                        nd.scheduledDates,
                        nd.status === 'lit',
                        todayYmd,
                      );
                      const isRolledOver = rolledDates.length > 0;
                      const cName = continentNameMap.get(nd.continentId) ?? '';
                      const isCurrent = focusSession.nodeId === nd.id;
                      return (
                        <div
                          key={item.key}
                          className={`rounded-2xl border p-3 text-left ${
                            isCurrent
                              ? 'border-[#F59E0B]/60 bg-[#1B1710]/90'
                              : isRolledOver
                                ? 'border-fuchsia-400/55 bg-gradient-to-r from-fuchsia-950/60 via-[#2a1236]/92 to-[#16122c]/90'
                                : 'border-[#38BDF8]/25 bg-[#0E1A30]/88'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isCurrent && (
                              <span className="rounded-full bg-[#F59E0B] px-1.5 py-0.5 text-[9.5px] font-bold text-[#070B16]">
                                专注中
                              </span>
                            )}
                            {isRolledOver && (
                              <span className="inline-flex items-center gap-0.5 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-100">
                                <History className="h-2.5 w-2.5" />
                                顺延自 {formatYmdShortLabel(rolledDates[rolledDates.length - 1]!, todayYmd)}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/15 px-2 py-0.5 text-[10px] font-semibold text-[#BAE6FD]">
                              <Castle className="h-2.5 w-2.5" />
                              {FOCUS_NODE_TYPE_LABELS[nd.nodeType]}探索
                            </span>
                            {cName && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-[#94A3B8]">
                                <Compass className="h-2.5 w-2.5 text-[#38BDF8]" />
                                {cName}
                              </span>
                            )}
                            {nd.totalFocusSeconds >= 60 && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-[#38BDF8]/12 px-1.5 py-0.5 font-mono text-[9.5px] text-[#BAE6FD]">
                                <Clock className="h-2.5 w-2.5" />
                                已专注 {Math.round(nd.totalFocusSeconds / 60)}m
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 text-xs font-bold text-white">{nd.title}</div>
                          {nd.description && (
                            <p className="mt-0.5 text-[11px] text-[#94A3B8]">{nd.description}</p>
                          )}
                        </div>
                      );
                    }

                    const { bounty, difficulty, isUrgent, isOverdue } = item.entry;
                    const kind = getEffectiveBountyKind(bounty);
                    const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];
                    const rolledDates = getTaskRolledOverDates(
                      bounty.scheduledDates,
                      bounty.status === 'completed',
                      todayYmd,
                    );
                    const isRolledOver = rolledDates.length > 0;
                    const planProgress = getStudyPlanProgress(bounty, activeNodes);
                    const cName = bounty.continentId
                      ? continentNameMap.get(bounty.continentId) ?? ''
                      : '';
                    const isCurrent = focusSession.bountyId === bounty.id;

                    return (
                      <div
                        key={item.key}
                        className={`rounded-2xl border p-3 text-left ${
                          isCurrent
                            ? 'border-[#F59E0B]/65 bg-[#1B1710]/90'
                            : isRolledOver
                              ? 'border-fuchsia-400/55 bg-gradient-to-r from-fuchsia-950/60 via-[#2a1236]/92 to-[#16122c]/90'
                              : isUrgent
                                ? 'border-red-400/45 bg-gradient-to-r from-red-950/45 via-[#181223]/92 to-[#101729]/90'
                                : 'border-[#F4EFE6]/14 bg-[#10182B]/88'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isCurrent && (
                                <span className="rounded-full bg-[#F59E0B] px-1.5 py-0.5 text-[9.5px] font-bold text-[#070B16]">
                                  专注中
                                </span>
                              )}
                              {isRolledOver && (
                                <span className="inline-flex items-center gap-0.5 rounded-full border border-fuchsia-400/55 bg-fuchsia-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-100">
                                  <History className="h-2.5 w-2.5" />
                                  顺延自 {formatYmdShortLabel(rolledDates[rolledDates.length - 1]!, todayYmd)}
                                </span>
                              )}
                              {isUrgent && (
                                <span className="inline-flex items-center gap-0.5 rounded-full border border-red-400/50 bg-red-500/24 px-1.5 py-0.5 text-[9.5px] font-bold text-red-100">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  {isOverdue ? '已逾期' : '紧急'}
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#F4EFE6]/14 bg-[#F4EFE6]/8 px-2 py-0.5 text-[9.5px] text-[#E2E8F0]">
                                {kind === 'general_homework' ? (
                                  <FileText className="h-2.5 w-2.5 text-indigo-300" />
                                ) : kind === 'study_plan' ? (
                                  <Layers className="h-2.5 w-2.5 text-teal-300" />
                                ) : (
                                  <Castle className="h-2.5 w-2.5 text-[#F59E0B]" />
                                )}
                                {kind === 'study_plan'
                                  ? `${STUDY_PLAN_SUBKIND_META[bounty.studySubKind ?? 'study'].label}计划`
                                  : kind === 'general_homework'
                                    ? '通用作业'
                                    : '章节作业'}
                              </span>
                              <span className="text-[10px] text-[#94A3B8]">
                                {diffMeta.label}
                              </span>
                              {cName && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-[#94A3B8]">
                                  <Compass className="h-2.5 w-2.5 text-[#38BDF8]" />
                                  {cName}
                                </span>
                              )}
                              {(bounty.totalFocusSeconds ?? 0) >= 60 && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#38BDF8]/12 px-1.5 py-0.5 font-mono text-[9.5px] text-[#BAE6FD]">
                                  <Clock className="h-2.5 w-2.5" />
                                  已专注 {Math.round((bounty.totalFocusSeconds ?? 0) / 60)}m
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 text-xs font-bold text-white">
                              {bounty.title}
                            </div>
                            {bounty.description && (
                              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                                {bounty.description}
                              </p>
                            )}
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#F4EFE6]/12 bg-[#070B16]/70 px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]">
                            <Calendar className="h-2.5 w-2.5 text-[#38BDF8]" />
                            {item.entry.deadlineDateText}
                          </span>
                        </div>

                        {planProgress.total > 0 && (
                          <div className="mt-2 space-y-1 rounded-xl border border-teal-400/20 bg-[#08111F]/90 p-2">
                            <div className="flex items-center justify-between text-[10px] text-teal-200">
                              <span>
                                子任务：{planProgress.done}/{planProgress.total}
                              </span>
                              <span className="font-mono">
                                {Math.round((planProgress.done / planProgress.total) * 100)}%
                              </span>
                            </div>
                            <div className="space-y-1">
                              {planProgress.targetNodes.map((nd) => {
                                const done = planProgress.doneNodeIds.has(nd.id);
                                return (
                                  <button
                                    key={nd.id}
                                    type="button"
                                    onClick={() => toggleStudyPlanSubtask(bounty.id, nd.id)}
                                    className="flex w-full items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0C1628] px-2 py-1 text-left text-[11px] transition hover:border-teal-400/40"
                                  >
                                    <span
                                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                        done
                                          ? 'border-teal-400 bg-teal-400 text-[#070B16]'
                                          : 'border-[#F4EFE6]/30'
                                      }`}
                                    >
                                      {done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                                    </span>
                                    <span className="shrink-0 rounded bg-[#F4EFE6]/8 px-1 py-0.5 text-[9px] text-[#FDE68A]">
                                      {FOCUS_NODE_TYPE_LABELS[nd.nodeType]}
                                    </span>
                                    <span
                                      className={`truncate ${
                                        done ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                                      }`}
                                    >
                                      {nd.title}
                                    </span>
                                  </button>
                                );
                              })}
                              {planProgress.customSubtasks.map((sub) => (
                                <button
                                  key={sub.id}
                                  type="button"
                                  onClick={() => toggleCustomBountySubtask(bounty.id, sub.id)}
                                  className="flex w-full items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0C1628] px-2 py-1 text-left text-[11px] transition hover:border-[#38BDF8]/40"
                                >
                                  <span
                                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                      sub.completed
                                        ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                                        : 'border-[#F4EFE6]/30'
                                    }`}
                                  >
                                    {sub.completed && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                                  </span>
                                  <span className="shrink-0 rounded bg-[#38BDF8]/14 px-1 py-0.5 text-[9px] text-[#7DD3FC]">
                                    自建
                                  </span>
                                  <span
                                    className={`truncate ${
                                      sub.completed
                                        ? 'text-[#94A3B8] line-through'
                                        : 'text-[#E2E8F0]'
                                    }`}
                                  >
                                    {sub.title}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 结算确认仪式弹窗（支持盲开事后多选归属，以及常规专注中途切换任务的顺带多选归档） */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/75 p-3.5 backdrop-blur-md">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-gradient-to-b from-[#131B2E] to-[#0B0F19] text-[#F4EFE6] shadow-2xl">
            <div className="flex items-start justify-between px-5 pt-5 pb-3">
              <div>
                <div className="text-[11px] tracking-[0.14em] text-[#38BDF8]">
                  {isBlindMode ? '自由探索 · 事后归档与结算' : '探索结算仪式'}
                </div>
                <h2 className="mt-1 text-base font-semibold text-[#F4EFE6]">
                  {isBlindMode
                    ? '本次自由专注收工！要顺便归档到哪些任务吗？'
                    : isHabitMode
                      ? '本次脑力习惯专注是否已完成今日打卡？'
                      : isBountyMode
                        ? '这项城市作业赏金是否已完成？'
                        : '本次探索的好奇心问题是否已解决？'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded-lg p-1 text-[#F4EFE6]/50 hover:bg-[#F4EFE6]/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-4">
              <p className="rounded-xl border border-[#F4EFE6]/10 bg-[#F4EFE6]/[0.03] px-3 py-2 text-xs text-[#F4EFE6]/78">
                {focusSession.anchorTitle}
              </p>

              {/* 本次潜行沉淀预览 */}
              <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[#F4EFE6]/10 bg-[#070B16]/75 p-3 text-center">
                <div>
                  <div className="text-[10px] text-[#F4EFE6]/50">潜行时长</div>
                  <div className="mt-0.5 text-xs font-semibold text-[#F4EFE6]">
                    {formatFriendlyElapsed(focusSession.elapsedSeconds)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#F4EFE6]/50">
                    {isNoNodeMode ? '顿悟碎片' : '塔周顿悟建筑'}
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-[#F59E0B]">
                    +{focusSession.pendingAhaNotes.length} {isNoNodeMode ? '枚' : '座'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#F4EFE6]/50">
                    {isNoNodeMode ? '格挡黑曜石' : '塔下格挡遗骸'}
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-[#38BDF8]">
                    +{focusSession.pendingBrainDumps.length} 枚
                  </div>
                </div>
              </div>

              {/* 盲开模式直接展示多选归属；常规专注提供一键展开“顺便归档中途切换的其他任务” */}
              {isBlindMode ? (
                <FocusAttributionPicker
                  selected={selectedAttributions}
                  onChange={setSelectedAttributions}
                  compact
                />
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowExtraAttributions((v) => !v)}
                    className="flex w-full items-center justify-between rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.06] px-3 py-2 text-[11px] font-medium text-[#BAE6FD] transition hover:bg-[#38BDF8]/12"
                  >
                    <span>
                      中途切换了其他任务？顺便多选归档一并录入
                      {selectedAttributions.length > 0
                        ? `（已追加 ${selectedAttributions.length} 项）`
                        : ''}
                    </span>
                    {showExtraAttributions ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {showExtraAttributions && (
                    <FocusAttributionPicker
                      selected={selectedAttributions}
                      onChange={setSelectedAttributions}
                      excludeNodeId={focusSession.nodeId}
                      excludeBountyId={focusSession.bountyId}
                      excludeHabitId={focusSession.habitId ?? null}
                      compact
                    />
                  )}
                </div>
              )}

              {/* 连续专注非线性保底收获预览 */}
              <div className="rounded-2xl border border-[#F59E0B]/28 bg-[#F59E0B]/[0.07] px-3.5 py-2.5">
                {durationReward.qualified ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#FEF3C7]">
                        <Sparkles className="h-3 w-3 text-[#F59E0B]" />
                        {durationReward.tierLabel} · 心流保底收获
                      </span>
                      <span className="rounded-full bg-[#F59E0B]/18 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FDE68A]">
                        {durationReward.flowMultiplier.toFixed(2)}x 非线性加成
                        {isGoldenVitality ? ' · 生机+25%' : ''}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11.5px] font-semibold">
                      <span className="text-[#38BDF8]">+{previewDurationAether} 以太</span>
                      <span className="text-[#F59E0B]">+{previewDurationStardust} 星尘</span>
                      <span className="text-slate-300">+{previewDurationObsidian} 黑曜石</span>
                      {durationReward.bonusInsightShards > 0 && (
                        <span className="text-purple-300">
                          +{durationReward.bonusInsightShards} 顿悟碎片
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[10px] text-[#F4EFE6]/62">
                      无论是否点亮或完成目标，本次连续专注奖励都将全额入账。
                    </div>
                  </>
                ) : (
                  <div className="text-[10.5px] leading-relaxed text-[#FDE68A]/85">
                    {isBlindMode && focusSession.elapsedSeconds >= 180
                      ? '已满 3 分钟热身门槛，现在收工也可领取自由探索基础收获；满 30 分钟更解锁非线性心流加成！'
                      : '连续专注满 30 分钟起即解锁非线性心流保底收获（盲开满 3 分钟亦享热身微奖）。'}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2 border-t border-[#F4EFE6]/10 bg-[#070B16]/75 px-5 py-3.5">
              {isBlindMode ? (
                (() => {
                  const markedDoneCount = selectedAttributions.filter(
                    (a) => a.markCompleted === true,
                  ).length;
                  const focusOnlyCount = selectedAttributions.length - markedDoneCount;
                  const label =
                    selectedAttributions.length === 0
                      ? '收工 · 按自由探索直接领奖'
                      : markedDoneCount === 0
                        ? `收工领奖 · 仅记录 ${focusOnlyCount} 项专注（不点亮/完成）`
                        : focusOnlyCount === 0
                          ? `收工领奖 · 记录并完成/点亮 ${markedDoneCount} 项`
                          : `收工领奖 · 记录 ${selectedAttributions.length} 项专注（${markedDoneCount} 项完成）`;
                  return (
                    <button
                      type="button"
                      onClick={() => handleSettle(true)}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0EA5E9] to-[#38BDF8] py-2.5 text-xs font-semibold text-[#070B16] shadow-[0_0_24px_rgba(56,189,248,0.35)] transition hover:brightness-110"
                    >
                      <Sparkles className="h-4 w-4" />
                      <span>{label}</span>
                    </button>
                  );
                })()
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleSettle(true)}
                    className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition ${
                      isHabitMode || isBountyMode
                        ? 'bg-gradient-to-r from-[#D97706] to-[#F59E0B] text-[#1A120B] hover:brightness-110'
                        : 'bg-[#38BDF8] text-[#070B16] shadow-[0_0_24px_rgba(56,189,248,0.35)] hover:bg-[#7DD3FC]'
                    }`}
                  >
                    {isHabitMode ? (
                      <>
                        <Ship className="h-4 w-4" />
                        <span>
                          完成该习惯 · 令帆船启航
                          {selectedAttributions.length > 0
                            ? `（含追加 ${selectedAttributions.length} 项）`
                            : ''}
                        </span>
                      </>
                    ) : isBountyMode ? (
                      <>
                        <Gift className="h-4 w-4" />
                        <span>
                          作业已完成 · 开启城邦盲盒宝箱
                          {selectedAttributions.length > 0
                            ? `（含追加 ${selectedAttributions.length} 项）`
                            : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <Flame className="h-4 w-4" />
                        <span>
                          问题已解决 · 点亮灯塔并驱散迷雾
                          {selectedAttributions.length > 0
                            ? `（含追加 ${selectedAttributions.length} 项）`
                            : ''}
                        </span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSettle(false)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#F4EFE6]/14 bg-[#F4EFE6]/[0.05] py-2.5 text-xs font-medium text-[#F4EFE6]/82 transition hover:bg-[#F4EFE6]/10 hover:text-white"
                  >
                    <Moon className="h-3.5 w-3.5 text-[#F4EFE6]/65" />
                    <span>
                      {isHabitMode
                        ? durationReward.qualified
                          ? '先休息 · 领取专注收获并令帆船启航'
                          : '先休息 · 保留专注时长并令帆船启航'
                        : durationReward.qualified
                          ? '暂未完全解决 · 领取本次专注收获并自由休息'
                          : '暂未完全解决 · 保留全部沉淀并自由休息'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
