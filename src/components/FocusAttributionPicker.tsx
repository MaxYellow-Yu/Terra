import { useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Check,
  Compass,
  ScrollText,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getLocalDateString,
  type FocusAttributionTarget,
} from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import type { EntityId } from '@/types/world';

interface FocusAttributionPickerProps {
  readonly selected: readonly FocusAttributionTarget[];
  readonly onChange: (next: readonly FocusAttributionTarget[]) => void;
  /** 排除当前主会话已绑定的目标，避免在“顺便归档其他任务”时重复出现 */
  readonly excludeNodeId?: EntityId | null;
  readonly excludeBountyId?: EntityId | null;
  readonly excludeHabitId?: EntityId | null;
  readonly compact?: boolean;
}

type PickerTab = 'today' | 'bounties' | 'nodes' | 'habits';

function getAttributionKey(target: FocusAttributionTarget): string {
  if (target.kind === 'node') return `node:${target.nodeId}`;
  if (target.kind === 'bounty') return `bounty:${target.bountyId}`;
  return `habit:${target.habitId}`;
}

/**
 * 事后多选归属选择器（支持一次勾选多个城邦/灯塔/赏金/脑力习惯，
 * 并可对每项独立切换「标记完成/点亮」或「仅计进度」，不选则直接按自由探索领奖）
 */
