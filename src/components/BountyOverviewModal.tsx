import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  Flame,
  Gift,
  MapPin,
  ScrollText,
  Settings,
  X,
} from 'lucide-react';
import { useWorldStore } from '@/store/useWorldStore';
import { BOUNTY_DIFFICULTY_META, type BountyDifficulty } from '@/types/world';
import { sortBountiesByUrgency } from '@/utils/bountyUrgency';

interface BountyOverviewModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const DARK_DIFF_BADGE: Readonly<Record<BountyDifficulty, string>> = {
  easy: 'border-emerald-400/35 bg-emerald-500/18 text-emerald-200',
  medium: 'border-sky-400/35 bg-sky-500/18 text-sky-200',
  hard: 'border-amber-400/40 bg-amber-500/20 text-amber-200',
  epic: 'border-purple-400/40 bg-purple-500/20 text-purple-200',
};

/**
 * 全局作业赏金总览弹窗：
 * - 按「紧急日期 = 截止日期 - x」（史诗 1 个月 / 困难 1 周 / 中等 2 天 / 简单 0 天）升序排列全部作业；
 * - 已过紧急日期的待完成任务自动置顶并标注醒目「紧急」标识；
 * - 支持一键飞往对应城邦、直接开启沉浸专注或领取盲盒战利品。
 */
