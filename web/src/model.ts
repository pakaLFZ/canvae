/**
 * What the browser knows of the board, held in signals (@tldraw/state) so every card and bar redraws when it changes, and the
 * calls that change it on the server.
 */
import { atom } from "@tldraw/state";
import type { PageId, ShapeId } from "./editor";
import type { Seen } from "./commentView";
import type { Grid } from "../../src/core/grid";
import type { Stroke, TableStyle } from "../../src/core/board";
import type { Numbers } from "../../src/core/numbers";

export type Variable = { type: "number"; min: number; max: number; step: number; value: number } | { type: "choice"; options: string[]; value: string } | { type: "multi"; options: string[]; value: string[] };
export type Value = Variable["value"];

import type { ChartSpec } from "./Chart";

export type CardOutput = { image: string } | { html: string; cover?: string } | { table: { columns: string[]; rows: (string | number | null)[][]; widths?: (number | null)[]; style?: TableStyle } } | { chart: ChartSpec };

export interface CardState {
  running: boolean;
  output: CardOutput | null;
  error: string | null;
  base: string | null;
  seconds: number | null;
  run?: number;
  values?: Record<string, string | number>;
}

export interface Card {
  id: string;
  page: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  depends: string[];
  bind: string[];
  text?: string;
  control?: string;
  embed?: string;
  button?: string;
  link?: string;
  collapsed?: boolean;
  fixed?: boolean;
  section?: boolean;
  /** A section's fill: "none", "tint" (the default) or a CSS colour. */
  fill?: string;
  /** A section's line: "none", "line" (the default) or a CSS colour. */
  border?: string;
  /** A section's line width in px (default 1). */
  borderWidth?: number;
  cite?: string;
  source?: string;
  /** A code block's language: the text shows highlighted instead of as Markdown. */
  code?: string;
  step?: number;
  stack?: string;
  /** "user": put where it is by the user's hand, so it may overlap others. */
  placed?: "user";
  /** A table's style laid over its script's. */
  tableStyle?: TableStyle;
  /** A table's column widths in px (null: automatic), over the script's. */
  columnWidths?: (number | null)[];
  /** An image shown in place of the HTML card until it is clicked (an absolute path on the server). */
  cover?: string;
  /** Stays its cover until clicked; only then the live card loads. */
  trigger?: boolean;
  /** No fill of its own: what is behind the card shows through its content's transparent parts (default: the paper look). */
  clear?: boolean;
  /** When the cover file last changed (ms), so the browser fetches it again then. */
  coverVersion?: number | null;
  /** When the file the card shows last changed (ms), so its frame reloads then and only then. */
  version?: number | null;
  state: CardState;
}

export interface Arrow {
  from: string;
  to: string;
  label?: string;
}

export interface Group {
  cards: string[];
  /** The groups this group holds (groups nest; src/core/groups.ts). */
  groups?: string[];
  title?: string;
}

export interface Thread {
  id: string;
  title: string;
  groups: string[];
}

