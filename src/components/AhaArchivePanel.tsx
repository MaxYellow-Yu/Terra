import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Castle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Flame,
  Lightbulb,
  MapPin,
  MessageSquareHeart,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useWorldStore } from '@/store/useWorldStore';
import type { WorldNodeType } from '@/types/world';
import { ChatMarkdownContent } from './ChatMarkdownContent';

interface AhaArchivePanelProps {
  readonly onCloseModal?: () => void;
}

interface FlattenedAhaEntry {
  readonly id: string;
  readonly content: string;
  readonly createdAt: string;
  readonly dateYmd: string;
  readonly timeHm: string;
  readonly continentId: string;
  readonly continentName: string;
  readonly nodeId: string;
  readonly nodeTitle: string;
  readonly nodeType: WorldNodeType;
  readonly nodeStatus: 'lit' | 'misty' | 'hidden';
  readonly nodeX: number;
  readonly nodeY: number;
}

const NODE_TYPE_META: Readonly<
  Record<WorldNodeType, { readonly label: string; readonly cls: string }>
> = {
  city: {
    label: '城邦',
    cls: 'border-amber-400/40 bg-amber-500/18 text-amber-200',
  },
  beacon: {
    label: '灯塔',
    cls: 'border-sky-400/40 bg-sky-500/18 text-sky-200',
  },
  wonder: {
    label: '奇观',
    cls: 'border-purple-400/45 bg-purple-500/20 text-purple-200',
  },
};

function formatLocalYmdHm(iso: string): { readonly dateYmd: string; readonly timeHm: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return { dateYmd: iso.slice(0, 10) || '未知日期', timeHm: '' };
  }
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return { dateYmd: `${y}-${m}-${d}`, timeHm: `${hh}:${mm}` };
}

/**
 * 「顿悟档案馆」主城核心功能建筑面板：
 * - 汇总全宇宙所有有效大陆与城邦/灯塔/奇观下的 Aha Notes；
 * - 支持「按时间线」与「按大陆 + 城邦/节点」两种清晰视图随时切换；
 * - 支持全文检索、按大陆筛选、一键飞往对应节点、一键开启专注与带去和居民深聊。
 */
