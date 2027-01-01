import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CalendarDays,
  Castle,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  FileText,
  Flame,
  Gift,
  Layers,
  MapPin,
  Pencil,
  Plus,
  ScrollText,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BOUNTY_DIFFICULTY_META,
  BOUNTY_KIND_META,
  getEffectiveBountyKind,
  STUDY_PLAN_SUBKIND_META,
  type BountyCustomSubtask,
  type BountyDifficulty,
  type BountyKind,
  type CityBounty,
  type StudyPlanSubKind,
  type WorldNodeType,
} from '@/types/world';
import {
  getStudyPlanProgress,
  isValidBountyRecord,
  sortBountiesByUrgency,
} from '@/utils/bountyUrgency';

interface BountyGuildPanelProps {
  readonly onCloseModal: () => void;
}

const DIFFICULTY_LIST: readonly BountyDifficulty[] = ['easy', 'medium', 'hard', 'epic'];
const STUDY_SUBKINDS: readonly StudyPlanSubKind[] = ['review', 'study', 'preview'];
const BOUNTY_KINDS: readonly BountyKind[] = [
  'chapter_homework',
  'general_homework',
  'study_plan',
];

const DARK_DIFF_BADGE: Readonly<Record<BountyDifficulty, string>> = {
  easy: 'border-emerald-400/35 bg-emerald-500/18 text-emerald-200',
  medium: 'border-sky-400/35 bg-sky-500/18 text-sky-200',
  hard: 'border-amber-400/40 bg-amber-500/20 text-amber-200',
  epic: 'border-purple-400/40 bg-purple-500/20 text-purple-200',
};

const NODE_TYPE_LABELS: Readonly<Record<WorldNodeType, string>> = {
  beacon: '灯塔',
  city: '城市',
  wonder: '奇观',
};

function getDefaultDeadlineInput(daysAhead: number = 7): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDeadlineInput(iso: string | null): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 主城预生成核心建筑「悬赏公会」交互面板：
 * 支持创建、编辑、删除与追踪三大类赏金任务：
 * 1. 章节作业（挂靠学科章节/城邦）
 * 2. 通用作业（不挂靠城市，可选学科归类）
 * 3. 复习 / 学习 / 预习计划（可勾选多个灯塔、城市、奇观作为子任务）
 */
