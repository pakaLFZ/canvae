/**
 * The canvas, drawn by React Flow (@xyflow/react, MIT): it drags the selected cards and draws the resize handles. The
 * camera is not React Flow's: camera.ts takes the wheel and the pinch as tldraw does and writes the camera onto React
 * Flow's viewport itself, and React Flow is told where the camera is once it rests. Every card and thread header is a
 * node made from the editor's shapes (editor.ts); what the board decides itself happens here:
 *
 * - Selection, as in tldraw: a press on a card selects it (Shift adds or removes it), a drag on empty canvas selects
 *   every card it crosses, a click on empty canvas clears the selection. groups.ts widens a selection to whole groups.
 * - A press that an element inside a card takes for itself (it stops the pointer-down: a slider, a text box, a card's
 *   body, the text of a code card) neither selects nor drags the card.
 * - A right- or middle-button drag pans the board anywhere on it, and so does a left-button drag with the Hand tool; a
 *   right press that did not move opens the menu.
 * - A dragged card snaps its edges and centre to the other cards' within 4 screen px, with blue guides, unless Cmd/Ctrl
 *   is held; on a board with a grid it snaps to the columns and rows instead, and so does a resize.
 * - A move or resize is written back once it ends, and kept for undo as one step.
 * - Arrows run from card to card, border to border.
 *
 * For speed while the board moves, as in tldraw: the camera moves once per animation frame, a card off the screen is not
 * drawn (`visibility: hidden`, and `content-visibility: hidden` past half a viewport; never while the server measures or photographs the board), and nothing under the
 * pointer is hit-tested while the camera moves: a clear shield lies over the cards then, which costs one element's style
 * where turning off the cards' own hit-testing cost every element's. A chart shows a picture of itself while the camera
 * moves (chartStage.ts), and whatever else a new place or zoom asks for waits in the quiet queue (quiet.ts).
 */
