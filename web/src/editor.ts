/**
 * The board's editor: its pages, the cards and thread headers on them as shapes, the selection, the text block being
 * edited, the tool and the camera, held in signals so every card and bar redraws when one changes. React Flow draws the
 * shapes (Board.tsx) and camera.ts moves the camera; this file is the one place that knows where everything is.
 *
 * Ids and the camera keep the conventions the app and the end-to-end check were written against: a page id is
 * `page:<id>`, a shape id `shape:<page>__<card>`, and the camera {x, y, z} puts page point p at screen (p + camera) * z.
 * Each page keeps its own camera.
 */
import { atom, computed, react, transact } from "@tldraw/state";
import { MAX_ZOOM, MIN_ZOOM } from "./fit";

export { MAX_ZOOM, MIN_ZOOM };

export type PageId = `page:${string}`;
export type ShapeId = `shape:${string}`;

export const CARD = "card";
export const THREAD = "thread";

export interface CardShape {
  id: ShapeId;
  type: typeof CARD;
  x: number;
  y: number;
  props: { w: number; h: number; page: string; card: string; section?: boolean };
}

export interface ThreadShape {
  id: ShapeId;
  type: typeof THREAD;
  x: number;
  y: number;
  props: { w: number; h: number; page: string; thread: string; title: string };
}

export type Shape = CardShape | ThreadShape;

export interface ShapePatch {
  id: ShapeId;
  x?: number;
  y?: number;
  props?: Partial<CardShape["props"]> & Partial<ThreadShape["props"]>;
}

export interface Camera {
  x: number;
  y: number;
  z: number;
}

export interface CameraMove {
  immediate?: boolean;
  animation?: { duration: number };
}

export type Interaction = "idle" | "translating" | "resizing";
export type BoardTool = "select" | "hand";

/** What React Flow lends the editor to move its viewport, `{x, y, zoom}` being the screen offset and the scale. */
export interface Viewport {
  setViewport(viewport: { x: number; y: number; zoom: number }, options?: { duration?: number }): unknown;
  getViewport(): { x: number; y: number; zoom: number };
}

const ZOOM_STEPS = [0.1, 0.25, 0.5, 1, 2, 4, 8];
/** How long (ms) after the camera's last change it counts as still moving. */
const TOUCHED_FOR = 64;
/** How long (ms) the camera must be still, and no pan held, before it counts as at rest and the work that waits for that may start (quiet.ts): longer than the gap between two notches of a mouse wheel or two strokes of a pan, so one gesture is one move. */
const REST_AFTER = 260;
/** The margin (screen px) zoomToBounds leaves around what it fits when given none, tldraw's. */
const DEFAULT_INSET = 256;

export class Box {
  constructor(
    public x: number,
    public y: number,
    public w: number,
    public h: number,
  ) {}
  get minX() {
    return this.x;
  }
  get minY() {
    return this.y;
  }
  get maxX() {
    return this.x + this.w;
  }
  get maxY() {
    return this.y + this.h;
  }
  get midX() {
    return this.x + this.w / 2;
  }
  get midY() {
    return this.y + this.h / 2;
  }
  get center() {
    return { x: this.midX, y: this.midY };
  }
  contains(point: { x: number; y: number }) {
    return point.x >= this.minX && point.x <= this.maxX && point.y >= this.minY && point.y <= this.maxY;
  }
  static union(boxes: Box[]): Box | null {
    if (!boxes.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const box of boxes) {
      minX = Math.min(minX, box.minX);
      minY = Math.min(minY, box.minY);
      maxX = Math.max(maxX, box.maxX);
      maxY = Math.max(maxY, box.maxY);
    }
    return new Box(minX, minY, maxX - minX, maxY - minY);
  }
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
export const boxOf = (shape: Shape) => new Box(shape.x, shape.y, shape.props.w, shape.props.h);
export const pageOfShape = (shape: Shape) => `page:${shape.props.page}` as PageId;

export class Editor {
  readonly pages = atom<{ id: PageId; name: string }[]>("pages", []);
  readonly currentPage = atom<PageId>("current page", "page:" as PageId);
  readonly shapes = atom<Record<ShapeId, Shape>>("shapes", {});
  readonly selected = atom<ShapeId[]>("selected", []);
  readonly editing = atom<ShapeId | null>("editing", null);
  readonly tool = atom<BoardTool>("tool", "select");
  readonly interaction = atom<Interaction>("interaction", "idle");
  readonly instance = atom<{ isReadonly: boolean }>("instance", { isReadonly: false });
  readonly camera = atom<Camera>("camera", { x: 0, y: 0, z: 1 });
  readonly cameraState = atom<"idle" | "moving">("camera state", "idle");
  /** Whether a hand moved the camera within the last TOUCHED_FOR ms or holds a pan: nothing on the board is hit-tested then. A camera the app places (a page opened, a fit) leaves the cards open to a click at once. */
  readonly cameraTouched = atom<boolean>("camera touched", false);
  /** When the camera last moved (performance.now()). */
  movedAt = -Infinity;
  /** The canvas element's box on the screen, in client px. */
  readonly screen = atom<Box>("screen", new Box(0, 0, innerWidth, innerHeight));
  /** The pointer's last place on the screen, in client px. */
  readonly pointerScreen = atom<{ x: number; y: number }>("pointer", { x: 0, y: 0 });

