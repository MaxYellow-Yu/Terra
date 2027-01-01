import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  CalendarPlus,
  Castle,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  FileText,
  Flame,
  FolderGit2,
  Heart,
  ListChecks,
  MessageSquare,
  Mic,
  Paperclip,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  getCitizenAffinityInfo,
  getCitizenLevelInfo,
  getCitizenOutfitMeta,
} from '@/db/buildingCatalog';
import { getLocalDateString } from '@/db/mockStore';
import { isTaskRolledOver } from '@/utils/bountyUrgency';
import { generateUUID } from '@/db/seedData';
import {
  clearCitizenChatHistory,
  DEFAULT_AI_SETTINGS,
  generateDailyBriefing,
  isAiApiConfigured,
  loadCitizenChatHistory,
  saveCitizenChatHistory,
  sendResidentDialogue,
  type AiBeaconSuggestion,
  type AiKeypointSuggestion,
  type AiRolloverBreakdown,
  type AiScheduleProposal,
  type AttachedNotePayload,
  type ResidentActionIntent,
  type ResidentChatMessage,
} from '@/services/aiResidentService';
import {
  fetchObsidianNoteContent,
  fetchObsidianTree,
  getCachedObsidianFiles,
  getContinentBoundFolders,
  isNoteInFolders,
  isObsidianConfigured,
  listObsidianFolders,
  searchObsidianNotes,
  type ObsidianFileEntry,
} from '@/services/obsidianGitHubService';
import { useWorldStore } from '@/store/useWorldStore';
import {
  CITIZEN_PROFESSION_META,
  type AiReminderOperation,
  type Continent,
  type DailyActivityRecord,
  type SmartReminder,
  type WorldNode,
} from '@/types/world';
import { ChatMarkdownContent } from './ChatMarkdownContent';
import { LectureListenPanel } from './LectureListenPanel';
import { formatLectureClock, useLectureListenState } from '@/services/lectureListenService';

const EMPTY_CITIZENS: readonly never[] = [];
const EMPTY_DAILY_STATS: Readonly<Record<string, DailyActivityRecord>> = {};
const EMPTY_CHAT_HISTORIES: Readonly<Record<string, readonly ResidentChatMessage[]>> = {};
const EMPTY_MESSAGES: readonly ResidentChatMessage[] = [];
const EMPTY_REMINDERS: readonly SmartReminder[] = [];
const MAX_ATTACHED_NOTES = 10;

function normalizeNodeTitleKey(title: string): string {
  return title.trim().slice(0, 32).toLowerCase().replace(/[\s，。！？、,.!?：:「」《》""'']+/g, '');
}

/** 计算紧邻指定城邦（或大陆中心）且不与既有节点重叠的灯塔落位坐标 */
function computeBeaconSpot(
  continentNodes: readonly WorldNode[],
  anchorCity: WorldNode | null,
): { readonly x: number; readonly y: number } {
  const cx = anchorCity ? anchorCity.x : 0;
  const cy = anchorCity ? anchorCity.y : 0;
  const rings = anchorCity ? [118, 154, 192, 232] : [88, 132, 176, 224];
  const minGap = 68;
  const seedOffset = (continentNodes.length * 1.15) % (Math.PI * 2);

  for (const r of rings) {
    const steps = 12;
    for (let i = 0; i < steps; i += 1) {
      const angle = seedOffset + (i * Math.PI * 2) / steps;
      const x = Math.round(cx + Math.cos(angle) * r);
      const y = Math.round(cy + Math.sin(angle) * r * (anchorCity ? 0.78 : 0.72));
      const overlaps = continentNodes.some((n) => Math.hypot(n.x - x, n.y - y) < minGap);
      if (!overlaps) {
        return { x, y };
      }
    }
  }
  const fallbackAngle = (continentNodes.length * 2.39996 + 0.5) % (Math.PI * 2);
  const fallbackR = anchorCity ? 140 : 110;
  return {
    x: Math.round(cx + Math.cos(fallbackAngle) * fallbackR),
    y: Math.round(cy + Math.sin(fallbackAngle) * fallbackR * 0.76),
  };
}

const INTENT_CHIPS: readonly {
  readonly id: ResidentActionIntent;
  readonly label: string;
  readonly placeholder: string;
}[] = [
  {
    id: 'chat',
    label: '💬 自由对话',
    placeholder: '和居民聊聊学习困惑、主城日常，或直接说想做什么...',
  },
  {
    id: 'beacon',
    label: '🏮 辅助提灯塔',
    placeholder: '输入你模糊的疑问/章节主题（或 @ 引用 Obsidian 笔记），我帮你拆成灯塔问题...',
  },
  {
    id: 'keypoints',
    label: '⚡ 水课划重点',
    placeholder: '粘贴水课 PPT / 讲义文字，或在上方 @ 勾选 Obsidian 笔记，我帮你提炼核心考点...',
  },
  {
    id: 'schedule',
    label: '📅 一句话排期',
    placeholder: '例如：下周三考计网，还有 3 章没看 + 1 份实验，帮我排期拆解...',
  },
  {
    id: 'rollover',
    label: '🩹 顺延拆小',
    placeholder: '可直接点击发送，帮我把顺延任务切成 3 个 15 分钟微小第一步...',
  },
  {
    id: 'reminder',
    label: '🔔 手机提醒',
    placeholder: '如：每天晚上10点提醒我洗澡 / 12.20 24点前交报名 / 明天下午3点开会 / 删掉洗澡提醒...',
  },
];

export function ResidentDialogueDrawer() {
  const isOpen = useWorldStore((s) => s.residentDialogueOpen);
  if (!isOpen) {
    return null;
  }
  return <ResidentDialogueDrawerInner />;
}