import { atom, computed } from "@tldraw/state";
import { useValue } from "@tldraw/state-react";
import { NodeResizer, ReactFlow, useReactFlow, useStore, useStoreApi, ViewportPortal, type Node, type NodeChange, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { columnAt, columnX, spanOf, spanWidth, toRow } from "../../src/core/grid";
import { frameSpacing, sectionDepth, sectionOutsets, sectionParents, SECTION_MARGIN, SECTION_NEST_STEP } from "../../src/core/sections";
import { cameraGestures, cullCards, placeLayer } from "./camera";
import { carryAlong, endCarry, isCarried, startCarry } from "./carry";
import { canEdit, CardView, findCard, gridFor } from "./CardShape";
import { Box, boxOf, CARD, editor, type CardShape, type Shape, type ShapeId, type ShapePatch, type ThreadShape } from "./editor";
import { enterGroup, groupFrames, unitOfCard } from "./groups";
import { board, cardKey, enteredGroup, openPopouts, READ_ONLY, saveCard, shapeIdOf, viewOnly } from "./model";
import { editText } from "./textEditing";
import { ThreadView } from "./ThreadShape";
import { pushUndo, together, type Step } from "./undo";

type ShapeNode = Node<{ shape: Shape }, "card" | "thread">;
type Line = { x1: number; y1: number; x2: number; y2: number };

const SNAP_PX = 4;
const CLICK_PX = 4;
const MIN_SIZE = 24;
const SNAP_BLUE = "#0a84ff";

const snapLines = atom<Line[]>("snap lines", []);
const brush = atom<Box | null>("brush", null);
/** Whether a button is down to pan, moved yet or not: a live frame under the pointer must not take the moves. */
const panning = atom<boolean>("panning", false);

const editable = () => !READ_ONLY && !viewOnly.get() && editor.tool.get() === "select";

// nodes

const kept = new Map<ShapeId, { shape: Shape; selected: boolean; lifted: boolean; draggable: boolean; layer: number; outset: number; node: ShapeNode }>();

/** The nodes React Flow draws, one per shape of the page in view; a node whose shape and state did not change keeps its object, so React Flow skips it. */
/** Sections lie under the cards, a nested section over the section holding it, so its own fill and frame show above its parent's ground. */
const SECTION_LAYERS = 64;

/** Each section's layer and how far its frame lies outside its box, which the node carries as `--frame-outset` so the selection outline and the resize handles sit on the frame the user sees, not on the box inside it. */
function sectionLayers(page: string): { layers: Record<string, number>; outsets: Record<string, number> } {
  const current = board.get();
  const sections: { id: string; x: number; y: number; w: number; h: number }[] = [];
  for (const card of current?.pages.find((p) => p.id === page)?.cards ?? []) if (card.section) sections.push(card);
  const parents = sectionParents(sections);
  const layers: Record<string, number> = {};
  for (const section of sections) layers[section.id] = Math.min(sectionDepth(parents, section.id), SECTION_LAYERS - 1);
  return { layers, outsets: sectionOutsets(sections, frameSpacing(!!current?.grid)) };
}

const nodes = computed("nodes", () => {
  const selected = new Set(editor.selected.get());
  const { layers, outsets } = sectionLayers(editor.getCurrentPageId().slice("page:".length));
  const open = new Set(openPopouts.get());
  const editing = editor.editing.get();
  const draggable = editable();
  const out: ShapeNode[] = [];
  for (const shape of editor.pageShapes.get()) {
    const isSelected = selected.has(shape.id);
    const lifted = shape.type === CARD && (open.has(cardKey(shape.props.page, shape.props.card)) || editing === shape.id);
    const before = kept.get(shape.id);
    const section = shape.type === CARD && shape.props.section;
    const layer = section ? (layers[shape.props.card] ?? 0) : SECTION_LAYERS;
    const outset = section ? (outsets[shape.props.card] ?? 0) : 0;
    if (before && before.shape === shape && before.selected === isSelected && before.lifted === lifted && before.draggable === draggable && before.layer === layer && before.outset === outset) {
      out.push(before.node);
      continue;
    }
    const node: ShapeNode = {
      id: shape.id,
      type: shape.type,
      position: { x: shape.x, y: shape.y },
      width: shape.props.w,
      height: shape.props.h,
      measured: { width: shape.props.w, height: shape.props.h },
      data: { shape },
      selected: isSelected,
      draggable,
      zIndex: lifted ? 1000 : layer,
      ...(outset ? { style: { "--frame-outset": `${outset}px` } as CSSProperties } : {}),
    };
    kept.set(shape.id, { shape, selected: isSelected, lifted, draggable, layer, outset, node });
    out.push(node);
  }
  return out;
});

// pressing, selecting, editing

/** Whether the press now under way reached a card's own shell, so the card may be selected and dragged; a press an element inside the card took for itself never does. A control's parts ([data-control], marked nodrag for React Flow) still get the mouse press their library opens on. */
let pressReachedShell = false;

/** The cards a click on a card selects: its outermost group, or the member of the entered group that holds it, or the card alone (groups.ts). */
function unitOf(shape: Shape): ShapeId[] {
  if (shape.type !== CARD) return [shape.id];
  const { page, card } = shape.props;
  const ids: ShapeId[] = [];
  for (const member of unitOfCard(page, card).cards) ids.push(shapeIdOf(page, member));
  return ids;
}

function pressShape(event: ReactPointerEvent, shape: Shape): void {
  pressReachedShell = true;
  if (event.button !== 0 || editor.tool.get() !== "select") return;
  const selected = editor.getSelectedShapeIds();
  if (event.shiftKey) return editor.setSelectedShapes(selected.includes(shape.id) ? selected.filter((id) => id !== shape.id) : [...selected, shape.id]);
  if (!selected.includes(shape.id)) return editor.select(shape.id);
  if (selected.length === unitOf(shape).length) return;
  const from = { x: event.clientX, y: event.clientY };
  const onUp = (up: PointerEvent) => {
    removeEventListener("pointerup", onUp, true);
    if (Math.hypot(up.clientX - from.x, up.clientY - from.y) < CLICK_PX) editor.setSelectedShapes(unitOf(shape));
  };
  addEventListener("pointerup", onUp, true);
}

function doubleClickShape(event: ReactMouseEvent, shape: Shape): void {
  if (shape.type !== CARD || editor.tool.get() !== "select") return;
  if (enterGroup(editor, shape)) return;
  if (editable() && canEdit(shape) && editor.getEditingShapeId() !== shape.id) editText(shape, { x: event.clientX, y: event.clientY });
}

function Shell({ shape, children }: { shape: Shape; children: ReactNode }) {
  return (
    <div className="shape-shell" data-shape-id={shape.id} onPointerDown={(event) => pressShape(event, shape)} onDoubleClick={(event) => doubleClickShape(event, shape)}>
      {children}
    </div>
  );
}

// moving and resizing

let moveStart: Map<ShapeId, Box> | null = null;
let resizeStart: { id: ShapeId; box: Box } | null = null;
/** Cmd/Ctrl held: a drag does not snap. */
let snapOff = false;

const rounded = (box: Box) => ({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });

/** Write back the cards whose box changed since `started`, as one undo step. A card moved as part of a whole item on a threaded page is the layout's to place, so its move is not written. The cards a section carried (`carried`, with where they stood) are moved by the server with it; undo and redo put each of them back by itself, so a card lying where the section was dropped is not taken along. */
function saveChanged(started: Map<ShapeId, Box>, carried: Map<ShapeId, Box> = new Map()): void {
  const alone = carried.size ? { from: "undo", carry: false } : { from: "undo" };
  const steps: Step[] = [];
  for (const [id, before] of [...started, ...carried]) {
    const shape = editor.getShape(id);
    if (!shape || shape.type !== CARD) continue;
    const from = rounded(before);
    const to = rounded(boxOf(shape));
    if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) continue;
    const { page, card } = shape.props;
    const collapsed = !!findCard(page, card)?.collapsed;
    const send = (box: typeof to) => (collapsed ? { x: box.x, y: box.y, w: box.w } : box);
    if (!carried.has(id)) void saveCard(page, card, send(to));
    steps.push({ undo: () => void saveCard(page, card, { ...send(from), ...alone }), redo: () => void saveCard(page, card, { ...send(to), ...alone }) });
  }
  if (steps.length) pushUndo(together(steps));
}

