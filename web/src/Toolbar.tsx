/**
 * The tools. The first five are canvae's, folio's and narro's alike: Select (V) picks and drags cards, Region (R, or C)
 * draws a comment box, Pen (P) and Box (B) draw on the board, Text (T) places a text block where you click. After the
 * line, canvae's own: Hand (H) pans, Arrow (A), Highlighter (M), Shapes (S) and Eraser (E). What is drawn can be sent
 * to the agent (MarkBar.tsx). Delete (Delete or Backspace) moves the selected cards to the board's trash, and
 * Cmd/Ctrl+Z brings them back; Cmd/Ctrl+C and Cmd/Ctrl+V copy and paste them (clipboard.ts). Search (Cmd/Ctrl+K) finds a card on any board. On a page whose cards have steps, the
 * arrow keys and the step buttons walk through them in order. With cards selected, a bar offers to stack them in a
 * column, arrange them in columns, connect two of them, or copy a card's link.
 */
import { ArrowRight, ChevronLeft, ChevronRight, Columns3, Eraser, Eye, Group, Hand, Highlighter, Link2, Maximize, Minus, MousePointer2, MoveUpRight, Pencil, Plus, Rows3, Search, Shapes, Square, SquareMousePointer, Trash2, Type, Ungroup, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useValue } from "@tldraw/state-react";
import { choice, choose as chooseDrawTool, DrawOptions, forgetMarked, type DrawTool } from "./Draw";
import { useEditor, type Editor } from "./editor";
import { nudgeItem } from "./threads";
import { groupSelected, leaveGroup, selectedCards, selectedGroups, selectionIsOneGroup, ungroupSelected } from "./groups";
import { addArrow, arrangeCards, board, copyText, READ_ONLY, say, searching, stackCards, TOKEN, tool, type Tool } from "./model";
import { canEdit } from "./CardShape";
import { fitCamera } from "./fit";
import { goTo } from "./navigate";
import { removeCards } from "./removal";
import { editText } from "./textEditing";
import { useToolsFit } from "./toolsFit";
import { redo, undo } from "./undo";

interface Entry {
  tool: Tool;
  /** The drawing tool it takes in hand. */
  draw?: DrawTool;
  label: string;
  key: string;
  icon: LucideIcon;
}

/** The first five, in the order canvae, folio and narro share. */
const SHARED: Entry[] = [
  { tool: "select", label: "Select", key: "v", icon: MousePointer2 },
  { tool: "comment", label: "Region", key: "r", icon: SquareMousePointer },
  { tool: "draw", draw: "pen", label: "Pen", key: "p", icon: Pencil },
  { tool: "draw", draw: "rect", label: "Box", key: "b", icon: Square },
  { tool: "text", label: "Text", key: "t", icon: Type },
];
/** canvae's own, after the line. */
const OWN: Entry[] = [
  { tool: "hand", label: "Hand", key: "h", icon: Hand },
  { tool: "draw", draw: "arrow", label: "Arrow", key: "a", icon: MoveUpRight },
  { tool: "draw", draw: "highlighter", label: "Highlighter", key: "m", icon: Highlighter },
  { tool: "draw", draw: "ellipse", label: "Shapes", key: "s", icon: Shapes },
  { tool: "draw", draw: "eraser", label: "Eraser", key: "e", icon: Eraser },
];
const LINES = new Set<DrawTool>(["line", "ellipse"]);

/** On the read-only address only the tools that look: Select and Hand. */
const FIRST = READ_ONLY ? SHARED.slice(0, 1) : SHARED;
const REST = READ_ONLY ? OWN.slice(0, 1) : OWN;
const TOOLS = [...FIRST, ...REST];

const ZOOM_MS = 160;

const typing = () => {
  const active = document.activeElement;
  return !!active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || (active as HTMLElement).isContentEditable || !!active.closest("[data-control]"));
};