function ResidentDialogueDrawerInner() {
  const isOpen = true;
  const initialCitizenId = useWorldStore((s) => s.residentDialogueCitizenId);
  const initialAction = useWorldStore((s) => s.residentDialogueInitialAction);
  const targetBountyId = useWorldStore((s) => s.residentDialogueTargetBountyId);

  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const studyCompanionId = useWorldStore((s) => s.studyCompanionId ?? null);
  const continents = useWorldStore((s) => s.continents);
  const nodes = useWorldStore((s) => s.nodes);
  const bounties = useWorldStore((s) => s.bounties);
  const worldView = useWorldStore((s) => s.worldView);
  const selectedNodeId = useWorldStore((s) => s.selectedNodeId);
  const dailyStatsByDate = useWorldStore((s) => s.dailyStatsByDate ?? EMPTY_DAILY_STATS);
  const granaryState = useWorldStore((s) => s.granaryState);
  const aiSettings = useWorldStore((s) => s.aiSettings ?? DEFAULT_AI_SETTINGS);
  const dailyBriefingCache = useWorldStore((s) => s.dailyBriefingCache ?? null);
  const residentChatHistories = useWorldStore(
    (s) => s.residentChatHistories ?? EMPTY_CHAT_HISTORIES,
  );
  const smartReminders = useWorldStore((s) => s.smartReminders ?? EMPTY_REMINDERS);

  const closeResidentDialogue = useWorldStore((s) => s.closeResidentDialogue);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);
  const setSmartRemindersModalOpen = useWorldStore((s) => s.setSmartRemindersModalOpen);
  const setDailyBriefingCache = useWorldStore((s) => s.setDailyBriefingCache);
  const setResidentChatHistory = useWorldStore((s) => s.setResidentChatHistory);
  const clearSyncedChatHistory = useWorldStore((s) => s.clearResidentChatHistory);
  const markChatMessageActionApplied = useWorldStore((s) => s.markChatMessageActionApplied);
  const addSmartReminder = useWorldStore((s) => s.addSmartReminder);
  const updateSmartReminder = useWorldStore((s) => s.updateSmartReminder);
  const deleteSmartReminder = useWorldStore((s) => s.deleteSmartReminder);
  const createNode = useWorldStore((s) => s.createNode);
  const addAhaNote = useWorldStore((s) => s.addAhaNote);
  const createBounty = useWorldStore((s) => s.createBounty);
  const setBountyScheduledDates = useWorldStore((s) => s.setBountyScheduledDates);
  const updateBounty = useWorldStore((s) => s.updateBounty);
  const setBuildFeedback = useWorldStore((s) => s.setBuildFeedback);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );

  const [activeCitizenId, setActiveCitizenId] = useState<string>('');
  const [targetContinentId, setTargetContinentId] = useState<string>('');
  const [drawerTab, setDrawerTab] = useState<'chat' | 'listen'>(() =>
    initialAction === 'listen' ? 'listen' : 'chat',
  );
  const [intent, setIntent] = useState<ResidentActionIntent>('chat');
  const lectureState = useLectureListenState();
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [briefingCollapsed, setBriefingCollapsed] = useState(false);
  const [loadingBriefing, setLoadingBriefing] = useState(false);
  const [appliedKeys, setAppliedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [linkedCityByMsgId, setLinkedCityByMsgId] = useState<Readonly<Record<string, string>>>({});
  const [actionToast, setActionToast] = useState<string | null>(null);

  // Obsidian @ 笔记引用状态
  const [obsidianPickerOpen, setObsidianPickerOpen] = useState(false);
  const [obsidianSearch, setObsidianSearch] = useState('');
  const [obsidianFiles, setObsidianFiles] = useState<readonly ObsidianFileEntry[]>([]);
  const [loadingObsidianTree, setLoadingObsidianTree] = useState(false);
  const [selectedObsidianFiles, setSelectedObsidianFiles] = useState<readonly ObsidianFileEntry[]>(
    [],
  );

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const activeCitizen = useMemo(() => {
    if (citizens.length === 0) return null;
    return (
      citizens.find((c) => c.id === activeCitizenId) ??
      citizens.find((c) => c.id === initialCitizenId) ??
      citizens.find((c) => c.id === studyCompanionId) ??
      citizens[0]!
    );
  }, [citizens, activeCitizenId, initialCitizenId, studyCompanionId]);

  const activeContinent = useMemo(() => {
    return (
      activeContinents.find((c) => c.id === targetContinentId) ??
      (worldView.kind === 'continent'
        ? activeContinents.find((c) => c.id === worldView.continentId)
        : undefined) ??
      activeContinents[0] ??
      null
    );
  }, [activeContinents, targetContinentId, worldView]);

  const rolledOverBounties = useMemo(() => {
    const todayYmd = getLocalDateString();
    const activeContinentIds = new Set(activeContinents.map((c) => c.id));
    return bounties.filter(
      (b) =>
        !b.isDeleted &&
        b.status === 'active' &&
        (!b.continentId || activeContinentIds.has(b.continentId)) &&
        isTaskRolledOver(b.scheduledDates, false, todayYmd),
    );
  }, [bounties, activeContinents]);

  const targetBounty = useMemo(() => {
    if (targetBountyId) {
      return bounties.find((b) => b.id === targetBountyId && !b.isDeleted) ?? null;
    }
    return rolledOverBounties[0] ?? null;
  }, [bounties, targetBountyId, rolledOverBounties]);

  const aiReady = isAiApiConfigured(aiSettings);
  const obsidianReady = isObsidianConfigured(aiSettings);
  const boundFolders = useMemo(
    () => getContinentBoundFolders(aiSettings, activeContinent?.id),
    [aiSettings, activeContinent?.id],
  );
  const allVaultFolders = useMemo(
    () => listObsidianFolders(obsidianFiles),
    [obsidianFiles],
  );

  // 切换世界视图进入某片大陆时，自动将对话目标大陆同步为当前大陆
  const activeWorldContinentId = worldView.kind === 'continent' ? worldView.continentId : '';
  useEffect(() => {
    if (activeWorldContinentId) {
      setTargetContinentId(activeWorldContinentId);
    }
  }, [activeWorldContinentId]);

  // 打开抽屉时同步目标居民、大陆、意图与历史消息
  useEffect(() => {
    if (!isOpen) return;
    const chosenId =
      initialCitizenId ?? studyCompanionId ?? citizens[0]?.id ?? '';
    setActiveCitizenId(chosenId);
    if (worldView.kind === 'continent') {
      setTargetContinentId(worldView.continentId);
    } else if (!targetContinentId && activeContinents[0]) {
      setTargetContinentId(activeContinents[0].id);
    }
    if (initialAction === 'listen') {
      setDrawerTab('listen');
    } else if (initialAction) {
      setDrawerTab('chat');
      setIntent(initialAction);
    } else {
      setDrawerTab('chat');
      setIntent('chat');
    }
    if (obsidianReady) {
      const cached = getCachedObsidianFiles(aiSettings);
      if (cached.length > 0) {
        setObsidianFiles(cached);
      } else {
        setLoadingObsidianTree(true);
        void fetchObsidianTree(aiSettings)
          .then((res) => {
            if (res.ok) setObsidianFiles(res.files);
          })
          .finally(() => setLoadingObsidianTree(false));
      }
    }
  }, [isOpen, initialCitizenId, initialAction]);

  // 绑定当前居民的多端同步聊天记录（直接订阅 store，另一端发送消息后自动实时刷新）
  const messages = activeCitizen
    ? (residentChatHistories[activeCitizen.id] ?? EMPTY_MESSAGES)
    : EMPTY_MESSAGES;

  // 一次性迁移旧版仅存于 localStorage 的聊天记录至云同步 Store（保留已有记录不丢失）
  const migratedCitizenIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isOpen || !activeCitizen) return;
    if (migratedCitizenIdsRef.current.has(activeCitizen.id)) return;
    migratedCitizenIdsRef.current.add(activeCitizen.id);
    const existingSynced = residentChatHistories[activeCitizen.id];
    if (!existingSynced || existingSynced.length === 0) {
      const legacyLocal = loadCitizenChatHistory(activeCitizen.id);
      if (legacyLocal.length > 0) {
        setResidentChatHistory(activeCitizen.id, legacyLocal);
      }
    }
  }, [isOpen, activeCitizen?.id]);

  // 自动滚动至最新消息
  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending, isOpen]);

  // 当日伴读纪要提醒（按天缓存，无 API Key 自动走本地引擎）
  useEffect(() => {
    if (!isOpen || !activeCitizen) return;
    const todayYmd = getLocalDateString();
    if (dailyBriefingCache && dailyBriefingCache.dateYmd === todayYmd) {
      return;
    }
    let cancelled = false;
    setLoadingBriefing(true);
    void generateDailyBriefing({
      settings: aiSettings,
      ctx: {
        citizen: activeCitizen,
        activeContinent,
        continents: activeContinents,
        nodes,
        bounties,
        dailyStatsByDate,
        granaryState,
        targetBounty,
      },
    })
      .then((res) => {
        if (!cancelled) {
          setDailyBriefingCache(res);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBriefing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeCitizen?.id, dailyBriefingCache?.dateYmd]);

  // 如果是从日程司「拆小顺延任务」直达，自动触发一次顺延拆解
  const autoTriggeredRolloverRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen || !activeCitizen) {
      autoTriggeredRolloverRef.current = null;
      return;
    }
    if (
      initialAction === 'rollover' &&
      targetBounty &&
      autoTriggeredRolloverRef.current !== targetBounty.id
    ) {
      autoTriggeredRolloverRef.current = targetBounty.id;
      void handleSend(
        `请帮我把顺延任务「${targetBounty.title}」拆成 3 个 15 分钟即可开始的微小步骤`,
        'rollover',
      );
    }
  }, [isOpen, initialAction, targetBounty?.id, activeCitizen?.id]);

  const filteredObsidianNotes = useMemo(
    () => searchObsidianNotes(obsidianFiles, obsidianSearch, boundFolders, 40),
    [obsidianFiles, obsidianSearch, boundFolders],
  );

  const quickFolderChips = useMemo(() => {
    const queryLower = obsidianSearch.trim().toLowerCase();
    const otherFolders = allVaultFolders.filter((f) => !boundFolders.includes(f));
    const ordered = [...boundFolders, ...otherFolders];
    if (!queryLower) {
      return ordered.slice(0, 12);
    }
    return ordered
      .filter((f) => f.toLowerCase().includes(queryLower))
      .slice(0, 10);
  }, [boundFolders, allVaultFolders, obsidianSearch]);

  const showToast = (msg: string) => {
    setActionToast(msg);
    setBuildFeedback(msg);
    window.setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  const handleRefreshBriefing = async () => {
    if (!activeCitizen || loadingBriefing) return;
    setLoadingBriefing(true);
    try {
      const fresh = await generateDailyBriefing({
        settings: aiSettings,
        ctx: {
          citizen: activeCitizen,
          activeContinent,
          continents: activeContinents,
          nodes,
          bounties,
          dailyStatsByDate,
          granaryState,
          targetBounty,
        },
      });
      setDailyBriefingCache(fresh);
    } finally {
      setLoadingBriefing(false);
    }
  };

  const handleToggleAttachNote = (file: ObsidianFileEntry) => {
    setSelectedObsidianFiles((prev) => {
      if (prev.some((f) => f.path === file.path)) {
        return prev.filter((f) => f.path !== file.path);
      }
      if (prev.length >= MAX_ATTACHED_NOTES) {
        showToast(`最多可同时引用 ${MAX_ATTACHED_NOTES} 篇 Obsidian 笔记，可先取消不需要的文档`);
        return prev;
      }
      return [...prev, file];
    });
  };

  const handleSend = async (overrideText?: string, overrideIntent?: ResidentActionIntent) => {
    if (!activeCitizen || sending) return;
    const effectiveIntent = overrideIntent ?? intent;
    const rawText = (overrideText ?? inputText).trim();
    const defaultByIntent: Record<ResidentActionIntent, string> = {
      chat: '帮我看看今天的学习节奏吧！',
      beacon:
        selectedObsidianFiles.length > 0
          ? `请结合我引用的笔记帮我提炼 3 个观测灯塔问题`
          : `帮我为「${activeContinent?.name ?? '当前科目'}」提出 3 个启发式观测灯塔问题`,
      keypoints:
        selectedObsidianFiles.length > 0
          ? `请帮我为引用的水课笔记划出核心考点和速通灯塔`
          : '请帮我总结本节内容的核心考点与必做灯塔',
      schedule: '帮我把这周待办均匀排进日程司',
      rollover: targetBounty
        ? `请帮我把顺延任务「${targetBounty.title}」拆成 3 个 15 分钟微小第一步`
        : '帮我看看有没有顺延任务需要拆小',
      reminder: '帮我看看我目前的手机提醒列表',
    };
    const finalInput = rawText || defaultByIntent[effectiveIntent];

    const askContinent = activeContinent;
    const userMsg: ResidentChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: finalInput,
      mode: aiReady ? 'ai' : 'local',
      attachedNotes: selectedObsidianFiles.map((f) => f.name),
      contextContinentId: askContinent?.id ?? null,
      contextContinentName: askContinent?.name,
      createdAt: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMsg];
    setResidentChatHistory(activeCitizen.id, nextMessages);
    saveCitizenChatHistory(activeCitizen.id, nextMessages);
    if (!overrideText) setInputText('');
    setSending(true);

    try {
      const attachedPayloads: AttachedNotePayload[] = [];
      if (obsidianReady && selectedObsidianFiles.length > 0) {
        for (const f of selectedObsidianFiles) {
          const res = await fetchObsidianNoteContent(aiSettings, f);
          if (res.ok && res.content) {
            attachedPayloads.push({
              path: f.path,
              name: f.name,
              content: res.content,
            });
          }
        }
      }

      const reply = await sendResidentDialogue({
        settings: aiSettings,
        intent: effectiveIntent,
        userInput: finalInput,
        history: nextMessages.slice(0, -1),
        ctx: {
          citizen: activeCitizen,
          activeContinent: askContinent,
          continents: activeContinents,
          nodes,
          bounties,
          dailyStatsByDate,
          granaryState,
          targetBounty,
          smartReminders,
        },
        attachedNotes: attachedPayloads,
      });

      // 自动执行 AI 返回的手机提醒增删改操作
      const executedReminderSummary: string[] = [];
      if (reply.actions?.reminderOps && reply.actions.reminderOps.length > 0) {
        const executeOp = (op: AiReminderOperation) => {
          const latestReminders = useWorldStore.getState().smartReminders ?? [];
          const findTarget = (): SmartReminder | null => {
            if (op.reminderId) {
              const byId = latestReminders.find((r) => r.id === op.reminderId);
              if (byId) return byId;
            }
            const kw = (op.matchTitle || op.title || '').trim().toLowerCase();
            if (!kw) return null;
            return (
              latestReminders.find((r) => r.title.toLowerCase() === kw) ??
              latestReminders.find((r) => r.title.toLowerCase().includes(kw)) ??
              latestReminders.find((r) => kw.includes(r.title.toLowerCase())) ??
              null
            );
          };

          if (op.action === 'create') {
            const title = (op.title ?? '').trim();
            if (!title) return;
            const kind =
              op.kind ??
              (op.deadlineAt ? 'deadline' : op.eventStartAt ? 'event' : 'daily');
            const created = addSmartReminder({
              title,
              note: op.note,
              kind,
              enabled: op.enabled ?? true,
              dailyTime: op.dailyTime,
              repeatWeekdays: op.repeatWeekdays,
              deadlineAt: op.deadlineAt,
              intervalHours: op.intervalHours,
              eventStartAt: op.eventStartAt,
              eventEndAt: op.eventEndAt,
              leadMinutes: op.leadMinutes,
              createdBy: 'ai',
            });
            const detail =
              created.kind === 'daily'
                ? `每日 ${created.dailyTime ?? '22:00'}`
                : created.kind === 'deadline'
                  ? `截止 ${(created.deadlineAt ?? '').replace('T', ' ')}（每${created.intervalHours ?? 12}h低频）`
                  : `${(created.eventStartAt ?? '').replace('T', ' ')} 前 ${(created.leadMinutes ?? [30, 10]).join('/')} 分钟`;
            executedReminderSummary.push(`+ 新增提醒「${created.title}」（${detail}）`);
          } else if (op.action === 'update') {
            const target = findTarget();
            if (!target) {
              executedReminderSummary.push(`未找到待修改的提醒「${op.matchTitle ?? op.title ?? ''}」`);
              return;
            }
            const updated = updateSmartReminder(target.id, {
              ...(op.title ? { title: op.title } : {}),
              ...(op.note !== undefined ? { note: op.note } : {}),
              ...(op.kind ? { kind: op.kind } : {}),
              ...(op.enabled !== undefined ? { enabled: op.enabled } : {}),
              ...(op.dailyTime ? { dailyTime: op.dailyTime } : {}),
              ...(op.repeatWeekdays !== undefined ? { repeatWeekdays: op.repeatWeekdays } : {}),
              ...(op.deadlineAt ? { deadlineAt: op.deadlineAt } : {}),
              ...(op.intervalHours !== undefined ? { intervalHours: op.intervalHours } : {}),
              ...(op.eventStartAt ? { eventStartAt: op.eventStartAt } : {}),
              ...(op.eventEndAt !== undefined ? { eventEndAt: op.eventEndAt } : {}),
              ...(op.leadMinutes !== undefined ? { leadMinutes: op.leadMinutes } : {}),
            });
            if (updated) {
              executedReminderSummary.push(`✎ 已修改提醒「${updated.title}」`);
            }
          } else if (op.action === 'delete') {
            const target = findTarget();
            if (!target) {
              executedReminderSummary.push(`未找到待删除的提醒「${op.matchTitle ?? op.title ?? ''}」`);
              return;
            }
            if (deleteSmartReminder(target.id)) {
              executedReminderSummary.push(`× 已删除提醒「${target.title}」`);
            }
          }
        };

        for (const op of reply.actions.reminderOps) {
          executeOp(op);
        }
        if (executedReminderSummary.length > 0) {
          showToast(`🔔 ${executedReminderSummary[0]}${executedReminderSummary.length > 1 ? ` 等 ${executedReminderSummary.length} 项` : ''}`);
        }
      }

      const stampedReply: ResidentChatMessage = {
        ...reply,
        contextContinentId: askContinent?.id ?? null,
        contextContinentName: askContinent?.name,
        ...(executedReminderSummary.length > 0 ? { executedReminderSummary } : {}),
      };
      const updated = [...nextMessages, stampedReply];
      setResidentChatHistory(activeCitizen.id, updated);
      saveCitizenChatHistory(activeCitizen.id, updated);
    } finally {
      setSending(false);
    }
  };

  // --- 一键落盘动作处理器（严格锁定提问大陆 + 关联城邦环绕落位 + 持久防重复种植） ---
  const resolveLockedContinentForMsg = (msg: ResidentChatMessage) =>
    msg.contextContinentId !== undefined
      ? msg.contextContinentId
        ? activeContinents.find((c) => c.id === msg.contextContinentId) ?? null
        : null
      : activeContinent;

  const handlePlantBeacon = (
    key: string,
    beacon: AiBeaconSuggestion,
    msg: ResidentChatMessage,
    linkedCityId?: string,
    silent = false,
  ): boolean => {
    const targetContinent = resolveLockedContinentForMsg(msg);
    if (!targetContinent) {
      if (!silent) {
        showToast(
          msg.contextContinentName
            ? `提问时所在的大陆「${msg.contextContinentName}」已不存在，请先在目标大陆重新提问`
            : '请先选定目标科目大陆后再种灯塔',
        );
      }
      return false;
    }

    // 实时读取最新 store 节点列表，防止连点、重开抽屉或跨端重复种植
    const latestNodes = useWorldStore.getState().nodes;
    const existingInCont = latestNodes.filter(
      (n) => !n.isDeleted && n.continentId === targetContinent.id,
    );
    const titleKey = normalizeNodeTitleKey(beacon.title);
    const alreadyExists = existingInCont.some(
      (n) => normalizeNodeTitleKey(n.title) === titleKey,
    );
    if (alreadyExists || appliedKeys.has(key) || msg.appliedActionKeys?.includes(key)) {
      setAppliedKeys((prev) => new Set([...prev, key]));
      if (activeCitizen) {
        markChatMessageActionApplied(activeCitizen.id, msg.id, key);
      }
      if (!silent) {
        showToast(`「${targetContinent.name}」已存在同名灯塔「${beacon.title.slice(0, 32)}」，已自动防重跳过`);
      }
      return false;
    }

    const anchorCity = linkedCityId
      ? existingInCont.find((n) => n.id === linkedCityId && n.nodeType === 'city') ?? null
      : null;
    const spot = computeBeaconSpot(existingInCont, anchorCity);

    createNode({
      continentId: targetContinent.id,
      nodeType: 'beacon',
      title: beacon.title.slice(0, 32),
      description: beacon.description,
      x: spot.x,
      y: spot.y,
      fogRadius: 195,
    });
    setAppliedKeys((prev) => new Set([...prev, key]));
    if (activeCitizen) {
      markChatMessageActionApplied(activeCitizen.id, msg.id, key);
    }
    if (!silent) {
      showToast(
        anchorCity
          ? `🏮 已在「${targetContinent.name} › ${anchorCity.title}」周围种下灯塔「${beacon.title}」！`
          : `🏮 已在提问大陆「${targetContinent.name}」种下观测灯塔「${beacon.title}」！`,
      );
    }
    return true;
  };

  const handlePlantAllBeacons = (
    msg: ResidentChatMessage,
    beacons: readonly AiBeaconSuggestion[],
    linkedCityId?: string,
  ) => {
    const targetContinent = resolveLockedContinentForMsg(msg);
    if (!targetContinent) {
      showToast('目标大陆不存在，无法一键种植');
      return;
    }
    let plantedCount = 0;
    let skippedCount = 0;
    beacons.forEach((b, idx) => {
      const k = `${msg.id}-beacon-${idx}`;
      const ok = handlePlantBeacon(k, b, msg, linkedCityId, true);
      if (ok) plantedCount += 1;
      else skippedCount += 1;
    });
    const anchorCity = linkedCityId
      ? useWorldStore
          .getState()
          .nodes.find((n) => n.id === linkedCityId && !n.isDeleted && n.nodeType === 'city') ?? null
      : null;
    if (plantedCount > 0) {
      showToast(
        anchorCity
          ? `🏮 已在「${targetContinent.name} › ${anchorCity.title}」周围一键种下 ${plantedCount} 座灯塔${skippedCount > 0 ? `（跳过 ${skippedCount} 座已存在）` : ''}！`
          : `🏮 已在「${targetContinent.name}」一键种下 ${plantedCount} 座灯塔${skippedCount > 0 ? `（跳过 ${skippedCount} 座已存在）` : ''}！`,
      );
    } else {
      showToast('这组推荐灯塔均已种下，未重复种植');
    }
  };

  const handlePlantLectureBeacons = (
    beacons: readonly AiBeaconSuggestion[],
    anchorCityId: string,
    targetContinent: Continent | null,
  ) => {
    const target = targetContinent ?? activeContinent ?? activeContinents[0] ?? null;
    if (!target) {
      showToast('请先在设置中创建至少一片科目大陆后再种植灯塔');
      return;
    }
    let plantedCount = 0;
    let skippedCount = 0;
    for (const beacon of beacons) {
      const latestNodes = useWorldStore.getState().nodes;
      const existingInCont = latestNodes.filter(
        (n) => !n.isDeleted && n.continentId === target.id,
      );
      const titleKey = normalizeNodeTitleKey(beacon.title);
      if (existingInCont.some((n) => normalizeNodeTitleKey(n.title) === titleKey)) {
        skippedCount += 1;
        continue;
      }
      const anchorCity = anchorCityId
        ? existingInCont.find((n) => n.id === anchorCityId && n.nodeType === 'city') ?? null
        : null;
      const spot = computeBeaconSpot(existingInCont, anchorCity);
      createNode({
        continentId: target.id,
        nodeType: 'beacon',
        title: beacon.title.slice(0, 32),
        description: beacon.description,
        x: spot.x,
        y: spot.y,
        fogRadius: 195,
      });
      plantedCount += 1;
    }
    if (plantedCount > 0) {
      showToast(
        `🏮 已从水课纪要一键种下 ${plantedCount} 座灯塔至「${target.name}」${skippedCount > 0 ? `（跳过 ${skippedCount} 座已存在）` : ''}！`,
      );
    } else {
      showToast('这组课堂推荐灯塔均已存在，未重复种植');
    }
  };

  const handleSaveKeypointsToAha = (key: string, keypoints: readonly AiKeypointSuggestion[]) => {
    const summaryText = keypoints.map((kp, i) => `${i + 1}. ${kp.title}：${kp.summary}`).join('\n');
    const targetNode =
      (selectedNodeId ? nodes.find((n) => n.id === selectedNodeId && !n.isDeleted) : null) ??
      (activeContinent
        ? nodes.find((n) => !n.isDeleted && n.continentId === activeContinent.id)
        : null) ??
      nodes.find((n) => !n.isDeleted) ??
      null;

    if (targetNode) {
      addAhaNote(targetNode.id, `【水课核心考点】\n${summaryText}`);
      setAppliedKeys((prev) => new Set([...prev, key]));
      showToast(`✨ 已将 ${keypoints.length} 条考点存入节点「${targetNode.title}」的 Aha 笔记！`);
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(summaryText);
      setAppliedKeys((prev) => new Set([...prev, key]));
      showToast('📋 已复制核心考点至剪贴板！');
    }
  };

  const handleApplySchedule = (key: string, proposal: AiScheduleProposal) => {
    const deadlineIso = `${proposal.deadlineYmd}T23:59:59`;
    const created = createBounty({
      bountyKind: 'study_plan',
      studySubKind: 'review',
      continentId: activeContinent?.id ?? null,
      cityNodeId: '',
      title: proposal.title.slice(0, 36),
      description: proposal.description,
      deadline: deadlineIso,
      difficulty: proposal.difficulty,
      customSubtasks: proposal.subtasks.map((st) => ({
        id: generateUUID(),
        title: st.slice(0, 48),
        completed: false,
      })),
    });
    if (proposal.scheduledDates.length > 0) {
      setBountyScheduledDates(created.id, proposal.scheduledDates);
    }
    setAppliedKeys((prev) => new Set([...prev, key]));
    showToast(
      `📅 已创建赏金「${created.title}」（含 ${proposal.subtasks.length} 步）并写入星历日程司！`,
    );
  };

  const handleApplyRolloverSteps = (key: string, breakdown: AiRolloverBreakdown) => {
    const existing = bounties.find((b) => b.id === breakdown.bountyId && !b.isDeleted);
    if (!existing) {
      showToast('未找到对应的顺延赏金任务');
      return;
    }
    const existingSubs = existing.customSubtasks ?? [];
    const newSubs = breakdown.microSteps.map((step) => ({
      id: generateUUID(),
      title: step.slice(0, 56),
      completed: false,
    }));
    updateBounty(existing.id, {
      customSubtasks: [...existingSubs, ...newSubs],
    });
    setAppliedKeys((prev) => new Set([...prev, key]));
    showToast(`🩹 已为「${existing.title}」写入 ${newSubs.length} 个 15 分钟微小启动步骤！`);
  };

  const activeChip = INTENT_CHIPS.find((c) => c.id === intent) ?? INTENT_CHIPS[0]!;
  const cMeta = activeCitizen ? getCitizenOutfitMeta(activeCitizen.outfit) : null;
  const cLvl = activeCitizen ? getCitizenLevelInfo(activeCitizen.exp) : null;
  const cAff = activeCitizen ? getCitizenAffinityInfo(activeCitizen.affinity) : null;
  const cProf = activeCitizen
    ? CITIZEN_PROFESSION_META[activeCitizen.profession ?? 'novice']
    : null;

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-[#040712]/65 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeResidentDialogue();
      }}
    >
      <aside className="flex h-full w-full max-w-xl flex-col border-l border-[#F4EFE6]/16 bg-gradient-to-b from-[#0D1426] via-[#0A1020] to-[#080D1B] text-[#F4EFE6] shadow-[0_0_60px_rgba(0,0,0,0.75)]">
        {/* 顶部居民档案与模式状态栏 */}
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#F4EFE6]/12 bg-[#0B1224]/95 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {cMeta && activeCitizen && (
              <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#F59E0B]/45 bg-[#070B16]">
                <img
                  src={cMeta.avatarPath}
                  alt={activeCitizen.name}
                  className="h-9 w-9 object-contain"
                />
                {cLvl && (
                  <span className="absolute -bottom-1 -right-1 rounded-full bg-[#F59E0B] px-1.5 py-0.2 text-[9px] font-bold text-[#070B16]">
                    Lv.{cLvl.level}
                  </span>
                )}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {citizens.length > 1 ? (
                  <select
                    value={activeCitizen?.id ?? ''}
                    onChange={(e) => setActiveCitizenId(e.target.value)}
                    className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-0.5 text-sm font-bold text-white focus:border-[#38BDF8] focus:outline-none"
                  >
                    {citizens.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {CITIZEN_PROFESSION_META[c.profession ?? 'novice'].label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-sm font-bold text-white">
                    {activeCitizen?.name ?? '伴读伙伴'}
                  </span>
                )}
                {cProf && (
                  <span className={`rounded-full border px-1.5 py-0.5 text-[9.5px] ${cProf.accentClass}`}>
                    {cProf.icon} {cProf.label}
                  </span>
                )}
                {cAff && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-300">
                    <Heart className="h-2.5 w-2.5 fill-rose-400" />
                    {cAff.affinity}
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => {
                    closeResidentDialogue();
                    setSettingsOpen(true, 'ai');
                  }}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition ${
                    aiReady
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                      : 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#BAE6FD] hover:bg-[#38BDF8]/22'
                  }`}
                >
                  {aiReady ? <Sparkles className="h-2.5 w-2.5" /> : <Zap className="h-2.5 w-2.5" />}
                  <span>
                    {aiReady ? `AI 伴学 · ${aiSettings.model.split('/').pop()}` : '本地零费用模式 · 点此配 AI'}
                  </span>
                </button>
                {activeContinents.length > 0 && (
                  <select
                    value={activeContinent?.id ?? ''}
                    onChange={(e) => setTargetContinentId(e.target.value)}
                    title="选择生成灯塔/归属赏金的目标科目大陆"
                    className="max-w-[130px] rounded-full border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-0.5 text-[10px] text-[#CBD5E1] focus:border-[#38BDF8] focus:outline-none"
                  >
                    {activeContinents.map((cont) => (
                      <option key={cont.id} value={cont.id}>
                        大陆：{cont.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              title="管理手机提醒事件（手动或由 AI 自动增删改）"
              onClick={() => setSmartRemindersModalOpen(true)}
              className="relative rounded-lg p-1.5 text-[#FDE68A] transition hover:bg-white/10 hover:text-white"
            >
              <Bell className="h-3.5 w-3.5" />
              {smartReminders.filter((r) => r.enabled).length > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#F59E0B] px-1 font-mono text-[8.5px] font-bold text-[#070B16]">
                  {smartReminders.filter((r) => r.enabled).length}
                </span>
              )}
            </button>
            {messages.length > 0 && activeCitizen && (
              <button
                type="button"
                title="清空与当前居民的对话记录（同步至云端）"
                onClick={() => {
                  clearCitizenChatHistory(activeCitizen.id);
                  clearSyncedChatHistory(activeCitizen.id);
                }}
                className="rounded-lg p-1.5 text-[#94A3B8] transition hover:bg-white/10 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              title="打开 AI 与 Obsidian 笔记设置"
              onClick={() => {
                closeResidentDialogue();
                setSettingsOpen(true, 'ai');
              }}
              className="rounded-lg p-1.5 text-[#94A3B8] transition hover:bg-white/10 hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={closeResidentDialogue}
              aria-label="关闭居民对话"
              className="rounded-lg p-1.5 text-[#94A3B8] transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 顶层双模式切换：居民伴读对话 <-> 水课代听工作台 */}
        <div className="flex shrink-0 items-center gap-1.5 border-b border-[#F4EFE6]/10 bg-[#0A1122] px-4 py-2">
          <button
            type="button"
            onClick={() => setDrawerTab('chat')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
              drawerTab === 'chat'
                ? 'bg-[#38BDF8]/22 text-white ring-1 ring-[#38BDF8]/50'
                : 'bg-white/[0.04] text-[#94A3B8] hover:text-white'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>居民伴读对话</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawerTab('listen')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
              drawerTab === 'listen'
                ? 'bg-amber-500/22 text-amber-100 ring-1 ring-amber-400/55'
                : 'bg-white/[0.04] text-[#94A3B8] hover:text-white'
            }`}
          >
            <Mic className="h-3.5 w-3.5 text-amber-300" />
            <span>水课代听</span>
            {(lectureState.status === 'listening' || lectureState.status === 'paused') && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 px-1.5 py-0.2 font-mono text-[10px] text-rose-200 ring-1 ring-rose-400/40">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                {formatLectureClock(lectureState.elapsedSec)}
              </span>
            )}
          </button>
        </div>

        {drawerTab === 'listen' ? (
          <>
            {actionToast && (
              <div className="mx-4 mt-2.5 shrink-0 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-medium text-emerald-100">
                {actionToast}
              </div>
            )}
            <LectureListenPanel
              activeCitizen={activeCitizen}
              activeContinent={activeContinent}
              onPlantBeacons={handlePlantLectureBeacons}
              onOpenAiSettings={() => {
                closeResidentDialogue();
                setSettingsOpen(true, 'ai');
              }}
              onSwitchToChat={() => setDrawerTab('chat')}
              onToast={showToast}
            />
          </>
        ) : (
          <>
        {/* 伴读每日纪要提醒卡片（按天缓存） */}
        <div className="shrink-0 border-b border-[#F4EFE6]/10 bg-[#0F1830]/75 px-4 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setBriefingCollapsed((v) => !v)}
              className="flex min-w-0 items-center gap-1.5 text-left text-[11.5px] font-bold text-[#FDE68A]"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
              <span className="truncate">
                {dailyBriefingCache?.headline ?? `${activeCitizen?.name ?? '伴读'}的今日纪要提醒`}
              </span>
              {dailyBriefingCache && (
                <span className="rounded bg-white/10 px-1.5 py-0.2 text-[9px] font-normal text-[#CBD5E1]">
                  {dailyBriefingCache.mode === 'ai' ? 'AI' : '本地'}
                </span>
              )}
              {briefingCollapsed ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
              )}
            </button>
            <button
              type="button"
              disabled={loadingBriefing}
              onClick={() => void handleRefreshBriefing()}
              title="重新生成今日纪要提醒"
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#F4EFE6]/12 bg-white/5 px-2 py-0.5 text-[10px] text-[#CBD5E1] transition hover:bg-white/12 disabled:opacity-45"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${loadingBriefing ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>

          {!briefingCollapsed && (
            <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-[#CBD5E1]">
              {loadingBriefing && !dailyBriefingCache ? (
                <div className="text-[#94A3B8]">正在为你翻阅昨日顿悟与今日星历排期...</div>
              ) : (
                (dailyBriefingCache?.bullets ?? []).map((b, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <span className="mt-0.5 text-[#F59E0B]">•</span>
                    <span>{b}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* 操作反馈提示条 */}
        {actionToast && (
          <div className="shrink-0 border-b border-emerald-400/30 bg-emerald-500/15 px-4 py-1.5 text-[11px] font-medium text-emerald-100">
            {actionToast}
          </div>
        )}

        {/* 对话消息流 */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-xs">
          {messages.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0B1224]/70 p-4 text-center">
              <div className="text-sm font-bold text-white">
                {activeCitizen?.name ?? '伴读伙伴'} 正在主城灯火下等你聊天
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#94A3B8]">
                {aiReady
                  ? '已连接 AI 大模型，可直接问概念、引用 Obsidian 笔记提灯塔、粘贴水课讲义划重点，或一句话安排日程！'
                  : '当前为零费用本地伴学模式（无需 API Key）：点下方快捷工具即可从文本/Obsidian 笔记自动提取灯塔与水课考点、解析中文排期、拆解顺延任务！'}
              </p>
              {rolledOverBounties.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIntent('rollover');
                    void handleSend(
                      `请帮我把顺延任务「${rolledOverBounties[0]!.title}」拆成 3 个 15 分钟微小第一步`,
                      'rollover',
                    );
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-400/45 bg-fuchsia-500/18 px-3 py-1.5 text-[11px] font-semibold text-fuchsia-100 transition hover:bg-fuchsia-500/28"
                >
                  <span>🩹 发现 {rolledOverBounties.length} 项顺延任务，一键让 TA 帮你切小</span>
                </button>
              )}
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 leading-relaxed ${
                      isUser
                        ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/40'
                        : 'border border-[#F4EFE6]/12 bg-[#111B33]/90 text-[#F4EFE6]'
                    }`}
                  >
                    {msg.attachedNotes && msg.attachedNotes.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1">
                        {msg.attachedNotes.map((n) => (
                          <span
                            key={n}
                            className="inline-flex items-center gap-1 rounded-md bg-violet-500/25 px-1.5 py-0.5 text-[10px] text-violet-100"
                          >
                            <FileText className="h-2.5 w-2.5" />@{n}
                          </span>
                        ))}
                      </div>
                    )}
                    <ChatMarkdownContent content={msg.content} isUser={isUser} />
                    {msg.fallbackNotice && (
                      <div className="mt-1.5 rounded-lg border border-amber-400/35 bg-amber-500/12 px-2 py-1 text-[10px] text-amber-200">
                        ⚠️ {msg.fallbackNotice}
                      </div>
                    )}
                  </div>

                  {/* AI 自动执行手机提醒增删改结果卡片 */}
                  {!isUser &&
                    msg.executedReminderSummary &&
                    msg.executedReminderSummary.length > 0 && (
                      <div className="w-full max-w-[95%] space-y-1.5 rounded-2xl border border-[#F59E0B]/40 bg-[#1B1526]/92 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#FDE68A]">
                            <Bell className="h-3.5 w-3.5 text-[#F59E0B]" />
                            <span>已自动更新手机提醒（同步至手机端推送）</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSmartRemindersModalOpen(true)}
                            className="shrink-0 rounded-lg bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 hover:bg-[#F59E0B]/35"
                          >
                            管理全部提醒
                          </button>
                        </div>
                        <div className="space-y-1 text-[11px] text-[#E2E8F0]">
                          {msg.executedReminderSummary.map((line, i) => (
                            <div
                              key={i}
                              className="rounded-lg bg-[#0D0A18]/75 px-2 py-1"
                            >
                              {line}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* 结构化可执行动作卡片 */}
                  {!isUser && msg.actions && (
                    <div className="w-full max-w-[95%] space-y-2">
                      {/* 1. 灯塔问题建议卡片（锁定提问大陆 + 关联城邦环绕落位 + 持久防重复种植） */}
                      {msg.actions.beacons && msg.actions.beacons.length > 0 && (() => {
                        const lockedContinent = resolveLockedContinentForMsg(msg);
                        const lockedName =
                          lockedContinent?.name ??
                          msg.contextContinentName ??
                          activeContinent?.name ??
                          '当前大陆';
                        const continentNodes = lockedContinent
                          ? nodes.filter(
                              (n) => !n.isDeleted && n.continentId === lockedContinent.id,
                            )
                          : [];
                        const continentCities = continentNodes.filter(
                          (n) => n.nodeType === 'city',
                        );
                        const existingTitleKeys = new Set(
                          continentNodes.map((n) => normalizeNodeTitleKey(n.title)),
                        );
                        const selectedCityForMsg =
                          linkedCityByMsgId[msg.id] !== undefined
                            ? linkedCityByMsgId[msg.id]!
                            : selectedNodeId &&
                                continentCities.some((c) => c.id === selectedNodeId)
                              ? selectedNodeId
                              : '';
                        const unplantedCount = msg.actions.beacons.filter((b, idx) => {
                          const k = `${msg.id}-beacon-${idx}`;
                          return (
                            !appliedKeys.has(k) &&
                            !msg.appliedActionKeys?.includes(k) &&
                            !existingTitleKeys.has(normalizeNodeTitleKey(b.title))
                          );
                        }).length;

                        return (
                          <div className="space-y-2 rounded-2xl border border-[#38BDF8]/30 bg-[#0A1428]/90 p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#7DD3FC]">
                                <Compass className="h-3.5 w-3.5 shrink-0" />
                                <span>推荐观测灯塔（锁定大陆「{lockedName}」）</span>
                              </div>
                              {lockedContinent && msg.actions.beacons.length > 1 && (
                                <button
                                  type="button"
                                  disabled={unplantedCount === 0}
                                  onClick={() =>
                                    handlePlantAllBeacons(
                                      msg,
                                      msg.actions!.beacons!,
                                      selectedCityForMsg || undefined,
                                    )
                                  }
                                  className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                                    unplantedCount === 0
                                      ? 'bg-emerald-500/20 text-emerald-200'
                                      : 'bg-gradient-to-r from-[#38BDF8] to-sky-400 text-[#061224] hover:brightness-110'
                                  }`}
                                >
                                  {unplantedCount === 0
                                    ? '✓ 全部已种下'
                                    : `一键全部种植 (${unplantedCount})`}
                                </button>
                              )}
                            </div>

                            {/* 关联城邦选择器：选定后自动将灯塔环绕种在该城邦周围 */}
                            {lockedContinent && continentCities.length > 0 && (
                              <div className="flex items-center gap-1.5 rounded-xl border border-[#F59E0B]/28 bg-[#0E1830]/90 px-2 py-1.5">
                                <Castle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                                <span className="shrink-0 text-[10.5px] font-semibold text-[#FDE68A]">
                                  关联城邦：
                                </span>
                                <select
                                  value={selectedCityForMsg}
                                  onChange={(e) =>
                                    setLinkedCityByMsgId((prev) => ({
                                      ...prev,
                                      [msg.id]: e.target.value,
                                    }))
                                  }
                                  className="min-w-0 flex-1 rounded-lg border border-[#F4EFE6]/15 bg-[#070B16] px-2 py-0.5 text-[10.5px] text-white focus:border-[#F59E0B] focus:outline-none"
                                >
                                  <option value="">自由分布（大陆中心附近）</option>
                                  {continentCities.map((city) => (
                                    <option key={city.id} value={city.id}>
                                      种在「{city.title}」周围
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {msg.actions.beacons.map((b, idx) => {
                              const k = `${msg.id}-beacon-${idx}`;
                              const alreadyOnMap = existingTitleKeys.has(
                                normalizeNodeTitleKey(b.title),
                              );
                              const done =
                                appliedKeys.has(k) ||
                                Boolean(msg.appliedActionKeys?.includes(k)) ||
                                alreadyOnMap;
                              return (
                                <div
                                  key={k}
                                  className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#101C36]/90 px-2.5 py-2"
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-white">{b.title}</div>
                                    <div className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                                      {b.description}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={done || !lockedContinent}
                                    onClick={() =>
                                      handlePlantBeacon(
                                        k,
                                        b,
                                        msg,
                                        selectedCityForMsg || undefined,
                                      )
                                    }
                                    className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[10.5px] font-bold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                                      done
                                        ? 'bg-emerald-500/20 text-emerald-200'
                                        : 'bg-[#38BDF8]/25 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 hover:bg-[#38BDF8]/35'
                                    }`}
                                  >
                                    {done ? (
                                      <span className="inline-flex items-center gap-1">
                                        <Check className="h-3 w-3" />{' '}
                                        {alreadyOnMap ? '已有同名灯塔' : '已种下'}
                                      </span>
                                    ) : (
                                      '+ 种为灯塔'
                                    )}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}

                      {/* 2. 水课核心考点卡片 */}
                      {msg.actions.keypoints && msg.actions.keypoints.length > 0 && (
                        <div className="space-y-1.5 rounded-2xl border border-[#F59E0B]/35 bg-[#191426]/90 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#FDE68A]">
                              <Flame className="h-3.5 w-3.5 text-[#F59E0B]" />
                              <span>核心考点提炼（{msg.actions.keypoints.length} 条）</span>
                            </div>
                            {(() => {
                              const k = `${msg.id}-kp`;
                              const done = appliedKeys.has(k);
                              return (
                                <button
                                  type="button"
                                  disabled={done}
                                  onClick={() =>
                                    handleSaveKeypointsToAha(k, msg.actions!.keypoints!)
                                  }
                                  className={`rounded-lg px-2.5 py-1 text-[10.5px] font-bold transition ${
                                    done
                                      ? 'bg-emerald-500/20 text-emerald-200'
                                      : 'bg-[#F59E0B]/25 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45 hover:bg-[#F59E0B]/35'
                                  }`}
                                >
                                  {done ? '✓ 已存入 Aha' : '存入 Aha 笔记'}
                                </button>
                              );
                            })()}
                          </div>
                          <div className="space-y-1">
                            {msg.actions.keypoints.map((kp, idx) => (
                              <div
                                key={idx}
                                className="rounded-lg bg-[#0B1020]/80 px-2.5 py-1.5 text-[11px]"
                              >
                                <strong className="text-[#FEF3C7]">{idx + 1}. {kp.title}：</strong>
                                <span className="text-[#CBD5E1]">{kp.summary}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 3. 一句话排期与赏金提案卡片 */}
                      {msg.actions.schedule && (() => {
                        const sc = msg.actions.schedule;
                        const k = `${msg.id}-schedule`;
                        const done = appliedKeys.has(k);
                        return (
                          <div className="space-y-2 rounded-2xl border border-emerald-400/35 bg-[#0C1D24]/90 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-emerald-200">
                                <CalendarPlus className="h-3.5 w-3.5" />
                                <span>排期提案：{sc.title}</span>
                              </div>
                              <span className="font-mono text-[10px] text-[#FDE68A]">
                                截止 {sc.deadlineYmd}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1 text-[10px]">
                              {sc.scheduledDates.map((d) => (
                                <span
                                  key={d}
                                  className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-emerald-200"
                                >
                                  {d}
                                </span>
                              ))}
                            </div>
                            <div className="space-y-1 text-[11px] text-[#CBD5E1]">
                              {sc.subtasks.map((st, idx) => (
                                <div key={idx}>• {st}</div>
                              ))}
                            </div>
                            <button
                              type="button"
                              disabled={done}
                              onClick={() => handleApplySchedule(k, sc)}
                              className={`w-full rounded-xl py-1.5 text-xs font-bold transition ${
                                done
                                  ? 'bg-emerald-500/20 text-emerald-200'
                                  : 'bg-gradient-to-r from-emerald-400 to-teal-500 text-[#052018] hover:brightness-110'
                              }`}
                            >
                              {done ? '✓ 已建赏金并写入星历日程司' : '一键建赏金并写入星历日程司'}
                            </button>
                          </div>
                        );
                      })()}

                      {/* 4. 顺延任务微小步骤拆解卡片 */}
                      {msg.actions.rolloverBreakdown && (() => {
                        const rb = msg.actions.rolloverBreakdown;
                        const k = `${msg.id}-rollover`;
                        const done = appliedKeys.has(k);
                        return (
                          <div className="space-y-2 rounded-2xl border border-fuchsia-400/40 bg-[#1D1229]/90 p-3">
                            <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-fuchsia-200">
                              <ListChecks className="h-3.5 w-3.5" />
                              <span>微小启动步骤：{rb.bountyTitle}</span>
                            </div>
                            <div className="space-y-1 text-[11px] text-[#E2E8F0]">
                              {rb.microSteps.map((s, idx) => (
                                <div
                                  key={idx}
                                  className="rounded-lg bg-[#0D0A18]/80 px-2.5 py-1.5"
                                >
                                  {idx + 1}. {s}
                                </div>
                              ))}
                            </div>
                            <button
                              type="button"
                              disabled={done}
                              onClick={() => handleApplyRolloverSteps(k, rb)}
                              className={`w-full rounded-xl py-1.5 text-xs font-bold transition ${
                                done
                                  ? 'bg-emerald-500/20 text-emerald-200'
                                  : 'bg-gradient-to-r from-fuchsia-400 to-pink-500 text-[#1D0720] hover:brightness-110'
                              }`}
                            >
                              {done ? '✓ 已写入赏金自定义子步骤' : '一键写入该赏金的子步骤'}
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })
          )}
          {sending && (
            <div className="inline-flex items-center gap-2 rounded-2xl border border-[#F4EFE6]/12 bg-[#111B33]/85 px-3.5 py-2 text-[11px] text-[#BAE6FD]">
              <Sparkles className="h-3.5 w-3.5 animate-pulse text-[#F59E0B]" />
              <span>{activeCitizen?.name ?? '居民'} 正在思考整理中...</span>
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* 底部工具栏：4 大意图切换 + Obsidian @ 笔记引用 + 输入发送 */}
        <div className="shrink-0 space-y-2 border-t border-[#F4EFE6]/12 bg-[#0A1122]/96 px-3.5 py-3">
          {/* 意图快捷胶囊 */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {INTENT_CHIPS.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setIntent(chip.id)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold transition ${
                  intent === chip.id
                    ? 'border-[#38BDF8]/75 bg-[#38BDF8]/22 text-white'
                    : 'border-[#F4EFE6]/12 bg-[#0F172A]/80 text-[#94A3B8] hover:text-white'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Obsidian 笔记引用栏 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {obsidianReady ? (
              <button
                type="button"
                onClick={() => setObsidianPickerOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition ${
                  obsidianPickerOpen || selectedObsidianFiles.length > 0
                    ? 'border-violet-400/60 bg-violet-500/20 text-violet-100'
                    : 'border-[#F4EFE6]/14 bg-[#0F172A] text-[#CBD5E1] hover:border-violet-400/45'
                }`}
              >
                <FolderGit2 className="h-3 w-3 text-violet-300" />
                <span>
                  @ 引用 Obsidian 笔记
                  {selectedObsidianFiles.length > 0
                    ? ` (${selectedObsidianFiles.length}/${MAX_ATTACHED_NOTES})`
                    : ''}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  closeResidentDialogue();
                  setSettingsOpen(true, 'ai');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-violet-400/35 bg-violet-500/8 px-2 py-1 text-[10.5px] text-violet-200 transition hover:bg-violet-500/18"
              >
                <Paperclip className="h-3 w-3" />
                <span>接入 Obsidian 私人仓库</span>
              </button>
            )}

            {selectedObsidianFiles.map((f) => (
              <span
                key={f.path}
                title={f.path}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/18 px-2 py-0.5 text-[10px] text-violet-100"
              >
                <span className="max-w-[110px] truncate">@{f.name}</span>
                <button
                  type="button"
                  onClick={() => handleToggleAttachNote(f)}
                  className="text-violet-200 hover:text-white"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}

            {selectedObsidianFiles.length >= 2 && (
              <button
                type="button"
                onClick={() => setSelectedObsidianFiles([])}
                className="rounded-lg border border-[#F4EFE6]/12 bg-white/5 px-1.5 py-0.5 text-[10px] text-[#94A3B8] hover:text-white"
              >
                清空已选
              </button>
            )}
          </div>

          {/* 展开的 Obsidian 搜索选择器 */}
          {obsidianReady && obsidianPickerOpen && (
            <div className="space-y-1.5 rounded-xl border border-violet-400/35 bg-[#0C1226] p-2.5">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={obsidianSearch}
                    onChange={(e) => setObsidianSearch(e.target.value)}
                    placeholder={
                      boundFolders.length > 0
                        ? `输入目录名或文档名检索全库（默认置顶关联的 ${boundFolders.length} 个目录）...`
                        : '输入目录名或文档名检索全库（如 计网 / OS/实验）...'
                    }
                    className="w-full rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] py-1.5 pl-2.5 pr-7 text-[11px] text-white placeholder-[#64748B] focus:border-violet-400 focus:outline-none"
                  />
                  {obsidianSearch && (
                    <button
                      type="button"
                      onClick={() => setObsidianSearch('')}
                      aria-label="清空搜索"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={loadingObsidianTree}
                  onClick={() => {
                    setLoadingObsidianTree(true);
                    void fetchObsidianTree(aiSettings, { forceRefresh: true })
                      .then((res) => {
                        if (res.ok) setObsidianFiles(res.files);
                      })
                      .finally(() => setLoadingObsidianTree(false));
                  }}
                  title="刷新 Obsidian 笔记目录"
                  className="rounded-lg border border-[#F4EFE6]/14 bg-white/5 p-1.5 text-[#CBD5E1] hover:bg-white/10"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingObsidianTree ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* 快捷目录胶囊：优先展示本大陆关联目录，也可一键点击其他目录筛选 */}
              {quickFolderChips.length > 0 && (
                <div className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-0.5">
                  {quickFolderChips.map((folder) => {
                    const isBound = boundFolders.includes(folder);
                    const isActive =
                      obsidianSearch.trim().toLowerCase() === folder.toLowerCase();
                    return (
                      <button
                        key={folder}
                        type="button"
                        onClick={() => setObsidianSearch(isActive ? '' : folder)}
                        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] transition ${
                          isActive
                            ? 'border-violet-300 bg-violet-500/35 font-semibold text-white'
                            : isBound
                              ? 'border-violet-400/45 bg-violet-500/16 text-violet-200 hover:bg-violet-500/26'
                              : 'border-[#F4EFE6]/10 bg-white/[0.04] text-[#94A3B8] hover:text-white'
                        }`}
                        title={isBound ? `本大陆关联目录：${folder}` : `点击筛选目录：${folder}`}
                      >
                        {isBound ? '★ ' : ''}
                        {folder}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="max-h-48 space-y-1 overflow-y-auto">
                {filteredObsidianNotes.length === 0 ? (
                  <div className="py-2 text-center text-[10.5px] text-[#94A3B8]">
                    {loadingObsidianTree
                      ? '正在索引仓库笔记...'
                      : '暂无匹配文档，可尝试输入其他目录名或点右侧刷新'}
                  </div>
                ) : (
                  filteredObsidianNotes.map((f) => {
                    const picked = selectedObsidianFiles.some((x) => x.path === f.path);
                    const inBound = isNoteInFolders(f, boundFolders);
                    return (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => handleToggleAttachNote(f)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition ${
                          picked
                            ? 'bg-violet-500/25 text-white ring-1 ring-violet-400/50'
                            : 'bg-white/[0.03] text-[#CBD5E1] hover:bg-white/[0.08]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium">{f.name}</span>
                          {inBound && (
                            <span className="shrink-0 rounded bg-violet-500/25 px-1 py-0.2 text-[9px] font-semibold text-violet-200">
                              本大陆
                            </span>
                          )}
                        </span>
                        <span className="max-w-[45%] shrink-0 truncate text-[9.5px] text-[#94A3B8]">
                          {f.folder || '/'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 输入框与发送按钮 */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-end gap-2"
          >
            <textarea
              rows={intent === 'keypoints' ? 3 : 2}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={activeChip.placeholder}
              className="min-h-[42px] flex-1 resize-none rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending}
              className="inline-flex h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#38BDF8] to-indigo-400 px-3.5 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110 disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              <span>发送</span>
            </button>
          </form>
        </div>
          </>
        )}
      </aside>
    </div>
  );
}
