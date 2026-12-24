/**
 * The one shape on a canvae canvas, a card, in its kinds: a script's output (HTML, image, table, chart), a text block in
 * Markdown, a control, an embed (a file or a web address: HTML, PDF, image, video, YouTube, a link preview), a button,
 * a section, a paper. The title bar drags a card; the body belongs to its content.
 *
 * The wheel, the pinch and a right-button drag belong to the board: over any card they move and zoom the canvas, also
 * over an HTML frame, whose wheel events are passed up to the canvas and whose right-button drags pan it. A smart card
 * is the exception only where its page keeps a gesture: over a drawing surface in a frame (a canvas: a cavitas viewer,
 * a WebGL plot), inside an element marked data-canvae-gestures="wheel right", or wherever the frame's page prevents the
 * wheel itself, the wheel, the pinch and the right button belong to the card, so rotating, panning and zooming a
 * structure never moves the board. A wheel gesture that began on the board stays the board's while it lasts, even as a
 * smart card slides under the pointer. Clicking into a card hands it the scroll where its content can still scroll (a
 * blue outline shows it) until the pointer leaves the card or Escape is pressed; a gesture the card does not use (Ctrl +
 * scroll over a diagram, a scroll past the end of a list) still reaches the board. Clicks always reach the content, so
 * links and buttons work at once. A frame from another site (YouTube, a PDF viewer) cannot pass its wheel up, so a clear shield lies over it
 * until it is clicked.
 *
 * A card takes the height of its content: the browser measures it and the server stores it and moves the cards below.
 * A card with `fixed` keeps its height; one whose content is cut off says so to the server, for `canvae check`.
 */
import { numberLabel } from "../../src/core/numbers";
import { frameSpacing, sectionDepth, sectionOutsets, sectionParents } from "../../src/core/sections";
import { ChevronDown, Link2, Play, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";
import { useValue } from "@tldraw/state-react";
import type { Grid } from "../../src/core/grid";
import { embedSource, fillValues, isModel, netronPage } from "../../src/core/refs";
import { boardPoint, pinchTracker, zoomedOut } from "./camera";
import { dropQuiet, quietly, useQuiet } from "./quiet";
import { endText, takeCaret, toggleMark } from "./textEditing";
import { ChartView } from "./Chart";
import { usePosterSrc, useSteadySrc } from "./steadyPicture";
import { CodeView } from "./Code";
import { Control } from "./Controls";
import { MarkdownView, MathText } from "./Markdown";
import { activeCard, addCard, boardWheel, pointerAt, searching, smartGestures, warmsAll, BASE, board, cardKey, figureNumber, groupNumber, cardStates, citations, fitCard, openPopouts, PREFIX, preview, READ_ONLY, reportOverflow, saveCard, shapeIdOf, values, type Card, type CardOutput, type Citation, type Preview, type Value } from "./model";
import { editor, useEditor, type CardShape, type Editor } from "./editor";
import { followLink } from "./navigate";
import { pushUndo } from "./undo";

export { CARD, type CardShape } from "./editor";

/** A shape's box on the board, sized as the shape. */
function HTMLContainer({ className, ...rest }: HTMLAttributes<HTMLDivElement> & { "data-card"?: string; "data-level"?: string }) {
  return <div className={className ? `shape ${className}` : "shape"} {...rest} />;
}

export const TITLE_BAR = 20;
export const COLLAPSED_H = 28;

const SHOT = new URLSearchParams(location.search).has("shot");
const SETTLE = new URLSearchParams(location.search).has("settle");
const measuring = !READ_ONLY && (!SHOT || SETTLE);

/** While the server measures every card headless (`canvae settle`), nothing is culled, so a card far off the screen is measured too. */
export const SETTLING = SETTLE;

/** The grid a card on this page snaps to: the board's, unless the page is laid out by threads. */
export function gridFor(page: string): Grid | null {
  const current = board.get();
  if (!current?.grid || current.pages.find((p) => p.id === page)?.threads?.length) return null;
  return current.grid;
}

export const findCard = (page: string, id: string): Card | undefined => board.get()?.pages.find((p) => p.id === page)?.cards.find((c) => c.id === id);

/** Send the height the card's content needs; the server keeps the page tidy around it. A fixed card only reports what it cuts off. */
function useFit(card: Card | undefined, measure: () => number | null, chrome: number, deps: unknown[]) {
  const sent = useRef(0);
  useEffect(() => {
    if (!card || READ_ONLY) return;
    const timer = setTimeout(() => {
      const content = measure();
      if (content === null || content <= 0) return;
      const wanted = Math.ceil(content + chrome);
      if (card.fixed || (SHOT && !SETTLE)) {
        void reportOverflow(card.page, card.id, wanted > card.h + 2 ? Math.ceil(content + chrome) : null).catch(() => undefined);
        return;
      }
      if (!measuring || Math.abs(wanted - card.h) < 2 || sent.current === wanted) return;
      sent.current = wanted;
      void fitCard(card.page, card.id, wanted).catch(() => undefined);
    }, 250);
    return () => clearTimeout(timer);
  }, [card?.h, card?.fixed, chrome, ...deps]);
}

/** How far (screen px) a right-button press must move before it pans the board instead of opening the menu. */
const RIGHT_PAN_START = 4;

/** How long (ms) after the board's last wheel event a wheel gesture still belongs to the board. */
const WHEEL_LATCH = 250;

/**
 * Whether a frame's page keeps a gesture ("wheel" or "right") at a point: over a drawing surface (a canvas, also inside an open shadow root, where a cavitas viewer draws), or inside an element whose data-canvae-gestures names it (data-canvae-gestures="wheel right"), for a page that draws with SVG or HTML and turns or zooms it itself. Everywhere else a smart card's page leaves the gesture to the board.
 */
function pageKeeps(root: Document | ShadowRoot, x: number, y: number, gesture: "wheel" | "right", seen: Set<Document | ShadowRoot> = new Set()): boolean {
  seen.add(root);
  for (const element of root.elementsFromPoint(x, y)) {
    if (element.tagName === "CANVAS") return true;
    const marked = element.closest("[data-canvae-gestures]")?.getAttribute("data-canvae-gestures") ?? "";
    if (marked.split(/\s+/).includes(gesture)) return true;
    const shadow = element.shadowRoot;
    if (shadow && !seen.has(shadow) && pageKeeps(shadow, x, y, gesture, seen)) return true;
  }
  return false;
}

/** Whether a plain scroll at a point would move something: an element under the pointer (up to `within`, else up to the page itself) that can still scroll that way. */
function scrollsAt(doc: Document, x: number, y: number, dx: number, dy: number, within?: Element): boolean {
  for (let element = doc.elementFromPoint(x, y); element; element = element === within ? null : element.parentElement) {
    const style = doc.defaultView!.getComputedStyle(element);
    const root = element === doc.scrollingElement;
    const canY = (root || /auto|scroll|overlay/.test(style.overflowY)) && element.scrollHeight > element.clientHeight + 1;
    const canX = (root || /auto|scroll|overlay/.test(style.overflowX)) && element.scrollWidth > element.clientWidth + 1;
    if (canY && ((dy > 0 && element.scrollTop + element.clientHeight < element.scrollHeight - 1) || (dy < 0 && element.scrollTop > 0))) return true;
    if (canX && ((dx > 0 && element.scrollLeft + element.clientWidth < element.scrollWidth - 1) || (dx < 0 && element.scrollLeft > 0))) return true;
  }
  return false;
}

/**
 * Every smart card (a same-site HTML frame) gets the board's gestures by default: its wheel and pinch move and zoom the
 * canvas, a right-button drag pans it, and the browser never zooms or shows its context menu. A gesture stays in the
 * card only where its page keeps it (pageKeeps: a canvas, an element marked data-canvae-gestures, or a wheel the page
 * itself prevented); a card clicked into also keeps a plain scroll where its content can still scroll. A gesture the
 * page does not use is never swallowed, so a card whose content ignores the wheel still lets Ctrl + scroll zoom the board.
 */
function controlFrame(frame: HTMLIFrameElement, key: string, editor: Editor): (() => void) | null {
  let doc: Document | null = null;
  try {
    doc = frame.contentDocument;
  } catch {
    return null;
  }
  const win = frame.contentWindow;
  if (!doc || !win) return null;
  doc.documentElement.style.overscrollBehavior = "none";
  const onWheel = (event: WheelEvent) => {
    const latched = performance.now() - boardWheel.at < WHEEL_LATCH;
    const pinch = event.ctrlKey || event.metaKey;
    const own = !latched && smartGestures.get().wheel && (event.defaultPrevented || pageKeeps(doc!, event.clientX, event.clientY, "wheel"));
    const scrolls = !latched && !pinch && activeCard.get() === key && scrollsAt(doc!, event.clientX, event.clientY, event.deltaX, event.deltaY);
    if (pinch) event.preventDefault();
    if (own || scrolls) return;
    event.preventDefault();
    boardWheel.at = performance.now();
    const rect = frame.getBoundingClientRect();
    const scale = rect.width / (frame.clientWidth || rect.width);
    frame.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: rect.left + event.clientX * scale,
        clientY: rect.top + event.clientY * scale,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  let rightFrom: { x: number; y: number } | null = null;
  let rightPanned = false;
  const onDown = (event: PointerEvent) => {
    if (event.button !== 2) return activeCard.set(key);
    if (smartGestures.get().right && pageKeeps(doc!, event.clientX, event.clientY, "right")) return;
    event.stopPropagation();
    rightFrom = { x: event.screenX, y: event.screenY };
    rightPanned = false;
    try {
      (event.target as Element).setPointerCapture(event.pointerId);
    } catch {
      return;
    }
  };
  const endRight = () => {
    if (rightFrom) editor.holdCamera(false);
    rightFrom = null;
  };
  const onMove = (event: PointerEvent) => {
    if (!rightFrom) return;
    if ((event.buttons & 2) === 0) return endRight();
    event.stopPropagation();
    const dx = event.screenX - rightFrom.x;
    const dy = event.screenY - rightFrom.y;
    if (!rightPanned && Math.hypot(dx, dy) < RIGHT_PAN_START) return;
    rightPanned = true;
    rightFrom = { x: event.screenX, y: event.screenY };
    const camera = editor.getCamera();
    editor.holdCamera(true);
    editor.setCamera({ x: camera.x + dx / camera.z, y: camera.y + dy / camera.z, z: camera.z }, { immediate: true });
  };
  const onUp = (event: PointerEvent) => {
    if (!rightFrom || event.button !== 2) return;
    event.stopPropagation();
    endRight();
  };
  const onMenu = (event: MouseEvent) => {
    event.preventDefault();
    if (!rightPanned) return;
    event.stopPropagation();
    rightPanned = false;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") activeCard.set(null);
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      searching.set(true);
    }
  };
  const tracker = pinchTracker(boardPoint);
  let touching = false;
  const fingers = (event: TouchEvent) => {
    const [a, b] = [event.touches[0]!, event.touches[1]!];
    return { middle: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }, distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) };
  };
  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 2) return;
    const { middle, distance } = fingers(event);
    touching = !(smartGestures.get().wheel && pageKeeps(doc!, middle.x, middle.y, "wheel"));
    if (!touching) return;
    event.preventDefault();
    tracker.begin(toFrameScreen(middle), distance);
  };
  const toFrameScreen = (point: { x: number; y: number }) => {
    const rect = frame.getBoundingClientRect();
    const scale = rect.width / (frame.clientWidth || rect.width);
    return { x: rect.left + point.x * scale, y: rect.top + point.y * scale };
  };
  const onTouchMove = (event: TouchEvent) => {
    if (!touching || event.touches.length < 2) return;
    event.preventDefault();
    const { middle, distance } = fingers(event);
    tracker.setSpread(distance);
    tracker.step(toFrameScreen(middle), tracker.zoomFor(distance));
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) touching = false;
  };
  const onGestureStart = (event: Event) => {
    const gesture = event as Event & { clientX: number; clientY: number };
    touching = !(smartGestures.get().wheel && pageKeeps(doc!, gesture.clientX, gesture.clientY, "wheel"));
    event.preventDefault();
    if (!touching) return;
    tracker.begin(toFrameScreen({ x: gesture.clientX, y: gesture.clientY }), 1);
    tracker.zooming();
  };
  const onGestureChange = (event: Event) => {
    const gesture = event as Event & { clientX: number; clientY: number; scale: number };
    event.preventDefault();
    if (!touching) return;
    tracker.setSpread(gesture.scale);
    tracker.step(toFrameScreen({ x: gesture.clientX, y: gesture.clientY }), tracker.zoomFor(gesture.scale));
  };
  const onGestureEnd = (event: Event) => {
    event.preventDefault();
    touching = false;
    tracker.end();
  };
  win.addEventListener("touchstart", onTouchStart, { passive: false });
  win.addEventListener("touchmove", onTouchMove, { passive: false });
  win.addEventListener("touchend", onTouchEnd);
  win.addEventListener("touchcancel", onTouchEnd);
  win.addEventListener("gesturestart", onGestureStart);
  win.addEventListener("gesturechange", onGestureChange);
  win.addEventListener("gestureend", onGestureEnd);
  win.addEventListener("wheel", onWheel, { passive: false });
  win.addEventListener("pointerdown", onDown, true);
  win.addEventListener("pointermove", onMove, true);
  win.addEventListener("pointerup", onUp, true);
  win.addEventListener("contextmenu", onMenu, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("pointercancel", endRight, true);
  win.addEventListener("lostpointercapture", endRight, true);
  win.addEventListener("blur", endRight);
  return () => {
    try {
      win.removeEventListener("wheel", onWheel);
      win.removeEventListener("touchstart", onTouchStart);
      win.removeEventListener("touchmove", onTouchMove);
      win.removeEventListener("touchend", onTouchEnd);
      win.removeEventListener("touchcancel", onTouchEnd);
      win.removeEventListener("gesturestart", onGestureStart);
      win.removeEventListener("gesturechange", onGestureChange);
      win.removeEventListener("gestureend", onGestureEnd);
      win.removeEventListener("pointerdown", onDown, true);
      win.removeEventListener("pointermove", onMove, true);
      win.removeEventListener("pointerup", onUp, true);
      win.removeEventListener("contextmenu", onMenu, true);
      win.removeEventListener("keydown", onKey, true);
      win.removeEventListener("pointercancel", endRight, true);
      win.removeEventListener("lostpointercapture", endRight, true);
      win.removeEventListener("blur", endRight);
    } catch {
      return;
    }
  };
}