export function AhaArchivePanel({ onCloseModal }: AhaArchivePanelProps) {
  const continents = useWorldStore((s) => s.continents);
  const nodes = useWorldStore((s) => s.nodes);
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const selectNode = useWorldStore((s) => s.selectNode);
  const requestCameraFlyTo = useWorldStore((s) => s.requestCameraFlyTo);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);

  const [viewMode, setViewMode] = useState<'timeline' | 'continent'>('timeline');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [continentFilter, setContinentFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [collapsedContinents, setCollapsedContinents] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );

  const allEntries = useMemo(() => {
    const continentMap = new Map(activeContinents.map((c) => [c.id, c]));
    const out: FlattenedAhaEntry[] = [];
    for (const node of nodes) {
      if (node.isDeleted) continue;
      const cont = continentMap.get(node.continentId);
      if (!cont) continue;
      for (const note of node.ahaNotes) {
        const { dateYmd, timeHm } = formatLocalYmdHm(note.createdAt);
        out.push({
          id: note.id,
          content: note.content,
          createdAt: note.createdAt,
          dateYmd,
          timeHm,
          continentId: cont.id,
          continentName: cont.name,
          nodeId: node.id,
          nodeTitle: node.title,
          nodeType: node.nodeType,
          nodeStatus: node.status,
          nodeX: node.x,
          nodeY: node.y,
        });
      }
    }
    return out;
  }, [activeContinents, nodes]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEntries
      .filter((entry) => {
        if (continentFilter !== 'all' && entry.continentId !== continentFilter) {
          return false;
        }
        if (!q) return true;
        return (
          entry.content.toLowerCase().includes(q) ||
          entry.nodeTitle.toLowerCase().includes(q) ||
          entry.continentName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        sortOrder === 'desc'
          ? b.createdAt.localeCompare(a.createdAt)
          : a.createdAt.localeCompare(b.createdAt),
      );
  }, [allEntries, continentFilter, searchQuery, sortOrder]);

  // 视图 1：按日期分组的时间线
  const timelineGroups = useMemo(() => {
    const map = new Map<string, FlattenedAhaEntry[]>();
    for (const entry of filteredEntries) {
      const list = map.get(entry.dateYmd) ?? [];
      list.push(entry);
      map.set(entry.dateYmd, list);
    }
    return Array.from(map.entries());
  }, [filteredEntries]);

  // 视图 2：按「大陆 → 城邦 / 灯塔 / 奇观」两级结构分组
  const continentGroups = useMemo(() => {
    const contMap = new Map<
      string,
      {
        readonly continentId: string;
        readonly continentName: string;
        readonly totalNotes: number;
        readonly nodes: Map<
          string,
          {
            readonly nodeId: string;
            readonly nodeTitle: string;
            readonly nodeType: WorldNodeType;
            readonly nodeStatus: 'lit' | 'misty' | 'hidden';
            readonly nodeX: number;
            readonly nodeY: number;
            readonly notes: FlattenedAhaEntry[];
          }
        >;
      }
    >();

    for (const entry of filteredEntries) {
      let cGroup = contMap.get(entry.continentId);
      if (!cGroup) {
        cGroup = {
          continentId: entry.continentId,
          continentName: entry.continentName,
          totalNotes: 0,
          nodes: new Map(),
        };
        contMap.set(entry.continentId, cGroup);
      }
      const nextCount = cGroup.totalNotes + 1;
      contMap.set(entry.continentId, { ...cGroup, totalNotes: nextCount });

      let nGroup = cGroup.nodes.get(entry.nodeId);
      if (!nGroup) {
        nGroup = {
          nodeId: entry.nodeId,
          nodeTitle: entry.nodeTitle,
          nodeType: entry.nodeType,
          nodeStatus: entry.nodeStatus,
          nodeX: entry.nodeX,
          nodeY: entry.nodeY,
          notes: [],
        };
        cGroup.nodes.set(entry.nodeId, nGroup);
      }
      nGroup.notes.push(entry);
    }

    const typePriority: Record<WorldNodeType, number> = { city: 0, wonder: 1, beacon: 2 };
    return Array.from(contMap.values())
      .map((cg) => ({
        continentId: cg.continentId,
        continentName: cg.continentName,
        totalNotes: cg.totalNotes,
        nodeList: Array.from(cg.nodes.values()).sort((a, b) => {
          const p = typePriority[a.nodeType] - typePriority[b.nodeType];
          if (p !== 0) return p;
          return b.notes.length - a.notes.length;
        }),
      }))
      .sort((a, b) => b.totalNotes - a.totalNotes);
  }, [filteredEntries]);

  const handleCopyNote = async (entry: FlattenedAhaEntry) => {
    const text = `【${entry.continentName} › ${entry.nodeTitle}】(${entry.dateYmd})\n${entry.content}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((prev) => (prev === entry.id ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleFlyToNode = (entry: Pick<FlattenedAhaEntry, 'continentId' | 'nodeId' | 'nodeX' | 'nodeY'>) => {
    onCloseModal?.();
    enterContinent(entry.continentId);
    selectNode(entry.nodeId);
    requestCameraFlyTo(entry.nodeX, entry.nodeY, { zoom: 1.05 });
  };

  const handleFocusNode = (nodeId: string) => {
    onCloseModal?.();
    startFocusSession(nodeId);
  };

  const handleChatNote = (entry: FlattenedAhaEntry) => {
    void handleCopyNote(entry);
    onCloseModal?.();
    openResidentDialogue({ action: 'chat' });
  };

  const toggleCollapseContinent = (contId: string) => {
    setCollapsedContinents((prev) => {
      const next = new Set(prev);
      if (next.has(contId)) next.delete(contId);
      else next.add(contId);
      return next;
    });
  };

  const coveredNodesCount = useMemo(
    () => new Set(allEntries.map((e) => e.nodeId)).size,
    [allEntries],
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs sm:p-5">
      <div className="space-y-4">
        {/* 1. 顶部统计与双视图切换栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#38BDF8]/30 bg-gradient-to-r from-[#0E1E36]/90 to-[#11192E]/90 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Lightbulb className="h-4.5 w-4.5 shrink-0 text-[#F59E0B]" />
            <div>
              <div className="text-sm font-bold text-white">
                全宇宙已珍藏 <span className="font-mono text-[#FDE68A]">{allEntries.length}</span> 条 Aha 顿悟
              </div>
              <div className="text-[10.5px] text-[#94A3B8]">
                分布于 {activeContinents.length} 片大陆 · {coveredNodesCount} 座城邦 / 灯塔 / 奇观
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('timeline')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  viewMode === 'timeline'
                    ? 'bg-[#38BDF8] text-[#070B16]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>按时间线</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('continent')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  viewMode === 'continent'
                    ? 'bg-[#F59E0B] text-[#070B16]'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                <span>按大陆 + 城邦</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
              className="inline-flex items-center gap-1 rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-2.5 py-1.5 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8]/45 hover:text-white"
              title="切换时间排序方向"
            >
              <ArrowDownUp className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{sortOrder === 'desc' ? '最新优先' : '最早优先'}</span>
            </button>
          </div>
        </div>

        {/* 2. 搜索与大陆筛选栏 */}
        <div className="space-y-2 rounded-2xl border border-[#F4EFE6]/10 bg-[#080E1E]/85 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索顿悟内容、城邦/灯塔名或大陆名称..."
              className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] py-1.5 pl-8 pr-8 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {activeContinents.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setContinentFilter('all')}
                className={`rounded-lg px-2 py-1 text-[10.5px] font-semibold transition ${
                  continentFilter === 'all'
                    ? 'bg-[#38BDF8] text-[#070B16]'
                    : 'bg-[#11192E] text-[#94A3B8] hover:text-white'
                }`}
              >
                全部大陆 ({allEntries.length})
              </button>
              {activeContinents.map((cont) => {
                const cnt = allEntries.filter((e) => e.continentId === cont.id).length;
                return (
                  <button
                    key={cont.id}
                    type="button"
                    onClick={() => setContinentFilter(cont.id)}
                    className={`rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                      continentFilter === cont.id
                        ? 'bg-[#38BDF8]/25 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                        : 'bg-[#11192E] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {cont.name} ({cnt})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. 主体展示区 */}
        {filteredEntries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0F1729]/60 px-4 py-12 text-center text-[#94A3B8]">
            {allEntries.length === 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-[#E2E8F0]">尚无 Aha 顿悟笔记 ✨</p>
                <p className="text-[11px]">
                  在任意大陆的城邦、灯塔或专注界面中写下「Aha! 顿悟碎片」，都会自动汇聚在这里。
                </p>
              </div>
            ) : (
              '没有匹配当前筛选或关键词的 Aha 顿悟记录。'
            )}
          </div>
        ) : viewMode === 'timeline' ? (
          /* === 视图 A：按时间线罗列 === */
          <div className="space-y-4">
            {timelineGroups.map(([dateYmd, dayNotes]) => (
              <section key={dateYmd} className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />
                  <span className="font-mono text-xs font-bold text-[#E0F2FE]">{dateYmd}</span>
                  <span className="rounded-full bg-[#38BDF8]/15 px-2 py-0.2 font-mono text-[10px] text-[#7DD3FC]">
                    {dayNotes.length} 条
                  </span>
                </div>
                <div className="space-y-2 border-l border-[#38BDF8]/25 pl-3.5">
                  {dayNotes.map((entry) => {
                    const meta = NODE_TYPE_META[entry.nodeType];
                    return (
                      <article
                        key={entry.id}
                        className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E162B]/88 p-3.5 transition hover:border-[#38BDF8]/40"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#F4EFE6]/14 bg-[#070B16] px-2 py-0.5 text-[10px] font-semibold text-[#CBD5E1]">
                              <Compass className="h-2.5 w-2.5 text-[#38BDF8]" />
                              {entry.continentName}
                            </span>
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.cls}`}>
                              {meta.label}
                            </span>
                            <span className="font-semibold text-white">{entry.nodeTitle}</span>
                          </div>
                          {entry.timeHm && (
                            <span className="font-mono text-[10px] text-[#64748B]">
                              {entry.timeHm}
                            </span>
                          )}
                        </div>

                        <div className="mt-2 rounded-xl bg-[#070C1A]/75 px-3 py-2 text-[12px] leading-relaxed text-[#F8FAFC]">
                          <ChatMarkdownContent content={entry.content} />
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleChatNote(entry)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2 py-1 text-[10.5px] text-[#BAE6FD] hover:bg-[#38BDF8]/22"
                          >
                            <MessageSquareHeart className="h-3 w-3" />
                            <span>居民共读</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyNote(entry)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-white/[0.04] px-2 py-1 text-[10.5px] text-[#CBD5E1] hover:text-white"
                          >
                            {copiedId === entry.id ? (
                              <Check className="h-3 w-3 text-emerald-300" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedId === entry.id ? '已复制' : '复制'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFlyToNode(entry)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2 py-1 text-[10.5px] text-[#E2E8F0] hover:bg-[#F4EFE6]/14"
                          >
                            <MapPin className="h-3 w-3 text-[#38BDF8]" />
                            <span>定位</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFocusNode(entry.nodeId)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/22 px-2 py-1 text-[10.5px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/34"
                          >
                            <Flame className="h-3 w-3 text-[#F59E0B]" />
                            <span>专注</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          /* === 视图 B：按「大陆 + 城邦/灯塔/奇观」分组罗列 === */
          <div className="space-y-3">
            {continentGroups.map((cg) => {
              const collapsed = collapsedContinents.has(cg.continentId);
              return (
                <section
                  key={cg.continentId}
                  className="overflow-hidden rounded-2xl border border-[#F4EFE6]/14 bg-[#0D1528]/90"
                >
                  <button
                    type="button"
                    onClick={() => toggleCollapseContinent(cg.continentId)}
                    className="flex w-full items-center justify-between gap-2 bg-[#111C35]/90 px-4 py-3 text-left transition hover:bg-[#162444]"
                  >
                    <div className="flex items-center gap-2">
                      {collapsed ? (
                        <ChevronRight className="h-4 w-4 text-[#94A3B8]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#38BDF8]" />
                      )}
                      <Compass className="h-4 w-4 text-[#38BDF8]" />
                      <span className="text-sm font-bold text-white">{cg.continentName}</span>
                    </div>
                    <span className="rounded-full bg-[#F59E0B]/20 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#FDE68A]">
                      {cg.nodeList.length} 座节点 · {cg.totalNotes} 条顿悟
                    </span>
                  </button>

                  {!collapsed && (
                    <div className="space-y-3 p-3.5">
                      {cg.nodeList.map((ng) => {
                        const meta = NODE_TYPE_META[ng.nodeType];
                        return (
                          <div
                            key={ng.nodeId}
                            className="rounded-xl border border-[#F4EFE6]/10 bg-[#080E1E]/90 p-3"
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#F4EFE6]/8 pb-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Castle className="h-3.5 w-3.5 text-[#F59E0B]" />
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.cls}`}
                                >
                                  {meta.label}
                                </span>
                                <span className="text-xs font-bold text-white">{ng.nodeTitle}</span>
                                <span className="rounded-full bg-white/[0.07] px-1.5 py-0.2 font-mono text-[9.5px] text-[#CBD5E1]">
                                  {ng.notes.length} 条
                                </span>
                                {ng.nodeStatus === 'lit' && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-300">
                                    <Sparkles className="h-2.5 w-2.5" />
                                    已点亮
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleFlyToNode({
                                      continentId: cg.continentId,
                                      nodeId: ng.nodeId,
                                      nodeX: ng.nodeX,
                                      nodeY: ng.nodeY,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-white/[0.04] px-2 py-0.5 text-[10px] text-[#7DD3FC] hover:bg-[#38BDF8]/18"
                                >
                                  <MapPin className="h-3 w-3" />
                                  定位
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleFocusNode(ng.nodeId)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/35 hover:bg-[#F59E0B]/32"
                                >
                                  <Flame className="h-3 w-3 text-[#F59E0B]" />
                                  专注
                                </button>
                              </div>
                            </div>

                            <div className="space-y-2">
                              {ng.notes.map((note) => (
                                <div
                                  key={note.id}
                                  className="rounded-xl border border-[#F4EFE6]/8 bg-[#0C1427] px-3 py-2"
                                >
                                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#64748B]">
                                    <span className="font-mono">
                                      {note.dateYmd} {note.timeHm}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleChatNote(note)}
                                        className="rounded px-1.5 py-0.5 text-[#7DD3FC] hover:bg-white/10"
                                      >
                                        居民共读
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleCopyNote(note)}
                                        className="rounded px-1.5 py-0.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
                                      >
                                        {copiedId === note.id ? '已复制' : '复制'}
                                      </button>
                                    </div>
                                  </div>
                                  <div className="mt-1 text-[12px] leading-relaxed text-[#F8FAFC]">
                                    <ChatMarkdownContent content={note.content} />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
