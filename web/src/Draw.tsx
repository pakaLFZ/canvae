/**
 * Drawing mode: the pencil on the tool bar (P) is the pen. It opens drawing mode with the pen in hand and extends the bar, in place, with the other drawing tools (highlighter, the shapes line, arrow, rectangle and ellipse, eraser, colour, stroke width, undo and redo), and a press on the board draws instead of selecting. With another drawing tool in hand the pencil takes the pen back; with the pen in hand the pencil, or Escape, leaves the mode and folds the tools away.
 *
 * - Strokes are drawn on the page in page coordinates, over the cards, so they pan and zoom with the board; each page
 *   keeps its own in pages/<page>/drawings.json through the server, and other tabs follow by the event stream.
 * - Freehand strokes are drawn by perfect-freehand (https://github.com/steveruizok/perfect-freehand, MIT): the outline
 *   of a pressure-sensitive line round the points, filled. A stylus (Apple Pencil) gives its pressure; a mouse or a
 *   finger has its pressure simulated from speed. The highlighter is the same line at one width, translucent.
 * - The eraser takes off every stroke it touches, whole, once the press ends; the strokes it will take fade meanwhile.
 * - Mouse, touch and pencil arrive as pointer events. A second finger cancels the stroke under way and leaves the two
 *   fingers to the camera's pan and pinch (camera.ts); once a pencil has drawn, a single finger pans instead of drawing,
 *   as in tldraw's and Excalidraw's pen mode. The right and middle buttons pan as anywhere on the board.
 * - Drawing and erasing are undo steps beside the card moves (undo.ts): Cmd/Ctrl+Z, or the bar's buttons.
 * - The read-only address shows the strokes and never draws.
 *
 * The palette is step 9 of Radix Colors (https://www.radix-ui.com/colors) with the board's ink.
 */
import { atom, react } from "@tldraw/state";
import { useValue } from "@tldraw/state-react";
import { getStroke } from "perfect-freehand";
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import type { Stroke } from "../../src/core/board";
import { editor } from "./editor";
import { drawings, READ_ONLY, sendStrokeRemoval, sendStrokes, setPageStrokes, tool, viewOnly } from "./model";
import { markBar } from "./MarkBar";
import type { AdnotaeOption } from "./shared-window/adnotae-ui";
import "./shared-window/elements";
import { pushUndo, redo, undo, undoDepth } from "./undo";

export type DrawTool = Stroke["tool"] | "eraser";
type ShapeTool = "line" | "arrow" | "rect" | "ellipse";
type Point = Stroke["points"][number];

export const PALETTE: { color: string; name: string }[] = [
  { color: "#1d1d1f", name: "Ink" },
  { color: "#e5484d", name: "Red" },
  { color: "#f76b15", name: "Orange" },
  { color: "#ffc53d", name: "Amber" },
  { color: "#30a46c", name: "Green" },
  { color: "#0090ff", name: "Blue" },
  { color: "#8e4ec6", name: "Purple" },
];
export const WIDTHS = [2, 4, 8, 16];
const SHAPES = new Set<Stroke["tool"]>(["line", "arrow", "rect", "ellipse"]);
/** How near (screen px) the eraser must come to a stroke's line to take it. */
const ERASER_REACH = 6;
/** A shape dragged less than this (screen px) is a click, and draws nothing. */
const SHAPE_MIN = 3;

const STORE_KEY = "canvae.draw";
interface Choice {
  tool: DrawTool;
  shape: ShapeTool;
  color: string;
  width: number;
}
function storedChoice(): Choice {
  const fallback: Choice = { tool: "pen", shape: "rect", color: PALETTE[0]!.color, width: 4 };
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Partial<Choice>) };
  } catch {
    return fallback;
  }
}
/** The drawing tool, the last shape chosen (shown on the shapes button), the colour and the width, remembered per browser. */
export const choice = atom<Choice>("draw choice", storedChoice());
export function choose(patch: Partial<Choice>): void {
  const next = { ...choice.get(), ...patch };
  choice.set(next);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    return;
  }
}

/** The stroke being drawn, and the strokes the eraser has touched so far. */
const draft = atom<Stroke | null>("draft stroke", null);
const erasing = atom<string[]>("erasing", []);

