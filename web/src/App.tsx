/**
 * The board. Each board page is a page of the editor and each card a card shape (editor.ts), drawn on the canvas
 * (Board.tsx); moving or resizing a card writes it back to the server, and the server's events move it here, one card
 * at a time, so an update never reloads the board. Arrows between cards follow both cards.
 *
 * The address names the page and the card in view (`?page=&card=`), so a link lands there and Back returns; the view
 * (page and camera) is kept for the tab, so a reload comes back to it. A file dropped or pasted on the board becomes a
 * card where it fell; a pasted address becomes an embed, a pasted DOI a paper, pasted words a text block.
 */
import { react, transact } from "@tldraw/state";
import { useValue } from "@tldraw/state-react";
import { useEffect, useState } from "react";
import { Board } from "./Board";
import { zoomedOut } from "./camera";
import { COLLAPSED_H, freeId, SETTLING } from "./CardShape";
import { CommentLayer } from "./Comments";
import { DrawingLayer } from "./Draw";
import { InvitationDialog, InvitationHighlight } from "./Invitations";
import { Box, CARD, editor, THREAD, type CardShape, type Editor, type Shape, type ShapeId, type ThreadShape } from "./editor";
import { keepGroupsSelected } from "./groups";
import {
  activeCard,
  addCard,
  BASE,
  board,
  boardWheel,
  cardKey,
  cardStates,
  loadBoard,
  loadComments,
  loadDrawings,
  loadInvitations,
  putInvitation,
  notice,
  pageIdOf,
  pointerAt,
  problem,
  READ_ONLY,
  saveCard,
  setPageStrokes,
  setValue,
  shapeIdOf,
  TAB,
  threadIdOf,
  TOKEN,
  uploadFile,
  viewOnly,
  type Board as BoardData,
  type Card,
} from "./model";
import { goTo } from "./navigate";
import { Panel } from "./Panel";
import { Rail } from "./Rail";
import { SearchDialog } from "./Search";
import { startThreadDrag } from "./threads";
import { fitCards, TextPlacer, Toolbar } from "./Toolbar";
import { pushUndo } from "./undo";

export { pageIdOf, shapeIdOf };

/** The transient "Copied <link>" pill at the foot of the window, up for two seconds, taking no pointer events. */
function Notice() {
  const seen = useValue(notice);
  const [shown, setShown] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    if (!seen) return;
    setShown(seen);
    const timer = setTimeout(() => setShown(null), 2000);
    return () => clearTimeout(timer);
  }, [seen]);
  if (!shown) return null;
  return (
    <div className="notice" role="status">
      {shown.text}
    </div>
  );
}

export const boardPageOf = (editor: Editor) => editor.getCurrentPageId().slice("page:".length);

const query = new URLSearchParams(location.search);
export const SHOT_PAGE = query.get("shot");
const SHOT_REGION = query.get("region")?.split(",").map(Number) ?? null;
const VIEW_KEY = `canvae.view.${TOKEN}`;

(window as unknown as { __CANVAE_EDITOR__: Editor }).__CANVAE_EDITOR__ = editor;
if (SHOT_PAGE || SETTLING) document.documentElement.classList.add("no-cull");

function cardShape(card: Card): CardShape {
  return { id: shapeIdOf(card.page, card.id), type: CARD, x: card.x, y: card.y, props: { w: card.w, h: card.collapsed ? COLLAPSED_H : card.h, page: card.page, card: card.id, section: !!card.section } };
}

function threadShape(page: string, header: { id: string; title: string; x: number; y: number; w: number }): ThreadShape {
  return { id: threadIdOf(page, header.id), type: THREAD, x: header.x, y: header.y, props: { w: header.w, h: 32, page, thread: header.id, title: header.title } };
}

function sameShape(a: Shape | undefined, b: Shape): boolean {
  if (!a || a.type !== b.type || a.x !== b.x || a.y !== b.y || a.props.w !== b.props.w || a.props.h !== b.props.h) return false;
  if (a.type === CARD) return !!a.props.section === !!(b as CardShape).props.section;
  return a.props.title === (b as ThreadShape).props.title;
}

