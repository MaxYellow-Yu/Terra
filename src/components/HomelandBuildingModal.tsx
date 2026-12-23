import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Anchor,
  ArrowRightLeft,
  Award,
  BookMarked,
  Calendar,
  Camera,
  CheckCircle2,
  ChefHat,
  Clock,
  Compass,
  Crown,
  Feather,
  Fence,
  Flame,
  FlaskConical,
  GraduationCap,
  Heart,
  ImagePlus,
  Landmark,
  Layers,
  Lightbulb,
  Lock,
  Mail,
  MailOpen,
  Pencil,
  Plus,
  RefreshCw,
  ScrollText,
  Ship,
  Sparkles,
  Star,
  Store,
  Telescope,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wheat,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  ALL_CIV_AND_MONUMENT_BLUEPRINTS,
  canAffordCost,
  CITIZEN_OUTFIT_CATALOG,
  CITIZEN_RECRUIT_COST,
  CIVILIZATION_BLUEPRINTS,
  computeCitizenReinviteCost,
  computeHomelandPopulationCap,
  CONTINENT_MONUMENT_BLUEPRINTS,
  formatResourceCostShort,
  getBlueprintDef,
  getBuildingPopulationBonus,
  getCitizenAffinityInfo,
  getCitizenLevelInfo,
  getCitizenOutfitMeta,
  getMaxPavilionLevel,
  getTotalGreenhouseLevel,
  getUnlockedCitizenOutfits,
  isBlueprintUnlocked,
  type CivBlueprintTier,
} from '@/db/buildingCatalog';
import { computeFleetVoyageMultiplier, getLocalDateString } from '@/db/mockStore';
import { DEFAULT_MUSEUM_WINGS } from '@/db/relicCatalog';
import { useWorldStore } from '@/store/useWorldStore';
import {
  BIOME_META,
  CITIZEN_PROFESSION_META,
  CIVILIZATION_STYLE_META,
  type CitizenOutfit,
  type ExhibitRarity,
} from '@/types/world';
import { isValidBountyRecord } from '@/utils/bountyUrgency';
import { AhaArchivePanel } from './AhaArchivePanel';
import { BountyGuildPanel } from './BountyGuildPanel';
import { BountyPlannerPanel } from './BountyPlannerPanel';
import { ExcerptPavilionPanel } from './ExcerptPavilionPanel';
import { GrandProjectPanel } from './GrandProjectPanel';
import { GranaryPanel } from './GranaryPanel';
import { KitchenPanel } from './KitchenPanel';
import { MarketPanel } from './MarketPanel';
import { MilestoneHallPanel } from './MilestoneHallPanel';
import { PasturePanel } from './PasturePanel';
import { PioneerAcademyPanel } from './PioneerAcademyPanel';
import { TavernPanel } from './TavernPanel';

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

type AlchemyResourceKey = 'aether' | 'stardust' | 'obsidian';

const RESOURCE_LABELS: Readonly<
  Record<AlchemyResourceKey, { readonly name: string; readonly color: string }>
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
const EMPTY_CUSTOM_HABITS: readonly never[] = [];
const EMPTY_CLEARED_CONTINENTS: readonly never[] = [];
const EMPTY_CITIZENS: readonly never[] = [];
const EMPTY_MUSEUM_EXHIBITS: readonly never[] = [];
const EMPTY_TIME_CAPSULES: readonly never[] = [];