const pageNow = () => editor.getCurrentPageId().slice("page:".length);
const byId = (a: Stroke, b: Stroke) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function addStrokes(page: string, strokes: Stroke[]): void {
  const kept = new Map<string, Stroke>();
  for (const one of drawings.get()[page] ?? []) kept.set(one.id, one);
  for (const one of strokes) kept.set(one.id, one);
  setPageStrokes(page, [...kept.values()].sort(byId));
  void sendStrokes(page, strokes);
}

function removeStrokes(page: string, ids: string[]): void {
  const gone = new Set(ids);
  setPageStrokes(page, (drawings.get()[page] ?? []).filter((one) => !gone.has(one.id)));
  void sendStrokeRemoval(page, ids);
}

// how a stroke looks

const sizeOf = (stroke: Stroke) => (stroke.tool === "highlighter" ? stroke.width * 4 + 4 : stroke.width);

/** perfect-freehand's outline as an SVG path of quadratic curves through the midpoints, after its README's getSvgPathFromStroke. */
function pathOf(outline: number[][]): string {
  if (outline.length < 4) return "";
  const mid = (a: number, b: number) => ((a + b) / 2).toFixed(2);
  const [a, b, c] = outline as [number[], number[], number[]];
  let d = `M${a[0]!.toFixed(2)},${a[1]!.toFixed(2)} Q${b[0]!.toFixed(2)},${b[1]!.toFixed(2)} ${mid(b[0]!, c[0]!)},${mid(b[1]!, c[1]!)} T`;
  for (let i = 2; i < outline.length - 1; i++) d += `${mid(outline[i]![0]!, outline[i + 1]![0]!)},${mid(outline[i]![1]!, outline[i + 1]![1]!)} `;
  return `${d}Z`;
}

function freehand(stroke: Stroke, done: boolean): string {
  const highlighter = stroke.tool === "highlighter";
  const options = {
    size: sizeOf(stroke),
    thinning: highlighter ? 0 : 0.5,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !highlighter && !stroke.pen,
    last: done,
  };
  return pathOf(getStroke(stroke.points, options));
}

function arrowHead(stroke: Stroke): string {
  const [x1, y1] = stroke.points[0]!;
  const [x2, y2] = stroke.points[stroke.points.length - 1]!;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.max(10, stroke.width * 4);
  const spread = Math.PI / 7;
  const left = [x2 - length * Math.cos(angle - spread), y2 - length * Math.sin(angle - spread)];
  const right = [x2 - length * Math.cos(angle + spread), y2 - length * Math.sin(angle + spread)];
  return `M${left[0]},${left[1]} L${x2},${y2} L${right[0]},${right[1]}`;
}

const StrokeView = memo(function StrokeView({ stroke, done, faded }: { stroke: Stroke; done: boolean; faded: boolean }) {
  const opacity = (stroke.tool === "highlighter" ? 0.35 : 1) * (faded ? 0.25 : 1);
  if (stroke.tool === "pen" || stroke.tool === "highlighter") return <path d={freehand(stroke, done)} fill={stroke.color} opacity={opacity} data-stroke={stroke.id} data-tool={stroke.tool} />;
  const [x1, y1] = stroke.points[0]!;
  const [x2, y2] = stroke.points[stroke.points.length - 1]!;
  const line = { fill: "none", stroke: stroke.color, strokeWidth: stroke.width, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, opacity, "data-stroke": stroke.id, "data-tool": stroke.tool };
  if (stroke.tool === "line") return <line x1={x1} y1={y1} x2={x2} y2={y2} {...line} />;
  if (stroke.tool === "arrow") return <path d={`M${x1},${y1} L${x2},${y2} ${arrowHead(stroke)}`} {...line} />;
  if (stroke.tool === "rect") return <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} {...line} />;
  return <ellipse cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} rx={Math.abs(x2 - x1) / 2} ry={Math.abs(y2 - y1) / 2} {...line} />;
});

// what the eraser touches

