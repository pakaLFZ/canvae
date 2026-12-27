/**
 * The board's pages, fetched a page at a time: the first load brings the board with every page named and the page in
 * view with its cards; a page is fetched when it is opened, the pages beside it in the rail when the browser is idle.
 * A change on the server fetches the page in view again and marks the other fetched pages stale, so they are fetched
 * again when they are opened. Each page's cards and thread headers become the editor's shapes as the page arrives.
 */
import { react, transact } from "@tldraw/state";
import { COLLAPSED_H } from "./CardShape";
import { editor, type CardShape, type Shape, type ShapeId, type ThreadShape, CARD, THREAD } from "./editor";
import { board, fetchPage, loadShell, pageIdOf, putPage, shapeIdOf, threadIdOf, type Board, type Card, type Page } from "./model";
import { fitCards } from "./Toolbar";

const SHOT = new URLSearchParams(location.search).has("shot");
const stale = new Set<string>();
const fetching = new Map<string, Promise<void>>();
/** The newest fetch of each page whose answer is in: an older answer arriving after it is dropped. A newer fetch still under way drops nothing, or a board edited faster than its page loads would never show a change. */
const newest = new Map<string, number>();
let asks = 0;
/** Pages whose camera has been placed, by a fit when first opened or by a jump to a card, a comment or a kept view. */
const placed = new Set<string>();

export const currentPage = () => editor.getCurrentPageId().slice("page:".length);

const pageData = (id: string): Page | undefined => board.get()?.pages.find((p) => p.id === id);

/** Whether the page's cards are in hand, even if a change on the server has made them stale since. */
export const hasCards = (id: string) => !!pageData(id)?.loaded;

export function cardShape(card: Card): CardShape {
  return { id: shapeIdOf(card.page, card.id), type: CARD, x: card.x, y: card.y, props: { w: card.w, h: card.collapsed ? COLLAPSED_H : card.h, page: card.page, card: card.id, section: !!card.section } };
}

function threadShape(page: string, header: { id: string; title: string; x: number; y: number; w: number }): ThreadShape {
  return { id: threadIdOf(page, header.id), type: THREAD, x: header.x, y: header.y, props: { w: header.w, h: 32, page, thread: header.id, title: header.title } };
}

export function sameShape(a: Shape | undefined, b: Shape): boolean {
  if (!a || a.type !== b.type || a.x !== b.x || a.y !== b.y || a.props.w !== b.props.w || a.props.h !== b.props.h) return false;
  if (a.type === CARD) return !!a.props.section === !!(b as CardShape).props.section;
  return a.props.title === (b as ThreadShape).props.title;
}

/** Make the editor's shapes of one page match its cards and thread headers. */
function mirrorPage(page: Page): void {
  const wanted = new Set<ShapeId>();
  const put: Shape[] = [];
  const shapes: Shape[] = [];
  for (const card of page.cards) shapes.push(cardShape(card));
  for (const header of page.layout?.threads ?? []) shapes.push(threadShape(page.id, header));
  for (const shape of shapes) {
    wanted.add(shape.id);
    if (!sameShape(editor.getShape(shape.id), shape)) put.push(shape);
  }
  const gone: ShapeId[] = [];
  for (const shape of Object.values(editor.shapes.get())) if (shape.props.page === page.id && !wanted.has(shape.id)) gone.push(shape.id);
  editor.putShapes(put, gone);
}

/** Make the editor's pages match the board's, dropping the shapes of pages that are gone. */
function mirrorPages(loaded: Board): void {
  transact(() => {
    const ids = new Set<string>();
    const pages = [];
    for (const page of loaded.pages) {
      ids.add(page.id);
      pages.push({ id: pageIdOf(page.id), name: page.title });
    }
    editor.pages.set(pages);
    const first = loaded.pages[0];
    if (first && !ids.has(currentPage())) editor.setCurrentPage(pageIdOf(first.id));
    const gone: ShapeId[] = [];
    for (const shape of Object.values(editor.shapes.get())) if (!ids.has(shape.props.page)) gone.push(shape.id);
    editor.putShapes([], gone);
  });
}