/** Make the editor's pages, cards and thread headers match the board. */
function mirror(loaded: BoardData): void {
  transact(() => {
    editor.pages.set(loaded.pages.map((page) => ({ id: pageIdOf(page.id), name: page.title })));
    const first = loaded.pages[0];
    if (first && !loaded.pages.some((p) => pageIdOf(p.id) === editor.getCurrentPageId())) editor.setCurrentPage(pageIdOf(first.id));
    const wanted = new Set<ShapeId>();
    const put: Shape[] = [];
    for (const page of loaded.pages) {
      const shapes: Shape[] = [];
      for (const card of page.cards) shapes.push(cardShape(card));
      for (const header of page.layout?.threads ?? []) shapes.push(threadShape(page.id, header));
      for (const shape of shapes) {
        wanted.add(shape.id);
        if (!sameShape(editor.getShape(shape.id), shape)) put.push(shape);
      }
    }
    const gone: ShapeId[] = [];
    for (const id of Object.keys(editor.shapes.get()) as ShapeId[]) if (!wanted.has(id)) gone.push(id);
    editor.putShapes(put, gone);
  });
}

function placeCard(card: Card): void {
  const shape = cardShape(card);
  if (!sameShape(editor.getShape(shape.id), shape)) editor.putShapes([shape]);
}

function listen(): () => void {
  const events = new EventSource(`${BASE}/api/events`);
  let lost = false;
  const reload = () => void loadBoard().then(mirror);
  events.onmessage = (message) => {
    const event = JSON.parse(message.data) as Record<string, any>;
    if (event.type === "board") reload();
    if (event.type === "card-state") cardStates.set({ ...cardStates.get(), [cardKey(event.page, event.card)]: event.state });
    if (event.type === "card") {
      const current = board.get();
      if (current) {
        const pages = current.pages.map((p) => (p.id === event.page ? { ...p, cards: p.cards.map((c) => (c.id === event.card.id ? event.card : c)) } : p));
        board.set({ ...current, pages });
      }
      if (event.from !== TAB) placeCard(event.card);
    }
    if (event.type === "variable" && event.from !== TAB) setValue(event.page, event.name, event.variable.value);
    if (event.type === "comment") void loadComments();
    if (event.type === "invitation") putInvitation(event.invitation);
    if (event.type === "drawings" && event.from !== TAB) setPageStrokes(event.page, event.strokes);
    if (event.type === "spaced") {
      const moves = event.moved as { id: string; from: { x: number; y: number }; to: { x: number; y: number } }[];
      const page = event.page as string;
      pushUndo({
        undo: () => {
          for (const move of moves) void saveCard(page, move.id, { ...move.from, from: "undo" });
        },
        redo: () => {
          for (const move of moves) void saveCard(page, move.id, { ...move.to, from: "undo" });
        },
      });
    }
  };
  events.onerror = () => {
    lost = true;
    problem.set("lost the connection to the canvae server; it reconnects on its own when the server is back");
  };
  events.onopen = () => {
    problem.set(null);
    if (lost) {
      reload();
      void loadDrawings();
      void loadInvitations();
    }
    lost = false;
  };
  return () => events.close();
}

/** Follow the pointer on the page, for the frames that wake as it comes near them. */
function trackPointer(): () => void {
  let frame = 0;
  let last: PointerEvent | null = null;
  const onMove = (event: PointerEvent) => {
    last = event;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (last) pointerAt.set(editor.screenToPage({ x: last.clientX, y: last.clientY }));
    });
  };
  addEventListener("pointermove", onMove, { capture: true, passive: true });
  return () => {
    removeEventListener("pointermove", onMove, { capture: true });
    cancelAnimationFrame(frame);
  };
}

/**
 * Files, addresses and words dropped or pasted on the board become cards where they fell: a file is uploaded and shown
 * as an embed; a DOI, doi.org, arXiv or PubMed address a paper; YouTube, a PDF or any other address an embed; other
 * words a text block.
 */
