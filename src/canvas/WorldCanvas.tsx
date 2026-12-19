import { useEffect, useRef, useState } from 'react';
import {
  Castle,
  Compass,
  Crown,
  Gift,
  Link2,
  MapPin,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { useWorldStore } from '@/store/useWorldStore';
import type { WorldNode } from '@/types/world';
import { TerraMapEngine } from './TerraMapEngine';

interface PendingNodeDraft {
  readonly mode: 'plant_beacon' | 'plant_city' | 'plant_wonder';
  readonly continentId: string;
  readonly x: number;
  readonly y: number;
}

interface PendingObeliskDraft {
  readonly source: WorldNode;
  readonly target: WorldNode;
}

/**
 * PixiJS v8 全屏开放世界地图组件
 *
 * - 支持鼠标拖拽平移、鼠标锚点无级滚轮缩放，以及移动端单指平移与双指捏合缩放（`touch-none`）；
 * - 严格按三态世界架构驱动：星海总览 → 大陆详图（多群系平滑地形 / 战争迷雾 / 随机古老遗迹宝箱 / 章节半透明城市安放 / 塔下生态 / 双生石碑跃迁）→ 母港详图（模块化建造）。
 */
export function WorldCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const worldView = useWorldStore((s) => s.worldView);
  const interactionMode = useWorldStore((s) => s.interactionMode);
  const beaconDraftRadius = useWorldStore((s) => s.beaconDraftRadius);
  const chapters = useWorldStore((s) => s.chapters);
  const bounties = useWorldStore((s) => s.bounties);
  const pendingChapterToPlaceId = useWorldStore((s) => s.pendingChapterToPlaceId);
  const movingBuildingId = useWorldStore((s) => s.movingBuildingId);
  const movingNodeId = useWorldStore((s) => s.movingNodeId);
  const nodes = useWorldStore((s) => s.nodes);
  const latestRuinLoot = useWorldStore((s) => s.latestRuinLoot);
  const ruinFeedback = useWorldStore((s) => s.ruinFeedback);

  const setInteractionMode = useWorldStore((s) => s.setInteractionMode);
  const setBeaconDraftRadius = useWorldStore((s) => s.setBeaconDraftRadius);
  const cancelObeliskLink = useWorldStore((s) => s.cancelObeliskLink);
  const cancelMovingBuilding = useWorldStore((s) => s.cancelMovingBuilding);
  const cancelMovingNode = useWorldStore((s) => s.cancelMovingNode);
  const moveNode = useWorldStore((s) => s.moveNode);
  const createNode = useWorldStore((s) => s.createNode);
  const lightNode = useWorldStore((s) => s.lightNode);
  const createObelisk = useWorldStore((s) => s.createObelisk);
  const placeChapterCity = useWorldStore((s) => s.placeChapterCity);
  const clearPendingChapterToPlace = useWorldStore((s) => s.clearPendingChapterToPlace);
  const setSettingsOpen = useWorldStore((s) => s.setSettingsOpen);
  const clearRuinLootModal = useWorldStore((s) => s.clearRuinLootModal);
  const clearRuinFeedback = useWorldStore((s) => s.clearRuinFeedback);

  useEffect(() => {
    if (!ruinFeedback) return;
    const t = window.setTimeout(() => clearRuinFeedback(), 4500);
    return () => window.clearTimeout(t);
  }, [ruinFeedback, clearRuinFeedback]);

  const [pendingNode, setPendingNode] = useState<PendingNodeDraft | null>(null);
  const [nodeTitle, setNodeTitle] = useState('');
  const [nodeDesc, setNodeDesc] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [pendingObelisk, setPendingObelisk] = useState<PendingObeliskDraft | null>(null);
  const [obeliskNote, setObeliskNote] = useState('');

  useEffect(() => {
    const host = containerRef.current;
    if (!host) {
      return;
    }

    const engine = new TerraMapEngine(host, {
      onRequestPlantNode: (mode, continentId, worldX, worldY) => {
        const storeState = useWorldStore.getState();
        // 若用户是从「设置 → 去大陆安放」直接进入选址，点击大陆立即落位为未探索半透明城市
        if (mode === 'plant_city' && storeState.pendingChapterToPlaceId) {
          const targetChapter = storeState.chapters.find(
            (ch) =>
              ch.id === storeState.pendingChapterToPlaceId &&
              ch.continentId === continentId &&
              !ch.isDeleted,
          );
          if (targetChapter) {
            storeState.placeChapterCity(
              continentId,
              targetChapter.id,
              worldX,
              worldY,
              storeState.beaconDraftRadius,
            );
            return;
          }
        }

        if (mode === 'plant_city') {
          const availableChapters = storeState.chapters.filter(
            (ch) => !ch.isDeleted && ch.continentId === continentId,
          );
          const firstUnplaced = availableChapters.find((ch) => !ch.placedNodeId);
          setSelectedChapterId(firstUnplaced?.id ?? availableChapters[0]?.id ?? '');
        }

        setPendingNode({ mode, continentId, x: worldX, y: worldY });
        setNodeTitle('');
        setNodeDesc('');
      },
      onRequestCompleteObeliskLink: (source, target) => {
        setPendingObelisk({ source, target });
        setObeliskNote('');
      },
    });
    void engine.mount();

    return () => {
      engine.destroy();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setPendingNode(null);
        setPendingObelisk(null);
        clearRuinLootModal();
        cancelMovingBuilding();
        cancelMovingNode();
        if (
          interactionMode === 'plant_beacon' ||
          interactionMode === 'plant_city' ||
          interactionMode === 'plant_wonder'
        ) {
          setInteractionMode('explore');
          clearPendingChapterToPlace();
        } else if (interactionMode === 'link_obelisk') {
          cancelObeliskLink();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    interactionMode,
    setInteractionMode,
    cancelObeliskLink,
    cancelMovingBuilding,
    cancelMovingNode,
    clearPendingChapterToPlace,
    clearRuinLootModal,
  ]);

  const handleConfirmPlantNode = (lightImmediately: boolean) => {
    if (!pendingNode || pendingNode.mode === 'plant_city') {
      return;
    }
    const isWonder = pendingNode.mode === 'plant_wonder';
    const title =
      nodeTitle.trim() ||
      (isWonder ? '未命名项目奇观' : '迷雾边缘的好奇心观测灯塔');
    const description =
      nodeDesc.trim() ||
      (isWonder
        ? '在大陆上树立的作品里程碑与大型项目奇观。'
        : '在战争迷雾边缘选址设立的自主探索观测灯塔。');

    const created = createNode({
      continentId: pendingNode.continentId,
      nodeType: isWonder ? 'wonder' : 'beacon',
      title,
      description,
      x: pendingNode.x,
      y: pendingNode.y,
      fogRadius: isWonder ? Math.max(beaconDraftRadius, 220) : beaconDraftRadius,
    });

    if (lightImmediately) {
      lightNode(created.id);
    }

    setPendingNode(null);
    setNodeTitle('');
    setNodeDesc('');
    setInteractionMode('explore');
  };

  const handleConfirmPlaceChapterCity = () => {
    if (!pendingNode || !selectedChapterId) {
      return;
    }
    placeChapterCity(
      pendingNode.continentId,
      selectedChapterId,
      pendingNode.x,
      pendingNode.y,
      beaconDraftRadius,
    );
    setPendingNode(null);
    setSelectedChapterId('');
    setInteractionMode('explore');
  };

  const handleConfirmObelisk = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingObelisk) {
      return;
    }
    createObelisk({
      nodeAId: pendingObelisk.source.id,
      nodeBId: pendingObelisk.target.id,
      connectionNote:
        obeliskNote.trim() ||
        `${pendingObelisk.source.title} 与 ${pendingObelisk.target.title} 存在底层机制共鸣。`,
      runeSymbol: 'aether',
    });
    setPendingObelisk(null);
    setObeliskNote('');
    cancelObeliskLink();
  };

  const isPlacing =
    worldView.kind === 'continent' &&
    (interactionMode === 'plant_beacon' ||
      interactionMode === 'plant_city' ||
      interactionMode === 'plant_wonder');
  const isLinking = worldView.kind === 'continent' && interactionMode === 'link_obelisk';

  const pendingPresetChapter = pendingChapterToPlaceId
    ? chapters.find((ch) => ch.id === pendingChapterToPlaceId && !ch.isDeleted) ?? null
    : null;

  const pickerContinentChapters =
    pendingNode && pendingNode.mode === 'plant_city'
      ? chapters
          .filter((ch) => !ch.isDeleted && ch.continentId === pendingNode.continentId)
          .sort((a, b) => Number(Boolean(a.placedNodeId)) - Number(Boolean(b.placedNodeId)))
      : [];

  const movingNode = movingNodeId
    ? nodes.find((n) => n.id === movingNodeId && !n.isDeleted) ?? null
    : null;
  const isMovingContinentNode = worldView.kind === 'continent' && Boolean(movingNode);
  const isHomelandBuilding =
    worldView.kind === 'homeland' &&
    (interactionMode === 'build' || Boolean(movingBuildingId));
  const cursorClass =
    isPlacing || isLinking || isMovingContinentNode || isHomelandBuilding
      ? 'cursor-crosshair'
      : 'cursor-grab active:cursor-grabbing';

  return (
    <>
      <div
        ref={containerRef}
        className={`fixed inset-0 h-full w-full select-none touch-none ${cursorClass}`}
        aria-label="拓荒开放世界地图画布"
      />

      {/* 大陆建筑移动 / 跨大陆落位指引条 */}
      {isMovingContinentNode && movingNode && worldView.kind === 'continent' && (
        <div className="pointer-events-auto fixed left-1/2 top-24 z-30 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#F59E0B]/55 bg-[#0B0F19]/94 px-4 py-2 text-xs text-[#FEF3C7] backdrop-blur-xl shadow-2xl">
          <MapPin className="h-4 w-4 shrink-0 text-[#F59E0B]" />
          <span className="max-w-[60vw] truncate">
            正在移动「<strong>{movingNode.title}</strong>」：点击当前大陆任意位置落位（也可切到其他大陆后点击）
          </span>
          <button
            type="button"
            onClick={() => {
              const existingInCont = nodes.filter(
                (n) => !n.isDeleted && n.continentId === worldView.continentId && n.id !== movingNode.id,
              );
              const angle = (existingInCont.length * 2.39996 + 0.5) % (Math.PI * 2);
              const radius = 85 + (existingInCont.length % 4) * 34;
              moveNode(
                movingNode.id,
                Math.round(Math.cos(angle) * radius),
                Math.round(Math.sin(angle) * radius * 0.72),
                worldView.continentId,
              );
            }}
            className="shrink-0 rounded-full bg-[#F59E0B]/25 px-2.5 py-0.5 text-[11px] font-semibold text-[#FDE68A] ring-1 ring-[#F59E0B]/50 hover:bg-[#F59E0B]/38"
          >
            自动落位
          </button>
          <button
            type="button"
            onClick={() => cancelMovingNode()}
            className="shrink-0 rounded-full p-1 text-[#F4EFE6]/70 hover:bg-[#F4EFE6]/10 hover:text-white"
            title="取消移动"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 大陆选址模式指引条（插灯塔 / 安放章节城市 / 安放项目奇观） */}
      {isPlacing && !pendingNode && (
        <div className="pointer-events-auto fixed left-1/2 top-24 z-30 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full border border-[#38BDF8]/40 bg-[#0B0F19]/92 px-4 py-2 text-xs text-[#F4EFE6] backdrop-blur-xl shadow-2xl">
          {interactionMode === 'plant_city' ? (
            <Castle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
          ) : interactionMode === 'plant_wonder' ? (
            <Crown className="h-4 w-4 shrink-0 text-purple-300" />
          ) : (
            <Compass className="h-4 w-4 shrink-0 text-[#38BDF8]" />
          )}
          <span className="truncate">
            {interactionMode === 'plant_city'
              ? pendingPresetChapter
                ? `点击大陆任意位置安放「${pendingPresetChapter.title}」（未探索半透明）`
                : '点击大陆任意位置，选择已录入的章节安放为城市'
              : interactionMode === 'plant_wonder'
                ? '点击大陆任意位置选址安放项目奇观（并自定义名称）'
                : '点击迷雾边缘选址插下观测灯塔（并自定义名称）'}
          </span>
          <label className="flex shrink-0 items-center gap-2 whitespace-nowrap border-l border-[#F4EFE6]/15 pl-3 text-[11px] text-[#F4EFE6]/75">
            <span className="shrink-0 whitespace-nowrap">视野半径 {beaconDraftRadius}</span>
            <input
              type="range"
              min={130}
              max={270}
              step={10}
              value={beaconDraftRadius}
              onChange={(e) => setBeaconDraftRadius(Number(e.target.value))}
              className="h-1.5 w-20 accent-[#38BDF8]"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              setInteractionMode('explore');
              clearPendingChapterToPlace();
            }}
            className="shrink-0 rounded-full p-1 text-[#F4EFE6]/60 hover:bg-[#F4EFE6]/10 hover:text-white"
            title="退出选址"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isLinking && !pendingObelisk && (
        <div className="pointer-events-auto fixed left-1/2 top-24 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-[#38BDF8]/45 bg-[#0B0F19]/92 px-4 py-2 text-xs text-[#F4EFE6] backdrop-blur-xl shadow-2xl">
          <Link2 className="h-4 w-4 text-[#38BDF8]" />
          <span>点击当前大陆另一座灯塔或城邦，建立双生传送石碑连线</span>
          <button
            type="button"
            onClick={() => cancelObeliskLink()}
            className="rounded-full p-1 text-[#F4EFE6]/60 hover:bg-[#F4EFE6]/10 hover:text-white"
            title="取消连线"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 插下新观测灯塔 / 安放项目奇观对话框（支持键盘友好顶部对齐与回车确认） */}
      {pendingNode &&
        (pendingNode.mode === 'plant_beacon' || pendingNode.mode === 'plant_wonder') && (() => {
          const isWonder = pendingNode.mode === 'plant_wonder';
          return (
            <div className="pointer-events-auto fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-14 backdrop-blur-xs sm:items-center sm:pt-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleConfirmPlantNode(true);
                }}
                className={`w-full max-w-sm rounded-2xl border bg-[#0E1525]/96 p-4 text-xs text-[#F4EFE6] shadow-2xl ${
                  isWonder ? 'border-purple-400/40' : 'border-[#38BDF8]/35'
                }`}
              >
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#F4EFE6]">
                    {isWonder ? (
                      <Crown className="h-4 w-4 text-purple-300" />
                    ) : (
                      <Compass className="h-4 w-4 text-[#38BDF8]" />
                    )}
                    {isWonder ? '安放项目奇观' : '设立观测灯塔'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setPendingNode(null)}
                    className="rounded p-1 text-[#F4EFE6]/55 hover:bg-[#F4EFE6]/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-[#F4EFE6]/60">
                  大陆坐标 ({pendingNode.x}, {pendingNode.y}) · 迷雾驱散半径{' '}
                  {isWonder ? Math.max(beaconDraftRadius, 220) : beaconDraftRadius}
                </p>

                <label className="mt-3 block">
                  <span className="mb-1 block text-[11px] font-medium text-[#F4EFE6]/75">
                    {isWonder ? '奇观名称' : '灯塔名称'}
                  </span>
                  <input
                    value={nodeTitle}
                    onChange={(e) => setNodeTitle(e.target.value)}
                    autoFocus
                    placeholder={
                      isWonder
                        ? '输入奇观名称（例如：自制编译器核心 / 毕业设计里程碑）'
                        : '输入灯塔名称（例如：进程切换如何保存内核栈？）'
                    }
                    className={`w-full rounded-xl border border-[#F4EFE6]/18 bg-[#070B16] px-3 py-2 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:outline-none ${
                      isWonder ? 'focus:border-purple-400/70' : 'focus:border-[#38BDF8]/65'
                    }`}
                  />
                </label>

                <label className="mt-2.5 block">
                  <span className="mb-1 block text-[11px] font-medium text-[#F4EFE6]/65">
                    补充说明（可选，创建后也可在右侧记录板随时修改）
                  </span>
                  <input
                    value={nodeDesc}
                    onChange={(e) => setNodeDesc(e.target.value)}
                    placeholder={
                      isWonder
                        ? '记录这座项目奇观的阶段目标或核心产出...'
                        : '记录你想厘清的关键概念或参考资料...'
                    }
                    className={`w-full rounded-xl border border-[#F4EFE6]/14 bg-[#070B16] px-3 py-2 text-[11.5px] text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:outline-none ${
                      isWonder ? 'focus:border-purple-400/60' : 'focus:border-[#38BDF8]/60'
                    }`}
                  />
                </label>

                <div className="mt-3.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => handleConfirmPlantNode(false)}
                    className="rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/8 px-3 py-1.5 font-medium text-[#F4EFE6]/85 hover:bg-[#F4EFE6]/14"
                  >
                    {isWonder ? '安放待建' : '插下待探索'}
                  </button>
                  <button
                    type="submit"
                    className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-semibold ring-1 ${
                      isWonder
                        ? 'bg-purple-500/30 text-purple-100 ring-purple-400/55 hover:bg-purple-500/40'
                        : 'bg-[#38BDF8]/25 text-[#E0F2FE] ring-[#38BDF8]/50 hover:bg-[#38BDF8]/35'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    立即点亮驱散迷雾
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

      {/* 选择已在「设置」中录入的课程章节安放为未探索半透明城市 */}
      {pendingNode && pendingNode.mode === 'plant_city' && (
        <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#F59E0B]/35 bg-[#0E1525]/96 p-4 text-xs text-[#F4EFE6] shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#FEF3C7]">
                <Castle className="h-4 w-4 text-[#F59E0B]" />
                选择章节安放为城邦
              </h3>
              <button
                type="button"
                onClick={() => setPendingNode(null)}
                className="rounded p-1 text-[#F4EFE6]/55 hover:bg-[#F4EFE6]/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#F4EFE6]/60">
              坐标 ({pendingNode.x}, {pendingNode.y}) · 新安放城市默认为「未探索」，透过战争迷雾呈半透明显示；点击即可查看赏金作业并开启专注。
            </p>

            <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-1">
              {pickerContinentChapters.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#F4EFE6]/16 bg-[#070B16]/70 p-4 text-center text-[11px] text-[#F4EFE6]/60">
                  当前科目大陆尚未录入课程章节。请先在「设置」中录入章节与作业赏金。
                </div>
              ) : (
                pickerContinentChapters.map((ch) => {
                  const isSelected = ch.id === selectedChapterId;
                  const bountyCount = bounties.filter(
                    (b) =>
                      !b.isDeleted &&
                      (b.chapterId === ch.id ||
                        (Boolean(ch.placedNodeId) && b.cityNodeId === ch.placedNodeId)),
                  ).length;

                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setSelectedChapterId(ch.id)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                        isSelected
                          ? 'border-[#F59E0B]/60 bg-[#F59E0B]/16 text-[#FEF3C7]'
                          : 'border-[#F4EFE6]/12 bg-[#070B16]/75 text-[#F4EFE6]/85 hover:border-[#F4EFE6]/25'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-xs font-semibold">{ch.title}</div>
                        <div className="mt-0.5 text-[10px] text-[#F4EFE6]/55">
                          {bountyCount} 项赏金作业
                          {ch.description ? ` · ${ch.description}` : ''}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          ch.placedNodeId
                            ? 'bg-emerald-500/18 text-emerald-300'
                            : 'bg-[#F59E0B]/20 text-[#FCD34D]'
                        }`}
                      >
                        {ch.placedNodeId ? '已安放(可移动)' : '待安放'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[#F4EFE6]/10 pt-3">
              <button
                type="button"
                onClick={() => {
                  setPendingNode(null);
                  setInteractionMode('explore');
                  setSettingsOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/16 bg-[#F4EFE6]/6 px-2.5 py-1.5 text-[11px] text-[#F4EFE6]/80 transition hover:bg-[#F4EFE6]/12 hover:text-white"
              >
                <Settings className="h-3.5 w-3.5 text-[#38BDF8]" />
                去设置录入新章节
              </button>

              <button
                type="button"
                disabled={!selectedChapterId}
                onClick={handleConfirmPlaceChapterCity}
                className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B]/25 px-3.5 py-1.5 font-semibold text-[#FEF3C7] ring-1 ring-[#F59E0B]/50 transition hover:bg-[#F59E0B]/38 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <MapPin className="h-3.5 w-3.5" />
                安放至此处（未探索）
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 建立双生传送石碑对话框 */}
      {pendingObelisk && (
        <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmObelisk}
            className="w-full max-w-sm rounded-2xl border border-[#38BDF8]/35 bg-[#0E1525]/96 p-4 text-xs text-[#F4EFE6] shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <Link2 className="h-4 w-4 text-[#38BDF8]" />
                铸造双生传送石碑
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPendingObelisk(null);
                  cancelObeliskLink();
                }}
                className="rounded p-1 text-[#F4EFE6]/55 hover:bg-[#F4EFE6]/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-2 rounded-xl border border-[#38BDF8]/20 bg-[#38BDF8]/8 px-3 py-2 text-[11px] text-[#BAE6FD]">
              {pendingObelisk.source.title} ⇄ {pendingObelisk.target.title}
            </div>

            <textarea
              rows={3}
              value={obeliskNote}
              onChange={(e) => setObeliskNote(e.target.value)}
              autoFocus
              placeholder="写下这两个知识点之间的底层联系（将镌刻在双生石碑上）..."
              className="mt-3 w-full resize-none rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-[#F4EFE6] placeholder:text-[#F4EFE6]/35 focus:border-[#38BDF8]/60 focus:outline-none"
            />

            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingObelisk(null);
                  cancelObeliskLink();
                }}
                className="rounded-lg px-3 py-1.5 text-[#F4EFE6]/65 hover:bg-[#F4EFE6]/8"
              >
                取消
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-[#38BDF8]/25 px-3.5 py-1.5 font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/50 hover:bg-[#38BDF8]/35"
              >
                <Link2 className="h-3.5 w-3.5" />
                点亮星光连线
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 大陆遗迹宝箱提示条（顿悟碎片不足或发掘稀有宝箱时显示） */}
      {ruinFeedback && (
        <div className="pointer-events-auto fixed left-1/2 top-16 z-40 max-w-[92vw] -translate-x-1/2 rounded-full border border-[#C084FC]/45 bg-[#120E24]/92 px-4 py-2 text-center text-xs font-medium text-[#F3E8FF] shadow-[0_10px_34px_rgba(0,0,0,0.65)] backdrop-blur-md">
          {ruinFeedback}
        </div>
      )}

      {/* 古老遗迹宝箱开箱弹窗 */}
      {latestRuinLoot && (
        <div
          className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#040710]/72 p-4 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              clearRuinLootModal();
            }
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#F59E0B]/45 bg-gradient-to-b from-[#171E32] to-[#0B101E] p-5 text-center text-[#F4EFE6] shadow-[0_24px_70px_rgba(0,0,0,0.82)]">
            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-2xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 shadow-[0_0_32px_rgba(245,158,11,0.22)]">
              <img
                src="/assets/sprites/ruin-chest.png"
                alt="古老遗迹宝箱"
                className="h-20 w-20 object-contain drop-shadow-[0_6px_16px_rgba(245,158,11,0.45)]"
              />
            </div>

            <div className="mt-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#FCD34D]">
              古老遗迹已开启 · {latestRuinLoot.ruinTitle} · 已消耗 1 枚顿悟碎片
            </div>
            <h3 className="mt-1 flex items-center justify-center gap-1.5 text-base font-bold text-[#FEF3C7]">
              <Gift className="h-4 w-4 text-[#F59E0B]" />
              {latestRuinLoot.relicName}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#F4EFE6]/72">
              {latestRuinLoot.relicLore}
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-[#F4EFE6]/12 bg-[#070B16]/75 p-3">
              <div>
                <div className="text-[10px] text-[#7DD3FC]">以太结晶</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#E0F2FE]">
                  +{latestRuinLoot.earnedAether}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#FCD34D]">灵感星尘</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#FEF3C7]">
                  +{latestRuinLoot.earnedStardust}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#CBD5E1]">黑曜石</div>
                <div className="mt-0.5 font-mono text-sm font-bold text-[#F1F5F9]">
                  +{latestRuinLoot.earnedObsidian}
                </div>
              </div>
            </div>

            {latestRuinLoot.unlockedBlueprintName && (
              <div className="mt-3 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-2 text-[11px] font-medium text-[#BAE6FD]">
                <Sparkles className="mr-1 inline h-3.5 w-3.5 text-[#38BDF8]" />
                意外发掘母港稀有蓝图：「{latestRuinLoot.unlockedBlueprintName}」
              </div>
            )}

            <button
              type="button"
              onClick={() => clearRuinLootModal()}
              className="mt-4 w-full rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] py-2 text-xs font-bold text-[#1A1205] shadow-md transition hover:brightness-110"
            >
              收入行囊
            </button>
          </div>
        </div>
      )}
    </>
  );
}