export function FocusAttributionPicker({
  selected,
  onChange,
  excludeNodeId = null,
  excludeBountyId = null,
  excludeHabitId = null,
  compact = false,
}: FocusAttributionPickerProps) {
  const continents = useWorldStore((s) => s.continents);
  const nodes = useWorldStore((s) => s.nodes);
  const bounties = useWorldStore((s) => s.bounties);
  const customHabits = useWorldStore((s) => s.customHabits ?? []);

  const [tab, setTab] = useState<PickerTab>('today');
  const [query, setQuery] = useState('');

  const todayYmd = getLocalDateString();

  const continentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of continents) {
      if (!c.isDeleted) map.set(c.id, c.name);
    }
    return map;
  }, [continents]);

  const activeBounties = useMemo(
    () =>
      bounties.filter(
        (b) => !b.isDeleted && b.status === 'active' && b.id !== excludeBountyId,
      ),
    [bounties, excludeBountyId],
  );

  const availableNodes = useMemo(
    () =>
      nodes
        .filter((n) => !n.isDeleted && n.id !== excludeNodeId)
        .sort((a, b) => {
          // 未点亮的节点排在前面
          if (a.status !== 'lit' && b.status === 'lit') return -1;
          if (a.status === 'lit' && b.status !== 'lit') return 1;
          return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        }),
    [nodes, excludeNodeId],
  );

  const mentalHabits = useMemo(
    () =>
      customHabits.filter(
        (h) => h.category === 'mental' && h.id !== excludeHabitId,
      ),
    [customHabits, excludeHabitId],
  );

  const selectedMap = useMemo(() => {
    const map = new Map<string, FocusAttributionTarget>();
    for (const item of selected) {
      map.set(getAttributionKey(item), item);
    }
    return map;
  }, [selected]);

  const toggleItem = (target: FocusAttributionTarget) => {
    const key = getAttributionKey(target);
    if (selectedMap.has(key)) {
      onChange(selected.filter((item) => getAttributionKey(item) !== key));
    } else {
      onChange([...selected, { ...target, markCompleted: true }]);
    }
  };

  const toggleMarkCompleted = (key: string) => {
    onChange(
      selected.map((item) =>
        getAttributionKey(item) === key
          ? { ...item, markCompleted: item.markCompleted === false ? true : false }
          : item,
      ),
    );
  };

  const resolveLabel = (target: FocusAttributionTarget): { title: string; badge: string } => {
    if (target.kind === 'node') {
      const n = nodes.find((x) => x.id === target.nodeId);
      const kindLabel =
        n?.nodeType === 'wonder' ? '奇观' : n?.nodeType === 'city' ? '城邦' : '灯塔';
      return { title: n?.title ?? '未知节点', badge: kindLabel };
    }
    if (target.kind === 'bounty') {
      const b = bounties.find((x) => x.id === target.bountyId);
      return { title: b?.title ?? '未知赏金', badge: '赏金' };
    }
    const h = customHabits.find((x) => x.id === target.habitId);
    return { title: h?.name ?? '脑力习惯', badge: '习惯' };
  };

  const normalizedQuery = query.trim().toLowerCase();

  const todayItems = useMemo(() => {
    const list: Array<{
      readonly target: FocusAttributionTarget;
      readonly title: string;
      readonly subtitle: string;
      readonly badge: string;
    }> = [];
    for (const b of activeBounties) {
      if (b.scheduledDates?.includes(todayYmd)) {
        list.push({
          target: { kind: 'bounty', bountyId: b.id, markCompleted: true },
          title: b.title,
          subtitle: b.continentId ? (continentNameById.get(b.continentId) ?? '赏金任务') : '今日赏金',
          badge: '赏金',
        });
      }
    }
    for (const n of availableNodes) {
      if (n.status !== 'lit' && n.scheduledDates?.includes(todayYmd)) {
        list.push({
          target: { kind: 'node', nodeId: n.id, markCompleted: true },
          title: n.title,
          subtitle: continentNameById.get(n.continentId) ?? '今日排期',
          badge: n.nodeType === 'wonder' ? '奇观' : n.nodeType === 'city' ? '城邦' : '灯塔',
        });
      }
    }
    for (const h of mentalHabits) {
      if (h.lastCompletedDate !== todayYmd) {
        list.push({
          target: { kind: 'habit', habitId: h.id, markCompleted: true },
          title: h.name,
          subtitle: '今日待完成脑力习惯',
          badge: '习惯',
        });
      }
    }
    return list;
  }, [activeBounties, availableNodes, mentalHabits, todayYmd, continentNameById]);

  const displayedItems = useMemo(() => {
    let raw: Array<{
      readonly target: FocusAttributionTarget;
      readonly title: string;
      readonly subtitle: string;
      readonly badge: string;
      readonly dim?: boolean;
    }> = [];

    if (normalizedQuery) {
      // 有搜索词时跨全部分类即时检索
      raw = [
        ...activeBounties.map((b) => ({
          target: { kind: 'bounty' as const, bountyId: b.id, markCompleted: true },
          title: b.title,
          subtitle: b.continentId ? (continentNameById.get(b.continentId) ?? '赏金') : '悬赏任务',
          badge: '赏金',
        })),
        ...availableNodes.map((n) => ({
          target: { kind: 'node' as const, nodeId: n.id, markCompleted: true },
          title: n.title,
          subtitle: `${continentNameById.get(n.continentId) ?? '未知大陆'}${n.status === 'lit' ? ' · 已点亮' : ''}`,
          badge: n.nodeType === 'wonder' ? '奇观' : n.nodeType === 'city' ? '城邦' : '灯塔',
          dim: n.status === 'lit',
        })),
        ...mentalHabits.map((h) => ({
          target: { kind: 'habit' as const, habitId: h.id, markCompleted: true },
          title: h.name,
          subtitle: h.lastCompletedDate === todayYmd ? '今日已完成' : '脑力习惯',
          badge: '习惯',
          dim: h.lastCompletedDate === todayYmd,
        })),
      ].filter(
        (item) =>
          item.title.toLowerCase().includes(normalizedQuery) ||
          item.subtitle.toLowerCase().includes(normalizedQuery),
      );
    } else if (tab === 'today') {
      raw = todayItems;
    } else if (tab === 'bounties') {
      raw = activeBounties.map((b) => ({
        target: { kind: 'bounty' as const, bountyId: b.id, markCompleted: true },
        title: b.title,
        subtitle: b.continentId ? (continentNameById.get(b.continentId) ?? '赏金') : '悬赏任务',
        badge: '赏金',
      }));
    } else if (tab === 'nodes') {
      raw = availableNodes.slice(0, 60).map((n) => ({
        target: { kind: 'node' as const, nodeId: n.id, markCompleted: true },
        title: n.title,
        subtitle: `${continentNameById.get(n.continentId) ?? '未知大陆'}${n.status === 'lit' ? ' · 已点亮' : ''}`,
        badge: n.nodeType === 'wonder' ? '奇观' : n.nodeType === 'city' ? '城邦' : '灯塔',
        dim: n.status === 'lit',
      }));
    } else {
      raw = mentalHabits.map((h) => ({
        target: { kind: 'habit' as const, habitId: h.id, markCompleted: true },
        title: h.name,
        subtitle: h.lastCompletedDate === todayYmd ? '今日已完成 · 仍可累积航程' : '脑力习惯 · 勾选令帆船启航',
        badge: '习惯',
        dim: h.lastCompletedDate === todayYmd,
      }));
    }
    return raw;
  }, [
    normalizedQuery,
    tab,
    todayItems,
    activeBounties,
    availableNodes,
    mentalHabits,
    continentNameById,
    todayYmd,
  ]);

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#F4EFE6]/12 bg-[#070C18]/85 p-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#E0F2FE]">
          <Sparkles className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>归档至任务 / 城邦 / 习惯（可多选，不选则自由领奖）</span>
        </span>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[10.5px] text-[#94A3B8] hover:text-white"
          >
            清空已选 ({selected.length})
          </button>
        )}
      </div>

      {/* 已勾选归属胶囊列表（每项可单独切换“完成/点亮”或“仅记进度”） */}
      {selected.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((item) => {
            const key = getAttributionKey(item);
            const info = resolveLabel(item);
            const markDone = item.markCompleted !== false;
            return (
              <div
                key={key}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#38BDF8]/40 bg-[#38BDF8]/14 py-0.5 pl-2 pr-1 text-[10.5px] text-[#E0F2FE]"
              >
                <span className="shrink-0 rounded bg-[#070B16]/70 px-1 py-0.2 text-[9.5px] text-[#7DD3FC]">
                  {info.badge}
                </span>
                <span className="max-w-[140px] truncate font-medium">{info.title}</span>
                <button
                  type="button"
                  onClick={() => toggleMarkCompleted(key)}
                  title="点击切换：标记完成/点亮 或 仅归档进度"
                  className={`shrink-0 rounded-full px-1.5 py-0.2 text-[9.5px] font-semibold transition ${
                    markDone
                      ? 'bg-emerald-500/28 text-emerald-200 hover:bg-emerald-500/40'
                      : 'bg-amber-500/22 text-amber-200 hover:bg-amber-500/35'
                  }`}
                >
                  {markDone ? (item.kind === 'node' ? '点亮' : '完成') : '仅记进度'}
                </button>
                <button
                  type="button"
                  onClick={() => toggleItem(item)}
                  aria-label="移除该归属"
                  className="rounded-full p-0.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-[#38BDF8]/25 bg-[#38BDF8]/[0.05] px-2.5 py-1.5 text-[10.5px] text-[#BAE6FD]/85">
          当前未选归属：可直接按「自由探索」领取全部专注收获，也可以在下方顺手勾选中途做过的多个任务。
        </div>
      )}

      {/* 分类标签 + 搜索 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'today', label: `今日 (${todayItems.length})`, icon: CalendarDays },
            { id: 'bounties', label: `赏金 (${activeBounties.length})`, icon: ScrollText },
            { id: 'nodes', label: `节点 (${availableNodes.length})`, icon: Compass },
            { id: 'habits', label: `习惯 (${mentalHabits.length})`, icon: BookOpen },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = !normalizedQuery && tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setQuery('');
                setTab(t.id);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                active
                  ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                  : 'bg-[#0F1729] text-[#94A3B8] hover:bg-[#16233E] hover:text-[#F4EFE6]'
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索任意城邦、灯塔、赏金或习惯..."
          className="w-full rounded-xl border border-[#F4EFE6]/12 bg-[#0B1120] py-1.5 pl-8 pr-3 text-[11px] text-[#F4EFE6] placeholder:text-[#64748B] focus:border-[#38BDF8]/50 focus:outline-none"
        />
      </div>

      {/* 候选滚动列表 */}
      <div
        className={`space-y-1 overflow-y-auto pr-0.5 ${
          compact ? 'max-h-36' : 'max-h-48'
        }`}
      >
        {displayedItems.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-[#64748B]">
            {normalizedQuery
              ? '未找到匹配项，换个关键词或直接自由探索领奖吧'
              : tab === 'today'
                ? '今日排期已清空，可切换上方标签选择任意任务或直接自由领奖'
                : '暂无可选项'}
          </div>
        ) : (
          displayedItems.map((item) => {
            const key = getAttributionKey(item.target);
            const checked = selectedMap.has(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleItem(item.target)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left transition ${
                  checked
                    ? 'border-[#38BDF8]/55 bg-[#38BDF8]/16 text-white'
                    : 'border-[#F4EFE6]/8 bg-[#0D1527]/75 text-[#E2E8F0] hover:border-[#F4EFE6]/22 hover:bg-[#131E36]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      checked
                        ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B16]'
                        : 'border-[#64748B]/60 bg-transparent'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <div className="min-w-0">
                    <div
                      className={`truncate text-[11.5px] font-medium ${
                        item.dim && !checked ? 'text-[#94A3B8]' : ''
                      }`}
                    >
                      {item.title}
                    </div>
                    <div className="truncate text-[9.5px] text-[#94A3B8]">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-[#070B16]/80 px-1.5 py-0.5 text-[9.5px] text-[#7DD3FC]">
                  {item.badge}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
