import type { Container } from 'pixi.js';

export interface CameraBounds {
  readonly minZoom: number;
  readonly maxZoom: number;
}

export interface FlyToOptions {
  readonly zoom?: number;
  readonly durationSec?: number;
  /** 双生石碑空间跃迁时开启“先拉远再俯冲”的抛物线缩放弧线 */
  readonly isObeliskLeap?: boolean;
}

interface ActiveFlyAnimation {
  readonly startX: number;
  readonly startY: number;
  readonly startZoom: number;
  readonly endX: number;
  readonly endY: number;
  readonly endZoom: number;
  readonly durationSec: number;
  readonly isObeliskLeap: boolean;
  elapsedSec: number;
}

interface TrackedPointer {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * 统一跨端相机控制器：
 * - 桌面端：鼠标左键拖拽平移 + 以鼠标指针为锚点的无级滚轮缩放
 * - 移动端：单指拖拽平移 + 双指捏合无级缩放（以双指中点为锚点）
 * - 镜头飞跃：平滑三次贝塞尔缓动 `flyTo(worldX, worldY)`，支持双生石碑跃迁弧线
 */
export class CameraController {
  private readonly host: HTMLElement;
  private readonly worldContainer: Container;
  private readonly bounds: CameraBounds;

  private x = 0;
  private y = 0;
  private zoom = 1;

  private activePointers = new Map<number, TrackedPointer>();
  private lastPanX = 0;
  private lastPanY = 0;
  private lastPinchDist = 0;
  private lastPinchMidX = 0;
  private lastPinchMidY = 0;

  private dragStartClientX = 0;
  private dragStartClientY = 0;
  private movedBeyondClickThreshold = false;

  private isBoxSelecting = false;
  private boxPointerId: number | null = null;
  private boxStartWorldX = 0;
  private boxStartWorldY = 0;

  private flyAnim: ActiveFlyAnimation | null = null;

  private readonly onPointerDownBound: (ev: PointerEvent) => void;
  private readonly onPointerMoveBound: (ev: PointerEvent) => void;
  private readonly onPointerUpBound: (ev: PointerEvent) => void;
  private readonly onWheelBound: (ev: WheelEvent) => void;
  private readonly onContextMenuBound: (ev: MouseEvent) => void;

  public onWorldTap?: (worldX: number, worldY: number) => void;
  public onWorldHover?: (worldX: number, worldY: number) => void;
  public onWorldRightClick?: (worldX: number, worldY: number) => void;
  public shouldSuppressContextMenu?: () => boolean;
  public shouldStartBoxSelect?: (ev: PointerEvent) => boolean;
  public onBoxSelectMove?: (
    startWorldX: number,
    startWorldY: number,
    currWorldX: number,
    currWorldY: number,
  ) => void;
  public onBoxSelectEnd?: (
    startWorldX: number,
    startWorldY: number,
    endWorldX: number,
    endWorldY: number,
    didDrag: boolean,
  ) => void;
  public onBoxSelectCancel?: () => void;

  constructor(
    host: HTMLElement,
    worldContainer: Container,
    bounds: CameraBounds = { minZoom: 0.45, maxZoom: 2.35 },
  ) {
    this.host = host;
    this.worldContainer = worldContainer;
    this.bounds = bounds;

    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextMenuBound = this.handleContextMenu.bind(this);
  }

  public attach(): void {
    this.host.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    this.host.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.host.addEventListener('contextmenu', this.onContextMenuBound);
  }

  public detach(): void {
    this.host.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.host.removeEventListener('wheel', this.onWheelBound);
    this.host.removeEventListener('contextmenu', this.onContextMenuBound);
    this.activePointers.clear();
  }

  public getZoom(): number {
    return this.zoom;
  }

  public setImmediateCenter(worldX: number, worldY: number, zoom: number): void {
    const rect = this.host.getBoundingClientRect();
    const viewW = rect.width || window.innerWidth;
    const viewH = rect.height || window.innerHeight;
    this.zoom = clamp(zoom, this.bounds.minZoom, this.bounds.maxZoom);
    this.x = viewW * 0.5 - worldX * this.zoom;
    this.y = viewH * 0.5 - worldY * this.zoom;
    this.flyAnim = null;
    this.applyTransform();
  }

