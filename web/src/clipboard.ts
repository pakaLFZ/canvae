/**
 * Copy and paste of cards, as in a slide editor: Cmd/Ctrl+C copies the selected cards, Cmd/Ctrl+V pastes full copies of them where the pointer is (or, with the pointer off the board, beside the originals on their own page and in the middle of the view on another), on any page of this board or of another board of the workspace. The server copies each card's folder and every field (`POST /api/pages/<page>/copy`), a section with the cards inside it, the arrows between copied cards, the groups wholly copied and the strokes drawn inside a copied card. A paste is the user's placing, so it may overlap and is marked user-placed, like a drag; Cmd/Ctrl+Z takes the copies off again.
 *
 * On this workspace the clipboard holds which cards were copied, not the cards: a private type for the board, and as plain text one `canvae card <board>/<page>/<card>` line per card, which reads well pasted into a prompt. The copy is kept in this browser too, so a paste whose plain text is that same copy still pastes cards where the private type does not survive (Safari).
 */
import { pitch } from "../../src/core/grid";
import { pasteClips } from "./clipPaste";
import { clipsIn, loneTable } from "./clipFormat";
import { offerCards, wordsHtml } from "./clipOffer";
import { editor } from "./editor";
import { selectedCards } from "./groups";
import { board, copyCards, copyText, deleteCard, pointerAt, say, sendStrokeRemoval, shapeIdOf, TOKEN, viewOnly, type CopiedCards } from "./model";
import { currentPage } from "./pages";
import { pushUndo } from "./undo";

const TYPE = "application/x-canvae-cards";
const KEPT = "canvae.copied";

type Kept = CopiedCards & { words: string };

const typing = () => {
  const active = document.activeElement;
  return !!active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || (active as HTMLElement).isContentEditable);
};
const selectingText = () => !(window.getSelection()?.isCollapsed ?? true);

function selection(): Kept | null {
  if (typing() || selectingText() || editor.getEditingShapeId()) return null;
  const cards = selectedCards(editor);
  if (!cards.length || !TOKEN) return null;
  const page = cards[0]!.props.page;
  const ids: string[] = [];
  const lines: string[] = [];
  for (const card of cards) {
    ids.push(card.props.card);
    lines.push(`canvae card ${TOKEN}/${page}/${card.props.card}`);
  }
  return { board: TOKEN, page, cards: ids, words: lines.join("\n") };
}

function keep(copied: Kept): void {
  try {
    localStorage.setItem(KEPT, JSON.stringify(copied));
  } catch {
    // the private clipboard type still carries it
  }
  say(copied.cards.length === 1 ? `Copied ${copied.cards[0]}` : `Copied ${copied.cards.length} cards`);
}

function copiedIn(data: DataTransfer | null): CopiedCards | null {
  try {
    const own = data?.getData(TYPE);
    if (own) return JSON.parse(own) as CopiedCards;
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? "null") as Kept | null;
    const words = data?.getData("text/plain") ?? "";
    return kept && words.trim() === kept.words.trim() ? kept : null;
  } catch {
    return null;
  }
}

/** Where a paste from another program goes: the pointer when it is over the board, else the middle of the view. */
function pastePoint(): { x: number; y: number } {
  const view = editor.getViewportPageBounds();
  const pointer = pointerAt.get();
  const over = pointer && pointer.x >= view.minX && pointer.x <= view.maxX && pointer.y >= view.minY && pointer.y <= view.maxY;
  return over ? pointer : { x: view.center.x, y: view.center.y };
}

/** Where the copy's top-left corner goes: the pointer when it is over the board, else one column right of the originals on their own page, else the middle of the view. */
function landing(copied: CopiedCards, page: string): { x: number; y: number } {
  const view = editor.getViewportPageBounds();
  const pointer = pointerAt.get();
  if (pointer && pointer.x >= view.minX && pointer.x <= view.maxX && pointer.y >= view.minY && pointer.y <= view.maxY) return pointer;
  const current = board.get();
  const originals = copied.board === TOKEN && copied.page === page ? current?.pages.find((p) => p.id === page)?.cards.filter((c) => copied.cards.includes(c.id)) ?? [] : [];
  if (!originals.length) return { x: view.center.x, y: view.center.y };
  const step = current?.grid ? pitch(current.grid) : 32;
  return { x: Math.min(...originals.map((c) => c.x)) + step, y: Math.min(...originals.map((c) => c.y)) + 32 };
}

async function paste(copied: CopiedCards): Promise<void> {
  const page = currentPage();
  const at = landing(copied, page);
  const once = () => copyCards(copied, page, at);
  let made = once();
  pushUndo({
    undo: () =>
      void made.then((answer) => {
        if (answer.strokes.length) void sendStrokeRemoval(page, answer.strokes);
        return Promise.all(answer.cards.map((card) => deleteCard(page, card.to)));
      }),
    redo: () => void (made = once()),
  });
  const answer = await made;
  const shapes = answer.cards.map((card) => shapeIdOf(page, card.to));
  for (let i = 0; i < 50 && !shapes.every((id) => editor.getShape(id)); i++) await new Promise((r) => setTimeout(r, 50));
  editor.setSelectedShapes(shapes.filter((id) => editor.getShape(id)));
}

/** Copy the selected cards on Cmd/Ctrl+C, also as pictures, tables and words any program takes (clipOffer.ts), and paste copies of them on Cmd/Ctrl+V. A paste of another program's cards or of its one table becomes cards (clipPaste.ts); a paste of anything else is left to the board's other paste handling. */
export function copyAndPasteCards(): () => void {
  let pending: Kept | null = null;
  const onKey = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "c") return;
    pending = selection();
    if (!pending) return;
    setTimeout(() => {
      const copied = pending;
      pending = null;
      if (!copied) return;
      void copyText(copied.words).then(() => offerCards(copied));
      keep(copied);
    });
  };
  const onCopy = (event: ClipboardEvent) => {
    const copied = pending ?? selection();
    pending = null;
    if (!copied || !event.clipboardData) return;
    event.preventDefault();
    const { words, ...cards } = copied;
    event.clipboardData.setData(TYPE, JSON.stringify(cards));
    event.clipboardData.setData("text/plain", words);
    const html = wordsHtml(copied);
    // Safari refuses a write begun before this event's own copy has landed.
    if (html) event.clipboardData.setData("text/html", html);
    else setTimeout(() => offerCards(copied));
    keep(copied);
  };
  const onPaste = (event: ClipboardEvent) => {
    if (typing() || viewOnly.get()) return;
    const copied = copiedIn(event.clipboardData);
    const html = event.clipboardData?.getData("text/html") ?? "";
    const clips = copied ? [] : clipsIn(html);
    if (!copied && !clips.length && !event.clipboardData?.files.length) {
      const table = loneTable(html);
      if (table) clips.push(table);
    }
    if (!copied && !clips.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (copied) void paste(copied);
    else void pasteClips(clips, currentPage(), pastePoint());
  };
  /** Safari offers a copy or a paste outside a text field only to a page that asks for it here. */
  const allow = (event: Event) => {
    if (!typing() && !selectingText()) event.preventDefault();
  };
  addEventListener("beforecopy", allow);
  addEventListener("beforepaste", allow);
  addEventListener("keydown", onKey, true);
  addEventListener("copy", onCopy);
  addEventListener("paste", onPaste, true);
  return () => {
    removeEventListener("beforecopy", allow);
    removeEventListener("beforepaste", allow);
    removeEventListener("keydown", onKey, true);
    removeEventListener("copy", onCopy);
    removeEventListener("paste", onPaste, true);
  };
}