/**
 * A frame that never goes blank on an update: the new address loads out of sight and takes the old one's place once
 * it has loaded. `onFrame` gets the frame shown, to wire it and measure it.
 */
function SwapFrame({ src, sandbox, onFrame, title }: { src: string; sandbox?: string; onFrame: (frame: HTMLIFrameElement) => void; title: string }) {
  const [shown, setShown] = useState(src);
  const [next, setNext] = useState<string | null>(null);
  const current = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (src !== shown) setNext(src);
  }, [src]);
  return (
    <>
      <iframe ref={current} key={shown} className="card-frame" src={shown} sandbox={sandbox} aria-label={title} onLoad={(e) => onFrame(e.currentTarget)} />
      {next ? (
        <iframe
          key={next}
          className="card-frame incoming"
          src={next}
          sandbox={sandbox}
          aria-hidden="true"
          onLoad={(e) => {
            const element = e.currentTarget;
            setShown(next);
            setNext(null);
            onFrame(element);
          }}
        />
      ) : null}
    </>
  );
}

/** How far a frame's canvases are drawn past the screen's density when the board is zoomed in, and the most backing-store pixels the frames on screen may hold between them (about two and a half iPad-mini screens at density 2, so well under Safari's limit on canvas memory): a viewer is drawn at the pixels it covers on screen until the cards shown would cost more fill and memory than the screen shows. */
const FRAME_DENSITY_MAX = 6;
const SHOWN_FRAME_PIXELS = 8_000_000;

/** The density the frames on screen should draw at for the resting zoom: the screen's density times the zoom, within FRAME_DENSITY_MAX and SHOWN_FRAME_PIXELS shared by the live frames on screen (their CSS area summed). Null at zoom 1 or below, where a frame keeps its own choice. */
function frameDensity(zoom: number): number | null {
  if (zoom <= 1) return null;
  let shownArea = 0;
  for (const frame of document.querySelectorAll<HTMLIFrameElement>("iframe.card-frame:not(.incoming)")) if (onScreen(frame)) shownArea += frame.clientWidth * frame.clientHeight;
  const screen = devicePixelRatio || 1;
  return Math.max(screen, Math.min(screen * zoom, FRAME_DENSITY_MAX, Math.sqrt(SHOWN_FRAME_PIXELS / Math.max(1, shownArea))));
}

/**
 * Tell a same-site frame the density it is shown at. The board enlarges a frame with a CSS transform, which the browser redraws for text and SVG but not for a canvas: its backing store keeps the size its page chose for devicePixelRatio, and the compositor stretches it. So the frame's devicePixelRatio is made to read the zoomed density, a resize is sent (what most canvas libraries redraw on), {board: "density", density, zoom} is posted for a page that listens. The message carries null at zoom 1 or below, which gives the page its own choice back. A cavitas export draws every canvas at the density given and refits at once (its own choice caps at 2, 1.5 for a canvas under half the screen, and refits only when its host changes size).
 */