export interface ThreadBox {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Page {
  id: string;
  title: string;
  variables: Record<string, Variable>;
  arrows?: Record<string, Arrow>;
  groups?: Record<string, Group>;
  threads?: Thread[];
  /** Where the server's thread layout puts each thread's header, and where the first thread starts. */
  layout?: { origin: { x: number; y: number }; threads: ThreadBox[] };
  cards: Card[];
  /** Whether its cards, variables and groups have been fetched; until then it holds none and only its counts below. */
  loaded?: boolean;
}

export interface Folder {
  title: string;
  pages: string[];
}

export interface Board {
  title: string;
  pages: Page[];
  /** The rail's top level in order: loose page ids and folder ids. */
  rail: string[];
  folders: Record<string, Folder>;
  look?: "cards" | "paper";
  figureNumbers?: boolean;
  /** The numbers of figure cards and sections, by `page/card`. */
  numbers?: Pick<Numbers, "figures" | "groups">;
  /** The page grid a drag or resize snaps to (src/core/grid.ts); null on a board placed freely. */
  grid?: Grid | null;
}

/** The figure number of a card when the board numbers its captions; it stays with the card wherever it moves (src/core/numbers.ts). */
export function figureNumber(current: Board | null, page: string, id: string): number | null {
  return (current?.figureNumbers && current.numbers?.figures[cardKey(page, id)]) || null;
}

/** The group number of a section, written in front of its title ("2", "2.1" inside section 2); it stays with the section wherever it moves. */
export function groupNumber(current: Board | null, page: string, id: string): string | null {
  return current?.numbers?.groups[cardKey(page, id)] ?? null;
}

export interface CommentMessage {
  author: string;
  at: string;
  text: string;
  shot?: string;
}

export type CommentStatus = "open" | "answered" | "held" | "resolved";

export interface BoardComment {
  id: string;
  page: string;
  region: [number, number, number, number] | null;
  cards: string[];
  thread: CommentMessage[];
  status: CommentStatus;
  rank?: number;
  createdAt: string;
  updatedAt: string;
}

export const rankOf = (comment: BoardComment) => comment.rank ?? Date.parse(comment.createdAt);

const PARTS = location.pathname.split("/");
const isToken = (part: string | undefined) => /^[0-9a-f]{8}$/.test(part ?? "");

/** On the read-only address, `/<secret>/<token>/`, the server answers only GET, so nothing here offers a change. */
export const READ_ONLY = !isToken(PARTS[1]) && isToken(PARTS[2]);

/** What goes before every server path: the secret on the read-only address, nothing otherwise. */
export const PREFIX = READ_ONLY ? `/${PARTS[1]}` : "";

/** The board this page shows, `/<token>/`; null on the workspace's home page. */
export const TOKEN = isToken(PARTS[1]) ? PARTS[1]! : READ_ONLY ? PARTS[2]! : null;

/** Where this board's API, cache and comment files are. */
export const BASE = TOKEN ? `${PREFIX}/${TOKEN}` : "";

/** Which browser tab sent a change, so its own echo from the server is not applied twice. */
export const TAB = Math.random().toString(36).slice(2);

export const board = atom<Board | null>("board", null);
export const cardStates = atom<Record<string, CardState>>("cardStates", {});
export const values = atom<Record<string, Record<string, Value>>>("values", {});
export const comments = atom<BoardComment[]>("comments", []);
export type Tool = "select" | "hand" | "text" | "comment" | "draw";
export const tool = atom<Tool>("tool", "select");
export const problem = atom<string | null>("problem", null);
/** The comment opened in the panel: the only one whose box the canvas draws. */
export const openComment = atom<string | null>("openComment", null);
/** The card the user clicked into: it keeps the wheel and the pinch until the pointer leaves it or Escape is pressed. */
export const activeCard = atom<string | null>("activeCard", null);
/** Where the pointer is on the page, for waking a card's frame as the pointer comes near it. */
export const pointerAt = atom<{ x: number; y: number } | null>("pointerAt", null);
/** Whether every card of a page is kept warm (its frame live), by page id, as the right panel's settings set it; a page not listed is not warm, the default. Remembered per browser. */
const WARM_KEY = `canvae.warm.${TOKEN ?? "home"}`;
function storedWarm(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(WARM_KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}
const warmPages = atom<Record<string, boolean>>("warmPages", storedWarm());
export const warmsAll = (page: string) => warmPages.get()[page] ?? false;
export function setWarmAll(page: string, on: boolean): void {
  const next = { ...warmPages.get(), [page]: on };
  warmPages.set(next);
  try {
    localStorage.setItem(WARM_KEY, JSON.stringify(next));
  } catch {
    return;
  }
}

/** Which gestures a smart card (a drawing in an HTML card: a cavitas viewer, a WebGL plot) keeps for itself instead of passing to the board; remembered per browser. */
export interface SmartGestures {
  wheel: boolean;
  right: boolean;
}
const GESTURES_KEY = "canvae.smart-gestures";
function storedGestures(): SmartGestures {
  try {
    return { wheel: true, right: true, ...(JSON.parse(localStorage.getItem(GESTURES_KEY) ?? "{}") as Partial<SmartGestures>) };
  } catch {
    return { wheel: true, right: true };
  }
}
export const smartGestures = atom<SmartGestures>("smartGestures", storedGestures());
export function setSmartGesture(gesture: keyof SmartGestures, kept: boolean): void {
  const next = { ...smartGestures.get(), [gesture]: kept };
  smartGestures.set(next);
  try {
    localStorage.setItem(GESTURES_KEY, JSON.stringify(next));
  } catch {
    return;
  }
}
const WRAP_KEY = "canvae.code.wrap";
/** Whether code cards wrap a line wider than the card (on unless switched off in the settings, remembered per browser). */
export const wrapsCode = atom<boolean>("wrapsCode", localStorage.getItem(WRAP_KEY) !== "off");
export function setWrapCode(wrap: boolean): void {
  wrapsCode.set(wrap);
  try {
    localStorage.setItem(WRAP_KEY, wrap ? "on" : "off");
  } catch {
    return;
  }
}
const DOTS_KEY = "canvae.page-dots";
/** Whether the pages stand as numbered dots while the left panel is shut (off unless switched on in the settings, remembered per browser). */
export const pageDots = atom<boolean>("pageDots", localStorage.getItem(DOTS_KEY) === "on");
export function setPageDots(on: boolean): void {
  pageDots.set(on);
  try {
    localStorage.setItem(DOTS_KEY, on ? "on" : "off");
  } catch {
    return;
  }
}
/** When the board last took a wheel event (performance.now()): a wheel gesture that began on the board stays the board's while it lasts. */
export const boardWheel = { at: 0 };
/** The collapsed cards whose popout is open. */
export const openPopouts = atom<string[]>("openPopouts", []);
export const searching = atom<boolean>("searching", false);
/** The group the user has entered by double-clicking one of its cards: its members (cards and inner groups) are selected one at a time until Escape (one level out) or a click outside. */
export const enteredGroup = atom<{ page: string; id: string } | null>("enteredGroup", null);

/** The name of the group a card is in directly (the innermost), if any. */
export function groupOfCard(page: string, card: string): string | undefined {
  const groups = board.get()?.pages.find((p) => p.id === page)?.groups ?? {};
  for (const [name, group] of Object.entries(groups)) if (group.cards.includes(card)) return name;
  return undefined;
}

const VIEW_ONLY_KEY = `canvae.viewOnly.${TOKEN}`;
function storedViewOnly(): boolean {
  try {
    return localStorage.getItem(VIEW_ONLY_KEY) === "on";
  } catch {
    return false;
  }
}
/** The right panel's Read only switch: the canvas takes no edits and the tool row is hidden, remembered per board in this browser. */
export const viewOnly = atom<boolean>("viewOnly", storedViewOnly());
export function setViewOnly(on: boolean): void {
  try {
    localStorage.setItem(VIEW_ONLY_KEY, on ? "on" : "off");
  } catch {
    // the switch still holds for this tab
  }
  viewOnly.set(on);
}
/** The transient confirmation pill at the foot of the window ("Copied <link>"). */
export const notice = atom<{ id: number; text: string } | null>("notice", null);

let noticeSeq = 0;

/** Put text on the clipboard; on a plain-http host (VS Code port forwarding) the async API is missing, so fall back to execCommand. */
export async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // fall through to the execCommand path
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

/** One short line to paste into a prompt: the `<board id>/<page id>` link target, the titles, both ids, and the command that reads the page. */
export function pageReference(pageId: string): string {
  const current = board.get();
  const pageTitle = current?.pages.find((p) => p.id === pageId)?.title ?? pageId;
  return `canvae page ${TOKEN}/${pageId}: "${pageTitle}" on the board "${current?.title ?? TOKEN}" (board id ${TOKEN}, page id ${pageId}). Read it: canvae outline --page ${pageId}`;
}

/** Copy the page's reference sentence and confirm it with the pill. */
export function copyPageReference(pageId: string): void {
  void copyText(pageReference(pageId));
  say(`Copied a reference to the canvae page "${board.get()?.pages.find((p) => p.id === pageId)?.title ?? pageId}"`);
}

/** Raise the transient confirmation pill; the newest copy replaces the last. */
export function say(text: string): void {
  notice.set({ id: ++noticeSeq, text });
}

export const cardKey = (page: string, card: string) => `${page}/${card}`;

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  const url = path.startsWith("/api/") ? BASE + path : path.startsWith("/workspace/") ? path.slice("/workspace".length) : path;
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const answer = (await res.json()) as { error?: string; fix?: string };
  if (!res.ok) {
    problem.set(`${answer.error}${answer.fix ? ` (${answer.fix})` : ""}`);
    throw new Error(answer.error);
  }
  return answer;
}

/** `call` for what the user has typed: while the server can't be reached the request waits and is sent again, so the words are not lost. A refusal still ends it. */
export async function callOnceBack(method: string, path: string, body: unknown): Promise<unknown> {
  while (true) {
    try {
      return await call(method, path, body);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      await new Promise((again) => setTimeout(again, 3000));
    }
  }
}

let shellAsks = 0;

/** The board with its pages named and counted but not their cards (`GET /api/board/shell`); the pages already fetched keep their cards. Null when a later call has overtaken this one. */
export async function loadShell(): Promise<Board | null> {
  const ask = ++shellAsks;
  const shell = (await call("GET", "/api/board/shell")) as Board;
  if (ask !== shellAsks) return null;
  if (!shell.pages.length && !READ_ONLY) {
    await addPage("page-1", "Page 1").catch(() => undefined);
    return loadShell();
  }
  const fetched = new Map<string, Page>();
  for (const page of board.get()?.pages ?? []) if (page.loaded) fetched.set(page.id, page);
  const pages: Page[] = [];
  for (const named of shell.pages) {
    const kept = fetched.get(named.id);
    pages.push(kept ? { ...kept, title: named.title } : { ...named, variables: {}, cards: [] });
  }
  const loaded = { ...shell, pages };
  board.set(loaded);
  return loaded;
}

/** One page with its cards, variables and groups, or null when the board has no such page. */
export async function fetchPage(id: string): Promise<Page | null> {
  const res = await fetch(`${BASE}/api/board/pages/${encodeURIComponent(id)}`).catch(() => null);
  return res?.ok ? ((await res.json()) as Page) : null;
}

/** Cards shown here before the server has answered for them (a text block just made), by card key: a page fetched meanwhile keeps them. */
export const arriving = new Map<string, Card>();

/** Put a fetched page in the board, with its cards' states and its variables' values. */
export function putPage(fetched: Page): Page {
  const page = { ...fetched, cards: [...fetched.cards], loaded: true };
  const known = new Set(fetched.cards.map((card) => card.id));
  for (const [key, card] of arriving) {
    if (card.page !== page.id) continue;
    if (known.has(card.id)) arriving.delete(key);
    else page.cards.push(card);
  }
  const states: Record<string, CardState> = { ...cardStates.get() };
  for (const card of page.cards) states[cardKey(page.id, card.id)] = card.state;
  const held: Record<string, Value> = {};
  for (const [name, variable] of Object.entries(page.variables)) held[name] = variable.value;
  const current = board.get();
  if (current) board.set({ ...current, pages: current.pages.map((p) => (p.id === page.id ? page : p)) });
  cardStates.set(states);
  values.set({ ...values.get(), [page.id]: held });
  return page;
}

export async function loadComments(): Promise<void> {
  comments.set((await call("GET", "/api/comments")) as BoardComment[]);
}

export const saveCard = (page: string, card: string, patch: Partial<Pick<Card, "x" | "y" | "w" | "h" | "title" | "text">> & Record<string, unknown>) =>
  call("PATCH", `/api/pages/${page}/cards/${card}`, { ...patch, from: TAB });

/** Keep a text block's words, however long the server is away. */
export const saveText = (page: string, card: string, text: string) => callOnceBack("PATCH", `/api/pages/${page}/cards/${card}`, { text, from: TAB });

export const fitCard = (page: string, card: string, h: number) => call("PATCH", `/api/pages/${page}/cards/${card}`, { h, fit: true });

export const reportOverflow = (page: string, card: string, content: number | null) => call("POST", `/api/pages/${page}/cards/${card}/overflow`, { content });

export const restoreCard = (kept: string) => call("POST", "/api/trash/restore", { kept });

export const alignPage = (page: string) => call("POST", `/api/pages/${page}/align`, {}) as Promise<{ moved: { id: string; x: number; y: number }[] }>;

export const stackCards = (page: string, name: string, cards: string[]) => call("POST", `/api/pages/${page}/stacks/${name}`, { cards });

export const arrangeCards = (page: string, cards: string[], columns: number) => call("POST", `/api/pages/${page}/arrange`, { cards, columns, prefix: `column-${Date.now().toString(36)}` });

/** Show a page's groups at once, before the server's own refresh arrives. */
function showGroups(page: string, groups: Record<string, Group>): void {
  const current = board.get();
  if (current) board.set({ ...current, pages: current.pages.map((p) => (p.id === page ? { ...p, groups } : p)) });
}

export async function saveGroup(page: string, id: string, cards: string[], title?: string): Promise<{ id: string; groups: Record<string, Group> }> {
  const saved = (await call("POST", `/api/pages/${page}/groups`, { id, cards, ...(title ? { title } : {}) })) as { id: string; groups: Record<string, Group> };
  showGroups(page, saved.groups);
  return saved;
}

export const replaceGroups = (page: string, groups: Record<string, Group>) => call("PUT", `/api/pages/${page}/groups`, { groups });

/** Number every figure and section afresh by its place; the answer holds the numbers before and after, for undo. */
export const renumber = () => call("POST", "/api/numbers/renumber", {}) as Promise<{ before: Numbers; after: Numbers }>;

export const putNumbers = (numbers: Numbers) => call("PUT", "/api/numbers", numbers);

export const moveItem = (page: string, item: string, thread: string, index: number) => call("POST", `/api/pages/${page}/items/${item}/move`, { thread, index });

export const moveThread = (page: string, thread: string, after: string | null) => call("POST", `/api/pages/${page}/threads/${thread}/move`, { after });

export const addArrow = (page: string, from: string, to: string) => call("POST", `/api/pages/${page}/arrows`, { from, to });

export const removeArrow = (page: string, id: string) => call("DELETE", `/api/pages/${page}/arrows/${id}`);

export interface SearchHit {
  id: string;
  board: string;
  boardTitle: string;
  page: string;
  pageTitle: string;
  card: string;
  title: string;
  snippet: string;
}

/** Every board of the workspace; on the read-only address, this board alone. */
export const searchCards = (query: string) => call("POST", READ_ONLY ? "/api/search" : "/workspace/api/search", { query }) as Promise<SearchHit[]>;

export interface Citation {
  key: string;
  ok: boolean;
  short?: string;
  reference?: string;
  title?: string;
  doi?: string;
  url?: string;
  pdf?: string;
  error?: string;
}

const citationCache = new Map<string, Promise<Citation>>();

/** Each key resolved once per tab: the server looks it up (and keeps it) on first use. */
export function citations(keys: string[]): Promise<Record<string, Citation>> {
  const missing = keys.filter((key) => !citationCache.has(key));
  if (missing.length) {
    const asked = call("POST", "/api/citations", { keys: missing }).catch(() => ({})) as Promise<Record<string, Citation>>;
    for (const key of missing) citationCache.set(key, asked.then((all) => all[key] ?? { key, ok: false, error: "the server gave no answer" }));
  }
  return Promise.all(keys.map(async (key) => [key, await citationCache.get(key)!] as const)).then((pairs) => Object.fromEntries(pairs));
}

export interface Preview {
  title: string | null;
  description: string | null;
  image: string | null;
  site: string;
}

export const preview = (url: string) => call("POST", "/api/preview", { url }) as Promise<Preview>;

export async function uploadFile(page: string, file: File, at: { x: number; y: number }, shown?: { w: number; title: string }): Promise<Card | null> {
  const res = await fetch(`${BASE}/api/pages/${page}/upload?name=${encodeURIComponent(file.name)}&x=${Math.round(at.x)}&y=${Math.round(at.y)}${shown ? `&w=${Math.round(shown.w)}&title=${encodeURIComponent(shown.title)}` : ""}`, { method: "POST", body: file });
  const answer = (await res.json()) as Card & { error: string };
  if (res.ok) return answer;
  problem.set(answer.error);
  return null;
}

export const saveVariable = (page: string, name: string, value: Value) => call("PUT", `/api/pages/${page}/variables/${name}`, { value, from: TAB });

export function addControl(page: string, name: string, at: { x: number; y: number }) {
  const taken = new Set(board.get()?.pages.find((p) => p.id === page)?.cards.map((c) => c.id) ?? []);
  let id = `control-${name}`;
  for (let n = 2; taken.has(id); n++) id = `control-${name}-${n}`;
  return call("POST", `/api/pages/${page}/cards`, { id, control: name, x: Math.round(at.x - 210), y: Math.round(at.y - 32), w: 420, h: 64, from: TAB });
}

export const deletePage = (id: string) => call("DELETE", `/api/pages/${id}`);

export const deleteCard = (page: string, card: string) => call("DELETE", `/api/pages/${page}/cards/${card}`) as Promise<{ removed: string; kept: string }>;

export const addCard = (page: string, fields: Record<string, unknown>) => call("POST", `/api/pages/${page}/cards`, fields) as Promise<Card>;

/** Make a chart or table card of pasted data (its numbers beside a script that prints them). */
export const addData = (page: string, fields: Record<string, unknown>) => call("POST", `/api/pages/${page}/data`, { ...fields, from: TAB }) as Promise<Card>;

/** Each card's script and inputs with their sha256, as `canvae trace` lists them. */
export const traces = () => call("GET", "/api/trace") as Promise<{ page: string; card: string; script: string; script_sha256?: string; inputs?: { path: string; sha256: string | null }[] }[]>;

/** Cards copied in some tab of the workspace: their board, page and ids. */
export interface CopiedCards {
  board: string;
  page: string;
  cards: string[];
}

/** Paste copies of the cards on a page of this board, their box's top-left corner at `at`: the board they come from makes them here. */
export const copyCards = (copied: CopiedCards, page: string, at: { x: number; y: number }) =>
  call("POST", `${PREFIX}/${copied.board}/api/pages/${copied.page}/copy`, { cards: copied.cards, board: TOKEN, to: page, x: Math.round(at.x), y: Math.round(at.y), from: TAB }) as Promise<{ page: string; cards: { from: string; to: string }[]; strokes: string[] }>;

export const addPage = (id: string, title: string, folder: string | null = null) => call("POST", "/api/pages", { id, title, ...(folder ? { folder } : {}) });

export const addFolder = (id: string, title: string) => call("POST", "/api/folders", { id, title });

export const renameFolder = (id: string, title: string) => call("PATCH", `/api/folders/${id}`, { title });

/** Take a folder off the rail; its pages stay where it stood. */
export const deleteFolder = (id: string) => call("DELETE", `/api/folders/${id}`);

export const moveFolder = (id: string, before: string | null) => call("POST", `/api/folders/${id}/move`, { before });

export const renamePage = (id: string, title: string) => call("PATCH", `/api/pages/${id}`, { title });

export const renameBoard = (title: string) => call("PATCH", `/workspace/api/boards/${TOKEN}`, { title });

/** Put a page into a folder (null: the rail's top level), before an item of that list or last. */
export const movePage = (id: string, folder: string | null, before: string | null) => call("POST", `/api/pages/${id}/move`, { folder, before });

/** Show a comment at once, as sent by the user, and send it; the server's copy replaces it, and a refused send takes it away again. */
export async function addComment(page: string, region: [number, number, number, number] | null, text: string, nonce: string, cards?: string[], seen?: Seen | null): Promise<void> {
  const now = new Date().toISOString();
  const shown: BoardComment = {
    id: `sending-${nonce}`,
    page,
    region,
    cards: cards ?? [],
    thread: [{ author: "user", at: now, text }],
    status: "open",
    createdAt: now,
    updatedAt: now,
  };
  comments.set([...comments.get(), shown]);
  try {
    const saved = (await callOnceBack("POST", "/api/comments", { page, region, text, nonce, cards, where: seen?.where })) as BoardComment;
    const others = comments.get().filter((comment) => comment.id !== shown.id && comment.id !== saved.id);
    comments.set([...others, saved]);
    void seen?.send(saved.id, 0);
  } catch {
    comments.set(comments.get().filter((comment) => comment.id !== shown.id));
  }
}

export const moveComment = (id: string, change: { status?: CommentStatus; rank?: number }) => call("PATCH", `/api/comments/${id}`, change);

/** Show a reply at once, as sent by the user, and send it; a refused send takes it away again. */
export async function replyComment(id: string, text: string, seen?: Seen | null): Promise<void> {
  const message = { author: "user", at: new Date().toISOString(), text };
  const withMessage = (comment: BoardComment): BoardComment => ({ ...comment, thread: [...comment.thread, message], status: "open", updatedAt: message.at });
  comments.set(comments.get().map((comment) => (comment.id === id ? withMessage(comment) : comment)));
  try {
    const saved = (await callOnceBack("POST", `/api/comments/${id}/messages`, { text, where: seen?.where })) as BoardComment;
    comments.set(comments.get().map((comment) => (comment.id === id ? saved : comment)));
    void seen?.send(id, saved.thread.length - 1);
  } catch {
    comments.set(comments.get().map((comment) => (comment.id === id ? { ...comment, thread: comment.thread.filter((m) => m !== message) } : comment)));
  }
}

/** The strokes of every page's drawing (drawing mode, Draw.tsx), by page id. */
export const drawings = atom<Record<string, Stroke[]>>("drawings", {});

/** Quiet when it fails: a server started before drawing mode existed has no drawings to show, which is no problem to report. */
export async function loadDrawings(): Promise<void> {
  const res = await fetch(`${BASE}/api/drawings`).catch(() => null);
  if (res?.ok) drawings.set((await res.json()) as Record<string, Stroke[]>);
}

export function setPageStrokes(page: string, strokes: Stroke[]): void {
  drawings.set({ ...drawings.get(), [page]: strokes });
}

export const sendStrokes = (page: string, strokes: Stroke[]) => call("POST", `/api/pages/${page}/drawings`, { strokes, from: TAB });

export const sendStrokeRemoval = (page: string, ids: string[]) => call("POST", `/api/pages/${page}/drawings/remove`, { ids, from: TAB });

export interface Invitation {
  id: string;
  from: string;
  text: string;
  page: string;
  card: string | null;
  region: [number, number, number, number] | null;
  status: "pending" | "followed" | "declined";
  createdAt: string;
  answeredAt?: string;
}

/** Every invitation of the board, pending and answered, as the server holds them. */
export const invitations = atom<Invitation[]>("invitations", []);

/** On the read-only address the answer cannot be sent, so it is kept in this browser: the ids answered here. */
const ANSWERED_HERE_KEY = `canvae.invitations.answered.${TOKEN}`;
function storedAnsweredHere(): string[] {
  try {
    return JSON.parse(localStorage.getItem(ANSWERED_HERE_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}
export const answeredHere = atom<string[]>("answeredHere", READ_ONLY ? storedAnsweredHere() : []);

/** Quiet when it fails: a server started before invitations existed has none to show. */
export async function loadInvitations(): Promise<void> {
  const res = await fetch(`${BASE}/api/invitations`).catch(() => null);
  if (res?.ok) invitations.set((await res.json()) as Invitation[]);
}

export function putInvitation(invitation: Invitation): void {
  const others = invitations.get().filter((one) => one.id !== invitation.id);
  invitations.set([...others, invitation]);
}

/** The user's answer: taken off the screen at once and sent; on the read-only address only remembered here. */
export async function answerInvitation(id: string, answer: "followed" | "declined"): Promise<void> {
  answeredHere.set([...answeredHere.get(), id]);
  if (READ_ONLY) {
    try {
      localStorage.setItem(ANSWERED_HERE_KEY, JSON.stringify(answeredHere.get().slice(-200)));
    } catch {
      // answered for this tab only
    }
    return;
  }
  putInvitation((await call("POST", `/api/invitations/${id}/answer`, { answer })) as Invitation);
}

export const resolveComment = (id: string) => call("POST", `/api/comments/${id}/resolve`, {});

export function setValue(page: string, name: string, value: Value): void {
  const all = values.get();
  values.set({ ...all, [page]: { ...all[page], [name]: value } });
}

export const pageIdOf = (page: string) => `page:${page}` as PageId;
export const shapeIdOf = (page: string, card: string) => `shape:${page}__${card}` as ShapeId;
export const arrowIdOf = (page: string, arrow: string) => `shape:${page}__arrow__${arrow}` as ShapeId;
export const threadIdOf = (page: string, thread: string) => `shape:${page}__thread__${thread}` as ShapeId;