function startMove(dragged: ShapeNode[]): void {
  moveStart = new Map();
  for (const node of dragged) {
    const shape = editor.getShape(node.id);
    if (shape) moveStart.set(shape.id, boxOf(shape));
  }
  startCarry(moveStart);
  editor.interaction.set("translating");
}

function endMove(): void {
  editor.interaction.set("idle");
  snapLines.set([]);
  if (moveStart) {
    const carried = endCarry(moveStart);
    saveChanged(moveStart, carried);
  }
  moveStart = null;
}

/** The best offset (at most `reach`) that lines one of `edges` up with one of `targets`, and where. */
function nearest(edges: number[], targets: number[], reach: number): { by: number; at: number } | null {
  let best: { by: number; at: number } | null = null;
  for (const edge of edges) for (const target of targets) if (Math.abs(target - edge) <= reach && (!best || Math.abs(target - edge) < Math.abs(best.by))) best = { by: target - edge, at: target };
  return best;
}

/** Where dragged shapes land: on the grid of a grid board, else lined up with the other cards when one is near. */
function placeMoves(moves: Map<ShapeId, { x: number; y: number }>): ShapePatch[] {
  const patches: ShapePatch[] = [];
  const page = editor.getCurrentPageId().slice("page:".length);
  const grid = gridFor(page);
  if (grid || snapOff) {
    for (const [id, at] of moves) {
      const card = grid && editor.getShape(id)?.type === CARD;
      patches.push(card ? { id, x: columnX(grid, columnAt(grid, at.x)), y: toRow(grid, at.y) } : { id, ...at });
    }
    snapLines.set([]);
    return patches;
  }
  const moving: Box[] = [];
  for (const [id, at] of moves) {
    const shape = editor.getShape(id);
    if (shape) moving.push(new Box(at.x, at.y, shape.props.w, shape.props.h));
  }
  const bounds = Box.union(moving);
  if (!bounds) return patches;
  const others: Box[] = [];
  for (const shape of editor.pageShapes.get()) if (!moves.has(shape.id) && !isCarried(shape.id)) others.push(boxOf(shape));
  const xs: number[] = [];
  const ys: number[] = [];
  for (const other of others) {
    xs.push(other.minX, other.midX, other.maxX);
    ys.push(other.minY, other.midY, other.maxY);
  }
  const reach = SNAP_PX / editor.getZoomLevel();
  const snapX = nearest([bounds.minX, bounds.midX, bounds.maxX], xs, reach);
  const snapY = nearest([bounds.minY, bounds.midY, bounds.maxY], ys, reach);
  const dx = snapX?.by ?? 0;
  const dy = snapY?.by ?? 0;
  for (const [id, at] of moves) patches.push({ id, x: at.x + dx, y: at.y + dy });
  const landed = new Box(bounds.x + dx, bounds.y + dy, bounds.w, bounds.h);
  const lines: Line[] = [];
  const on = (value: number, ...edges: number[]) => edges.some((edge) => Math.abs(edge - value) < 0.01);
  if (snapX) {
    const along = [landed];
    for (const other of others) if (on(snapX.at, other.minX, other.midX, other.maxX)) along.push(other);
    lines.push({ x1: snapX.at, x2: snapX.at, y1: Math.min(...along.map((b) => b.minY)), y2: Math.max(...along.map((b) => b.maxY)) });
  }
  if (snapY) {
    const along = [landed];
    for (const other of others) if (on(snapY.at, other.minY, other.midY, other.maxY)) along.push(other);
    lines.push({ y1: snapY.at, y2: snapY.at, x1: Math.min(...along.map((b) => b.minX)), x2: Math.max(...along.map((b) => b.maxX)) });
  }
  snapLines.set(lines);
  return patches;
}