function applyFrameDensity(frame: HTMLIFrameElement, density: number | null, zoom: number): void {
  const win = frame.contentWindow as Window | null;
  if (!win) return;
  try {
    const held = win as unknown as { __boardDensity?: number | null };
    if (!("__boardDensity" in held)) Object.defineProperty(win, "devicePixelRatio", { configurable: true, get: () => held.__boardDensity ?? devicePixelRatio });
    const before = held.__boardDensity;
    if (before === density) return;
    held.__boardDensity = density;
    if (density === null && before == null) return;
    win.dispatchEvent(new (win as unknown as typeof globalThis).Event("resize"));
  } catch {
    return;
  }
  win.postMessage({ board: "density", density, zoom }, "*");
}

/** Whether any of a frame shows in the window: a live frame kept warm off screen keeps its own density, so a zoomed-in board holds dense canvases only for the frames it shows. */
function onScreen(frame: HTMLIFrameElement): boolean {
  const box = frame.getBoundingClientRect();
  return box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
}

/** Forget the density last applied to a frame, so the next apply sends it again: a page that has just mounted or resized itself has chosen its own. */
function reset(frame: HTMLIFrameElement | null): void {
  try {
    const held = frame?.contentWindow as unknown as { __boardDensity?: number | null } | undefined;
    if (held && "__boardDensity" in held) held.__boardDensity = undefined;
  } catch {
    return;
  }
}

/** A same-site HTML frame: the board's wheel rules, the bound variables posted in, its content height measured. */
function HtmlFrame({ src, card, onHeight, bound, page, onLoaded }: { src: string; card: Card; onHeight: (h: number) => void; bound: string[]; page: string; onLoaded?: () => void }) {
  const editor = useEditor();
  const key = cardKey(card.page, card.id);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const live = useValue(
    "bound values",
    () => {
      const held = values.get()[page] ?? {};
      const picked: Record<string, Value> = {};
      for (const name of bound) if (name in held) picked[name] = held[name]!;
      return JSON.stringify(picked);
    },
    [page, bound.join(",")],
  );
  const post = () => frame.current?.contentWindow?.postMessage({ board: "variables", values: JSON.parse(live) }, "*");
  useEffect(post, [live]);
  const zoom = useRestingZoom(editor);
  const view = useRestingView(editor);
  const sharpen = () => {
    const element = frame.current;
    if (element) applyFrameDensity(element, onScreen(element) ? frameDensity(zoom) : null, zoom);
  };
  const sharpenNow = useRef(sharpen);
  sharpenNow.current = sharpen;
  const sharpening = useRef({}).current;
  useEffect(() => quietly(sharpening, () => sharpenNow.current()), [zoom, view]);
  useEffect(() => () => dropQuiet(sharpening), []);
  useEffect(() => {
    const ready = (event: MessageEvent) => {
      if (event.source && event.source === frame.current?.contentWindow && (event.data as { board?: unknown } | null)?.board === "snapshots") {
        reset(frame.current);
        sharpenNow.current();
      }
    };
    addEventListener("message", ready);
    return () => removeEventListener("message", ready);
  }, []);
  useEffect(() => () => cleanup.current?.(), []);
  return (
    <SwapFrame
      src={src}
      title={card.title || card.id}
      sandbox="allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-forms"
      onFrame={(element) => {
        frame.current = element;
        cleanup.current?.();
        cleanup.current = controlFrame(element, key, editor);
        post();
        onLoaded?.();
        sharpenNow.current();
        try {
          const doc = element.contentDocument!;
          const measure = () => {
            onHeight(Math.ceil(doc.documentElement.getBoundingClientRect().height));
            element.contentWindow?.requestAnimationFrame(() => {
              reset(element);
              sharpenNow.current();
            });
          };
          const Observer = (element.contentWindow as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver;
          const observer = new Observer(measure);
          observer.observe(doc.documentElement);
          const stop = cleanup.current;
          cleanup.current = () => {
            observer.disconnect();
            stop?.();
          };
          measure();
        } catch {
          return;
        }
      }}
    />
  );
}

const NEAR_VIEWPORTS = 0.5;

/** Whether a card is on screen or within half a viewport of it, where camera.ts's cullCards keeps its content laid out. */
function nearView(editor: Editor, card: Card): boolean {
  const bounds = editor.getShapePageBounds(shapeIdOf(card.page, card.id));
  const view = editor.getViewportPageBounds();
  if (!bounds) return true;
  const gx = view.w * NEAR_VIEWPORTS;
  const gy = view.h * NEAR_VIEWPORTS;
  return bounds.maxX > view.minX - gx && bounds.minX < view.maxX + gx && bounds.maxY > view.minY - gy && bounds.minY < view.maxY + gy;
}
const SMALL_ON_SCREEN = 200;
const HOVER_DELAY = 0;
const IDLE_AFTER_TOUCH = 4000;
/** How near (screen px) the pointer comes to a card before its frame wakes, so it is live by the time the pointer is over it. */
const APPROACH = 120;
/** How many frames may be live at once, the ones in use counted first (4 on a touch or small screen, 6 otherwise; a page set to warm every card is not held to it), and how often (ms) the warm-up wakes the next one. */
const LIVE_FRAMES_MAX = matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 800 ? 4 : 6;
const WARM_EVERY = 80;
/** How long (ms) the camera must have been still before a frame loads that nobody clicked: a viewer's page loads on the board's own thread, and between two strokes of a pan it would stop the next one. */
const FRAME_REST = 700;
const frameWait = () => Math.max(0, editor.movedAt + FRAME_REST - performance.now());
const IDLE_AFTER_MEASURE = 400;
const MEASURE_STEADY = 600;
const SNAPSHOT_WAIT = 250;
const SNAPSHOT_DENSITY_MAX = 1;
const LAST_VIEW_EVERY = 1000;

/** Whether the board is moving under the pointer: a card dragged or resized, or the camera panning or zooming. Frames are not mounted, put to sleep or copied then, since each of those holds the main thread the drag needs. */
function boardMoving(editor: Editor): boolean {
  return editor.getCameraState() === "moving" || editor.isInAny("select.translating", "select.resizing");
}

/**
 * The warm-up: every frame on screen and big enough to read asks to go live once the board stops. The frames in use (under or near the pointer, or clicked into) take their places first; the rest of LIVE_FRAMES_MAX goes to the askers nearest the pointer (else the view's centre), woken one at a time, so a viewer is usually live before the pointer reaches it. A granted frame that falls out of that number, because a nearer one asked or a frame came into use, is put back to sleep.
 */
type Warm = { distance: () => number; grant: () => void; revoke: () => void };
const warmAsking = new Map<string, Warm>();
const warmGranted = new Set<string>();
const inUse = new Set<string>();
let warmTimer: ReturnType<typeof setTimeout> | undefined;

function askWarm(key: string, warm: Warm): void {
  warmAsking.set(key, warm);
  if (warmGranted.has(key)) warm.grant();
  pumpWarm();
}

function dropWarm(key: string): void {
  warmAsking.delete(key);
  if (warmGranted.delete(key)) pumpWarm();
}

function markInUse(key: string, used: boolean): void {
  if (used === inUse.has(key)) return;
  if (used) inUse.add(key);
  else inUse.delete(key);
  pumpWarm();
}

function pumpWarm(): void {
  if (warmTimer !== undefined) return;
  warmTimer = setTimeout(() => {
    warmTimer = undefined;
    if (boardMoving(editor) || frameWait() > 0) return pumpWarm();
    const ranked: { key: string; warm: Warm; distance: number }[] = [];
    for (const [key, warm] of warmAsking) if (!inUse.has(key)) ranked.push({ key, warm, distance: warm.distance() });
    ranked.sort((a, b) => a.distance - b.distance);
    const room = LIVE_FRAMES_MAX - inUse.size;
    let woke = false;
    for (let place = 0; place < ranked.length; place++) {
      const { key, warm } = ranked[place]!;
      if (place >= room) {
        if (warmGranted.delete(key)) warm.revoke();
      } else if (!woke && !warmGranted.has(key)) {
        warmGranted.add(key);
        warm.grant();
        woke = true;
      }
    }
    if (woke) pumpWarm();
  }, Math.max(WARM_EVERY, frameWait()));
}

/** Fetch a frame's page ahead of its mount, once, so the mount reads it from the browser's cache. */
const prefetched = new Set<string>();
function prefetch(src: string): void {
  if (prefetched.has(src)) return;
  prefetched.add(src);
  void fetch(src, { priority: "low" } as RequestInit).catch(() => prefetched.delete(src));
}

/** Frames whose height has been measured in this page, by card and address, so an untouched card is mounted for that once only. */
const measured = new Set<string>();
/** The picture a frame answered to {board: "snapshot"} just before it unmounted, shown until the card's output changes. */
const snapshots = new Map<string, { src: string; png: string }>();
/** Frames that have said, by posting {board: "snapshots"}, that they answer {board: "snapshot"}. */
const answering = new WeakSet<MessageEventSource>();
addEventListener("message", (event) => {
  if ((event.data as { board?: unknown } | null)?.board === "snapshots" && event.source) answering.add(event.source);
});
const answersSnapshot = (frame: HTMLIFrameElement | null): boolean => !!frame?.contentWindow && answering.has(frame.contentWindow);

function askSnapshot(frame: HTMLIFrameElement | null): Promise<string | null> {
  const win = frame?.contentWindow;
  if (!win) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (png: string | null) => {
      removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(png);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { board?: string; png?: unknown } | null;
      if (event.source === win && data?.board === "snapshot" && typeof data.png === "string") finish(data.png);
    };
    const timer = setTimeout(() => finish(null), SNAPSHOT_WAIT);
    addEventListener("message", onMessage);
    win.postMessage({ board: "snapshot", density: Math.min(SNAPSHOT_DENSITY_MAX, win.devicePixelRatio || 1) }, "*");
  });
}