export function BountyGuildPanel({ onCloseModal }: BountyGuildPanelProps) {
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);
  const bounties = useWorldStore((s) => s.bounties);

  const createBounty = useWorldStore((s) => s.createBounty);
  const updateBounty = useWorldStore((s) => s.updateBounty);
  const deleteBounty = useWorldStore((s) => s.deleteBounty);
  const toggleStudyPlanSubtask = useWorldStore((s) => s.toggleStudyPlanSubtask);
  const toggleCustomBountySubtask = useWorldStore((s) => s.toggleCustomBountySubtask);
  const completeAndClaimBounty = useWorldStore((s) => s.completeAndClaimBounty);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const startBountyFocusSession = useWorldStore((s) => s.startBountyFocusSession);
  const startCustomSubtaskFocusSession = useWorldStore(
    (s) => s.startCustomSubtaskFocusSession,
  );
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const selectNode = useWorldStore((s) => s.selectNode);
  const requestCameraFlyTo = useWorldStore((s) => s.requestCameraFlyTo);
  const startPlacingChapter = useWorldStore((s) => s.startPlacingChapter);
  const openBountyPlanner = useWorldStore((s) => s.openBountyPlanner);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );
  const activeContinentIds = useMemo(
    () => new Set(activeContinents.map((c) => c.id)),
    [activeContinents],
  );
  const activeNodes = useMemo(
    () => nodes.filter((n) => !n.isDeleted && activeContinentIds.has(n.continentId)),
    [nodes, activeContinentIds],
  );
  const activeNodeIds = useMemo(
    () => new Set(activeNodes.map((n) => n.id)),
    [activeNodes],
  );
  const activeChapters = useMemo(
    () => chapters.filter((ch) => !ch.isDeleted && activeContinentIds.has(ch.continentId)),
    [chapters, activeContinentIds],
  );
  const activeChapterIds = useMemo(
    () => new Set(activeChapters.map((ch) => ch.id)),
    [activeChapters],
  );

  // 列表筛选状态
  const [statusFilter, setStatusFilter] = useState<'active' | 'urgent' | 'completed'>('active');
  const [kindFilter, setKindFilter] = useState<'all' | BountyKind>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [lastSavedBountyId, setLastSavedBountyId] = useState<string | null>(null);

  // 新建 / 编辑表单状态
  const [formOpen, setFormOpen] = useState(false);
  const [editingBountyId, setEditingBountyId] = useState<string | null>(null);
  const [formKind, setFormKind] = useState<BountyKind>('chapter_homework');
  const [formStudySubKind, setFormStudySubKind] = useState<StudyPlanSubKind>('review');
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formDeadline, setFormDeadline] = useState(() => getDefaultDeadlineInput(7));
  const [formDifficulty, setFormDifficulty] = useState<BountyDifficulty>('medium');
  const [formContinentId, setFormContinentId] = useState<string>(
    () => activeContinents[0]?.id ?? '',
  );
  const [formChapterId, setFormChapterId] = useState<string>('');
  const [formNodeFilterContinent, setFormNodeFilterContinent] = useState<string>('all');
  const [formTargetNodeIds, setFormTargetNodeIds] = useState<readonly string[]>([]);
  const [formCustomSubtasks, setFormCustomSubtasks] = useState<readonly BountyCustomSubtask[]>([]);
  const [customSubtaskDraft, setCustomSubtaskDraft] = useState('');

  const resolvedChapterContinentId =
    formContinentId && activeContinentIds.has(formContinentId)
      ? formContinentId
      : (activeContinents[0]?.id ?? '');

  const chaptersForSelectedContinent = useMemo(
    () => activeChapters.filter((ch) => ch.continentId === resolvedChapterContinentId),
    [activeChapters, resolvedChapterContinentId],
  );

  const resolvedChapterId =
    formChapterId && chaptersForSelectedContinent.some((ch) => ch.id === formChapterId)
      ? formChapterId
      : (chaptersForSelectedContinent[0]?.id ?? '');

  const candidateNodesForPlan = useMemo(() => {
    const filtered =
      formNodeFilterContinent === 'all'
        ? activeNodes
        : activeNodes.filter((n) => n.continentId === formNodeFilterContinent);
    const order: Readonly<Record<WorldNodeType, number>> = { city: 0, beacon: 1, wonder: 2 };
    return [...filtered].sort((a, b) => {
      if (a.continentId !== b.continentId) {
        return a.continentId.localeCompare(b.continentId);
      }
      return order[a.nodeType] - order[b.nodeType];
    });
  }, [activeNodes, formNodeFilterContinent]);

  const sortedAll = useMemo(() => {
    const valid = bounties.filter((b) =>
      isValidBountyRecord(b, activeContinentIds, activeNodeIds, activeChapterIds),
    );
    return sortBountiesByUrgency(valid);
  }, [bounties, activeContinentIds, activeNodeIds, activeChapterIds]);

  const activeItems = sortedAll.filter((e) => e.bounty.status === 'active');
  const urgentItems = activeItems.filter((e) => e.isUrgent);
  const completedItems = sortedAll.filter((e) => e.bounty.status === 'completed');

  const visibleItems = (
    statusFilter === 'urgent'
      ? urgentItems
      : statusFilter === 'completed'
        ? completedItems
        : activeItems
  ).filter((e) => kindFilter === 'all' || getEffectiveBountyKind(e.bounty) === kindFilter);

  const resetFormForNew = (presetKind: BountyKind = 'chapter_homework') => {
    setEditingBountyId(null);
    setFormKind(presetKind);
    setFormStudySubKind('review');
    setFormTitle('');
    setFormDescription('');
    setFormDeadline(getDefaultDeadlineInput(7));
    setFormDifficulty('medium');
    setFormContinentId(
      presetKind === 'chapter_homework' ? (activeContinents[0]?.id ?? '') : '',
    );
    setFormChapterId('');
    setFormNodeFilterContinent('all');
    setFormTargetNodeIds([]);
    setFormCustomSubtasks([]);
    setCustomSubtaskDraft('');
    setFormOpen(true);
  };

  const openEditForm = (bounty: CityBounty) => {
    const kind = getEffectiveBountyKind(bounty);
    const chapter = bounty.chapterId
      ? activeChapters.find((ch) => ch.id === bounty.chapterId) ?? null
      : null;
    const cityNode = bounty.cityNodeId
      ? activeNodes.find((n) => n.id === bounty.cityNodeId) ?? null
      : null;
    const inferredContinent =
      bounty.continentId ?? chapter?.continentId ?? cityNode?.continentId ?? '';

    setEditingBountyId(bounty.id);
    setFormKind(kind);
    setFormStudySubKind(bounty.studySubKind ?? 'review');
    setFormTitle(bounty.title);
    setFormDescription(bounty.description ?? '');
    setFormDeadline(formatDeadlineInput(bounty.deadline));
    setFormDifficulty(bounty.difficulty ?? 'medium');
    setFormContinentId(inferredContinent);
    setFormChapterId(chapter?.id ?? '');
    setFormNodeFilterContinent(inferredContinent || 'all');
    setFormTargetNodeIds(bounty.targetNodeIds ?? []);
    setFormCustomSubtasks(bounty.customSubtasks ?? []);
    setCustomSubtaskDraft('');
    setFormOpen(true);
  };

  const toggleTargetNodeId = (nodeId: string) => {
    setFormTargetNodeIds((prev) =>
      prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId],
    );
  };

  const handleAddCustomSubtask = () => {
    const trimmed = customSubtaskDraft.trim();
    if (!trimmed) return;
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setFormCustomSubtasks((prev) => [
      ...prev,
      { id: newId, title: trimmed, completed: false },
    ]);
    setCustomSubtaskDraft('');
  };

  const handleRemoveCustomSubtask = (subtaskId: string) => {
    setFormCustomSubtasks((prev) => prev.filter((s) => s.id !== subtaskId));
  };

  const submitForm = (jumpToPlannerAfter: boolean) => {
    const title = formTitle.trim();
    if (!title) {
      setFeedbackMsg('请先填写赏金任务标题');
      setLastSavedBountyId(null);
      return;
    }

    const deadlineIso = formDeadline
      ? new Date(`${formDeadline}T23:59:59`).toISOString()
      : null;

    // 若输入框里还有未点击「添加」的草稿文本，提交时一并收录为自定义子任务
    const pendingDraft = customSubtaskDraft.trim();
    const finalCustomSubtasks: readonly BountyCustomSubtask[] = pendingDraft
      ? [
          ...formCustomSubtasks,
          {
            id:
              typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            title: pendingDraft,
            completed: false,
          },
        ]
      : formCustomSubtasks;

    let savedId: string | null = editingBountyId;

    if (formKind === 'chapter_homework') {
      const ch = chaptersForSelectedContinent.find((c) => c.id === resolvedChapterId) ?? null;
      if (!ch) {
        setFeedbackMsg('请先在「设置 → 科目与章节」为该学科创建至少一个章节，或改选「通用作业」');
        setLastSavedBountyId(null);
        return;
      }
      if (editingBountyId) {
        updateBounty(editingBountyId, {
          bountyKind: 'chapter_homework',
          continentId: ch.continentId,
          chapterId: ch.id,
          cityNodeId: ch.placedNodeId ?? ch.id,
          customSubtasks: finalCustomSubtasks,
          title,
          description: formDescription,
          deadline: deadlineIso,
          difficulty: formDifficulty,
        });
        setFeedbackMsg(`已更新章节作业「${title}」`);
      } else {
        const created = createBounty({
          bountyKind: 'chapter_homework',
          continentId: ch.continentId,
          chapterId: ch.id,
          cityNodeId: ch.placedNodeId ?? ch.id,
          customSubtasks: finalCustomSubtasks,
          title,
          description: formDescription,
          deadline: deadlineIso,
          difficulty: formDifficulty,
        });
        savedId = created.id;
        setFeedbackMsg(`已发布章节作业「${title}」`);
      }
    } else if (formKind === 'general_homework') {
      const boundContinent = formContinentId || null;
      if (editingBountyId) {
        updateBounty(editingBountyId, {
          bountyKind: 'general_homework',
          continentId: boundContinent,
          chapterId: null,
          cityNodeId: '',
          customSubtasks: finalCustomSubtasks,
          title,
          description: formDescription,
          deadline: deadlineIso,
          difficulty: formDifficulty,
        });
        setFeedbackMsg(`已更新通用作业「${title}」`);
      } else {
        const created = createBounty({
          bountyKind: 'general_homework',
          continentId: boundContinent,
          customSubtasks: finalCustomSubtasks,
          title,
          description: formDescription,
          deadline: deadlineIso,
          difficulty: formDifficulty,
        });
        savedId = created.id;
        setFeedbackMsg(`已发布通用作业「${title}」`);
      }
    } else {
      // study_plan：仅当用户明确选择了大陆，或勾选了地图节点时才归属对应大陆；纯自建子任务默认不归属任何大陆
      const inferredFromNodes =
        formTargetNodeIds.length > 0
          ? (activeNodes.find((n) => n.id === formTargetNodeIds[0])?.continentId ?? null)
          : null;
      const boundContinent = formContinentId || inferredFromNodes || null;
      const totalSubCount = formTargetNodeIds.length + finalCustomSubtasks.length;
      if (editingBountyId) {
        updateBounty(editingBountyId, {
          bountyKind: 'study_plan',
          studySubKind: formStudySubKind,
          continentId: boundContinent,
          chapterId: null,
          cityNodeId: '',
          targetNodeIds: formTargetNodeIds,
          customSubtasks: finalCustomSubtasks,
          title,
          description: formDescription,
          deadline: deadlineIso,
          difficulty: formDifficulty,
        });
        setFeedbackMsg(`已更新${STUDY_PLAN_SUBKIND_META[formStudySubKind].label}计划「${title}」`);
      } else {
        const created = createBounty({
          bountyKind: 'study_plan',
          studySubKind: formStudySubKind,
          continentId: boundContinent,
          targetNodeIds: formTargetNodeIds,
          customSubtasks: finalCustomSubtasks,
          title,
          description: formDescription,
          deadline: deadlineIso,
          difficulty: formDifficulty,
        });
        savedId = created.id;
        setFeedbackMsg(
          `已发布${STUDY_PLAN_SUBKIND_META[formStudySubKind].label}计划「${title}」（共 ${totalSubCount} 个子任务节点）`,
        );
      }
    }

    setLastSavedBountyId(savedId);
    setCustomSubtaskDraft('');
    setFormOpen(false);
    setEditingBountyId(null);

    if (jumpToPlannerAfter && savedId) {
      openBountyPlanner({ bountyId: savedId, returnToGuild: true });
    }
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    submitForm(false);
  };

  const renderKindBadge = (bounty: CityBounty) => {
    const kind = getEffectiveBountyKind(bounty);
    if (kind === 'general_homework') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-500/18 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
          <FileText className="h-2.5 w-2.5" />
          通用作业
        </span>
      );
    }
    if (kind === 'study_plan') {
      const subLabel = STUDY_PLAN_SUBKIND_META[bounty.studySubKind ?? 'study'].label;
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-teal-400/40 bg-teal-500/18 px-2 py-0.5 text-[10px] font-semibold text-teal-200">
          <Layers className="h-2.5 w-2.5" />
          {subLabel}计划
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FDE68A]">
        <Castle className="h-2.5 w-2.5" />
        章节作业
      </span>
    );
  };

  const selectedDiffMeta = BOUNTY_DIFFICULTY_META[formDifficulty];

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
      {/* 顶部总览 + 发布入口 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#F59E0B]/28 bg-gradient-to-r from-[#1A1612]/90 via-[#10182C]/92 to-[#0E1629]/92 p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-red-400/40 bg-red-500/16 px-2.5 py-1 text-[11px] font-semibold text-red-200">
              <AlertTriangle className="h-3 w-3 text-red-400" />
              紧急 {urgentItems.length}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/35 bg-[#F59E0B]/14 px-2.5 py-1 text-[11px] font-semibold text-[#FEF3C7]">
              <Clock className="h-3 w-3 text-[#F59E0B]" />
              待办 {activeItems.length}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/14 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">
              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
              已完成 {completedItems.length}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openBountyPlanner({ returnToGuild: true })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/16 px-3 py-2 text-xs font-semibold text-[#E0F2FE] transition hover:bg-[#38BDF8]/28"
          >
            <CalendarDays className="h-3.5 w-3.5 text-[#38BDF8]" />
            去日程司排期
          </button>
          <button
            type="button"
            onClick={() => (formOpen && !editingBountyId ? setFormOpen(false) : resetFormForNew())}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#1A120B] shadow-[0_0_20px_rgba(245,158,11,0.3)] transition hover:brightness-110"
          >
            {formOpen && !editingBountyId ? (
              <>
                <X className="h-3.5 w-3.5" />
                收起发布表单
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                发布新赏金任务
              </>
            )}
          </button>
        </div>
      </div>

      {feedbackMsg && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-2 text-[11px] text-[#BAE6FD]">
          <span>✦ {feedbackMsg}</span>
          <div className="flex items-center gap-1.5">
            {lastSavedBountyId && (
              <button
                type="button"
                onClick={() =>
                  openBountyPlanner({ bountyId: lastSavedBountyId, returnToGuild: true })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8] px-2.5 py-1 text-[11px] font-bold text-[#070B16] transition hover:bg-[#7DD3FC]"
              >
                <CalendarDays className="h-3 w-3" />
                去日程司安排
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFeedbackMsg(null);
                setLastSavedBountyId(null);
              }}
              className="rounded p-0.5 text-[#BAE6FD]/70 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* 三类赏金发布 / 编辑表单 */}
      {formOpen && (
        <form
          onSubmit={handleSubmitForm}
          className="space-y-3 rounded-2xl border border-[#F59E0B]/40 bg-[#0D1528] p-4 shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-bold text-[#FEF3C7]">
              <ScrollText className="h-4 w-4 text-[#F59E0B]" />
              {editingBountyId ? '编辑赏金任务' : '发布新赏金任务'}
            </span>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingBountyId(null);
              }}
              className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 1. 选择赏金大类 */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {BOUNTY_KINDS.map((k) => {
              const meta = BOUNTY_KIND_META[k];
              const active = formKind === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    const prevKind = formKind;
                    setFormKind(k);
                    if (k === 'chapter_homework') {
                      if (!formContinentId && activeContinents[0]) {
                        setFormContinentId(activeContinents[0].id);
                      }
                    } else if (prevKind === 'chapter_homework' && !editingBountyId) {
                      // 从章节作业切换到通用作业 / 复习学习计划时，清空章节作业预填的首个大陆，避免自建子任务被错误归属到第一个大陆
                      setFormContinentId('');
                    }
                  }}
                  className={`rounded-xl border p-2.5 text-left transition ${
                    active
                      ? 'border-[#F59E0B]/65 bg-[#F59E0B]/16 text-[#FEF3C7]'
                      : 'border-[#F4EFE6]/12 bg-[#080E1C] text-[#94A3B8] hover:border-[#F4EFE6]/28 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-bold">{meta.label}</div>
                  <div className="mt-0.5 text-[10px] leading-snug opacity-75">
                    {meta.description}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 2. 按类别定制关联项 */}
          {formKind === 'chapter_homework' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#94A3B8]">所属学科大陆</span>
                <select
                  value={resolvedChapterContinentId}
                  onChange={(e) => {
                    setFormContinentId(e.target.value);
                    setFormChapterId('');
                  }}
                  className="w-full rounded-xl border border-[#F4EFE6]/15 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#F59E0B]/60 focus:outline-none"
                >
                  {activeContinents.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] text-[#94A3B8]">挂靠章节（城邦）</span>
                <select
                  value={resolvedChapterId}
                  onChange={(e) => setFormChapterId(e.target.value)}
                  disabled={chaptersForSelectedContinent.length === 0}
                  className="w-full rounded-xl border border-[#F4EFE6]/15 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#F59E0B]/60 focus:outline-none disabled:opacity-45"
                >
                  {chaptersForSelectedContinent.length === 0 ? (
                    <option value="">该学科暂无章节</option>
                  ) : (
                    chaptersForSelectedContinent.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.title} {ch.placedNodeId ? '（已安放）' : '（未安放）'}
                      </option>
                    ))
                  )}
                </select>
              </label>
            </div>
          )}

          {formKind === 'general_homework' && (
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[#94A3B8]">
                所属学科大陆（可选，不挂靠具体章节城市）
              </span>
              <select
                value={formContinentId}
                onChange={(e) => setFormContinentId(e.target.value)}
                className="w-full rounded-xl border border-[#F4EFE6]/15 bg-[#070B16] px-3 py-2 text-xs text-white focus:border-[#38BDF8]/60 focus:outline-none"
              >
                <option value="">不限学科 · 独立自由作业</option>
                {activeContinents.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {formKind === 'study_plan' && (
            <div className="space-y-2.5 rounded-xl border border-teal-400/25 bg-[#081220] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10.5px] text-[#94A3B8]">计划类型：</span>
                  {STUDY_SUBKINDS.map((sub) => {
                    const active = formStudySubKind === sub;
                    return (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => setFormStudySubKind(sub)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                          active
                            ? 'bg-teal-500/28 text-teal-100 ring-1 ring-teal-400/55'
                            : 'border border-[#F4EFE6]/12 bg-[#070B16] text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {STUDY_PLAN_SUBKIND_META[sub].label}
                      </button>
                    );
                  })}
                </div>
                <span className="text-[10.5px] font-semibold text-teal-300">
                  已选 {formTargetNodeIds.length + formCustomSubtasks.length} 个子任务节点
                </span>
              </div>

              <label className="block space-y-1">
                <span className="text-[10.5px] text-[#94A3B8]">
                  所属学科大陆（可选；留空则按所选地图节点自动识别，纯自建子任务不归属任何大陆）
                </span>
                <select
                  value={formContinentId}
                  onChange={(e) => {
                    setFormContinentId(e.target.value);
                    if (e.target.value) {
                      setFormNodeFilterContinent(e.target.value);
                    }
                  }}
                  className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1.5 text-[11px] text-white focus:border-teal-400/60 focus:outline-none"
                >
                  <option value="">不限大陆（自动跟随所选地图节点，不选则独立无归属）</option>
                  {activeContinents.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10.5px] text-[#94A3B8]">
                  勾选要{STUDY_PLAN_SUBKIND_META[formStudySubKind].label}的灯塔、城市或奇观（可跨大陆多选）：
                </span>
                <select
                  value={formNodeFilterContinent}
                  onChange={(e) => setFormNodeFilterContinent(e.target.value)}
                  className="rounded-lg border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1 text-[11px] text-white focus:border-teal-400/60 focus:outline-none"
                >
                  <option value="all">全部大陆节点</option>
                  {activeContinents.map((c) => (
                    <option key={c.id} value={c.id}>
                      仅看：{c.name}
                    </option>
                  ))}
                </select>
              </div>

              {candidateNodesForPlan.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#F4EFE6]/14 py-4 text-center text-[11px] text-[#94A3B8]">
                  当前筛选下暂无灯塔、城市或奇观节点（也可留空创建无节点计划）。
                </div>
              ) : (
                <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                  {candidateNodesForPlan.map((node) => {
                    const checked = formTargetNodeIds.includes(node.id);
                    const cont = activeContinents.find((c) => c.id === node.continentId);
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => toggleTargetNodeId(node.id)}
                        className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition ${
                          checked
                            ? 'border-teal-400/50 bg-teal-500/18 text-white'
                            : 'border-[#F4EFE6]/10 bg-[#070B16]/80 text-[#CBD5E1] hover:border-[#F4EFE6]/25'
                        }`}
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? 'border-teal-400 bg-teal-400 text-[#070B16]'
                              : 'border-[#F4EFE6]/30'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span className="shrink-0 rounded bg-[#F4EFE6]/10 px-1.5 py-0.5 text-[9.5px] font-medium text-[#FDE68A]">
                          {NODE_TYPE_LABELS[node.nodeType]}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                          {node.title}
                        </span>
                        <span className="shrink-0 text-[10px] text-[#94A3B8]">
                          {cont?.name ?? ''} · {node.status === 'lit' ? '已点亮' : '未点亮'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 2.5 自输入子任务节点（所有类型赏金皆可自由拆分，与灯塔/城市/奇观子任务无缝并列） */}
          <div className="space-y-2 rounded-xl border border-[#38BDF8]/22 bg-[#08101E] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-[#BAE6FD]">
                {formKind === 'study_plan'
                  ? '自输入子任务节点（除地图城邦 / 灯塔 / 奇观外，也可自由添加）'
                  : '可选：自输入子任务拆分（将任务细分为可勾选的小节点）'}
              </span>
              {formCustomSubtasks.length > 0 && (
                <span className="text-[10px] font-mono text-[#7DD3FC]">
                  已添 {formCustomSubtasks.length} 项
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                value={customSubtaskDraft}
                onChange={(e) => setCustomSubtaskDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomSubtask();
                  }
                }}
                placeholder="输入自定义子任务（如：整理错题本 / 刷完真题卷），按回车或点击添加"
                className="min-w-0 flex-1 rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-1.5 text-[11px] text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCustomSubtask}
                disabled={!customSubtaskDraft.trim()}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/18 px-2.5 py-1.5 text-[11px] font-semibold text-[#E0F2FE] transition hover:bg-[#38BDF8]/30 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                添加
              </button>
            </div>
            {formCustomSubtasks.length > 0 && (
              <div className="space-y-1">
                {formCustomSubtasks.map((sub, idx) => (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#F4EFE6]/10 bg-[#0C1526] px-2.5 py-1 text-[11px] text-[#E2E8F0]"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      <span className="shrink-0 rounded bg-[#38BDF8]/16 px-1.5 py-0.5 text-[9.5px] font-medium text-[#7DD3FC]">
                        自建 #{idx + 1}
                      </span>
                      <span className="truncate">{sub.title}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCustomSubtask(sub.id)}
                      title="移除该子任务"
                      className="shrink-0 rounded p-0.5 text-[#94A3B8] hover:bg-red-500/20 hover:text-red-300"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 3. 通用字段：标题 / 备注 / 截止日期 / 难度 */}
          <div className="space-y-2">
            <input
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder={
                formKind === 'chapter_homework'
                  ? '输入章节作业标题（如：Lab 4 缓存矩阵优化）'
                  : formKind === 'general_homework'
                    ? '输入通用作业标题（如：期末综述论文 / 课程大项目）'
                    : `输入${STUDY_PLAN_SUBKIND_META[formStudySubKind].label}计划标题（如：期中重点章节总复习）`
              }
              className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B]/60 focus:outline-none"
            />

            <input
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder="可选任务说明 / 验收要求..."
              className="w-full rounded-xl border border-[#F4EFE6]/12 bg-[#070B16] px-3 py-1.5 text-[11px] text-[#E2E8F0] placeholder:text-[#64748B] focus:border-[#38BDF8]/55 focus:outline-none"
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center gap-1.5">
                <label className="flex flex-1 items-center gap-1.5 rounded-xl border border-[#F4EFE6]/15 bg-[#070B16] px-3 py-1.5 text-[11px] text-[#CBD5E1]">
                  <Calendar className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                  <span className="shrink-0">截止日期</span>
                  <input
                    type="date"
                    value={formDeadline}
                    onChange={(e) => setFormDeadline(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent text-[11px] text-white focus:outline-none [color-scheme:dark]"
                  />
                </label>
                {formDeadline && (
                  <button
                    type="button"
                    onClick={() => setFormDeadline('')}
                    className="rounded-xl border border-[#F4EFE6]/14 px-2.5 py-1.5 text-[10.5px] text-[#94A3B8] hover:text-white"
                  >
                    无截止
                  </button>
                )}
              </div>

              <div>
                <div className="grid grid-cols-4 gap-1">
                  {DIFFICULTY_LIST.map((diff) => {
                    const meta = BOUNTY_DIFFICULTY_META[diff];
                    const active = formDifficulty === diff;
                    return (
                      <button
                        key={diff}
                        type="button"
                        onClick={() => setFormDifficulty(diff)}
                        className={`rounded-xl border py-1.5 text-[11px] font-semibold transition ${
                          active
                            ? `${DARK_DIFF_BADGE[diff]} ring-1 ring-white/40`
                            : 'border-[#F4EFE6]/10 bg-[#070B16] text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1 text-right text-[10px] text-[#94A3B8]">
                  悬赏奖励：+{selectedDiffMeta.reward.aether} 以太 · +
                  {selectedDiffMeta.reward.stardust} 星尘 · +
                  {selectedDiffMeta.reward.obsidian} 黑曜石
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingBountyId(null);
              }}
              className="rounded-xl border border-[#F4EFE6]/14 px-3.5 py-1.5 text-xs text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => submitForm(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#38BDF8]/45 bg-[#38BDF8]/18 px-3.5 py-1.5 text-xs font-bold text-[#E0F2FE] transition hover:bg-[#38BDF8]/30"
            >
              <CalendarDays className="h-3.5 w-3.5 text-[#38BDF8]" />
              {editingBountyId ? '保存并去日程司排期' : '发布并去日程司排期'}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-4 py-1.5 text-xs font-bold text-[#070B16] transition hover:bg-[#FBBF24]"
            >
              <Check className="h-3.5 w-3.5" />
              {editingBountyId ? '保存修改' : '确认发布悬赏'}
            </button>
          </div>
        </form>
      )}

      {/* 状态 + 类型双维筛选栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'active', label: `待办 (${activeItems.length})` },
              { id: 'urgent', label: `紧急 (${urgentItems.length})` },
              { id: 'completed', label: `已完成 (${completedItems.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                statusFilter === tab.id
                  ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                  : 'border border-[#F4EFE6]/10 bg-[#0E1629] text-[#94A3B8] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: '全部类型' },
              { id: 'chapter_homework', label: '章节作业' },
              { id: 'general_homework', label: '通用作业' },
              { id: 'study_plan', label: '复习/学习/预习' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setKindFilter(tab.id)}
              className={`rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                kindFilter === tab.id
                  ? 'bg-[#F59E0B]/22 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45'
                  : 'bg-[#0E1629] text-[#94A3B8] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 赏金列表（按紧急日期升序排列） */}
      {visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0E172A]/60 px-4 py-10 text-center text-xs text-[#94A3B8]">
          当前筛选下暂无赏金任务，点击上方「发布新赏金任务」即可创建。
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleItems.map((entry) => {
            const { bounty, difficulty, isUrgent, isOverdue } = entry;
            const kind = getEffectiveBountyKind(bounty);
            const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];
            const isCompleted = bounty.status === 'completed';

            const chapter = bounty.chapterId
              ? activeChapters.find((ch) => ch.id === bounty.chapterId) ?? null
              : null;
            const cityNode =
              (bounty.cityNodeId
                ? activeNodes.find((n) => n.id === bounty.cityNodeId) ?? null
                : null) ??
              (chapter?.placedNodeId
                ? activeNodes.find((n) => n.id === chapter.placedNodeId) ?? null
                : null);
            const continentId =
              bounty.continentId ?? cityNode?.continentId ?? chapter?.continentId ?? null;
            const continent = continentId
              ? activeContinents.find((c) => c.id === continentId) ?? null
              : null;

            const planProgress = getStudyPlanProgress(bounty, activeNodes);
            const allSubtasksDone =
              planProgress.total > 0 && planProgress.done >= planProgress.total;

            return (
              <article
                key={bounty.id}
                className={`rounded-2xl border p-3.5 transition ${
                  isUrgent
                    ? 'border-red-400/45 bg-gradient-to-r from-red-950/42 via-[#181223]/92 to-[#101729]/90'
                    : isCompleted
                      ? 'border-[#F4EFE6]/10 bg-[#0D1527]/65 opacity-80'
                      : 'border-[#F4EFE6]/14 bg-[#10182B]/90 hover:border-[#F59E0B]/35'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isUrgent && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-red-400/55 bg-red-500/25 px-2 py-0.5 text-[10px] font-bold text-red-100">
                          <AlertTriangle className="h-2.5 w-2.5 text-red-300" />
                          {isOverdue ? '已逾期 · 紧急' : '紧急'}
                        </span>
                      )}
                      {renderKindBadge(bounty)}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${DARK_DIFF_BADGE[difficulty]}`}
                      >
                        {diffMeta.label} · {entry.offsetLabel}
                      </span>
                      {continent && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] text-[#94A3B8]">
                          <Compass className="h-3 w-3 text-[#38BDF8]" />
                          {continent.name}
                          {kind === 'chapter_homework' && (cityNode || chapter)
                            ? ` › ${cityNode?.title ?? chapter?.title}`
                            : ''}
                        </span>
                      )}
                    </div>

                    <h3
                      className={`mt-1.5 text-sm font-bold leading-snug ${
                        isCompleted ? 'text-[#94A3B8] line-through' : 'text-white'
                      }`}
                    >
                      {bounty.title}
                    </h3>
                    {bounty.description && (
                      <p className="mt-0.5 text-[11px] text-[#94A3B8]">{bounty.description}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <span
                      className={`rounded-xl border px-2 py-1 text-[10px] font-semibold ${
                        isUrgent
                          ? 'border-red-400/40 bg-red-500/18 text-red-200'
                          : isCompleted
                            ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                            : 'border-[#38BDF8]/30 bg-[#38BDF8]/12 text-[#BAE6FD]'
                      }`}
                    >
                      {entry.statusSummary}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditForm(bounty)}
                      title="编辑赏金"
                      className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {confirmDeleteId === bounty.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          deleteBounty(bounty.id);
                          setConfirmDeleteId(null);
                          setFeedbackMsg(`已删除赏金「${bounty.title}」`);
                        }}
                        className="rounded-lg bg-red-500/28 px-2 py-1 text-[10px] font-bold text-red-100 ring-1 ring-red-400/50 hover:bg-red-500/40"
                      >
                        确认删除
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(bounty.id)}
                        title="删除赏金"
                        className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-red-500/18 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 学习计划多节点子任务列表 */}
                {planProgress && planProgress.total > 0 && (
                  <div className="mt-2.5 space-y-1.5 rounded-xl border border-teal-400/20 bg-[#08111F]/90 p-2.5">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="flex items-center gap-1 font-semibold text-teal-200">
                        <BookOpen className="h-3 w-3 text-teal-400" />
                        子任务节点进度：{planProgress.done}/{planProgress.total}
                      </span>
                      <span className="font-mono text-teal-300">
                        {Math.round((planProgress.done / planProgress.total) * 100)}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0F1B2E]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-teal-400 to-[#38BDF8] transition-all"
                        style={{
                          width: `${Math.round((planProgress.done / planProgress.total) * 100)}%`,
                        }}
                      />
                    </div>
                    <div className="space-y-1 pt-1">
                      {planProgress.targetNodes.map((node) => {
                        const done = planProgress.doneNodeIds.has(node.id);
                        const nodeCont = activeContinents.find((c) => c.id === node.continentId);
                        return (
                          <div
                            key={node.id}
                            className="flex items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0C1628] px-2 py-1"
                          >
                            <button
                              type="button"
                              disabled={isCompleted}
                              onClick={() => toggleStudyPlanSubtask(bounty.id, node.id)}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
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
                                {NODE_TYPE_LABELS[node.nodeType]}
                              </span>
                              <span
                                className={`truncate text-[11px] ${
                                  done ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                                }`}
                              >
                                {node.title}
                              </span>
                              {nodeCont && (
                                <span className="hidden shrink-0 text-[9.5px] text-[#64748B] sm:inline">
                                  ({nodeCont.name})
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onCloseModal();
                                enterContinent(node.continentId);
                                selectNode(node.id);
                                requestCameraFlyTo(node.x, node.y, { zoom: 1.05 });
                              }}
                              title="定位至该节点"
                              className="shrink-0 rounded-md border border-[#F4EFE6]/12 px-1.5 py-0.5 text-[10px] text-[#7DD3FC] hover:bg-[#38BDF8]/18"
                            >
                              定位
                            </button>
                            {!isCompleted && (
                              <button
                                type="button"
                                onClick={() => {
                                  onCloseModal();
                                  startFocusSession(node.id, bounty.id);
                                }}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[#F59E0B]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
                              >
                                <Flame className="h-2.5 w-2.5 text-[#F59E0B]" />
                                专注
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {planProgress.customSubtasks.map((sub) => (
                        <div
                          key={sub.id}
                          className="flex items-center gap-1.5 rounded-lg border border-[#F4EFE6]/8 bg-[#0C1628] px-2 py-1"
                        >
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => toggleCustomBountySubtask(bounty.id, sub.id)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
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
                              className={`truncate text-[11px] ${
                                sub.completed ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                              }`}
                            >
                              {sub.title}
                            </span>
                          </button>
                          {!isCompleted && (
                            <button
                              type="button"
                              onClick={() => {
                                onCloseModal();
                                startCustomSubtaskFocusSession(bounty.id, sub.id);
                              }}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[#F59E0B]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
                            >
                              <Flame className="h-2.5 w-2.5 text-[#F59E0B]" />
                              专注
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 底部信息与动作栏 */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F4EFE6]/10 pt-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#CBD5E1]">
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle
                        className={`h-3 w-3 ${isUrgent ? 'text-red-400' : 'text-[#F59E0B]'}`}
                      />
                      <span className="text-[#94A3B8]">紧急日</span>
                      <span className="font-mono font-semibold">{entry.urgencyDateText}</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3 text-[#38BDF8]" />
                      <span className="text-[#94A3B8]">截止</span>
                      <span className="font-mono">{entry.deadlineDateText}</span>
                    </span>
                    <span className="text-[10.5px] text-[#94A3B8]">
                      +{bounty.rewardPreview?.aether ?? diffMeta.reward.aether} 以太 · +
                      {bounty.rewardPreview?.stardust ?? diffMeta.reward.stardust} 星尘
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {kind === 'chapter_homework' && cityNode && continent && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseModal();
                          enterContinent(continent.id);
                          selectNode(cityNode.id);
                          requestCameraFlyTo(cityNode.x, cityNode.y, { zoom: 1.05 });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1 text-[11px] text-[#E2E8F0] hover:bg-[#F4EFE6]/14"
                      >
                        <MapPin className="h-3 w-3 text-[#38BDF8]" />
                        前往城邦
                      </button>
                    )}

                    {kind === 'chapter_homework' && !cityNode && continent && chapter && !isCompleted && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseModal();
                          startPlacingChapter(continent.id, chapter.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/15 px-2.5 py-1 text-[11px] font-medium text-[#FEF3C7] hover:bg-[#F59E0B]/28"
                      >
                        <MapPin className="h-3 w-3" />
                        安放城市
                      </button>
                    )}

                    {!isCompleted && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            openBountyPlanner({ bountyId: bounty.id, returnToGuild: true })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/14 px-2.5 py-1 text-[11px] font-semibold text-[#BAE6FD] transition hover:bg-[#38BDF8]/26"
                        >
                          <CalendarDays className="h-3 w-3 text-[#38BDF8]" />
                          日程排期
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const res = completeAndClaimBounty(bounty.id);
                            if (res?.ok) {
                              setFeedbackMsg(
                                res.unlockedBlueprintName
                                  ? `悬赏完成！获得 +${res.earnedAether} 以太 · +${res.earnedStardust} 星尘 · +${res.earnedObsidian} 黑曜石，并解锁图纸「${res.unlockedBlueprintName}」`
                                  : `悬赏完成！获得 +${res.earnedAether} 以太 · +${res.earnedStardust} 星尘 · +${res.earnedObsidian} 黑曜石`,
                              );
                            }
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            allSubtasksDone
                              ? 'bg-emerald-400 text-[#070B16] shadow-[0_0_16px_rgba(52,211,153,0.4)] hover:bg-emerald-300'
                              : 'border border-emerald-400/35 bg-emerald-500/14 text-emerald-200 hover:bg-emerald-500/26'
                          }`}
                        >
                          {allSubtasksDone ? (
                            <Sparkles className="h-3 w-3" />
                          ) : (
                            <Gift className="h-3 w-3" />
                          )}
                          {allSubtasksDone ? '全部达标 · 领取悬赏' : '完成并领奖'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onCloseModal();
                            startBountyFocusSession(bounty.id);
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            isUrgent
                              ? 'bg-red-500 text-white hover:bg-red-400'
                              : 'bg-[#F59E0B] text-[#070B16] hover:bg-[#FBBF24]'
                          }`}
                        >
                          <Flame className="h-3 w-3" />
                          立即专注
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
