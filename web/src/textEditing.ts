/**
 * Writing in text blocks: a new block shown and open for typing at once, the server told behind it; the caret put where
 * the click fell in the words; and what happens when typing ends. The rules are the usual ones of whiteboards (tldraw,
 * Miro, Figma, Excalidraw): a block left empty goes away, a new block is one undo step, and Escape or Ctrl/Cmd+Enter
 * finishes.
 */
import { columnAt, columnX, spanOf, spanWidth, toRow } from "../../src/core/grid";
import { gridFor } from "./CardShape";
import { editor, type CardShape } from "./editor";
import { addCard, arriving, board, callOnceBack, cardKey, deleteCard, problem, restoreCard, saveCard, saveText, shapeIdOf, TAB, type Card, type CardState } from "./model";
import { cardShape } from "./pages";
import { removeCards } from "./removal";
import { pushUndo } from "./undo";

/** Three columns of a grid board, its narrowest standard width. */
const NEW_WIDTH = 336;
const NEW_HEIGHT = 90;
const NARROWEST = 40;
/** From a new block's corner to the middle of its first line's start (styles.css, .text-words), so the caret stands where the click fell. */
const FIRST_LINE = { x: 8, y: 17 };

/** The blocks made here and still in their first editing, with the server's answer to come. */
const fresh = new Map<string, Promise<unknown>>();
let caret: { id: string; offset: number } | null = null;

const pageCards = (page: string): Card[] => board.get()?.pages.find((p) => p.id === page)?.cards ?? [];

/** Change one page's cards on this screen only. */
function showCards(page: string, change: (cards: Card[]) => Card[]): void {
  const current = board.get();
  if (current) board.set({ ...current, pages: current.pages.map((p) => (p.id === page ? { ...p, cards: change(p.cards) } : p)) });
}

function takeAway(card: Card): void {
  arriving.delete(cardKey(card.page, card.id));
  editor.putShapes([], [shapeIdOf(card.page, card.id)]);
  showCards(card.page, (cards) => cards.filter((c) => c.id !== card.id));
}

/** The ids given to blocks from this tab, by card key: one undone may come back before this page hears of it. */
const given = new Set<string>();

function freeTextId(page: string): string {
  const taken = new Set(pageCards(page).map((c) => c.id));
  let n = 1;
  while (taken.has(`text-${n}`) || given.has(cardKey(page, `text-${n}`))) n += 1;
  given.add(cardKey(page, `text-${n}`));
  return `text-${n}`;
}

/** The box a new block gets, on the grid of a grid board as the server snaps it. */
function placed(page: string, at: { x: number; y: number; w?: number }): { x: number; y: number; w: number; h: number } {
  const box = { x: at.x - (at.w ? 0 : FIRST_LINE.x), y: at.y - FIRST_LINE.y, w: Math.max(NARROWEST, at.w ?? NEW_WIDTH), h: NEW_HEIGHT };
  const grid = gridFor(page);
  if (!grid) return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: box.h };
  return { x: columnX(grid, columnAt(grid, box.x)), y: toRow(grid, box.y), w: spanWidth(grid, spanOf(grid, box.w)), h: Math.max(grid.row, toRow(grid, box.h)) };
}

/**
 * Put a new text block on the page in view and open it for typing, without waiting for the server.
 *
 * @param at the page point of the click, or the left end of the drag that set the width `w`.
 */
export function writeNew(at: { x: number; y: number; w?: number }): void {
  const page = editor.getCurrentPageId().slice("page:".length);
  const box = placed(page, at);
  const card: Card = { id: freeTextId(page), page, title: "", ...box, depends: [], bind: [], text: "", placed: "user", state: { running: false } as CardState };
  const key = cardKey(page, card.id);
  arriving.set(key, card);
  showCards(page, (cards) => [...cards, card]);
  editor.putShapes([cardShape(card)]);
  const made = addCard(page, { id: card.id, ...box, text: "", from: TAB });
  made.catch(() => undefined);
  fresh.set(key, made);
  const id = shapeIdOf(page, card.id);
  editor.select(id);
  editor.setEditingShape(id);
}

const count = (text: string, piece: string): number => text.split(piece).length - 1;

/** The place of the nth occurrence of a piece in a text (the last one when there are fewer), or -1. */
function nthIndex(text: string, piece: string, n: number): number {
  let at = -1;
  for (let i = 0; i <= n; i++) {
    const next = text.indexOf(piece, at + 1);
    if (next < 0) break;
    at = next;
  }
  return at;
}