let probePen: CanvasRenderingContext2D | null = null;

/** Whether a canvas holds a drawn picture: a WebGPU canvas or a WebGL one that dropped its buffer reads back empty. */
function drawnOn(canvas: HTMLCanvasElement): boolean {
  probePen ??= Object.assign(document.createElement("canvas"), { width: 8, height: 8 }).getContext("2d", { willReadFrequently: true })!;
  const pen = probePen;
  pen.clearRect(0, 0, 8, 8);
  pen.drawImage(canvas, 0, 0, 8, 8);
  const pixels = pen.getImageData(0, 0, 8, 8).data;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 0) return true;
  return false;
}

/**
 * The frame's view as it is now, for the poster of a card put to sleep: the card's current poster underneath, and every drawn canvas of the frame (and of its shadow roots and same-site frames) copied over it at its place. Null when the frame is from another site or no canvas could be read. A live frame is copied every second, since a card that has left the screen is no longer drawn, unless it has said it answers {board: "snapshot"}: every copy of another frame's canvas holds GPU memory the browser frees late, and sixty live viewers copied every second grew it by about 100 MB a second.
 */
function captureFrame(frame: HTMLIFrameElement | null, under: HTMLImageElement | null): HTMLCanvasElement | null {
  if (!frame) return null;
  try {
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    const top = frame.contentDocument;
    if (!top || !width || !height) return null;
    let pen: CanvasRenderingContext2D | null = null;
    const roots: { root: Document | ShadowRoot; x: number; y: number }[] = [{ root: top, x: 0, y: 0 }];
    while (roots.length) {
      const { root, x, y } = roots.shift()!;
      for (const element of root.querySelectorAll("*")) {
        if (element.shadowRoot) roots.push({ root: element.shadowRoot, x, y });
        if (element.tagName === "IFRAME") {
          try {
            const inner = (element as HTMLIFrameElement).contentDocument;
            const box = element.getBoundingClientRect();
            if (inner) roots.push({ root: inner, x: x + box.left, y: y + box.top });
          } catch {
            continue;
          }
        }
        if (element.tagName !== "CANVAS") continue;
        const canvas = element as HTMLCanvasElement;
        const box = canvas.getBoundingClientRect();
        if (box.width < 1 || box.height < 1 || !canvas.width || !canvas.height || !drawnOn(canvas)) continue;
        if (!pen) {
          const density = Math.min(SNAPSHOT_DENSITY_MAX, Math.max(devicePixelRatio || 1, canvas.width / box.width));
          const picture = document.createElement("canvas");
          picture.width = Math.round(width * density);
          picture.height = Math.round(height * density);
          pen = picture.getContext("2d")!;
          pen.scale(density, density);
          if (under?.complete && under.naturalWidth > 0) pen.drawImage(under, 0, 0, width, height);
        }
        pen.drawImage(canvas, x + box.left, y + box.top, box.width, box.height);
      }
    }
    return pen?.canvas ?? null;
  } catch {
    return null;
  }
}

/**
 * An HTML card's frame, live only while it is worth a WebGL context and a page's worth of memory: on screen (plus half
 * a viewport around it), big enough on screen to be read, and touched (the pointer over the card, or clicked into). The
 * rest of the time a poster stands in at the same size and place: the server's PNG of the card, or, once the frame has
 * been live, a picture of the frame's own view taken as it was put to sleep (its answer to {board: "snapshot"}, else
 * its canvases copied over the poster). A frame on screen also goes live untouched, and stays live, while the warm-up keeps
 * it a place among LIVE_FRAMES_MAX; below FAR_ZOOM no frame is live unless its page warms every card. A settling
 * browser keeps every frame live, a shot every frame near its region.
 */
function PosterFrame({ src, card, cover, onHeight }: { src: string; card: Card; cover: string | null; onHeight: (h: number) => void }) {
  const editor = useEditor();
  const key = cardKey(card.page, card.id);
  const host = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const steady = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(steady.current), []);
  const [, bump] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [mounted, setMounted] = useState(SETTLE);
  const [loaded, setLoaded] = useState(false);
  const [broken, setBroken] = useState(false);
  const lastView = useRef<HTMLCanvasElement | null>(null);
  const liveFrame = () => host.current?.querySelector<HTMLIFrameElement>("iframe.card-frame:not(.incoming)") ?? null;
  const posterShown = () => host.current?.querySelector<HTMLImageElement>("img.card-poster") ?? null;
  useEffect(() => {
    if (!mounted) return;
    const timer = setInterval(() => {
      if (boardMoving(editor) || answersSnapshot(liveFrame()) || (lastView.current && !touched.current && !card.bind.length)) return;
      quietly(lastView, () => {
        lastView.current = captureFrame(liveFrame(), posterShown()) ?? lastView.current;
      });
    }, LAST_VIEW_EVERY);
    return () => {
      clearInterval(timer);
      dropQuiet(lastView);
    };
  }, [mounted]);
  const active = useValue("active", () => activeCard.get() === key, [key]);
  const near = useValue("near the viewport", () => nearView(editor, card), [card.page, card.id]);
  const small = useValue("small on screen", () => card.w * editor.getZoomLevel() < SMALL_ON_SCREEN, [card.w]);
  const onScreen = useValue(
    "on screen",
    () => {
      const bounds = editor.getShapePageBounds(shapeIdOf(card.page, card.id));
      const view = editor.getViewportPageBounds();
      return !!bounds && bounds.maxX > view.minX && bounds.minX < view.maxX && bounds.maxY > view.minY && bounds.minY < view.maxY;
    },
    [card.page, card.id],
  );
  const approaching = useValue(
    "pointer approaching",
    () => {
      const at = pointerAt.get();
      const bounds = editor.getShapePageBounds(shapeIdOf(card.page, card.id));
      if (!at || !bounds) return false;
      const reach = APPROACH / editor.getZoomLevel();
      return at.x > bounds.minX - reach && at.x < bounds.maxX + reach && at.y > bounds.minY - reach && at.y < bounds.maxY + reach;
    },
    [card.page, card.id],
  );
  const [granted, setGranted] = useState(false);
  const warmAll = useValue("warm every card", () => !SHOT && !SETTLE && warmsAll(card.page), [card.page]);
  const far = useValue(zoomedOut);
  const warmable = near && onScreen && !small && !far && !SETTLE && !SHOT;
  const view = useRestingView(editor);
  useEffect(() => {
    if (!warmable) {
      dropWarm(key);
      setGranted(false);
      return;
    }
    askWarm(key, {
      distance: () => {
        const bounds = editor.getShapePageBounds(shapeIdOf(card.page, card.id));
        const at = pointerAt.get() ?? editor.getViewportPageBounds().center;
        return bounds ? Math.hypot(bounds.center.x - at.x, bounds.center.y - at.y) : Infinity;
      },
      grant: () => setGranted(true),
      revoke: () => setGranted(false),
    });
  }, [warmable]);
  useEffect(() => {
    if (warmable) pumpWarm();
  }, [view]);
  useEffect(
    () => () => {
      dropWarm(key);
      markInUse(key, false);
    },
    [],
  );
  useEffect(() => {
    if (near && !small) prefetch(src);
  }, [near, small, src]);
  const moving = useValue("board moving", () => boardMoving(editor), [editor]);
  useEffect(() => {
    const element = host.current?.closest(".card") ?? host.current;
    if (!element) return;
    const enter = () => setHovering(true);
    const leave = () => setHovering(false);
    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", leave);
    return () => {
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", leave);
    };
  }, []);
  const interacting = hovering || active || approaching;
  if (interacting) touched.current = true;
  const unmeasured = measuring && !card.fixed && !measured.has(`${key}|${src}`);
  const forcedLive = SHOT || SETTLE;
  const used = !small && !far && interacting;
  useEffect(() => markInUse(key, mounted && used), [mounted, used]);
  const wanted = SETTLE || warmAll || (near && (forcedLive || broken || ((unmeasured || granted || used) && !far)));
  useEffect(() => {
    if (moving && !SETTLE) return;
    if (wanted) {
      const timer = setTimeout(() => setMounted(true), forcedLive || active || unmeasured || broken ? 0 : Math.max(HOVER_DELAY, frameWait()));
      return () => clearTimeout(timer);
    }
    if (!mounted || granted || warmAll) return;
    const leaving = !near || small || far;
    const sleep = () => {
      const frame = liveFrame();
      return askSnapshot(frame).then((answered) => {
        const png = answered ?? (captureFrame(frame, posterShown()) ?? lastView.current)?.toDataURL("image/png");
        lastView.current = null;
        if (png) snapshots.set(key, { src, png });
        touched.current = false;
        setLoaded(false);
        setMounted(false);
      });
    };
    const timer = setTimeout(() => quietly(host, sleep), leaving ? 0 : touched.current ? IDLE_AFTER_TOUCH : IDLE_AFTER_MEASURE);
    return () => {
      clearTimeout(timer);
      dropQuiet(host);
    };
  }, [wanted, mounted, near, small, far, active, unmeasured, broken, moving, granted, warmAll]);
  const kept = snapshots.get(key);
  const picture = kept?.src === src ? kept.png : (cover ?? posterOf(card, src));
  const showPoster = !forcedLive && !broken;
  const pictureWidth = usePictureWidth(editor, card);
  const { src: posterSrc, missing } = usePosterSrc(narrowed(picture, pictureWidth), near && !forcedLive);
  useEffect(() => {
    if (missing) setBroken(true);
  }, [missing]);
  return (
    <div ref={host} className="poster-host">
      {mounted ? (
        <HtmlFrame
          src={src}
          card={card}
          onHeight={(h) => {
            onHeight(h);
            clearTimeout(steady.current);
            steady.current = setTimeout(() => {
              measured.add(`${key}|${src}`);
              bump((n) => n + 1);
            }, MEASURE_STEADY);
          }}
          bound={card.bind}
          page={card.page}
          onLoaded={() => setLoaded(true)}
        />
      ) : null}
      {showPoster && near ? <img className={`card-poster${picture === cover ? " contain" : ""}${mounted && loaded ? " covered" : ""}`} src={posterSrc} alt="" decoding="async" draggable={false} onError={() => setBroken(true)} /> : null}
    </div>
  );
}

