import { useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  BookMarked,
  Camera,
  CheckCircle2,
  Compass,
  FlaskConical,
  ImagePlus,
  Landmark,
  Layers,
  Lock,
  Mail,
  MailOpen,
  Plus,
  RefreshCw,
  Ship,
  Sparkles,
  Star,
  Telescope,
  Trash2,
  X,
} from 'lucide-react';
import {
  CIVILIZATION_BLUEPRINTS,
  getBlueprintDef,
  isBlueprintUnlocked,
} from '@/db/buildingCatalog';
import { getLocalDateString } from '@/db/mockStore';
import { DEFAULT_MUSEUM_WINGS } from '@/db/relicCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BIOME_META,
  CIVILIZATION_STYLE_META,
  type ExhibitRarity,
  type ResourceInventory,
} from '@/types/world';

const RARITY_STYLES: Readonly<
  Record<ExhibitRarity, { readonly label: string; readonly cls: string }>
> = {
  common: {
    label: '珍藏',
    cls: 'border-slate-400/35 bg-slate-500/20 text-slate-200',
  },
  rare: {
    label: '稀世',
    cls: 'border-sky-400/40 bg-sky-500/20 text-sky-200',
  },
  legendary: {
    label: '传奇典藏',
    cls: 'border-amber-400/50 bg-amber-500/22 text-amber-200',
  },
};

const RESOURCE_LABELS: Readonly<
  Record<keyof ResourceInventory, { readonly name: string; readonly color: string }>