/** The line a stroke follows, as a polyline in page coordinates. */
function polylineOf(stroke: Stroke): [number, number][] {
  const [x1, y1] = stroke.points[0]!;
  const [x2, y2] = stroke.points[stroke.points.length - 1]!;
  if (stroke.tool === "line" || stroke.tool === "arrow") return [[x1, y1], [x2, y2]];
  if (stroke.tool === "rect") return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
  const out: [number, number][] = [];
  if (stroke.tool === "ellipse") {
    for (let i = 0; i <= 64; i++) {
      const t = (i / 64) * Math.PI * 2;
      out.push([(x1 + x2) / 2 + (Math.abs(x2 - x1) / 2) * Math.cos(t), (y1 + y2) / 2 + (Math.abs(y2 - y1) / 2) * Math.sin(t)]);
    }
    return out;
  }
  for (const [x, y] of stroke.points) out.push([x, y]);
  return out;
}

function distanceToSegment(p: { x: number; y: number }, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / length)) : 0;
  return Math.hypot(p.x - (a[0] + t * dx), p.y - (a[1] + t * dy));
}

function touches(stroke: Stroke, p: { x: number; y: number }, reach: number): boolean {
  const line = polylineOf(stroke);
  const near = reach + sizeOf(stroke) / 2;
  if (line.length === 1) return Math.hypot(p.x - line[0]![0], p.y - line[0]![1]) <= near;
  for (let i = 0; i < line.length - 1; i++) if (distanceToSegment(p, line[i]!, line[i + 1]!) <= near) return true;
  return false;
}

// the gestures of drawing mode

/** Once a pencil has drawn in this tab, a single finger pans instead of drawing. */
let pencilSeen = false;

