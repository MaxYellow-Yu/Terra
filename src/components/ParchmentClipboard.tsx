import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  Compass,
  Flame,
  Gift,
  Hammer,
  Home,
  Layers,
  Lightbulb,
  Link2,
  MapPin,
  Minus,
  Move,
  Pencil,
  Plus,
  RotateCcw,
  RotateCw,
  ScrollText,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wheat,
  X,
} from 'lucide-react';
import { getBuildingWorldPosition } from '@/canvas/autoTile';
import { getWarehouseItemDef, WAREHOUSE_ITEMS } from '@/db/agroCatalog';
import {
  getBlueprintDef,
  hasBuiltGranary,
  isBuildingActiveConstructionSite,
  isBuildingCompleted,
  isFarmlandBuilding,
  isFarmlandRipe,
  isGrandProjectAwaitingFunding,
} from '@/db/buildingCatalog';
import { isCitizenBusyWithTask } from '@/db/mockStore';
import { selectSelectedNode, useWorldStore } from '@/store/useWorldStore';
import {
  BIOME_META,
  BOUNTY_DIFFICULTY_META,
  BUILDING_MODULE_LABELS,
  CIVILIZATION_STYLE_META,
  type AhaBuildingVariant,
  type BiomeType,
} from '@/types/world';

const BIOME_FLAVOR_DESCRIPTIONS: Readonly<Record<BiomeType, string>> = {
  emerald_plains: '松柏与橡林交织的温润草甸，微风拂过苔藓与蕨丛，适宜扎营启程。',
  geometric_basalt: '六棱玄武岩如齿轮般天然嵌合，石缝间隐约闪耀黄铜矿脉光泽。',
  luminous_mushroom: '湿润林地遍布发光青蓝菌丝与巨菇群落，孢子在暗空下微光浮动。',
  permafrost_crystal: '寒霜与透亮冰晶覆盖的静谧雪原，光线在晶体棱面间折射出冷冽微光。',
  lava_obsidian: '冷却的黑曜岩壳下流淌着炽热熔岩裂隙，散发沉稳而炽烈的能量。',
  sky_archipelago: '云岚缠绕的苍白石台与浮空岩拱，清风掠过晶体风铃回响不绝。',
  golden_wheat: '暖阳照耀下的翻涌麦浪与肥沃田垄，丰饶气息与木风标交相辉映。',
  mirror_salt_lake: '结晶盐壳拼出规则多边形，浅水倒映星穹如镜面般澄澈宁静。',
  sakura_valley: '繁茂樱林掩映苔石小径，微风卷起淡粉花瓣洒落林间沃土。',
  stardust_crater: '星陨撞击形成的靛蓝环形岩地，紫晶矿脉与星尘微粒静静闪烁。',
};

const BIOME_GROUND_PREVIEW: Readonly<Record<BiomeType, string>> = {
  emerald_plains: '/assets/grounds/ground-emerald-plains.png',
  geometric_basalt: '/assets/grounds/ground-geometric-basalt.png',
  luminous_mushroom: '/assets/grounds/ground-luminous-mushroom.png',
  permafrost_crystal: '/assets/grounds/ground-permafrost-crystal.png',
  lava_obsidian: '/assets/grounds/ground-lava-obsidian.png',
  sky_archipelago: '/assets/grounds/ground-sky-archipelago.png',
  golden_wheat: '/assets/grounds/ground-golden-wheat.png',
  mirror_salt_lake: '/assets/grounds/ground-mirror-salt-lake.png',
  sakura_valley: '/assets/grounds/ground-sakura-valley.png',
  stardust_crater: '/assets/grounds/ground-stardust-crater.png',
};

const AHA_VARIANT_LABELS: Readonly<Record<AhaBuildingVariant, string>> = {
  scholar_pavilion: '学者观测亭',
  brass_orrery: '黄铜浑天仪',
  crystal_spire: '星晶尖塔',
  lantern_shrine: '微光灯笼龛',
  observatory_dome: '星象穹顶',
};

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function WorkshopTowerSvg() {
  return (
    <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
      <rect x="11" y="25" width="18" height="9" rx="1.5" fill="#B58B58" stroke="#3D2B1F" strokeWidth="1.4" />
      <rect x="14" y="14" width="12" height="11" fill="#C9A06C" stroke="#3D2B1F" strokeWidth="1.4" />
      <path d="M13 14 L20 7 L27 14 Z" fill="#8C5E35" stroke="#3D2B1F" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="20" cy="19" r="2.5" fill="#38BDF8" stroke="#3D2B1F" strokeWidth="1.1" />
      <path d="M18 34 V28 H22 V34" fill="#634327" stroke="#3D2B1F" strokeWidth="1.1" />
    </svg>
  );
}

function WorkshopBenchSvg() {
  return (
    <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
      <rect x="7" y="22" width="26" height="4" rx="1" fill="#A67846" stroke="#3D2B1F" strokeWidth="1.4" />
      <path d="M10 26 V34 M30 26 V34 M10 30 H30" stroke="#3D2B1F" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M15 22 L17 13 H21 L23 22 Z" fill="#38BDF8" fillOpacity="0.65" stroke="#3D2B1F" strokeWidth="1.3" />
      <rect x="25" y="16" width="5" height="6" rx="1" fill="#F59E0B" stroke="#3D2B1F" strokeWidth="1.2" />
    </svg>
  );
}