/** A resized card's box: on the columns and rows of a grid board (its width a standard span), else as dragged. */
function placeResize(id: ShapeId, box: Box): ShapePatch {
  const shape = editor.getShape(id);
  const grid = shape?.type === CARD ? gridFor(shape.props.page) : null;
  if (!grid || !resizeStart) return { id, x: box.x, y: box.y, props: { w: box.w, h: box.h } };
  const start = resizeStart.box;
  const left = Math.abs(box.x - start.x) > 0.5;
  const top = Math.abs(box.y - start.y) > 0.5;
  const x = columnX(grid, columnAt(grid, box.x));
  const w = spanWidth(grid, spanOf(grid, left ? box.maxX - x : box.w));
  const y = toRow(grid, box.y);
  const h = Math.max(grid.row, toRow(grid, top ? box.maxY - y : box.h));
  return { id, x: left ? x : box.x, y, props: { w, h } };
}

function applyChanges(changes: NodeChange<ShapeNode>[]): void {
  const moves = new Map<ShapeId, { x: number; y: number }>();
  const sizes = new Map<ShapeId, { w: number; h: number }>();
  for (const change of changes) {
    if (change.type === "position" && change.position) moves.set(change.id as ShapeId, change.position);
    if (change.type === "dimensions" && change.resizing && change.setAttributes && change.dimensions) sizes.set(change.id as ShapeId, { w: change.dimensions.width, h: change.dimensions.height });
  }
  if (resizeStart) {
    const { id } = resizeStart;
    const shape = editor.getShape(id);
    if (!shape || (!moves.has(id) && !sizes.has(id))) return;
    const at = moves.get(id) ?? shape;
    const size = sizes.get(id) ?? { w: shape.props.w, h: shape.props.h };
    return editor.updateShape(placeResize(id, new Box(at.x, at.y, size.w, size.h)));
  }
  if (!moveStart) return;
  for (const id of moves.keys()) if (isCarried(id)) moves.delete(id);
  if (!moves.size) return;
  const placed = placeMoves(moves);
  editor.updateShapes([...placed, ...carryAlong(moveStart, placed)]);
}