  private readonly cameras = new Map<PageId, Camera>();
  private viewport: Viewport | null = null;
  private container: HTMLElement | null = null;
  private movingTimer: ReturnType<typeof setTimeout> | undefined;
  private touchedTimer: ReturnType<typeof setTimeout> | undefined;
  private held = false;
  private flight = 0;
  private readonly selectionHandlers: ((before: ShapeId[], after: ShapeId[]) => void)[] = [];

  /** The shapes of the page in view, sections first (larger before smaller, so a nested section draws over the one holding it) so every other card draws over them. */
  readonly pageShapes = computed("page shapes", () => {
    const page = this.currentPage.get().slice("page:".length);
    const sections: Shape[] = [];
    const rest: Shape[] = [];
    for (const shape of Object.values(this.shapes.get())) {
      if (shape.props.page !== page) continue;
      if (shape.type === CARD && shape.props.section) sections.push(shape);
      else rest.push(shape);
    }
    sections.sort((a, b) => b.props.w * b.props.h - a.props.w * a.props.h);
    return [...sections, ...rest];
  });

  /** The canvas element, whose box on the screen is the viewport's. */
  attachContainer(container: HTMLElement): () => void {
    this.container = container;
    const measure = () => {
      const rect = container.getBoundingClientRect();
      this.screen.set(new Box(rect.left, rect.top, rect.width, rect.height));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      this.container = null;
    };
  }

  /** React Flow's viewport, kept at the camera only while the camera rests (camera.ts moves the board itself), so React Flow's sums for a drag or a resize start from where the board is. */
  attachViewport(viewport: Viewport): () => void {
    this.viewport = viewport;
    this.syncViewport();
    const stop = react("keep React Flow at the resting camera", () => {
      if (this.cameraState.get() === "idle") this.syncViewport();
    });
    return () => {
      stop();
      this.viewport = null;
    };
  }

  /** Tell React Flow where the camera is, if it does not know yet: when the camera rests, and before a press. */
  syncViewport(): void {
    const viewport = this.viewport;
    if (!viewport) return;
    const { x, y, z } = this.camera.get();
    const known = viewport.getViewport();
    if (known.x === x * z && known.y === y * z && known.zoom === z) return;
    viewport.setViewport({ x: x * z, y: y * z, zoom: z }, { duration: 0 });
  }

  getContainer(): HTMLElement {
    return this.container ?? document.body;
  }

  /** React Flow's viewport moved by itself (never by a gesture, which camera.ts takes): `[x, y, zoom]`. The camera's own sync coming back, equal but for rounding, is not a move. */
  followViewport([x, y, zoom]: [number, number, number]): void {
    const now = this.camera.get();
    const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    if (same(now.x * now.z, x) && same(now.y * now.z, y) && same(now.z, zoom)) return;
    this.noteCamera({ x: x / zoom, y: y / zoom, z: zoom });
  }

  private noteCamera(camera: Camera): void {
    const now = this.camera.get();
    if (now.x === camera.x && now.y === camera.y && now.z === camera.z) return;
    this.camera.set(camera);
    this.cameras.set(this.currentPage.get(), camera);
    this.cameraState.set("moving");
    this.restSoon();
  }

  /** A gesture moves the camera now. */
  touchCamera(): void {
    this.cameraTouched.set(true);
    clearTimeout(this.touchedTimer);
    if (!this.held) this.touchedTimer = setTimeout(() => this.cameraTouched.set(false), TOUCHED_FOR);
  }

  /** Start the wait for the camera's rest over; while a pan is held there is no rest. */
  private restSoon(): void {
    this.movedAt = performance.now();
    clearTimeout(this.movingTimer);
    if (this.held) return;
    this.movingTimer = setTimeout(() => this.cameraState.set("idle"), REST_AFTER);
  }

  /** A pan by a held button begins (`true`) or ends: a hand that pauses with the button down is still moving the board. */
  holdCamera(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    this.touchCamera();
    if (this.cameraState.get() === "moving") this.restSoon();
  }

