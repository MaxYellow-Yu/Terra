import { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Feather,
  MessageSquareHeart,
  Pencil,
  Pin,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useWorldStore } from '@/store/useWorldStore';
import {
  EXCERPT_CATEGORY_META,
  type ExcerptCategory,
  type InspirationExcerpt,
} from '@/types/world';
import { ChatMarkdownContent } from './ChatMarkdownContent';

interface ExcerptPavilionPanelProps {
  readonly onCloseModal?: () => void;
}

const EMPTY_EXCERPTS: readonly InspirationExcerpt[] = [];
const ALL_CATEGORIES: readonly ExcerptCategory[] = [
  'book',
  'article',
  'lecture',
  'podcast',
  'thought',
  'other',
];

function parseTagsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，、;\s#]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    ),
  ).slice(0, 8);
}

/**
 * 「拾光摘录阁」主城功能建筑面板：
 * - 专门珍藏让你深受启发的书摘、文章金句、课堂妙语与个人灵光；
 * - 支持出处/作者、个人思考批注、自定义标签、Markdown & LaTeX 排版、置顶、全文检索与「今日拾光」随机漫步；
 * - 支持一键复制摘抄，或直接带给伴读居民一起深聊探讨。
 */
export function ExcerptPavilionPanel({ onCloseModal }: ExcerptPavilionPanelProps) {
  const excerpts = useWorldStore((s) => s.inspirationExcerpts ?? EMPTY_EXCERPTS);
  const addInspirationExcerpt = useWorldStore((s) => s.addInspirationExcerpt);
  const updateInspirationExcerpt = useWorldStore((s) => s.updateInspirationExcerpt);
  const toggleExcerptPin = useWorldStore((s) => s.toggleExcerptPin);
  const deleteInspirationExcerpt = useWorldStore((s) => s.deleteInspirationExcerpt);
  const openResidentDialogue = useWorldStore((s) => s.openResidentDialogue);

  const [showComposer, setShowComposer] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quoteDraft, setQuoteDraft] = useState('');
  const [sourceDraft, setSourceDraft] = useState('');
  const [authorDraft, setAuthorDraft] = useState('');
  const [reflectionDraft, setReflectionDraft] = useState('');
  const [categoryDraft, setCategoryDraft] = useState<ExcerptCategory>('book');
  const [tagsDraft, setTagsDraft] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'pinned' | ExcerptCategory>('all');
  const [tagFilter, setTagFilter] = useState<string>('');
  const [spotlightSeed, setSpotlightSeed] = useState<number>(() =>
    Math.floor(Date.now() / 86_400_000),
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ex of excerpts) {
      for (const tag of ex.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([tag]) => tag);
  }, [excerpts]);

  const spotlightExcerpt = useMemo(() => {
    if (excerpts.length === 0) return null;
    const idx = Math.abs(spotlightSeed) % excerpts.length;
    return excerpts[idx] ?? excerpts[0]!;
  }, [excerpts, spotlightSeed]);

  const filteredExcerpts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...excerpts]
      .filter((ex) => {
        if (categoryFilter === 'pinned' && !ex.isPinned) return false;
        if (
          categoryFilter !== 'all' &&
          categoryFilter !== 'pinned' &&
          ex.category !== categoryFilter
        ) {
          return false;
        }
        if (tagFilter && !ex.tags.includes(tagFilter)) return false;
        if (!q) return true;
        const hay = [
          ex.quote,
          ex.source ?? '',
          ex.author ?? '',
          ex.reflection ?? '',
          ex.tags.join(' '),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
          return a.isPinned ? -1 : 1;
        }
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [excerpts, searchQuery, categoryFilter, tagFilter]);

  const resetComposer = () => {
    setEditingId(null);
    setQuoteDraft('');
    setSourceDraft('');
    setAuthorDraft('');
    setReflectionDraft('');
    setCategoryDraft('book');
    setTagsDraft('');
    setShowComposer(false);
  };

  const openEditComposer = (ex: InspirationExcerpt) => {
    setEditingId(ex.id);
    setQuoteDraft(ex.quote);
    setSourceDraft(ex.source ?? '');
    setAuthorDraft(ex.author ?? '');
    setReflectionDraft(ex.reflection ?? '');
    setCategoryDraft(ex.category);
    setTagsDraft(ex.tags.join(', '));
    setShowComposer(true);
  };

  const handleSave = () => {
    if (!quoteDraft.trim()) return;
    const parsedTags = parseTagsInput(tagsDraft);
    if (editingId) {
      updateInspirationExcerpt(editingId, {
        quote: quoteDraft,
        source: sourceDraft,
        author: authorDraft,
        reflection: reflectionDraft,
        category: categoryDraft,
        tags: parsedTags,
      });
    } else {
      addInspirationExcerpt({
        quote: quoteDraft,
        source: sourceDraft,
        author: authorDraft,
        reflection: reflectionDraft,
        category: categoryDraft,
        tags: parsedTags,
      });
    }
    resetComposer();
  };

  const handleCopy = async (ex: InspirationExcerpt) => {
    const attribution = [ex.author, ex.source ? `《${ex.source}》` : ''].filter(Boolean).join(' · ');
    const text = [
      `> ${ex.quote.replace(/\n/g, '\n> ')}`,
      attribution ? `—— ${attribution}` : '',
      ex.reflection ? `\n批注：${ex.reflection}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(ex.id);
      setTimeout(() => setCopiedId((prev) => (prev === ex.id ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleDiscussWithResident = (ex: InspirationExcerpt) => {
    void handleCopy(ex);
    onCloseModal?.();
    openResidentDialogue({ action: 'chat' });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs sm:p-5">
      <div className="space-y-4">
        {/* 1. 顶部操作栏 + 「今日拾光」随机启发卡片 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[#CBD5E1]">
            <Feather className="h-4 w-4 text-amber-300" />
            <span>
              已珍藏 <strong className="font-mono text-white">{excerpts.length}</strong> 条启发摘抄
              （云端多端实时同步）
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (showComposer && !editingId) {
                resetComposer();
              } else {
                setEditingId(null);
                setQuoteDraft('');
                setSourceDraft('');
                setAuthorDraft('');
                setReflectionDraft('');
                setCategoryDraft('book');
                setTagsDraft('');
                setShowComposer(true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-400 px-3.5 py-2 text-xs font-bold text-[#070B16] shadow transition hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>摘抄新片段</span>
          </button>
        </div>

        {spotlightExcerpt && !showComposer && (
          <div className="relative overflow-hidden rounded-2xl border border-amber-400/35 bg-gradient-to-br from-[#1D1A12]/90 via-[#12182C]/95 to-[#0D1326] p-4 shadow-[0_10px_30px_rgba(0,0,0,0.35)]">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-200">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                <span>拾光漫步 · 温故知新</span>
              </span>
              {excerpts.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSpotlightSeed((s) => s + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/12 px-2 py-0.5 text-[10.5px] text-amber-100 hover:bg-amber-500/22"
                >
                  <Shuffle className="h-3 w-3" />
                  <span>换一句</span>
                </button>
              )}
            </div>
            <blockquote className="border-l-2 border-amber-400/75 pl-3 text-[13px] leading-relaxed text-[#FEF3C7]">
              <ChatMarkdownContent content={spotlightExcerpt.quote} />
            </blockquote>
            {(spotlightExcerpt.source || spotlightExcerpt.author) && (
              <div className="mt-2 text-right text-[11px] text-amber-200/80">
                —— {[spotlightExcerpt.author, spotlightExcerpt.source ? `《${spotlightExcerpt.source}》` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* 2. 新建 / 编辑摘抄表单 */}
        {showComposer && (
          <div className="space-y-3 rounded-2xl border border-amber-400/40 bg-[#10182E]/95 p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-bold text-amber-200">
                <BookOpen className="h-4 w-4" />
                <span>{editingId ? '编辑这条摘抄' : '记录一段令你受启发的文字'}</span>
              </span>
              <button
                type="button"
                onClick={resetComposer}
                aria-label="取消编辑"
                className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {ALL_CATEGORIES.map((cat) => {
                const meta = EXCERPT_CATEGORY_META[cat];
                const active = categoryDraft === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryDraft(cat)}
                    className={`rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? 'border-amber-400 bg-amber-500/25 text-white'
                        : 'border-[#F4EFE6]/14 bg-[#070B16] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {meta.icon} {meta.label}
                  </button>
                );
              })}
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[#CBD5E1]">
                摘抄原文（支持 Markdown 与 LaTeX 公式） *
              </span>
              <textarea
                rows={4}
                value={quoteDraft}
                onChange={(e) => setQuoteDraft(e.target.value)}
                placeholder="把打动你的句子、段落、公式或洞察贴在这里..."
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs leading-relaxed text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[#CBD5E1]">出处 / 书名 / 篇名（可选）</span>
                <input
                  type="text"
                  value={sourceDraft}
                  onChange={(e) => setSourceDraft(e.target.value)}
                  placeholder="例如：深度工作 / 某篇博客"
                  className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#CBD5E1]">作者 / 讲者（可选）</span>
                <input
                  type="text"
                  value={authorDraft}
                  onChange={(e) => setAuthorDraft(e.target.value)}
                  placeholder="例如：Cal Newport / 某位老师"
                  className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#CBD5E1]">我的启发与批注（可选）</span>
              <textarea
                rows={2}
                value={reflectionDraft}
                onChange={(e) => setReflectionDraft(e.target.value)}
                placeholder="这段话为什么触动你？可以怎么迁移到你的学习或生活中？"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#CBD5E1]">标签（逗号或空格分隔，可选）</span>
              <input
                type="text"
                value={tagsDraft}
                onChange={(e) => setTagsDraft(e.target.value)}
                placeholder="例如：思维模型, 专注, 计算机系统"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={resetComposer}
                className="rounded-xl border border-[#F4EFE6]/15 px-3 py-1.5 text-xs text-[#94A3B8] hover:text-white"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!quoteDraft.trim()}
                onClick={handleSave}
                className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-4 py-1.5 text-xs font-bold text-[#070B16] hover:bg-amber-300 disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{editingId ? '保存修改' : '珍藏入阁'}</span>
              </button>
            </div>
          </div>
        )}

        {/* 3. 检索与分类筛选栏 */}
        <div className="space-y-2 rounded-2xl border border-[#F4EFE6]/10 bg-[#080E1E]/80 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索摘抄内容、书名、作者、批注或标签..."
              className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] py-1.5 pl-8 pr-8 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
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

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`rounded-lg px-2 py-1 text-[10.5px] font-semibold transition ${
                categoryFilter === 'all'
                  ? 'bg-amber-400 text-[#070B16]'
                  : 'bg-[#11192E] text-[#94A3B8] hover:text-white'
              }`}
            >
              全部 ({excerpts.length})
            </button>
            <button
              type="button"
              onClick={() => setCategoryFilter('pinned')}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold transition ${
                categoryFilter === 'pinned'
                  ? 'bg-amber-400 text-[#070B16]'
                  : 'bg-[#11192E] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Pin className="h-2.5 w-2.5" />
              置顶
            </button>
            {ALL_CATEGORIES.map((cat) => {
              const meta = EXCERPT_CATEGORY_META[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                    categoryFilter === cat
                      ? 'bg-[#38BDF8]/25 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                      : 'bg-[#11192E] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {meta.icon} {meta.label}
                </button>
              );
            })}
          </div>

          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <Tag className="h-3 w-3 text-[#64748B]" />
              {allTags.map((tag) => {
                const active = tagFilter === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setTagFilter(active ? '' : tag)}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] transition ${
                      active
                        ? 'bg-violet-500/30 text-violet-100 ring-1 ring-violet-400/50'
                        : 'bg-white/[0.05] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. 摘抄卡片流 */}
        {filteredExcerpts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0F1729]/60 px-4 py-10 text-center text-[#94A3B8]">
            {excerpts.length === 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-semibold text-[#E2E8F0]">拾光摘录阁还空着呢 ✨</p>
                <p className="text-[11px]">
                  遇到让你眼前一亮的书摘、文章片段、播客金句或课堂灵感，随时点击右上角「摘抄新片段」珍藏下来吧。
                </p>
              </div>
            ) : (
              '没有匹配当前筛选条件的摘抄片段。'
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredExcerpts.map((ex) => {
              const meta = EXCERPT_CATEGORY_META[ex.category] ?? EXCERPT_CATEGORY_META.other;
              return (
                <article
                  key={ex.id}
                  className={`rounded-2xl border p-3.5 transition ${
                    ex.isPinned
                      ? 'border-amber-400/45 bg-gradient-to-br from-[#1B1810]/90 to-[#10182C]/92'
                      : 'border-[#F4EFE6]/12 bg-[#0E162B]/85 hover:border-amber-400/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ex.isPinned && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/22 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                          <Pin className="h-2.5 w-2.5" />
                          置顶
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}
                      >
                        {meta.icon} {meta.label}
                      </span>
                      {(ex.source || ex.author) && (
                        <span className="text-[11px] font-medium text-[#CBD5E1]">
                          {[ex.author, ex.source ? `《${ex.source}》` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-[#64748B]">
                      {ex.createdAt.slice(0, 10)}
                    </span>
                  </div>

                  <blockquote className="mt-2.5 border-l-2 border-amber-400/65 pl-3 text-[12.5px] leading-relaxed text-[#F8FAFC]">
                    <ChatMarkdownContent content={ex.quote} />
                  </blockquote>

                  {ex.reflection && (
                    <div className="mt-2.5 rounded-xl border border-[#38BDF8]/20 bg-[#081224]/85 px-3 py-2 text-[11.5px] leading-relaxed text-[#BAE6FD]">
                      <span className="font-semibold text-[#7DD3FC]">💭 批注：</span>
                      {ex.reflection}
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#F4EFE6]/8 pt-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {ex.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setTagFilter(tagFilter === tag ? '' : tag)}
                          className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-[#CBD5E1] hover:bg-white/12"
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDiscussWithResident(ex)}
                        title="复制片段并打开居民对话一起讨论"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2 py-1 text-[10.5px] text-[#BAE6FD] hover:bg-[#38BDF8]/22"
                      >
                        <MessageSquareHeart className="h-3 w-3" />
                        <span>和居民聊聊</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(ex)}
                        title="复制摘抄"
                        className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
                      >
                        {copiedId === ex.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-300" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExcerptPin(ex.id)}
                        title={ex.isPinned ? '取消置顶' : '置顶珍藏'}
                        className={`rounded-lg p-1.5 transition hover:bg-white/10 ${
                          ex.isPinned ? 'text-amber-300' : 'text-[#94A3B8] hover:text-amber-200'
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditComposer(ex)}
                        title="编辑"
                        className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteInspirationExcerpt(ex.id)}
                        title="删除"
                        className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