function takeContent(): () => void {
  const page = () => boardPageOf(editor);
  const centre = () => editor.getViewportPageBounds().center;
  const fromText = (text: string, at: { x: number; y: number }) => {
    const words = text.trim();
    const doi = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i.exec(words);
    const arxiv = /^(?:arxiv:|https?:\/\/arxiv\.org\/abs\/)(\d{4}\.\d{4,5})/i.exec(words);
    const pubmed = /^(?:pmid:\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)(\d+)\/?$/i.exec(words);
    const cite = doi ? `doi:${doi[1]}` : arxiv ? `arxiv:${arxiv[1]}` : pubmed ? `pmid:${pubmed[1]}` : null;
    if (cite) return void addCard(page(), { id: freeId(page(), cite.replace(/[:/.]/g, "-")), cite, x: Math.round(at.x), y: Math.round(at.y), w: 420, h: 120 });
    if (/^https?:\/\/\S+$/.test(words)) {
      const url = new URL(words);
      return void addCard(page(), { id: freeId(page(), url.hostname.replace(/^www\./, "")), title: url.hostname, embed: words, x: Math.round(at.x), y: Math.round(at.y), w: 480, h: /youtu\.?be/.test(words) ? 298 : 240 });
    }
    void addCard(page(), { id: freeId(page(), "text"), text: words, x: Math.round(at.x), y: Math.round(at.y), w: 360, h: 40 });
  };
  const take = (files: File[], text: string, at: { x: number; y: number }) => {
    if (files.length) for (const [i, file] of files.entries()) void uploadFile(page(), file, { x: at.x + i * 32, y: at.y + i * 32 });
    else if (text.trim()) fromText(text, at);
  };
  const locked = () => READ_ONLY || viewOnly.get();
  const onPaste = (event: ClipboardEvent) => {
    const target = document.activeElement;
    if (locked() || (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || (target as HTMLElement).isContentEditable))) return;
    const files = [...(event.clipboardData?.files ?? [])];
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!files.length && !text.trim()) return;
    event.preventDefault();
    take(files, text, centre());
  };
  const canvas = editor.getContainer();
  const onDragOver = (event: DragEvent) => {
    if (!locked()) event.preventDefault();
  };
  const onDrop = (event: DragEvent) => {
    if (locked()) return;
    event.preventDefault();
    const files = [...(event.dataTransfer?.files ?? [])];
    const text = event.dataTransfer?.getData("text/uri-list") || event.dataTransfer?.getData("text/plain") || "";
    take(files, text, editor.screenToPage({ x: event.clientX, y: event.clientY }));
  };
  addEventListener("paste", onPaste);
  canvas.addEventListener("dragover", onDragOver);
  canvas.addEventListener("drop", onDrop);
  return () => {
    removeEventListener("paste", onPaste);
    canvas.removeEventListener("dragover", onDragOver);
    canvas.removeEventListener("drop", onDrop);
  };
}

/** The card the user clicked into keeps the wheel until the pointer leaves it or Escape is pressed. */
function releaseActiveCard(): () => void {
  const onMove = (event: PointerEvent) => {
    const key = activeCard.get();
    if (!key) return;
    const [page, card] = key.split("/");
    if (!(event.target as Element | null)?.closest?.(`[data-shape-id="${shapeIdOf(page!, card!)}"]`)) activeCard.set(null);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") activeCard.set(null);
  };
  addEventListener("pointermove", onMove, true);
  addEventListener("keydown", onKey, true);
  return () => {
    removeEventListener("pointermove", onMove, true);
    removeEventListener("keydown", onKey, true);
  };
}

/**
 * A wheel over the board while no card is active belongs to the board, and the gesture stays the board's while it lasts
 * (CardShape.tsx's frames read `boardWheel`). The browser's own page zoom (Ctrl/Cmd+wheel, Safari's pinch) is blocked by
 * the first script in index.html, before the app loads.
 */
function noteBoardWheel(): () => void {
  const onWheel = (event: WheelEvent) => {
    if (!activeCard.get() && (event.target as Element | null)?.closest?.(".board-canvas")) boardWheel.at = performance.now();
  };
  addEventListener("wheel", onWheel, { capture: true, passive: true });
  return () => removeEventListener("wheel", onWheel, { capture: true });
}

/** While the camera moves, the root carries `board-moving`, and while it rests zoomed out below FAR_ZOOM, `board-far`; the stylesheet uses both to show pictures instead of live content. */
function markMoving(): () => void {
  return react("board moving", () => {
    document.documentElement.classList.toggle("board-moving", editor.getCameraState() === "moving");
    document.documentElement.classList.toggle("board-far", zoomedOut.get());
  });
}

/** Keep the page and camera for this tab, and the page in the address, so a reload or a shared address comes back here. */
function keepView(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        sessionStorage.setItem(VIEW_KEY, JSON.stringify({ page: boardPageOf(editor), camera: editor.getCamera() }));
      } catch {
        return;
      }
      const params = new URLSearchParams(location.search);
      if (params.get("page") !== boardPageOf(editor)) {
        params.set("page", boardPageOf(editor));
        params.delete("card");
        history.replaceState(history.state, "", `?${params}`);
      }
    }, 300);
  };
  const stop = react("keep the view", () => {
    editor.getCamera();
    editor.getCurrentPageId();
    save();
  });
  const onPop = (event: PopStateEvent) => {
    const state = (event.state ?? {}) as { page?: string; card?: string | null };
    const params = new URLSearchParams(location.search);
    const page = state.page ?? params.get("page");
    if (page) goTo(editor, page, state.card ?? params.get("card"), false);
  };
  addEventListener("popstate", onPop);
  return () => {
    stop();
    clearTimeout(timer);
    removeEventListener("popstate", onPop);
  };
}