  /** Move the camera at once, or fly it there over `duration` ms: the zoom eases on a log scale and the point at the middle of the screen moves in a straight line. */
  private applyCamera(camera: Camera, duration: number): void {
    cancelAnimationFrame(this.flight);
    if (!duration) return this.noteCamera(camera);
    const from = this.camera.get();
    const { w, h } = this.screen.get();
    const middleOf = ({ x, y, z }: Camera) => ({ x: w / 2 / z - x, y: h / 2 / z - y });
    const start = middleOf(from);
    const end = middleOf(camera);
    const started = performance.now();
    const fly = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const z = from.z * (camera.z / from.z) ** k;
      const middle = { x: start.x + (end.x - start.x) * k, y: start.y + (end.y - start.y) * k };
      this.noteCamera(t < 1 ? { x: w / 2 / z - middle.x, y: h / 2 / z - middle.y, z } : camera);
      if (t < 1) this.flight = requestAnimationFrame(fly);
    };
    this.flight = requestAnimationFrame(fly);
  }

  // pages

  getPages() {
    return this.pages.get();
  }

  getPage(id: PageId) {
    return this.pages.get().find((page) => page.id === id);
  }

  getCurrentPageId(): PageId {
    return this.currentPage.get();
  }

  setCurrentPage(id: PageId): void {
    if (id === this.currentPage.get()) return;
    transact(() => {
      this.currentPage.set(id);
      this.selected.set([]);
      this.editing.set(null);
    });
    this.applyCamera(this.cameras.get(id) ?? { x: 0, y: 0, z: 1 }, 0);
  }

  // shapes

  getShape<T extends Shape = Shape>(id: ShapeId | string): T | undefined {
    return this.shapes.get()[id as ShapeId] as T | undefined;
  }

  getShapePageBounds(id: ShapeId | string): Box | undefined {
    const shape = this.getShape(id);
    return shape ? boxOf(shape) : undefined;
  }

  getCurrentPageBounds(): Box | undefined {
    return Box.union(this.pageShapes.get().map(boxOf)) ?? undefined;
  }

  getPageShapeIds(page: PageId): ShapeId[] {
    return Object.values(this.shapes.get())
      .filter((shape) => pageOfShape(shape) === page)
      .map((shape) => shape.id);
  }

  /** Put shapes in as they are given, new or changed, and take out the ones listed in `gone`. */
  putShapes(put: Shape[], gone: ShapeId[] = []): void {
    if (!put.length && !gone.length) return;
    const next = { ...this.shapes.get() };
    for (const shape of put) next[shape.id] = shape;
    for (const id of gone) delete next[id];
    transact(() => {
      this.shapes.set(next);
      if (gone.length) this.setSelectedShapes(this.selected.get().filter((id) => next[id]));
    });
  }

  updateShapes(patches: ShapePatch[]): void {
    const all = this.shapes.get();
    const changed: Shape[] = [];
    for (const patch of patches) {
      const shape = all[patch.id];
      if (!shape) continue;
      changed.push({ ...shape, x: patch.x ?? shape.x, y: patch.y ?? shape.y, props: { ...shape.props, ...patch.props } } as Shape);
    }
    this.putShapes(changed);
  }

  updateShape(patch: ShapePatch): void {
    this.updateShapes([patch]);
  }

  /** The topmost card of the page in view under a page point. */
  getShapeAtPoint(point: { x: number; y: number }): Shape | undefined {
    const shapes = this.pageShapes.get();
    for (let i = shapes.length - 1; i >= 0; i--) if (boxOf(shapes[i]!).contains(point)) return shapes[i];
    return undefined;
  }

  // selection and editing

  getSelectedShapeIds(): ShapeId[] {
    return this.selected.get();
  }

  getSelectedShapes(): Shape[] {
    const shapes: Shape[] = [];
    for (const id of this.selected.get()) {
      const shape = this.getShape(id);
      if (shape) shapes.push(shape);
    }
    return shapes;
  }

  setSelectedShapes(ids: ShapeId[]): void {
    const before = this.selected.get();
    if (sameIds(before, ids)) return;
    this.selected.set(ids);
    for (const handler of this.selectionHandlers) handler(before, ids);
  }

  select(...ids: ShapeId[]): void {
    this.setSelectedShapes(ids);
  }

  selectNone(): void {
    this.setSelectedShapes([]);
  }

  /** Run after every change of the selection; returns the call that stops it. */
  onSelectionChange(handler: (before: ShapeId[], after: ShapeId[]) => void): () => void {
    this.selectionHandlers.push(handler);
    return () => this.selectionHandlers.splice(this.selectionHandlers.indexOf(handler), 1);
  }