/** The server's picture of an HTML card at its present size, rendered from the card's own HTML. */
const posterOf = (card: Card, src: string) => `${BASE}/posters/${card.page}/${card.id}.png?v=${encodeURIComponent(src)}-${card.w}x${card.h}`;

/**
 * A triggered HTML card: its cover (the card's own picture, the script's "cover", else the server's picture of the card)
 * stands in at no cost (no frame, no WebGL context) until the card is clicked, and only then does the live card load, after the facade
 * pattern of lazy third-party embeds (https://developer.chrome.com/docs/lighthouse/performance/third-party-facades,
 * https://github.com/paulirish/lite-youtube-embed). The Close pill, in the Open pill's place and at its size, or the card leaving the screen, puts the cover back
 * and frees the frame. The card keeps the cover's size while live, so nothing around it moves.
 */
function CoverFrame({ src, cover, card, onRatio }: { src: string; cover: string; card: Card; onRatio: (w: number, h: number) => void }) {
  const editor = useEditor();
  const key = cardKey(card.page, card.id);
  const [live, setLive] = useState(false);
  const pictureWidth = usePictureWidth(editor, card);
  const near = useValue("near the viewport", () => nearView(editor, card), [card.page, card.id]);
  const { src: coverSrc } = usePosterSrc(narrowed(cover, pictureWidth), near);
  const far = useValue(zoomedOut);
  useEffect(() => {
    if (!near || far) setLive(false);
  }, [near, far]);
  const open = useClick(() => {
    setLive(true);
    activeCard.set(key);
  });
  if (live)
    return (
      <div className="poster-host cover-host live">
        <HtmlFrame src={src} card={card} onHeight={() => undefined} bound={card.bind} page={card.page} />
        <button type="button" className="cover-close" aria-label="Close" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), setLive(false))}>
          <span className="cover-pill-size" aria-hidden>
            <Play size={13} strokeWidth={1.75} />
            Open
          </span>
          <span className="cover-pill-face" aria-hidden>
            <X size={13} strokeWidth={1.75} />
            Close
          </span>
        </button>
      </div>
    );
  return (
    <div className="poster-host cover-host" role="button" aria-label={`Open ${card.title || card.id}`} {...open}>
      <img className="card-cover" src={coverSrc} alt="" decoding="async" draggable={false} onLoad={(e) => onRatio(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />
      <span className="cover-open">
        <Play size={13} strokeWidth={1.75} aria-hidden />
        Open
      </span>
    </div>
  );
}

/** The widths (device pixels) the server keeps narrower copies of a picture at; a picture shown wider is loaded whole. */
const PICTURE_WIDTHS = [256, 512, 1024, 2048];

/** The copy of a picture to load for a card: the narrowest of PICTURE_WIDTHS covering the card's width on screen at the resting zoom and the screen's density, or the narrowest of all while the card is more than half a screen off it (so its decoded picture is let go and the box keeps its size), chosen again each time the camera rests; null (the whole picture) in a shot or settle, or past the widest copy. */
function usePictureWidth(editor: Editor, card: Card): number | null {
  const last = useRef<number | null | undefined>(undefined);
  const width = useValue(
    "picture width",
    () => {
      if (editor.cameraState.get() === "moving" && last.current !== undefined) return last.current;
      const bounds = editor.getShapePageBounds(shapeIdOf(card.page, card.id));
      const view = editor.getViewportPageBounds();
      const gx = view.w * NEAR_VIEWPORTS;
      const gy = view.h * NEAR_VIEWPORTS;
      if (bounds && (bounds.maxX < view.minX - gx || bounds.minX > view.maxX + gx || bounds.maxY < view.minY - gy || bounds.minY > view.maxY + gy)) return PICTURE_WIDTHS[0]!;
      const wanted = card.w * (devicePixelRatio || 1) * editor.camera.get().z;
      return PICTURE_WIDTHS.find((w) => w >= wanted) ?? null;
    },
    [editor, card.page, card.id, card.w],
  );
  last.current = width;
  const applied = useQuiet(width);
  return SHOT || SETTLE ? null : applied;
}

/** A picture's address asking the server for its copy `width` device pixels wide; the address itself for the whole picture or a picture held in the page. */
function narrowed(src: string, width: number | null): string {
  if (width === null || src.startsWith("data:")) return src;
  return `${src}${src.includes("?") ? "&" : "?"}w=${width}`;
}

/** An image card's picture, loaded at the width it fills on screen. */
function Picture({ src, card, onRatio }: { src: string; card: Card; onRatio: (w: number, h: number) => void }) {
  const width = usePictureWidth(useEditor(), card);
  const shown = useSteadySrc(narrowed(src, width));
  return <img className="card-image" src={shown} alt={card.title ?? ""} decoding="async" draggable={false} onLoad={(e) => onRatio(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />;
}

/** Where a card's cover is served: the card's own file, else the image its script wrote beside the HTML; null when it has none. */
function coverOf(card: Card, output: CardOutput | null | undefined, base: string | null, run: number): string | null {
  if (card.cover) return `${BASE}/cover/${card.page}/${card.id}?v=${card.coverVersion ?? 0}`;
  if (output && base && "html" in output && output.cover) return `${base}${output.cover}?run=${run}`;
  return null;
}

/** A clear cover over a frame from another site, which keeps the wheel for the board until the card is clicked. */
function Shield({ cardKey: key }: { cardKey: string }) {
  const active = useValue("active", () => activeCard.get() === key, [key]);
  if (active) return null;
  return <div className="frame-shield" onPointerDown={() => activeCard.set(key)} />;
}

type Widths = (number | null)[];
type TableOutput = Extract<CardOutput, { table: unknown }>;

const MIN_COLUMN = 24;
const DOUBLE_TAP_MS = 350;

/** Per column, the card's saved width wins over the script's; null is automatic. */
function chosenWidths(count: number, script: Widths | undefined, saved: Widths | undefined): Widths {
  const widths: Widths = [];
  for (let i = 0; i < count; i++) widths.push(saved && i < saved.length ? saved[i]! : (script?.[i] ?? null));
  return widths;
}

/** Every column in px: a set column keeps its width; an automatic one takes its natural width and a share, by that width, of the room left in the card. */
function laidOutWidths(chosen: Widths, natural: number[], room: number): number[] {
  let set = 0;
  let automatic = 0;
  for (let i = 0; i < chosen.length; i++) {
    if (chosen[i] === null) automatic += natural[i] ?? 0;
    else set += chosen[i]!;
  }
  const stretch = automatic > 0 ? 1 + Math.max(0, room - set - automatic) / automatic : 1;
  const widths: number[] = [];
  for (let i = 0; i < chosen.length; i++) widths.push(chosen[i] ?? (natural[i] ?? 0) * stretch);
  return widths;
}

function saveColumnWidths(card: Card, widths: Widths) {
  const before = card.columnWidths ?? null;
  const current = board.get();
  if (current) board.set({ ...current, pages: current.pages.map((p) => (p.id === card.page ? { ...p, cards: p.cards.map((c) => (c.id === card.id ? { ...c, columnWidths: widths } : c)) } : p)) });
  void saveCard(card.page, card.id, { columnWidths: widths });
  pushUndo({ undo: () => void saveCard(card.page, card.id, { columnWidths: before, from: "undo" }), redo: () => void saveCard(card.page, card.id, { columnWidths: widths, from: "undo" }) });
}

/**
 * A script's table, styled by the script's `style` with the card's `tableStyle` over it. The right edge of each header cell is a handle: dragging it (mouse or finger) sets that column's width live and saves it to the card on release; a double-click or double-tap makes the column automatic again. Once any column has a width the table is laid out fixed and may grow wider than the card, scrolling inside it.
 */
function TableView({ output, card, room, onHeight }: { output: TableOutput; card: Card; room: number; onHeight: (h: number | null) => void }) {
  const { columns, rows, widths: scriptWidths, style: scriptStyle } = output.table;
  const style = { ...scriptStyle, ...card.tableStyle };
  const [dragged, setDragged] = useState<{ column: number; widths: Widths } | null>(null);
  const chosen = dragged?.widths ?? chosenWidths(columns.length, scriptWidths, card.columnWidths);
  const sized = chosen.some((w) => w !== null);
  const [natural, setNatural] = useState<{ key: string; widths: number[] } | null>(null);
  const naturalKey = JSON.stringify([columns, rows, style, room]);
  const measuring = sized && natural?.key !== naturalKey;
  const laid = sized && !measuring ? laidOutWidths(chosen, natural!.widths, room) : null;
  const table = useRef<HTMLTableElement>(null);
  const press = useRef<{ x: number; scale: number; width: number; moved: boolean } | null>(null);
  const lastTap = useRef({ column: -1, at: 0 });
  useLayoutEffect(() => {
    const element = table.current;
    if (!element) return;
    if (!measuring) return onHeight(element.offsetHeight);
    const row = style.header === "hidden" ? element.tBodies[0]?.rows[0] : element.tHead?.rows[0];
    const widths: number[] = [];
    for (let i = 0; i < columns.length; i++) widths.push((row?.cells[i] as HTMLElement | undefined)?.offsetWidth ?? 0);
    setNatural({ key: naturalKey, widths });
  });
  const startResize = (event: React.PointerEvent<HTMLElement>, column: number) => {
    event.stopPropagation();
    event.preventDefault();
    const now = performance.now();
    if (lastTap.current.column === column && now - lastTap.current.at < DOUBLE_TAP_MS) {
      lastTap.current = { column: -1, at: 0 };
      const widths = [...chosen];
      widths[column] = null;
      saveColumnWidths(card, widths);
      return;
    }
    lastTap.current = { column, at: now };
    const cell = event.currentTarget.parentElement!;
    press.current = { x: event.clientX, scale: cell.getBoundingClientRect().width / cell.offsetWidth || 1, width: cell.offsetWidth, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    document.documentElement.dataset.resizing = "";
  };
  const resize = (event: React.PointerEvent, column: number) => {
    const at = press.current;
    if (!at) return;
    const widths = [...chosen];
    widths[column] = Math.max(MIN_COLUMN, Math.round(at.width + (event.clientX - at.x) / at.scale));
    at.moved = at.moved || widths[column] !== chosen[column];
    setDragged({ column, widths });
  };
  const endResize = (save: boolean) => {
    if (save && press.current?.moved && dragged) saveColumnWidths(card, dragged.widths);
    press.current = null;
    delete document.documentElement.dataset.resizing;
    setDragged(null);
  };
  let tableWidth = 0;
  for (const width of laid ?? []) tableWidth += width;
  return (
    <div className="card-table">
      <table
        ref={table}
        className={measuring ? "measuring" : undefined}
        data-border={style.border ?? "rows"}
        data-density={style.density ?? "normal"}
        data-font={style.font ?? "mono"}
        data-header={style.header ?? "muted"}
        data-stripes={style.stripes ? "" : undefined}
        data-sized={laid ? "" : undefined}
        style={laid ? { width: tableWidth } : undefined}
      >
        {laid ? (
          <colgroup>
            {laid.map((width, i) => (
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
        ) : null}
        <thead>
          <tr>
            {columns.map((column, i) => (
              <th key={i} data-align={style.align?.[i]}>
                {column}
                {READ_ONLY ? null : (
                  <span
                    className={dragged?.column === i ? "column-handle nodrag dragging" : "column-handle nodrag"}
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize column ${column}`}
                    onPointerDown={(event) => startResize(event, i)}
                    onPointerMove={(event) => resize(event, i)}
                    onPointerUp={() => endResize(true)}
                    onPointerCancel={() => endResize(false)}
                  />
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} data-align={style.align?.[j]}>
                  {cell ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What the card body shows, and the height it needs (or null when its height is its own: charts, PDFs). */
/** A card far off the screen (past cullCards' margin) drops its live chart, keeping a compressed picture of it (chartStage.ts), and its images, the memory they hold with them, once the camera rests, and keeps its size; they come back as it nears the screen. Nothing is dropped while the server measures or photographs the board. */
function Body({ card, width, onHeight }: { card: Card; width: number; onHeight: (h: number | null) => void }) {
  const editor = useEditor();
  const key = cardKey(card.page, card.id);
  const state = useValue("card state", () => cardStates.get()[key], [key]);
  const keptNear = useRef(true);
  const near = useValue("near the viewport", () => document.documentElement.classList.contains("no-cull") || nearView(editor, card) || (keptNear.current && editor.getCameraState() === "moving"), [card.page, card.id]);
  keptNear.current = near;
  const ratio = (w: number, h: number) => onHeight(w && h ? (width * h) / w : null);
  if (card.cite) return <PaperView card={card} onHeight={onHeight} />;
  if (card.embed) {
    const source = embedSource(card.embed);
    if (source === null) {
      const name = card.embed.split("/").pop()!;
      const src = `${BASE}/embed/${card.page}/${card.id}/${encodeURIComponent(name)}?v=${card.version ?? 0}`;
      const extension = name.split(".").pop()!.toLowerCase();
      const page = isModel(name) ? `${BASE}/${netronPage(card.page, card.id, name, card.version ?? 0)}` : extension === "html" || extension === "htm" ? src : null;
      if (page) {
        const cover = coverOf(card, null, null, 0);
        if (card.trigger) return <CoverFrame src={page} cover={cover ?? posterOf(card, page)} card={card} onRatio={ratio} />;
        return <PosterFrame src={page} card={card} cover={cover} onHeight={onHeight} />;
      }
      if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension) && !near) return null;
      if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension))
        return <Picture src={src} card={card} onRatio={ratio} />;
      if (["mp4", "webm"].includes(extension)) return <video className="card-image" src={src} controls onLoadedMetadata={(e) => ratio(e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />;
      return (
        <>
          <iframe className="card-frame" src={src} aria-label={name} />
          <Shield cardKey={key} />
        </>
      );
    }
    if (source !== card.embed || /\.pdf($|\?)/i.test(source)) {
      if (source !== card.embed) onHeightOnce(onHeight, (width * 9) / 16);
      return (
        <>
          <iframe className="card-frame" src={source} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen aria-label={card.title || card.id} />
          <Shield cardKey={key} />
        </>
      );
    }
    return <LinkPreview url={card.embed} onHeight={onHeight} />;
  }
  if (!state) return <div className="card-empty">waiting</div>;
  const output = state.output;
  const base = state.base ? PREFIX + state.base : null;
  const cover = coverOf(card, output, base, state.run ?? 0);
  const frame = output && base && "html" in output ? `${base}${output.html}?run=${state.run ?? 0}` : null;
  return (
    <>
      {frame && card.trigger ? <CoverFrame src={frame} cover={cover ?? posterOf(card, frame)} card={card} onRatio={ratio} /> : null}
      {frame && !card.trigger ? <PosterFrame src={frame} card={card} cover={cover} onHeight={onHeight} /> : null}
      {output && base && "image" in output && near ? <Picture src={`${base}${output.image}?run=${state.run ?? 0}`} card={card} onRatio={ratio} /> : null}
      {output && "chart" in output ? <ChartView spec={output.chart} page={card.page} name={key} near={near} /> : null}
      {output && "table" in output ? (
        <div className="card-table-wrap">
          <TableView output={output} card={card} room={width} onHeight={onHeight} />
        </div>
      ) : null}
      {!output && !state.error ? <div className="card-empty">{state.running ? "running" : "waiting"}</div> : null}
      {state.error ? <pre className="card-error">{state.error}</pre> : null}
    </>
  );
}

function onHeightOnce(onHeight: (h: number | null) => void, h: number) {
  queueMicrotask(() => onHeight(h));
}

function LinkPreview({ url, onHeight }: { url: string; onHeight: (h: number | null) => void }) {
  const [shown, setShown] = useState<Preview | null>(null);
  const box = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    void preview(url).then(setShown).catch(() => undefined);
  }, [url]);
  useLayoutEffect(() => {
    if (box.current) onHeight(box.current.offsetHeight);
  }, [shown]);
  return (
    <a ref={box} className="link-preview" href={url} target="_blank" rel="noopener">
      {shown?.image ? <img src={shown.image} alt="" draggable={false} onLoad={() => box.current && onHeight(box.current.offsetHeight)} /> : null}
      <span className="link-preview-site">{shown?.site ?? new URL(url).hostname}</span>
      <span className="link-preview-title">{shown?.title ?? url}</span>
      {shown?.description ? <span className="link-preview-text">{shown.description}</span> : null}
    </a>
  );
}

/** A paper card: the full reference, with its DOI and, when the library holds it, its PDF. */
function PaperView({ card, onHeight }: { card: Card; onHeight: (h: number | null) => void }) {
  const [found, setFound] = useState<Citation | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void citations([card.cite!]).then((all) => setFound(all[card.cite!] ?? null));
  }, [card.cite]);
  useLayoutEffect(() => {
    if (box.current) onHeight(box.current.offsetHeight);
  }, [found]);
  return (
    <div ref={box} className="paper">
      {!found ? <div className="card-empty">looking up {card.cite}</div> : null}
      {found && !found.ok ? <div className="cite-missing">{card.cite}: {found.error}</div> : null}
      {found?.ok ? <div className="cite-reference" dangerouslySetInnerHTML={{ __html: found.reference ?? "" }} /> : null}
      {found?.ok ? (
        <div className="cite-actions">
          {found.pdf ? (
            <a className="cite-action" href={BASE + found.pdf} target="_blank" rel="noopener">
              Open PDF
            </a>
          ) : null}
          {found.url ? (
            <a className="cite-action" href={found.url} target="_blank" rel="noopener">
              {found.doi ? "DOI" : "Source"}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A unique card id from words, on a page. */
export function freeId(page: string, words: string): string {
  const taken = new Set(board.get()?.pages.find((p) => p.id === page)?.cards.map((c) => c.id) ?? []);
  const base = words.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "card";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

function placePaper(card: Card, key: string): void {
  void addCard(card.page, { id: freeId(card.page, key.replace(/^(doi|pb|arxiv|pmid):/, "paper-")), cite: key, rightOf: card.id, w: 420, h: 120 });
}

/**
 * How much the resting camera enlarges the board, at least 1. A text block lays its words out this much larger and scales them back down on a layer of their own, so the browser draws the letters at the screen's pixels: Safari otherwise draws the board's layer at its own size and stretches the picture when zoomed in. While the camera moves the last value is kept, so a zoom does not lay the words out again on every frame.
 */
function useRestingZoom(editor: Editor): number {
  const last = useRef(1);
  const zoom = useValue("resting zoom", () => (editor.cameraState.get() === "moving" ? last.current : Math.max(1, editor.camera.get().z)), [editor]);
  last.current = zoom;
  return zoom;
}

/** Where the camera last came to rest, as one string that changes when it stops somewhere new; kept while it moves. */
function useRestingView(editor: Editor): string {
  const last = useRef("");
  const view = useValue("resting view", () => {
    if (editor.cameraState.get() === "moving") return last.current;
    const camera = editor.camera.get();
    return `${camera.x},${camera.y},${camera.z}`;
  }, [editor]);
  last.current = view;
  return view;
}

/** A text block: its Markdown, or, while the board has it in editing (double-click), a box to type in. What was typed is saved when editing ends (Escape, Ctrl/Cmd+Enter, a click elsewhere, or another page opened), into the source file when the block shows one (textEditing.ts). */
function TextView({ shape, card }: { shape: CardShape; card: Card }) {
  const editor = useEditor();
  const editing = useValue("editing", () => editor.getEditingShapeId() === shape.id, [editor, shape.id]);
  const zoom = useQuiet(useRestingZoom(editor));
  const filled = useValue("filled", () => (card?.text ? fillValues(card.text, (ref) => cardStates.get()[ref.includes("/") ? ref : cardKey(card.page, ref)]?.values).text : ""), [card?.text, card?.page]);
  const box = useRef<HTMLTextAreaElement>(null);
  const laidOut = useRef<HTMLDivElement>(null);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;
  const draft = useRef(card.text ?? "");
  /** The block being typed in, to be saved when typing ends or the block leaves the screen with its page. */
  const typedIn = useRef<Card | null>(null);
  const finish = () => {
    const block = typedIn.current;
    typedIn.current = null;
    if (block) endText(block, draft.current);
  };
  const [shown, setShown] = useState(card.text ?? "");
  const [height, setHeight] = useState<number | null>(null);
  useFit(card, () => height, 0, [height]);
  useLayoutEffect(() => {
    if (!editing) return finish();
    typedIn.current = card;
    draft.current = card.text ?? "";
    setShown(draft.current);
    const at = takeCaret(shape.id) ?? draft.current.length;
    if (!box.current) return;
    box.current.value = draft.current;
    box.current.focus({ preventScroll: true });
    box.current.setSelectionRange(at, at);
  }, [editing]);
  useEffect(() => finish, []);
  /** The box grows with the words, so nothing typed is ever scrolled out of sight. */
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "0";
    element.style.height = `${Math.max(shape.props.h, element.scrollHeight)}px`;
  }, [editing, shown, shape.props.w, shape.props.h]);
  const measure = () => {
    if (laidOut.current) setHeight(laidOut.current.offsetHeight / zoomNow.current);
  };
  const sharp = zoom > 1 ? { width: shape.props.w, zoom, transform: `scale(${1 / zoom})`, transformOrigin: "0 0", willChange: "transform" } : undefined;
  return (
    <HTMLContainer className={`text-card${editing ? " editing" : ""}${card.code !== undefined ? " code-card" : ""}`} style={{ width: shape.props.w, height: shape.props.h }}>
      {editing ? (
        <textarea
          ref={box}
          aria-label="Text"
          placeholder="Write here"
          className="text-edit nowheel"
          value={shown}
          onChange={(e) => {
            draft.current = e.target.value;
            setShown(e.target.value);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            const command = e.ctrlKey || e.metaKey;
            if (e.key === "Escape" || (command && e.key === "Enter")) return (e.preventDefault(), editor.setEditingShape(null));
            const mark = command && !e.shiftKey && card.code === undefined ? { b: "**", i: "*" }[e.key.toLowerCase()] : undefined;
            if (mark) return (e.preventDefault(), toggleMark(e.currentTarget, mark));
          }}
          onPointerDown={(e) => e.stopPropagation()}
        />
      ) : (
        <div ref={laidOut}>
          <div className="text-words" style={sharp}>
            {card.code !== undefined ? (
              <CodeView code={card.text ?? ""} language={card.code} caption={card.title || (card.source ? card.source.split("/").pop()! : card.code)} onRendered={measure} onPress={() => editor.selectNone()} />
            ) : card.text ? (
              <MarkdownView text={filled} onFollow={(target) => followLink(editor, target)} onPlace={READ_ONLY ? null : (key) => placePaper(card, key)} onRendered={measure} />
            ) : (
              <span className="card-empty">Double-click to write</span>
            )}
            {card.link ? <LinkButton editor={editor} link={card.link} floating /> : null}
          </div>
        </div>
      )}
    </HTMLContainer>
  );
}

/** A control card: the variable's slider, segmented control or select, wherever it was placed, with no frame of its own. Drag it by its name. */
function ControlView({ shape, card }: { shape: CardShape; card: Card }) {
  const variable = useValue("variable", () => board.get()?.pages.find((p) => p.id === card.page)?.variables[card.control!], [card.page, card.control]);
  return (
    <HTMLContainer className="control-card" style={{ width: shape.props.w, height: shape.props.h }}>
      {variable ? <Control page={card.page} name={card.control!} variable={variable} width={shape.props.w} /> : <span className="card-failed">no variable {card.control}</span>}
    </HTMLContainer>
  );
}

/**
 * A click that was not the end of a drag: the pointer came up less than 4 px from where it went down. A drag of the card
 * can start from the same press, so the pointer-up is caught on the window instead of waiting for the element's click.
 */
function useClick(action: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const start = { x: e.clientX, y: e.clientY };
      const onUp = (up: PointerEvent) => {
        removeEventListener("pointerup", onUp, true);
        if (Math.hypot(up.clientX - start.x, up.clientY - start.y) < 4) action();
      };
      addEventListener("pointerup", onUp, true);
    },
  };
}

function ButtonView({ shape, card }: { shape: CardShape; card: Card }) {
  const editor = useEditor();
  const click = useClick(() => followLink(editor, card.link!));
  return (
    <HTMLContainer className="button-card" style={{ width: shape.props.w, height: shape.props.h }}>
      <div className="button-face" role="link" aria-label={card.button} {...click}>
        <MathText text={card.button!} />
      </div>
    </HTMLContainer>
  );
}

/** A section's own fill and line over its level's (README, "Sections"): the keywords name the ground's tint and the hairline, anything else is a CSS colour. */
function sectionLook(card: Card): CSSProperties {
  const look: CSSProperties = {};
  if (card.fill === "none") look.background = "transparent";
  else if (card.fill === "tint") look.background = "var(--section-ground)";
  else if (card.fill !== undefined) look.background = card.fill;
  if (card.border === "none") look.borderColor = "transparent";
  else if (card.border === "line") look.borderColor = "var(--line)";
  else if (card.border !== undefined) look.borderColor = card.border;
  if (card.borderWidth !== undefined) look.borderWidth = card.borderWidth;
  return look;
}

const SECTION_LEVELS = ["ground", "frame", "inner"] as const;

/** Where a section sits among the page's sections: how far its frame lies outside its box (SECTION_MARGIN, a step more per level of sections it holds, on a board with a grid) and how deep it is nested (src/core/sections.ts). */
function sectionPlace(page: string, id: string): { outset: number; depth: number } {
  const current = board.get();
  const cards = current?.pages.find((p) => p.id === page)?.cards ?? [];
  const sections: Card[] = [];
  for (const other of cards) if (other.section) sections.push(other);
  return { outset: sectionOutsets(sections, frameSpacing(!!current?.grid))[id] ?? 0, depth: sectionDepth(sectionParents(sections), id) };
}

function SectionView({ shape, card }: { shape: CardShape; card: Card }) {
  const number = useValue("group number", () => groupNumber(board.get(), card.page, card.id), [card.page, card.id]);
  const outset = useValue("section outset", () => sectionPlace(card.page, card.id).outset, [card.page, card.id]);
  const depth = useValue("section depth", () => sectionPlace(card.page, card.id).depth, [card.page, card.id]);
  const frame: CSSProperties = { left: -outset, top: -outset, right: -outset, bottom: -outset, ...sectionLook(card) };
  return (
    <HTMLContainer className="section-card" data-level={SECTION_LEVELS[Math.min(depth, 2)]} style={{ width: shape.props.w, height: shape.props.h }}>
      <div className="section-frame" style={frame} />
      <div className="section-title" style={outset ? { paddingLeft: 0, paddingRight: 0 } : undefined}>
        {number !== null ? <span className="section-number">{numberLabel(number)}</span> : null}
        <span className="section-name">
          <MathText text={card.title || card.id} />
        </span>
      </div>
    </HTMLContainer>
  );
}

function LinkButton({ editor, link, floating }: { editor: Editor; link: string; floating?: boolean }) {
  return (
    <button
      type="button"
      className={floating ? "card-link floating" : "card-link"}
      aria-label={`Go to ${link}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        followLink(editor, link);
      }}
    >
      <Link2 size={13} strokeWidth={1.8} />
    </button>
  );
}

/** A card with a title bar and a body: script outputs, embeds, papers; collapsed, the body opens as a popout below the title. */
function FramedView({ shape, card }: { shape: CardShape; card: Card }) {
  const editor = useEditor();
  const key = cardKey(card.page, card.id);
  const state = useValue("card state", () => cardStates.get()[key], [key]);
  const active = useValue("active", () => activeCard.get() === key, [key]);
  const open = useValue("open", () => openPopouts.get().includes(key), [key]);
  const figure = useValue("figure", () => figureNumber(board.get(), card.page, card.id), [card.page, card.id]);
  const [content, setContent] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const collapsed = !!card.collapsed;
  const paper = useValue("paper", () => board.get()?.look === "paper", []);
  const chrome = collapsed ? 0 : TITLE_BAR + (paper ? 0 : 3);
  const clear = card.clear ?? paper;
  useFit(card, () => content, chrome, [content]);
  const [citeTitle, setCiteTitle] = useState<string | null>(null);
  useEffect(() => {
    if (card.cite && !card.title) void citations([card.cite]).then((all) => setCiteTitle(all[card.cite!]?.short ?? null));
  }, [card.cite, card.title]);
  const toggle = () => openPopouts.set(open ? openPopouts.get().filter((k) => k !== key) : [...openPopouts.get(), key]);
  const click = useClick(() => collapsed && toggle());
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (activeCard.get() !== key || event.ctrlKey || event.metaKey || (event.target as Element).tagName === "IFRAME") return;
      if (scrollsAt(document, event.clientX, event.clientY, event.deltaX, event.deltaY, element)) event.stopPropagation();
    };
    element.addEventListener("wheel", onWheel, { passive: true });
    return () => element.removeEventListener("wheel", onWheel);
  }, [open, collapsed]);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof PointerEvent && container.current?.contains(event.target as Node)) return;
      openPopouts.set(openPopouts.get().filter((k) => k !== key));
    };
    addEventListener("keydown", close, true);
    addEventListener("pointerdown", close, true);
    return () => {
      removeEventListener("keydown", close, true);
      removeEventListener("pointerdown", close, true);
    };
  }, [open]);
  const bodyBox = (
    <div ref={body} className={collapsed ? "card-body popout pane" : "card-body"} style={collapsed ? { height: card.h } : undefined} onPointerDown={(e) => e.button !== 2 && (e.stopPropagation(), activeCard.set(key))} onClick={(e) => e.stopPropagation()}>
      <Body card={card} width={shape.props.w - (paper ? 0 : 2)} onHeight={setContent} />
    </div>
  );
  return (
    <HTMLContainer className={`card${active ? " active" : ""}${clear ? " clear" : ""}${collapsed ? " collapsed" : ""}${open ? " open" : ""}${!collapsed && !card.fixed && content !== null && content + chrome > card.h + 2 ? " cut-off" : ""}`} data-card={card.id} style={{ width: shape.props.w, height: shape.props.h }}>
      <div ref={container} className="card-inner">
        <div className="card-title" style={{ height: TITLE_BAR }} {...click}>
          {card.step ? <span className="card-step">{card.step}</span> : null}
          {figure !== null ? <span className="card-figure">Fig. {figure}.</span> : null}
          <MathText className="card-title-text" text={card.title || citeTitle || card.id} />
          {state?.running ? <span className="card-running">running</span> : null}
          {state?.error ? <span className="card-failed">failed</span> : null}
          {card.link ? <LinkButton editor={editor} link={card.link} /> : null}
          {collapsed ? <ChevronDown className="card-chevron" size={14} strokeWidth={1.8} aria-hidden /> : null}
        </div>
        {!collapsed || open ? bodyBox : null}
      </div>
    </HTMLContainer>
  );
}

/** A card on the board, drawn as its kind: a text block, a control, a button, a section, or a framed card. */
export function CardView({ shape }: { shape: CardShape }) {
  const { page, card: id } = shape.props;
  const card = useValue("card", () => findCard(page, id), [page, id]);
  if (!card) return null;
  if (card.text !== undefined) return <TextView shape={shape} card={card} />;
  if (card.control !== undefined) return <ControlView shape={shape} card={card} />;
  if (card.button !== undefined) return <ButtonView shape={shape} card={card} />;
  if (card.section) return <SectionView shape={shape} card={card} />;
  return <FramedView shape={shape} card={card} />;
}

/** Whether double-clicking the card opens it for typing: a text block, its words kept on the board or in its source file. */
export function canEdit(shape: CardShape): boolean {
  const card = findCard(shape.props.page, shape.props.card);
  return !READ_ONLY && card?.text !== undefined;
}