/** Fit every card on the page, but never past 100%: a few small cards should not fill the screen at 400%. A page too large to fit opens at its top (fit.ts). */
export function fitCards(editor: Editor, animate = true): void {
  const bounds = editor.getCurrentPageBounds();
  if (!bounds) return;
  const viewport = editor.getViewportScreenBounds();
  const style = getComputedStyle(document.documentElement);
  const rail = parseFloat(style.getPropertyValue("--rail-w")) || 0;
  const panel = parseFloat(style.getPropertyValue("--panel-w")) || 0;
  const camera = fitCamera(bounds, viewport, rail ? rail + 24 : 0, panel ? panel + 24 : 0);
  editor.setCamera(camera, animate ? { animation: { duration: ZOOM_MS } } : { immediate: true });
}

export function choose(editor: Editor, next: Tool): void {
  tool.set(next);
  editor.setCurrentTool(next === "hand" ? "hand" : "select");
}

const inHand = (entry: Entry, now: Tool, drawing: DrawTool) => now === entry.tool && (!entry.draw || drawing === entry.draw || (entry.draw === "ellipse" && LINES.has(drawing)));

/** Takes a tool in hand; a drawing tool that is in hand already is put down. */
function press(editor: Editor, entry: Entry): void {
  if (!entry.draw) return choose(editor, entry.tool);
  if (inHand(entry, tool.get(), choice.get().tool)) return choose(editor, "select");
  chooseDrawTool({ tool: entry.draw === "ellipse" && LINES.has(choice.get().shape) ? choice.get().shape : entry.draw });
  choose(editor, "draw");
}

function removeSelected(editor: Editor): void {
  if (READ_ONLY) return;
  const cards = selectedCards(editor);
  if (!cards.length) return;
  const page = cards[0]!.props.page;
  editor.selectNone();
  removeCards(page, cards.map((card) => card.props.card));
}

const pageOf = (editor: Editor) => editor.getCurrentPageId().slice("page:".length);

/** The cards of the current page that have a step, in step order. */
function steps(editor: Editor): { id: string; step: number }[] {
  const page = board.get()?.pages.find((p) => p.id === pageOf(editor));
  const found: { id: string; step: number }[] = [];
  for (const card of page?.cards ?? []) if (card.step) found.push({ id: card.id, step: card.step });
  return found.sort((a, b) => a.step - b.step);
}

let stepAt = -1;

function walk(editor: Editor, by: number): void {
  const path = steps(editor);
  if (!path.length) return;
  stepAt = Math.max(0, Math.min(path.length - 1, stepAt + by));
  goTo(editor, pageOf(editor), path[stepAt]!.id);
}