  getEditingShapeId(): ShapeId | null {
    return this.editing.get();
  }

  setEditingShape(id: ShapeId | null): void {
    this.editing.set(id);
  }

  // tools and states

  setCurrentTool(tool: BoardTool): void {
    this.tool.set(tool);
  }

  getInstanceState() {
    return this.instance.get();
  }

  updateInstanceState(patch: Partial<{ isReadonly: boolean }>): void {
    this.instance.set({ ...this.instance.get(), ...patch });
  }

  getCameraState(): "idle" | "moving" {
    return this.cameraState.get();
  }

  /** tldraw's state paths the app asks about: `select.translating` while cards are dragged, `select.resizing` while one is resized. */
  isIn(path: string): boolean {
    const now = this.interaction.get();
    return (path === "select.translating" && now === "translating") || (path === "select.resizing" && now === "resizing");
  }

  isInAny(...paths: string[]): boolean {
    return paths.some((path) => this.isIn(path));
  }

  // the camera

  getCamera(): Camera {
    return this.camera.get();
  }

  getZoomLevel(): number {
    return this.camera.get().z;
  }

  setCamera(camera: Camera, move: CameraMove = {}): void {
    this.applyCamera({ x: camera.x, y: camera.y, z: clampZoom(camera.z) }, move.immediate ? 0 : (move.animation?.duration ?? 0));
  }

  getViewportScreenBounds(): Box {
    const screen = this.screen.get();
    return new Box(0, 0, screen.w, screen.h);
  }

  getViewportPageBounds(): Box {
    const { x, y, z } = this.camera.get();
    const screen = this.screen.get();
    return new Box(-x, -y, screen.w / z, screen.h / z);
  }

  screenToPage(point: { x: number; y: number }): { x: number; y: number } {
    const { x, y, z } = this.camera.get();
    const screen = this.screen.get();
    return { x: (point.x - screen.x) / z - x, y: (point.y - screen.y) / z - y };
  }

  pageToViewport(point: { x: number; y: number }): { x: number; y: number } {
    const { x, y, z } = this.camera.get();
    return { x: (point.x + x) * z, y: (point.y + y) * z };
  }

  pageToScreen(point: { x: number; y: number }): { x: number; y: number } {
    const screen = this.screen.get();
    const at = this.pageToViewport(point);
    return { x: at.x + screen.x, y: at.y + screen.y };
  }

  /** Where the pointer is on the page now. */
  getPointerPagePoint(): { x: number; y: number } {
    return this.screenToPage(this.pointerScreen.get());
  }

  centerOnPoint(point: { x: number; y: number }, move?: CameraMove): void {
    const { z } = this.camera.get();
    const screen = this.screen.get();
    this.setCamera({ x: screen.w / 2 / z - point.x, y: screen.h / 2 / z - point.y, z }, move);
  }

  zoomToBounds(bounds: Box, options: CameraMove & { inset?: number; targetZoom?: number } = {}): void {
    const screen = this.screen.get();
    const inset = options.inset ?? Math.min(DEFAULT_INSET, screen.w * 0.28);
    let z = Math.min((screen.w - inset * 2) / Math.max(1, bounds.w), (screen.h - inset * 2) / Math.max(1, bounds.h));
    if (!(z > 0)) z = MIN_ZOOM;
    if (options.targetZoom !== undefined) z = Math.min(options.targetZoom, z);
    z = clampZoom(z);
    this.setCamera({ x: -bounds.x + (screen.w / z - bounds.w) / 2, y: -bounds.y + (screen.h / z - bounds.h) / 2, z }, options);
  }

  /** Zoom to `z` keeping the middle of the screen where it is. */
  private zoomTo(z: number, move?: CameraMove): void {
    const camera = this.camera.get();
    const screen = this.screen.get();
    const next = clampZoom(z);
    const cx = screen.w / 2;
    const cy = screen.h / 2;
    this.setCamera({ x: cx / next - (cx / camera.z - camera.x), y: cy / next - (cy / camera.z - camera.y), z: next }, move);
  }

  zoomIn(_point?: unknown, move?: CameraMove): void {
    const z = this.camera.get().z;
    this.zoomTo(ZOOM_STEPS.find((step) => step > z + 1e-6) ?? MAX_ZOOM, move);
  }

  zoomOut(_point?: unknown, move?: CameraMove): void {
    const z = this.camera.get().z;
    this.zoomTo([...ZOOM_STEPS].reverse().find((step) => step < z - 1e-6) ?? MIN_ZOOM, move);
  }

  resetZoom(_point?: unknown, move?: CameraMove): void {
    this.zoomTo(1, move);
  }
}

/** The one editor of this page. */
export const editor = new Editor();

export const useEditor = () => editor;