/** Where to look first: the address's page and card, else the view this tab last had, else every page fitted. */
function firstView(loaded: BoardData): void {
  for (const page of loaded.pages) {
    editor.setCurrentPage(pageIdOf(page.id));
    fitCards(editor, false);
  }
  const page = query.get("page");
  if (page && loaded.pages.some((p) => p.id === page)) return goTo(editor, page, query.get("card"), false);
  try {
    const kept = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") as { page: string; camera: { x: number; y: number; z: number } } | null;
    if (kept && loaded.pages.some((p) => p.id === kept.page)) {
      editor.setCurrentPage(pageIdOf(kept.page));
      editor.setCamera(kept.camera, { immediate: true });
      return;
    }
  } catch {
    // no stored view: fall through to the first page
  }
  if (loaded.pages[0]) editor.setCurrentPage(pageIdOf(loaded.pages[0].id));
}

/** Shot mode, for the server's screenshots: one page, the camera on the region, then a ready flag. */
async function shoot(): Promise<void> {
  if (!SHOT_PAGE || !SHOT_REGION) return;
  editor.setCurrentPage(pageIdOf(SHOT_PAGE));
  const [x, y, w, h] = SHOT_REGION as [number, number, number, number];
  editor.zoomToBounds(new Box(x, y, w, h), { inset: 0, immediate: true });
  for (let i = 0; i < 150; i++) {
    const images = [...document.querySelectorAll("img")];
    const busy = Object.values(cardStates.get()).some((s) => s.running);
    if (!busy && images.every((image) => image.complete)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, 1500));
  (window as unknown as { __CANVAE_READY__: boolean }).__CANVAE_READY__ = true;
}

/** Tell the server how this page came to load (a first visit, a reload, Back/Forward, the browser restoring a discarded tab), so an unexpected reload can be traced. */
function reportLoad(): void {
  const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const body = { port: Number(location.port), page: `/${TOKEN}/`, how: entry?.type ?? "unknown", discarded: (document as unknown as { wasDiscarded?: boolean }).wasDiscarded ?? false };
  void fetch("/api/loaded", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
}

export function App() {
  const message = useValue(problem);
  const look = useValue("look", () => board.get()?.look ?? "cards", []);
  const locked = useValue(viewOnly);
  useEffect(() => {
    document.documentElement.dataset.look = look;
  }, [look]);
  useEffect(() => {
    if (READ_ONLY) return editor.updateInstanceState({ isReadonly: true });
    if (locked) editor.setCurrentTool("select");
    editor.updateInstanceState({ isReadonly: locked });
  }, [locked]);
  useEffect(() => {
    let stopped = false;
    const stops = [keepGroupsSelected(editor), startThreadDrag(editor, () => void loadBoard().then(mirror)), listen(), releaseActiveCard(), noteBoardWheel(), markMoving(), trackPointer(), ...(READ_ONLY ? [] : [takeContent()])];
    void loadBoard().then((loaded) => {
      if (stopped) return;
      mirror(loaded);
      if (SHOT_PAGE) void shoot();
      else {
        firstView(loaded);
        stops.push(keepView());
      }
    });
    void loadComments();
    void loadDrawings();
    if (!SHOT_PAGE) void loadInvitations();
    if (!SHOT_PAGE) reportLoad();
    return () => {
      stopped = true;
      for (const stop of stops) stop();
    };
  }, []);
  return (
    <div className={SHOT_PAGE ? "app shot" : "app"}>
      <Board shot={!!SHOT_PAGE}>
        <DrawingLayer />
        {SHOT_PAGE ? null : (
          <>
            <CommentLayer />
            <TextPlacer />
            <InvitationHighlight />
          </>
        )}
      </Board>
      {SHOT_PAGE ? null : (
        <>
          <Rail editor={editor} />
          {locked ? null : <Toolbar editor={editor} />}
          <Panel editor={editor} />
          <SearchDialog editor={editor} />
          <InvitationDialog editor={editor} />
        </>
      )}
      {message && !SHOT_PAGE ? <div className="problem">{message}</div> : null}
      <Notice />
    </div>
  );
}