export function Toolbar({ editor }: { editor: Editor }) {
  const row = useToolsFit();
  const current = useValue(tool);
  const drawing = useValue("drawing tool", () => choice.get().tool, []);
  const selected = useValue("selected", () => selectedCards(editor).length, [editor]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing() || editor.getEditingShapeId() || document.querySelector("[aria-modal='true']")) return;
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "k") return (event.preventDefault(), searching.set(true));
      if (command && !READ_ONLY && ((event.key.toLowerCase() === "z" && event.shiftKey) || event.key.toLowerCase() === "y")) return (event.preventDefault(), event.stopPropagation(), void redo());
      if (command && !READ_ONLY && event.key.toLowerCase() === "z") return (event.preventDefault(), event.stopPropagation(), void undo());
      if (!command && !editor.getSelectedShapeIds().length && (event.key === "ArrowRight" || event.key === "ArrowLeft") && steps(editor).length)
        return (event.preventDefault(), walk(editor, event.key === "ArrowRight" ? 1 : -1));
      if (command && (event.key === "=" || event.key === "+")) return (event.preventDefault(), void editor.zoomIn(undefined, { animation: { duration: ZOOM_MS } }));
      if (command && event.key === "-") return (event.preventDefault(), void editor.zoomOut(undefined, { animation: { duration: ZOOM_MS } }));
      if (command && event.key === "0") return (event.preventDefault(), void editor.resetZoom(undefined, { animation: { duration: ZOOM_MS } }));
      if (event.shiftKey && (event.key === "!" || event.code === "Digit1")) return (event.preventDefault(), fitCards(editor));
      if (event.altKey && !command && !READ_ONLY && event.key.startsWith("Arrow") && nudgeItem(editor, event.key)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (command && !READ_ONLY && event.key.toLowerCase() === "g") {
        event.preventDefault();
        event.stopPropagation();
        return event.shiftKey ? ungroupSelected(editor) : groupSelected(editor);
      }
      if (command || event.altKey) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeSelected(editor);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !document.activeElement?.closest("button, a, [role=button]")) {
        const [only, ...others] = selectedCards(editor);
        if (!only || others.length || !canEdit(only)) return;
        event.preventDefault();
        return editText(only);
      }
      if (event.key === "Escape") {
        if (leaveGroup(editor)) event.stopPropagation();
        else editor.selectNone();
        return choose(editor, "select");
      }
      /* With a tool on that comments, letters are words for the comment (MarkBar.tsx) and Space puts the tool down. */
      const marking = !READ_ONLY && (tool.get() === "comment" || tool.get() === "draw");
      if (marking && event.key === " ") return (event.preventDefault(), forgetMarked(), choose(editor, "select"));
      if (marking && choice.get().tool !== "eraser") return;
      /* C is Region's old key. The letter that takes a tool in hand is not a word for its comment. */
      const wanted = event.key.toLowerCase() === "c" && !READ_ONLY ? "r" : event.key.toLowerCase();
      for (const entry of TOOLS) if (wanted === entry.key) return (event.preventDefault(), press(editor, entry));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor]);
  const button = (entry: Entry) => (
    <button key={entry.label} className="icon-button" aria-pressed={inHand(entry, current, drawing)} aria-label={entry.label} onClick={(event) => (event.currentTarget.blur(), press(editor, entry))} data-tip={`${entry.label}  ${entry.key.toUpperCase()}`}>
      <entry.icon size={18} strokeWidth={1.6} />
    </button>
  );
  return (
    <div ref={row} className="toolbar pane" role="toolbar" aria-label="Tools">
      <div className="an-tools shared-tools" role="group" aria-label="Marking tools">
        {FIRST.map(button)}
        <span className="rule vertical" />
        {REST.map(button)}
      </div>
      {READ_ONLY ? null : <DrawOptions />}
      {READ_ONLY ? (
        <span className="read-only-mark">
          <Eye size={15} strokeWidth={1.75} />
          Read only
        </span>
      ) : (
        <button className="icon-button danger" disabled={!selected} aria-label="Delete" onClick={() => removeSelected(editor)} data-tip="Delete  ⌫">
          <Trash2 size={16} strokeWidth={1.75} />
        </button>
      )}
      <span className="rule vertical" />
      <button className="icon-button" aria-label="Search" data-tip="Search  ⌘K" onClick={() => searching.set(true)}>
        <Search size={16} strokeWidth={1.75} />
      </button>
      <Story editor={editor} />
      <span className="rule vertical" />
      <Zoom editor={editor} />
      {READ_ONLY || current === "draw" ? null : <SelectionBar editor={editor} />}
    </div>
  );
}