function Resizer({ shape }: { shape: CardShape }) {
  const shown = useValue("resizable", () => editable() && editor.selected.get().length === 1 && editor.selected.get()[0] === shape.id && editor.editing.get() !== shape.id, [shape.id]);
  if (!shown) return null;
  return (
    <NodeResizer
      minWidth={MIN_SIZE}
      minHeight={MIN_SIZE}
      color={SNAP_BLUE}
      onResizeStart={() => {
        resizeStart = { id: shape.id, box: boxOf(editor.getShape(shape.id) ?? shape) };
        editor.interaction.set("resizing");
      }}
      onResizeEnd={() => {
        const started = resizeStart;
        resizeStart = null;
        editor.interaction.set("idle");
        if (started) saveChanged(new Map([[started.id, started.box]]));
      }}
    />
  );
}

function CardNode({ data }: NodeProps<ShapeNode>) {
  const shape = data.shape as CardShape;
  return (
    <Shell shape={shape}>
      <Resizer shape={shape} />
      <CardView shape={shape} />
    </Shell>
  );
}

function ThreadNode({ data }: NodeProps<ShapeNode>) {
  const shape = data.shape as ThreadShape;
  return (
    <Shell shape={shape}>
      <ThreadView shape={shape} />
    </Shell>
  );
}

const nodeTypes = { card: CardNode, thread: ThreadNode };

// what is drawn on the page besides the cards

/** Where the line from a box's centre towards `toward` leaves the box. */
function exit(box: Box, toward: { x: number; y: number }, gap: number): { x: number; y: number } {
  const dx = toward.x - box.midX;
  const dy = toward.y - box.midY;
  const reach = Math.min(dx ? (box.w / 2 + gap) / Math.abs(dx) : Infinity, dy ? (box.h / 2 + gap) / Math.abs(dy) : Infinity);
  return { x: box.midX + dx * Math.min(1, reach), y: box.midY + dy * Math.min(1, reach) };
}