> = {
  aether: { name: '以太结晶', color: 'text-[#38BDF8]' },
  stardust: { name: '灵感星尘', color: 'text-[#F59E0B]' },
  obsidian: { name: '黑曜石碎块', color: 'text-slate-300' },
};

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('解析图片失败'));
      img.onload = () => {
        const maxSide = 680;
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

function getDateOffsetYmd(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return getLocalDateString(d);
}

/**
 * 主城五大特殊功能建筑交互中心：
 * 1. 拓荒博物院（分展区 + 群系/文明宝箱珍藏 + 帆船奇物 + 用户摄影上传 + 自定义展区）
 * 2. 星穹观象台（全宇宙星象报告 + 过往顿悟随机抽卡重温）
 * 3. 以太炼金温室（三源建材互换 + 垂直堆叠层数提高转化率）
 * 4. 学者时光邮局（给未来的自己封存火漆时光胶囊信件）
 * 5. 东方蓝图藏经阁（8 大文明风格建筑图纸收集图鉴与快捷寻宝导航）
 */
export function HomelandBuildingModal() {
  const activeBuildingId = useWorldStore((s) => s.activeFunctionalBuildingId);
  const buildings = useWorldStore((s) => s.buildings);
  const continents = useWorldStore((s) => s.continents);
  const nodes = useWorldStore((s) => s.nodes);
  const resources = useWorldStore((s) => s.habitState.resources);
  const unlockedBlueprints = useWorldStore((s) => s.unlockedBlueprints);
  const museumWings = useWorldStore((s) => s.museumWings ?? DEFAULT_MUSEUM_WINGS);
  const museumExhibits = useWorldStore((s) => s.museumExhibits ?? []);
  const timeCapsules = useWorldStore((s) => s.timeCapsules ?? []);
  const lastObservatoryEchoDate = useWorldStore((s) => s.lastObservatoryEchoDate ?? null);

  const openFunctionalBuilding = useWorldStore((s) => s.openFunctionalBuilding);
  const addMuseumWing = useWorldStore((s) => s.addMuseumWing);
  const deleteMuseumWing = useWorldStore((s) => s.deleteMuseumWing);
  const addMuseumPhotoExhibit = useWorldStore((s) => s.addMuseumPhotoExhibit);
  const moveExhibitToWing = useWorldStore((s) => s.moveExhibitToWing);
  const toggleExhibitFeatured = useWorldStore((s) => s.toggleExhibitFeatured);
  const deleteMuseumExhibit = useWorldStore((s) => s.deleteMuseumExhibit);
  const transmuteResources = useWorldStore((s) => s.transmuteResources);
  const createTimeCapsule = useWorldStore((s) => s.createTimeCapsule);
  const openTimeCapsule = useWorldStore((s) => s.openTimeCapsule);
  const deleteTimeCapsule = useWorldStore((s) => s.deleteTimeCapsule);
  const claimObservatoryEchoBonus = useWorldStore((s) => s.claimObservatoryEchoBonus);
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);

  // --- 博物馆状态 ---
  const [selectedWingId, setSelectedWingId] = useState<string>('all');
  const [showAddWing, setShowAddWing] = useState(false);
  const [newWingName, setNewWingName] = useState('');
  const [newWingDesc, setNewWingDesc] = useState('');
  const [showUploadPhoto, setShowUploadPhoto] = useState(false);
  const [photoTitle, setPhotoTitle] = useState('');
  const [photoLore, setPhotoLore] = useState('');
  const [photoWingId, setPhotoWingId] = useState('wing-photo-gallery');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // --- 炼金温室状态 ---
  const [fromRes, setFromRes] = useState<keyof ResourceInventory>('aether');
  const [toRes, setToRes] = useState<keyof ResourceInventory>('stardust');
  const [transmuteAmt, setTransmuteAmt] = useState<number>(10);
  const [alchemyNotice, setAlchemyNotice] = useState<string | null>(null);

  // --- 时光邮局状态 ---
  const [capsuleTitle, setCapsuleTitle] = useState('');
  const [capsuleContent, setCapsuleContent] = useState('');
  const [capsuleDate, setCapsuleDate] = useState(() => getDateOffsetYmd(7));
  const [capsuleFeedback, setCapsuleFeedback] = useState<string | null>(null);

  // --- 观象台顿悟抽卡状态 ---
  const [echoSeed, setEchoSeed] = useState(0);

  const building = activeBuildingId
    ? buildings.find((b) => b.id === activeBuildingId && !b.isDeleted) ?? null
    : null;
  const def = building ? getBlueprintDef(building.moduleCode) : undefined;
  const kind = def?.functionalKind;

  const allAhaNotes = useMemo(() => {
    const out: {
      readonly id: string;
      readonly content: string;
      readonly nodeTitle: string;
      readonly continentName: string;
      readonly createdAt: string;
    }[] = [];
    for (const n of nodes) {
      if (n.isDeleted) continue;
      const cont = continents.find((c) => c.id === n.continentId);
      for (const note of n.ahaNotes) {
        out.push({
          id: note.id,
          content: note.content,
          nodeTitle: n.title,
          continentName: cont?.name ?? '未知大陆',
          createdAt: note.createdAt,
        });
      }
    }
    return out;
  }, [nodes, continents]);

  if (!building || !def || !kind) {
    return null;
  }

  const closeModal = () => openFunctionalBuilding(null);
  const todayStr = getLocalDateString();

  // ==========================================================================
  // 1. 拓荒博物院（分展区 + 群系/文明宝箱珍藏 + 帆船奇物 + 个人照片上传）
  // ==========================================================================
  const renderMuseumBody = () => {
    const filteredExhibits =
      selectedWingId === 'all'
        ? museumExhibits
        : museumExhibits.filter((e) => e.wingId === selectedWingId);

    const activeWingObj = museumWings.find((w) => w.id === selectedWingId) ?? null;

    const handleFileChange = async (ev: React.ChangeEvent<HTMLInputElement>) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      setPhotoError(null);
      try {
        const compressed = await compressImageToDataUrl(file);
        setPhotoPreview(compressed);
        if (!photoTitle.trim()) {
          setPhotoTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 24));
        }
      } catch (err) {
        setPhotoError(err instanceof Error ? err.message : '图片处理失败');
      }
    };

    const handleSubmitPhoto = (e: React.FormEvent) => {
      e.preventDefault();
      if (!photoPreview || !photoTitle.trim()) {
        setPhotoError('请先选择照片并填写标题');
        return;
      }
      addMuseumPhotoExhibit({
        title: photoTitle,
        lore: photoLore,
        wingId: photoWingId,
        photoDataUrl: photoPreview,
      });
      setPhotoTitle('');
      setPhotoLore('');
      setPhotoPreview(null);
      setPhotoError(null);
      setShowUploadPhoto(false);
      setSelectedWingId(photoWingId);
    };

    const handleCreateWing = (e: React.FormEvent) => {
      e.preventDefault();
      if (!newWingName.trim()) return;
      const created = addMuseumWing(newWingName, newWingDesc);
      if (created) {
        setSelectedWingId(created.id);
        setNewWingName('');
        setNewWingDesc('');
        setShowAddWing(false);
      }
    };

    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {/* 展区切换条 + 操作按钮 */}
        <div className="border-b border-[#F4EFE6]/10 bg-[#080D1A]/75 px-4 py-2.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                onClick={() => setSelectedWingId('all')}
                className={`shrink-0 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  selectedWingId === 'all'
                    ? 'bg-[#F59E0B]/22 text-[#FEF3C7] ring-1 ring-[#F59E0B]/45'
                    : 'bg-[#F4EFE6]/6 text-[#94A3B8] hover:text-white'
                }`}
              >
                全部馆藏 ({museumExhibits.length})
              </button>
              {museumWings.map((wing) => {
                const count = museumExhibits.filter((e) => e.wingId === wing.id).length;
                const active = selectedWingId === wing.id;
                return (
                  <button
                    key={wing.id}
                    type="button"
                    onClick={() => setSelectedWingId(wing.id)}
                    className={`shrink-0 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      active
                        ? 'bg-[#38BDF8]/22 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45'
                        : 'bg-[#F4EFE6]/6 text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {wing.name} ({count})
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowUploadPhoto((v) => !v);
                  setShowAddWing(false);
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-[#38BDF8]/22 px-2.5 py-1.5 text-[11px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 transition hover:bg-[#38BDF8]/32"
              >
                <Camera className="h-3.5 w-3.5" />
                上传照片
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddWing((v) => !v);
                  setShowUploadPhoto(false);
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] font-medium text-[#E2E8F0] transition hover:bg-[#F4EFE6]/14"
              >
                <Plus className="h-3.5 w-3.5" />
                新建展区
              </button>
            </div>
          </div>

          {activeWingObj && (
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
              <span>{activeWingObj.description}</span>
              {!activeWingObj.isDefault && (
                <button
                  type="button"
                  onClick={() => {
                    deleteMuseumWing(activeWingObj.id);
                    setSelectedWingId('all');
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-red-300/80 hover:bg-red-500/15 hover:text-red-200"
                >
                  <Trash2 className="h-3 w-3" /> 删除此展区
                </button>
              )}
            </div>
          )}
        </div>

        {/* 内容主区 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* 新建展区表单 */}
          {showAddWing && (
            <form
              onSubmit={handleCreateWing}
              className="space-y-2.5 rounded-2xl border border-[#38BDF8]/30 bg-[#0F1A30] p-3.5"
            >
              <div className="text-xs font-semibold text-[#BAE6FD]">开辟新主题展区</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  value={newWingName}
                  onChange={(e) => setNewWingName(e.target.value)}
                  placeholder="展区名称（如：秋冬摄影集 / 算法里程碑）"
                  className="rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                />
                <input
                  value={newWingDesc}
                  onChange={(e) => setNewWingDesc(e.target.value)}
                  placeholder="展区简介（可选）"
                  className="rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddWing(false)}
                  className="rounded-lg px-3 py-1.5 text-[11px] text-[#94A3B8] hover:text-white"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#38BDF8] px-3.5 py-1.5 text-[11px] font-semibold text-[#070B16]"
                >
                  创建展区
                </button>
              </div>
            </form>
          )}

          {/* 上传个人实拍照片表单 */}
          {showUploadPhoto && (
            <form
              onSubmit={handleSubmitPhoto}
              className="space-y-3 rounded-2xl border border-[#38BDF8]/35 bg-[#0F1A30] p-4"
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E0F2FE]">
                  <ImagePlus className="h-4 w-4 text-[#38BDF8]" />
                  珍藏个人拍摄照片（自动轻量化压缩保存在本地）
                </span>
                <button
                  type="button"
                  onClick={() => setShowUploadPhoto(false)}
                  className="text-[#94A3B8] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[150px_1fr]">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-32 w-full flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-[#38BDF8]/45 bg-[#070B16] text-[#94A3B8] transition hover:border-[#38BDF8] hover:text-[#E0F2FE]"
                >
                  {photoPreview ? (
                    <img
                      src={photoPreview}
                      alt="照片预览"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <>
                      <Camera className="h-6 w-6 text-[#38BDF8]" />
                      <span className="mt-1.5 text-[11px]">点击选择照片</span>
                    </>
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />

                <div className="space-y-2">
                  <input
                    value={photoTitle}
                    onChange={(e) => setPhotoTitle(e.target.value)}
                    placeholder="照片标题（如：图书馆晚霞 / 期末通宵咖啡）"
                    className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                  <textarea
                    rows={2}
                    value={photoLore}
                    onChange={(e) => setPhotoLore(e.target.value)}
                    placeholder="写下这张照片背后的故事或此刻心情..."
                    className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
                      <span>归属展区</span>
                      <select
                        value={photoWingId}
                        onChange={(e) => setPhotoWingId(e.target.value)}
                        className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 text-[11px] text-white"
                      >
                        {museumWings.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="submit"
                      className="rounded-xl bg-[#38BDF8] px-4 py-1.5 text-xs font-semibold text-[#070B16] hover:bg-[#7DD3FC]"
                    >
                      收入博物馆
                    </button>
                  </div>
                </div>
              </div>
              {photoError && (
                <div className="text-[11px] text-red-300">{photoError}</div>
              )}
            </form>
          )}

          {/* 馆藏陈列网格 */}
          {filteredExhibits.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0E1629]/60 px-4 py-10 text-center text-xs text-[#94A3B8]">
              该展区目前虚位以待。去不同大陆开启古老宝箱、等待探索者帆船 24:00 返航，或点击上方「上传照片」充实你的展馆！
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredExhibits.map((ex) => {
                const rarityMeta = RARITY_STYLES[ex.rarity];
                const isPhoto = ex.source === 'user_photo' && Boolean(ex.photoDataUrl);
                const isFleet = ex.source === 'fleet_voyage';

                return (
                  <article
                    key={ex.id}
                    className={`flex flex-col overflow-hidden rounded-2xl border transition ${
                      ex.isFeatured
                        ? 'border-[#F59E0B]/55 bg-[#151D33]/95 shadow-[0_0_24px_rgba(245,158,11,0.16)]'
                        : isFleet
                          ? 'border-[#38BDF8]/30 bg-[#0F192E]/90'
                          : 'border-[#F4EFE6]/14 bg-[#10182B]/90'
                    }`}
                  >
                    {/* 顶部视觉展柜 */}
                    {isPhoto ? (
                      <div className="relative h-36 w-full bg-[#070B16]">
                        <img
                          src={ex.photoDataUrl}
                          alt={ex.title}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-[#E0F2FE] backdrop-blur-sm">
                          个人摄影
                        </span>
                      </div>
                    ) : (
                      <div
                        className="relative flex h-24 items-center justify-center border-b border-[#F4EFE6]/8"
                        style={{
                          background: `radial-gradient(circle at 50% 45%, ${ex.accentHex}30 0%, #090E1C 76%)`,
                        }}
                      >
                        <span className="text-4xl drop-shadow-[0_4px_12px_rgba(0,0,0,0.65)]">
                          {ex.iconSymbol}
                        </span>
                        <span
                          className={`absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
                            isFleet
                              ? 'border-[#38BDF8]/45 bg-[#38BDF8]/18 text-[#BAE6FD]'
                              : 'border-[#F59E0B]/40 bg-[#F59E0B]/16 text-[#FEF3C7]'
                          }`}
                        >
                          {isFleet ? (
                            <>
                              <Ship className="h-2.5 w-2.5" /> 帆船远航奇物
                            </>
                          ) : (
                            <>
                              <Compass className="h-2.5 w-2.5" /> 遗迹宝箱文物
                            </>
                          )}
                        </span>
                        <span
                          className={`absolute right-2 top-2 rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${rarityMeta.cls}`}
                        >
                          {rarityMeta.label}
                        </span>
                      </div>
                    )}

                    {/* 藏品说明与展区调度 */}
                    <div className="flex flex-1 flex-col p-3">
                      <div className="flex items-start justify-between gap-1.5">
                        <h4 className="text-xs font-bold text-white">{ex.title}</h4>
                        <button
                          type="button"
                          onClick={() => toggleExhibitFeatured(ex.id)}
                          title={ex.isFeatured ? '取消镇馆之宝' : '设为镇馆之宝'}
                          className={`shrink-0 rounded p-0.5 transition ${
                            ex.isFeatured
                              ? 'text-[#F59E0B]'
                              : 'text-[#64748B] hover:text-[#FDE68A]'
                          }`}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${ex.isFeatured ? 'fill-[#F59E0B]' : ''}`}
                          />
                        </button>
                      </div>

                      {(ex.biomeType || ex.civilizationStyle) && (
                        <div className="mt-1 flex flex-wrap gap-1 text-[9.5px]">
                          {ex.continentName && (
                            <span className="rounded bg-[#F4EFE6]/8 px-1.5 py-0.5 text-[#CBD5E1]">
                              {ex.continentName}
                            </span>
                          )}
                          {ex.biomeType && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-200">
                              {BIOME_META[ex.biomeType].label}
                            </span>
                          )}
                          {ex.civilizationStyle && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                              {CIVILIZATION_STYLE_META[ex.civilizationStyle].label}
                            </span>
                          )}
                        </div>
                      )}

                      <p className="mt-1.5 flex-1 text-[10.5px] leading-relaxed text-[#94A3B8]">
                        {ex.lore}
                      </p>

                      <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-[#F4EFE6]/8 pt-2">
                        <select
                          aria-label="切换所属展区"
                          value={ex.wingId}
                          onChange={(e) => moveExhibitToWing(ex.id, e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-[#F4EFE6]/12 bg-[#070B16] px-2 py-1 text-[10px] text-[#CBD5E1]"
                        >
                          {museumWings.map((w) => (
                            <option key={w.id} value={w.id}>
                              展区：{w.name}
                            </option>
                          ))}
                        </select>
                        {ex.source === 'user_photo' && (
                          <button
                            type="button"
                            onClick={() => deleteMuseumExhibit(ex.id)}
                            title="移除照片"
                            className="rounded-md p-1 text-[#94A3B8] hover:bg-red-500/18 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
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
  };

  // ==========================================================================
  // 2. 星穹观象台（认知星象报告 + 随机过往顿悟笔记重温）
  // ==========================================================================
  const renderObservatoryBody = () => {
    const activeNodes = nodes.filter((n) => !n.isDeleted);
    const litCount = activeNodes.filter((n) => n.status === 'lit').length;
    const totalFocusMins = Math.round(
      activeNodes.reduce((acc, n) => acc + n.totalFocusSeconds, 0) / 60,
    );
    const totalBlocked = activeNodes.reduce(
      (acc, n) => acc + n.blockedDistractionsCount,
      0,
    );
    const currentEcho =
      allAhaNotes.length > 0 ? allAhaNotes[echoSeed % allAhaNotes.length] : null;
    const echoedToday = lastObservatoryEchoDate === todayStr;

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-2xl border border-[#38BDF8]/25 bg-[#0F192E] p-3">
            <div className="text-[10.5px] text-[#94A3B8]">已点亮地标</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#38BDF8]">
              {litCount} / {activeNodes.length}
            </div>
          </div>
          <div className="rounded-2xl border border-[#F59E0B]/25 bg-[#0F192E] p-3">
            <div className="text-[10.5px] text-[#94A3B8]">累计专注沉淀</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#FEF3C7]">
              {totalFocusMins} 分钟
            </div>
          </div>
          <div className="rounded-2xl border border-purple-400/25 bg-[#0F192E] p-3">
            <div className="text-[10.5px] text-[#94A3B8]">顿悟碎片总数</div>
            <div className="mt-1 font-mono text-xl font-bold text-purple-200">
              {allAhaNotes.length} 条
            </div>
          </div>
          <div className="rounded-2xl border border-emerald-400/25 bg-[#0F192E] p-3">
            <div className="text-[10.5px] text-[#94A3B8]">格挡杂念战绩</div>
            <div className="mt-1 font-mono text-xl font-bold text-emerald-300">
              {totalBlocked} 次
            </div>
          </div>
        </div>

        {/* 间隔重复顿悟抽卡区 */}
        <div className="rounded-2xl border border-[#F59E0B]/35 bg-gradient-to-br from-[#171E36] to-[#0D1325] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-sm font-bold text-[#FEF3C7]">
              <Sparkles className="h-4 w-4 text-[#F59E0B]" />
              今日星谕 · 顿悟记忆回响
            </span>
            {allAhaNotes.length > 1 && (
              <button
                type="button"
                onClick={() => setEchoSeed((v) => v + 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1 text-[11px] text-[#E2E8F0] hover:bg-[#F4EFE6]/14"
              >
                <RefreshCw className="h-3 w-3" /> 换一条重温
              </button>
            )}
          </div>

          {currentEcho ? (
            <div className="mt-3 space-y-3">
              <div className="rounded-xl border border-[#F59E0B]/22 bg-[#080E1C]/85 p-4">
                <div className="text-[10.5px] text-[#7DD3FC]">
                  来自 {currentEcho.continentName} › {currentEcho.nodeTitle}
                </div>
                <p className="mt-2 text-sm font-medium leading-relaxed text-[#F4EFE6]">
                  “{currentEcho.content}”
                </p>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[#94A3B8]">
                  通过随机回顾过往顿悟笔记巩固长期记忆（每日首次回顾可获灵感星尘）
                </span>
                <button
                  type="button"
                  disabled={echoedToday}
                  onClick={() => claimObservatoryEchoBonus()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-semibold text-[#070B16] transition hover:bg-[#FBBF24] disabled:cursor-not-allowed disabled:bg-[#1E293B] disabled:text-[#64748B]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {echoedToday ? '今日已重温 (+5 星尘)' : '铭记此顿悟 (+5 星尘)'}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 py-6 text-center text-xs text-[#94A3B8]">
              尚未记录任何顿悟碎片。前往外部大陆探索灯塔并写下「顿悟」即可在此重温！
            </div>
          )}
        </div>
      </div>
    );
  };

  // ==========================================================================
  // 3. 以太炼金温室（三源材料互换，堆叠层数越高效率越高）
  // ==========================================================================
  const renderAlchemyBody = () => {
    const lv = Math.min(4, Math.max(1, building.stackLevel));
    const rate = 0.5 + lv * 0.1;
    const expectedOutput = Math.max(1, Math.round(transmuteAmt * rate));
    const resKeys: (keyof ResourceInventory)[] = ['aether', 'stardust', 'obsidian'];

    const handleTransmute = () => {
      const res = transmuteResources(fromRes, toRes, transmuteAmt, lv);
      setAlchemyNotice(
        res.ok
          ? `转化成功！获得 +${res.outputAmount} ${RESOURCE_LABELS[toRes].name}`
          : (res.reason ?? '转化失败'),
      );
    };

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3">
          <div>
            <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-200">
              <Layers className="h-4 w-4" />
              当前温室堆叠：第 {lv} / 4 层 · 转化效率 {Math.round(rate * 100)}%
            </div>
            <p className="mt-0.5 text-[11px] text-emerald-100/75">
              垂直堆叠玻璃温室可提升炼金效率（1层 60% → 2层 70% → 3层 80% → 4层 90%）
            </p>
          </div>
          <div className="flex items-center gap-3 font-mono text-xs">
            <span className="text-[#38BDF8]">以太 {resources.aether}</span>
            <span className="text-[#F59E0B]">星尘 {resources.stardust}</span>
            <span className="text-slate-300">黑曜 {resources.obsidian}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2 rounded-2xl border border-[#F4EFE6]/12 bg-[#0F182D] p-3.5">
            <div className="font-semibold text-[#CBD5E1]">投入材料</div>
            <div className="grid grid-cols-3 gap-1.5">
              {resKeys.map((rk) => (
                <button
                  key={rk}
                  type="button"
                  onClick={() => {
                    setFromRes(rk);
                    if (toRes === rk) {
                      setToRes(resKeys.find((k) => k !== rk) ?? 'stardust');
                    }
                  }}
                  className={`rounded-xl border py-2 text-center text-[11px] font-semibold transition ${
                    fromRes === rk
                      ? 'border-[#38BDF8] bg-[#38BDF8]/20 text-white'
                      : 'border-[#F4EFE6]/12 bg-[#080E1C] text-[#94A3B8]'
                  }`}
                >
                  <div>{RESOURCE_LABELS[rk].name.slice(0, 2)}</div>
                  <div className="mt-0.5 font-mono text-[10px]">{resources[rk]}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-[#F4EFE6]/12 bg-[#0F182D] p-3.5">
            <div className="font-semibold text-[#CBD5E1]">萃取目标</div>
            <div className="grid grid-cols-3 gap-1.5">
              {resKeys.map((rk) => (
                <button
                  key={rk}
                  type="button"
                  disabled={rk === fromRes}
                  onClick={() => setToRes(rk)}
                  className={`rounded-xl border py-2 text-center text-[11px] font-semibold transition disabled:opacity-30 ${
                    toRes === rk
                      ? 'border-emerald-400 bg-emerald-500/20 text-white'
                      : 'border-[#F4EFE6]/12 bg-[#080E1C] text-[#94A3B8]'
                  }`}
                >
                  <div>{RESOURCE_LABELS[rk].name.slice(0, 2)}</div>
                  <div className="mt-0.5 font-mono text-[10px]">{resources[rk]}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F4EFE6]/12 bg-[#0D1526] p-4">
          <div className="flex items-center gap-2">
            <span className="text-[#94A3B8]">投入数量：</span>
            {[10, 20, 50].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setTransmuteAmt(amt)}
                className={`rounded-lg px-3 py-1 font-mono text-xs font-semibold ${
                  transmuteAmt === amt
                    ? 'bg-[#38BDF8]/25 text-white ring-1 ring-[#38BDF8]/50'
                    : 'bg-[#F4EFE6]/6 text-[#94A3B8]'
                }`}
              >
                {amt}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleTransmute}
            disabled={resources[fromRes] < transmuteAmt}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#070B16] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>
              消耗 {transmuteAmt} {RESOURCE_LABELS[fromRes].name.slice(0, 2)} → 产出 +{expectedOutput}{' '}
              {RESOURCE_LABELS[toRes].name.slice(0, 2)}
            </span>
          </button>
        </div>

        {alchemyNotice && (
          <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3.5 py-2 text-[11px] text-emerald-200">
            {alchemyNotice}
          </div>
        )}
      </div>
    );
  };

  // ==========================================================================
  // 4. 学者时光邮局（封存时光胶囊信件给未来的自己）
  // ==========================================================================
  const renderTimeCapsuleBody = () => {
    const handleSeal = (e: React.FormEvent) => {
      e.preventDefault();
      const created = createTimeCapsule(capsuleTitle, capsuleContent, capsuleDate);
      if (created) {
        setCapsuleTitle('');
        setCapsuleContent('');
        setCapsuleFeedback(`已火漆封存「${created.title}」，解锁日：${created.unlockDate}`);
      }
    };

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        <form
          onSubmit={handleSeal}
          className="space-y-2.5 rounded-2xl border border-[#F59E0B]/30 bg-[#121A2E] p-4"
        >
          <div className="flex items-center gap-1.5 text-sm font-bold text-[#FEF3C7]">
            <Mail className="h-4 w-4 text-[#F59E0B]" />
            给未来的自己封存一封时光胶囊信
          </div>
          <input
            value={capsuleTitle}
            onChange={(e) => setCapsuleTitle(e.target.value)}
            placeholder="信件主题（如：致期末考后的我 / 写给 30 天后的拓荒者）"
            className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B]/60 focus:outline-none"
          />
          <textarea
            rows={3}
            value={capsuleContent}
            onChange={(e) => setCapsuleContent(e.target.value)}
            placeholder="写下当下的困惑、期待、心愿或想验证的目标，封存后在解锁日之前将保持火漆密闭..."
            className="w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#F59E0B]/60 focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#94A3B8]">启封日期：</span>
              <input
                type="date"
                value={capsuleDate}
                onChange={(e) => setCapsuleDate(e.target.value)}
                className="rounded-lg border border-[#F4EFE6]/16 bg-[#070B16] px-2 py-1 text-[11px] text-white [color-scheme:dark]"
              />
              <button
                type="button"
                onClick={() => setCapsuleDate(getDateOffsetYmd(7))}
                className="rounded-md bg-[#F4EFE6]/8 px-2 py-1 text-[10px] text-[#CBD5E1] hover:bg-[#F4EFE6]/16"
              >
                7天后
              </button>
              <button
                type="button"
                onClick={() => setCapsuleDate(getDateOffsetYmd(30))}
                className="rounded-md bg-[#F4EFE6]/8 px-2 py-1 text-[10px] text-[#CBD5E1] hover:bg-[#F4EFE6]/16"
              >
                30天后
              </button>
            </div>
            <button
              type="submit"
              className="rounded-xl bg-[#F59E0B] px-4 py-1.5 text-xs font-semibold text-[#070B16] hover:bg-[#FBBF24]"
            >
              火漆封存
            </button>
          </div>
          {capsuleFeedback && (
            <div className="text-[11px] text-emerald-300">{capsuleFeedback}</div>
          )}
        </form>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-[#CBD5E1]">
            时光信箱馆藏（{timeCapsules.length} 封）
          </div>
          {timeCapsules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#F4EFE6]/14 p-6 text-center text-[#94A3B8]">
              信箱还是空的，写下第一封给未来的时光胶囊吧。
            </div>
          ) : (
            timeCapsules.map((cap) => {
              const canOpen = cap.unlockDate <= todayStr;
              const isOpened = Boolean(cap.openedAt);
              return (
                <article
                  key={cap.id}
                  className={`rounded-2xl border p-3.5 ${
                    isOpened
                      ? 'border-[#38BDF8]/30 bg-[#0F192E]'
                      : canOpen
                        ? 'border-[#F59E0B]/55 bg-[#1C1820]'
                        : 'border-[#F4EFE6]/12 bg-[#0D1425]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        {isOpened ? (
                          <MailOpen className="h-3.5 w-3.5 text-[#38BDF8]" />
                        ) : (
                          <Lock className="h-3.5 w-3.5 text-[#F59E0B]" />
                        )}
                        <span className="text-xs font-bold text-white">{cap.title}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                        封存于 {cap.createdAt.slice(0, 10)} · 解锁日 {cap.unlockDate}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!isOpened && canOpen && (
                        <button
                          type="button"
                          onClick={() => openTimeCapsule(cap.id)}
                          className="rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-semibold text-[#070B16]"
                        >
                          拆封 (+6星尘)
                        </button>
                      )}
                      {!isOpened && !canOpen && (
                        <span className="rounded-full bg-[#F4EFE6]/8 px-2 py-0.5 text-[10px] text-[#94A3B8]">
                          火漆封存中
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteTimeCapsule(cap.id)}
                        className="rounded p-1 text-[#64748B] hover:bg-red-500/18 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isOpened ? (
                    <p className="mt-2.5 whitespace-pre-wrap rounded-xl border border-[#F4EFE6]/10 bg-[#070B16]/75 p-3 text-xs leading-relaxed text-[#E2E8F0]">
                      {cap.content}
                    </p>
                  ) : (
                    <p className="mt-2 text-[11px] italic text-[#94A3B8]/80">
                      {canOpen
                        ? '已到启封之日！点击右上角「拆封」阅读当年的寄语。'
                        : '信件被古铜火漆严密封存，静待解锁日期来临……'}
                    </p>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    );
  };

  // ==========================================================================
  // 5. 东方蓝图藏经阁（8 大文明风格建筑图纸收集图鉴）
  // ==========================================================================
  const renderBlueprintCodexBody = () => {
    const unlockedCount = CIVILIZATION_BLUEPRINTS.filter((bp) =>
      isBlueprintUnlocked(bp, unlockedBlueprints),
    ).length;

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-3">
          <div>
            <div className="text-sm font-bold text-[#FEF3C7]">
              八大文明建筑图纸图鉴（已解锁 {unlockedCount} / {CIVILIZATION_BLUEPRINTS.length}）
            </div>
            <p className="mt-0.5 text-[11px] text-[#FDE68A]/75">
              在对应文明风格的大陆中开启古老遗迹宝箱或完成城邦赏金，即可发现该文明的专属主城建筑图纸！
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              closeModal();
              setSettingsOpen(true, 'courses');
            }}
            className="rounded-xl bg-[#38BDF8]/22 px-3 py-1.5 text-[11px] font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/40 hover:bg-[#38BDF8]/32"
          >
            创建新风格大陆
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {CIVILIZATION_BLUEPRINTS.map((bp) => {
            const unlocked = isBlueprintUnlocked(bp, unlockedBlueprints);
            const style = bp.requiredCivStyle!;
            const styleMeta = CIVILIZATION_STYLE_META[style];
            const matchingContinent = continents.find(
              (c) => !c.isDeleted && c.civilizationStyle === style,
            );

            return (
              <div
                key={bp.moduleCode}
                className={`flex items-center gap-3 rounded-2xl border p-3 transition ${
                  unlocked
                    ? 'border-emerald-400/40 bg-[#0F1B2E]'
                    : 'border-[#F4EFE6]/10 bg-[#0B1222]/75'
                }`}
              >
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-[#F4EFE6]/10 bg-[#070B16]">
                  <img
                    src={bp.previewPath}
                    alt={bp.label}
                    className={`h-14 w-14 object-contain ${
                      unlocked ? '' : 'opacity-35 grayscale'
                    }`}
                  />
                  {!unlocked && (
                    <Lock className="absolute h-5 w-5 text-[#F59E0B] drop-shadow" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-bold text-white">{bp.label}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${
                        unlocked
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-[#F4EFE6]/8 text-[#94A3B8]'
                      }`}
                    >
                      {unlocked ? '已解锁' : '未发现'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#7DD3FC]">
                    归属文明：{styleMeta.label}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[10px] text-[#94A3B8]">
                    {bp.description}
                  </p>
                  {!unlocked && matchingContinent && (
                    <button
                      type="button"
                      onClick={() => {
                        closeModal();
                        enterContinent(matchingContinent.id);
                      }}
                      className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FEF3C7] hover:bg-[#F59E0B]/30"
                    >
                      <Compass className="h-2.5 w-2.5" />
                      前往「{matchingContinent.name}」寻宝
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const headerIcon =
    kind === 'museum' ? (
      <Landmark className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'observatory' ? (
      <Telescope className="h-4.5 w-4.5 text-[#38BDF8]" />
    ) : kind === 'alchemy' ? (
      <FlaskConical className="h-4.5 w-4.5 text-emerald-400" />
    ) : kind === 'time_capsule' ? (
      <Mail className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : (
      <BookMarked className="h-4.5 w-4.5 text-[#38BDF8]" />
    );

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/78 p-2 backdrop-blur-md sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeModal();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label={def.label}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#F4EFE6]/16 bg-[#0B1120]/96 text-[#F4EFE6] shadow-[0_28px_80px_rgba(0,0,0,0.85)]">
        <header className="flex items-center justify-between gap-2 border-b border-[#F4EFE6]/12 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#F4EFE6]/16 bg-[#131D34]">
              {headerIcon}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold text-white">
                {building.label ?? def.label}
              </h2>
              <p className="truncate text-[11px] text-[#94A3B8]">
                {def.functionBadge ?? def.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            aria-label="关闭建筑面板"
            className="shrink-0 rounded-xl p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {kind === 'museum'
          ? renderMuseumBody()
          : kind === 'observatory'
            ? renderObservatoryBody()
            : kind === 'alchemy'
              ? renderAlchemyBody()
              : kind === 'time_capsule'
                ? renderTimeCapsuleBody()
                : renderBlueprintCodexBody()}
      </div>
    </div>
  );
}
