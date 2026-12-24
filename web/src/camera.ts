/**
 * The camera's gestures and its place on the screen, taken from tldraw (@tldraw/editor 5.6, MIT:
 * src/lib/hooks/useGestureEvents.ts, src/lib/utils/normalizeWheel.ts, the Editor's wheel and pinch handling, and
 * DefaultCanvas.tsx's "position layers"), whose board moves smoothly under a trackpad or fingers where React Flow's
 * d3-zoom did not:
 *
 * - The wheel pans; with Ctrl or Cmd held (Chrome's and Firefox's trackpad pinch) it zooms about the pointer.
 * - Safari's pinch, on a Mac trackpad or an iPad, arrives as Safari's gesture events and zooms and pans at once.
 * - Elsewhere two fingers on a touch screen pan until they spread or close enough to say they zoom.
 * - Wheel and pinch events wait for the next animation frame and move the camera once per frame, however many came.
 * - The camera is written straight onto the board's layer as a CSS transform: no React render on the way.
 */
import { computed, isUninitialized, react } from "@tldraw/state";
import { editor, MAX_ZOOM, MIN_ZOOM, type Box } from "./editor";

/** The largest zoom one wheel event may make, in hundredths. */
const MAX_ZOOM_STEP = 10;
/** How far (screen px) two fingers must spread or close to say they zoom, how far their middle must move to say they pan, and how far they must spread while panning to switch to zooming. */
const ZOOM_SPREAD = 24;
const PAN_TRAVEL = 16;
const ZOOM_SPREAD_WHILE_PANNING = 64;

type Step = { kind: "pan"; dx: number; dy: number } | { kind: "zoom"; x: number; y: number; dz: number } | { kind: "pinch"; x: number; y: number; dx: number; dy: number; z: number };

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

const waiting: Step[] = [];
let nextFrame = 0;

/** Apply every step that arrived since the last frame, in order, as one move of the camera. */
function moveCamera(): void {
  nextFrame = 0;
  const steps = waiting.splice(0);
  let { x, y, z } = editor.getCamera();
  for (const step of steps) {
    if (step.kind === "pan") {
      x += step.dx / z;
      y += step.dy / z;
    } else if (step.kind === "zoom") {
      const next = clampZoom(z + step.dz * z);
      x += step.x / next - step.x / z;
      y += step.y / next - step.y / z;
      z = next;
    } else {
      const next = clampZoom(step.z);
      x += step.dx / z - step.x / z + step.x / next;
      y += step.dy / z - step.y / z + step.y / next;
      z = next;
    }
  }
  editor.touchCamera();
  editor.setCamera({ x, y, z }, { immediate: true });
}

function wait(step: Step): void {
  waiting.push(step);
  if (!nextFrame) nextFrame = requestAnimationFrame(moveCamera);
}

/** Safari's own pinch event. */
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}


/**
 * Two fingers (or Safari's pinch) on the board: a tracker that decides whether they zoom or pan and moves the camera.
 * `local` turns a window point into a point of the board's screen. The board's canvas and every card frame use it,
 * so a pinch or a two-finger pan over a card moves the board exactly as it does over empty canvas.
 */
