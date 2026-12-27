/**
 * One board's app under its address `/<token>/`: the JSON API every CLI verb goes through, the event stream its
 * browsers listen on, its output cache and its comment screenshots. The workspace server mounts one per board.
 *
 * Layout rules the server keeps, so an agent never computes coordinates it does not want to: a card takes the height
 * of its content (the browser measures it and sends `fit`); the cards below a card that grows or shrinks move with it;
 * the cards of a column stack sit one under another, `gap` apart; moving a section moves the cards inside it.
 */
import { closeSync, openSync, readSync, unwatchFile, watchFile, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import MiniSearch from "minisearch";
import ogs from "open-graph-scraper";
import { columnAt, columnX, DEFAULT_GRID, freeCell, meet, migrateBoxes, pitch, spaceBand, spanOf, spanWidth, standardSpan, toRow, upToRow, type Box, type Grid, type SpaceAt } from "../core/grid.js";
import { HEADER_SPACE, layoutThreads, normaliseThreads, type ThreadLayout } from "../core/layout.js";
import { numberLabel } from "../core/numbers.js";
import { cardsIn, chainOf, topGroups, topOf } from "../core/groups.js";
import { carries, clashFix, clashMessage, frameClashes, frameSpacing, innermostSection, outsetBox, sectionOutsets, sectionParents, FRAME_GAP, SECTION_MARGIN, type FrameClash } from "../core/sections.js";
import { layoutProblems, type LayoutCard, type LayoutProblem } from "../core/tidy.js";
import { cardOutput, citationsIn, fillValues, footprint, isModel, LINK_TARGETS, parseLink, parseRecord, Refused, runs, sameDeclaration, SCREEN, variable as variableSchema, type Arrow, type Card, type Group, type Page, type Region, type Stroke, type Thread, type Variable } from "../core/board.js";
import { queueOrder, USER, whereOf } from "../core/comments.js";
import type { Citations } from "./citations.js";
import { CommentStore } from "./comments.js";
import { InvitationStore } from "./invitations.js";
import { NumberBook } from "./numberbook.js";
import { Posters } from "./posters.js";
import { Events, IMMUTABLE, notFound, Routes, sendFile, sendFrameFile, sendPicture, sendSharedFile, text, type Body } from "./http.js";
import { isResizable } from "./variants.js";
import { usualPython } from "./python.js";
import { Runner, type CardState } from "./runner.js";
import { defaultRuns, RunPool } from "./runpool.js";
import { refreshStale, runsView } from "./runs.js";
import { BoardStore, writeAtomic } from "./store.js";
import { stateDir, setting } from "../core/names.js";

export const GAP = 24;

export interface BoardAppOptions {
  /** The tokens of every board the server holds, so a link to another board can be checked. */
  boards: () => string[];
  /** Another board of the server by its token, for a copy pasted there; null when the server holds none of that token. */
  app: (token: string) => BoardApp | null;
  citations: Citations | null;
  /** BibTeX files whose keys citations may use, besides the board's own references.bib. */
  bibFiles: string[];
  /** The server's places for card runs, shared by its boards. */
  pool: RunPool;
  /** The netron checkout whose `source/` folder shows model embeds, or null when none is configured. */
  netron: string | null;
}

export interface Problem {
  kind: LayoutProblem["kind"] | "cut-off" | "broken-link" | "failed" | "stale" | "unresolved" | "missing-file" | "citation" | "low-res-cover";
  page: string;
  card: string;
  message: string;
  fix: string;
}

export interface SearchEntry {
  id: string;
  board: string;
  boardTitle: string;
  page: string;
  pageTitle: string;
  card: string;
  title: string;
  text: string;
}

const isUrl = (value: string) => /^https?:\/\//.test(value);
/** Device pixels a cover should hold per CSS pixel of its card's width: a retina screen's at zoom 1. */
const COVER_DENSITY = 2;

/** A PNG's width from its header, or null for a file that is not a PNG or cannot be read. */
function pngWidth(file: string): number | null {
  if (!/\.png$/i.test(file) || !existsSync(file)) return null;
  const head = Buffer.alloc(24);
  const handle = openSync(file, "r");
  try {
    if (readSync(handle, head, 0, 24, 0) < 24 || head.readUInt32BE(0) !== 0x89504e47) return null;
    return head.readUInt32BE(16);
  } finally {
    closeSync(handle);
  }
}

const sharesWidth = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w;
const boxOf = (card: Card): Box => ({ x: card.x, y: card.y, w: card.w, h: footprint(card) });
/** A change that comes from a browser tab (its tab id, or "undo") rather than an agent's command or plan. */
const byUser = (from: unknown) => typeof from === "string" && from !== "cli";
const PASTED_DATA_SCRIPT = `"""Shows data.json, pasted here from another program."""
import json
from pathlib import Path

source = Path(__file__).with_name("data.json")
output = json.loads(source.read_text())
output["inputs"] = [str(source)]
print(json.dumps(output))
`;
const inside = (card: Card, box: Card) => card.x >= box.x && card.y >= box.y && card.x + card.w <= box.x + box.w && card.y + footprint(card) <= box.y + box.h;

function stripTags(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

/** The entries matching the words, best first, each with a short piece of its text around the first match. */
export function searchIn(entries: SearchEntry[], query: string): (Omit<SearchEntry, "text"> & { snippet: string })[] {
  const index = new MiniSearch<SearchEntry>({ fields: ["title", "text", "pageTitle", "boardTitle"], storeFields: ["board", "boardTitle", "page", "pageTitle", "card", "title", "text"], searchOptions: { prefix: true, fuzzy: 0.15, boost: { title: 3 } } });
  index.addAll(entries);
  const first = query.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const found: (Omit<SearchEntry, "text"> & { snippet: string })[] = [];
  for (const hit of index.search(query).slice(0, 30)) {
    const words = String(hit.text);
    const at = Math.max(0, words.toLowerCase().indexOf(first));
    found.push({ id: hit.id as string, board: hit.board, boardTitle: hit.boardTitle, page: hit.page, pageTitle: hit.pageTitle, card: hit.card, title: hit.title, snippet: words.slice(Math.max(0, at - 60), at + 120).trim() });
  }
  return found;
}

/** What a copy carries from one page to another: the cards with their folders, the arrows between them, the groups wholly among them, the strokes drawn inside their boxes, the variables they use, and the box around the cards. */
export interface Copied {
  cards: { card: Card; folder: string }[];
  arrows: Arrow[];
  groups: Record<string, Group>;
  strokes: Stroke[];
  variables: Record<string, Variable>;
  box: Box;
}

const strokeBox = (stroke: Stroke): Box => {
  const xs = stroke.points.map((p) => p[0]);
  const ys = stroke.points.map((p) => p[1]);
  const half = stroke.width / 2;
  return { x: Math.min(...xs) - half, y: Math.min(...ys) - half, w: Math.max(...xs) - Math.min(...xs) + stroke.width, h: Math.max(...ys) - Math.min(...ys) + stroke.width };
};
const within = (inner: Box, outer: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export class BoardApp {
  readonly store: BoardStore;
  readonly runner: Runner;
  readonly comments: CommentStore;
  readonly invitations: InvitationStore;
  private readonly numbers: NumberBook;
  readonly token: string;
  private readonly posters: Posters;
  private events = new Events();
  private routes = new Routes();
  private followed = new Map<string, number>();
  private overflow = new Map<string, number>();
  private previews = new Map<string, Promise<Record<string, string | null>>>();
  /** Heights cards asked for and were refused for want of room, by `page/card`: cut off until room is made. */
  private blocked = new Map<string, number>();

  /** `origin` is the server's own address, e.g. `http://127.0.0.1:4400`, for the comment screenshots. */
  constructor(
    root: string,
    origin: () => string,
    private readonly options: BoardAppOptions = { boards: () => [], app: () => null, citations: null, bibFiles: [], netron: null, pool: new RunPool(defaultRuns()) },
  ) {
    this.store = new BoardStore(root);
    this.numbers = new NumberBook(this.store);
    this.token = this.store.ensureToken();
    this.runner = new Runner(this.store, () => { const named = this.store.python() ?? setting("PYTHON"); return named ? [named] : usualPython(); }, (page, card, state) => {
      this.emit({ type: "card-state", page, card, state: this.publicState(state) });
      if (!state.running && state.output && "html" in state.output) this.posters.refresh(page, card);
    }, this.options.pool);
    this.comments = new CommentStore(this.store, () => `${origin()}/${this.token}`, (comment, message) => this.emit({ type: "comment", comment, message }));
    this.invitations = new InvitationStore(this.store);
    this.posters = new Posters(this.store, this.runner, this.comments, () => `${origin()}/${this.token}`);
    this.defineRoutes();
    for (const pageId of this.store.board.pages) for (const card of this.store.cardsOf(pageId)) this.runner.refresh(card);
    this.follow();
  }

  private publicState(state: CardState) {
    return { ...state, base: state.outputKey ? `/${this.token}/cache/${state.outputKey}/` : null };
  }

  /** The file a card shows and follows: a local embed or a text block's source. */
  private fileOf(card: Card): string | null {
    if (card.source) return card.source;
    if (card.embed && !isUrl(card.embed)) return card.embed;
    return null;
  }

  private cardView(card: Card) {
    const file = this.fileOf(card);
    const version = file && existsSync(file) ? Math.round(statSync(file).mtimeMs) : null;
    const words = card.source ? (existsSync(card.source) ? readFileSync(card.source, "utf8") : `(${card.source} is missing)`) : card.text;
    const coverVersion = card.cover && existsSync(card.cover) ? Math.round(statSync(card.cover).mtimeMs) : null;
    return { ...card, ...(words !== undefined ? { text: words } : {}), version, ...(card.cover ? { coverVersion } : {}), state: this.publicState(this.runner.state(card)) };
  }

  /** One page as the browser draws it: its cards with their state, and its threads laid out. */
  pageView(id: string) {
    const page = this.store.page(id);
    const cards = [];
    for (const card of this.store.cardsOf(id)) cards.push(this.cardView(card));
    const state = this.threadState(id);
    return { ...page, ...(state ? { threads: state.threads, layout: { origin: state.origin, threads: state.layout.threads } } : {}), cards };
  }

  /** The numbers the browser writes in front of captions and section titles, by `page/card`. */
  private shownNumbers() {
    const { figures, groups } = this.numbers.current();
    return { figures, groups };
  }

  private boardFields() {
    const tree = this.store.tree();
    return { title: this.store.board.title, token: this.token, root: this.store.root, look: this.store.board.look ?? "cards", figureNumbers: this.store.board.figureNumbers ?? false, grid: this.store.board.grid ?? null, numbers: this.shownNumbers(), rail: tree.rail, folders: tree.folders };
  }

  boardView() {
    const pages = [];
    for (const id of this.store.board.pages) pages.push(this.pageView(id));
    return { ...this.boardFields(), pages };
  }

  /** The board with each page named but not its cards, which the browser fetches a page at a time. */
  shellView() {
    const pages = [];
    for (const id of this.store.board.pages) pages.push({ id, title: this.store.page(id).title });
    return { ...this.boardFields(), pages };
  }

  emit(event: Record<string, unknown>): void {
    this.events.emit(event);
  }

  /** Watch every file a card shows, so the card changes in the browser when the file does. */
  private follow(): void {
    const wanted = new Set<string>();
    for (const pageId of this.store.board.pages) for (const card of this.store.cardsOf(pageId)) {
      const file = this.fileOf(card);
      if (file) wanted.add(file);
    }
    for (const file of this.followed.keys())
      if (!wanted.has(file)) {
        unwatchFile(file);
        this.followed.delete(file);
      }
    for (const file of wanted) {
      if (this.followed.has(file)) continue;
      this.followed.set(file, 1);
      watchFile(file, { interval: 1500, persistent: false }, () => {
        for (const pageId of this.store.board.pages)
          for (const card of this.store.cardsOf(pageId))
            if (this.fileOf(card) === file) {
              this.emit({ type: "card", page: pageId, card: this.cardView(card), from: null });
              if (card.embed) this.posters.refresh(pageId, card.id);
            }
      });
    }
  }

  /** Refuse a link whose target is not on this board or another board of the server, and an embed or source file that does not exist. */
  private checkCard(card: Card): void {
    if (card.link !== undefined) {
      const problem = this.linkProblem(card);
      if (problem) throw new Refused(problem, `--link <${LINK_TARGETS}>`);
    }
    for (const file of [card.embed && !isUrl(card.embed) ? card.embed : null, card.source ?? null])
      if (file !== null && (!isAbsolute(file) || !existsSync(file) || !statSync(file).isFile()))
        throw new Refused(`${file} is neither a web address nor an existing file given by its absolute path`, "--url https://..., or --file <path to the file>");
    if (card.embed && !isUrl(card.embed) && isModel(card.embed) && !this.options.netron)
      throw new Refused(`${basename(card.embed)} is a model file, shown with netron, and this server has no netron`, `add "netron": "<netron checkout>" to the workspace's canvae.json (a lone board: its board.json), or set CANVAE_NETRON, then canvae serve again`);
  }

  private linkProblem(card: Card): string | null {
    const target = parseLink(card.link!, this.store.board.pages);
    if (!target) return `link ${JSON.stringify(card.link)} is none of the link forms`;
    if ("url" in target) return null;
    if (target.board === null) {
      if (!this.store.pages.has(target.page!)) return `link ${card.link}: no page ${target.page}`;
      if (target.card && !this.store.cards.get(target.page!)!.has(target.card) && !(target.page === card.page && target.card === card.id))
        return `link ${card.link}: page ${target.page} has no card ${target.card}`;
      return null;
    }
    if (target.board !== this.token && !this.options.boards().includes(target.board)) return `link ${card.link}: no board with token ${target.board} on this server`;
    return null;
  }

  private grid(): Grid | undefined {
    return this.store.board.grid;
  }

  /**
   * The given x, y, w and h of `fields` on the grid; an agent's width becomes the nearest standard span, a user's (and a section's, which may frame wider content) the nearest whole span. `span` sets the width to that many whole columns, any number of them.
   */
  private snapFields(fields: Record<string, unknown>, user: boolean, section = false): void {
    const grid = this.grid();
    const span = fields.span;
    delete fields.span;
    if (span !== undefined) {
      if (typeof span !== "number" || !Number.isInteger(span) || span < 1) throw new Refused(`--span is a whole number of columns, 1 or more; got ${String(span)}`, "canvae section set <id> --span 22");
      fields.w = spanWidth(grid ?? DEFAULT_GRID, span);
    }
    if (!grid) return;
    if (typeof fields.x === "number") fields.x = columnX(grid, columnAt(grid, fields.x));
    if (typeof fields.w === "number") fields.w = spanWidth(grid, user || section || span !== undefined ? spanOf(grid, fields.w) : standardSpan(grid, fields.w));
    if (typeof fields.y === "number") fields.y = toRow(grid, fields.y);
    if (typeof fields.h === "number") fields.h = Math.max(grid.row, toRow(grid, fields.h));
  }

  /** Refuse an agent's boxes that would overlap a card, naming the cards, the nearest free cell of the same size, and the `canvae space` command that would make room. */
  private refuseOverlap(pageId: string, moving: { id: string; box: Box }[], ignore: Set<string>, cards: Card[] = this.store.cardsOf(pageId)): void {
    const obstacles = cards.filter((c) => !ignore.has(c.id) && !c.section);
    for (const { id, box } of moving) {
      const hits = obstacles.filter((o) => meet(box, boxOf(o)));
      if (!hits.length) continue;
      const grid = this.grid() ?? DEFAULT_GRID;
      const free = freeCell(grid, box, obstacles.map(boxOf));
      const names = hits.map((h) => h.id).join(", ");
      const room = this.roomCommand(pageId, box, hits);
      throw new Refused(
        `${id} would overlap ${names} on page ${pageId}; the nearest free cell of its size is --x ${free.x} --y ${free.y}`,
        `place it there (--x ${free.x} --y ${free.y})${room ? `, or make room first: ${room}` : ", or move the cards in the way"}`,
      );
    }
  }

  /** Whether two boxes come too close once section frames are drawn: a card meets a card as boxes do; where a section is one of the two, its frame (outset by `outsets`) must keep FRAME_GAP from the other. */
  private tooClose(outsets: Record<string, number>, a: { id: string; section?: boolean } & Box, b: { id: string; section?: boolean } & Box): boolean {
    const frameA = a.section ? outsetBox(a, outsets[a.id] ?? 0) : a;
    const frameB = b.section ? outsetBox(b, outsets[b.id] ?? 0) : b;
    return meet(a.section || b.section ? outsetBox(frameA, this.grid() ? FRAME_GAP : 0) : frameA, frameB);
  }

  /** How far each section's frame lies outside its box on this board (none on a board with no grid). */
  private outsets(cards: Card[]): Record<string, number> {
    return sectionOutsets(cards.filter((c) => c.section), frameSpacing(!!this.grid()));
  }

  /**
   * Refuse a change whose section frames, drawn outset from the boxes, would run into something they did not run into before: two frames, a frame and a card outside that section, or a nested section's frame and its parent's title (src/core/sections.ts). `after` is the page as it would be; only clashes that involve `touched` and are new count, so a board laid out before frames were outset is never blocked by its own old clashes.
   */
  private refuseFrameClash(pageId: string, after: Card[], touched: Set<string>, before: Card[] = this.store.cardsOf(pageId)): void {
    const spacing = frameSpacing(!!this.grid());
    const key = (c: FrameClash) => `${c.kind} ${c.section} ${c.other}`;
    const old = new Set(frameClashes(before.map((c) => ({ ...boxOf(c), id: c.id, section: c.section })), spacing).map(key));
    const items = after.map((c) => ({ ...boxOf(c), id: c.id, section: c.section }));
    for (const clash of frameClashes(items, spacing)) {
      if (old.has(key(clash)) || !(touched.has(clash.section) || touched.has(clash.other))) continue;
      throw new Refused(clashMessage(clash, pageId), clashFix(clash, items, this.outsets(after), this.grid() ?? DEFAULT_GRID, pageId));
    }
  }

  /** Refuse a card placed `in` a section (`--in`, `"in"` in a plan) whose box would not lie wholly inside it; the field is a placement, never stored. */
  private refuseOutside(pageId: string, id: string, fields: Record<string, unknown>): void {
    const within = fields.in;
    delete fields.in;
    if (typeof within !== "string") return;
    const holder = this.store.card(pageId, within);
    const box = { x: fields.x as number, y: fields.y as number, w: fields.w as number, h: fields.h as number };
    if (box.x >= holder.x && box.y >= holder.y && box.x + box.w <= holder.x + holder.w && box.y + box.h <= holder.y + holder.h) return;
    const grid = this.grid() ?? DEFAULT_GRID;
    const grow: string[] = [];
    if (box.x + box.w > holder.x + holder.w) grow.push(`--w ${spanWidth(grid, spanOf(grid, box.x + box.w - holder.x + grid.gutter))}`);
    if (box.y + box.h > holder.y + holder.h) grow.push(`--h ${upToRow(grid, box.y + box.h + grid.row - holder.y)}`);
    throw new Refused(
      `${id} at ${box.x},${box.y} ${box.w}x${box.h} would not lie wholly inside section ${within} (${holder.x},${holder.y} ${holder.w}x${holder.h})`,
      grow.length && box.x >= holder.x && box.y >= holder.y ? `give a box inside it, or make the section larger first: canvae section set ${within} ${grow.join(" ")} --page ${pageId}` : `give a box inside it: x from ${holder.x}, y from ${holder.y}, at most ${holder.w}x${holder.h}`,
    );
  }

  /** The `canvae space` command that clears a box of the cards in its way, when they all lie below its top or right of its left edge. */
  private roomCommand(pageId: string, box: Box, hits: Card[]): string | null {
    const grid = this.grid() ?? DEFAULT_GRID;
    const top = Math.min(...hits.map((h) => h.y));
    const left = Math.min(...hits.map((h) => h.x));
    if (top >= box.y) return `canvae space --at row:${Math.floor(box.y / grid.row)} --down ${Math.ceil((box.y + box.h + grid.gutter - top) / grid.row)} --page ${pageId}`;
    if (left >= box.x) return `canvae space --at col:${columnAt(grid, box.x) + 1} --right ${Math.ceil((box.x + box.w + grid.gutter - left) / pitch(grid))} --page ${pageId}`;
    return null;
  }

  /** What a moved section carries: every card and every section wholly inside it before the move (nested sections with their cards). */
  private carried(pageId: string, section: Card): Card[] {
    const found: Card[] = [];
    for (const other of this.store.cardsOf(pageId)) if (carries(section, { ...other, h: footprint(other) })) found.push(other);
    return found;
  }

  /**
   * Make room: move every card and section in the band right of (or below) a card, or right of a column line or below a
   * row line, by N columns (or N rows). A moved section takes its cards along. Nothing outside the band moves.
   */
  private space(pageId: string, body: Body): Record<string, unknown> {
    const page = this.store.page(pageId);
    if (page.threads?.length) throw new Refused(`page ${pageId} is laid out by threads, which own its places`, "move groups between threads instead: canvae group move <group> --thread <thread>");
    const usage = `canvae space --at <card> | --at col:N | --at row:N  --right N | --down N --page ${pageId}`;
    const raw = text(body.at, "--at", usage);
    const right = typeof body.right === "number" ? body.right : undefined;
    const down = typeof body.down === "number" ? body.down : undefined;
    if ((right === undefined) === (down === undefined)) throw new Refused("say one direction: --right N or --down N", usage);
    const count = (right ?? down)!;
    if (!Number.isInteger(count) || count < 1) throw new Refused(`N is a whole number of columns or rows, 1 or more; got ${count}`, usage);
    const direction = right !== undefined ? "right" : "down";
    const line = /^(col|row):(\d+)$/.exec(raw);
    let at: SpaceAt;
    if (line) {
      if ((line[1] === "col") !== (direction === "right")) throw new Refused(`a ${line[1]} line moves cards ${line[1] === "col" ? "right" : "down"}`, usage);
      at = line[1] === "col" ? { column: Number(line[2]) } : { row: Number(line[2]) };
    } else {
      const anchor = this.store.card(pageId, raw);
      at = { id: anchor.id, box: boxOf(anchor) };
    }
    const grid = this.grid() ?? DEFAULT_GRID;
    const cards = this.store.cardsOf(pageId);
    const items = cards.map((c) => ({ ...boxOf(c), id: c.id, section: c.section }));
    const band = spaceBand(grid, items, at, direction, count);
    const ids = new Set(band.ids);
    for (const id of band.ids) {
      const card = cards.find((c) => c.id === id)!;
      if (card.section) for (const inner of this.carried(pageId, card)) ids.add(inner.id);
    }
    const moved: { id: string; from: { x: number; y: number }; to: { x: number; y: number } }[] = [];
    const changed: Card[] = [];
    for (const id of ids) {
      const card = cards.find((c) => c.id === id)!;
      const to = { x: card.x + band.dx, y: card.y + band.dy };
      changed.push(this.store.updateCard(pageId, id, to));
      moved.push({ id, from: { x: card.x, y: card.y }, to });
    }
    this.emitCards(pageId, changed);
    this.emit({ type: "spaced", page: pageId, moved });
    this.retryBlocked(pageId);
    return { moved: moved.map((m) => m.id), dx: band.dx, dy: band.dy };
  }

  /** Put the board on its grid (the default one if it has none): every card snapped, widths to the nearest whole span; a card that would land on another stays where it is and is reported. Nothing else changes. Pages laid out by threads are left as they are. */
  private migrateGrid(): Record<string, unknown> {
    const grid = this.grid() ?? DEFAULT_GRID;
    if (!this.store.board.grid) this.store.setGrid(grid);
    let moved = 0;
    const unplaced: string[] = [];
    const skipped: string[] = [];
    for (const pageId of this.store.board.pages) {
      if (this.store.page(pageId).threads?.length) {
        skipped.push(pageId);
        continue;
      }
      const items = this.store.cardsOf(pageId).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h, id: c.id, section: c.section }));
      const result = migrateBoxes(grid, items);
      for (const [id, box] of Object.entries(result.moved)) {
        this.store.updateCard(pageId, id, box);
        moved += 1;
      }
      for (const id of result.unplaced) unplaced.push(`${pageId}/${id}`);
    }
    this.emit({ type: "board" });
    return { grid, moved, unplaced, skipped };
  }

  /** Fill in a new card's place from `below`, `rightOf` or `stack`, else below every card of the page. */
  private place(pageId: string, fields: Record<string, unknown>, cards: Card[] = this.store.cardsOf(pageId)): Record<string, unknown> {
    const { below, rightOf, gap, in: within, ...rest } = fields as { below?: string; rightOf?: string; gap?: number; in?: string } & Record<string, unknown>;
    const placed = { ...rest };
    if (typeof within === "string") {
      const holder = cards.find((c) => c.id === within) ?? this.store.card(pageId, within);
      if (!holder.section) throw new Refused(`${within} is not a section, so nothing can be placed in it`, "canvae outline  # lists the sections");
      const grid = this.grid() ?? DEFAULT_GRID;
      let bottom = holder.y + 32 + (rest.section && this.grid() ? SECTION_MARGIN : 0);
      for (const other of cards) if (other.id !== holder.id && other.id !== rest.id && inside(other, holder)) bottom = Math.max(bottom, other.y + footprint(other) + grid.gutter);
      placed.x ??= holder.x;
      placed.y ??= upToRow(grid, bottom);
      placed.w ??= holder.w;
      placed.h ??= Math.max(grid.row * 5, holder.y + holder.h - (placed.y as number) - grid.row);
      placed.in = within;
    }
    if (typeof rest.button === "string") Object.assign(placed, { w: rest.w ?? 180, h: rest.h ?? 44, fixed: rest.fixed ?? true });
    if (typeof rest.text === "string") placed.h ??= 40;
    if (typeof rest.cite === "string") Object.assign(placed, { w: rest.w ?? 420, h: rest.h ?? 120 });
    const find = (id: string) => cards.find((c) => c.id === id) ?? this.store.card(pageId, id);
    const anchor = typeof below === "string" ? find(below) : typeof rightOf === "string" ? find(rightOf) : null;
    const gutter = this.grid()?.gutter;
    const space = typeof gap === "number" ? gap : (gutter ?? GAP);
    if (anchor && typeof below === "string") {
      placed.x ??= anchor.x;
      placed.y ??= anchor.y + footprint(anchor) + space;
      placed.w ??= anchor.w;
    } else if (anchor) {
      placed.x ??= anchor.x + anchor.w + space;
      placed.y ??= anchor.y;
      placed.w ??= anchor.w;
    } else if (typeof rest.stack === "string") {
      const members = this.stackMembers(pageId, rest.stack);
      const last = members[members.length - 1];
      if (last) {
        placed.x ??= members[0]!.x;
        placed.y ??= last.y + footprint(last) + (this.store.page(pageId).stacks?.[rest.stack]?.gap ?? GAP);
        placed.w ??= members[0]!.w;
      }
    }
    if (placed.x === undefined || placed.y === undefined) {
      const free = this.freeSpot(pageId, cards);
      placed.x ??= free.x;
      placed.y ??= free.y;
    }
    placed.w ??= 400;
    placed.h ??= 200;
    return placed;
  }

  private stackMembers(pageId: string, name: string): Card[] {
    const members = this.store.cardsOf(pageId).filter((c) => c.stack === name);
    const order = this.store.page(pageId).stacks?.[name]?.cards ?? [];
    const rank = (card: Card) => (order.includes(card.id) ? order.indexOf(card.id) : Infinity);
    return members.sort((a, b) => (rank(a) === rank(b) ? a.y - b.y || a.x - b.x : rank(a) < rank(b) ? -1 : 1));
  }

  /** Keep a stack's order as stored, so moving its head card never puts members above their heading. */
  private keepStackOrder(pageId: string, name: string, ids: string[]): void {
    const stacks = this.store.page(pageId).stacks ?? {};
    const current = stacks[name];
    if (!current || current.cards?.join("\0") === ids.join("\0")) return;
    this.store.updatePage(pageId, { stacks: { ...stacks, [name]: { ...current, cards: ids } } });
  }

  /** Whether threads place this card: any card but a section, on a page that has threads. */
  private laidOut(card: Card): boolean {
    return !!this.store.page(card.page).threads?.length && !card.section;
  }

  /** The cards that move together inside a thread: every card of a card's outermost group, or the card alone. */
  private itemScope(card: Card): Card[] {
    const page = this.store.page(card.page);
    const top = topOf(page.groups ?? {}, card.id);
    if (top === card.id) return [card];
    const members: Card[] = [];
    for (const id of cardsIn(page.groups!, top)) members.push(this.store.card(card.page, id));
    return members;
  }

  /** The threads as kept (every group and free card in one), where they start, and where each card, item and header goes. */
  private threadState(pageId: string): { threads: Thread[]; origin: { x: number; y: number }; layout: ThreadLayout; flow: Card[] } | null {
    const page = this.store.page(pageId);
    if (!page.threads?.length) return null;
    const cards = this.store.cardsOf(pageId);
    const flow = cards.filter((c) => !c.section).sort((a, b) => a.y - b.y || a.x - b.x);
    const sections = new Set<string>();
    for (const card of cards) if (card.section) sections.add(card.id);
    const threads = normaliseThreads(page.threads, page.groups ?? {}, flow.map((c) => c.id), sections);
    const origin = page.threadsAt ?? { x: flow.length ? Math.min(...flow.map((c) => c.x)) : 0, y: (flow.length ? Math.min(...flow.map((c) => c.y)) : 0) + HEADER_SPACE };
    const boxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
    for (const card of flow) boxes[card.id] = { x: card.x, y: card.y, w: card.w, h: footprint(card) };
    return { threads, origin, layout: layoutThreads(threads, page.groups ?? {}, boxes, origin), flow };
  }

  /** Put every card of a threaded page where its thread and its place in it say; the cards that moved are returned. */
  private layoutThreads(pageId: string): Card[] {
    const state = this.threadState(pageId);
    if (!state) return [];
    const changed: Card[] = [];
    for (const card of state.flow) {
      const at = state.layout.cards[card.id];
      if (at && (Math.round(at.x) !== card.x || Math.round(at.y) !== card.y)) changed.push(this.store.updateCard(pageId, card.id, { x: Math.round(at.x), y: Math.round(at.y) }));
    }
    const page = this.store.page(pageId);
    if (JSON.stringify(state.threads) !== JSON.stringify(page.threads) || !page.threadsAt) this.store.updatePage(pageId, { threads: state.threads, threadsAt: state.origin });
    return changed;
  }

  /**
   * Move every card below `anchor` that shares some of its width, and the cards below those, by `delta`, so the gaps
   * between them stay as they were. On a shrink they move up only as far as no card they would meet allows. Sections
   * and the cards in `skip` stay.
   */
  private pushBelow(pageId: string, anchor: Card, bottomBefore: number, delta: number, skip: Set<string>, scope?: Card[]): Card[] {
    const { moving, shift } = this.pushPlan(anchor, bottomBefore, delta, (scope ?? this.store.cardsOf(pageId)).filter((c) => !skip.has(c.id) && !c.section));
    const changed: Card[] = [];
    if (shift !== 0) for (const card of moving) changed.push(this.store.updateCard(pageId, card.id, { y: card.y + shift }));
    return changed;
  }

  /** The cards of `others` that a change of `anchor`'s bottom by `delta` moves, and how far (pushBelow, unwritten). */
  private pushPlan(anchor: Box, bottomBefore: number, delta: number, others: Card[]): { moving: Card[]; shift: number } {
    if (Math.abs(delta) < 1) return { moving: [], shift: 0 };
    const moving: Card[] = [];
    const above: { card: Box; bottom: number }[] = [{ card: anchor, bottom: bottomBefore }];
    while (above.length) {
      const upper = above.shift()!;
      for (const other of others)
        if (!moving.includes(other) && sharesWidth(upper.card, other) && other.y >= upper.bottom - 1) {
          moving.push(other);
          above.push({ card: other, bottom: other.y + footprint(other) });
        }
    }
    let shift = delta;
    if (delta < 0) {
      const staying = others.filter((c) => !moving.includes(c));
      for (const card of moving) {
        for (const still of staying) if (sharesWidth(card, still) && still.y + footprint(still) <= card.y) shift = Math.max(shift, still.y + footprint(still) - card.y);
      }
    }
    return { moving, shift };
  }

  /** The innermost section holding a box, leaving out the ids in `skip`; with `self`, the box is that section and its parent is found. */
  private sectionOf(cards: Card[], box: Box, skip: Set<string>, self?: string): Card | null {
    const sections = cards.filter((c) => c.section && !skip.has(c.id));
    return innermostSection(box, sections, self);
  }

  /** The direct members of a section: the cards whose innermost section it is, and the sections it is the parent of (each moving with what it holds). */
  private sectionMembers(cards: Card[], section: Card, skip: Set<string>): Card[] {
    const sections = cards.filter((c) => c.section);
    const members: Card[] = [];
    for (const card of cards) {
      if (card.id === section.id || skip.has(card.id)) continue;
      const holder = card.section ? innermostSection(card, sections, card.id) : innermostSection(boxOf(card), sections);
      if (holder?.id === section.id) members.push(card);
    }
    return members;
  }

  /**
   * Keep the page tidy when `box` (a card at its new height, or a stack's column) changed its bottom from `bottomBefore`
   * by `delta`. Reflow stays inside the box's container: in a section, the section's cards below it move with it and the
   * section grows into free space below itself; at page level on a grid board nothing moves; at page level on a board
   * without a grid the page-level cards below move, as they always did. Null when `refuse` and the growth would run
   * into a card it may not move (nothing is written then).
   */
  private reflowBox(pageId: string, box: Card, bottomBefore: number, delta: number, skip: Set<string>, refuse: boolean): Card[] | null {
    if (Math.abs(delta) < 1) return [];
    const cards = this.store.cardsOf(pageId).filter((c) => c.id !== box.id);
    const before: Box = { x: box.x, y: box.y, w: box.w, h: bottomBefore - box.y };
    const after: Box = { x: box.x, y: box.y, w: box.w, h: bottomBefore - box.y + delta };
    const section = this.sectionOf(cards, before, skip, box.section ? box.id : undefined);
    if (section) {
      const members = this.sectionMembers(cards, section, skip);
      const plan = this.pushPlan(box, bottomBefore, delta, members);
      let lowest = after.y + after.h;
      let lowestBefore = bottomBefore;
      for (const member of members) {
        lowest = Math.max(lowest, (plan.moving.includes(member) ? member.y + plan.shift : member.y) + footprint(member));
        lowestBefore = Math.max(lowestBefore, member.y + footprint(member));
      }
      const pad = Math.max(0, section.y + section.h - lowestBefore);
      const grow = Math.max(0, lowest + pad - (section.y + section.h));
      const changed: Card[] = [];
      if (grow > 0) {
        const parent = this.sectionOf(cards, section, skip, section.id);
        if (parent) {
          const outer = this.reflowBox(pageId, { ...section, h: section.h + grow }, section.y + section.h, grow, new Set([...skip, box.id, ...plan.moving.map((c) => c.id)]), refuse);
          if (outer === null && refuse) return null;
          if (outer !== null) changed.push(...outer, this.store.updateCard(pageId, section.id, { h: section.h + grow }));
        } else {
          const outsets = this.outsets([...cards, box]);
          const grown = { ...boxOf(section), h: section.h + grow, id: section.id, section: true };
          const was = { ...boxOf(section), id: section.id, section: true };
          let blocked = false;
          for (const other of cards) if (other.id !== section.id && !skip.has(other.id) && !inside(other, section) && !(other.section && inside(section, other)) && this.tooClose(outsets, grown, { ...boxOf(other), id: other.id, section: other.section }) && !this.tooClose(outsets, was, { ...boxOf(other), id: other.id, section: other.section })) blocked = true;
          if (blocked && refuse) return null;
          if (!blocked) changed.push(this.store.updateCard(pageId, section.id, { h: section.h + grow }));
        }
      }
      if (plan.shift !== 0)
        for (const card of plan.moving) {
          const carried = card.section ? this.carried(pageId, card) : [];
          changed.push(this.store.updateCard(pageId, card.id, { y: card.y + plan.shift }));
          for (const inner of carried) changed.push(this.store.updateCard(pageId, inner.id, { y: inner.y + plan.shift }));
        }
      return changed;
    }
    if (this.grid()) {
      const outsets = this.outsets([...cards, box]);
      const grownBox = { ...after, id: box.id, section: box.section };
      const wasBox = { ...before, id: box.id, section: box.section };
      if (refuse && delta > 0) for (const other of cards) if (!skip.has(other.id) && !inside(other, { ...box, h: before.h }) && this.tooClose(outsets, grownBox, { ...boxOf(other), id: other.id, section: other.section }) && !this.tooClose(outsets, wasBox, { ...boxOf(other), id: other.id, section: other.section })) return null;
      return [];
    }
    const sections = cards.filter((c) => c.section);
    const pageLevel = cards.filter((c) => !c.section && !sections.some((s) => inside(c, s)));
    return this.pushBelow(pageId, box, bottomBefore, delta, skip, pageLevel);
  }

  /** Lay a stack out as a column from its top card down, and move what sits below the column by the change of its bottom. */
  private layoutStack(pageId: string, name: string): Card[] {
    const members = this.stackMembers(pageId, name);
    if (!members.length) return [];
    const gap = this.store.page(pageId).stacks?.[name]?.gap ?? GAP;
    this.keepStackOrder(pageId, name, members.map((m) => m.id));
    const top = members[0]!;
    const bottomBefore = Math.max(...members.map((m) => m.y + footprint(m)));
    const changed: Card[] = [];
    let y = top.y;
    for (const member of members) {
      if (member.x !== top.x || member.y !== y) changed.push(this.store.updateCard(pageId, member.id, { x: top.x, y }));
      y += footprint(member) + gap;
    }
    const bottomAfter = y - gap;
    const column = { ...top, id: `stack:${name}`, w: Math.max(...members.map((m) => m.w)), h: bottomAfter - top.y, collapsed: false };
    changed.push(...(this.reflowBox(pageId, column, bottomBefore, bottomAfter - bottomBefore, new Set(members.map((m) => m.id)), false) ?? []));
    return changed;
  }

  /** Give a card the height of its content and keep the page tidy around it. */
  private fitHeight(pageId: string, id: string, h: number): Card[] {
    const card = this.store.card(pageId, id);
    const grid = this.grid();
    const height = grid && !this.laidOut(card) ? upToRow(grid, h) : Math.round(h);
    const key = `${pageId}/${id}`;
    if (card.fixed || Math.abs(height - card.h) < 2) {
      this.blocked.delete(key);
      return [];
    }
    const bottomBefore = card.y + footprint(card);
    if (!this.laidOut(card) && !card.stack) {
      const after = { ...card, h: height };
      const moved = this.reflowBox(pageId, after, bottomBefore, footprint(after) - footprint(card), new Set([id]), true);
      if (moved === null) {
        this.blocked.set(key, height);
        return [];
      }
      this.blocked.delete(key);
      return [this.store.updateCard(pageId, id, { h: height }), ...moved];
    }
    this.blocked.delete(key);
    const grown = this.store.updateCard(pageId, id, { h: height });
    if (this.laidOut(grown)) return [grown, ...this.pushBelow(pageId, grown, bottomBefore, footprint(grown) - (bottomBefore - grown.y), new Set([id]), this.itemScope(grown)), ...this.layoutThreads(pageId)];
    return [grown, ...this.layoutStack(pageId, grown.stack!)];
  }

  /** Try again the growth refused for want of room on a page, once something moved. */
  private retryBlocked(pageId: string): void {
    for (const [key, wanted] of [...this.blocked]) {
      const [page, id] = key.split("/") as [string, string];
      if (page !== pageId) continue;
      if (!this.store.cards.get(page)?.has(id)) {
        this.blocked.delete(key);
        continue;
      }
      this.emitCards(page, this.fitHeight(page, id, wanted));
    }
  }

  /** What a user's drag of a card means beyond its own box: a stack card dragged out of its column leaves the stack, one dragged within it changes place; a section brings the cards inside it. */
  private afterMove(before: Card, card: Card): Card[] {
    const changed: Card[] = [];
    if (card.section) {
      const dx = card.x - before.x;
      const dy = card.y - before.y;
      if (dx || dy) for (const other of this.carried(card.page, before)) changed.push(this.store.updateCard(card.page, other.id, { x: other.x + dx, y: other.y + dy }));
      return changed;
    }
    if (!card.stack) return changed;
    const others = this.stackMembers(card.page, card.stack).filter((m) => m.id !== card.id);
    const column = others[0] ?? before;
    const centre = card.x + card.w / 2;
    if (others.length && (centre < column.x || centre > column.x + column.w)) {
      const left = this.store.updateCard(card.page, card.id, { stack: undefined });
      changed.push(left);
    }
    this.keepStackOrder(card.page, card.stack, [...others, card].sort((a, b) => a.y - b.y || a.x - b.x).map((m) => m.id));
    return [...changed, ...this.layoutStack(card.page, card.stack)];
  }

  /**
   * Auto align, the page tidied once on request, after iOS widgets (https://developer.apple.com/design/human-interface-guidelines/widgets) and react-grid-layout's vertical compaction (https://github.com/react-grid-layout/react-grid-layout): every item (a section with the cards inside it, a group, a stack, or a lone card) keeps its column, snapped to the grid, and rises, in order of its top, until it meets an item above it in its columns, `gap` apart. Cards keep their places inside their item. A threaded page is laid out by its threads instead.
   */
  private align(pageId: string): Card[] {
    if (this.store.page(pageId).threads?.length) return this.layoutThreads(pageId);
    const grid = this.grid() ?? DEFAULT_GRID;
    const gap = grid.gutter;
    const page = this.store.page(pageId);
    const cards = this.store.cardsOf(pageId);
    const taken = new Set<string>();
    const items: Card[][] = [];
    for (const section of cards.filter((c) => c.section).sort((a, b) => b.w * b.h - a.w * a.h)) {
      if (taken.has(section.id)) continue;
      const members = [section];
      for (const card of cards) if (card.id !== section.id && !taken.has(card.id) && inside(card, section)) members.push(card);
      for (const member of members) taken.add(member.id);
      items.push(members);
    }
    for (const name of topGroups(page.groups ?? {})) {
      const inGroup = cardsIn(page.groups!, name);
      const members: Card[] = [];
      for (const card of cards) if (inGroup.includes(card.id) && !taken.has(card.id)) members.push(card);
      for (const member of members) taken.add(member.id);
      if (members.length) items.push(members);
    }
    const stacks = new Map<string, Card[]>();
    for (const card of cards) if (card.stack && !taken.has(card.id)) stacks.set(card.stack, [...(stacks.get(card.stack) ?? []), card]);
    for (const members of stacks.values()) {
      for (const member of members) taken.add(member.id);
      items.push(members);
    }
    for (const card of cards) if (!taken.has(card.id)) items.push([card]);
    const frames: { members: Card[]; box: Box }[] = [];
    for (const members of items) {
      const left = Math.min(...members.map((m) => m.x));
      const top = Math.min(...members.map((m) => m.y));
      const right = Math.max(...members.map((m) => m.x + m.w));
      const bottom = Math.max(...members.map((m) => m.y + footprint(m)));
      frames.push({ members, box: { x: left, y: top, w: right - left, h: bottom - top } });
    }
    frames.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    const origin = frames.length ? toRow(grid, frames[0]!.box.y) : 0;
    const placed: Box[] = [];
    const changed: Card[] = [];
    for (const { members, box } of frames) {
      const x = columnX(grid, Math.max(0, columnAt(grid, box.x)));
      let y = origin;
      for (const above of placed) if (x < above.x + above.w && above.x < x + box.w) y = Math.max(y, above.y + above.h + gap);
      y = upToRow(grid, y);
      const dx = x - box.x;
      const dy = y - box.y;
      if (dx || dy) for (const member of members) changed.push(this.store.updateCard(pageId, member.id, { x: member.x + dx, y: member.y + dy }));
      placed.push({ x, y, w: box.w, h: box.h });
    }
    return changed;
  }

  /** The item a card belongs to in a thread layout: its group, or the card itself. */
  private itemOf(card: Card): string {
    return topOf(this.store.page(card.page).groups ?? {}, card.id);
  }

  /** Move every card of a group by the same offset, so the group's top-left corner lands on (x, y). */
  private moveGroup(pageId: string, name: string, x: number, y: number): Card[] {
    const group = this.store.page(pageId).groups?.[name];
    if (!group) throw new Refused(`page ${pageId} has no group ${name}`, "canvae outline  # lists the groups");
    const members = cardsIn(this.store.page(pageId).groups!, name).map((id) => this.store.card(pageId, id));
    const dx = x - Math.min(...members.map((m) => m.x));
    const dy = y - Math.min(...members.map((m) => m.y));
    const moved: Card[] = [];
    for (const member of members) moved.push(this.store.updateCard(pageId, member.id, { x: member.x + dx, y: member.y + dy }));
    const stacks = new Set<string>();
    for (const member of moved) if (member.stack) stacks.add(member.stack);
    for (const stack of stacks) this.layoutStack(pageId, stack);
    return moved;
  }

  private refreshDependents(page: string, name: string): void {
    for (const card of this.store.cardsOf(page)) if (card.depends.includes(name)) this.runner.refresh(card);
  }

  private emitCards(page: string, cards: Card[]): void {
    const seen = new Set<string>();
    for (const card of cards.reverse()) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      this.emit({ type: "card", page, card: this.cardView(this.store.card(page, card.id)), from: null });
    }
  }

  private addCard(page: string, body: Body, checked = false): Card {
    const { id, script, from, ...raw } = body;
    const user = byUser(from);
    const fields = this.place(page, raw);
    const name = text(id, "id", "canvae card add <id> ...");
    const threaded = !!this.store.page(page).threads?.length;
    if (!threaded) this.snapFields(fields, user, !!fields.section);
    this.refuseOutside(page, name, fields);
    if (user) fields.placed = "user";
    this.checkCard({ ...(fields as unknown as Card), id: name, page });
    if (!user && !checked && !threaded && typeof fields.stack !== "string" && !fields.section)
      this.refuseOverlap(page, [{ id: name, box: { x: fields.x as number, y: fields.y as number, w: fields.w as number, h: fields.collapsed ? 28 : (fields.h as number) } }], new Set([name]));
    if (!user && !checked && !threaded && typeof fields.stack !== "string") this.refuseFrameClash(page, [...this.store.cardsOf(page), { ...(fields as unknown as Card), id: name, page }], new Set([name]));
    this.store.addCard(page, name, fields, typeof script === "string" ? script : null);
    this.layoutThreads(page);
    const card = this.store.card(page, name);
    this.runner.refresh(card);
    if (card.stack) this.layoutStack(page, card.stack);
    this.follow();
    return card;
  }

  /** A chart or table card made of data pasted from another program: the data in `data.json` beside a script that prints it, so the card is edited, run and traced as any other. */
  private addData(page: string, body: Body): Card {
    const { chart, table, ...rest } = body;
    const data = parseRecord(cardOutput, table === undefined ? { chart } : { table }, "the pasted data", 'give "chart" or "table" in the form a card script prints (docs/reference.md)');
    const id = text(rest.id, "id", "a card id");
    const folder = this.store.cardDir(page, id);
    if (this.store.cardsOf(page).some((card) => card.id === id)) throw new Refused(`page ${page} already has card ${id}`, "paste again");
    mkdirSync(folder, { recursive: true });
    writeAtomic(join(folder, "data.json"), `${JSON.stringify(data, null, 1)}\n`);
    return this.addCard(page, { ...rest, script: PASTED_DATA_SCRIPT });
  }

  /**
   * What copying the named cards takes: each card, and every card and section inside a named section; the arrows whose two ends are copied; the groups whose every member is copied; the strokes lying wholly inside a copied card's box; and the page's declarations of the variables the cards use. A link to a page of this board is written with this board's token when the copy goes to another board, so it still leads where it led.
   */
  copyOut(pageId: string, ids: string[], toBoard: string): Copied {
    const page = this.store.page(pageId);
    const chosen = new Map<string, Card>();
    for (const id of ids) {
      const card = this.store.card(pageId, id);
      chosen.set(id, card);
      if (card.section) for (const inner of this.carried(pageId, card)) if (!chosen.has(inner.id)) chosen.set(inner.id, inner);
    }
    const cards: Copied["cards"] = [];
    const variables: Copied["variables"] = {};
    for (const card of chosen.values()) {
      let link = card.link;
      const target = link && toBoard !== this.token ? parseLink(link, this.store.board.pages) : null;
      if (target && "board" in target && target.board === null) link = `${this.token}/${link}`;
      cards.push({ card: { ...card, ...(link ? { link } : {}) }, folder: this.store.cardDir(pageId, card.id) });
      for (const name of [...card.depends, ...card.bind, ...(card.control ? [card.control] : [])]) if (page.variables[name]) variables[name] = page.variables[name];
    }
    const arrows: Arrow[] = [];
    for (const arrow of Object.values(page.arrows ?? {})) if (chosen.has(arrow.from) && chosen.has(arrow.to)) arrows.push(arrow);
    const all = page.groups ?? {};
    const whole = (name: string): boolean => all[name]!.cards.every((id) => chosen.has(id)) && (all[name]!.groups ?? []).every(whole);
    const groups: Copied["groups"] = {};
    for (const name of Object.keys(all)) if (whole(name)) groups[name] = all[name]!;
    const boxes = [...chosen.values()].map(boxOf);
    const strokes: Stroke[] = [];
    for (const stroke of this.store.drawings(pageId)) if (boxes.some((box) => within(strokeBox(stroke), box))) strokes.push(stroke);
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const box = { x: left, y: top, w: Math.max(...boxes.map((b) => b.x + b.w)) - left, h: Math.max(...boxes.map((b) => b.y + b.h)) - top };
    return { cards, arrows, groups, strokes, variables, box };
  }

  /**
   * Put a copy on a page of this board: every card a full copy of its original (its folder copied, every field kept, `copyOf` naming the original) under a new id (`<id>_copy`, `_copy2`, ..., or `as` for the first card), the box's top-left corner at `x`, `y` (or `below` or `rightOf` a card, else below every card), snapped to the grid with the cards keeping their places inside the box. A user's paste may overlap and is marked user-placed, as a drag is; an agent's is refused where it would overlap. Variables the page lacks are declared as on the original's page; arrows, groups and strokes come along with new ids.
   */
  paste(copied: Copied, pageId: string, body: Body): { page: string; cards: { from: string; to: string }[]; strokes: string[] } {
    const user = byUser(body.from);
    const threaded = !!this.store.page(pageId).threads?.length;
    const corner = this.place(pageId, { x: body.x, y: body.y, below: body.below, rightOf: body.rightOf, gap: body.gap, w: copied.box.w, h: copied.box.h });
    const at: Record<string, unknown> = { x: corner.x, y: corner.y };
    if (!threaded) this.snapFields(at, user);
    const dx = (at.x as number) - copied.box.x;
    const dy = (at.y as number) - copied.box.y;
    const taken = new Set([...this.store.cardsOf(pageId).map((c) => c.id), ...Object.keys(this.store.page(pageId).groups ?? {})]);
    const fresh = (id: string) => {
      const stem = id.replace(/_copy\d*$/, "").slice(0, 56);
      let name = `${stem}_copy`;
      for (let n = 2; taken.has(name); n++) name = `${stem}_copy${n}`;
      taken.add(name);
      return name;
    };
    const ids = new Map<string, string>();
    for (const { card } of copied.cards) {
      if (ids.size === 0 && typeof body.as === "string") {
        if (taken.has(body.as)) throw new Refused(`page ${pageId} already has a card or group ${body.as}`, `--as <an id no card of page ${pageId} has>`);
        taken.add(body.as);
        ids.set(card.id, body.as);
      } else ids.set(card.id, fresh(card.id));
    }
    const made: Card[] = [];
    for (const { card } of copied.cards) {
      const { id, page: _page, stack: _stack, placed: _placed, ...file } = card;
      made.push({ ...file, id: ids.get(id)!, page: pageId, x: card.x + dx, y: card.y + dy, copyOf: card.copyOf ?? id, ...(user ? { placed: "user" as const } : {}) });
    }
    for (const card of made) this.checkCard(card);
    if (!user && !threaded) {
      const copies = new Set(made.map((c) => c.id));
      const boxes: { id: string; box: Box }[] = [];
      for (const card of made) if (!card.section) boxes.push({ id: card.id, box: boxOf(card) });
      this.refuseOverlap(pageId, boxes, copies);
      this.refuseFrameClash(pageId, [...this.store.cardsOf(pageId), ...made], copies);
    }
    for (const [name, variable] of Object.entries(copied.variables)) if (!(name in this.store.page(pageId).variables)) this.store.addVariable(pageId, name, variable);
    for (const [index, card] of made.entries()) {
      const { id, page: _page, ...file } = card;
      this.store.copyCard(pageId, id, file, copied.cards[index]!.folder);
    }
    if (copied.arrows.length) {
      const arrows = { ...(this.store.page(pageId).arrows ?? {}) };
      for (const arrow of copied.arrows) {
        const from = ids.get(arrow.from)!;
        const to = ids.get(arrow.to)!;
        let name = `${from}-to-${to}`;
        for (let n = 2; arrows[name]; n++) name = `${from}-to-${to}-${n}`;
        arrows[name] = { ...arrow, from, to };
      }
      this.store.updatePage(pageId, { arrows });
    }
    if (Object.keys(copied.groups).length) {
      const names = new Map<string, string>();
      for (const name of Object.keys(copied.groups)) names.set(name, fresh(name));
      const groups = { ...(this.store.page(pageId).groups ?? {}) };
      for (const [name, group] of Object.entries(copied.groups))
        groups[names.get(name)!] = { ...group, cards: group.cards.map((id) => ids.get(id)!), ...(group.groups ? { groups: group.groups.map((inner) => names.get(inner)!) } : {}) };
      this.store.setGroups(pageId, groups);
    }
    const strokes: Stroke[] = [];
    const stamp = Date.now().toString(36);
    for (const [index, stroke] of copied.strokes.entries()) strokes.push({ ...stroke, id: `${stamp}-copy${String(index).padStart(4, "0")}`, points: stroke.points.map(([x, y, pressure]) => [x + dx, y + dy, pressure] as [number, number, number]) });
    if (strokes.length) {
      this.store.addStrokes(pageId, strokes);
      this.emit({ type: "drawings", page: pageId, strokes: this.store.drawings(pageId), from: null });
    }
    this.layoutThreads(pageId);
    for (const card of made) this.runner.refresh(this.store.card(pageId, card.id));
    this.follow();
    this.emit({ type: "board" });
    const pairs: { from: string; to: string }[] = [];
    for (const [from, to] of ids) pairs.push({ from, to });
    return { page: pageId, cards: pairs, strokes: strokes.map((s) => s.id) };
  }

  /** Change a card. `carry: false` (undo and redo of a section's drag) puts a card back by itself: a section leaves what lies inside it, and no card is marked as placed by the user. */
  private patchCard(page: string, id: string, body: Body, checked = false): { card: Card; moved: Card[] } {
    const { script, from, fit: _fit, carry, ...patch } = body;
    const before = this.store.card(page, id);
    if (patch.in !== undefined) throw new Refused(`--in places a new card; ${id} is already on page ${page}`, `move it inside the section with --x X --y Y: canvae card set ${id} --x X --y Y --page ${page}`);
    if (this.laidOut(before)) delete patch.span;
    const user = byUser(from);
    const draggedOnThreads = user && this.laidOut(before) && ((typeof patch.x === "number" && patch.x !== before.x) || (typeof patch.y === "number" && patch.y !== before.y));
    if (draggedOnThreads) {
      this.store.updatePage(page, { threads: [] });
      this.emit({ type: "board" });
    }
    if (before.source && typeof patch.text === "string") {
      writeFileSync(before.source, patch.text);
      delete patch.text;
    }
    if (!this.laidOut(before)) this.snapFields(patch, user, !!before.section);
    const boxChanged = (["x", "y", "w", "h"] as const).some((k) => typeof patch[k] === "number" && patch[k] !== before[k]);
    if (boxChanged) {
      if (carry === false) delete patch.placed;
      else if (user) patch.placed = "user";
      else if (before.placed) patch.placed = null;
    }
    if (from === "cli" && this.laidOut(before) && ((typeof patch.x === "number" && patch.x !== before.x) || (typeof patch.y === "number" && patch.y !== before.y)))
      throw new Refused(`card ${id} is laid out by the threads of page ${page}, which own its place`, `canvae card set ${id} --thread <thread> [--after <group or card>] --page ${page}, or canvae group move <group> --thread <thread>`);
    const nulls: Record<string, undefined> = {};
    for (const [key, value] of Object.entries(patch)) if (value === null) nulls[key] = undefined;
    const merged = { ...before, ...patch, ...nulls } as Card;
    this.checkCard(merged);
    const shifted = merged.x !== before.x || merged.y !== before.y || merged.w !== before.w;
    const grows = !shifted && footprint(merged) !== footprint(before);
    const free = !this.laidOut(before) && !merged.stack;
    if (!user && !checked && free && shifted) {
      if (merged.section) {
        const dx = merged.x - before.x;
        const dy = merged.y - before.y;
        const inner = this.carried(page, before);
        const ignore = new Set([id, ...inner.map((c) => c.id)]);
        const boxes: { id: string; box: Box }[] = [];
        for (const card of inner) boxes.push({ id: card.id, box: { ...boxOf(card), x: card.x + dx, y: card.y + dy } });
        this.refuseOverlap(page, boxes, ignore);
      } else this.refuseOverlap(page, [{ id, box: boxOf(merged) }], new Set([id]));
      const dx = merged.x - before.x;
      const dy = merged.y - before.y;
      const carried = merged.section ? new Set(this.carried(page, before).map((c) => c.id)) : new Set<string>();
      const after: Card[] = [];
      for (const card of this.store.cardsOf(page)) after.push(card.id === id ? merged : carried.has(card.id) ? { ...card, x: card.x + dx, y: card.y + dy } : card);
      this.refuseFrameClash(page, after, new Set([id, ...carried]));
    }
    let reflowed: Card[] = [];
    if (free && grows) {
      const result = this.reflowBox(page, merged, before.y + footprint(before), footprint(merged) - footprint(before), new Set([id]), !user && !checked);
      if (result === null) {
        const grid = this.grid() ?? DEFAULT_GRID;
        let outermost: Card | null = null;
        for (const other of this.store.cardsOf(page)) if (other.section && other.id !== id && inside(before, other) && (!outermost || other.w * other.h > outermost.w * outermost.h)) outermost = other;
        throw new Refused(`${id} would grow into the cards below it on page ${page}, which only their own container may move`, `make room first: canvae space --at ${outermost?.id ?? id} --down ${Math.ceil((footprint(merged) - footprint(before)) / grid.row)} --page ${page}`);
      }
      reflowed = result;
    }
    const card = this.store.updateCard(page, id, { ...patch, ...nulls }, typeof script === "string" ? script : undefined);
    if (typeof script === "string" || JSON.stringify(before.depends) !== JSON.stringify(card.depends)) this.runner.refresh(card);
    const moved: Card[] = [...reflowed];
    const movedXY = card.x !== before.x || card.y !== before.y;
    if (movedXY && (user || card.section) && !(card.section && carry === false)) moved.push(...this.afterMove(before, card));
    else if (card.stack && card.stack !== before.stack) moved.push(...this.layoutStack(page, card.stack));
    if (before.stack && before.stack !== card.stack) moved.push(...this.layoutStack(page, before.stack));
    if (card.h !== before.h || card.collapsed !== before.collapsed) {
      if (this.laidOut(card)) moved.push(...this.pushBelow(page, card, before.y + footprint(before), footprint(card) - footprint(before) - (card.y - before.y), new Set([id]), this.itemScope(card)));
      else if (card.stack) moved.push(...this.layoutStack(page, card.stack));
    }
    if (boxChanged || movedXY) this.retryBlocked(page);
    if (this.laidOut(card)) moved.push(...this.layoutThreads(page));
    this.follow();
    return { card: this.store.card(page, id), moved };
  }

  /**
   * Refuse a plan, before anything is written, whose cards would overlap once every card of it is placed: the plan's
   * order may pass through overlaps on the way (a card moved away later in the plan), so only the end state counts.
   */
  private precheck(pages: Body[], prune: boolean): void {
    for (const page of pages) {
      const pageId = page.id as string;
      const known = this.store.pages.has(pageId);
      if ((Array.isArray(page.threads) && page.threads.length) || (known && this.store.page(pageId).threads?.length)) continue;
      const listed = new Set<string>();
      for (const raw of (page.cards ?? []) as Body[]) if (typeof raw.id === "string") listed.add(raw.id);
      const virtual: Card[] = [];
      for (const card of known ? this.store.cardsOf(pageId) : []) if (!prune || listed.has(card.id)) virtual.push({ ...card });
      const touched: string[] = [];
      for (const raw of (page.cards ?? []) as Body[]) {
        const id = raw.id as string;
        const current = virtual.find((c) => c.id === id);
        if (current) {
          const patch: Record<string, unknown> = {};
          for (const key of ["x", "y", "w", "h", "span"]) if (raw[key] !== undefined) patch[key] = raw[key];
          this.snapFields(patch, false, !!current.section);
          if (!Object.keys(patch).some((k) => patch[k] !== current[k as "x"])) continue;
          Object.assign(current, patch);
          if (raw.stack !== undefined) current.stack = typeof raw.stack === "string" ? raw.stack : undefined;
          touched.push(id);
        } else {
          const { id: _id, script: _script, ...rest } = raw;
          const fields = this.place(pageId, rest, virtual);
          this.snapFields(fields, false, !!fields.section);
          virtual.push({ ...(fields as unknown as Card), id, page: pageId, depends: [], bind: [] });
          touched.push(id);
        }
      }
      for (const id of touched) {
        const card = virtual.find((c) => c.id === id)!;
        if (card.section || card.stack) continue;
        this.refuseOverlap(pageId, [{ id, box: boxOf(card) }], new Set([id]), virtual);
      }
      const unstacked = new Set<string>();
      for (const id of touched) if (!virtual.find((c) => c.id === id)!.stack) unstacked.add(id);
      this.refuseFrameClash(pageId, virtual, unstacked, known ? this.store.cardsOf(pageId) : []);
    }
  }

  /** Apply a whole board plan in one call: pages, their variables, cards (made or changed), stacks, arrows and groups. With `prune`, cards a listed page holds but the plan does not go to the trash, and groups it does not list are dissolved. */
  private apply(plan: Body): Record<string, unknown> {
    const pages = Array.isArray(plan.pages) ? (plan.pages as Body[]) : null;
    if (!pages) throw new Refused("a plan is {\"pages\": [{\"id\", \"title\", \"variables\", \"stacks\", \"cards\": [...], \"arrows\": [...], \"groups\": [...], \"threads\": [...]}], \"folders\": [{\"id\", \"title\", \"pages\": [...]}]}", "canvae apply --help");
    const made: string[] = [];
    const changed: string[] = [];
    const removed: string[] = [];
    const planned: string[] = [];
    for (const page of pages) {
      const pageId = text(page.id, "page id", "every page in a plan has an id");
      planned.push(pageId);
      if (!this.store.pages.has(pageId)) this.store.addPage(pageId, text(page.title ?? pageId, "page title", "a page title"));
    }
    this.precheck(pages, plan.prune === true);
    this.store.orderPages(planned);
    for (const raw of Array.isArray(plan.folders) ? (plan.folders as Body[]) : []) {
      const folderId = text(raw.id, "folder id", "a folder in a plan is {id, title, pages: [page ids]}");
      const title = typeof raw.title === "string" ? raw.title : folderId;
      const existing = this.store.tree().folders[folderId];
      if (!existing) this.store.addFolder(folderId, title, null);
      else if (existing.title !== title) this.store.renameFolder(folderId, title);
      for (const pageId of Array.isArray(raw.pages) ? raw.pages.map(String) : []) this.store.movePage(pageId, null, folderId);
    }
    for (const page of pages) {
      const pageId = page.id as string;
      if (typeof page.title === "string" && page.title !== this.store.page(pageId).title) this.store.setPageTitle(pageId, page.title);
      for (const [name, raw] of Object.entries((page.variables ?? {}) as Record<string, unknown>)) {
        const existing = this.store.page(pageId).variables[name];
        if (existing && sameDeclaration(existing, parseRecord(variableSchema, raw, `variable ${name}`, "canvae apply --help"))) continue;
        this.store.addVariable(pageId, name, raw);
        if (existing) this.refreshDependents(pageId, name);
      }
      if (page.stacks && typeof page.stacks === "object") this.store.updatePage(pageId, { stacks: { ...(this.store.page(pageId).stacks ?? {}), ...(page.stacks as Page["stacks"]) } });
      const listed = new Set<string>();
      for (const raw of (page.cards ?? []) as Body[]) {
        const id = text(raw.id, "card id", "every card in a plan has an id");
        listed.add(id);
        if (this.store.cards.get(pageId)!.has(id)) {
          const { id: _id, below: _b, rightOf: _r, gap: _g, in: _in, ...patch } = raw;
          this.patchCard(pageId, id, patch, true);
          changed.push(`${pageId}/${id}`);
        } else {
          this.addCard(pageId, raw, true);
          made.push(`${pageId}/${id}`);
        }
      }
      if (Array.isArray(page.arrows)) {
        const arrows: NonNullable<Page["arrows"]> = { ...(this.store.page(pageId).arrows ?? {}) };
        for (const raw of page.arrows as Body[]) {
          const from = text(raw.from, "arrow from", "an arrow is {from, to, label}");
          const to = text(raw.to, "arrow to", "an arrow is {from, to, label}");
          this.store.card(pageId, from);
          this.store.card(pageId, to);
          arrows[typeof raw.id === "string" ? raw.id : `${from}-to-${to}`] = { from, to, ...(typeof raw.label === "string" ? { label: raw.label } : {}) };
        }
        this.store.updatePage(pageId, { arrows });
      }
      const listedGroups = new Set<string>();
      const plannedGroups: { name: string; members: string[]; inner: string[]; title?: string }[] = [];
      for (const raw of Array.isArray(page.groups) ? (page.groups as Body[]) : []) {
        const name = text(raw.id, "group id", "a group in a plan is {id, cards: [...], groups: [inner group ids], title?}");
        const inner = Array.isArray(raw.groups) ? raw.groups.map(String) : [];
        listedGroups.add(name);
        plannedGroups.push({ name, members: [...(Array.isArray(raw.cards) ? raw.cards.map(String) : []), ...inner], inner, ...(typeof raw.title === "string" ? { title: raw.title } : {}) });
      }
      const madeGroups = new Set<string>();
      while (madeGroups.size < plannedGroups.length) {
        const ready = plannedGroups.find((g) => !madeGroups.has(g.name) && g.inner.every((inner) => madeGroups.has(inner) || !listedGroups.has(inner)));
        if (!ready) throw new Refused(`the groups of page ${pageId} hold one another in a circle: ${plannedGroups.filter((g) => !madeGroups.has(g.name)).map((g) => g.name).join(", ")}`, "a group in a plan lists only groups that do not hold it");
        this.store.addGroup(pageId, ready.name, ready.members, ready.title);
        madeGroups.add(ready.name);
      }
      if (Array.isArray(page.threads)) {
        const listedThreads: Thread[] = [];
        for (const raw of page.threads as Body[]) {
          const threadId = text(raw.id, "thread id", "a thread in a plan is {id, title, groups: [group or card ids]}");
          const existing = (this.store.page(pageId).threads ?? []).find((t) => t.id === threadId);
          listedThreads.push({ id: threadId, title: typeof raw.title === "string" ? raw.title : (existing?.title ?? ""), groups: Array.isArray(raw.groups) ? raw.groups.map(String) : (existing?.groups ?? []) });
        }
        const unlisted = plan.prune === true ? [] : (this.store.page(pageId).threads ?? []).filter((t) => !listedThreads.some((l) => l.id === t.id));
        this.store.setThreads(pageId, [...listedThreads, ...unlisted]);
      }
      if (plan.prune === true) {
        for (const name of Object.keys(this.store.page(pageId).groups ?? {})) if (!listedGroups.has(name) && this.store.page(pageId).groups?.[name]) this.store.removeGroup(pageId, name);
        for (const card of this.store.cardsOf(pageId))
          if (!listed.has(card.id)) {
            this.runner.forget(card);
            this.store.removeCard(pageId, card.id);
            removed.push(`${pageId}/${card.id}`);
          }
      }
      for (const name of new Set(this.store.cardsOf(pageId).map((c) => c.stack).filter((s): s is string => !!s))) this.layoutStack(pageId, name);
      this.layoutThreads(pageId);
    }
    this.follow();
    this.emit({ type: "board" });
    return { made, changed, removed };
  }

  /** Every problem an agent should fix before showing the board: overlaps, cut-off content, broken links, failed cards, missing files, citations that do not resolve. */
  async check(): Promise<Problem[]> {
    const problems: Problem[] = [];
    const hashes = new Map<string, string | null>();
    for (const pageId of this.store.board.pages) {
      const cards = this.store.cardsOf(pageId);
      const grid = this.grid();
      const boxes: LayoutCard[] = [];
      for (const card of cards) {
        const owner = this.laidOut(card) ? `item:${this.itemOf(card)}` : card.stack ? `stack:${card.stack}` : undefined;
        boxes.push({ ...boxOf(card), id: card.id, ...(card.section ? { section: true } : {}), ...(card.placed ? { placed: card.placed } : {}), ...(owner ? { owner } : {}) });
      }
      for (const problem of layoutProblems(boxes, pageId, this.store.board.screen ?? SCREEN, grid?.gutter ?? GAP, grid)) problems.push({ ...problem, page: pageId });
      for (const card of cards) {
        const wanted = this.blocked.get(`${pageId}/${card.id}`);
        if (wanted !== undefined && wanted > card.h)
          problems.push({ kind: "cut-off", page: pageId, card: card.id, message: `${card.id} needs ${wanted} px for its content but has ${card.h}: the cells below it are taken`, fix: `make room: canvae space --at ${card.id} --down ${Math.ceil((wanted - card.h) / (grid ?? DEFAULT_GRID).row)} --page ${pageId}, and it grows into it` });
        const content = this.overflow.get(`${pageId}/${card.id}`);
        if (content !== undefined && content > card.h + 2)
          problems.push({ kind: "cut-off", page: pageId, card: card.id, message: `${card.id} shows ${card.h} px of ${content} px of content`, fix: card.fixed ? `canvae card set ${card.id} --no-fixed --page ${pageId}, or --h ${Math.ceil(content)}` : `canvae card set ${card.id} --h ${Math.ceil(content)} --page ${pageId}` });
        if (card.link !== undefined) {
          const broken = this.linkProblem(card);
          if (broken) problems.push({ kind: "broken-link", page: pageId, card: card.id, message: broken, fix: `canvae card set ${card.id} --link <${LINK_TARGETS}> --page ${pageId}` });
        }
        const state = runs(card) ? this.runner.state(card) : null;
        if (state?.error) problems.push({ kind: "failed", page: pageId, card: card.id, message: state.error.split("\n")[0]!, fix: `fix ${join(this.store.cardDir(pageId, card.id), card.script)}, then canvae card run ${card.id} --page ${pageId}` });
        const texts = [card.text, card.title].filter((t): t is string => !!t);
        for (const words of texts)
          for (const name of fillValues(words, (ref) => { const [where, id] = ref.includes("/") ? ref.split("/") : [pageId, ref]; const other = this.store.cards.get(where!)?.get(id!); return other && runs(other) ? this.runner.state(other).values : undefined; }).missing)
            problems.push({ kind: "unresolved", page: pageId, card: card.id, message: `{{${name}}} names no value: card ${name.split(".")[0]} has not printed it`, fix: `print it from that card's script ("values": {"${name.split(".").slice(1).join(".")}": ...}), or fix the reference` });
        for (const input of state ? this.runner.changedInputs(card, hashes) : [])
          problems.push({ kind: "stale", page: pageId, card: card.id, message: `${input} changed since the card ran`, fix: `canvae card run ${card.id} --page ${pageId}` });
        const cover = this.coverFile(card);
        const coverWidth = cover ? pngWidth(cover) : null;
        if (coverWidth !== null && coverWidth < COVER_DENSITY * card.w)
          problems.push({ kind: "low-res-cover", page: pageId, card: card.id, message: `${cover} is ${coverWidth} px wide for a card ${card.w} px wide: it turns soft on a retina screen and when the board is zoomed in`, fix: `write it at least ${COVER_DENSITY * card.w} px wide (cavitas: size=(${card.w}, <height>) with scale=2, the default of save_frames, save_trace and trace_band, or scale=3 for a board read zoomed in), then canvae card run ${card.id} --page ${pageId}` });
        const file = this.fileOf(card);
        if (file && !existsSync(file)) problems.push({ kind: "missing-file", page: pageId, card: card.id, message: `${file} is missing`, fix: `restore the file, or canvae card rm ${card.id} --page ${pageId}` });
        const keys = this.citationKeys(card);
        if (keys.length && this.options.citations) {
          const resolved = await this.options.citations.resolve(keys, this.bibFiles());
          for (const answer of Object.values(resolved))
            if (!answer.ok) problems.push({ kind: "citation", page: pageId, card: card.id, message: `${answer.key}: ${answer.error}`, fix: `cite it by DOI ([@doi:10...]) or add the key to ${join(this.store.root, "references.bib")}` });
        }
      }
    }
    return problems;
  }

  /** The cover a card shows while it is not live: its own, else the one its script named; null for none. */
  private coverFile(card: Card): string | null {
    if (card.cover) return card.cover;
    if (!runs(card)) return null;
    const state = this.runner.state(card);
    if (!state.output || !("html" in state.output) || !state.output.cover || !state.outputKey) return null;
    return join(this.runner.cacheDir(state.outputKey), state.output.cover);
  }

  private bibFiles(): string[] {
    return [join(this.store.root, "references.bib"), ...this.options.bibFiles];
  }

  private citationKeys(card: Card): string[] {
    if (card.cite) return [card.cite];
    const words = card.source ? (existsSync(card.source) ? readFileSync(card.source, "utf8") : "") : card.text;
    return words ? citationsIn(words) : [];
  }

  /** Every card as a search entry: its title and its words (a text block's Markdown, a button's label, an HTML output's text, a paper's reference). */
  searchEntries(): SearchEntry[] {
    const entries: SearchEntry[] = [];
    for (const pageId of this.store.board.pages) {
      const page = this.store.page(pageId);
      for (const card of this.store.cardsOf(pageId)) {
        const parts: string[] = [card.text ?? "", card.button ?? "", card.cite ?? "", card.embed ? basename(card.embed) : "", card.link ?? ""];
        if (card.source && existsSync(card.source)) parts.push(readFileSync(card.source, "utf8"));
        const state = runs(card) ? this.runner.state(card) : null;
        if (state?.output && state.outputKey && "html" in state.output) {
          const file = join(this.runner.cacheDir(state.outputKey), state.output.html);
          if (existsSync(file)) parts.push(stripTags(readFileSync(file, "utf8")).slice(0, 20_000));
        }
        if (state?.output && "table" in state.output) parts.push(state.output.table.columns.join(" "), JSON.stringify(state.output.table.rows).slice(0, 5000));
        entries.push({ id: `${this.token}/${pageId}/${card.id}`, board: this.token, boardTitle: this.store.board.title, page: pageId, pageTitle: page.title, card: card.id, title: card.title || card.id, text: parts.join(" ") });
      }
    }
    return entries;
  }

  /** A plain outline of the board, one line per card: what an agent reads instead of the full JSON. */
  outline(): string {
    const grid = this.grid();
    const lines = [`board ${this.token} "${this.store.board.title}"${grid ? `  grid ${grid.columns} columns of ${grid.column}, gutter ${grid.gutter}, margin ${grid.margin}, row ${grid.row}` : ""}`];
    const { groups: numbers, figures } = this.numbers.current();
    const tree = this.store.tree();
    const steps: string[] = [];
    for (const item of tree.rail) {
      steps.push(item);
      for (const pageId of tree.folders[item]?.pages ?? []) steps.push(pageId);
    }
    for (const pageId of steps) {
      const folder = tree.folders[pageId];
      if (folder) {
        lines.push(`folder ${pageId} "${folder.title}"  ${folder.pages.length ? `pages ${folder.pages.join(", ")}` : "empty"}`);
        continue;
      }
      const page = this.store.page(pageId);
      const variables = Object.entries(page.variables).map(([name, v]) => `${name}=${v.value}`);
      lines.push(`page ${pageId} "${page.title}"${variables.length ? `  variables ${variables.join(" ")}` : ""}`);
      const groups = page.groups ?? {};
      const describe = (card: Card, indent: string) => {
        const kind = card.code !== undefined ? "code" : card.text !== undefined ? "text" : card.control ? "control" : card.embed ? "embed" : card.button ? "button" : card.section ? "section" : card.cite ? "paper" : "script";
        const state = runs(card) ? this.runner.state(card) : null;
        const status = state ? (state.running ? "running" : state.error ? "FAILED" : state.output ? "ok" : "waiting") : "";
        const chain = chainOf(groups, card.id);
        const extras = [card.stack ? `stack ${card.stack}` : "", chain.length ? `group ${chain.join(" in ")}` : "", card.step ? `step ${card.step}` : "", card.link ? `link ${card.link}` : "", card.collapsed ? "collapsed" : "", card.fixed ? "fixed" : "", card.placed === "user" ? "user-placed" : "", card.fill ? `fill ${card.fill}` : "", card.border ? `border ${card.border}` : "", card.borderWidth ? `border-width ${card.borderWidth}` : "", status];
        const label = (card.title || card.button || (card.source ? basename(card.source) : card.text?.split("\n")[0]) || card.cite || card.embed || "").slice(0, 60);
        const number = numbers[`${pageId}/${card.id}`];
        const figure = this.store.board.figureNumbers && figures[`${pageId}/${card.id}`];
        return `${indent}${card.id.padEnd(18)} ${kind.padEnd(7)} ${`${card.x},${card.y} ${card.w}x${footprint(card)}`.padEnd(20)} ${extras.filter(Boolean).join("  ")}  "${number ? `${numberLabel(number)} ` : ""}${figure ? `Fig. ${figure}. ` : ""}${label}"`;
      };
      const groupLines = (name: string, indent: string, seen = new Set<string>()) => {
        if (seen.has(name)) return;
        seen.add(name);
        const group = groups[name]!;
        lines.push(`${indent}group ${name}: ${group.cards.join(", ")}${group.groups?.length ? `${group.cards.length ? "; " : ""}holds group ${group.groups.join(", group ")}` : ""}${group.title ? ` "${group.title}"` : ""}`);
        for (const inner of group.groups ?? []) if (groups[inner]) groupLines(inner, `${indent}  `, seen);
      };
      const cards = this.store.cardsOf(pageId).sort((a, b) => a.y - b.y || a.x - b.x);
      const sections = cards.filter((c) => c.section);
      const parents = sectionParents(sections);
      const holderOf = (card: Card): string | null => (card.section ? parents[card.id] ?? null : innermostSection(boxOf(card), sections)?.id ?? null);
      const sectionTree = (holder: string | null, indent: string, pick: (card: Card) => boolean) => {
        for (const card of cards) {
          if (holderOf(card) !== holder || !(card.section || pick(card))) continue;
          lines.push(describe(card, indent));
          if (card.section) sectionTree(card.id, `${indent}  `, pick);
        }
      };
      const state = this.threadState(pageId);
      if (state) {
        const itemLines = (item: string, indent: string) => {
          const group = groups[item];
          if (!group) return lines.push(describe(this.store.card(pageId, item), indent));
          lines.push(`${indent}group ${item}${group.title ? ` "${group.title}"` : ""}`);
          for (const id of group.cards) lines.push(describe(this.store.card(pageId, id), `${indent}  `));
          for (const inner of group.groups ?? []) if (groups[inner]) itemLines(inner, `${indent}  `);
        };
        for (const thread of state.threads) {
          lines.push(`  thread ${thread.id} "${thread.title}"`);
          for (const item of thread.groups) itemLines(item, "    ");
        }
        sectionTree(null, "  ", () => false);
      } else {
        sectionTree(null, "  ", () => true);
        for (const name of topGroups(groups)) groupLines(name, "  ");
      }
      for (const [id, arrow] of Object.entries(page.arrows ?? {})) lines.push(`  arrow ${id}: ${arrow.from} -> ${arrow.to}${arrow.label ? ` "${arrow.label}"` : ""}`);
    }
    return `${lines.join("\n")}\n`;
  }

  private defineRoutes(): void {
    this.routes.on("GET", "/api/board", () => this.boardView());
    this.routes.on("GET", "/api/board/shell", () => this.shellView());
    this.routes.on("GET", "/api/board/pages/([^/]+)", ([id]) => this.pageView(id!));
    this.routes.on("GET", "/api/outline", () => ({ outline: this.outline() }));
    this.routes.on("POST", "/api/search", (_p, body) => searchIn(this.searchEntries(), text(body.query, "query", 'canvae search "<words>"')));
    this.routes.on("GET", "/api/check", async () => this.check());
    this.routes.on("POST", "/api/apply", (_p, body) => this.apply(body));
    this.routes.on("POST", "/api/pages/([^/]+)/space", ([page], body) => this.space(page!, body));
    this.routes.on("POST", "/api/migrate-grid", () => this.migrateGrid());
    this.routes.on("POST", "/api/pages", (_p, body) => {
      const page = this.store.addPage(text(body.id, "id", "canvae page add <id> --title <title>"), text(body.title, "title", "canvae page add <id> --title <title>"), typeof body.folder === "string" ? body.folder : null);
      this.emit({ type: "board" });
      return page;
    });
    this.routes.on("PATCH", "/api/pages/([^/]+)", ([page], body) => {
      const updated = this.store.setPageTitle(page!, text(body.title, "title", `canvae page set ${page} --title <title>`));
      this.emit({ type: "board" });
      return updated;
    });
    this.routes.on("POST", "/api/pages/([^/]+)/move", ([page], body) => {
      this.store.movePage(page!, typeof body.before === "string" ? body.before : null, "folder" in body ? (typeof body.folder === "string" ? body.folder : null) : undefined);
      this.emit({ type: "board" });
      return { pages: this.store.board.pages, ...this.store.tree() };
    });
    this.routes.on("POST", "/api/folders", (_p, body) => {
      const id = text(body.id, "id", "canvae folder add <id> --title <title>");
      this.store.addFolder(id, text(body.title, "title", `canvae folder add ${id} --title <title>`), typeof body.before === "string" ? body.before : null);
      this.emit({ type: "board" });
      return this.store.tree();
    });
    this.routes.on("PATCH", "/api/folders/([^/]+)", ([folder], body) => {
      this.store.renameFolder(folder!, text(body.title, "title", `canvae folder set ${folder} --title <title>`));
      this.emit({ type: "board" });
      return this.store.tree();
    });
    this.routes.on("POST", "/api/folders/([^/]+)/move", ([folder], body) => {
      this.store.moveFolder(folder!, typeof body.before === "string" ? body.before : null);
      this.emit({ type: "board" });
      return this.store.tree();
    });
    this.routes.on("DELETE", "/api/folders/([^/]+)", ([folder]) => {
      this.store.removeFolder(folder!);
      this.emit({ type: "board" });
      return this.store.tree();
    });
    this.routes.on("GET", "/api/runs", () => runsView(this.store, this.runner));
    this.routes.on("GET", "/api/runs/([^/]+)", ([page]) => runsView(this.store, this.runner, page));
    this.routes.on("POST", "/api/refresh-stale", (_p, body) => ({ rerun: refreshStale(this.store, this.runner, typeof body.page === "string" ? body.page : undefined) }));
    this.routes.on("GET", "/api/trace", () => {
      const cards: Record<string, unknown>[] = [];
      const hashes = new Map<string, string | null>();
      for (const pageId of this.store.board.pages)
        for (const card of this.store.cardsOf(pageId)) {
          if (!runs(card)) continue;
          const trace = this.runner.state(card).trace;
          const changed = this.runner.changedInputs(card, hashes);
          cards.push({ page: pageId, card: card.id, script: join(this.store.cardDir(pageId, card.id), card.script), ...(trace ?? { traced: false }), changed });
        }
      return cards;
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)", ([page]) => {
      for (const card of this.store.cardsOf(page!)) this.runner.forget(card);
      const kept = this.store.removePage(page!);
      this.follow();
      this.emit({ type: "board" });
      return { removed: page, kept };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/variables", ([page], body) => {
      const name = text(body.name, "name", "canvae var add <name> ...");
      const redeclared = name in this.store.page(page!).variables;
      const updated = this.store.addVariable(page!, name, body.variable);
      if (redeclared) this.refreshDependents(page!, name);
      const controlled = this.store.cardsOf(page!).some((card) => card.control === name);
      if (body.place !== false && !(redeclared && controlled)) {
        const box = (body.place && typeof body.place === "object" ? body.place : {}) as Record<string, number>;
        const free = this.freeSpot(page!);
        const taken = new Set(this.store.cardsOf(page!).map((c) => c.id));
        let id = `control-${name}`;
        for (let n = 2; taken.has(id); n++) id = `control-${name}-${n}`;
        const fields: Record<string, unknown> = { x: box.x ?? free.x, y: box.y ?? free.y, w: box.w ?? 420, h: box.h ?? 64 };
        this.snapFields(fields, false);
        this.refuseOverlap(page!, [{ id, box: fields as unknown as Box }], new Set([id]));
        this.store.addCard(page!, id, { ...fields, control: name }, null);
      }
      this.emit({ type: "board" });
      return updated;
    });
    this.routes.on("PUT", "/api/pages/([^/]+)/variables/([^/]+)", ([page, name], body) => {
      const value = body.value;
      const list = Array.isArray(value) && value.every((item) => typeof item === "string");
      if (typeof value !== "string" && typeof value !== "number" && !list) throw new Refused("value is missing", `canvae var set ${name} <value>`);
      const variable = this.store.setVariable(page!, name!, value);
      this.emit({ type: "variable", page, name, variable, from: body.from ?? null });
      this.refreshDependents(page!, name!);
      return variable;
    });
    this.routes.on("POST", "/api/pages/([^/]+)/stacks/([^/]+)", ([page, name], body) => {
      const ids = Array.isArray(body.cards) ? body.cards.map(String) : [];
      const gap = typeof body.gap === "number" ? body.gap : this.store.page(page!).stacks?.[name!]?.gap ?? GAP;
      const stacks = this.store.page(page!).stacks ?? {};
      this.store.updatePage(page!, { stacks: { ...stacks, [name!]: { ...stacks[name!], gap, ...(ids.length ? { cards: ids } : {}) } } });
      if (ids.length) {
        const first = this.store.card(page!, ids[0]!);
        let y = first.y;
        for (const id of ids) {
          const card = this.store.updateCard(page!, id, { stack: name, x: first.x, y });
          y += footprint(card) + gap;
        }
      }
      this.layoutStack(page!, name!);
      this.emit({ type: "board" });
      return { stack: name, cards: this.stackMembers(page!, name!).map((c) => c.id), gap };
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)/stacks/([^/]+)", ([page, name]) => {
      for (const card of this.stackMembers(page!, name!)) this.store.updateCard(page!, card.id, { stack: undefined });
      const stacks = { ...(this.store.page(page!).stacks ?? {}) };
      delete stacks[name!];
      this.store.updatePage(page!, { stacks });
      this.emit({ type: "board" });
      return { removed: name };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/arrange", ([page], body) => {
      const columns = Math.max(1, Math.round(Number(body.columns) || 3));
      const gap = typeof body.gap === "number" ? body.gap : GAP;
      const cards = (Array.isArray(body.cards) && body.cards.length ? body.cards.map((id) => this.store.card(page!, String(id))) : this.store.cardsOf(page!).filter((c) => !c.section)).sort((a, b) => a.y - b.y || a.x - b.x);
      if (!cards.length) return { columns: [] };
      const left = Math.min(...cards.map((c) => c.x));
      const top = Math.min(...cards.map((c) => c.y));
      const width = Math.max(...cards.map((c) => c.w));
      const prefix = typeof body.prefix === "string" ? body.prefix : "column";
      const heights: number[] = new Array(columns).fill(0);
      const stacks = { ...(this.store.page(page!).stacks ?? {}) };
      const names: string[] = [];
      for (let i = 0; i < columns; i++) {
        names.push(`${prefix}-${i + 1}`);
        stacks[names[i]!] = { gap };
      }
      this.store.updatePage(page!, { stacks });
      for (const card of cards) {
        const shortest = heights.indexOf(Math.min(...heights));
        this.store.updateCard(page!, card.id, { stack: names[shortest], x: left + shortest * (width + gap), y: top + heights[shortest]!, w: width });
        heights[shortest]! += footprint(card) + gap;
      }
      for (const name of names) this.layoutStack(page!, name);
      this.emit({ type: "board" });
      return { columns: names.map((name) => ({ stack: name, cards: this.stackMembers(page!, name).map((c) => c.id) })) };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/groups", ([page], body) => {
      const cards = [...(Array.isArray(body.cards) ? body.cards.map(String) : []), ...(Array.isArray(body.groups) ? body.groups.map(String) : [])];
      const taken = new Set(Object.keys(this.store.page(page!).groups ?? {}));
      let name = typeof body.id === "string" ? body.id : "";
      for (let n = 1; !name; n++) if (!taken.has(`group-${n}`)) name = `group-${n}`;
      const updated = this.store.addGroup(page!, name, cards, typeof body.title === "string" ? body.title : undefined);
      if (typeof body.thread === "string") this.store.placeItem(page!, name, body.thread, typeof body.after === "string" ? body.after : undefined);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { id: name, groups: updated.groups ?? {} };
    });
    this.routes.on("PUT", "/api/pages/([^/]+)/groups", ([page], body) => {
      const groups = (body.groups && typeof body.groups === "object" ? body.groups : {}) as Record<string, Group>;
      const updated = this.store.setGroups(page!, groups);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { groups: updated.groups ?? {} };
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)/groups/([^/]+)", ([page, name]) => {
      const updated = this.store.removeGroup(page!, name!);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { removed: name, groups: updated.groups ?? {} };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/groups/([^/]+)/move", ([page, name], body) => {
      if (typeof body.thread === "string") {
        if (!this.store.page(page!).groups?.[name!]) throw new Refused(`page ${page} has no group ${name}`, "canvae outline  # lists the groups");
        this.store.placeItem(page!, name!, body.thread, typeof body.after === "string" ? body.after : undefined);
        this.layoutThreads(page!);
        this.emit({ type: "board" });
        return { group: name, thread: body.thread };
      }
      const members = cardsIn(this.store.page(page!).groups ?? {}, name!);
      if (members.length && this.laidOut(this.store.card(page!, members[0]!)))
        throw new Refused(`group ${name} is laid out by the threads of page ${page}, which own its place`, `canvae group move ${name} --thread <thread> [--after <group or card>] --page ${page}`);
      if (typeof body.x !== "number" || typeof body.y !== "number") throw new Refused("a group move gives the top-left corner as x and y", `canvae group move ${name} --x X --y Y`);
      const moved = this.moveGroup(page!, name!, body.x, body.y);
      this.emit({ type: "board" });
      return { group: name, moved: moved.map((c) => ({ id: c.id, x: c.x, y: c.y })) };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/threads", ([page], body) => {
      const id = text(body.id, "id", 'canvae thread add <id> --title "<title>"');
      this.store.addThread(page!, id, typeof body.title === "string" ? body.title : id, typeof body.after === "string" ? body.after : body.after === null ? null : undefined);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { thread: id, threads: this.store.page(page!).threads };
    });
    this.routes.on("PUT", "/api/pages/([^/]+)/threads", ([page], body) => {
      const threads = Array.isArray(body.threads) ? (body.threads as Thread[]) : [];
      this.store.setThreads(page!, threads);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { threads: this.store.page(page!).threads ?? [] };
    });
    this.routes.on("PATCH", "/api/pages/([^/]+)/threads/([^/]+)", ([page, id], body) => {
      this.store.setThreadTitle(page!, id!, text(body.title, "title", `canvae thread set ${id} --title "<title>"`));
      this.emit({ type: "board" });
      return { thread: id, threads: this.store.page(page!).threads };
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)/threads/([^/]+)", ([page, id]) => {
      this.store.removeThread(page!, id!);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { removed: id, threads: this.store.page(page!).threads ?? [] };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/threads/([^/]+)/move", ([page, id], body) => {
      this.store.moveThread(page!, id!, typeof body.after === "string" ? body.after : null);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { thread: id, threads: this.store.page(page!).threads };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/items/([^/]+)/move", ([page, item], body) => {
      const thread = text(body.thread, "thread", `canvae card set ${item} --thread <thread>`);
      this.store.placeItem(page!, item!, thread, typeof body.after === "string" ? body.after : body.after === null ? null : undefined, typeof body.index === "number" ? body.index : undefined);
      this.layoutThreads(page!);
      this.emit({ type: "board" });
      return { item, threads: this.store.page(page!).threads };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/arrows", ([page], body) => {
      const from = text(body.from, "from", "canvae arrow add <from card> <to card>");
      const to = text(body.to, "to", "canvae arrow add <from card> <to card>");
      this.store.card(page!, from);
      this.store.card(page!, to);
      const id = typeof body.id === "string" ? body.id : `${from}-to-${to}`;
      const arrows = { ...(this.store.page(page!).arrows ?? {}), [id]: { from, to, ...(typeof body.label === "string" ? { label: body.label } : {}) } };
      this.store.updatePage(page!, { arrows });
      this.emit({ type: "board" });
      return { id, ...arrows[id] };
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)/arrows/([^/]+)", ([page, id]) => {
      const arrows = { ...(this.store.page(page!).arrows ?? {}) };
      if (!arrows[id!]) throw new Refused(`page ${page} has no arrow ${id}`, "canvae outline  # lists the arrows");
      delete arrows[id!];
      this.store.updatePage(page!, { arrows });
      this.emit({ type: "board" });
      return { removed: id };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/cards", ([page], body) => {
      const card = this.addCard(page!, body);
      this.emit({ type: "board" });
      return this.cardView(card);
    });
    this.routes.on("POST", "/api/pages/([^/]+)/data", ([page], body) => {
      const card = this.addData(page!, body);
      this.emit({ type: "board" });
      return this.cardView(card);
    });
    this.routes.on("POST", "/api/pages/([^/]+)/copy", ([page], body) => {
      const cards = Array.isArray(body.cards) ? body.cards.map(String) : [];
      if (!cards.length) throw new Refused("a copy names the cards to copy", `canvae card copy <id>[,<id>...] --page ${page}`);
      const into = typeof body.board === "string" && body.board !== this.token ? this.options.app(body.board) : this;
      if (!into) throw new Refused(`no board with token ${String(body.board)} on this server`, "canvae boards  # every board and its token");
      return into.paste(this.copyOut(page!, cards, into.token), typeof body.to === "string" ? body.to : page!, body);
    });
    this.routes.on("PATCH", "/api/pages/([^/]+)/cards/([^/]+)", ([page, id], body) => {
      if (body.fit === true) {
        if (typeof body.h !== "number") throw new Refused("a fit gives the content's height as h", "PATCH {h, fit: true}");
        this.emitCards(page!, this.fitHeight(page!, id!, body.h));
        return this.cardView(this.store.card(page!, id!));
      }
      const { card, moved } = this.patchCard(page!, id!, body);
      this.emit({ type: "card", page, card: this.cardView(card), from: body.from ?? null });
      this.emitCards(page!, moved.filter((m) => m.id !== card.id));
      return this.cardView(card);
    });
    this.routes.on("POST", "/api/numbers/renumber", () => {
      const change = this.numbers.renumber();
      this.emit({ type: "board" });
      return change;
    });
    this.routes.on("PUT", "/api/numbers", (_p, body) => {
      const numbers = this.numbers.replace(body);
      this.emit({ type: "board" });
      return numbers;
    });
    this.routes.on("POST", "/api/pages/([^/]+)/align", ([page]) => {
      const moved = this.align(page!);
      this.emit({ type: "board" });
      return { moved: moved.map((c) => ({ id: c.id, x: c.x, y: c.y })) };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/cards/([^/]+)/overflow", ([page, id], body) => {
      if (typeof body.content === "number") this.overflow.set(`${page}/${id}`, body.content);
      else this.overflow.delete(`${page}/${id}`);
      return { ok: true };
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)/cards/([^/]+)", ([page, id]) => {
      const card = this.store.card(page!, id!);
      const kept = this.store.removeCard(page!, id!);
      this.runner.forget(card);
      if (card.stack) this.layoutStack(page!, card.stack);
      this.layoutThreads(page!);
      this.blocked.delete(`${page}/${id}`);
      this.retryBlocked(page!);
      this.follow();
      this.emit({ type: "board" });
      return { removed: id, kept };
    });
    this.routes.on("GET", "/api/trash", () => this.store.trashed());
    this.routes.on("POST", "/api/trash/restore", (_p, body) => {
      const kept = typeof body.kept === "string" ? body.kept : this.store.trashed().find((t) => t.card === body.card && (!body.page || t.page === body.page))?.kept;
      if (!kept) throw new Refused(`nothing in the trash for ${String(body.card)}`, "canvae trash  # lists what can be restored");
      const card = this.store.restoreCard(kept);
      this.runner.refresh(card);
      if (card.stack) this.layoutStack(card.page, card.stack);
      this.layoutThreads(card.page);
      this.follow();
      this.emit({ type: "board" });
      return this.cardView(this.store.card(card.page, card.id));
    });
    this.routes.on("POST", "/api/pages/([^/]+)/cards/([^/]+)/run", ([page, id]) => {
      this.runner.refresh(this.store.card(page!, id!), true);
      return { queued: id };
    });
    this.routes.on("POST", "/api/citations", async (_p, body) => {
      if (!this.options.citations) throw new Refused("this server resolves no citations", "canvae serve again");
      const keys = Array.isArray(body.keys) ? body.keys.map(String).slice(0, 200) : [];
      return this.options.citations.resolve(keys, this.bibFiles());
    });
    this.routes.on("POST", "/api/refs", async (_p, body) => {
      if (!this.options.citations) throw new Refused("this server resolves no citations", "canvae serve again");
      const keys: string[] = [];
      for (const pageId of this.store.board.pages) for (const card of this.store.cardsOf(pageId)) for (const key of this.citationKeys(card)) if (!keys.includes(key)) keys.push(key);
      return { keys, text: await this.options.citations.export(keys, this.bibFiles(), body.format === "ris" ? "ris" : "bibtex") };
    });
    this.routes.on("POST", "/api/preview", (_p, body) => {
      const url = text(body.url, "url", "a web address");
      if (!isUrl(url)) throw new Refused(`${url} is not a web address`, "https://...");
      if (!this.previews.has(url))
        this.previews.set(
          url,
          ogs({ url, timeout: 8 })
            .then(({ result }) => ({
              title: result.ogTitle ?? result.twitterTitle ?? null,
              description: result.ogDescription ?? result.twitterDescription ?? null,
              image: result.ogImage?.[0]?.url ?? result.twitterImage?.[0]?.url ?? null,
              site: result.ogSiteName ?? new URL(url).hostname,
            }))
            .catch(() => ({ title: null, description: null, image: null, site: new URL(url).hostname })),
        );
      return this.previews.get(url)!;
    });
    this.routes.on("POST", "/api/settle", async (_p, body) => {
      const pages = typeof body.page === "string" ? [body.page] : [...this.store.board.pages];
      for (const pageId of pages) {
        this.store.page(pageId);
        if (!(await this.comments.settle(pageId))) throw new Refused("could not settle: Playwright's Chromium did not start", "bunx playwright install chromium");
      }
      return { settled: pages };
    });
    this.routes.on("POST", "/api/shot", async (_p, body) => {
      const page = text(body.page, "page", "--page <page>");
      let region = Array.isArray(body.region) ? (body.region as Region) : null;
      if (typeof body.card === "string") {
        const card = this.store.card(page, body.card);
        region = [card.x - 16, card.y - 16, card.w + 32, footprint(card) + 32];
      }
      const file = join(stateDir(this.store.root), "shots", `${page}${typeof body.card === "string" ? `-${body.card}` : ""}.png`);
      mkdirSync(dirname(file), { recursive: true });
      const made = await this.comments.shot(page, region, file);
      if (!made) throw new Refused("no screenshot: Playwright's Chromium did not start", "bunx playwright install chromium");
      return { shot: file };
    });
    this.routes.on("GET", "/api/drawings", () => {
      const all: Record<string, unknown> = {};
      for (const pageId of this.store.board.pages) all[pageId] = this.store.drawings(pageId);
      return all;
    });
    this.routes.on("POST", "/api/pages/([^/]+)/drawings", ([page], body) => {
      const strokes = this.store.addStrokes(page!, body.strokes);
      this.emit({ type: "drawings", page, strokes, from: body.from ?? null });
      return { page, strokes: strokes.length };
    });
    this.routes.on("POST", "/api/pages/([^/]+)/drawings/remove", ([page], body) => {
      const before = this.store.drawings(page!).length;
      const strokes = this.store.removeStrokes(page!, Array.isArray(body.ids) ? body.ids.map(String) : []);
      this.emit({ type: "drawings", page, strokes, from: body.from ?? null });
      return { page, removed: before - strokes.length, strokes: strokes.length };
    });
    this.routes.on("DELETE", "/api/pages/([^/]+)/drawings", ([page]) => {
      const before = this.store.drawings(page!).length;
      const strokes = this.store.removeStrokes(page!, this.store.drawings(page!).map((one) => one.id));
      this.emit({ type: "drawings", page, strokes, from: null });
      return { page, removed: before - strokes.length };
    });
    this.routes.on("GET", "/api/invitations", () => this.invitations.list());
    this.routes.on("GET", "/api/invitations/([^/]+)", ([id]) => this.invitations.get(id!));
    this.routes.on("POST", "/api/invitations", (_p, body) => {
      const region = body.region === undefined || body.region === null ? null : (body.region as Region);
      const card = typeof body.card === "string" && body.card ? body.card : null;
      const invitation = this.invitations.add(text(body.page, "page", "--page <page>"), card, region, text(body.text, "text", '--text "<message>"'), typeof body.from === "string" ? body.from : null);
      this.emit({ type: "invitation", invitation });
      return invitation;
    });
    this.routes.on("POST", "/api/invitations/([^/]+)/answer", ([id], body) => {
      const { invitation, changed } = this.invitations.answer(id!, text(body.answer, "answer", '{"answer": "followed" | "declined"}'));
      if (changed) this.emit({ type: "invitation", invitation });
      return invitation;
    });
    this.routes.on("GET", "/api/comments", () => this.comments.list().map((comment) => (this.comments.shotPending(comment) ? { ...comment, shotPending: true } : comment)));
    this.routes.on("GET", "/api/queue", () => queueOrder(this.comments.list()));
    this.routes.on("POST", "/api/comments", async (_p, body) => {
      const region = body.region === undefined || body.region === null ? null : (body.region as Region);
      const comment = await this.comments.add(text(body.page, "page", "--page <page>"), region, text(body.text, "text", '--text "<message>"'), typeof body.author === "string" ? body.author : USER, typeof body.nonce === "string" ? body.nonce : undefined, Array.isArray(body.cards) ? body.cards.map(String) : undefined, whereOf(body.where));
      this.emit({ type: "comment", comment, message: comment.thread[0], shotPending: comment.thread[0]!.author === USER });
      return comment;
    });
    this.routes.on("POST", "/api/comments/([^/]+)/messages", async ([id], body) => {
      const comment = await this.comments.reply(id!, text(body.text, "text", '--text "<message>"'), typeof body.author === "string" ? body.author : USER, whereOf(body.where));
      const message = comment.thread[comment.thread.length - 1]!;
      this.emit({ type: "comment", comment, message, shotPending: message.author === USER });
      return comment;
    });
    this.routes.on("POST", "/api/comments/([^/]+)/messages/(\\d+)/pictures", ([id, index], body) => this.comments.pictures(id!, Number(index), body));
    this.routes.on("POST", "/api/comments/([^/]+)/resolve", ([id], body) => {
      const comment = this.comments.resolve(id!, typeof body.author === "string" ? body.author : USER);
      this.emit({ type: "comment", comment, message: null });
      return comment;
    });
    this.routes.on("PATCH", "/api/comments/([^/]+)", ([id], body) => {
      const before = this.comments.get(id!).status;
      const comment = this.comments.move(id!, typeof body.author === "string" ? body.author : USER, body.status as never, typeof body.rank === "number" ? body.rank : undefined);
      this.emit({ type: "comment", comment, message: null, moved: comment.status !== before });
      return comment;
    });
  }

  /** Below every card on the page, at the left edge of the leftmost one: where a new card goes when no place is given. */
  private freeSpot(page: string, cards: Card[] = this.store.cardsOf(page)): { x: number; y: number } {
    let left = Infinity;
    let bottom = -Infinity;
    for (const card of cards) {
      left = Math.min(left, card.x);
      bottom = Math.max(bottom, card.y + footprint(card));
    }
    return Number.isFinite(left) ? { x: left, y: bottom + 32 } : { x: 0, y: 0 };
  }

  /** A file dropped or pasted on the board: kept in the board's `files/` folder and shown as an embed where it was dropped. */
  private async upload(req: IncomingMessage, page: string, query: URLSearchParams): Promise<Card> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const original = basename(query.get("name") || "file").replace(/[^\w.-]+/g, "-");
    const dir = join(this.store.root, "files");
    mkdirSync(dir, { recursive: true });
    const stem = original.slice(0, original.length - extname(original).length) || "file";
    let name = original;
    for (let n = 2; existsSync(join(dir, name)); n++) name = `${stem}-${n}${extname(original)}`;
    writeAtomic(join(dir, name), Buffer.concat(chunks));
    const taken = new Set(this.store.cardsOf(page).map((c) => c.id));
    const base = stem.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "file";
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    const x = Number(query.get("x"));
    const y = Number(query.get("y"));
    const w = Number(query.get("w")) || 480;
    const pdf = extname(name).toLowerCase() === ".pdf";
    const at = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : {};
    if ([".md", ".markdown"].includes(extname(name).toLowerCase())) {
      const notes = this.addCard(page, { id, text: "", source: join(dir, name), ...at, w, h: 40, from: "drop" });
      this.emit({ type: "board" });
      return notes;
    }
    const card = this.addCard(page, { id, title: query.get("title") ?? original, embed: join(dir, name), ...(Number.isFinite(x) && Number.isFinite(y) ? { x, y } : {}), w, h: pdf ? Math.round(w * 1.3) + 28 : 240, ...(pdf ? { fixed: true } : {}), from: "drop" });
    this.emit({ type: "board" });
    return card;
  }

  /** Answer a request whose path, after `/<token>`, is `path`. */
  async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    if (path === "/api/events") {
      this.events.listen(res);
      return true;
    }
    const upload = /^\/api\/pages\/([^/]+)\/upload$/.exec(path);
    if (upload && req.method === "POST") {
      try {
        const card = await this.upload(req, upload[1]!, new URL(req.url ?? "/", "http://127.0.0.1").searchParams);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(this.cardView(card)));
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: (error as Error).message, fix: error instanceof Refused ? error.fix : "drop the file again" }));
      }
      return true;
    }
    const paper = /^\/api\/papers\/([0-9a-f]{64})\/paper\.pdf$/.exec(path);
    if (paper) {
      const file = this.options.citations?.pdfPath(paper[1]!);
      if (!file) return false;
      return (sendFile(res, dirname(file), basename(file)), true);
    }
    if (path.startsWith("/api/")) return this.routes.answer(req, res, path);
    const width = Number(new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("w")) || null;
    const variants = join(stateDir(this.store.root), "variants");
    const poster = /^\/posters\/([^/]+)\/([^/]+)\.png$/.exec(path);
    if (poster) {
      let file: string | null = null;
      try {
        file = await this.posters.ensure(poster[1]!, poster[2]!);
      } catch {
        file = null;
      }
      if (!file) return (notFound(res, path, req.method), true);
      return (await sendPicture(res, dirname(file), basename(file), width, variants), true);
    }
    const shared = join(stateDir(this.store.root), "shared");
    const sharedFromFrame = `${"../".repeat(path.split("/").length - 2)}shared/`;
    if (path.startsWith("/shared/")) return (sendSharedFile(res, shared, path.slice("/shared/".length)), true);
    if (path.startsWith("/cache/") && width && isResizable(path)) return (await sendPicture(res, join(stateDir(this.store.root), "cache"), path.slice("/cache/".length), width, variants, IMMUTABLE), true);
    if (path.startsWith("/cache/")) return (sendFrameFile(res, join(stateDir(this.store.root), "cache"), path.slice("/cache/".length), IMMUTABLE, shared, sharedFromFrame), true);
    if (path.startsWith("/comments/")) return (sendFile(res, this.comments.dir(), path.slice("/comments/".length)), true);
    const cover = /^\/cover\/([^/]+)\/([^/]+)$/.exec(path);
    if (cover) {
      const file = this.store.card(cover[1]!, cover[2]!).cover;
      if (!file || !existsSync(file)) return (notFound(res, path, req.method), true);
      return (await sendPicture(res, dirname(file), basename(file), width, variants), true);
    }
    const embed = /^\/embed\/([^/]+)\/([^/]+)\/(.*)$/.exec(path);
    if (embed) {
      const file = this.store.card(embed[1]!, embed[2]!).embed;
      if (!file || isUrl(file)) return false;
      const wanted = embed[3] || basename(file);
      if (width && isResizable(wanted)) return (await sendPicture(res, dirname(file), wanted, width, variants), true);
      return (sendFrameFile(res, dirname(file), wanted, "no-cache", shared, sharedFromFrame), true);
    }
    if (path.startsWith("/netron/")) {
      if (!this.options.netron) return (notFound(res, path, req.method), true);
      return (sendFile(res, join(this.options.netron, "source"), path.slice("/netron/".length)), true);
    }
    return false;
  }

  async close(): Promise<void> {
    for (const file of this.followed.keys()) unwatchFile(file);
    this.events.close();
    await this.comments.close();
  }
}
