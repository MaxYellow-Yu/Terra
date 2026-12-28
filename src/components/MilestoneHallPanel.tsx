import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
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
  ZoomOut,
} from 'lucide-react';
import { getLocalDateString } from '@/db/mockStore';
import { useWorldStore } from '@/store/useWorldStore';
import {
  MILESTONE_CATEGORY_META,
  type MilestoneCategory,
  type MilestoneMoment,
} from '@/types/world';

const EMPTY_MILESTONES: readonly MilestoneMoment[] = [];
const MAX_MOMENT_PHOTOS = 9;
const CATEGORY_LIST: readonly MilestoneCategory[] = [
  'achievement',
  'flow_peak',
  'life_moment',
  'courage',
  'small_joy',
];

function getMomentPhotos(m: MilestoneMoment): readonly string[] {
  if (m.photoDataUrls && m.photoDataUrls.length > 0) {
    return m.photoDataUrls;
  }
  return m.photoDataUrl ? [m.photoDataUrl] : [];
}

function compressMomentPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('解析图片失败'));
      img.onload = () => {
        const maxSide = 1080;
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
        resolve(canvas.toDataURL('image/jpeg', 0.76));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 微信朋友圈风格多图排版组件：
 * - 1 张：单图自然比例展示（限制最大宽高，不裁切主体）
 * - 2 张：2 列正方形
 * - 4 张：经典 2×2 田字格（绝不排成 3+1）
 * - 3 张 / 5~9 张：经典 3 列正方形九宫格
 */
function WeChatMomentsPhotoGrid({
  photos,
  title,
  onSelectPhoto,
}: {
  readonly photos: readonly string[];
  readonly title: string;
  readonly onSelectPhoto: (index: number) => void;
}) {
  if (photos.length === 0) return null;

  if (photos.length === 1) {
    return (
      <div className="mt-3">
        <button
          type="button"
          onClick={() => onSelectPhoto(0)}
          className="group relative inline-flex max-w-full overflow-hidden rounded-xl border border-[#F4EFE6]/14 bg-[#060A14] transition hover:border-[#F59E0B]/50"
        >
          <img
            src={photos[0]!}
            alt={title}
            className="max-h-60 max-w-[260px] object-cover sm:max-w-[320px]"
          />
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white opacity-0 backdrop-blur-sm transition group-hover:opacity-100">
            <ZoomIn className="h-3 w-3 text-[#38BDF8]" />
            查看大图
          </span>
        </button>
      </div>
    );
  }

  const isTwoCol = photos.length === 2 || photos.length === 4;
  const gridClass = isTwoCol
    ? 'grid-cols-2 max-w-[264px] sm:max-w-[292px]'
    : 'grid-cols-3 max-w-[336px] sm:max-w-[378px]';

  return (
    <div className={`mt-3 grid gap-1.5 ${gridClass}`}>
      {photos.map((src, idx) => (
        <button
          key={`${idx}-${src.slice(-16)}`}
          type="button"
          onClick={() => onSelectPhoto(idx)}
          className="group relative aspect-square w-full overflow-hidden rounded-lg border border-[#F4EFE6]/12 bg-[#060A14] transition hover:border-[#F59E0B]/55"
        >
          <img
            src={src}
            alt={`${title} · 图 ${idx + 1}`}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]"
          />
          <span className="pointer-events-none absolute inset-0 bg-black/0 transition group-hover:bg-black/15" />
        </button>
      ))}
    </div>
  );
}