  /** 将屏幕坐标转换为世界坐标系 */
  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.host.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.x) / this.zoom,
      y: (sy - this.y) / this.zoom,
    };
  }

  /** 获取当前视口覆盖的世界坐标系矩形范围（供无边界大陆动态地形流式分块加载） */
  public getVisibleWorldBounds(): {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
  } {
    const rect = this.host.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const topLeft = this.screenToWorld(rect.left, rect.top);
    const bottomRight = this.screenToWorld(rect.left + w, rect.top + h);
    return {
      minX: Math.min(topLeft.x, bottomRight.x),
      maxX: Math.max(topLeft.x, bottomRight.x),
      minY: Math.min(topLeft.y, bottomRight.y),
      maxY: Math.max(topLeft.y, bottomRight.y),
    };
  }

  /** 启动平滑镜头飞跃（双生传送石碑跃迁 / 视角切换） */
  public flyTo(worldX: number, worldY: number, options: FlyToOptions = {}): void {
    const rect = this.host.getBoundingClientRect();
    const viewW = rect.width || window.innerWidth;
    const viewH = rect.height || window.innerHeight;
    const endZoom = clamp(
      options.zoom ?? Math.max(this.zoom, 1.18),
      this.bounds.minZoom,
      this.bounds.maxZoom,
    );

    this.flyAnim = {
      startX: this.x,
      startY: this.y,
      startZoom: this.zoom,
      endX: viewW * 0.5 - worldX * endZoom,
      endY: viewH * 0.5 - worldY * endZoom,
      endZoom,
      durationSec: options.durationSec ?? (options.isObeliskLeap ? 1.05 : 0.72),
      isObeliskLeap: options.isObeliskLeap ?? false,
      elapsedSec: 0,
    };
  }

  public update(dtSec: number): void {
    if (!this.flyAnim) {
      return;
    }
    const anim = this.flyAnim;
    anim.elapsedSec += dtSec;
    const rawT = clamp(anim.elapsedSec / Math.max(anim.durationSec, 0.01), 0, 1);
    const t = easeInOutCubic(rawT);

    // 基础平移与缩放插值
    const baseX = anim.startX + (anim.endX - anim.startX) * t;
    const baseY = anim.startY + (anim.endY - anim.startY) * t;
    let nextZoom = anim.startZoom + (anim.endZoom - anim.startZoom) * t;

    // 双生石碑空间跃迁时叠加轻微抛物线拉远弧线，增强空间飞跃临场感
    if (anim.isObeliskLeap) {
      const arcDip = Math.sin(rawT * Math.PI) * 0.22;
      nextZoom = clamp(nextZoom - arcDip, this.bounds.minZoom, this.bounds.maxZoom);
      const rect = this.host.getBoundingClientRect();
      const cx = (rect.width || window.innerWidth) * 0.5;
      const cy = (rect.height || window.innerHeight) * 0.5;
      const zoomRatio = nextZoom / (anim.startZoom + (anim.endZoom - anim.startZoom) * t);
      this.x = cx - (cx - baseX) * zoomRatio;
      this.y = cy - (cy - baseY) * zoomRatio;
    } else {
      this.x = baseX;
      this.y = baseY;
    }

    this.zoom = nextZoom;
    this.applyTransform();

    if (rawT >= 1) {
      this.x = anim.endX;
      this.y = anim.endY;
      this.zoom = anim.endZoom;
      this.applyTransform();
      this.flyAnim = null;
    }
  }

  private applyTransform(): void {
    this.worldContainer.position.set(this.x, this.y);
    this.worldContainer.scale.set(this.zoom);
  }

  private handleContextMenu(ev: MouseEvent): void {
    if (this.shouldSuppressContextMenu?.()) {
      ev.preventDefault();
    }
  }

  private handlePointerDown(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse' && ev.button === 2) {
      const worldPos = this.screenToWorld(ev.clientX, ev.clientY);
      this.onWorldRightClick?.(worldPos.x, worldPos.y);
      return;
    }
    if (ev.pointerType === 'mouse' && ev.button !== 0) {
      return;
    }

    this.flyAnim = null;
    this.activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (this.activePointers.size === 1) {
      this.lastPanX = ev.clientX;
      this.lastPanY = ev.clientY;
      this.dragStartClientX = ev.clientX;
      this.dragStartClientY = ev.clientY;
      this.movedBeyondClickThreshold = false;

      if (this.shouldStartBoxSelect?.(ev)) {
        const startWorld = this.screenToWorld(ev.clientX, ev.clientY);
        this.isBoxSelecting = true;
        this.boxPointerId = ev.pointerId;
        this.boxStartWorldX = startWorld.x;
        this.boxStartWorldY = startWorld.y;
      } else {
        this.isBoxSelecting = false;
        this.boxPointerId = null;
      }
    } else if (this.activePointers.size === 2) {
      if (this.isBoxSelecting) {
        this.isBoxSelecting = false;
        this.boxPointerId = null;
        this.onBoxSelectCancel?.();
      }
      this.movedBeyondClickThreshold = true;
      const [p1, p2] = Array.from(this.activePointers.values());
      if (p1 && p2) {
        this.lastPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        this.lastPinchMidX = (p1.x + p2.x) * 0.5;
        this.lastPinchMidY = (p1.y + p2.y) * 0.5;
      }
    }
  }

  private handlePointerMove(ev: PointerEvent): void {
    // 始终更新悬浮世界坐标，供插灯塔预览圈使用
    if (this.onWorldHover) {
      const worldPos = this.screenToWorld(ev.clientX, ev.clientY);
      this.onWorldHover(worldPos.x, worldPos.y);
    }

    const tracked = this.activePointers.get(ev.pointerId);
    if (!tracked) {
      return;
    }
    tracked.x = ev.clientX;
    tracked.y = ev.clientY;

    if (this.isBoxSelecting && this.boxPointerId === ev.pointerId && this.activePointers.size === 1) {
      if (
        Math.hypot(
          ev.clientX - this.dragStartClientX,
          ev.clientY - this.dragStartClientY,
        ) > 6
      ) {
        this.movedBeyondClickThreshold = true;
      }
      if (this.movedBeyondClickThreshold) {
        const currWorld = this.screenToWorld(ev.clientX, ev.clientY);
        this.onBoxSelectMove?.(
          this.boxStartWorldX,
          this.boxStartWorldY,
          currWorld.x,
          currWorld.y,
        );
      }
      return;
    }

    if (this.activePointers.size === 1) {
      const dx = ev.clientX - this.lastPanX;
      const dy = ev.clientY - this.lastPanY;
      this.lastPanX = ev.clientX;
      this.lastPanY = ev.clientY;

      if (
        Math.hypot(
          ev.clientX - this.dragStartClientX,
          ev.clientY - this.dragStartClientY,
        ) > 6
      ) {
        this.movedBeyondClickThreshold = true;
      }

      if (this.movedBeyondClickThreshold) {
        this.x += dx;
        this.y += dy;
        this.applyTransform();
      }
    } else if (this.activePointers.size >= 2) {
      const [p1, p2] = Array.from(this.activePointers.values());
      if (!p1 || !p2) {
        return;
      }
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;

      // 先响应双指中点平移
      this.x += midX - this.lastPinchMidX;
      this.y += midY - this.lastPinchMidY;

      // 再以双指中点为锚点无级缩放
      if (this.lastPinchDist > 8 && dist > 8) {
        const factor = dist / this.lastPinchDist;
        this.zoomAroundClientPoint(midX, midY, factor);
      }

      this.lastPinchDist = dist;
      this.lastPinchMidX = midX;
      this.lastPinchMidY = midY;
      this.applyTransform();
    }
  }

  private handlePointerUp(ev: PointerEvent): void {
    const wasSinglePointer = this.activePointers.size === 1;
    const hadTracked = this.activePointers.delete(ev.pointerId);

    if (this.isBoxSelecting && this.boxPointerId === ev.pointerId) {
      const didDrag = this.movedBeyondClickThreshold;
      this.isBoxSelecting = false;
      this.boxPointerId = null;
      const worldPos = this.screenToWorld(ev.clientX, ev.clientY);
      this.onBoxSelectEnd?.(
        this.boxStartWorldX,
        this.boxStartWorldY,
        worldPos.x,
        worldPos.y,
        didDrag,
      );
      if (!didDrag && ev.target === this.host.querySelector('canvas')) {
        this.onWorldTap?.(worldPos.x, worldPos.y);
      }
      return;
    }

    if (
      hadTracked &&
      wasSinglePointer &&
      !this.movedBeyondClickThreshold &&
      ev.target === this.host.querySelector('canvas')
    ) {
      const worldPos = this.screenToWorld(ev.clientX, ev.clientY);
      this.onWorldTap?.(worldPos.x, worldPos.y);
    }

    // 双指松开其中一指后，重置剩余单指平移基点避免跳变
    if (this.activePointers.size === 1) {
      const [remaining] = Array.from(this.activePointers.values());
      if (remaining) {
        this.lastPanX = remaining.x;
        this.lastPanY = remaining.y;
      }
    }
  }

  private handleWheel(ev: WheelEvent): void {
    ev.preventDefault();
    this.flyAnim = null;

    // 连续平滑滚轮缩放（兼容触控板捏合与滚轮微步）
    const normalizedDelta = clamp(-ev.deltaY, -180, 180);
    const zoomFactor = Math.exp(normalizedDelta * 0.0014);
    this.zoomAroundClientPoint(ev.clientX, ev.clientY, zoomFactor);
    this.applyTransform();
  }

  private zoomAroundClientPoint(clientX: number, clientY: number, factor: number): void {
    const rect = this.host.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;

    const prevZoom = this.zoom;
    const nextZoom = clamp(prevZoom * factor, this.bounds.minZoom, this.bounds.maxZoom);
    if (nextZoom === prevZoom) {
      return;
    }

    const worldX = (sx - this.x) / prevZoom;
    const worldY = (sy - this.y) / prevZoom;
    this.zoom = nextZoom;
    this.x = sx - worldX * nextZoom;
    this.y = sy - worldY * nextZoom;
  }
}