function WorkshopArchiveSvg() {
  return (
    <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
      <rect x="8" y="13" width="24" height="20" rx="2" fill="#B58B58" stroke="#3D2B1F" strokeWidth="1.4" />
      <path d="M8 20 H32 M8 27 H32" stroke="#3D2B1F" strokeWidth="1.2" />
      <rect x="11" y="15" width="3.5" height="5" fill="#D97706" stroke="#3D2B1F" strokeWidth="0.9" />
      <rect x="15.5" y="15" width="3.5" height="5" fill="#0EA5E9" stroke="#3D2B1F" strokeWidth="0.9" />
      <rect x="21" y="22" width="4" height="5" fill="#10B981" stroke="#3D2B1F" strokeWidth="0.9" />
      <path d="M12 13 L20 7 L28 13" fill="#8C5E35" stroke="#3D2B1F" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

function TrophyBadgeSvg({ variant }: { readonly variant: 'gold' | 'monster_a' | 'monster_b' | 'silver' }) {
  if (variant === 'gold' || variant === 'silver') {
    const fill = variant === 'gold' ? '#F59E0B' : '#94A3B8';
    return (
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
        <path d="M10 7 H22 V14 C22 18 19 20 16 20 C13 20 10 18 10 14 Z" fill={fill} stroke="#3D2B1F" strokeWidth="1.3" />
        <path d="M10 9 H7 C6 13 8 15 10 15 M22 9 H25 C26 13 24 15 22 15" fill="none" stroke="#3D2B1F" strokeWidth="1.3" />
        <rect x="14.5" y="20" width="3" height="4" fill={fill} stroke="#3D2B1F" strokeWidth="1.1" />
        <rect x="11" y="24" width="10" height="3" rx="1" fill="#6B4C35" stroke="#3D2B1F" strokeWidth="1.2" />
      </svg>
    );
  }
  const monsterColor = variant === 'monster_a' ? '#6366F1' : '#334155';
  const eyeColor = variant === 'monster_a' ? '#F59E0B' : '#38BDF8';
  return (
    <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
      <path d="M9 12 L7 6 L12 9 H20 L25 6 L23 12 C25 16 24 23 16 25 C8 23 7 16 9 12 Z" fill={monsterColor} stroke="#1E1B18" strokeWidth="1.3" strokeLinejoin="round" />
      <circle cx="13" cy="15.5" r="1.8" fill={eyeColor} />
      <circle cx="19" cy="15.5" r="1.8" fill={eyeColor} />
      <path d="M12.5 20.5 L14.5 19 L16 20.5 L17.5 19 L19.5 20.5" fill="none" stroke="#F4EFE6" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

interface ParchmentClipboardProps {
  readonly mobileSheet?: boolean;
  readonly onClose?: () => void;
}

/**
 * 右中「古铜夹羊皮纸探索记录板」—— 按三态视图自适应展示：
 * 1. 星海总览（overview）：展示世界星图目录，点击条目直接放大进入对应大陆或母港。
 * 2. 母港详图（homeland）：展示当前选中沙盒建筑操作（旋转/堆叠/拆除）或母港状态摘要。
 * 3. 大陆详图（continent）：完整展示当前节点 + 支持点击查阅每一座「塔周顿悟微缩建筑」与每一枚「塔下杂念怪物遗骸」！
 */
export function ParchmentClipboard({
  mobileSheet = false,
  onClose,
}: ParchmentClipboardProps = {}) {
  const worldView = useWorldStore((s) => s.worldView);
  const continents = useWorldStore((s) => s.continents);
  const nodes = useWorldStore((s) => s.nodes);
  const obelisks = useWorldStore((s) => s.obelisks);
  const bounties = useWorldStore((s) => s.bounties);
  const buildings = useWorldStore((s) => s.buildings);
  const homelandLinks = useWorldStore((s) => s.homelandLinks);
  const selectedNode = useWorldStore(selectSelectedNode);
  const selectedBuildingId = useWorldStore((s) => s.selectedBuildingId);
  const selectedLinkId = useWorldStore((s) => s.selectedLinkId);
  const movingBuildingId = useWorldStore((s) => s.movingBuildingId);
  const movingNodeId = useWorldStore((s) => s.movingNodeId);
  const inspectedEcology = useWorldStore((s) => s.inspectedEcology);
  const inspectedTerrain = useWorldStore((s) => s.inspectedTerrain);

  const enterContinent = useWorldStore((s) => s.enterContinent);
  const enterHomeland = useWorldStore((s) => s.enterHomeland);
  const selectNode = useWorldStore((s) => s.selectNode);
  const inspectEcology = useWorldStore((s) => s.inspectEcology);
  const toggleBrainDumpResolved = useWorldStore((s) => s.toggleBrainDumpResolved);
  const lightNode = useWorldStore((s) => s.lightNode);
  const unlightNode = useWorldStore((s) => s.unlightNode);
  const startMovingNode = useWorldStore((s) => s.startMovingNode);
  const cancelMovingNode = useWorldStore((s) => s.cancelMovingNode);
  const deleteNode = useWorldStore((s) => s.deleteNode);
  const updateNode = useWorldStore((s) => s.updateNode);
  const addAhaNote = useWorldStore((s) => s.addAhaNote);
  const recordBrainDump = useWorldStore((s) => s.recordBrainDump);
  const startFocusSession = useWorldStore((s) => s.startFocusSession);
  const claimBountyLoot = useWorldStore((s) => s.claimBountyLoot);
  const startObeliskLink = useWorldStore((s) => s.startObeliskLink);
  const requestCameraFlyTo = useWorldStore((s) => s.requestCameraFlyTo);
  const startMovingBuilding = useWorldStore((s) => s.startMovingBuilding);
  const cancelMovingBuilding = useWorldStore((s) => s.cancelMovingBuilding);
  const rotateBuilding = useWorldStore((s) => s.rotateBuilding);
  const stackBuilding = useWorldStore((s) => s.stackBuilding);
  const unstackBuilding = useWorldStore((s) => s.unstackBuilding);
  const removeBuilding = useWorldStore((s) => s.removeBuilding);
  const removeHomelandLink = useWorldStore((s) => s.removeHomelandLink);
  const clearHomelandSelection = useWorldStore((s) => s.clearHomelandSelection);
  const openFunctionalBuilding = useWorldStore((s) => s.openFunctionalBuilding);
  const citizens = useWorldStore((s) => s.citizens);
  const granaryState = useWorldStore((s) => s.granaryState);
  const selectCitizens = useWorldStore((s) => s.selectCitizens);
  const issueRtsCommand = useWorldStore((s) => s.issueRtsCommand);
  const plantSeedOnFarmland = useWorldStore((s) => s.plantSeedOnFarmland);
  const toggleFarmlandAutoReplant = useWorldStore((s) => s.toggleFarmlandAutoReplant);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);
  const setInteractionMode = useWorldStore((s) => s.setInteractionMode);

  const [quickPanel, setQuickPanel] = useState<'none' | 'aha' | 'dump' | 'bounty'>('none');
  const [inputValue, setInputValue] = useState('');
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editNodeTitle, setEditNodeTitle] = useState('');
  const [editNodeDesc, setEditNodeDesc] = useState('');
  const [confirmDeleteNodeId, setConfirmDeleteNodeId] = useState<string | null>(null);

  // 切换选中节点时自动收起快捷输入与内联编辑态，避免跨节点串显
  useEffect(() => {
    setQuickPanel('none');
    setInputValue('');
    setEditingNodeId(null);
    setConfirmDeleteNodeId(null);
  }, [selectedNode?.id]);

  // 通用羊皮纸剪贴板外壳
  const renderClipboardFrame = (children: React.ReactNode) => (
    <aside
      className={`pointer-events-auto relative select-none ${
        mobileSheet ? 'w-full pt-2.5' : 'w-[258px] pt-3'
      }`}
      aria-label="拓荒羊皮纸记录板"
    >
      {/* 顶部古铜金属夹 */}
      <div className="absolute left-1/2 top-0 z-20 flex -translate-x-1/2 flex-col items-center">
        <div className="flex h-4 w-7 items-center justify-center rounded-t-full border border-[#4D341C] bg-gradient-to-b from-[#DFB273] via-[#A97742] to-[#6E4924] shadow-md">
          <div className="h-1.5 w-1.5 rounded-full bg-[#241A12] shadow-inner" />
        </div>
        <div className="-mt-0.5 h-3.5 w-20 rounded-md border border-[#4D341C] bg-gradient-to-b from-[#D4A463] via-[#9C6C39] to-[#6A4520] shadow-[0_3px_6px_rgba(0,0,0,0.45)]" />
      </div>

      {mobileSheet && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="收起记录板"
          className="absolute right-3 top-5 z-30 flex h-7 w-7 items-center justify-center rounded-full border border-[#8D6F47]/60 bg-[#2C2117]/88 text-[#F5E7C4] shadow-md transition active:scale-95"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      <div className="rounded-2xl border border-[#6E5643]/75 bg-gradient-to-b from-[#3A2E27] to-[#261D18] p-2 shadow-[0_22px_52px_rgba(0,0,0,0.72)]">
        <div
          className={`relative overflow-y-auto [scrollbar-gutter:stable] rounded-xl border border-[#8D6F47]/65 bg-gradient-to-b from-[#F5E7C4] via-[#EFE0B8] to-[#E5D09F] px-3.5 pb-4 pt-5 text-[#2C2117] shadow-inner ${
            mobileSheet ? 'max-h-[68vh]' : 'max-h-[calc(100vh-225px)]'
          }`}
        >
          <div className="pointer-events-none absolute inset-1.5 rounded-lg border border-[#9B7A4B]/30" />
          <div
            className="pointer-events-none absolute bottom-0 right-0 h-7 w-7 bg-gradient-to-tl from-[#261D18] via-[#B49461] to-[#F5E7C4]"
            style={{ clipPath: 'polygon(100% 0, 0 100%, 100% 100%)' }}
          />
          {children}
        </div>
      </div>
    </aside>
  );

  // ==========================================================================
  // 视图 1：世界星海总览（世界星图目录）
  // ==========================================================================
  if (worldView.kind === 'overview') {
    const visibleContinents = continents.filter((c) => !c.isDeleted);
    const activeContinentIds = new Set(visibleContinents.map((c) => c.id));
    const activeWorldNodes = nodes.filter(
      (n) => !n.isDeleted && activeContinentIds.has(n.continentId),
    );
    const totalLit = activeWorldNodes.filter((n) => n.status === 'lit').length;
    const totalNodes = activeWorldNodes.length;

    return renderClipboardFrame(
      <div className="relative space-y-3">
        <div className="text-center">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7A5B36]">
            星海航图 · WORLD ATLAS
          </div>
          <h2 className="mt-0.5 text-[15px] font-bold text-[#271C12]">
            拓荒航海志
          </h2>
          <p className="mt-1 text-[11px] text-[#6B4F2E]">
            已点亮 {totalLit} / {totalNodes} 处知识地标
          </p>
        </div>

        <div className="space-y-2 border-t border-[#9B7A4B]/25 pt-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7A5B36]">
            选择大陆放大探索
          </div>
          {visibleContinents.map((c) => {
            const cNodes = nodes.filter((n) => n.continentId === c.id && !n.isDeleted);
            const lit = cNodes.filter((n) => n.status === 'lit').length;
            const style = CIVILIZATION_STYLE_META[c.civilizationStyle];
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => enterContinent(c.id)}
                className="group flex w-full items-center justify-between rounded-xl border border-[#8C6839]/45 bg-[#DEC592]/70 px-2.5 py-2 text-left transition hover:bg-[#D5B67A]"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-[#271C12]">
                    {c.name}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#6B4F2E]">
                    {style.label} · {lit}/{cNodes.length} 已探明
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#6B4F2E] transition group-hover:translate-x-0.5" />
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => enterHomeland()}
            className="flex w-full items-center justify-between rounded-xl border border-[#0369A1]/35 bg-[#0284C7]/12 px-2.5 py-2 text-left transition hover:bg-[#0284C7]/22"
          >
            <div>
              <div className="flex items-center gap-1 text-xs font-bold text-[#0C4A6E]">
                <Home className="h-3.5 w-3.5" /> Homeland 开拓者母港
              </div>
              <div className="mt-0.5 text-[10px] text-[#0369A1]">
                放大进入模块化沙盒建造
              </div>
            </div>
            <ArrowRight className="h-3.5 w-3.5 text-[#0369A1]" />
          </button>
        </div>

        <p className="border-t border-[#9B7A4B]/20 pt-2 text-[10px] leading-relaxed text-[#6B4F2E]">
          提示：直接点击左侧星空中的大陆浮岛也可立即放大进入，并在迷雾中插下灯塔、查阅塔下建筑与怪兽遗骸。
        </p>
      </div>,
    );
  }

  // ==========================================================================
  // 视图 2：Homeland 母港详图
  // ==========================================================================
  if (worldView.kind === 'homeland') {
    const selectedBuilding =
      buildings.find((b) => b.id === selectedBuildingId && !b.isDeleted) ?? null;
    const activeLinks = homelandLinks ?? [];
    const selectedLink =
      activeLinks.find((l) => l.id === selectedLinkId) ?? null;
    const homelandCount = buildings.filter(
      (b) => b.locationId === 'homeland' && !b.isDeleted,
    ).length;

    return renderClipboardFrame(
      <div className="relative space-y-3">
        <div className="text-center">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7A5B36]">
            母港沙盒 · HOMELAND
          </div>
          <h2 className="mt-0.5 text-[15px] font-bold text-[#271C12]">
            {selectedBuilding
              ? (selectedBuilding.label ?? selectedBuilding.moduleCode)
              : selectedLink
                ? selectedLink.kind === 'wall'
                  ? '黑曜石城墙连接段'
                  : '道路连接段'
                : '开拓者母港基建'}
          </h2>
        </div>

        {selectedLink ? (() => {
          const fromB = buildings.find((b) => b.id === selectedLink.fromId && !b.isDeleted);
          const toB = buildings.find((b) => b.id === selectedLink.toId && !b.isDeleted);
          return (
            <div className="space-y-2.5 border-t border-[#9B7A4B]/25 pt-2.5 text-[11px]">
              <div className="rounded-lg bg-[#DEC592]/75 px-2.5 py-2 text-[#46331E]">
                <div>类型：{selectedLink.kind === 'wall' ? '城墙连接段' : '道路连接段'}</div>
                {fromB && (
                  <div>
                    起点：({fromB.x ?? fromB.gridX}, {fromB.y ?? fromB.gridY})
                  </div>
                )}
                {toB && (
                  <div>
                    终点：({toB.x ?? toB.gridX}, {toB.y ?? toB.gridY})
                  </div>
                )}
                {selectedLink.lengthCost && (
                  <div className="mt-0.5 text-[10.5px] font-semibold text-[#6B4A23]">
                    连接段建造费：
                    {[
                      selectedLink.lengthCost.aether ? `${selectedLink.lengthCost.aether} 以太` : '',
                      selectedLink.lengthCost.stardust ? `${selectedLink.lengthCost.stardust} 星尘` : '',
                      selectedLink.lengthCost.obsidian ? `${selectedLink.lengthCost.obsidian} 黑曜` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || '免费'}
                    （删除将全额返还）
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => removeHomelandLink(selectedLink.id)}
                className="flex w-full items-center justify-center gap-1 rounded-lg border border-red-900/35 bg-red-900/12 py-1.5 text-[11px] font-semibold text-red-950 transition hover:bg-red-900/22"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除该连接段
              </button>

              <button
                type="button"
                onClick={() => clearHomelandSelection()}
                className="flex w-full items-center justify-center gap-1 rounded-lg border border-[#8C6839]/40 bg-[#DEC592]/65 py-1.5 text-[11px] font-medium text-[#46331E] transition hover:bg-[#D5B67A]"
              >
                取消选中
              </button>
            </div>
          );
        })() : selectedBuilding ? (() => {
          const bpDef = getBlueprintDef(selectedBuilding.moduleCode);
          const isStackable = Boolean(bpDef?.stackable);
          const isMovingThis = movingBuildingId === selectedBuilding.id;
          const hasSpecialFunction = Boolean(bpDef?.functionalKind);
          const completed = isBuildingCompleted(selectedBuilding);
          const activeSite = isBuildingActiveConstructionSite(selectedBuilding);
          const awaitingFunding = isGrandProjectAwaitingFunding(selectedBuilding);
          const buildPct = Math.round(selectedBuilding.constructionProgress ?? 0);
          const canOpenFunction = hasSpecialFunction && (completed || Boolean(bpDef?.isGrandProject));
          const allCitizens = citizens ?? [];
          const idleCitizens = allCitizens.filter((c) => !isCitizenBusyWithTask(c, buildings));
          const idleBuilders = idleCitizens.filter((c) => c.profession === 'builder');
          const idleFarmers = idleCitizens.filter((c) => c.profession === 'farmer');
          const assignedToThisFarm = allCitizens.filter(
            (c) => c.assignedFarmId === selectedBuilding.id,
          ).length;
          const assignedToThisBuild = allCitizens.filter(
            (c) => c.assignedBuildId === selectedBuilding.id,
          ).length;
          const isFarm = isFarmlandBuilding(selectedBuilding) && completed;
          const plantedId = selectedBuilding.plantedCropId ?? null;
          const plantedDef = plantedId ? getWarehouseItemDef(plantedId) : undefined;
          const farmRipe = isFarmlandRipe(selectedBuilding);
          const farmPct = Math.round(selectedBuilding.cropGrowth ?? 0);
          const granaryBuilt = hasBuiltGranary(buildings);
          const warehouseItems = granaryState?.items ?? {};
          const ownedSeeds = WAREHOUSE_ITEMS.filter(
            (i) => i.category === 'seed' && (warehouseItems[i.id] ?? 0) > 0,
          );
          return (
            <div className="space-y-2.5 border-t border-[#9B7A4B]/25 pt-2.5 text-[11px]">
              {isFarm && (
                <div className="space-y-2 rounded-xl border border-[#15803D]/35 bg-[#DCFCE7]/75 p-2.5 text-[#14532D]">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="flex items-center gap-1">
                      <Wheat className="h-3.5 w-3.5 text-[#15803D]" />
                      {!plantedId
                        ? '休耕农田（需播种）'
                        : farmRipe
                          ? `${plantedDef?.icon ?? '🌾'} ${plantedDef?.name ?? '作物'} 已成熟`
                          : `${plantedDef?.icon ?? '🌱'} ${plantedDef?.name ?? '作物'} 生长中`}
                    </span>
                    {plantedId && <span className="font-mono">{farmPct}%</span>}
                  </div>

                  {!plantedId ? (
                    <div className="space-y-1.5">
                      <div className="text-[10px] text-[#166534]">
                        未播种的农田不会生长，请从物产库选择种子播下：
                      </div>
                      {ownedSeeds.length === 0 ? (
                        <div className="rounded-lg bg-[#FEF3C7]/90 px-2 py-1.5 text-[10px] font-medium text-[#92400E]">
                          物产库暂无种子！请先建成「丰饶物产库」与「拓荒集市」购买种子。
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-1">
                          {ownedSeeds.map((seed) => (
                            <button
                              key={seed.id}
                              type="button"
                              onClick={() => plantSeedOnFarmland(selectedBuilding.id, seed.id)}
                              className="flex items-center justify-between rounded-lg bg-[#15803D] px-2.5 py-1.5 text-[10.5px] font-bold text-[#F0FDF4] transition hover:bg-[#166534]"
                            >
                              <span>
                                {seed.icon} 播下「{seed.name}」
                              </span>
                              <span className="font-mono text-[#BBF7D0]">
                                余 {warehouseItems[seed.id] ?? 0}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#15803D]/20">
                        <div
                          className={`h-full rounded-full transition-all ${farmRipe ? 'bg-[#D97706]' : 'bg-[#16A34A]'}`}
                          style={{ width: `${Math.max(4, farmPct)}%` }}
                        />
                      </div>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#166534]">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedBuilding.autoReplant)}
                          onChange={() => toggleFarmlandAutoReplant(selectedBuilding.id)}
                          className="h-3.5 w-3.5 accent-[#15803D]"
                        />
                        <span>收割后自动消耗同种种子续种（居民保持继续照料）</span>
                      </label>
                      {!granaryBuilt && (
                        <div className="rounded-lg bg-[#FEE2E2]/90 px-2 py-1 text-[10px] font-semibold text-[#991B1B]">
                          ⚠️ 尚未建成「丰饶物产库」，此刻收割的作物无法储存！请先建造物产库。
                        </div>
                      )}
                      {allCitizens.length > 0 && (
                        <button
                          type="button"
                          disabled={idleCitizens.length === 0}
                          onClick={() => {
                            const crew = idleFarmers.length > 0 ? idleFarmers : idleCitizens;
                            if (crew.length === 0) return;
                            const ids = crew.map((c) => c.id);
                            const pos = getBuildingWorldPosition(selectedBuilding);
                            selectCitizens(ids);
                            issueRtsCommand({
                              citizenIds: ids,
                              kind: 'farm',
                              x: pos.x,
                              y: pos.y,
                              targetBuildingId: selectedBuilding.id,
                            });
                          }}
                          className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#15803D] py-1.5 text-[11px] font-bold text-[#F0FDF4] transition hover:bg-[#166534] disabled:cursor-not-allowed disabled:bg-[#15803D]/40 disabled:text-[#F0FDF4]/70"
                        >
                          <Wheat className="h-3 w-3" />
                          <span>
                            {idleCitizens.length === 0
                              ? assignedToThisFarm > 0
                                ? `已有 ${assignedToThisFarm} 人照料（无其他空闲居民）`
                                : '暂无空闲居民（当前均在忙碌）'
                              : farmRipe
                                ? idleFarmers.length > 0
                                  ? `派空闲农夫前来收割（${idleFarmers.length}人）`
                                  : `派空闲居民前来收割（${idleCitizens.length}人）`
                                : idleFarmers.length > 0
                                  ? `派空闲农夫照料催熟（${idleFarmers.length}人）`
                                  : `派空闲居民前来照料（${idleCitizens.length}人）`}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
              {!completed && (
                <div className="space-y-1.5 rounded-xl border border-[#B45309]/35 bg-[#FEF3C7]/75 p-2.5 text-[#78350F]">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="flex items-center gap-1">
                      <Hammer className="h-3.5 w-3.5 text-[#B45309]" />
                      {awaitingFunding
                        ? `第 ${selectedBuilding.projectStage ?? 0}/${selectedBuilding.projectTotalStages ?? 6} 阶段待注资`
                        : bpDef?.isGrandProject
                          ? `第 ${(selectedBuilding.projectStage ?? 0) + 1}/${selectedBuilding.projectTotalStages ?? 6} 阶段施工中`
                          : '建筑工地施工中'}
                    </span>
                    {activeSite && <span className="font-mono">{buildPct}%</span>}
                  </div>
                  {activeSite && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#B45309]/20">
                      <div
                        className="h-full rounded-full bg-[#D97706] transition-all"
                        style={{ width: `${Math.max(4, buildPct)}%` }}
                      />
                    </div>
                  )}
                  {activeSite && allCitizens.length > 0 && (
                    <button
                      type="button"
                      disabled={idleCitizens.length === 0}
                      onClick={() => {
                        const crew = idleBuilders.length > 0 ? idleBuilders : idleCitizens;
                        if (crew.length === 0) return;
                        const ids = crew.map((c) => c.id);
                        const pos = getBuildingWorldPosition(selectedBuilding);
                        selectCitizens(ids);
                        issueRtsCommand({
                          citizenIds: ids,
                          kind: 'build',
                          x: pos.x,
                          y: pos.y,
                          targetBuildingId: selectedBuilding.id,
                        });
                      }}
                      className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#B45309] py-1.5 text-[11px] font-bold text-[#FEF3C7] transition hover:bg-[#92400E] disabled:cursor-not-allowed disabled:bg-[#B45309]/40 disabled:text-[#FEF3C7]/70"
                    >
                      <Hammer className="h-3 w-3" />
                      <span>
                        {idleCitizens.length === 0
                          ? assignedToThisBuild > 0
                            ? `已有 ${assignedToThisBuild} 人施工（无其他空闲居民）`
                            : '暂无空闲居民（当前均在忙碌）'
                          : idleBuilders.length > 0
                            ? `召唤空闲工匠加速施工（${idleBuilders.length}人）`
                            : `派空闲居民前来施工（${idleCitizens.length}人）`}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {canOpenFunction && (
                <button
                  type="button"
                  onClick={() => openFunctionalBuilding(selectedBuilding.id)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] py-2 text-xs font-bold text-white shadow-md transition hover:brightness-110"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {awaitingFunding
                      ? '投入下一阶段工程材料'
                      : `进入「${bpDef?.functionBadge ?? '特殊功能'}」`}
                  </span>
                </button>
              )}

              <div className="rounded-lg bg-[#DEC592]/75 px-2.5 py-2 text-[#46331E]">
                <div>类别：{BUILDING_MODULE_LABELS[selectedBuilding.moduleType]}</div>
                <div>
                  坐标：({selectedBuilding.x ?? selectedBuilding.gridX},{' '}
                  {selectedBuilding.y ?? selectedBuilding.gridY})
                  {isStackable ? ` · 第 ${selectedBuilding.stackLevel} / 4 层` : ''}
                </div>
                <div>朝向：{selectedBuilding.rotation}°</div>
                {selectedBuilding.customInscription && (
                  <div className="mt-1 rounded bg-[#F5E7C4]/85 px-1.5 py-1 text-[10px] font-semibold text-[#78350F]">
                    ✦ {selectedBuilding.customInscription}
                  </div>
                )}
                {bpDef?.description && (
                  <div className="mt-1 text-[10px] leading-snug text-[#6B4F2E]">
                    {bpDef.description}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    isMovingThis
                      ? cancelMovingBuilding()
                      : startMovingBuilding(selectedBuilding.id)
                  }
                  className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                    isMovingThis
                      ? 'bg-[#B45309] text-[#FEF3C7] ring-2 ring-[#F59E0B]/60'
                      : 'bg-[#2C2117] text-[#F5E7C4] hover:bg-[#3F3022]'
                  }`}
                >
                  <Move className="h-3 w-3" />
                  {isMovingThis ? '取消移动' : '移动位置'}
                </button>
                <button
                  type="button"
                  onClick={() => rotateBuilding(selectedBuilding.id)}
                  className="flex items-center justify-center gap-1 rounded-lg bg-[#2C2117] py-1.5 text-[11px] font-medium text-[#F5E7C4] hover:bg-[#3F3022]"
                >
                  <RotateCw className="h-3 w-3" /> 旋转 90°
                </button>
              </div>

              {/* 仅建筑主体支持分体式加减层（道路、柳树等非建筑类型不显示堆叠） */}
              {isStackable && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={selectedBuilding.stackLevel >= 4}
                    onClick={() => stackBuilding(selectedBuilding.id)}
                    className="flex items-center justify-center gap-1 rounded-lg border border-[#8C6839]/45 bg-[#DEC592]/85 py-1.5 text-[11px] font-semibold text-[#2C2117] transition hover:bg-[#D5B67A] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Layers className="h-3 w-3" /> 堆叠 +1 层
                  </button>
                  <button
                    type="button"
                    disabled={selectedBuilding.stackLevel <= 1}
                    onClick={() => unstackBuilding(selectedBuilding.id)}
                    className="flex items-center justify-center gap-1 rounded-lg border border-[#8C6839]/45 bg-[#DEC592]/85 py-1.5 text-[11px] font-semibold text-[#2C2117] transition hover:bg-[#D5B67A] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Minus className="h-3 w-3" /> 降层 -1 层
                  </button>
                </div>
              )}

              {bpDef?.isPrebuiltCore ? (
                <div className="rounded-lg border border-[#8C6839]/35 bg-[#DEC592]/50 px-2.5 py-1.5 text-center text-[10px] font-medium text-[#5C4428]">
                  {bpDef.requiresCoastline
                    ? '预生成核心港口 · 可移动至任意海陆衔接处（不可拆除）'
                    : '预生成核心建筑 · 可自由移动至主岛任意空地（不可拆除）'}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => removeBuilding(selectedBuilding.id)}
                  className="flex w-full items-center justify-center gap-1 rounded-lg border border-red-900/35 bg-red-900/10 py-1.5 text-[11px] font-medium text-red-950 hover:bg-red-900/20"
                >
                  <Trash2 className="h-3 w-3" />{' '}
                  {bpDef?.isMonument ? '收起纪念碑' : '收回建筑（全额返还材料）'}
                </button>
              )}
            </div>
          );
        })() : (
          <div className="space-y-2 border-t border-[#9B7A4B]/25 pt-2.5 text-[11px] leading-relaxed text-[#5C4428]">
            <p>
              母港当前已落成 <strong>{homelandCount}</strong> 座建筑与{' '}
              <strong>{activeLinks.length}</strong> 段连接。
            </p>
            <p>
              选择道路或城墙后，可先点击既有节点或空地起笔，连续点击空地延伸连接段；本轮新建后点击既有同类节点可收口连接并结束本轮建造。点击任意连接段可单独删除，点击空白处可取消选中。
            </p>
          </div>
        )}
      </div>,
    );
  }

  // ==========================================================================
  // 视图 3：大陆内部探索视图
  // - 选中节点：显示完整节点详情、章节赏金与塔下生态；
  // - 点击已探索空白地形：显示该位置的群系勘测档案；
  // - 点击战争迷雾：退出选中，显示简洁的大陆概览待命卡片。
  // ==========================================================================
  const activeContinent =
    continents.find((c) => c.id === worldView.continentId && !c.isDeleted) ?? null;
  const continentNodes = nodes.filter(
    (n) => n.continentId === worldView.continentId && !n.isDeleted,
  );
  const activeNode =
    selectedNode && selectedNode.continentId === worldView.continentId
      ? selectedNode
      : null;

  if (!activeNode) {
    // 1. 点击已探索区域 -> 显示该位置的群系信息
    if (inspectedTerrain && inspectedTerrain.continentId === worldView.continentId) {
      const biomeMeta = BIOME_META[inspectedTerrain.biomeType];
      const groundThumb = BIOME_GROUND_PREVIEW[inspectedTerrain.biomeType];
      const altitudeMeters = Math.round(inspectedTerrain.elevation * 420);

      return renderClipboardFrame(
        <div className="relative space-y-2.5">
          <div className="text-center">
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7A5B36]">
              群系勘测 · BIOME SURVEY
            </div>
            <h2 className="mt-0.5 text-[15px] font-bold text-[#271C12]">
              {biomeMeta.label}
            </h2>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#8C6839]/45 bg-[#261D18] shadow-xs">
            <img
              src={groundThumb}
              alt={biomeMeta.label}
              className="h-24 w-full object-cover"
            />
          </div>

          <div className="space-y-1.5 rounded-lg bg-[#DEC592]/75 px-2.5 py-2 text-[11px] text-[#3F2E1A]">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-[#6B4F2E]">
                <MapPin className="h-3 w-3" /> 勘测坐标
              </span>
              <span className="font-mono font-semibold text-[#271C12]">
                ({inspectedTerrain.x}, {inspectedTerrain.y})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#6B4F2E]">估算海拔</span>
              <span className="font-mono font-semibold text-[#271C12]">
                {altitudeMeters} m
              </span>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-[#4E3921]">
            {BIOME_FLAVOR_DESCRIPTIONS[inspectedTerrain.biomeType]}
          </p>

          <button
            type="button"
            onClick={() => setInteractionMode('plant_beacon')}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2C2117] py-1.5 text-[11px] font-semibold text-[#F5E7C4] transition hover:bg-[#3F3022]"
          >
            <Compass className="h-3.5 w-3.5 text-[#38BDF8]" />
            在此附近插下观测灯塔
          </button>
        </div>,
      );
    }

    // 2. 点击战争迷雾退出选中 -> 显示简洁的大陆概览
    const litCount = continentNodes.filter((n) => n.status === 'lit').length;
    return renderClipboardFrame(
      <div className="relative space-y-2.5">
        <div className="text-center">
          <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7A5B36]">
            无边界大陆 · EXPLORATION
          </div>
          <h2 className="mt-0.5 text-[15px] font-bold text-[#271C12]">
            {activeContinent?.name ?? '探索大陆'}
          </h2>
          <p className="mt-1 text-[11px] text-[#6B4F2E]">
            已点亮 {litCount} / {continentNodes.length} 处知识地标
          </p>
        </div>
        <div className="border-t border-[#9B7A4B]/25 pt-2.5 text-[11px] leading-relaxed text-[#5C4428]">
          <p>当前未选中任何建筑或节点。</p>
          <p className="mt-1.5">
            · 点击<strong>已探索地形</strong>可勘测该位置的生物群系信息；
          </p>
          <p className="mt-1">
            · 点击<strong>灯塔、城邦或遗迹</strong>可查阅任务详情或开启宝箱；
          </p>
          <p className="mt-1">
            · 点击<strong>战争迷雾</strong>可随时退出当前选中。
          </p>
        </div>
      </div>,
    );
  }

  const displayedSeconds = Math.max(0, activeNode.totalFocusSeconds);

  const connectedObelisks = obelisks.filter(
    (o) => !o.isDeleted && (o.nodeAId === activeNode.id || o.nodeBId === activeNode.id),
  );
  const nodeBounties = bounties.filter(
    (b) =>
      !b.isDeleted &&
      (b.cityNodeId === activeNode.id ||
        (Boolean(activeNode.chapterId) && b.chapterId === activeNode.chapterId)),
  );
  const activeCityBounty =
    nodeBounties.find((b) => b.status === 'active') ?? null;
  const completedNodeBounties = nodeBounties.filter((b) => b.status === 'completed');
  const unclaimedLootBounties = completedNodeBounties.filter((b) => !b.lootClaimed);
  const earnedTrophyTotal =
    (activeNode.status === 'lit' ? 1 : 0) +
    activeNode.blockedDistractionsCount +
    completedNodeBounties.length;

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputValue.trim();
    if (!text) {
      return;
    }
    if (quickPanel === 'aha') {
      const created = addAhaNote(activeNode.id, text, 'brass_orrery');
      if (created) {
        inspectEcology({ kind: 'aha', nodeId: activeNode.id, noteId: created.id });
      }
    } else if (quickPanel === 'dump') {
      const updated = recordBrainDump(activeNode.id, text);
      if (updated) {
        const latestDump = updated.brainDumps[updated.brainDumps.length - 1];
        inspectEcology({
          kind: 'distraction',
          nodeId: activeNode.id,
          dumpId: latestDump?.id ?? null,
          index: Math.max(0, updated.brainDumps.length - 1),
        });
      }
    }
    setInputValue('');
    setQuickPanel('none');
  };

  const inspectedAhaNote =
    inspectedEcology?.kind === 'aha' && inspectedEcology.nodeId === activeNode.id
      ? activeNode.ahaNotes.find((a) => a.id === inspectedEcology.noteId) ?? null
      : null;

  const isInspectingDistractions =
    inspectedEcology?.kind === 'distraction' && inspectedEcology.nodeId === activeNode.id;

  return renderClipboardFrame(
    <div className="relative">
      {/* 标题区（支持随时点击铅笔图标修改灯塔、奇观与城邦的名称及简介） */}
      <div className="text-center">
        <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#7A5B36]">
          {activeNode.nodeType === 'city'
            ? '城邦节点'
            : activeNode.nodeType === 'wonder'
              ? '项目奇观'
              : '探索灯塔'}
          {' · '}
          {activeNode.status === 'lit'
            ? '已点亮'
            : activeNode.status === 'misty'
              ? '迷雾微明'
              : '未探明'}
        </div>

        {editingNodeId === activeNode.id ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!editNodeTitle.trim()) return;
              updateNode(activeNode.id, {
                title: editNodeTitle,
                description: editNodeDesc,
              });
              setEditingNodeId(null);
            }}
            className="mt-1.5 space-y-1.5 rounded-lg border border-[#8C6839]/55 bg-[#FAF1DA] p-2 text-left"
          >
            <input
              value={editNodeTitle}
              onChange={(e) => setEditNodeTitle(e.target.value)}
              autoFocus
              placeholder="输入新名称..."
              className="w-full rounded-md border border-[#8C6839]/45 bg-white/90 px-2 py-1 text-xs font-semibold text-[#271C12] focus:border-[#0284C7] focus:outline-none"
            />
            <input
              value={editNodeDesc}
              onChange={(e) => setEditNodeDesc(e.target.value)}
              placeholder="补充说明（可选）"
              className="w-full rounded-md border border-[#8C6839]/35 bg-white/80 px-2 py-1 text-[10.5px] text-[#4A351D] focus:border-[#0284C7] focus:outline-none"
            />
            <div className="flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() => setEditingNodeId(null)}
                className="rounded px-2 py-0.5 text-[10px] text-[#6B4F2E] hover:bg-[#9B7A4B]/20"
              >
                取消
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-0.5 rounded bg-[#2C2117] px-2 py-0.5 text-[10px] font-semibold text-[#F5E7C4] hover:bg-[#3F3022]"
              >
                <Check className="h-2.5 w-2.5" />
                保存
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-0.5 flex items-center justify-center gap-1">
            <h2 className="text-balance text-[14.5px] font-bold leading-snug text-[#271C12]">
              {activeNode.title}
            </h2>
            <button
              type="button"
              onClick={() => {
                setEditingNodeId(activeNode.id);
                setEditNodeTitle(activeNode.title);
                setEditNodeDesc(activeNode.description ?? '');
              }}
              title="修改名称与说明"
              className="shrink-0 rounded-md p-1 text-[#7A5B36] transition hover:bg-[#9B7A4B]/20 hover:text-[#271C12]"
            >
              <Pencil className="h-3 w-3" />
            </button>
          </div>
        )}

        {editingNodeId !== activeNode.id && activeNode.description && (
          <p className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-[#6B4F2E]">
            {activeNode.description}
          </p>
        )}
      </div>

      {/* 累计探索时间 & 进入沉浸潜行专注模式（Focus Sanctum） */}
      <div className="mt-3 border-t border-[#9B7A4B]/25 pt-2.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-[#6B4F2E]">
          <span>累计探索时间</span>
          <span className="font-mono text-xs font-bold text-[#23180F]">
            {formatDuration(displayedSeconds)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => startFocusSession(activeNode.id)}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2C2117] py-2 text-[11.5px] font-semibold text-[#F5E7C4] shadow-sm transition hover:bg-[#3F3022]"
        >
          <Flame className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>
            {activeNode.nodeType === 'city'
              ? '开始探索城邦'
              : activeNode.nodeType === 'wonder'
                ? '进入奇观专注'
                : '开始探索灯塔'}
          </span>
        </button>

        {/* 城市专属：直接展示全部章节赏金任务，点击任意待攻坚任务即刻唤起专注页面 */}
        {activeNode.nodeType === 'city' && (
          <div className="mt-2.5 space-y-1.5 rounded-lg border border-[#B45309]/35 bg-[#FAF1DA]/90 p-2">
            <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#78350F]">
              <span className="flex items-center gap-1">
                <ScrollText className="h-3 w-3 text-[#B45309]" />
                章节赏金任务 ({nodeBounties.length})
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9.5px] font-medium text-[#7A5B36] hover:bg-[#9B7A4B]/18 hover:text-[#271C12]"
                title="在设置中管理作业赏金"
              >
                <Settings className="h-2.5 w-2.5" /> 管理
              </button>
            </div>

            {nodeBounties.length === 0 ? (
              <div className="py-1.5 text-center text-[10px] text-[#7A5B36]">
                该章节暂无作业赏金，可点击右上角「管理」添加。
              </div>
            ) : (
              <div className="space-y-1.5">
                {nodeBounties.map((b) => {
                  const diffMeta = BOUNTY_DIFFICULTY_META[b.difficulty ?? 'medium'];
                  const deadlineText = b.deadline
                    ? b.deadline.slice(0, 10)
                    : '无截止';
                  const isActive = b.status === 'active';

                  return (
                    <div
                      key={b.id}
                      onClick={() => {
                        if (isActive) {
                          startFocusSession(activeNode.id, b.id);
                        }
                      }}
                      className={`rounded-md border px-2 py-1.5 text-[10.5px] transition ${
                        isActive
                          ? 'cursor-pointer border-[#B45309]/40 bg-[#F5E7C4] hover:border-[#B45309] hover:bg-[#FDE68A]/55'
                          : 'border-[#9B7A4B]/25 bg-[#EFE0B8]/60 opacity-80'
                      }`}
                      title={isActive ? '点击立即针对此赏金开启专注潜行' : b.title}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <span
                          className={`font-semibold leading-snug ${
                            isActive ? 'text-[#271C12]' : 'text-[#6B4F2E] line-through'
                          }`}
                        >
                          {b.title}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-bold ${diffMeta.badgeClass}`}
                        >
                          {diffMeta.label}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-1 text-[9.5px] text-[#6B4F2E]">
                        <span className="inline-flex items-center gap-0.5">
                          <Calendar className="h-2.5 w-2.5" />
                          {deadlineText}
                        </span>
                        {isActive ? (
                          <span className="inline-flex items-center gap-0.5 font-semibold text-[#92400E]">
                            <Flame className="h-2.5 w-2.5 text-[#D97706]" />
                            点击开启专注
                          </span>
                        ) : !b.lootClaimed ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              claimBountyLoot(b.id);
                            }}
                            className="inline-flex items-center gap-0.5 rounded bg-[#0284C7] px-1.5 py-0.5 font-medium text-white"
                          >
                            <Gift className="h-2.5 w-2.5" /> 领盲盒
                          </button>
                        ) : (
                          <span className="font-medium text-emerald-800">已完成</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 非城邦节点若挂载赏金则保留原入口 */}
        {activeNode.nodeType !== 'city' && activeCityBounty && (
          <button
            type="button"
            onClick={() => startFocusSession(activeNode.id, activeCityBounty.id)}
            className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#B45309]/45 bg-[#D97706]/18 py-1.5 text-[11px] font-semibold text-[#78350F] transition hover:bg-[#D97706]/28"
            title={activeCityBounty.title}
          >
            <ScrollText className="h-3.5 w-3.5" />
            <span>接取城市作业赏金</span>
          </button>
        )}

        {activeNode.status !== 'lit' ? (
          <button
            type="button"
            onClick={() => lightNode(activeNode.id)}
            className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-[#0369A1]/40 bg-[#0284C7]/16 py-1.5 text-[11px] font-semibold text-[#0C4A6E] transition hover:bg-[#0284C7]/28"
          >
            <Sparkles className="h-3 w-3" />
            直接点亮 · 驱散迷雾
          </button>
        ) : (
          <button
            type="button"
            onClick={() => unlightNode(activeNode.id)}
            className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-[#8C6839]/45 bg-[#DEC592]/75 py-1.5 text-[11px] font-semibold text-[#5C4428] transition hover:bg-[#D5B67A]"
          >
            <RotateCcw className="h-3 w-3" />
            取消点亮 · 恢复迷雾
          </button>
        )}
      </div>

      {/* 塔周顿悟微缩建筑（支持点击地图小建筑或点击下方槽位查阅完整顿悟笔记！） */}
      <div className="mt-3 border-t border-[#9B7A4B]/25 pt-2.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-[#6B4F2E]">
          <span>塔周顿悟建筑 ({activeNode.ahaNotes.length})</span>
          <button
            type="button"
            onClick={() => setQuickPanel(quickPanel === 'aha' ? 'none' : 'aha')}
            className="inline-flex items-center gap-0.5 rounded bg-[#9B7A4B]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#4A351D] hover:bg-[#9B7A4B]/32"
          >
            <Plus className="h-2.5 w-2.5" /> 顿悟
          </button>
        </div>

        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          {[0, 1, 2].map((slotIdx) => {
            const note = activeNode.ahaNotes[slotIdx];
            const isSelectedAha =
              note && inspectedAhaNote && inspectedAhaNote.id === note.id;
            return (
              <button
                key={slotIdx}
                type="button"
                onClick={() => {
                  if (note) {
                    inspectEcology(
                      isSelectedAha
                        ? null
                        : { kind: 'aha', nodeId: activeNode.id, noteId: note.id },
                    );
                  } else {
                    setQuickPanel('aha');
                  }
                }}
                title={note ? `点击查阅：${note.content}` : '点击记录新的顿悟碎片'}
                className={`flex h-11 flex-col items-center justify-center rounded-lg border transition ${
                  isSelectedAha
                    ? 'border-[#B45309] bg-[#FDE68A]/85 ring-2 ring-[#D97706]/50'
                    : note
                      ? 'border-[#8C6839]/55 bg-[#DEC592]/90 hover:bg-[#D5B77C]'
                      : 'border-dashed border-[#9B7A4B]/45 bg-[#E6D3A7]/50 opacity-55 hover:opacity-90'
                }`}
              >
                {slotIdx === 0 ? (
                  <WorkshopTowerSvg />
                ) : slotIdx === 1 ? (
                  <WorkshopBenchSvg />
                ) : (
                  <WorkshopArchiveSvg />
                )}
              </button>
            );
          })}
        </div>

        {/* 展开显示当前点击查阅的完整顿悟建筑详情（绝不截断！） */}
        {inspectedAhaNote ? (
          <div className="mt-2 rounded-lg border border-[#B45309]/45 bg-[#FAF1DA] p-2.5 shadow-xs">
            <div className="flex items-center justify-between text-[10px] font-semibold text-[#92400E]">
              <span className="flex items-center gap-1">
                <Lightbulb className="h-3 w-3 text-[#D97706]" />
                {AHA_VARIANT_LABELS[inspectedAhaNote.buildingVariant]}
              </span>
              <button
                type="button"
                onClick={() => inspectEcology(null)}
                className="rounded p-0.5 text-[#7A5B36] hover:bg-[#9B7A4B]/15"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[#2C2117]">
              {inspectedAhaNote.content}
            </p>
            <div className="mt-1.5 text-[9.5px] text-[#8A6D48]">
              沉淀于 {formatShortTime(inspectedAhaNote.createdAt)}
            </div>
          </div>
        ) : activeNode.ahaNotes.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              const latest = activeNode.ahaNotes[activeNode.ahaNotes.length - 1];
              if (latest) {
                inspectEcology({
                  kind: 'aha',
                  nodeId: activeNode.id,
                  noteId: latest.id,
                });
              }
            }}
            className="mt-1.5 w-full rounded-md bg-[#DEC592]/60 px-2 py-1.5 text-left text-[10.5px] leading-relaxed text-[#46331E] transition hover:bg-[#DEC592]/90"
          >
            <Lightbulb className="mr-1 inline h-3 w-3 text-[#B45309]" />
            {activeNode.ahaNotes[activeNode.ahaNotes.length - 1]?.content}
          </button>
        ) : null}
      </div>

      {/* 塔下杂念怪物遗骸 & 城市赏金（支持点击地图遗骸或下方徽章查阅完整杂念拦截档案！） */}
      <div className="mt-3 border-t border-[#9B7A4B]/25 pt-2.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-[#6B4F2E]">
          <span>塔下遗骸与战利品 ({earnedTrophyTotal})</span>
          <div className="flex items-center gap-1">
            {unclaimedLootBounties.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setQuickPanel(quickPanel === 'bounty' ? 'none' : 'bounty')
                }
                className="inline-flex items-center gap-0.5 rounded bg-[#B45309]/18 px-1.5 py-0.5 text-[10px] font-semibold text-[#78350F] hover:bg-[#B45309]/30"
              >
                <Gift className="h-2.5 w-2.5" /> 领盲盒
              </button>
            )}
            <button
              type="button"
              onClick={() => setQuickPanel(quickPanel === 'dump' ? 'none' : 'dump')}
              className="inline-flex items-center gap-0.5 rounded bg-[#334155]/18 px-1.5 py-0.5 text-[10px] font-semibold text-[#1E293B] hover:bg-[#334155]/28"
            >
              <ShieldAlert className="h-2.5 w-2.5" /> 杂念
            </button>
          </div>
        </div>

        <div className="mt-1.5 grid grid-cols-4 gap-1.5">
          {(
            [
              {
                key: 'gold',
                label:
                  activeNode.status === 'lit'
                    ? '已点亮 / 奇观成就 (1)'
                    : '点亮后解锁探索成就',
                count: activeNode.status === 'lit' ? 1 : 0,
                action: () => inspectEcology(null),
              },
              {
                key: 'monster_a',
                label: `点击查阅塔下 ${activeNode.blockedDistractionsCount} 枚杂念怪物遗骸`,
                count: activeNode.blockedDistractionsCount,
                action: () => {
                  if (activeNode.blockedDistractionsCount === 0 && activeNode.brainDumps.length === 0) {
                    setQuickPanel('dump');
                    return;
                  }
                  inspectEcology(
                    isInspectingDistractions
                      ? null
                      : {
                          kind: 'distraction',
                          nodeId: activeNode.id,
                          dumpId: activeNode.brainDumps[0]?.id ?? null,
                          index: 0,
                        },
                  );
                },
              },
              {
                key: 'monster_b',
                label: `杂念黑洞记录 (${activeNode.brainDumps.length})`,
                count: activeNode.brainDumps.length,
                action: () => {
                  if (activeNode.brainDumps.length === 0) {
                    setQuickPanel('dump');
                    return;
                  }
                  inspectEcology(
                    isInspectingDistractions
                      ? null
                      : {
                          kind: 'distraction',
                          nodeId: activeNode.id,
                          dumpId: activeNode.brainDumps[0]?.id ?? null,
                          index: 0,
                        },
                  );
                },
              },
              {
                key: 'silver',
                label: `已完成赏金战利品 (${completedNodeBounties.length})`,
                count: completedNodeBounties.length,
                action: () => {
                  if (completedNodeBounties.length > 0) {
                    setQuickPanel(quickPanel === 'bounty' ? 'none' : 'bounty');
                  }
                },
              },
            ] as const
          ).map((item) => {
            const hasEarned = item.count > 0;
            const isActiveHighlight =
              isInspectingDistractions &&
              (item.key === 'monster_a' || item.key === 'monster_b');
            return (
              <button
                key={item.key}
                type="button"
                title={item.label}
                onClick={item.action}
                className={`relative flex h-10 items-center justify-center rounded-lg border transition ${
                  isActiveHighlight
                    ? 'border-[#4F46E5] bg-[#E0E7FF] ring-2 ring-[#6366F1]/45'
                    : hasEarned
                      ? 'border-[#8C6839]/55 bg-[#DEC592]/90 hover:bg-[#D5B77C]'
                      : 'border-dashed border-[#9B7A4B]/40 bg-[#E6D3A7]/45 opacity-40 grayscale hover:opacity-75'
                }`}
              >
                <TrophyBadgeSvg variant={item.key} />
                {hasEarned && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2C2117] px-1 text-[9px] font-bold text-[#F5E7C4]">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 展开显示塔下怪物遗骸（杂念拦截档案）完整详情 */}
        {isInspectingDistractions && (
          <div className="mt-2 space-y-1.5 rounded-lg border border-[#4338CA]/35 bg-[#FAF1DA] p-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold text-[#312E81]">
              <span className="flex items-center gap-1">
                <ShieldAlert className="h-3 w-3 text-[#4F46E5]" />
                塔下杂念怪物遗骸 ({activeNode.blockedDistractionsCount})
              </span>
              <button
                type="button"
                onClick={() => inspectEcology(null)}
                className="rounded p-0.5 text-[#7A5B36] hover:bg-[#9B7A4B]/15"
              >
                <X className="h-3 w-3" />
              </button>
            </div>

            {activeNode.brainDumps.length > 0 ? (
              <ul className="space-y-1.5">
                {activeNode.brainDumps.map((dump, idx) => {
                  const isHighlighted =
                    inspectedEcology?.kind === 'distraction' &&
                    (inspectedEcology.dumpId === dump.id ||
                      inspectedEcology.index === idx);
                  return (
                    <li
                      key={dump.id}
                      className={`rounded-md border px-2 py-1.5 text-[10.5px] leading-relaxed ${
                        isHighlighted
                          ? 'border-[#6366F1]/55 bg-[#EEF2FF] text-[#1E1B4B]'
                          : 'border-[#9B7A4B]/25 bg-[#F5E7C4]/70 text-[#3B2C1E]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <span className={dump.isResolved ? 'line-through opacity-65' : ''}>
                          {dump.content}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleBrainDumpResolved(activeNode.id, dump.id)}
                          title={dump.isResolved ? '标记为待回顾' : '标记已释怀'}
                          className={`mt-0.5 shrink-0 rounded p-0.5 transition ${
                            dump.isResolved
                              ? 'bg-emerald-700/15 text-emerald-800'
                              : 'bg-[#2C2117]/10 text-[#5C4428] hover:bg-[#2C2117]/20'
                          }`}
                        >
                          <Check className="h-2.5 w-2.5" />
                        </button>
                      </div>
                      <div className="mt-0.5 text-[9px] text-[#7A5B36]">
                        格挡于 {formatShortTime(dump.createdAt)} · +4 黑曜石
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[10.5px] text-[#6B4F2E]">
                已格挡 {activeNode.blockedDistractionsCount} 次走神冲动并转化为黑曜石碎块。
              </p>
            )}
          </div>
        )}
      </div>

      {/* 快捷内联输入：顿悟碎片 / 杂念黑洞 / 城市赏金 */}
      {quickPanel === 'aha' || quickPanel === 'dump' ? (
        <form onSubmit={handleQuickSubmit} className="mt-2.5 space-y-1.5">
          <input
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            autoFocus
            placeholder={
              quickPanel === 'aha'
                ? '输入顿悟碎片 (+8 星尘，长出塔周微缩建筑)...'
                : '1 秒丢入杂念 (+4 黑曜石，塔下生成怪兽遗骸)...'
            }
            className="w-full rounded-lg border border-[#8C6839]/60 bg-[#FAF1DA] px-2.5 py-1.5 text-[11px] text-[#271C12] placeholder:text-[#8A6D48] focus:border-[#0284C7] focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setQuickPanel('none')}
              className="rounded px-2 py-1 text-[10px] text-[#6B4F2E] hover:bg-[#9B7A4B]/15"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded bg-[#2C2117] px-2.5 py-1 text-[10px] font-semibold text-[#F5E7C4] hover:bg-[#433324]"
            >
              {quickPanel === 'aha' ? '沉淀微缩建筑' : '投入黑洞'}
            </button>
          </div>
        </form>
      ) : null}

      {quickPanel === 'bounty' && nodeBounties.length > 0 && (
        <div className="mt-2.5 space-y-1.5 rounded-lg border border-[#8C6839]/40 bg-[#FAF1DA]/85 p-2">
          {nodeBounties.map((b) => (
            <div key={b.id} className="space-y-1 text-[10.5px]">
              <div className="font-semibold text-[#271C12]">{b.title}</div>
              <div className="flex items-center justify-between">
                <span className="text-[#6B4F2E]">
                  {b.status === 'completed' ? '已完成' : '待攻坚'}
                </span>
                {b.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => startFocusSession(activeNode.id, b.id)}
                    className="inline-flex items-center gap-0.5 rounded bg-[#B45309] px-2 py-0.5 font-medium text-[#FEF3C7] hover:bg-[#92400E]"
                  >
                    <ScrollText className="h-2.5 w-2.5" /> 接取赏金
                  </button>
                ) : !b.lootClaimed ? (
                  <button
                    type="button"
                    onClick={() => claimBountyLoot(b.id)}
                    className="inline-flex items-center gap-0.5 rounded bg-[#0284C7] px-1.5 py-0.5 font-medium text-white"
                  >
                    <Gift className="h-2.5 w-2.5" /> 领盲盒
                  </button>
                ) : (
                  <span className="font-medium text-emerald-800">盲盒已领取</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 双生传送石碑空间跃迁 + 新建石碑连线 */}
      <div className="mt-2.5 space-y-1.5 border-t border-[#9B7A4B]/25 pt-2">
        {connectedObelisks.map((ob) => {
          const peerId = ob.nodeAId === activeNode.id ? ob.nodeBId : ob.nodeAId;
          const peer = nodes.find((n) => n.id === peerId);
          if (!peer) {
            return null;
          }
          return (
            <button
              key={ob.id}
              type="button"
              onClick={() => {
                selectNode(peer.id);
                requestCameraFlyTo(peer.x, peer.y, {
                  zoom: 1.24,
                  isObeliskLeap: true,
                });
              }}
              title={ob.connectionNote}
              className="flex w-full items-center justify-between rounded-lg border border-[#0369A1]/30 bg-[#0284C7]/12 px-2 py-1.5 text-left text-[10px] font-medium text-[#0C4A6E] transition hover:bg-[#0284C7]/24"
            >
              <span className="flex items-center gap-1 truncate">
                <Link2 className="h-3 w-3 shrink-0" />
                <span className="truncate">石碑跃迁 → {peer.title}</span>
              </span>
              <Compass className="h-3 w-3 shrink-0" />
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => startObeliskLink(activeNode.id)}
          className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-[#0369A1]/40 bg-[#0284C7]/6 py-1 text-[10px] font-semibold text-[#0C4A6E] transition hover:bg-[#0284C7]/16"
        >
          <Link2 className="h-3 w-3" />
          <span>建立双生传送石碑连线</span>
        </button>
      </div>

      {/* 建筑管理：移动位置 / 切换大陆放置 / 拆除建筑 */}
      {(() => {
        const isMovingThisNode = movingNodeId === activeNode.id;
        const otherContinents = continents.filter(
          (c) => !c.isDeleted && c.id !== activeNode.continentId,
        );
        return (
          <div className="mt-2.5 space-y-1.5 border-t border-[#9B7A4B]/25 pt-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7A5B36]">
              建筑位置与拆除
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (isMovingThisNode) {
                    cancelMovingNode();
                  } else {
                    startMovingNode(activeNode.id);
                    onClose?.();
                  }
                }}
                className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[10.5px] font-semibold transition ${
                  isMovingThisNode
                    ? 'bg-[#B45309] text-[#FEF3C7] ring-2 ring-[#F59E0B]/60'
                    : 'bg-[#2C2117] text-[#F5E7C4] hover:bg-[#3F3022]'
                }`}
              >
                <Move className="h-3 w-3" />
                {isMovingThisNode ? '取消移动' : '移动位置'}
              </button>

              {confirmDeleteNodeId === activeNode.id ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      deleteNode(activeNode.id);
                      setConfirmDeleteNodeId(null);
                      onClose?.();
                    }}
                    className="flex-1 rounded-lg bg-red-700 py-1.5 text-[10.5px] font-bold text-white hover:bg-red-800"
                  >
                    确认拆除
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteNodeId(null)}
                    className="rounded-lg border border-[#8C6839]/40 bg-[#DEC592]/80 px-1.5 py-1.5 text-[10px] text-[#46331E]"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteNodeId(activeNode.id)}
                  className="flex items-center justify-center gap-1 rounded-lg border border-red-900/35 bg-red-900/10 py-1.5 text-[10.5px] font-semibold text-red-950 transition hover:bg-red-900/20"
                >
                  <Trash2 className="h-3 w-3" />
                  拆除建筑
                </button>
              )}
            </div>

            {otherContinents.length > 0 && (
              <div className="flex items-center gap-1.5">
                <MapPin className="h-3 w-3 shrink-0 text-[#7A5B36]" />
                <select
                  value=""
                  onChange={(e) => {
                    const destId = e.target.value;
                    if (!destId) return;
                    enterContinent(destId);
                    startMovingNode(activeNode.id);
                    onClose?.();
                  }}
                  aria-label="切换大陆放置该建筑"
                  className="w-full rounded-lg border border-[#8C6839]/45 bg-[#FAF1DA] px-2 py-1.5 text-[10.5px] font-medium text-[#2C2117] focus:border-[#0284C7] focus:outline-none"
                >
                  <option value="">切换至其他大陆放置...</option>
                  {otherContinents.map((c) => (
                    <option key={c.id} value={c.id}>
                      移至「{c.name}」并选址落位
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        );
      })()}
    </div>,
  );
}