/**
 * 主城功能建筑「荣光纪念厅」交互面板：
 * 记录每一个感到自豪、有成就感或值得珍藏的重要时刻，支持多图上传（最多 9 张）、微信朋友圈风格九宫格排版与点击全屏缩放轮播。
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
  const [photoDataUrls, setPhotoDataUrls] = useState<readonly string[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [echoIdx, setEchoIdx] = useState(0);
  const [lightboxState, setLightboxState] = useState<{
    readonly moment: MilestoneMoment;
    readonly index: number;
  } | null>(null);
  const [lightboxZoomed, setLightboxZoomed] = useState(false);
  const touchStartXRef = useRef<number | null>(null);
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

  // 灯箱键盘快捷键（左右切换 / Esc 关闭）
  useEffect(() => {
    if (!lightboxState) return;
    const photos = getMomentPhotos(lightboxState.moment);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setLightboxState(null);
        setLightboxZoomed(false);
      } else if (ev.key === 'ArrowLeft' && photos.length > 1) {
        setLightboxZoomed(false);
        setLightboxState((prev) =>
          prev
            ? { ...prev, index: (prev.index - 1 + photos.length) % photos.length }
            : null,
        );
      } else if (ev.key === 'ArrowRight' && photos.length > 1) {
        setLightboxZoomed(false);
        setLightboxState((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % photos.length } : null,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxState]);

  const openCreateForm = () => {
    setEditingId(null);
    setTitle('');
    setContent('');
    setCategory('achievement');
    setHappenedDate(getLocalDateString());
    setContinentName('');
    setPhotoDataUrls([]);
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
    setPhotoDataUrls([...getMomentPhotos(m)]);
    setPhotoError(null);
    setFormOpen(true);
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setPhotoError(null);
    const remainSlots = Math.max(0, MAX_MOMENT_PHOTOS - photoDataUrls.length);
    if (remainSlots <= 0) {
      setPhotoError(`每条纪念时刻最多上传 ${MAX_MOMENT_PHOTOS} 张照片`);
      e.target.value = '';
      return;
    }
    const targetFiles = files.slice(0, remainSlots);
    setPhotoBusy(true);
    try {
      const compressed: string[] = [];
      for (const file of targetFiles) {
        const dataUrl = await compressMomentPhoto(file);
        compressed.push(dataUrl);
      }
      setPhotoDataUrls((prev) => [...prev, ...compressed].slice(0, MAX_MOMENT_PHOTOS));
      if (files.length > remainSlots) {
        setPhotoError(`已选取前 ${remainSlots} 张（单条最多支持 ${MAX_MOMENT_PHOTOS} 张九宫格）`);
      }
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : '图片处理失败');
    } finally {
      setPhotoBusy(false);
      e.target.value = '';
    }
  };

  const removePhotoAt = (idx: number) => {
    setPhotoDataUrls((prev) => prev.filter((_, i) => i !== idx));
  };

  const movePhoto = (idx: number, dir: -1 | 1) => {
    setPhotoDataUrls((prev) => {
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[idx]!;
      copy[idx] = copy[nextIdx]!;
      copy[nextIdx] = temp;
      return copy;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const normalizedPhotos = photoDataUrls.length > 0 ? photoDataUrls : [];
    if (editingId) {
      updateMilestoneMoment(editingId, {
        title: cleanTitle,
        content: content.trim(),
        category,
        happenedDate: happenedDate || getLocalDateString(),
        continentName: continentName || undefined,
        photoDataUrl: normalizedPhotos[0],
        photoDataUrls: normalizedPhotos,
      });
    } else {
      addMilestoneMoment({
        title: cleanTitle,
        content: content.trim(),
        category,
        happenedDate: happenedDate || getLocalDateString(),
        continentName: continentName || undefined,
        photoDataUrl: normalizedPhotos[0],
        photoDataUrls: normalizedPhotos,
      });
    }
    setFormOpen(false);
    setEditingId(null);
  };

  const lightboxPhotos = lightboxState ? getMomentPhotos(lightboxState.moment) : [];
  const currentLightboxPhoto =
    lightboxState && lightboxPhotos.length > 0
      ? lightboxPhotos[Math.min(lightboxState.index, lightboxPhotos.length - 1)]
      : null;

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
              把每一次攻克难题、坚持到底、灵感迸发或令你心头一热的瞬间留在这里——支持最多 9 张配图朋友圈排版珍藏。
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

            {/* 多图上传九宫格预览（支持一次多选、追加、调序与单张删除，最多 9 张） */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                <span>
                  纪念照片（支持多选，共 {photoDataUrls.length}/{MAX_MOMENT_PHOTOS} 张，按微信朋友圈排版）
                </span>
                {photoDataUrls.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrls([])}
                    className="text-[10.5px] text-rose-300 hover:underline"
                  >
                    清空全部图片
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handlePhotoChange}
                className="hidden"
              />

              <div className="grid max-w-[340px] grid-cols-3 gap-2">
                {photoDataUrls.map((src, idx) => (
                  <div
                    key={`${idx}-${src.slice(-16)}`}
                    className="group relative aspect-square overflow-hidden rounded-xl border border-[#F4EFE6]/18 bg-[#060A14]"
                  >
                    <img
                      src={src}
                      alt={`已选照片 ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removePhotoAt(idx)}
                      aria-label={`移除第 ${idx + 1} 张照片`}
                      className="absolute right-1 top-1 rounded-full bg-black/75 p-1 text-white transition hover:bg-rose-500"
                    >
                      <X className="h-3 w-3" />
                    </button>
                    {photoDataUrls.length > 1 && (
                      <div className="absolute inset-x-1 bottom-1 flex items-center justify-between opacity-85">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => movePhoto(idx, -1)}
                          aria-label="前移图片"
                          className="rounded-md bg-black/70 p-0.5 text-white disabled:opacity-25"
                        >
                          <ChevronLeft className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === photoDataUrls.length - 1}
                          onClick={() => movePhoto(idx, 1)}
                          aria-label="后移图片"
                          className="rounded-md bg-black/70 p-0.5 text-white disabled:opacity-25"
                        >
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {photoDataUrls.length < MAX_MOMENT_PHOTOS && (
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#38BDF8]/40 bg-[#080F1E] text-[10.5px] font-medium text-[#BAE6FD] transition hover:border-[#38BDF8] hover:bg-[#0D1A33] disabled:opacity-50"
                  >
                    <ImagePlus className="h-5 w-5 text-[#38BDF8]" />
                    <span>{photoBusy ? '处理中...' : '添加照片'}</span>
                  </button>
                )}
              </div>

              {photoError && <div className="text-[10.5px] text-rose-300">{photoError}</div>}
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
                disabled={!title.trim() || photoBusy}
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
              const photos = getMomentPhotos(m);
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

                  <WeChatMomentsPhotoGrid
                    photos={photos}
                    title={m.title}
                    onSelectPhoto={(idx) => {
                      setLightboxZoomed(false);
                      setLightboxState({ moment: m, index: idx });
                    }}
                  />
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* 全屏大图查看器（支持左右切换、键盘导航、移动端左右滑动与 1x/1.8x 点击放大） */}
      {lightboxState && currentLightboxPhoto && (
        <div
          className="pointer-events-auto fixed inset-0 z-[95] flex flex-col items-center justify-center bg-black/94 p-3 backdrop-blur-md sm:p-5"
          onClick={() => {
            setLightboxState(null);
            setLightboxZoomed(false);
          }}
          onTouchStart={(e) => {
            touchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchStartXRef.current === null || lightboxPhotos.length <= 1) return;
            const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
            const dx = endX - touchStartXRef.current;
            touchStartXRef.current = null;
            if (Math.abs(dx) > 45) {
              setLightboxZoomed(false);
              setLightboxState((prev) =>
                prev
                  ? {
                      ...prev,
                      index:
                        dx > 0
                          ? (prev.index - 1 + lightboxPhotos.length) % lightboxPhotos.length
                          : (prev.index + 1) % lightboxPhotos.length,
                    }
                  : null,
              );
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          {/* 顶栏：序号 + 缩放切换 + 关闭 */}
          <div
            className="absolute inset-x-4 top-4 z-10 flex items-center justify-between gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="rounded-full border border-white/15 bg-black/65 px-3 py-1 font-mono text-xs text-white/90">
              {lightboxState.index + 1} / {lightboxPhotos.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLightboxZoomed((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/65 px-3 py-1.5 text-xs text-white transition hover:bg-white/20"
              >
                {lightboxZoomed ? (
                  <>
                    <ZoomOut className="h-3.5 w-3.5" />
                    <span>还原</span>
                  </>
                ) : (
                  <>
                    <ZoomIn className="h-3.5 w-3.5" />
                    <span>放大</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLightboxState(null);
                  setLightboxZoomed(false);
                }}
                aria-label="关闭大图查看"
                className="rounded-full border border-white/20 bg-black/65 p-2 text-white transition hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 左右切换箭头 */}
          {lightboxPhotos.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxZoomed(false);
                  setLightboxState((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index - 1 + lightboxPhotos.length) % lightboxPhotos.length,
                        }
                      : null,
                  );
                }}
                aria-label="上一张"
                className="absolute left-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-white/20 bg-black/65 p-2.5 text-white transition hover:bg-white/20 sm:left-5"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxZoomed(false);
                  setLightboxState((prev) =>
                    prev
                      ? { ...prev, index: (prev.index + 1) % lightboxPhotos.length }
                      : null,
                  );
                }}
                aria-label="下一张"
                className="absolute right-3 top-1/2 z-10 -translate-y-1/2 rounded-full border border-white/20 bg-black/65 p-2.5 text-white transition hover:bg-white/20 sm:right-5"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {/* 主图容器 */}
          <div
            className="flex max-h-[82vh] max-w-[94vw] flex-col items-center gap-3 overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={currentLightboxPhoto}
              alt={lightboxState.moment.title}
              onClick={() => setLightboxZoomed((v) => !v)}
              className={`cursor-zoom-in rounded-2xl border border-white/15 object-contain transition-transform duration-200 ${
                lightboxZoomed
                  ? 'max-h-none max-w-none scale-100 cursor-zoom-out sm:w-[88vw]'
                  : 'max-h-[72vh] max-w-[90vw]'
              }`}
              style={lightboxZoomed ? { width: 'min(1400px, 165vw)' } : undefined}
            />
          </div>

          {/* 底部标题 + 多图小点 */}
          <div
            className="mt-3 flex max-w-xl flex-col items-center gap-2 rounded-2xl border border-white/12 bg-[#0B1120]/90 px-4 py-2 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-xs font-bold text-[#FEF3C7] sm:text-sm">
              {lightboxState.moment.title}
            </div>
            <div className="text-[10.5px] text-[#94A3B8]">
              {lightboxState.moment.happenedDate}
            </div>
            {lightboxPhotos.length > 1 && (
              <div className="flex items-center gap-1.5 pt-0.5">
                {lightboxPhotos.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setLightboxZoomed(false);
                      setLightboxState((prev) => (prev ? { ...prev, index: idx } : null));
                    }}
                    aria-label={`切换到第 ${idx + 1} 张`}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === lightboxState.index
                        ? 'w-5 bg-[#F59E0B]'
                        : 'w-1.5 bg-white/35 hover:bg-white/65'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