/** Take a fetched page in. An open, empty page whose first cards come from an agent or another window shows them, as opening it would; a card the user makes here is on the board before its fetch, and leaves the view where it is. */
function put(fetched: Page | null): void {
  if (!fetched) return;
  const empty = !SHOT && fetched.id === currentPage() && hasCards(fetched.id) && !editor.getCurrentPageBounds();
  mirrorPage(putPage(fetched));
  if (empty) fitCards(editor, false);
}

/** Fetch the page unless its cards are in hand and fresh. */
export function ensurePage(id: string): Promise<void> {
  if (hasCards(id) && !stale.has(id)) return Promise.resolve();
  return fetching.get(id) ?? refetch(id);
}

function refetch(id: string): Promise<void> {
  const ask = ++asks;
  stale.delete(id);
  const done = fetchPage(id)
    .then((page) => {
      if ((newest.get(id) ?? 0) > ask) return;
      newest.set(id, ask);
      put(page);
    })
    .finally(() => {
      if (fetching.get(id) === done) fetching.delete(id);
    });
  fetching.set(id, done);
  return done;
}

/** The first load: the board with its pages named, and the page that opens first with its cards, fetched side by side. */
export async function loadBoard(first: string | null): Promise<Board> {
  const [shell, page] = await Promise.all([loadShell(), first ? fetchPage(first) : null]);
  if (shell) mirrorPages(shell);
  put(page);
  return board.get()!;
}

let reloading: Promise<void> | null = null;
let changedSince = false;

/** A change on the server: read the board again. Changes that arrive during a reload are read together by one more after it. */
export function reloadBoard(): Promise<void> {
  if (reloading) changedSince = true;
  reloading ??= readAgain().finally(() => (reloading = null));
  return reloading;
}

async function readAgain(): Promise<void> {
  do {
    changedSince = false;
    await readOnce();
  } while (changedSince);
}

/** The board again, the page in view fetched again, every other fetched page marked stale. */
async function readOnce(): Promise<void> {
  const shell = await loadShell();
  if (shell) mirrorPages(shell);
  const now = currentPage();
  for (const page of board.get()?.pages ?? []) if (page.loaded && page.id !== now) stale.add(page.id);
  await refetch(now);
}

/** Note that the camera of a page has been placed, so its first opening does not fit the page over it. */
export const placeCamera = (page: string) => void placed.add(page);

/** The pages before and after one in the rail's order, folders opened. */
function neighbours(id: string): string[] {
  const current = board.get();
  if (!current) return [];
  const order: string[] = [];
  for (const item of current.rail ?? []) {
    const folder = current.folders?.[item];
    if (folder) for (const page of folder.pages) order.push(page);
    else order.push(item);
  }
  const at = order.indexOf(id);
  if (at < 0) return [];
  const found: string[] = [];
  if (at > 0) found.push(order[at - 1]!);
  if (at < order.length - 1) found.push(order[at + 1]!);
  return found;
}

const whenIdle = (run: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(run, { timeout: 2000 }) : setTimeout(run, 200));

function prefetchAround(id: string): void {
  whenIdle(() => {
    for (const page of neighbours(id)) void ensurePage(page);
  });
}

function opened(id: string): void {
  if (currentPage() !== id) return;
  if (!placed.has(id)) {
    placed.add(id);
    fitCards(editor, false);
  }
  if (!SHOT) prefetchAround(id);
}

/** Fetch each page as it is opened (or fetch it again when stale), and fit it on its first opening. */
export function followCurrentPage(): () => void {
  return react("fetch the page in view", () => {
    const id = currentPage();
    queueMicrotask(() => void ensurePage(id).then(() => opened(id)));
  });
}