function drawGestures(surface: SVGSVGElement): () => void {
  const fingers = new Set<number>();
  let press: { id: number; kind: "draw" | "erase" | "pan"; x: number; y: number; at: { x: number; y: number } } | null = null;
  const toPage = (event: PointerEvent) => editor.screenToPage({ x: event.clientX, y: event.clientY });
  const pointOf = (event: PointerEvent): Point => {
    const at = toPage(event);
    const pressure = event.pointerType === "pen" ? Math.round(Math.max(0.05, Math.min(1, event.pressure || 0.5)) * 100) / 100 : 0.5;
    return [Math.round(at.x * 10) / 10, Math.round(at.y * 10) / 10, pressure];
  };
  const stop = () => {
    press = null;
    draft.set(null);
    erasing.set([]);
  };
  const eraseAlong = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const zoom = editor.getZoomLevel();
    const taken = new Set(erasing.get());
    const strokes = drawings.get()[pageNow()] ?? [];
    const steps = Math.max(1, Math.ceil((Math.hypot(to.x - from.x, to.y - from.y) * zoom) / 4));
    for (let i = 0; i <= steps; i++) {
      const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
      for (const one of strokes) if (!taken.has(one.id) && touches(one, p, ERASER_REACH / zoom)) taken.add(one.id);
    }
    if (taken.size !== erasing.get().length) erasing.set([...taken]);
  };
  const finishStroke = () => {
    const stroke = draft.get();
    draft.set(null);
    if (!stroke) return;
    const first = stroke.points[0]!;
    const last = stroke.points[stroke.points.length - 1]!;
    if (SHAPES.has(stroke.tool) && Math.hypot(last[0] - first[0], last[1] - first[1]) * editor.getZoomLevel() < SHAPE_MIN) return;
    const page = pageNow();
    addStrokes(page, [stroke]);
    markStroke(page, stroke.id);
    pushUndo({ undo: () => removeStrokes(page, [stroke.id]), redo: () => addStrokes(page, [stroke]) });
  };
  const finishErasing = () => {
    const ids = erasing.get();
    erasing.set([]);
    if (!ids.length) return;
    const page = pageNow();
    const gone = (drawings.get()[page] ?? []).filter((one) => ids.includes(one.id));
    removeStrokes(page, ids);
    pushUndo({ undo: () => addStrokes(page, gone), redo: () => removeStrokes(page, ids) });
  };
  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    if (event.pointerType === "touch") {
      fingers.add(event.pointerId);
      if (fingers.size > 1) return stop();
    }
    event.preventDefault();
    event.stopPropagation();
    try {
      surface.setPointerCapture(event.pointerId);
    } catch {
      // a pointer that is already gone draws nothing more
    }
    if (event.pointerType === "pen") pencilSeen = true;
    const at = toPage(event);
    const { tool: chosen, color, width } = choice.get();
    if (event.pointerType === "touch" && pencilSeen) {
      press = { id: event.pointerId, kind: "pan", x: event.clientX, y: event.clientY, at };
      return;
    }
    if (chosen === "eraser") {
      press = { id: event.pointerId, kind: "erase", x: event.clientX, y: event.clientY, at };
      return eraseAlong(at, at);
    }
    press = { id: event.pointerId, kind: "draw", x: event.clientX, y: event.clientY, at };
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const point = pointOf(event);
    draft.set({ id, tool: chosen, color, width, points: SHAPES.has(chosen) ? [point, point] : [point], ...(event.pointerType === "pen" ? { pen: true } : {}) });
  };
  const onMove = (event: PointerEvent) => {
    if (!press || event.pointerId !== press.id) return;
    if (press.kind === "pan") {
      const camera = editor.getCamera();
      editor.setCamera({ x: camera.x + (event.clientX - press.x) / camera.z, y: camera.y + (event.clientY - press.y) / camera.z, z: camera.z }, { immediate: true });
      press = { ...press, x: event.clientX, y: event.clientY };
      return;
    }
    const coalesced = event.getCoalescedEvents?.() ?? [];
    const moves = coalesced.length ? coalesced : [event];
    if (press.kind === "erase") {
      let from = press.at;
      for (const move of moves) {
        const to = toPage(move);
        eraseAlong(from, to);
        from = to;
      }
      press = { ...press, at: from };
      return;
    }
    const stroke = draft.get();
    if (!stroke) return;
    if (SHAPES.has(stroke.tool)) return draft.set({ ...stroke, points: [stroke.points[0]!, pointOf(event)] });
    const points = [...stroke.points];
    for (const move of moves) points.push(pointOf(move));
    draft.set({ ...stroke, points });
  };
  const onUp = (event: PointerEvent) => {
    fingers.delete(event.pointerId);
    if (!press || event.pointerId !== press.id) return;
    const kind = press.kind;
    press = null;
    if (kind === "draw") finishStroke();
    if (kind === "erase") finishErasing();
  };
  const onCancel = (event: PointerEvent) => {
    fingers.delete(event.pointerId);
    if (press && event.pointerId === press.id) stop();
  };
  surface.addEventListener("pointerdown", onDown);
  surface.addEventListener("pointermove", onMove);
  surface.addEventListener("pointerup", onUp);
  surface.addEventListener("pointercancel", onCancel);
  return () => {
    surface.removeEventListener("pointerdown", onDown);
    surface.removeEventListener("pointermove", onMove);
    surface.removeEventListener("pointerup", onUp);
    surface.removeEventListener("pointercancel", onCancel);
    stop();
  };
}

/** The strokes of the page in view, over the cards; in drawing mode it also takes the presses that draw. */
export function DrawingLayer() {
  const page = useValue("drawing page", () => pageNow(), []);
  const strokes = useValue("page strokes", () => drawings.get()[page] ?? [], [page]);
  const current = useValue(draft);
  const fading = useValue(erasing);
  const active = useValue("drawing", () => tool.get() === "draw" && !READ_ONLY && !viewOnly.get(), []);
  const eraser = useValue("erasing tool", () => choice.get().tool === "eraser", []);
  const surface = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  useLayoutEffect(
    () =>
      react("place the drawing", () => {
        const { x, y, z } = editor.getCamera();
        layer.current?.setAttribute("transform", `scale(${z}) translate(${x} ${y})`);
      }),
    [],
  );
  useEffect(() => (active ? drawGestures(surface.current!) : undefined), [active]);
  const faded = new Set(fading);
  return (
    <svg ref={surface} className={`drawing-layer${active ? " active" : ""}${eraser ? " erasing" : ""}`} aria-hidden="true">
      <g ref={layer}>
        {strokes.map((stroke) => (
          <StrokeView key={stroke.id} stroke={stroke} done faded={faded.has(stroke.id)} />
        ))}
        {current ? <StrokeView stroke={current} done={false} faded={false} /> : null}
      </g>
    </svg>
  );
}

// the marks a comment takes