/** Where in a block's source a screen point falls, found through the words shown there: the piece of text under the point, else the word, at its same turn in the source. Null when the point is on no words of the source (a formula, the space after the end). */
function offsetAt(shell: Element, source: string, x: number, y: number): number | null {
  const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null; caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null };
  const range = "caretPositionFromPoint" in document ? null : doc.caretRangeFromPoint?.(x, y);
  const spot = doc.caretPositionFromPoint?.(x, y) ?? (range ? { offsetNode: range.startContainer, offset: range.startOffset } : null);
  const words = shell.querySelector(".text-words");
  if (!spot || !words || spot.offsetNode.nodeType !== Node.TEXT_NODE || !words.contains(spot.offsetNode)) return null;
  const node = spot.offsetNode as Text;
  let before = "";
  const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && walker.currentNode !== node) before += `${(walker.currentNode as Text).data}\0`;
  const from = node.data.slice(0, spot.offset).search(/[^\s]*$/);
  const word = node.data.slice(from).match(/^[^\s]*/)![0];
  const pieces: [string, number][] = [[node.data, 0], [word, from]];
  for (const [piece, start] of pieces) {
    if (!piece.trim()) continue;
    const at = nthIndex(source, piece, count(`${before}${node.data.slice(0, start)}`, piece));
    if (at >= 0) return at + spot.offset - start;
  }
  return null;
}

/** Open a text block for typing, with the caret where the point falls in its words, or at the end. */
export function editText(shape: CardShape, point?: { x: number; y: number }): void {
  const shell = document.querySelector(`.shape-shell[data-shape-id="${CSS.escape(shape.id)}"]`);
  const source = pageCards(shape.props.page).find((c) => c.id === shape.props.card)?.text ?? "";
  const offset = point && shell ? offsetAt(shell, source, point.x, point.y) : null;
  caret = offset === null ? null : { id: shape.id, offset };
  editor.select(shape.id);
  editor.setEditingShape(shape.id);
}

/** Where the caret goes in a block that has just opened, taken once. */
export function takeCaret(id: string): number | null {
  const at = caret?.id === id ? caret.offset : null;
  caret = null;
  return at;
}

/** Save a new block's words once the server has the block. Where the block was not made (someone else gave a card the same id meanwhile, or the server was away), it is made again under a free id, so no words are lost. Returns the id it ended with. */
async function saveNew(card: Card, text: string, made: Promise<unknown>): Promise<string> {
  try {
    await made;
    await saveText(card.page, card.id, text);
    return card.id;
  } catch {
    const { page, x, y, w, h } = card;
    const id = freeTextId(page);
    await callOnceBack("POST", `/api/pages/${page}/cards`, { id, x, y, w, h, text, from: TAB });
    if (arriving.has(cardKey(page, card.id))) takeAway(card);
    problem.set(null);
    return id;
  }
}

/** Keep a new block: its words are saved, and taking the block out and bringing it back is its undo step. */
function keepNew(card: Card, text: string, made: Promise<unknown>): void {
  const saved = saveNew(card, text, made);
  saved.catch(() => undefined);
  let removed: Promise<{ kept: string }> | null = null;
  pushUndo({
    undo: () => {
      removed = saved.then((id) => deleteCard(card.page, id));
    },
    redo: () => void removed?.then((answer) => restoreCard(answer.kept)),
  });
}

/**
 * Typing in a block has ended. A new block left empty goes away without a trace; a block emptied goes to the trash,
 * except one that shows a file or code, whose file is saved empty; any other change is saved and kept for undo.
 */
export function endText(card: Card, text: string): void {
  const key = cardKey(card.page, card.id);
  const made = fresh.get(key);
  const before = card.text ?? "";
  fresh.delete(key);
  if (made && !text.trim()) {
    if (!pageCards(card.page).find((c) => c.id === card.id)?.text) takeAway(card);
    return void made.then(() => deleteCard(card.page, card.id)).catch(() => undefined);
  }
  if (text === before) return;
  if (!made && !text.trim() && card.source === undefined && card.code === undefined) return removeCards(card.page, [card.id]);
  showCards(card.page, (cards) => cards.map((c) => (c.id === card.id ? { ...c, text } : c)));
  const waiting = arriving.get(key);
  if (waiting) arriving.set(key, { ...waiting, text });
  if (made) return keepNew(card, text, made);
  void saveText(card.page, card.id, text);
  pushUndo({ undo: () => void saveCard(card.page, card.id, { text: before, from: "undo" }), redo: () => void saveCard(card.page, card.id, { text, from: "undo" }) });
}

/** Put a Markdown mark (`**`, `*`) around the selected words of a text box, or take it off, keeping them selected and the box's own undo. */
export function toggleMark(box: HTMLTextAreaElement, mark: string): void {
  const { selectionStart: from, selectionEnd: to, value } = box;
  const words = value.slice(from, to);
  const outer = value.slice(from - mark.length, from) === mark && value.slice(to, to + mark.length) === mark && !(mark === "*" && value[from - 2] === "*" && value[from - 3] !== "*");
  if (outer) box.setSelectionRange(from - mark.length, to + mark.length);
  document.execCommand("insertText", false, outer ? words : `${mark}${words}${mark}`);
  const start = outer ? from - mark.length : from + mark.length;
  box.setSelectionRange(start, start + words.length);
}
