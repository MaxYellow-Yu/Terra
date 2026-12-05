import { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Check,
  Compass,
  ImagePlus,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Trophy,
  X,
  ZoomIn,
} from 'lucide-react';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import {
  MILESTONE_CATEGORY_META,
  type MilestoneCategory,
  type MilestoneMoment,
} from '@/types/world';

const EMPTY_MILESTONES: readonly MilestoneMoment[] = [];
const CATEGORY_LIST: readonly MilestoneCategory[] = [
  'achievement',
  'flow_peak',
  'life_moment',
  'courage',
  'small_joy',
];

function compressMomentPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('解析图片失败'));
      img.onload = () => {
        const maxSide = 1200;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 主城功能建筑「荣光纪念厅」交互面板：
 * 记录每一个感到自豪、有成就感或值得珍藏的重要时刻，支持分类筛选、置顶、配图放大与随机重温。
 */
export function MilestoneHallPanel() {
  const moments = useWorldStore((s) => s.milestoneMoments ?? EMPTY_MILESTONES);
  const continents = useWorldStore((s) => s.continents);
  const addMilestoneMoment = useWorldStore((s) => s.addMilestoneMoment);
  const updateMilestoneMoment = useWorldStore((s) => s.updateMilestoneMoment);
  const toggleMilestonePin = useWorldStore((s) => s.toggleMilestonePin);
  const deleteMilestoneMoment = useWorldStore((s) => s.deleteMilestoneMoment);

  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );

  const [categoryFilter, setCategoryFilter] = useState<'all' | 'pinned' | MilestoneCategory>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MilestoneCategory>('achievement');
  const [happenedDate, setHappenedDate] = useState(() => getLocalDateString());
  const [continentName, setContinentName] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [echoIdx, setEchoIdx] = useState(0);
  const [lightboxMoment, setLightboxMoment] = useState<MilestoneMoment | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sortedMoments = useMemo(() => {
    const filtered = moments.filter((m) => {
      if (categoryFilter === 'all') return true;
      if (categoryFilter === 'pinned') return Boolean(m.isPinned);
      return m.category === categoryFilter;
    });
    return [...filtered].sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) {
        return a.isPinned ? -1 : 1;
      }
      if (a.happenedDate !== b.happenedDate) {
        return b.happenedDate.localeCompare(a.happenedDate);
      }
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
  }, [moments, categoryFilter]);

  const echoMoment =
    moments.length > 0 ? moments[echoIdx % moments.length] ?? null : null;

  const openCreateForm = () => {
    setEditingId(null);
    setTitle('');
    setContent('');
    setCategory('achievement');
    setHappenedDate(getLocalDateString());
    setContinentName('');
    setPhotoDataUrl(undefined);
    setPhotoError(null);
    setFormOpen(true);
  };

  const openEditForm = (m: MilestoneMoment) => {
    setEditingId(m.id);
    setTitle(m.title);
    setContent(m.content);
    setCategory(m.category);
    setHappenedDate(m.happenedDate);
    setContinentName(m.continentName ?? '');
    setPhotoDataUrl(m.photoDataUrl);
    setPhotoError(null);
    setFormOpen(true);
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);
    try {
      const dataUrl = await compressMomentPhoto(file);
      setPhotoDataUrl(dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : '图片处理失败');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    if (editingId) {
      updateMilestoneMoment(editingId, {
        title: cleanTitle,
        content: content.trim(),
        category,
        happenedDate: happenedDate || getLocalDateString(),
        continentName: continentName || undefined,
        photoDataUrl,
      });
    } else {
      addMilestoneMoment({
        title: cleanTitle,
        content: content.trim(),
        category,
        happenedDate: happenedDate || getLocalDateString(),
        continentName: continentName || undefined,
        photoDataUrl,
      });
    }
    setFormOpen(false);
    setEditingId(null);
  };

  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        {/* 顶部荣光横幅 + 铭刻新时刻入口 */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-r from-[#231B0E]/92 via-[#151829]/94 to-[#0F172A]/92 p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-sm font-bold text-[#FEF3C7]">
              <Trophy className="h-4 w-4 text-[#F59E0B]" />
              <span>已铭刻 {moments.length} 段闪耀时刻</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[#CBD5E1]/80">
              把每一次攻克难题、坚持到底、灵感迸发或令你心头一热的瞬间留在这里——疲惫时回来重温，你走过的每一步都算数。
            </p>
          </div>
          <button
            type="button"
            onClick={() => (formOpen && !editingId ? setFormOpen(false) : openCreateForm())}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#D97706] to-[#F59E0B] px-3.5 py-2 text-xs font-bold text-[#1A120B] shadow-[0_0_20px_rgba(245,158,11,0.34)] transition hover:brightness-110"
          >
            {formOpen && !editingId ? (
              <>
                <X className="h-3.5 w-3.5" />
                收起记录框
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                铭刻新时刻
              </>
            )}
          </button>
        </div>

        {/* 随机重温一段高光记忆 */}
        {echoMoment && !formOpen && (
          <div className="rounded-2xl border border-purple-400/28 bg-gradient-to-r from-purple-950/35 via-[#13182E]/90 to-[#0E1729]/90 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-purple-200">
                <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
                星辉记忆回响 · {echoMoment.happenedDate}
              </span>
              {moments.length > 1 && (
                <button
                  type="button"
                  onClick={() => setEchoIdx((i) => i + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/14 bg-[#F4EFE6]/6 px-2 py-0.5 text-[10.5px] text-[#CBD5E1] hover:bg-[#F4EFE6]/14 hover:text-white"
                >
                  <RefreshCw className="h-3 w-3" />
                  换一段重温
                </button>
              )}
            </div>
            <div className="mt-1.5 text-sm font-bold text-[#FEF3C7]">
              {MILESTONE_CATEGORY_META[echoMoment.category].symbol} {echoMoment.title}
            </div>
            {echoMoment.content && (
              <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#E2E8F0]/82">
                {echoMoment.content}
              </p>
            )}
          </div>
        )}

        {/* 新建 / 编辑时刻表单 */}
        {formOpen && (
          <form
            onSubmit={handleSubmit}
            className="space-y-3 rounded-2xl border border-[#F59E0B]/40 bg-[#0D1528] p-4 shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-bold text-[#FEF3C7]">
                <Sparkles className="h-4 w-4 text-[#F59E0B]" />
                {editingId ? '编辑纪念时刻' : '铭刻一段有成就感或重要的时刻'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CATEGORY_LIST.map((cat) => {
                const meta = MILESTONE_CATEGORY_META[cat];
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
                      active
                        ? `${meta.accentClass} ring-1 ring-white/40`
                        : 'border-[#F4EFE6]/12 bg-[#070B16] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    <span>{meta.symbol}</span>
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="给这一刻起个标题（如：独立调试通过了卡了两天的 Malloc Lab！）"
              className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B]/60 focus:outline-none"
            />

            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={3}
              placeholder="写下当时的细节、克服了什么困难，或者想对未来自己说的话..."
              className="w-full resize-none rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs leading-relaxed text-[#E2E8F0] placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-1.5 rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-1.5 text-[11px] text-[#CBD5E1]">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                <span className="shrink-0">日期</span>
                <input
                  type="date"
                  value={happenedDate}
                  onChange={(e) => setHappenedDate(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-[11px] text-white focus:outline-none [color-scheme:dark]"
                />
              </label>

              <label className="flex items-center gap-1.5 rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-1.5 text-[11px] text-[#CBD5E1]">
                <Compass className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                <span className="shrink-0">关联学科</span>
                <select
                  value={continentName}
                  onChange={(e) => setContinentName(e.target.value)}
                  className="min-w-0 flex-1 bg-[#070B16] text-[11px] text-white focus:outline-none"
                >
                  <option value="">不限 / 生活与成长</option>
                  {activeContinents.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* 可选配图上传 */}
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-3 py-1.5 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#F4EFE6]/14"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[#38BDF8]" />
                {photoDataUrl ? '更换纪念照片' : '附加纪念照片（可选）'}
              </button>
              {photoDataUrl && (
                <div className="flex items-center gap-2">
                  <img
                    src={photoDataUrl}
                    alt="预览"
                    className="h-10 w-14 rounded-lg border border-[#F4EFE6]/20 bg-[#050812] object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrl(undefined)}
                    className="text-[10.5px] text-rose-300 hover:underline"
                  >
                    移除照片
                  </button>
                </div>
              )}
              {photoError && <span className="text-[10.5px] text-rose-300">{photoError}</span>}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                className="rounded-xl border border-[#F4EFE6]/14 px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-white"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!title.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-4 py-1.5 text-xs font-bold text-[#070B16] transition hover:bg-[#FBBF24] disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                {editingId ? '保存修改' : '铭刻入馆'}
              </button>
            </div>
          </form>
        )}

        {/* 分类筛选栏 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
              categoryFilter === 'all'
                ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                : 'bg-[#0E1629] text-[#94A3B8] hover:text-white'
            }`}
          >
            全部 ({moments.length})
          </button>
          <button
            type="button"
            onClick={() => setCategoryFilter('pinned')}
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
              categoryFilter === 'pinned'
                ? 'bg-[#F59E0B]/22 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45'
                : 'bg-[#0E1629] text-[#94A3B8] hover:text-white'
            }`}
          >
            <Pin className="h-3 w-3" />
            置顶 ({moments.filter((m) => m.isPinned).length})
          </button>
          {CATEGORY_LIST.map((cat) => {
            const meta = MILESTONE_CATEGORY_META[cat];
            const count = moments.filter((m) => m.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`rounded-xl px-2.5 py-1 text-[11px] font-medium transition ${
                  categoryFilter === cat
                    ? `${meta.accentClass} ring-1 ring-white/35`
                    : 'bg-[#0E1629] text-[#94A3B8] hover:text-white'
                }`}
              >
                {meta.symbol} {meta.label} ({count})
              </button>
            );
          })}
        </div>

        {/* 时刻时间线列表 */}
        {sortedMoments.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0E172A]/60 px-4 py-12 text-center text-xs text-[#94A3B8]">
            {moments.length === 0
              ? '纪念厅还空着呢，点击右上角「铭刻新时刻」，记录下第一个让你感到骄傲或心动的瞬间吧！'
              : '该分类下暂无记录。'}
          </div>
        ) : (
          <div className="space-y-3">
            {sortedMoments.map((m) => {
              const meta = MILESTONE_CATEGORY_META[m.category];
              return (
                <article
                  key={m.id}
                  className={`rounded-2xl border p-4 transition ${
                    m.isPinned
                      ? 'border-[#F59E0B]/45 bg-gradient-to-r from-[#211A0E]/85 via-[#13192C]/92 to-[#0F172A]/92 shadow-[0_0_24px_rgba(245,158,11,0.12)]'
                      : 'border-[#F4EFE6]/12 bg-[#10182B]/88 hover:border-[#F59E0B]/30'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.accentClass}`}
                        >
                          <span>{meta.symbol}</span>
                          <span>{meta.label}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[#94A3B8]">
                          <Calendar className="h-3 w-3 text-[#38BDF8]" />
                          {m.happenedDate}
                        </span>
                        {m.continentName && (
                          <span className="inline-flex items-center gap-1 text-[10.5px] text-[#7DD3FC]">
                            <Compass className="h-3 w-3" />
                            {m.continentName}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-sm font-bold text-white">{m.title}</h3>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => toggleMilestonePin(m.id)}
                        title={m.isPinned ? '取消置顶' : '置顶珍藏'}
                        className={`rounded-lg p-1.5 transition ${
                          m.isPinned
                            ? 'bg-[#F59E0B]/22 text-[#F59E0B]'
                            : 'text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white'
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(m)}
                        title="编辑时刻"
                        className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#F4EFE6]/10 hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {confirmDeleteId === m.id ? (
                        <button
                          type="button"
                          onClick={() => {
                            deleteMilestoneMoment(m.id);
                            setConfirmDeleteId(null);
                          }}
                          className="rounded-lg bg-red-500/28 px-2 py-1 text-[10px] font-bold text-red-100 ring-1 ring-red-400/50 hover:bg-red-500/40"
                        >
                          确认删除
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(m.id)}
                          title="删除时刻"
                          className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-red-500/18 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {m.content && (
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#E2E8F0]/88">
                      {m.content}
                    </p>
                  )}

                  {m.photoDataUrl && (
                    <button
                      type="button"
                      onClick={() => setLightboxMoment(m)}
                      className="group relative mt-3 flex w-full items-center justify-center overflow-hidden rounded-xl border border-[#F4EFE6]/14 bg-[#060A14] p-2 transition hover:border-[#F59E0B]/45"
                    >
                      <img
                        src={m.photoDataUrl}
                        alt={m.title}
                        className="max-h-56 w-full rounded-lg object-contain"
                      />
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-[10px] text-white opacity-85 backdrop-blur-sm group-hover:opacity-100">
                        <Camera className="h-3 w-3 text-[#38BDF8]" />
                        <ZoomIn className="h-3 w-3" />
                        点击放大
                      </span>
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      {lightboxMoment?.photoDataUrl && (
        <div
          className="pointer-events-auto fixed inset-0 z-[95] flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-md"
          onClick={() => setLightboxMoment(null)}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            onClick={() => setLightboxMoment(null)}
            className="absolute right-4 top-4 rounded-full border border-white/20 bg-black/60 p-2 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
          <div
            className="flex max-h-[90vh] max-w-[94vw] flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxMoment.photoDataUrl}
              alt={lightboxMoment.title}
              className="max-h-[78vh] max-w-[92vw] rounded-2xl border border-white/15 object-contain"
            />
            <div className="max-w-xl rounded-2xl border border-white/12 bg-[#0B1120]/90 px-4 py-2.5 text-center">
              <div className="text-sm font-bold text-[#FEF3C7]">{lightboxMoment.title}</div>
              <div className="mt-0.5 text-[10.5px] text-[#94A3B8]">
                {lightboxMoment.happenedDate}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