export function pinchTracker(local: (clientX: number, clientY: number) => { x: number; y: number }) {
  let pinch: "not sure" | "zooming" | "panning" = "not sure";
  let startSpread = 1;
  let spread = 0;
  const startMiddle = { x: 0, y: 0 };
  const lastMiddle = { x: 0, y: 0 };
  let startZoom = 1;
  const decide = () => {
    if (pinch === "zooming") return;
    const spreadMoved = Math.abs(spread - startSpread);
    const middleMoved = Math.hypot(lastMiddle.x - startMiddle.x, lastMiddle.y - startMiddle.y);
    if (pinch === "not sure") {
      if (spreadMoved > ZOOM_SPREAD) pinch = "zooming";
      else if (middleMoved > PAN_TRAVEL) pinch = "panning";
    } else if (spreadMoved > ZOOM_SPREAD_WHILE_PANNING) pinch = "zooming";
  };
  const begin = (middle: { x: number; y: number }, distance: number) => {
    pinch = "not sure";
    startMiddle.x = lastMiddle.x = middle.x;
    startMiddle.y = lastMiddle.y = middle.y;
    startSpread = Math.max(distance, 1);
    spread = distance;
    startZoom = editor.getZoomLevel();
  };
  const step = (middle: { x: number; y: number }, zoom: number) => {
    const dx = middle.x - lastMiddle.x;
    const dy = middle.y - lastMiddle.y;
    lastMiddle.x = middle.x;
    lastMiddle.y = middle.y;
    decide();
    const at = local(middle.x, middle.y);
    if (pinch === "zooming") wait({ kind: "pinch", ...at, dx, dy, z: zoom });
    else if (pinch === "panning") wait({ kind: "pinch", ...at, dx, dy, z: startZoom });
  };

  return {
    begin,
    step,
    setSpread: (next: number) => {
      spread = next;
    },
    zoomFor: (next: number) => clampZoom(startZoom * (next / startSpread)),
    zooming: () => {
      pinch = "zooming";
    },
    end: () => {
      pinch = "not sure";
    },
  };
}

/** A window point as a point of the board's screen. */
export function boardPoint(clientX: number, clientY: number): { x: number; y: number } {
  const screen = editor.screen.get();
  return { x: clientX - screen.x, y: clientY - screen.y };
}

/** Take the wheel, Safari's pinch and two-finger touches on `canvas` for the camera. */
export function cameraGestures(canvas: HTMLElement): () => void {
  const local = (clientX: number, clientY: number) => {
    const screen = editor.screen.get();
    return { x: clientX - screen.x, y: clientY - screen.y };
  };

  const onWheel = (event: WheelEvent) => {
    if ((event.target as Element | null)?.closest?.(".nowheel")) return;
    event.preventDefault();
    event.stopPropagation();
    let dx = Number.isFinite(event.deltaX) ? event.deltaX : 0;
    let dy = Number.isFinite(event.deltaY) ? event.deltaY : 0;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
      dx *= 16;
      dy *= 16;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      const dz = -(Math.abs(dy) > MAX_ZOOM_STEP ? MAX_ZOOM_STEP * Math.sign(dy) : dy) / 100;
      if (dz) wait({ kind: "zoom", ...local(event.clientX, event.clientY), dz });
      return;
    }
    if (event.shiftKey && !/mac|iphone|ipad/i.test(navigator.userAgent)) {
      dx = dy;
      dy = 0;
    }
    if (dx || dy) wait({ kind: "pan", dx: -dx, dy: -dy });
  };

  const tracker = pinchTracker(local);
  const { begin, step } = tracker;
  const setSpread = tracker.setSpread;
  const fingers = (event: TouchEvent) => {
    const [a, b] = [event.touches[0], event.touches[1]];
    return { middle: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }, distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) };
  };
  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 2) return;
    const { middle, distance } = fingers(event);
    begin(middle, distance);
  };
  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length < 2) return;
    const { middle, distance } = fingers(event);
    setSpread(distance);
    step(middle, tracker.zoomFor(distance));
  };

  const onGestureStart = (event: Event) => {
    const gesture = event as GestureEvent;
    event.preventDefault();
    event.stopPropagation();
    begin({ x: gesture.clientX, y: gesture.clientY }, 1);
    tracker.zooming();
  };
  const onGestureChange = (event: Event) => {
    const gesture = event as GestureEvent;
    event.preventDefault();
    event.stopPropagation();
    setSpread(gesture.scale);
    step({ x: gesture.clientX, y: gesture.clientY }, tracker.zoomFor(gesture.scale));
  };
  const onGestureEnd = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    tracker.end();
  };

  const gestures = !/iphone|ipad/i.test(navigator.userAgent) && "GestureEvent" in window;
  canvas.addEventListener("wheel", onWheel, { passive: false });
  if (gestures) {
    canvas.addEventListener("gesturestart", onGestureStart);
    canvas.addEventListener("gesturechange", onGestureChange);
    canvas.addEventListener("gestureend", onGestureEnd);
  } else {
    canvas.addEventListener("touchstart", onTouchStart);
    canvas.addEventListener("touchmove", onTouchMove);
  }
  return () => {
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("gesturestart", onGestureStart);
    canvas.removeEventListener("gesturechange", onGestureChange);
    canvas.removeEventListener("gestureend", onGestureEnd);
    canvas.removeEventListener("touchstart", onTouchStart);
    canvas.removeEventListener("touchmove", onTouchMove);
    cancelAnimationFrame(nextFrame);
    nextFrame = 0;
    waiting.length = 0;
  };
}