/** Previous and next step, and where in the path the view is, on a page whose cards have steps. */
function Story({ editor }: { editor: Editor }) {
  const count = useValue("steps", () => (board.get(), editor.getCurrentPageId(), steps(editor).length), [editor]);
  if (!count) return null;
  return (
    <div className="story" role="group" aria-label="Steps">
      <button className="icon-button" aria-label="Previous step" data-tip="Previous  ←" onClick={() => walk(editor, -1)}>
        <ChevronLeft size={16} strokeWidth={1.75} />
      </button>
      <span className="story-count">{stepAt >= 0 ? `${stepAt + 1} / ${count}` : `${count} steps`}</span>
      <button className="icon-button" aria-label="Next step" data-tip="Next  →" onClick={() => walk(editor, 1)}>
        <ChevronRight size={16} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** What can be done with the selected cards. */
function SelectionBar({ editor }: { editor: Editor }) {
  const ids = useValue("selected ids", () => selectedCards(editor).map((c) => c.props.card).join(","), [editor]);
  const grouped = useValue("selected groups", () => (board.get(), selectedGroups(editor).length > 0), [editor]);
  const whole = useValue("selection is a group", () => (board.get(), selectionIsOneGroup(editor)), [editor]);
  if (!ids) return null;
  const cards = ids.split(",");
  const page = pageOf(editor);
  return (
    <div className="selection-bar pane" role="toolbar" aria-label="Selected cards">
      {cards.length > 1 && !whole ? (
        <button className="text-button" aria-label="Group" data-tip="Group  ⌘G" onClick={() => groupSelected(editor)}>
          <Group size={15} strokeWidth={1.75} />
          Group
        </button>
      ) : null}
      {grouped ? (
        <button className="text-button" aria-label="Ungroup" data-tip="Ungroup  ⇧⌘G" onClick={() => ungroupSelected(editor)}>
          <Ungroup size={15} strokeWidth={1.75} />
          Ungroup
        </button>
      ) : null}
      {cards.length > 1 ? (
        <button className="text-button" onClick={() => void stackCards(page, `stack-${Date.now().toString(36)}`, cards)}>
          <Rows3 size={15} strokeWidth={1.75} />
          Stack
        </button>
      ) : null}
      {cards.length > 2 ? (
        <button className="text-button" onClick={() => void arrangeCards(page, cards, Math.ceil(Math.sqrt(cards.length)))}>
          <Columns3 size={15} strokeWidth={1.75} />
          Arrange
        </button>
      ) : null}
      {cards.length === 2 ? (
        <button className="text-button" onClick={() => void addArrow(page, cards[0]!, cards[1]!)}>
          <ArrowRight size={15} strokeWidth={1.75} />
          Connect
        </button>
      ) : null}
      {cards.length === 1 ? (
        <button
          className="text-button"
          onClick={() => {
            void copyText(`${TOKEN}/${page}/${cards[0]}`);
            say(`Copied ${TOKEN}/${page}/${cards[0]}`);
          }}
        >
          <Link2 size={15} strokeWidth={1.75} />
          Copy link
        </button>
      ) : null}
    </div>
  );
}

/** Zoom out, the zoom level (press for 100%), zoom in, and fit every card on the page. Pinch and Cmd/Ctrl +/- do the same. */
function Zoom({ editor }: { editor: Editor }) {
  const zoom = useValue("zoom at rest", () => (editor.getCameraState() === "moving" ? null : editor.getZoomLevel()), [editor]);
  const shown = useRef(1);
  if (zoom !== null) shown.current = zoom;
  const move = { animation: { duration: ZOOM_MS } };
  return (
    <div className="zoom" role="group" aria-label="Zoom">
      <button className="icon-button" aria-label="Zoom out" data-tip="Zoom out  ⌘−" onClick={() => editor.zoomOut(undefined, move)}>
        <Minus size={16} strokeWidth={1.75} />
      </button>
      <button className="zoom-level" aria-label="Reset zoom to 100%" data-tip="Actual size  ⌘0" onClick={() => editor.resetZoom(undefined, move)}>
        {Math.round(shown.current * 100)}%
      </button>
      <button className="icon-button" aria-label="Zoom in" data-tip="Zoom in  ⌘+" onClick={() => editor.zoomIn(undefined, move)}>
        <Plus size={16} strokeWidth={1.75} />
      </button>
      <button className="icon-button" aria-label="Fit all cards" data-tip="Fit  ⇧1" onClick={() => fitCards(editor)}>
        <Maximize size={15} strokeWidth={1.75} />
      </button>
    </div>
  );
}