export function HomelandBuildingModal() {
  const activeBuildingId = useWorldStore((s) => s.activeFunctionalBuildingId);
  const buildings = useWorldStore((s) => s.buildings);
  const continents = useWorldStore((s) => s.continents);
  const chapters = useWorldStore((s) => s.chapters);
  const nodes = useWorldStore((s) => s.nodes);
  const bounties = useWorldStore((s) => s.bounties);
  const habitState = useWorldStore((s) => s.habitState);
  const customHabits = useWorldStore((s) => s.customHabits ?? EMPTY_CUSTOM_HABITS);
  const habitLogs = useWorldStore((s) => s.habitLogs);
  const resources = habitState.resources;
  const unlockedBlueprints = useWorldStore((s) => s.unlockedBlueprints);
  const clearedContinents = useWorldStore((s) => s.clearedContinents ?? EMPTY_CLEARED_CONTINENTS);
  const citizens = useWorldStore((s) => s.citizens ?? EMPTY_CITIZENS);
  const granaryState = useWorldStore((s) => s.granaryState);
  const studyCompanionId = useWorldStore((s) => s.studyCompanionId ?? null);
  const museumWings = useWorldStore((s) => s.museumWings ?? DEFAULT_MUSEUM_WINGS);
  const museumExhibits = useWorldStore((s) => s.museumExhibits ?? EMPTY_MUSEUM_EXHIBITS);
  const timeCapsules = useWorldStore((s) => s.timeCapsules ?? EMPTY_TIME_CAPSULES);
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
  const toggleCustomHabitToday = useWorldStore((s) => s.toggleCustomHabitToday);
  const startHabitFocusSession = useWorldStore((s) => s.startHabitFocusSession);
  const openFleetBlindBox = useWorldStore((s) => s.openFleetBlindBox);
  const stackBuilding = useWorldStore((s) => s.stackBuilding);
  const recruitCitizen = useWorldStore((s) => s.recruitCitizen);
  const reinviteDepartedCitizen = useWorldStore((s) => s.reinviteDepartedCitizen);
  const renameCitizen = useWorldStore((s) => s.renameCitizen);
  const dismissCitizen = useWorldStore((s) => s.dismissCitizen);
  const setStudyCompanion = useWorldStore((s) => s.setStudyCompanion);
  const enterContinent = useWorldStore((s) => s.enterContinent);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);
  const openDailySummary = useWorldStore((s) => s.openDailySummary);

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
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    readonly title: string;
    readonly lore: string;
    readonly dataUrl: string;
    readonly acquiredAt: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // --- 炼金温室状态 ---
  const [fromRes, setFromRes] = useState<AlchemyResourceKey>('aether');
  const [toRes, setToRes] = useState<AlchemyResourceKey>('stardust');
  const [transmuteAmt, setTransmuteAmt] = useState<number>(10);
  const [alchemyNotice, setAlchemyNotice] = useState<string | null>(null);

  // --- 居民驿馆状态 ---
  const [recruitNameInput, setRecruitNameInput] = useState('');
  const [selectedRecruitOutfit, setSelectedRecruitOutfit] = useState<'auto' | CitizenOutfit>('auto');
  const [citizenFeedback, setCitizenFeedback] = useState<string | null>(null);
  const [editingCitizenId, setEditingCitizenId] = useState<string | null>(null);
  const [editingCitizenName, setEditingCitizenName] = useState('');

  useEffect(() => {
    if (!lightboxPhoto) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setLightboxPhoto(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxPhoto]);

  // --- 时光邮局状态 ---
  const [capsuleTitle, setCapsuleTitle] = useState('');
  const [capsuleContent, setCapsuleContent] = useState('');
  const [capsuleDate, setCapsuleDate] = useState(() => getDateOffsetYmd(7));
  const [capsuleFeedback, setCapsuleFeedback] = useState<string | null>(null);

  // --- 观象台顿悟抽卡 & 藏经阁阶位筛选状态 ---
  const [echoSeed, setEchoSeed] = useState(0);
  const [codexTierFilter, setCodexTierFilter] = useState<'all' | CivBlueprintTier>('all');

  const building = activeBuildingId
    ? buildings.find((b) => b.id === activeBuildingId && !b.isDeleted) ?? null
    : null;
  const def = building ? getBlueprintDef(building.moduleCode) : undefined;
  const kind = def?.functionalKind;

  // 严格按未删除的有效大陆过滤节点、章节、赏金与顿悟碎片，彻底排除已删除大陆残留数据
  const activeContinents = useMemo(
    () => continents.filter((c) => !c.isDeleted),
    [continents],
  );
  const activeContinentIdSet = useMemo(
    () => new Set(activeContinents.map((c) => c.id)),
    [activeContinents],
  );
  const validActiveNodes = useMemo(
    () => nodes.filter((n) => !n.isDeleted && activeContinentIdSet.has(n.continentId)),
    [nodes, activeContinentIdSet],
  );
  const validActiveChapters = useMemo(
    () => chapters.filter((ch) => !ch.isDeleted && activeContinentIdSet.has(ch.continentId)),
    [chapters, activeContinentIdSet],
  );
  const validActiveBounties = useMemo(() => {
    const validNodeIds = new Set(validActiveNodes.map((n) => n.id));
    const validChapterIds = new Set(validActiveChapters.map((ch) => ch.id));
    return bounties.filter((b) =>
      isValidBountyRecord(b, activeContinentIdSet, validNodeIds, validChapterIds),
    );
  }, [bounties, activeContinentIdSet, validActiveNodes, validActiveChapters]);

  const allAhaNotes = useMemo(() => {
    const out: {
      readonly id: string;
      readonly content: string;
      readonly nodeTitle: string;
      readonly continentName: string;
      readonly createdAt: string;
    }[] = [];
    for (const n of validActiveNodes) {
      const cont = activeContinents.find((c) => c.id === n.continentId);
      if (!cont) continue;
      for (const note of n.ahaNotes) {
        out.push({
          id: note.id,
          content: note.content,
          nodeTitle: n.title,
          continentName: cont.name,
          createdAt: note.createdAt,
        });
      }
    }
    return out;
  }, [validActiveNodes, activeContinents]);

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
                      className="max-h-full max-w-full object-contain p-1"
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
                    {/* 顶部视觉展柜：个人上传照片完整展示（不裁剪），支持点击放大查看原图 */}
                    {isPhoto ? (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxPhoto({
                            title: ex.title,
                            lore: ex.lore,
                            dataUrl: ex.photoDataUrl!,
                            acquiredAt: ex.acquiredAt,
                          })
                        }
                        title="点击放大查看完整照片"
                        className="group relative flex h-44 w-full cursor-zoom-in items-center justify-center overflow-hidden border-b border-[#F4EFE6]/10 bg-[#070B16] p-1.5"
                      >
                        <img
                          src={ex.photoDataUrl}
                          alt={ex.title}
                          className="max-h-full max-w-full rounded-lg object-contain transition duration-200 group-hover:scale-[1.03]"
                        />
                        <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-[#E0F2FE] backdrop-blur-sm">
                          个人摄影
                        </span>
                        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-[#FDE68A] opacity-85 backdrop-blur-sm transition group-hover:opacity-100">
                          <ZoomIn className="h-3 w-3" />
                          点击放大
                        </span>
                      </button>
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
  // 2. 星穹观象台 · 拓荒编年史（全宇宙探索统计、各大陆进度、近 14 天习惯热力、高光时间轴与顿悟记忆回响）
  // ==========================================================================
  const renderObservatoryBody = () => {
    const litCount = validActiveNodes.filter((n) => n.status === 'lit').length;
    const totalFocusSeconds = validActiveNodes.reduce(
      (acc, n) => acc + n.totalFocusSeconds,
      0,
    );
    const totalFocusHours = Math.floor(totalFocusSeconds / 3600);
    const totalFocusRemMins = Math.floor((totalFocusSeconds % 3600) / 60);
    const totalFocusLabel =
      totalFocusHours > 0
        ? `${totalFocusHours}h ${totalFocusRemMins}m`
        : `${Math.round(totalFocusSeconds / 60)} 分钟`;
    const totalBlocked = validActiveNodes.reduce(
      (acc, n) => acc + n.blockedDistractionsCount,
      0,
    );
    const completedBountyCount = validActiveBounties.filter(
      (b) => b.status === 'completed',
    ).length;
    const unlockedCivCount = CIVILIZATION_BLUEPRINTS.filter((bp) =>
      isBlueprintUnlocked(bp, unlockedBlueprints, clearedContinents),
    ).length;
    const validClearedContinents = clearedContinents.filter((cc) =>
      activeContinentIdSet.has(cc.continentId),
    );
    const clearedMap = new Map(
      validClearedContinents.map((cc) => [cc.continentId, cc] as const),
    );

    // 近 14 天每日习惯打卡热力条
    const last14Days = Array.from({ length: 14 }, (_, idx) => {
      const ymd = getDateOffsetYmd(idx - 13);
      const dayLogs = habitLogs.filter((l) => l.loggedDate === ymd);
      const phys = dayLogs.filter((l) => l.category === 'physical').length;
      const ment = dayLogs.filter((l) => l.category === 'mental').length;
      return { ymd, total: dayLogs.length, phys, ment };
    });

    // 近期高光里程碑时间轴
    const chronicleEvents: {
      readonly id: string;
      readonly date: string;
      readonly badge: string;
      readonly badgeCls: string;
      readonly title: string;
      readonly subtitle: string;
    }[] = [
      ...validClearedContinents.map((cc) => ({
        id: `cc-${cc.continentId}`,
        date: cc.clearedAt,
        badge: '大陆通关',
        badgeCls: 'bg-amber-500/22 text-amber-200 border-amber-400/40',
        title: `通关「${cc.continentName}」大陆`,
        subtitle: `${CIVILIZATION_STYLE_META[cc.civilizationStyle].label} · 累计专注 ${Math.round(cc.totalFocusSeconds / 60)} 分钟`,
      })),
      ...validActiveBounties
        .filter((b) => b.status === 'completed')
        .map((b) => ({
          id: `b-${b.id}`,
          date: b.updatedAt,
          badge: '赏金达成',
          badgeCls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35',
          title: b.title,
          subtitle: '城邦作业攻坚完成',
        })),
      ...allAhaNotes.map((a) => ({
        id: `aha-${a.id}`,
        date: a.createdAt,
        badge: '顿悟沉淀',
        badgeCls: 'bg-purple-500/20 text-purple-200 border-purple-400/35',
        title: a.content,
        subtitle: `${a.continentName} › ${a.nodeTitle}`,
      })),
    ]
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
      .slice(0, 8);

    const currentEcho =
      allAhaNotes.length > 0 ? allAhaNotes[echoSeed % allAhaNotes.length] : null;
    const echoedToday = lastObservatoryEchoDate === todayStr;

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        {/* 每日结算手账快捷回看入口 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#F59E0B]/30 bg-gradient-to-r from-[#1A1628]/90 via-[#121D35]/90 to-[#0F192E]/90 px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#FEF3C7]">
              <Calendar className="h-3.5 w-3.5 text-[#F59E0B]" />
              每日结算手账（每日 24:00 后首次打开自动弹出）
            </div>
            <p className="mt-0.5 text-[11px] text-[#94A3B8]">
              随时翻阅今日或往日的资源收获、点亮地标、达成赏金、专注时长与习惯完成度
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              closeModal();
              openDailySummary(todayStr);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/20 px-3 py-1.5 text-[11px] font-bold text-[#FEF3C7] transition hover:bg-[#F59E0B]/30"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
            翻阅今日 / 历史日结手账
          </button>
        </div>

        {/* 编年史核心 KPI 仪表盘 */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-2xl border border-[#F59E0B]/25 bg-[#0F192E] p-3">
            <div className="text-[10px] text-[#94A3B8]">累计专注沉淀</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#FEF3C7]">
              {totalFocusLabel}
            </div>
          </div>
          <div className="rounded-2xl border border-[#38BDF8]/25 bg-[#0F192E] p-3">
            <div className="text-[10px] text-[#94A3B8]">已点亮地标</div>
            <div className="mt-1 font-mono text-lg font-bold text-[#38BDF8]">
              {litCount} / {validActiveNodes.length}
            </div>
          </div>
          <div className="rounded-2xl border border-emerald-400/25 bg-[#0F192E] p-3">
            <div className="text-[10px] text-[#94A3B8]">作业赏金达成</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300">
              {completedBountyCount} / {validActiveBounties.length}
            </div>
          </div>
          <div className="rounded-2xl border border-purple-400/25 bg-[#0F192E] p-3">
            <div className="text-[10px] text-[#94A3B8]">顿悟碎片沉淀</div>
            <div className="mt-1 font-mono text-lg font-bold text-purple-200">
              {allAhaNotes.length} 条
            </div>
          </div>
          <div className="rounded-2xl border border-indigo-400/25 bg-[#0F192E] p-3">
            <div className="text-[10px] text-[#94A3B8]">格挡杂念战绩</div>
            <div className="mt-1 font-mono text-lg font-bold text-indigo-200">
              {totalBlocked} 次
            </div>
          </div>
          <div className="rounded-2xl border border-amber-400/30 bg-[#0F192E] p-3">
            <div className="text-[10px] text-[#94A3B8]">图纸 / 通关大陆</div>
            <div className="mt-1 font-mono text-lg font-bold text-amber-300">
              {unlockedCivCount}/{CIVILIZATION_BLUEPRINTS.length} · {validClearedContinents.length}
            </div>
          </div>
        </div>

        {/* 各大陆开拓编年史 */}
        <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Compass className="h-4 w-4 text-[#38BDF8]" />
              各大陆开拓编年史（{activeContinents.length} 片大陆）
            </span>
            <span className="text-[10.5px] text-[#94A3B8]">
              全部地标点亮且赏金清零即通关并解锁免费纪念碑
            </span>
          </div>

          {activeContinents.length === 0 ? (
            <div className="py-5 text-center text-[#94A3B8]">
              暂无有效科目大陆，可在右上角「设置」中创建你的第一片知识大陆。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {activeContinents.map((cont) => {
                const cNodes = validActiveNodes.filter((n) => n.continentId === cont.id);
                const cLit = cNodes.filter((n) => n.status === 'lit').length;
                const cFocusMins = Math.round(
                  cNodes.reduce((acc, n) => acc + n.totalFocusSeconds, 0) / 60,
                );
                const cNodeIds = new Set(cNodes.map((n) => n.id));
                const cChapterIds = new Set(
                  validActiveChapters
                    .filter((ch) => ch.continentId === cont.id)
                    .map((ch) => ch.id),
                );
                const cBounties = validActiveBounties.filter(
                  (b) =>
                    cNodeIds.has(b.cityNodeId) ||
                    (Boolean(b.chapterId) && cChapterIds.has(b.chapterId!)),
                );
                const cDoneBounties = cBounties.filter((b) => b.status === 'completed').length;
                const pct =
                  cNodes.length > 0 ? Math.round((cLit / cNodes.length) * 100) : 0;
                const clearedRec = clearedMap.get(cont.id);

                return (
                  <div
                    key={cont.id}
                    className={`rounded-xl border p-3 transition ${
                      clearedRec
                        ? 'border-amber-400/45 bg-amber-950/20'
                        : 'border-[#F4EFE6]/10 bg-[#080E1C]/85'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-bold text-white">{cont.name}</span>
                          {clearedRec && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/25 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                              <Crown className="h-2.5 w-2.5" /> 已通关
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[10px] text-[#94A3B8]">
                          {CIVILIZATION_STYLE_META[cont.civilizationStyle].label} ·{' '}
                          {BIOME_META[cont.biomeType].label}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          closeModal();
                          enterContinent(cont.id);
                        }}
                        className="shrink-0 rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2 py-1 text-[10px] font-semibold text-[#BAE6FD] hover:bg-[#38BDF8]/24"
                      >
                        前往
                      </button>
                    </div>

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                      <div
                        className={`h-full rounded-full transition-all ${
                          clearedRec ? 'bg-amber-400' : 'bg-[#38BDF8]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#CBD5E1]">
                      <span>
                        地标 {cLit}/{cNodes.length} ({pct}%) · 赏金 {cDoneBounties}/
                        {cBounties.length}
                      </span>
                      <span className="font-mono text-[#FDE68A]">{cFocusMins} 分钟</span>
                    </div>
                    {clearedRec && (
                      <div className="mt-1 text-[10px] text-amber-300/90">
                        通关日期：{clearedRec.clearedAt.slice(0, 10)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 近 14 天习惯热力条 + 近期高光事件时间轴 */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Activity className="h-3.5 w-3.5 text-emerald-400" />
                近 14 日习惯航海热力
              </span>
              <span className="text-[10px] text-[#94A3B8]">
                历史累计 {habitLogs.length} 次打卡
              </span>
            </div>
            <div className="mt-3 grid grid-cols-7 gap-1.5">
              {last14Days.map((day) => {
                const bg =
                  day.phys > 0 && day.ment > 0
                    ? 'border-amber-400/55 bg-amber-500/28 text-amber-100'
                    : day.phys > 0
                      ? 'border-emerald-400/45 bg-emerald-500/22 text-emerald-200'
                      : day.ment > 0
                        ? 'border-sky-400/45 bg-sky-500/22 text-sky-200'
                        : 'border-[#F4EFE6]/8 bg-[#080E1C] text-[#64748B]';
                return (
                  <div
                    key={day.ymd}
                    title={`${day.ymd}：体力 ${day.phys} 次 / 脑力 ${day.ment} 次`}
                    className={`flex flex-col items-center justify-center rounded-lg border py-1.5 text-center ${bg}`}
                  >
                    <span className="font-mono text-[9.5px]">{day.ymd.slice(5)}</span>
                    <span className="mt-0.5 font-mono text-[10.5px] font-bold">
                      {day.total > 0 ? day.total : '·'}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[10px] text-[#94A3B8]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-amber-500/55" /> 体力+脑力双完成
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500/45" /> 体力打卡
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-sky-500/45" /> 脑力打卡
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-white">
                <ScrollText className="h-3.5 w-3.5 text-[#F59E0B]" />
                近期拓荒纪事
              </span>
              <span className="text-[10px] text-[#94A3B8]">
                博物院珍藏 {museumExhibits.length} 件
              </span>
            </div>
            {chronicleEvents.length === 0 ? (
              <div className="py-6 text-center text-[11px] text-[#94A3B8]">
                开启第一次专注或记录顿悟后，这里将为你镌刻成长编年史。
              </div>
            ) : (
              <div className="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {chronicleEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[#F4EFE6]/8 bg-[#080E1C]/80 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.2 text-[9px] font-semibold ${ev.badgeCls}`}
                        >
                          {ev.badge}
                        </span>
                        <span className="truncate text-[11px] font-medium text-[#F4EFE6]">
                          {ev.title}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[9.5px] text-[#94A3B8]">
                        {ev.subtitle}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[9.5px] text-[#64748B]">
                      {ev.date.slice(0, 10)}
                    </span>
                  </div>
                ))}
              </div>
            )}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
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
  // 3. 以太炼金温室（三源材料互换，全岛所有温室堆叠总层数之和决定转化效率）
  // ==========================================================================
  const renderAlchemyBody = () => {
    const totalGreenhouseLv = Math.max(1, getTotalGreenhouseLevel(buildings));
    const lv = Math.min(4, totalGreenhouseLv);
    const rate = 0.5 + lv * 0.1;
    const expectedOutput = Math.max(1, Math.round(transmuteAmt * rate));
    const resKeys: AlchemyResourceKey[] = ['aether', 'stardust', 'obsidian'];

    const handleTransmute = () => {
      const res = transmuteResources(fromRes, toRes, transmuteAmt, totalGreenhouseLv);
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
              全岛温室累计总层数：{totalGreenhouseLv} 层（生效 {lv} / 4 阶）· 转化效率 {Math.round(rate * 100)}%
            </div>
            <p className="mt-0.5 text-[11px] text-emerald-100/75">
              本座第 {building.stackLevel} 层 · 主岛所有以太炼金温室的堆叠层数之和共同提升效率（1层 60% → 2层 70% → 3层 80% → 4层+ 90%）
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
  // 5. 东方蓝图藏经阁（严格按当前层数显示对应层图纸，加盖层数后逐层开放更高卷轴）
  // ==========================================================================
  const renderBlueprintCodexBody = () => {
    const pavilionLevel = Math.max(1, getMaxPavilionLevel(buildings));
    const visibleCivBlueprints = CIVILIZATION_BLUEPRINTS.filter(
      (bp) => (bp.requiredPavilionLevel ?? 1) <= pavilionLevel,
    );
    const unlockedVisibleCivCount = visibleCivBlueprints.filter((bp) =>
      isBlueprintUnlocked(bp, unlockedBlueprints, clearedContinents),
    ).length;
    const unlockedMonumentCount = CONTINENT_MONUMENT_BLUEPRINTS.filter((bp) =>
      isBlueprintUnlocked(bp, unlockedBlueprints, clearedContinents),
    ).length;

    const availableTabs: { readonly id: 'all' | CivBlueprintTier; readonly label: string }[] = [
      { id: 'all', label: `当前可阅卷轴 (${visibleCivBlueprints.length})` },
      { id: 'beacon', label: '灯塔卷 · 1层 (8)' },
    ];
    if (pavilionLevel >= 2) {
      availableTabs.push({ id: 'city', label: '城邦卷 · 2层 (8)' });
    }
    if (pavilionLevel >= 3) {
      availableTabs.push({ id: 'wonder', label: '奇观卷 · 3层 (8)' });
    }
    availableTabs.push({ id: 'monument', label: '通关纪念碑 · 免费 (8)' });

    const effectiveFilter = availableTabs.some((t) => t.id === codexTierFilter)
      ? codexTierFilter
      : 'all';

    const displayedList =
      effectiveFilter === 'all'
        ? visibleCivBlueprints
        : effectiveFilter === 'monument'
          ? CONTINENT_MONUMENT_BLUEPRINTS
          : ALL_CIV_AND_MONUMENT_BLUEPRINTS.filter(
              (bp) =>
                bp.civTier === effectiveFilter &&
                (bp.requiredPavilionLevel ?? 1) <= pavilionLevel,
            );

    const tiers = [
      { lvl: 1, title: '第 1 层 · 灯塔卷', desc: '开放 8 大文明灯塔图纸阅览与建造' },
      { lvl: 2, title: '第 2 层 · 城邦卷', desc: '开放 8 大文明城邦建筑（每座 +2 人口上限）' },
      { lvl: 3, title: '第 3 层 · 奇观卷', desc: '开放 8 大文明终极奇观（每座 +3 人口上限）' },
      { lvl: 4, title: '第 4 层 · 星海全卷', desc: '跨大陆全池发现 + 掉率额外 +3%' },
    ] as const;

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        {/* 藏经阁高度与阶梯解锁总览 */}
        <div className="space-y-3 rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-[#FEF3C7]">
                全岛藏经阁累计总层数：{pavilionLevel} 层（生效 {Math.min(4, pavilionLevel)} / 4 阶）· 当前可阅图纸 {unlockedVisibleCivCount}/
                {visibleCivBlueprints.length} · 纪念碑 {unlockedMonumentCount}/
                {CONTINENT_MONUMENT_BLUEPRINTS.length}
              </div>
              <p className="mt-0.5 text-[11px] text-[#FDE68A]/75">
                本座第 {building.stackLevel} 层 · 主岛所有藏经阁的堆叠层数之和共同解锁高阶书库，多建或加盖均可叠加生效！
              </p>
            </div>
            <div className="flex items-center gap-2">
              {building.stackLevel < 4 && (
                <button
                  type="button"
                  onClick={() => stackBuilding(building.id)}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#F59E0B] px-3 py-1.5 text-[11px] font-semibold text-[#070B16] transition hover:bg-[#FBBF24]"
                >
                  <Layers className="h-3.5 w-3.5" />
                  加盖至第 {building.stackLevel + 1} 层
                </button>
              )}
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
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tiers.map((t) => {
              const reached = pavilionLevel >= t.lvl;
              return (
                <div
                  key={t.lvl}
                  className={`rounded-xl border px-2.5 py-2 ${
                    reached
                      ? 'border-emerald-400/40 bg-emerald-950/35 text-emerald-100'
                      : 'border-[#F4EFE6]/12 bg-[#080E1C]/65 text-[#94A3B8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[10.5px] font-bold">
                    <span>{t.title}</span>
                    {reached ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                    ) : (
                      <Lock className="h-3 w-3 shrink-0 text-[#64748B]" />
                    )}
                  </div>
                  <div className="mt-0.5 text-[9.5px] opacity-80">{t.desc}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 分卷筛选条（仅展示当前层数已开启的分卷） */}
        <div className="flex flex-wrap items-center gap-1.5">
          {availableTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCodexTierFilter(tab.id)}
              className={`rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition ${
                effectiveFilter === tab.id
                  ? 'border-[#38BDF8]/55 bg-[#38BDF8]/18 text-[#E0F2FE]'
                  : 'border-[#F4EFE6]/12 bg-[#0F172A] text-[#94A3B8] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {displayedList.map((bp) => {
            const unlocked = isBlueprintUnlocked(bp, unlockedBlueprints, clearedContinents);
            const style = bp.requiredCivStyle!;
            const styleMeta = CIVILIZATION_STYLE_META[style];
            const matchingContinent = activeContinents.find(
              (c) => c.civilizationStyle === style,
            );
            const reqLvl = bp.requiredPavilionLevel ?? 1;
            const popBonus = getBuildingPopulationBonus(bp);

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
                      {unlocked
                        ? bp.isMonument
                          ? '已解锁 · 免费'
                          : '已解锁'
                        : bp.isMonument
                          ? '通关解锁'
                          : '可探索发现'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#7DD3FC]">
                    归属文明：{styleMeta.label}
                    {bp.isMonument
                      ? ' · 免费纪念碑'
                      : ` · 藏经阁第 ${reqLvl} 层${popBonus > 0 ? ` · 人口上限 +${popBonus}` : ''}`}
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
                      前往「{matchingContinent.name}」探索
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 更高层封印书库提示（不提前剧透未达层数的图纸） */}
        {pavilionLevel < 3 && effectiveFilter !== 'monument' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-[#F59E0B]/35 bg-[#0D1426]/85 px-4 py-3 text-[11px] text-[#FDE68A]">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[#F59E0B]" />
              <span>
                第 {pavilionLevel + 1} 层密室书库尚未开启：加盖藏经阁至第 {pavilionLevel + 1} 层后，将显露并开放
                {pavilionLevel === 1 ? ' 8 大文明城邦图纸（每座可增 +2 人口上限）' : ' 8 大文明终极奇观图纸（每座可增 +3 人口上限）'}！
              </span>
            </div>
            {building.stackLevel < 4 && (
              <button
                type="button"
                onClick={() => stackBuilding(building.id)}
                className="shrink-0 rounded-lg bg-[#F59E0B]/22 px-2.5 py-1 text-[10.5px] font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/40 hover:bg-[#F59E0B]/32"
              >
                立即加盖至第 {building.stackLevel + 1} 层
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  // ==========================================================================
  // 6. 星海船坞（每日习惯完成志、近 14 日打卡日历、各项习惯统计与帆船状态）
  // ==========================================================================
  const renderHarborDockBody = () => {
    const physicalItems = customHabits.filter((h) => h.category === 'physical');
    const mentalItems = customHabits.filter((h) => h.category === 'mental');
    const physicalDoneToday = physicalItems.filter(
      (h) => h.lastCompletedDate === todayStr,
    ).length;
    const mentalDoneToday = mentalItems.filter(
      (h) => h.lastCompletedDate === todayStr,
    ).length;

    const last14Days = Array.from({ length: 14 }, (_, idx) => {
      const ymd = getDateOffsetYmd(idx - 13);
      const dayLogs = habitLogs.filter((l) => l.loggedDate === ymd);
      return {
        ymd,
        phys: dayLogs.filter((l) => l.category === 'physical').length,
        ment: dayLogs.filter((l) => l.category === 'mental').length,
        total: dayLogs.length,
      };
    });

    const habitCounts = new Map<string, { count: number; category: 'physical' | 'mental' }>();
    for (const log of habitLogs) {
      const prev = habitCounts.get(log.habitName);
      habitCounts.set(log.habitName, {
        count: (prev?.count ?? 0) + 1,
        category: log.category,
      });
    }
    const habitRank = Array.from(habitCounts.entries())
      .map(([name, info]) => ({ name, ...info }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const recentLogs = [...habitLogs]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 10);

    const vitalityLabel =
      habitState.vitalityStatus === 'golden'
        ? '黄金生机 (+25% 产出)'
        : habitState.vitalityStatus === 'hibernating'
          ? '休眠待唤醒'
          : '稳态运转';

    const todayMentalRatio =
      mentalItems.length > 0 ? mentalDoneToday / mentalItems.length : 1;
    const voyageFocusSec =
      habitState.fleetStatus === 'returned' || habitState.fleetVoyageDate === todayStr
        ? (habitState.fleetFocusSeconds ?? 0)
        : 0;
    const voyageRatio =
      habitState.fleetStatus === 'returned'
        ? (habitState.fleetCompletionRatio ?? todayMentalRatio)
        : habitState.fleetStatus === 'sailing'
          ? (habitState.fleetVoyageDate === todayStr
              ? todayMentalRatio
              : (habitState.fleetCompletionRatio ?? todayMentalRatio))
          : todayMentalRatio;
    const voyagePreview = computeFleetVoyageMultiplier(voyageFocusSec, voyageRatio);
    const voyageFocusMins = Math.round(voyagePreview.focusMinutes);

    const fleetLabel =
      habitState.fleetStatus === 'returned'
        ? '帆船满载返航 · 可开盲盒'
        : habitState.fleetStatus === 'sailing'
          ? '星海远航中 · 24:00 返航'
          : '港湾待命 · 完成或专注任意脑力习惯即启航';

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        {/* 港口状态与帆船总览 */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-2xl border border-emerald-400/30 bg-[#0F1B2C] p-3.5">
            <div className="text-[10.5px] text-[#94A3B8]">主岛生机状态</div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-emerald-300">
              <Flame className="h-4 w-4 text-[#F59E0B]" />
              <span>{vitalityLabel}</span>
            </div>
            <div className="mt-1 text-[10px] text-[#94A3B8]">
              已开拓领地 {habitState.islandExpansionCount} 区 · 距离下次开拓还需{' '}
              {3 - (habitState.exerciseStreakCounter % 3)} 次体力达标
            </div>
          </div>

          <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#0F1B2C] p-3.5">
            <div className="text-[10.5px] text-[#94A3B8]">今日打卡完成率</div>
            <div className="mt-1 font-mono text-base font-bold text-white">
              体力 {physicalDoneToday}/{physicalItems.length} · 脑力 {mentalDoneToday}/
              {mentalItems.length}
            </div>
            <div className="mt-1 text-[10px] text-[#7DD3FC]">
              脑力完成率 {Math.round(todayMentalRatio * 100)}% · 历史累计 {habitLogs.length} 次
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-[#F59E0B]/30 bg-[#0F1B2C] p-3.5">
            <div>
              <div className="text-[10.5px] text-[#94A3B8]">探索者帆船动态</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs font-bold text-[#FEF3C7]">
                <Ship className="h-4 w-4 text-[#F59E0B]" />
                <span>{fleetLabel}</span>
              </div>
              <div className="mt-1 text-[10px] text-[#FDE68A]/85">
                习惯专注 {voyageFocusMins} 分钟 · 脑力完成 {voyagePreview.completionPercent}% · 倍率{' '}
                <strong className="font-mono text-[#FEF3C7]">
                  {voyagePreview.multiplier.toFixed(2)}x
                </strong>
              </div>
            </div>
            {habitState.fleetStatus === 'returned' && (
              <button
                type="button"
                onClick={() => openFleetBlindBox()}
                className="mt-2 rounded-lg bg-[#F59E0B] px-2.5 py-1 text-[11px] font-semibold text-[#070B16] hover:bg-[#FBBF24]"
              >
                立即开启远航盲盒
              </button>
            )}
          </div>
        </div>

        {/* 今日习惯事件快捷勾选区 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-emerald-400/20 bg-[#0E172A] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-bold text-emerald-300">
                今日体力运动（{physicalDoneToday}/{physicalItems.length}）
              </span>
              <span className="text-[10px] text-[#94A3B8]">完成任意 1 项激活黄金生机</span>
            </div>
            <div className="space-y-1.5">
              {physicalItems.map((item) => {
                const done = item.lastCompletedDate === todayStr;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={done}
                    onClick={() => toggleCustomHabitToday(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${
                      done
                        ? 'border-emerald-400/35 bg-emerald-500/14 text-emerald-200'
                        : 'border-[#F4EFE6]/12 bg-[#080E1C] text-[#F4EFE6] hover:border-emerald-400/45'
                    }`}
                  >
                    <span className={done ? 'line-through opacity-80' : ''}>{item.name}</span>
                    <span className="text-[10px] font-semibold">
                      {done ? '✓ 已完成' : '点击打卡'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-[#38BDF8]/20 bg-[#0E172A] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-bold text-[#7DD3FC]">
                今日脑力沉淀（{mentalDoneToday}/{mentalItems.length}）
              </span>
              <span className="text-[10px] text-[#94A3B8]">专注任意 1 项帆船即启航</span>
            </div>
            <div className="space-y-1.5">
              {mentalItems.map((item) => {
                const done = item.lastCompletedDate === todayStr;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 transition ${
                      done
                        ? 'border-[#38BDF8]/35 bg-[#38BDF8]/14 text-[#BAE6FD]'
                        : 'border-[#F4EFE6]/12 bg-[#080E1C] text-[#F4EFE6] hover:border-[#38BDF8]/45'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={done}
                      onClick={() => toggleCustomHabitToday(item.id)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <span className={`truncate ${done ? 'line-through opacity-80' : ''}`}>
                        {item.name}
                      </span>
                      <span className="shrink-0 text-[10px] font-semibold">
                        {done ? '✓ 已完成' : '打卡'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeModal();
                        startHabitFocusSession(item.id);
                      }}
                      title={`进入「${item.name}」沉浸专注，结算后帆船启航并提升返航收获`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/18 px-2 py-1 text-[10px] font-semibold text-[#FEF3C7] transition hover:border-[#F59E0B]/65 hover:bg-[#F59E0B]/30"
                    >
                      <Flame className="h-3 w-3 text-[#F59E0B]" />
                      <span>专注</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 近 14 日习惯打卡日历 + 习惯坚持榜 & 最近记录 */}
        <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-bold text-white">
              <Calendar className="h-3.5 w-3.5 text-[#38BDF8]" />
              近 14 天每日习惯完成记录
            </span>
            <button
              type="button"
              onClick={() => {
                closeModal();
                setSettingsOpen(true, 'habits');
              }}
              className="text-[10.5px] font-medium text-[#7DD3FC] hover:underline"
            >
              管理习惯项目 →
            </button>
          </div>
          <div className="mt-3 grid grid-cols-7 gap-1.5">
            {last14Days.map((day) => {
              const cls =
                day.phys > 0 && day.ment > 0
                  ? 'border-amber-400/55 bg-amber-500/25 text-amber-100'
                  : day.phys > 0
                    ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                    : day.ment > 0
                      ? 'border-sky-400/45 bg-sky-500/20 text-sky-200'
                      : 'border-[#F4EFE6]/8 bg-[#080E1C] text-[#64748B]';
              return (
                <div
                  key={day.ymd}
                  className={`flex flex-col items-center rounded-lg border py-1.5 text-center ${cls}`}
                >
                  <span className="font-mono text-[9.5px]">{day.ymd.slice(5)}</span>
                  <span className="mt-0.5 text-[9.5px] font-semibold">
                    {day.total > 0 ? `体${day.phys}·脑${day.ment}` : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-3.5">
            <div className="mb-2 font-bold text-white">习惯累计打卡统计</div>
            {habitRank.length === 0 ? (
              <div className="py-4 text-center text-[#94A3B8]">暂无历史打卡数据</div>
            ) : (
              <div className="space-y-1.5">
                {habitRank.map((entry) => (
                  <div
                    key={entry.name}
                    className="flex items-center justify-between rounded-lg bg-[#080E1C]/80 px-2.5 py-1.5"
                  >
                    <span className="truncate text-[#E2E8F0]">{entry.name}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                        entry.category === 'physical'
                          ? 'bg-emerald-500/18 text-emerald-300'
                          : 'bg-sky-500/18 text-sky-300'
                      }`}
                    >
                      {entry.count} 次
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-3.5">
            <div className="mb-2 font-bold text-white">最近航海打卡日志</div>
            {recentLogs.length === 0 ? (
              <div className="py-4 text-center text-[#94A3B8]">暂无打卡日志</div>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {recentLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#080E1C]/80 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate text-[#E2E8F0]">{log.habitName}</span>
                    <span className="shrink-0 font-mono text-[10px] text-[#94A3B8]">
                      {log.loggedDate}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ==========================================================================
  // 7. 大陆通关免费纪念碑（镌刻通关日期、通关大陆与专注战绩）
  // ==========================================================================
  const renderMonumentBody = () => {
    const style = def.requiredCivStyle;
    const styleCleared = style
      ? clearedContinents.filter((cc) => cc.civilizationStyle === style)
      : clearedContinents;
    const primaryRecord =
      (building.monumentContinentId
        ? clearedContinents.find((cc) => cc.continentId === building.monumentContinentId)
        : undefined) ??
      styleCleared[0] ??
      null;

    const formatChineseDate = (iso: string) => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
      return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
    };

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-6">
        <div className="flex flex-col items-center rounded-3xl border border-[#F59E0B]/40 bg-gradient-to-b from-[#171F37] to-[#0B1120] p-6 text-center shadow-inner">
          <img
            src={def.previewPath}
            alt={def.label}
            className="h-32 w-32 object-contain drop-shadow-[0_12px_28px_rgba(245,158,11,0.32)]"
          />
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1 text-[10.5px] font-semibold text-[#FDE68A]">
            <Award className="h-3.5 w-3.5" />
            <span>
              {style ? CIVILIZATION_STYLE_META[style].label : '星海'} · 大陆通关荣耀纪念碑（免费建造）
            </span>
          </div>

          {primaryRecord ? (
            <>
              <h3 className="mt-3 text-xl font-bold text-white">
                于 {formatChineseDate(primaryRecord.clearedAt)} 通关「{primaryRecord.continentName}」大陆
              </h3>
              <p className="mt-1.5 text-xs text-[#94A3B8]">
                {BIOME_META[primaryRecord.biomeType].label} · 全部城邦与灯塔已点亮，所有赏金已达成
              </p>

              <div className="mt-5 grid w-full max-w-md grid-cols-3 gap-2.5 rounded-2xl border border-[#F4EFE6]/10 bg-[#070B16]/75 p-3">
                <div>
                  <div className="text-[10px] text-[#94A3B8]">累计专注</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-[#FEF3C7]">
                    {Math.round(primaryRecord.totalFocusSeconds / 60)} 分钟
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#94A3B8]">点亮地标</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-[#38BDF8]">
                    {primaryRecord.litNodeCount} 处
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-[#94A3B8]">完成赏金</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-emerald-300">
                    {primaryRecord.completedBountyCount} 项
                  </div>
                </div>
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-[#CBD5E1]">
              {building.customInscription || '这座纪念碑镌刻着你彻底征服整片知识大陆的里程碑时刻。'}
            </p>
          )}
        </div>

        {styleCleared.length > 1 && (
          <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0E172A] p-4">
            <div className="mb-2 text-xs font-bold text-white">
              该文明风格全部通关记录（{styleCleared.length} 片大陆）
            </div>
            <div className="space-y-1.5">
              {styleCleared.map((rec) => (
                <div
                  key={rec.continentId}
                  className="flex items-center justify-between rounded-xl border border-[#F4EFE6]/8 bg-[#080E1C] px-3 py-2"
                >
                  <div>
                    <div className="font-semibold text-white">「{rec.continentName}」大陆</div>
                    <div className="text-[10px] text-[#94A3B8]">
                      点亮 {rec.litNodeCount} 处地标 · 累计 {Math.round(rec.totalFocusSeconds / 60)} 分钟
                    </div>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-amber-300">
                    {formatChineseDate(rec.clearedAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  // ==========================================================================
  // 8. 拓荒驿馆（母港居民招募中心、8 大文明专属移民外观解锁与居民花名册）
  // ==========================================================================
  const renderCitizenHallBody = () => {
    const popCap = computeHomelandPopulationCap(buildings);
    const currentCount = citizens.length;
    const isFull = currentCount >= popCap.totalCap;
    const canAffordRecruit = canAffordCost(resources, CITIZEN_RECRUIT_COST);
    const pct = Math.min(100, Math.round((currentCount / Math.max(1, popCap.totalCap)) * 100));
    const unlockedOutfitSet = new Set(getUnlockedCitizenOutfits(buildings));
    const unlockedCivCount = CITIZEN_OUTFIT_CATALOG.filter(
      (m) => Boolean(m.requiredCivStyle) && unlockedOutfitSet.has(m.id),
    ).length;
    const departedCitizens = granaryState?.departedCitizens ?? [];

    const effectiveOutfit: 'auto' | CitizenOutfit =
      selectedRecruitOutfit === 'auto' || unlockedOutfitSet.has(selectedRecruitOutfit)
        ? selectedRecruitOutfit
        : 'auto';

    const handleRecruit = (e: React.FormEvent) => {
      e.preventDefault();
      const res = recruitCitizen(
        recruitNameInput,
        effectiveOutfit === 'auto' ? undefined : effectiveOutfit,
      );
      if (res.ok && res.citizen) {
        const meta = getCitizenOutfitMeta(res.citizen.outfit);
        setRecruitNameInput('');
        setCitizenFeedback(
          `欢迎「${res.citizen.name}（${meta.label} · ${res.citizen.role}）」加入母港！`,
        );
      } else if (res.reason) {
        setCitizenFeedback(res.reason);
      }
    };

    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs sm:p-5">
        {/* 人口上限与文明移民解锁概览 */}
        <div className="space-y-3 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-100">
                <Users className="h-4 w-4 text-emerald-400" />
                主岛居民人口：{currentCount} / {popCap.totalCap} 人 · 文明移民外观 {unlockedCivCount} / 8
              </div>
              <p className="mt-0.5 text-[11px] text-emerald-100/75">
                基础上限 {popCap.baseCap} 人 + 城邦/文明建筑加成 +{popCap.civBonus} 人（灯塔 +1、城邦 +2、奇观 +3）。在主岛建成任意风格文明建筑，还将解锁对应文明专属服饰移民！
              </p>
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-[#070B16]/80">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-[#38BDF8] transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* 当前专注伴读伙伴展示卡片 */}
        {(() => {
          const companion = studyCompanionId
            ? citizens.find((c) => c.id === studyCompanionId) ?? null
            : null;
          if (!companion) {
            return (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-[#F59E0B]/35 bg-[#F59E0B]/8 px-4 py-3 text-[11px] text-[#FDE68A]">
                <div className="flex items-center gap-2">
                  <Star className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  <span>
                    尚未指派<strong>专注伴读伙伴</strong>：在下方居民花名册点击任意居民的「设为伴读」，下次专注时 TA 将全程陪伴你并积累经验值与亲密值！
                  </span>
                </div>
              </div>
            );
          }
          const cMeta = getCitizenOutfitMeta(companion.outfit);
          const lvl = getCitizenLevelInfo(companion.exp);
          const aff = getCitizenAffinityInfo(companion.affinity);
          const minsTogether = Math.floor((companion.focusSecondsTogether ?? 0) / 60);

          return (
            <div className="rounded-2xl border border-[#F59E0B]/45 bg-gradient-to-r from-[#1A1A32]/95 via-[#131C33]/95 to-[#111C2E]/95 p-4 shadow-[0_0_24px_rgba(245,158,11,0.12)]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-[#F59E0B]/50 bg-[#070B16] shadow-[0_0_16px_rgba(245,158,11,0.22)]">
                    <img
                      src={cMeta.avatarPath}
                      alt={companion.name}
                      className="h-12 w-12 object-contain"
                    />
                    <span className="absolute -bottom-1 -right-1 rounded-full bg-[#F59E0B] px-1.5 py-0.5 text-[9px] font-bold text-[#070B16]">
                      Lv.{lvl.level}
                    </span>
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#F59E0B]/20 px-2 py-0.5 text-[10px] font-bold text-[#FDE68A]">
                        <Star className="h-2.5 w-2.5 fill-[#F59E0B] text-[#F59E0B]" />
                        当前专注伴读伙伴
                      </span>
                      <span className="text-sm font-bold text-white">{companion.name}</span>
                      <span className="text-[11px] text-[#7DD3FC]">
                        {cMeta.label} · {lvl.title}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-[#CBD5E1]">
                      <span>
                        经验值 <strong className="font-mono text-[#38BDF8]">{lvl.exp}</strong> / {lvl.nextLevelExp}
                      </span>
                      <span className="inline-flex items-center gap-1 text-rose-300">
                        <Heart className="h-3 w-3 fill-rose-400 text-rose-400" />
                        亲密值 <strong className="font-mono">{aff.affinity}</strong> · {aff.label}
                        {' '}({'♥'.repeat(aff.hearts)})
                      </span>
                      <span className="text-[#94A3B8]">
                        已并肩专注 <strong className="font-mono text-[#FDE68A]">{minsTogether}</strong> 分钟（{companion.focusSessionsTogether ?? 0} 次）
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setStudyCompanion(null)}
                  className="rounded-xl border border-[#F4EFE6]/16 bg-[#080E1C]/80 px-2.5 py-1.5 text-[10.5px] text-[#94A3B8] transition hover:border-red-400/40 hover:text-red-200"
                >
                  取消伴读
                </button>
              </div>
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#070B16]/90">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#F59E0B] to-[#38BDF8] transition-all"
                  style={{ width: `${lvl.progressPct}%` }}
                />
              </div>
            </div>
          );
        })()}

        {/* 招募新居民表单 + 11 套外观（3 基础 + 8 文明移民）选择器 */}
        <form
          onSubmit={handleRecruit}
          className="space-y-3 rounded-2xl border border-[#F4EFE6]/14 bg-[#0F172A]/90 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-white">选择移民服饰外观并招募</div>
            <div className="font-mono text-[11px] text-[#FDE68A]">
              单次招募消耗：{formatResourceCostShort(CITIZEN_RECRUIT_COST)}
            </div>
          </div>

          {/* 3 基础 + 8 文明专属移民外观网格 */}
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
            <button
              type="button"
              onClick={() => setSelectedRecruitOutfit('auto')}
              className={`flex flex-col items-center justify-center rounded-xl border p-2 text-center transition ${
                effectiveOutfit === 'auto'
                  ? 'border-[#38BDF8] bg-[#38BDF8]/18 text-white shadow-[0_0_12px_rgba(56,189,248,0.28)]'
                  : 'border-[#F4EFE6]/12 bg-[#080E1C]/80 text-[#94A3B8] hover:border-[#F4EFE6]/30 hover:text-white'
              }`}
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#131D34]">
                <Sparkles className="h-5 w-5 text-[#FDE68A]" />
              </div>
              <span className="mt-1 text-[10.5px] font-semibold">随机外观</span>
              <span className="text-[9px] text-[#7DD3FC]">优先新文明</span>
            </button>

            {CITIZEN_OUTFIT_CATALOG.map((meta) => {
              const unlocked = unlockedOutfitSet.has(meta.id);
              const isSelected = effectiveOutfit === meta.id;
              const styleLabel = meta.requiredCivStyle
                ? CIVILIZATION_STYLE_META[meta.requiredCivStyle].label.replace('风', '')
                : '母港基础';

              return (
                <button
                  key={meta.id}
                  type="button"
                  onClick={() => {
                    if (unlocked) {
                      setSelectedRecruitOutfit(meta.id);
                      setCitizenFeedback(null);
                    } else {
                      const fullStyle = meta.requiredCivStyle
                        ? CIVILIZATION_STYLE_META[meta.requiredCivStyle].label
                        : '对应文明';
                      setCitizenFeedback(
                        `「${meta.label}」为 ${fullStyle} 专属移民：在主岛建造任意一座「${fullStyle}」建筑即可解锁招募！`,
                      );
                    }
                  }}
                  title={
                    unlocked
                      ? `${meta.label}（${meta.defaultRole}）· 点击选中招募`
                      : `未解锁：在主岛建造任意「${styleLabel}风」建筑解锁`
                  }
                  className={`relative flex flex-col items-center rounded-xl border p-2 text-center transition ${
                    !unlocked
                      ? 'border-[#F4EFE6]/8 bg-[#070B16]/75 text-[#64748B]'
                      : isSelected
                        ? 'border-emerald-400 bg-emerald-500/18 text-white shadow-[0_0_14px_rgba(52,211,153,0.3)]'
                        : 'border-[#F4EFE6]/12 bg-[#0B1325]/90 text-[#E2E8F0] hover:border-[#38BDF8]/45'
                  }`}
                >
                  {!unlocked && (
                    <Lock className="absolute right-1.5 top-1.5 h-3 w-3 text-[#F59E0B]" />
                  )}
                  <img
                    src={meta.avatarPath}
                    alt={meta.label}
                    className={`h-10 w-10 object-contain ${
                      unlocked ? '' : 'opacity-30 grayscale'
                    }`}
                  />
                  <span className="mt-1 truncate text-[10.5px] font-semibold">
                    {meta.label}
                  </span>
                  <span
                    className={`truncate text-[9px] ${
                      unlocked
                        ? meta.requiredCivStyle
                          ? 'text-emerald-300'
                          : 'text-[#94A3B8]'
                        : 'text-[#F59E0B]/80'
                    }`}
                  >
                    {unlocked ? styleLabel : `建${styleLabel}解锁`}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={recruitNameInput}
              onChange={(e) => setRecruitNameInput(e.target.value)}
              maxLength={12}
              placeholder="可选：自定义居民姓名（留空自动按所选文明取名）"
              className="flex-1 rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isFull || !canAffordRecruit}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-500 px-4 py-2 text-xs font-bold text-[#052018] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {isFull
                ? '人口已满（建造城邦扩充）'
                : effectiveOutfit === 'auto'
                  ? '招募随机外观居民'
                  : `招募「${getCitizenOutfitMeta(effectiveOutfit).label}」`}
            </button>
          </div>

          {citizenFeedback && (
            <div className="rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-3 py-1.5 text-[11px] text-[#E0F2FE]">
              {citizenFeedback}
            </div>
          )}
        </form>

        {/* 因幸福度过低离开的昔日居民（可花费更多资源重金请回，完整保留经验、亲密值与职业） */}
        {departedCitizens.length > 0 && (
          <div className="space-y-2.5 rounded-2xl border border-rose-400/35 bg-gradient-to-br from-[#231222]/90 via-[#181326]/90 to-[#0E1529]/95 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
                <Mail className="h-4 w-4 text-rose-300" />
                <span>昔日离岛居民名录（{departedCitizens.length} 位）</span>
              </div>
              <span className="text-[10.5px] text-rose-200/75">
                因幸福度归零离开 · 花费更多资源可完整请回（保留职业、经验与亲密值）
              </span>
            </div>

            <div className="space-y-2">
              {departedCitizens.map((rec) => {
                const dc = rec.citizen;
                const dMeta = getCitizenOutfitMeta(dc.outfit);
                const dLvl = getCitizenLevelInfo(dc.exp);
                const dAff = getCitizenAffinityInfo(dc.affinity);
                const dProf = dc.profession ?? 'novice';
                const dProfMeta = CITIZEN_PROFESSION_META[dProf];
                const reinviteCost = computeCitizenReinviteCost(dc, rec.departureCount);
                const canAffordReinvite = canAffordCost(resources, reinviteCost);
                const minsTogether = Math.floor((dc.focusSecondsTogether ?? 0) / 60);
                const departedTimeLabel = (() => {
                  const dt = new Date(rec.departedAt);
                  if (Number.isNaN(dt.getTime())) return '';
                  const m = dt.getMonth() + 1;
                  const d = dt.getDate();
                  const hh = String(dt.getHours()).padStart(2, '0');
                  const mm = String(dt.getMinutes()).padStart(2, '0');
                  return `${m}/${d} ${hh}:${mm}`;
                })();

                return (
                  <div
                    key={dc.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/25 bg-[#090F1E]/85 p-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-400/35 bg-[#12162A]">
                        <img
                          src={dMeta.avatarPath}
                          alt={dc.name}
                          className="h-9 w-9 object-contain opacity-90"
                        />
                        <span className="absolute -bottom-1 -right-1 rounded-full bg-rose-500/90 px-1.5 py-0.5 text-[9px] font-bold text-white">
                          Lv.{dLvl.level}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-white">{dc.name}</span>
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${dProfMeta.accentClass}`}
                          >
                            {dProfMeta.icon}{' '}
                            {(dc.professionTier ?? 1) >= 2 && dProf !== 'novice'
                              ? dProfMeta.masterLabel
                              : dProfMeta.label}
                          </span>
                          <span className="text-[10px] text-[#94A3B8]">{dMeta.label}</span>
                          {(rec.departureCount ?? 1) > 1 && (
                            <span className="rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[9px] text-rose-200">
                              第 {rec.departureCount} 次离开
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-[#CBD5E1]">
                          <span>
                            经验 <strong className="font-mono text-[#38BDF8]">{dLvl.exp}</strong>
                          </span>
                          <span className="text-rose-300">
                            亲密 <strong className="font-mono">{dAff.affinity}</strong>
                          </span>
                          <span className="text-[#94A3B8]">
                            同行 {minsTogether} 分钟
                          </span>
                          {departedTimeLabel && (
                            <span className="text-rose-300/75">
                              {departedTimeLabel} 离开
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="font-mono text-[10.5px] text-[#FDE68A]">
                        厚礼：{formatResourceCostShort(reinviteCost)}
                      </span>
                      <button
                        type="button"
                        disabled={isFull || !canAffordReinvite}
                        onClick={() => {
                          const res = reinviteDepartedCitizen(dc.id);
                          if (res.ok && res.citizen) {
                            setCitizenFeedback(
                              `💌 已重金请回昔日伙伴「${res.citizen.name}」，完整恢复职业、经验与亲密值！`,
                            );
                          } else if (res.reason) {
                            setCitizenFeedback(res.reason);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-rose-400 to-amber-400 px-3 py-1.5 text-[11px] font-bold text-[#1E0A14] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>
                          {isFull
                            ? '人口已满'
                            : !canAffordReinvite
                              ? '资源不足'
                              : '花费厚礼请回'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 现有居民花名册 */}
        <div className="space-y-2">
          <div className="text-xs font-bold text-[#CBD5E1]">
            主岛居民花名册（{currentCount} 位）
          </div>
          {citizens.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#F4EFE6]/16 bg-[#0E1629]/60 px-4 py-8 text-center text-xs text-[#94A3B8]">
              主岛目前还没有居民。点击上方「招募居民」，召唤第一位在林间小径与广场漫步的拓荒伙伴吧！
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {citizens.map((c) => {
                const isEditing = editingCitizenId === c.id;
                const outfitMeta = getCitizenOutfitMeta(c.outfit);
                const isCompanion = studyCompanionId === c.id;
                const lvl = getCitizenLevelInfo(c.exp);
                const aff = getCitizenAffinityInfo(c.affinity);
                const minsTogether = Math.floor((c.focusSecondsTogether ?? 0) / 60);

                return (
                  <div
                    key={c.id}
                    className={`flex flex-col gap-2.5 rounded-2xl border p-3 transition ${
                      isCompanion
                        ? 'border-[#F59E0B]/55 bg-[#151D34]/95 shadow-[0_0_20px_rgba(245,158,11,0.14)]'
                        : 'border-[#F4EFE6]/12 bg-[#10182B]/90'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#F4EFE6]/12 bg-[#070B16]">
                        <img
                          src={outfitMeta.avatarPath}
                          alt={c.name}
                          className="h-11 w-11 object-contain"
                        />
                        <span className="absolute -bottom-1 -right-1 rounded-full bg-[#1E293B] px-1 py-0.5 font-mono text-[8.5px] font-bold text-[#FDE68A] ring-1 ring-[#F59E0B]/40">
                          Lv.{lvl.level}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (renameCitizen(c.id, editingCitizenName)) {
                                setEditingCitizenId(null);
                              }
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              type="text"
                              value={editingCitizenName}
                              onChange={(e) => setEditingCitizenName(e.target.value)}
                              maxLength={12}
                              autoFocus
                              className="w-full rounded-lg border border-[#38BDF8]/50 bg-[#070B16] px-2 py-1 text-xs text-white focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="shrink-0 rounded-lg bg-[#38BDF8] px-2 py-1 text-[10px] font-bold text-[#070B16]"
                            >
                              保存
                            </button>
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-white">{c.name}</span>
                            <span className="rounded-full bg-[#38BDF8]/15 px-1.5 py-0.5 text-[9.5px] text-[#7DD3FC]">
                              {c.role}
                            </span>
                            <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] text-[#FDE68A]">
                              {lvl.title}
                            </span>
                          </div>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-[#94A3B8]">
                          <span className="inline-flex items-center gap-0.5 text-rose-300">
                            <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                            亲密 {aff.affinity} · {aff.label}
                          </span>
                          <span>
                            同行 {minsTogether}m · {c.focusSessionsTogether ?? 0} 次
                          </span>
                        </div>
                      </div>
                      {!isEditing && (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCitizenId(c.id);
                              setEditingCitizenName(c.name);
                            }}
                            title="修改姓名"
                            className="rounded-lg p-1.5 text-[#94A3B8] transition hover:bg-[#F4EFE6]/10 hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => dismissCitizen(c.id)}
                            title="送别该居民"
                            className="rounded-lg p-1.5 text-[#94A3B8] transition hover:bg-red-500/20 hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* 经验进度条 + 一键切换专注伴读伙伴按钮 */}
                    <div className="flex items-center gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="mb-0.5 flex items-center justify-between text-[9.5px] text-[#94A3B8]">
                          <span>EXP {lvl.exp}/{lvl.nextLevelExp}</span>
                          <span>{lvl.progressPct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#070B16]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] to-emerald-400 transition-all"
                            style={{ width: `${lvl.progressPct}%` }}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStudyCompanion(isCompanion ? null : c.id)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1 text-[10.5px] font-semibold transition ${
                          isCompanion
                            ? 'bg-[#F59E0B] text-[#070B16] shadow-[0_0_10px_rgba(245,158,11,0.35)]'
                            : 'border border-[#F59E0B]/35 bg-[#F59E0B]/12 text-[#FDE68A] hover:bg-[#F59E0B]/24'
                        }`}
                      >
                        <Star className={`h-3 w-3 ${isCompanion ? 'fill-[#070B16]' : ''}`} />
                        {isCompanion ? '伴读中' : '设为伴读'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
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
    ) : kind === 'harbor_dock' ? (
      <Anchor className="h-4.5 w-4.5 text-[#38BDF8]" />
    ) : kind === 'bounty_guild' ? (
      <ScrollText className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'bounty_planner' ? (
      <Calendar className="h-4.5 w-4.5 text-[#38BDF8]" />
    ) : kind === 'milestone_hall' ? (
      <Trophy className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'excerpt_pavilion' ? (
      <Feather className="h-4.5 w-4.5 text-amber-300" />
    ) : kind === 'aha_archive' ? (
      <Lightbulb className="h-4.5 w-4.5 text-[#38BDF8]" />
    ) : kind === 'citizen_hall' ? (
      <Users className="h-4.5 w-4.5 text-emerald-400" />
    ) : kind === 'pioneer_academy' ? (
      <GraduationCap className="h-4.5 w-4.5 text-[#38BDF8]" />
    ) : kind === 'granary' ? (
      <Wheat className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'pasture' ? (
      <Fence className="h-4.5 w-4.5 text-emerald-400" />
    ) : kind === 'market' ? (
      <Store className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'kitchen' ? (
      <ChefHat className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'tavern' ? (
      <UtensilsCrossed className="h-4.5 w-4.5 text-rose-300" />
    ) : kind === 'grand_project' ? (
      <Clock className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : kind === 'monument' ? (
      <Award className="h-4.5 w-4.5 text-[#F59E0B]" />
    ) : (
      <BookMarked className="h-4.5 w-4.5 text-[#38BDF8]" />
    );

  return (
    <>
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
                  : kind === 'harbor_dock'
                    ? renderHarborDockBody()
                    : kind === 'bounty_guild'
                      ? <BountyGuildPanel onCloseModal={closeModal} />
                      : kind === 'bounty_planner'
                        ? <BountyPlannerPanel onCloseModal={closeModal} />
                        : kind === 'milestone_hall'
                        ? <MilestoneHallPanel />
                        : kind === 'excerpt_pavilion'
                          ? <ExcerptPavilionPanel onCloseModal={closeModal} />
                        : kind === 'aha_archive'
                          ? <AhaArchivePanel onCloseModal={closeModal} />
                        : kind === 'citizen_hall'
                        ? renderCitizenHallBody()
                        : kind === 'pioneer_academy'
                          ? <PioneerAcademyPanel />
                          : kind === 'granary'
                            ? <GranaryPanel onCloseModal={closeModal} />
                            : kind === 'pasture'
                              ? <PasturePanel />
                              : kind === 'market'
                                ? <MarketPanel />
                                : kind === 'kitchen'
                                  ? <KitchenPanel />
                                  : kind === 'tavern'
                                    ? <TavernPanel />
                                    : kind === 'grand_project'
                            ? <GrandProjectPanel building={building} onCloseModal={closeModal} />
                            : kind === 'monument'
                              ? renderMonumentBody()
                              : renderBlueprintCodexBody()}
        </div>
      </div>

      {/* 博物馆摄影作品点击放大灯箱 */}
      {lightboxPhoto && (
        <div
          className="pointer-events-auto fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-md"
          onClick={() => setLightboxPhoto(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`放大查看：${lightboxPhoto.title}`}
        >
          <button
            type="button"
            onClick={() => setLightboxPhoto(null)}
            aria-label="关闭放大预览"
            className="absolute right-4 top-4 rounded-full border border-white/20 bg-black/60 p-2 text-white transition hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>

          <div
            className="flex max-h-[90vh] max-w-[94vw] flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={lightboxPhoto.dataUrl}
              alt={lightboxPhoto.title}
              className="max-h-[78vh] max-w-[92vw] rounded-2xl border border-white/15 object-contain shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
            />
            <div className="max-w-xl rounded-2xl border border-white/12 bg-[#0B1120]/90 px-4 py-2.5 text-center backdrop-blur-md">
              <div className="text-sm font-bold text-white">{lightboxPhoto.title}</div>
              {lightboxPhoto.lore && (
                <p className="mt-1 text-xs text-[#CBD5E1]">{lightboxPhoto.lore}</p>
              )}
              <div className="mt-1 text-[10px] text-[#64748B]">
                珍藏于 {lightboxPhoto.acquiredAt.slice(0, 10)} · 点击空白处或按 Esc 关闭
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