/** Write the camera onto `layer` (React Flow's viewport) whenever it changes, in React Flow's own form, so a later render of React Flow writes the same thing. */
export function placeLayer(layer: HTMLElement): () => void {
  return react("place the board", () => {
    const { x, y, z } = editor.getCamera();
    layer.style.transform = `translate(${x * z}px,${y * z}px) scale(${z})`;
  });
}

/** How far around the screen, in viewports, a card off the screen keeps its content laid out, so a pan brings it back without a pop. */
const CULL_MARGIN = 0.5;
/** Below this zoom at rest every card shows a picture instead of live content: a chart its picture, an HTML card its poster or cover, no live frame. */
export const FAR_ZOOM = 0.3;

const outside = (x: number, y: number, w: number, h: number, view: Box, gx: number, gy: number) => x > view.maxX + gx || x + w < view.minX - gx || y > view.maxY + gy || y + h < view.minY - gy;

/**
 * The page cards on screen are drawn; a card off the screen is hidden (`visibility: hidden`), and one more than half a viewport off has its content skipped too (`content-visibility: hidden`), as tldraw culls its shapes: the browser then neither styles, lays out nor paints anything inside it. A card's content is skipped only once the camera rests, so a pan back and forth over the margin lays nothing out again. Both keep the card's size and the layout its content had, so charts and frames, which measure themselves, see no change of size and keep their state (`display: none` would tell their observers 0 x 0 and redraw them on return). A card whose popout is open is always drawn, since its popout reaches past its box.
 */
export function cullCards(root: HTMLElement, keep: (id: string) => boolean): () => void {
  const culled = new Map<string, "hidden" | "skipped">();
  const stop = react("cull cards off the screen", () => {
    const view = editor.getViewportPageBounds();
    const culling = !document.documentElement.classList.contains("no-cull");
    const resting = editor.getCameraState() === "idle";
    const gx = view.w * CULL_MARGIN;
    const gy = view.h * CULL_MARGIN;
    const seen = new Set<string>();
    for (const shape of editor.pageShapes.get()) {
      seen.add(shape.id);
      const { x, y } = shape;
      const { w, h } = shape.props;
      let state: "hidden" | "skipped" | undefined;
      if (culling && !keep(shape.id) && outside(x, y, w, h, view, 0, 0)) state = outside(x, y, w, h, view, gx, gy) && (resting || culled.get(shape.id) === "skipped") ? "skipped" : "hidden";
      if (state === culled.get(shape.id)) continue;
      const shell = root.querySelector<HTMLElement>(`.shape-shell[data-shape-id="${CSS.escape(shape.id)}"]`);
      if (!shell) continue;
      shell.style.visibility = state ? "hidden" : "";
      shell.style.contentVisibility = state === "skipped" ? "hidden" : "";
      if (state) culled.set(shape.id, state);
      else culled.delete(shape.id);
    }
    for (const id of culled.keys()) if (!seen.has(id)) culled.delete(id);
  });
  return stop;
}

/** Whether the camera last came to rest zoomed out below FAR_ZOOM; kept while it moves, and never while the server measures or photographs the board. */
export const zoomedOut = computed<boolean>("zoomed out at rest", (before) => {
  if (document.documentElement.classList.contains("no-cull")) return false;
  if (editor.getCameraState() === "moving" && !isUninitialized(before)) return before;
  return editor.getZoomLevel() < FAR_ZOOM;
});