export function BountyOverviewModal({ open, onClose }: BountyOverviewModalProps) {
  const bounties = useWorldStore((s) => s.bounties);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);

  const enterContinent = useWorldStore((s) => s.enterContinent);
  const selectNode = useWorldStore((s) => s.selectNode);
  const requestCameraFlyTo = useWorldStore((s) => s.requestCameraFlyTo);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const startPlacingChapter = useWorldStore((s) => s.startPlacingChapter);
  const claimBountyLoot = useWorldStore((s) => s.claimBountyLoot);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);

  const [filter, setFilter] = useState<'active' | 'urgent' | 'completed'>('active');

  const sorted = useMemo(() => {
    const activeContinentIds = new Set(
      continents.filter((c) => !c.isDeleted).map((c) => c.id),
    );
    const activeNodeIds = new Set(
      nodes
        .filter((n) => !n.isDeleted && activeContinentIds.has(n.continentId))
        .map((n) => n.id),
    );
    const activeChapterIds = new Set(
      chapters
        .filter((ch) => !ch.isDeleted && activeContinentIds.has(ch.continentId))
        .map((ch) => ch.id),
    );
    const validBounties = bounties.filter(
      (b) =>
        !b.isDeleted &&
        ((Boolean(b.cityNodeId) && activeNodeIds.has(b.cityNodeId)) ||
          (Boolean(b.chapterId) && activeChapterIds.has(b.chapterId!))),
    );
    return sortBountiesByUrgency(validBounties);
  }, [bounties, continents, chapters, nodes]);

  if (!open) {
    return null;
  }

  const activeList = sorted.filter((item) => item.bounty.status === 'active');
  const urgentList = activeList.filter((item) => item.isUrgent);
  const completedList = sorted.filter((item) => item.bounty.status === 'completed');

  const visibleItems =
    filter === 'urgent'
      ? urgentList
      : filter === 'completed'
        ? completedList
        : activeList;

  const resolveContext = (bountyId: string) => {
    const bounty = bounties.find((b) => b.id === bountyId);
    if (!bounty) {
      return { continent: null, chapter: null, cityNode: null };
    }
    const chapter = bounty.chapterId
      ? chapters.find((ch) => ch.id === bounty.chapterId && !ch.isDeleted) ?? null
      : null;
    const cityNode =
      (bounty.cityNodeId
        ? nodes.find((n) => n.id === bounty.cityNodeId && !n.isDeleted) ?? null
        : null) ??
      (chapter?.placedNodeId
        ? nodes.find((n) => n.id === chapter.placedNodeId && !n.isDeleted) ?? null
        : null);
    const continentId = cityNode?.continentId ?? chapter?.continentId ?? null;
    const continent = continentId
      ? continents.find((c) => c.id === continentId && !c.isDeleted) ?? null
      : null;
    return { continent, chapter, cityNode };
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/76 p-2 backdrop-blur-md sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="作业赏金总览"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1120]/96 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.84)]">
        {/* 顶栏 */}
        <header className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/12 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B]">
              <ScrollText className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-wide text-white">
                作业赏金总览
              </h2>
              <p className="truncate text-[10.5px] text-[#94A3B8] sm:text-[11px]">
                按紧急日期排序（紧急日 = 截止日 - x：史诗 1 月 / 困难 1 周 / 中等 2 天 / 简单 0 天）
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                setSettingsOpen(true, 'courses');
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] font-medium text-[#E2E8F0] transition hover:bg-[#F4EFE6]/14 hover:text-white"
            >
              <Settings className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span className="hidden sm:inline">管理作业</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭赏金总览"
              className="rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 统计概览 + 筛选栏 */}
        <div className="space-y-2.5 border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 px-4 py-3 sm:px-5">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setFilter('urgent')}
              className={`flex flex-col items-start rounded-2xl border px-3 py-2 text-left transition ${
                filter === 'urgent'
                  ? 'border-red-400/55 bg-red-500/18'
                  : 'border-red-400/20 bg-red-950/25 hover:border-red-400/40'
              }`}
            >
              <span className="flex items-center gap-1 text-[10.5px] font-medium text-red-200/85">
                <AlertTriangle className="h-3 w-3 text-red-400" />
                紧急任务
              </span>
              <span className="mt-0.5 font-mono text-lg font-bold text-red-300">
                {urgentList.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('active')}
              className={`flex flex-col items-start rounded-2xl border px-3 py-2 text-left transition ${
                filter === 'active'
                  ? 'border-[#F59E0B]/55 bg-[#F59E0B]/16'
                  : 'border-[#F4EFE6]/12 bg-[#11192E]/70 hover:border-[#F59E0B]/35'
              }`}
            >
              <span className="flex items-center gap-1 text-[10.5px] font-medium text-[#FDE68A]/85">
                <Clock className="h-3 w-3 text-[#F59E0B]" />
                全部待办
              </span>
              <span className="mt-0.5 font-mono text-lg font-bold text-[#FEF3C7]">
                {activeList.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter('completed')}
              className={`flex flex-col items-start rounded-2xl border px-3 py-2 text-left transition ${
                filter === 'completed'
                  ? 'border-emerald-400/55 bg-emerald-500/16'
                  : 'border-[#F4EFE6]/12 bg-[#11192E]/70 hover:border-emerald-400/35'
              }`}
            >
              <span className="flex items-center gap-1 text-[10.5px] font-medium text-emerald-200/85">
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                已完成
              </span>
              <span className="mt-0.5 font-mono text-lg font-bold text-emerald-300">
                {completedList.length}
              </span>
            </button>
          </div>
        </div>

        {/* 赏金列表（严格按紧急日期升序） */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5 sm:p-5">
          {visibleItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0F1729]/60 px-4 py-10 text-center text-xs text-[#94A3B8]">
              {filter === 'urgent'
                ? '太棒了！当前没有任何已过紧急日期的紧急作业。'
                : filter === 'completed'
                  ? '暂无已完成的作业赏金。'
                  : '暂无待办作业赏金，可点击右上角「管理作业」录入课程作业。'}
            </div>
          ) : (
            visibleItems.map((entry) => {
              const { bounty, difficulty, isUrgent, isOverdue } = entry;
              const diffMeta = BOUNTY_DIFFICULTY_META[difficulty];
              const { continent, chapter, cityNode } = resolveContext(bounty.id);
              const isCompleted = bounty.status === 'completed';

              return (
                <article
                  key={bounty.id}
                  className={`rounded-2xl border p-3.5 transition ${
                    isUrgent
                      ? 'border-red-400/45 bg-gradient-to-r from-red-950/48 via-[#181223]/92 to-[#101729]/90 shadow-[0_0_24px_rgba(239,68,68,0.16)]'
                      : isCompleted
                        ? 'border-[#F4EFE6]/10 bg-[#0F1729]/60 opacity-80'
                        : 'border-[#F4EFE6]/14 bg-[#10182B]/85 hover:border-[#F59E0B]/35'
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
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${DARK_DIFF_BADGE[difficulty]}`}
                        >
                          {diffMeta.label} · {entry.offsetLabel}
                        </span>
                        {continent && (
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-[#94A3B8]">
                            <Compass className="h-3 w-3 text-[#38BDF8]" />
                            {continent.name}
                            {chapter || cityNode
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
                    </div>

                    <div
                      className={`shrink-0 rounded-xl border px-2.5 py-1 text-right text-[10.5px] font-semibold ${
                        isUrgent
                          ? 'border-red-400/40 bg-red-500/18 text-red-200'
                          : isCompleted
                            ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                            : 'border-[#38BDF8]/30 bg-[#38BDF8]/12 text-[#BAE6FD]'
                      }`}
                    >
                      {entry.statusSummary}
                    </div>
                  </div>

                  {/* 日期与奖励明细行 */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F4EFE6]/10 pt-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#CBD5E1]">
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle
                          className={`h-3 w-3 ${
                            isUrgent ? 'text-red-400' : 'text-[#F59E0B]'
                          }`}
                        />
                        <span className="text-[#94A3B8]">紧急日</span>
                        <span className="font-mono font-semibold">
                          {entry.urgencyDateText}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3 text-[#38BDF8]" />
                        <span className="text-[#94A3B8]">截止</span>
                        <span className="font-mono">{entry.deadlineDateText}</span>
                      </span>
                      <span className="text-[10.5px] text-[#94A3B8]">
                        奖励 +{bounty.rewardPreview?.aether ?? diffMeta.reward.aether} 以太 · +
                        {bounty.rewardPreview?.stardust ?? diffMeta.reward.stardust} 星尘
                      </span>
                    </div>

                    {/* 快捷动作按钮 */}
                    <div className="flex items-center gap-1.5">
                      {cityNode && continent && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            enterContinent(continent.id);
                            selectNode(cityNode.id);
                            requestCameraFlyTo(cityNode.x, cityNode.y, { zoom: 1.05 });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] transition hover:bg-[#F4EFE6]/14 hover:text-white"
                        >
                          <MapPin className="h-3 w-3 text-[#38BDF8]" />
                          前往城邦
                        </button>
                      )}

                      {isCompleted ? (
                        !bounty.lootClaimed ? (
                          <button
                            type="button"
                            onClick={() => claimBountyLoot(bounty.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8] px-2.5 py-1 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#7DD3FC]"
                          >
                            <Gift className="h-3 w-3" />
                            领取盲盒
                          </button>
                        ) : null
                      ) : cityNode ? (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            startFocusSession(cityNode.id, bounty.id);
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
                      ) : continent && chapter ? (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            startPlacingChapter(continent.id, chapter.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/22 px-2.5 py-1 text-[11px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
                        >
                          <MapPin className="h-3 w-3" />
                          去大陆安放城市
                        </button>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