/** The strokes drawn on a page since the last comment on them was sent: what Send to agent sends. */
const marked = atom<{ page: string; ids: string[] }>("strokes not sent", { page: "", ids: [] });

export function markedStrokes(page: string): Stroke[] {
  const { page: on, ids } = marked.get();
  if (on !== page) return NONE;
  const wanted = new Set(ids);
  const found: Stroke[] = [];
  for (const stroke of drawings.get()[page] ?? []) if (wanted.has(stroke.id)) found.push(stroke);
  return found.length ? found : NONE;
}
const NONE: Stroke[] = [];

export function forgetMarked(): void {
  if (marked.get().ids.length) marked.set({ page: "", ids: [] });
}

function markStroke(page: string, id: string): void {
  const { page: on, ids } = marked.get();
  marked.set({ page, ids: on === page ? [...ids, id] : [id] });
}

/** The box round some strokes, their thickness included, in page coordinates. */
export function boundsOf(strokes: Stroke[]): [number, number, number, number] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const stroke of strokes) {
    const half = sizeOf(stroke) / 2;
    for (const [x, y] of polylineOf(stroke)) {
      left = Math.min(left, x - half);
      top = Math.min(top, y - half);
      right = Math.max(right, x + half);
      bottom = Math.max(bottom, y + half);
    }
  }
  return [left, top, right - left, bottom - top];
}

// the second row

const REDO = '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.500 5.500 0 0 0 4 14.500 5.500 5.500 0 0 0 9.500 20H13"/>';

/**
 * Colour, thickness, undo, redo, Send to agent and ×, in the row canvae shares with folio and narro. In a browser it
 * stands over the tool bar; in the desktop app it is the second row under the top one.
 */
export function DrawOptions() {
  const { tool: current, color, width } = useValue(choice);
  const on = useValue("drawing", () => tool.get() === "draw", []);
  const steps = useValue(undoDepth);
  const page = useValue("page", () => editor.getCurrentPageId(), []);
  const ready = useValue("ready", () => markedStrokes(page.slice("page:".length)).length > 0, [page]);
  const other = useRef<HTMLInputElement>(null);
  const colours = PALETTE.map((entry) => ({ value: entry.color, label: entry.name, colour: entry.color }));
  if (!PALETTE.some((entry) => entry.color === color.toLowerCase())) colours.push({ value: color, label: "Any colour", colour: color });
  const items: AdnotaeOption[] = current === "eraser" ? [] : [
    { kind: "choice", name: "color", label: "Colour", value: color, choices: colours },
    { kind: "button", name: "other-colour", label: "Any colour", icon: "plus" },
    { kind: "choice", name: "width", label: "Thickness", value: width, choices: WIDTHS.map((w) => ({ value: w, label: `Stroke width ${w}`, thick: Math.min(12, w) })) },
  ];
  if (LINES.has(current)) items.unshift({ kind: "choice", name: "tool", label: "Shape", value: current, choices: [{ value: "line", label: "Line", icon: "line" }, { value: "ellipse", label: "Ellipse", icon: "ellipse" }] });
  if (steps.undo) items.push({ kind: "button", name: "undo", label: "Undo", icon: "undo" });
  if (steps.redo) items.push({ kind: "button", name: "redo", label: "Redo", icon: REDO });
  const press = ({ detail }: CustomEvent<{ name: string }>) => {
    if (detail.name === "undo") void undo();
    if (detail.name === "redo") void redo();
    if (detail.name === "other-colour") other.current?.click();
  };
  return (
    <>
      <adnotae-options
        shown={on ? { label: "Drawing options", items, send: ready } : null}
        onadnotae-option={({ detail }) => choose(detail.name === "tool" ? { tool: detail.value as DrawTool, shape: detail.value as ShapeTool } : { [detail.name]: detail.value })}
        onadnotae-press={press}
        onadnotae-send-now={() => markBar.send()}
        onadnotae-finish={() => (forgetMarked(), tool.set("select"))}
      />
      <input ref={other} type="color" hidden aria-label="Any colour" value={color} onChange={(event) => choose({ color: event.target.value })} />
    </>
  );
}
const LINES = new Set<DrawTool>(["line", "ellipse"]);