function Arrows() {
  const arrows = useValue(
    "arrows",
    () => {
      const page = editor.getCurrentPageId().slice("page:".length);
      const drawn: { name: string; from: { x: number; y: number }; to: { x: number; y: number }; label?: string }[] = [];
      for (const [name, arrow] of Object.entries(board.get()?.pages.find((p) => p.id === page)?.arrows ?? {})) {
        const a = editor.getShapePageBounds(shapeIdOf(page, arrow.from));
        const b = editor.getShapePageBounds(shapeIdOf(page, arrow.to));
        if (a && b) drawn.push({ name, from: exit(a, b.center, 6), to: exit(b, a.center, 6), label: arrow.label });
      }
      return drawn;
    },
    [],
  );
  if (!arrows.length) return null;
  return (
    <svg className="board-arrows" aria-hidden="true">
      <defs>
        <marker id="board-arrow-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9" />
        </marker>
      </defs>
      {arrows.map((arrow) => (
        <g key={arrow.name}>
          <line x1={arrow.from.x} y1={arrow.from.y} x2={arrow.to.x} y2={arrow.to.y} markerEnd="url(#board-arrow-head)" />
          {arrow.label ? (
            <text x={(arrow.from.x + arrow.to.x) / 2} y={(arrow.from.y + arrow.to.y) / 2}>
              {arrow.label}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

/** The frames of the selected groups (with the groups nested in them, lighter) and of the entered group and those around it, dashed. A group's frame stands outside its cards on the sections' ladder (src/core/sections.ts): SECTION_MARGIN, and SECTION_NEST_STEP more for each level of groups it holds, with 2 px corners; its title sits above the frame line in the sections' title type. */
/** The band above a group's frame its title takes; a title whose band another frame's line crosses (a group nested 8 inside it) is left out, so only the outermost of nested frames is named. */
const GROUP_TITLE_BAND = 24;

function GroupFrames() {
  const frames = useValue(
    "group frames",
    () => {
      const page = editor.getCurrentPageId().slice("page:".length);
      const selected: string[] = [];
      for (const shape of editor.getSelectedShapes()) if (shape.type === CARD) selected.push(shape.props.card);
      if (!selected.length && !enteredGroup.get()) return [];
      board.get();
      const drawn: { name: string; title?: string; entered: boolean; nested: boolean; box: Box }[] = [];
      for (const frame of groupFrames(page, selected)) {
        const boxes: Box[] = [];
        for (const card of frame.cards) {
          const bounds = editor.getShapePageBounds(shapeIdOf(page, card));
          if (bounds) boxes.push(bounds);
        }
        const union = Box.union(boxes);
        if (!union) continue;
        const pad = SECTION_MARGIN + SECTION_NEST_STEP * frame.depth;
        drawn.push({ name: frame.name, title: frame.title, entered: frame.entered, nested: frame.nested, box: new Box(union.x - pad, union.y - pad, union.w + 2 * pad, union.h + 2 * pad) });
      }
      return drawn;
    },
    [],
  );
  if (!frames.length) return null;
  const titled = new Set<string>();
  for (const frame of frames) {
    if (!frame.title) continue;
    let crossed = false;
    for (const other of frames) if (other !== frame && other.box.y < frame.box.y && other.box.y > frame.box.y - GROUP_TITLE_BAND && other.box.x < frame.box.x + frame.box.w && frame.box.x < other.box.x + other.box.w) crossed = true;
    if (!crossed) titled.add(frame.name);
  }
  return (
    <svg className="group-frames" aria-hidden="true">
      {frames.map((frame) => (
        <g key={frame.name} className={frame.entered ? "group-frame entered" : frame.nested ? "group-frame nested" : "group-frame"}>
          <rect x={frame.box.x} y={frame.box.y} width={frame.box.w} height={frame.box.h} rx={2} />
          {titled.has(frame.name) ? (
            <text x={frame.box.x} y={frame.box.y - 6}>
              {frame.title}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

function SnapGuides() {
  const lines = useValue(snapLines);
  if (!lines.length) return null;
  return (
    <svg className="snap-guides" aria-hidden="true">
      {lines.map((line, i) => (
        <line key={i} {...line} />
      ))}
    </svg>
  );
}

/** The selecting rectangle, drawn over the canvas. */
function Brush() {
  const box = useValue(brush);
  useValue("camera while selecting", () => (box ? editor.getCamera() : null), [box]);
  if (!box) return null;
  const a = editor.pageToViewport({ x: box.minX, y: box.minY });
  const b = editor.pageToViewport({ x: box.maxX, y: box.maxY });
  return <div className="brush" style={{ left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }} />;
}

/** The clear shield over the cards while the board moves, so the browser finds it at once under the pointer and looks at no card. */
function Shield() {
  const up = useValue("shield", () => panning.get() || editor.cameraTouched.get(), []);
  return <div className="board-shield" hidden={!up} />;
}

/** The board's columns, drawn faintly only while a card is moved or resized on a grid board. */
function GridGuides() {
  const grid = useValue("grid", () => board.get()?.grid ?? null, []);
  const dragging = useValue("dragging", () => editor.interaction.get() !== "idle", []);
  const camera = useValue("camera", () => (dragging ? editor.getCamera() : null), [dragging]);
  if (!grid || !camera) return null;
  const width = editor.getViewportScreenBounds().w;
  const pitch = grid.column + grid.gutter;
  const first = Math.floor((-camera.x - grid.margin) / pitch) - 1;
  const last = Math.ceil((width / camera.z - camera.x - grid.margin) / pitch) + 1;
  const bands = [];
  for (let k = first; k <= last; k++) bands.push(<rect key={k} x={(grid.margin + k * pitch + camera.x) * camera.z} y={0} width={grid.column * camera.z} height="100%" />);
  return (
    <svg className="grid-guides" aria-hidden="true">
      {bands}
    </svg>
  );
}

// the canvas's own gestures

/** Whether an element is a box being typed in, which keeps the browser's own menu (paste, spelling) on a right-click. */
const inField = (element: Element | null): boolean => !!element?.closest?.("textarea, input, [contenteditable=true]");

/**
 * The gestures the canvas takes from the window: a press an element inside a card took keeps React Flow from dragging
 * that card; a press elsewhere ends text editing; the right and middle buttons pan; a drag on empty canvas selects.
 */
function canvasGestures(container: HTMLElement): () => void {
  let pan: { x: number; y: number; moved: boolean; buttons: number } | null = null;
  const endPan = () => {
    pan = null;
    panning.set(false);
    editor.holdCamera(false);
  };
  let panned = false;
  const onDownFirst = (event: PointerEvent) => {
    editor.syncViewport();
    pressReachedShell = false;
    snapOff = event.metaKey || event.ctrlKey;
    const editing = editor.getEditingShapeId();
    const target = event.target as Element | null;
    if (editing && !target?.closest?.(`[data-shape-id="${editing}"]`)) editor.setEditingShape(null);
  };
  const onMouseDown = (event: MouseEvent) => {
    const target = event.target as Element | null;
    if (!pressReachedShell && target?.closest?.(".react-flow__node") && !target.closest("[data-control]")) event.stopPropagation();
  };
  const onDown = (event: PointerEvent) => {
    const target = event.target as Element;
    if (event.button === 2 && inField(target)) return;
    if (event.button === 1 || event.button === 2 || (event.button === 0 && editor.tool.get() === "hand")) {
      pan = { x: event.clientX, y: event.clientY, moved: false, buttons: 1 << [0, 2, 1][event.button]! };
      panned = false;
      panning.set(true);
      return;
    }
    if (event.button !== 0 || !target.classList?.contains("react-flow__pane") || editor.tool.get() !== "select") return;
    select(event);
  };
  const onMove = (event: PointerEvent) => {
    editor.pointerScreen.set({ x: event.clientX, y: event.clientY });
    snapOff = event.metaKey || event.ctrlKey;
    if (!pan) return;
    if ((event.buttons & pan.buttons) === 0) return endPan();
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx, dy) < CLICK_PX) return;
    pan = { ...pan, x: event.clientX, y: event.clientY, moved: true };
    editor.holdCamera(true);
    panned = true;
    const camera = editor.getCamera();
    editor.setCamera({ x: camera.x + dx / camera.z, y: camera.y + dy / camera.z, z: camera.z }, { immediate: true });
  };
  const onUp = () => endPan();
  const onMenu = (event: MouseEvent) => {
    if (inField(event.target as Element | null)) return;
    event.preventDefault();
    panned = false;
  };
  const onKey = (event: KeyboardEvent) => (snapOff = event.metaKey || event.ctrlKey);
  addEventListener("pointerdown", onDownFirst, true);
  addEventListener("mousedown", onMouseDown, true);
  container.addEventListener("pointerdown", onDown);
  addEventListener("pointermove", onMove, true);
  addEventListener("pointerup", onUp, true);
  addEventListener("pointercancel", onUp, true);
  addEventListener("blur", onUp);
  addEventListener("contextmenu", onMenu, true);
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKey, true);
  return () => {
    removeEventListener("pointerdown", onDownFirst, true);
    removeEventListener("mousedown", onMouseDown, true);
    container.removeEventListener("pointerdown", onDown);
    removeEventListener("pointermove", onMove, true);
    removeEventListener("pointerup", onUp, true);
    removeEventListener("pointercancel", onUp, true);
    removeEventListener("blur", onUp);
    removeEventListener("contextmenu", onMenu, true);
    removeEventListener("keydown", onKey, true);
    removeEventListener("keyup", onKey, true);
  };
}

/** A drag on empty canvas: every card the rectangle crosses is selected (a section only once the rectangle reaches past its own box); a click clears the selection. Shift adds to it. */
function select(down: PointerEvent): void {
  const from = editor.screenToPage({ x: down.clientX, y: down.clientY });
  const base = down.shiftKey ? editor.getSelectedShapeIds() : [];
  let moved = false;
  const onMove = (event: PointerEvent) => {
    if (!moved && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < CLICK_PX) return;
    moved = true;
    const to = editor.screenToPage({ x: event.clientX, y: event.clientY });
    const box = new Box(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    brush.set(box);
    const hits = [...base];
    for (const shape of editor.pageShapes.get()) {
      if (shape.type !== CARD || hits.includes(shape.id)) continue;
      const card = boxOf(shape);
      const crosses = card.minX < box.maxX && card.maxX > box.minX && card.minY < box.maxY && card.maxY > box.minY;
      const inside = card.minX < box.minX && card.maxX > box.maxX && card.minY < box.minY && card.maxY > box.maxY;
      if (crosses && !(shape.props.section && inside)) hits.push(shape.id);
    }
    editor.setSelectedShapes(hits);
  };
  const onUp = () => {
    removeEventListener("pointermove", onMove, true);
    removeEventListener("pointerup", onUp, true);
    brush.set(null);
    if (!moved && !down.shiftKey) {
      enteredGroup.set(null);
      editor.selectNone();
    }
  };
  addEventListener("pointermove", onMove, true);
  addEventListener("pointerup", onUp, true);
}

/** Once React Flow is ready: the camera is written onto its viewport (camera.ts), cards off the screen are not drawn, React Flow is told the camera when it rests, and a move React Flow makes by itself reaches the camera. */
function FollowViewport() {
  const store = useStoreApi<ShapeNode>();
  const flow = useReactFlow<ShapeNode>();
  const ready = useStore((state) => !!state.panZoom);
  useEffect(() => {
    const root = store.getState().domNode;
    const layer = root?.querySelector<HTMLElement>(".react-flow__viewport");
    if (!ready || !root || !layer) return;
    const unplace = placeLayer(layer);
    const uncull = cullCards(root, keptDrawn);
    const detach = editor.attachViewport(flow);
    const stop = store.subscribe((state, before) => {
      if (state.transform !== before.transform) editor.followViewport(state.transform);
    });
    return () => {
      stop();
      detach();
      uncull();
      unplace();
    };
  }, [ready]);
  return null;
}

/** A card drawn even off the screen: one whose popout is open, since the popout reaches past its box. */
function keptDrawn(id: string): boolean {
  const shape = editor.getShape(id);
  return shape?.type === CARD && openPopouts.get().includes(cardKey(shape.props.page, shape.props.card));
}

/** The canvas, with `children` (the comment and text-placing layers) over it. */
export function Board({ shot, children }: { shot: boolean; children?: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  const shown = useValue(nodes);
  useEffect(() => {
    const detach = editor.attachContainer(container.current!);
    const stop = canvasGestures(container.current!);
    const unbind = cameraGestures(container.current!);
    return () => {
      unbind();
      stop();
      detach();
    };
  }, []);
  return (
    <div ref={container} className="canvas board-canvas">
      {shot ? null : <GridGuides />}
      <ReactFlow<ShapeNode>
        className="board-flow"
        nodes={shown}
        edges={[]}
        nodeTypes={nodeTypes}
        onNodesChange={applyChanges}
        onNodeDragStart={(_, __, dragged) => startMove(dragged)}
        onNodeDragStop={endMove}
        elementsSelectable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        disableKeyboardA11y
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        selectionOnDrag={false}
        panOnDrag={false}
        panOnScroll={false}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        autoPanOnNodeDrag={false}
        minZoom={0.1}
        maxZoom={8}
        nodeDragThreshold={CLICK_PX - 1}
        elevateNodesOnSelect={false}
        proOptions={{ hideAttribution: true }}
      >
        <FollowViewport />
        <ViewportPortal>
          <Arrows />
          <GroupFrames />
          <SnapGuides />
        </ViewportPortal>
      </ReactFlow>
      <Shield />
      <Brush />
      {children}
    </div>
  );
}
