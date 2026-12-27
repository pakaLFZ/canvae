/**
 * Comments on disk, one folder each under `.canvae/comments/<id>/`: `comment.json` and the pictures of each message.
 * A message is saved and answered at once; its pictures come after, are saved into the message and announced through
 * `shotTaken`, so sending a comment never waits for them. A message sent from the board carries `where` and its
 * pictures are the user's own view, captured in their browser and uploaded (`pictures`); when none arrives, or the
 * browser says its capture failed, the server renders the region and the user's view headless instead (Playwright's
 * Chromium; without it a comment is kept without pictures and the reason is said once).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { coveredCards, Refused, type Region, type Variable } from "../core/board.js";
import { commentId, statusAfter, USER, type BoardComment, type CommentMessage, type CommentStatus, type Where } from "../core/comments.js";
import type { BoardStore } from "./store.js";
import { writeAtomic } from "./store.js";
import { stateDir } from "../core/names.js";

type Browser = import("playwright").Browser;
type Pictures = { view: string; region: string | null } | { failed: string };

/** How long the server waits for the browser's pictures of a message before rendering them itself. */
const BROWSER_PICTURES_WAIT = 45_000;
const PNG = "data:image/png;base64,";
const PICTURE_DENSITY_MAX = 2;
type Page = import("playwright").Page;

/** Wait (at most 20 s) until every same-site card frame that names a `canvae-ready` selector shows it, so a screenshot or a height measure sees what the page draws after it loads. */
async function framesReady(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () => {
        for (const frame of document.querySelectorAll("iframe")) {
          let doc: Document | null = null;
          try {
            doc = frame.contentDocument;
          } catch {
            continue;
          }
          const meta = doc?.querySelector('meta[name="canvae-ready"]');
          const selector = meta?.getAttribute("content");
          if (doc && selector && !doc.querySelector(selector)) return false;
        }
        return true;
      },
      null,
      { timeout: 20_000 },
    )
    .catch(() => undefined);
}

export class CommentStore {
  private comments = new Map<string, BoardComment>();
  private browser: Promise<Browser | null> | null = null;
  /** The comment each client nonce made, so a send repeated by a double Enter or a retry makes one comment. */
  private sent = new Map<string, Promise<BoardComment>>();
  /** The messages whose pictures are still being made. */
  private picturing = new Set<CommentMessage>();
  /** The messages whose browser pictures are awaited, by `<comment>/<index>`. */
  private awaited = new Map<string, (pictures: Pictures) => void>();

  constructor(
    private readonly store: BoardStore,
    private readonly base: () => string,
    private readonly shotTaken: (comment: BoardComment, message: CommentMessage) => void,
  ) {
    const dir = this.dir();
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name, "comment.json");
      if (existsSync(path)) this.comments.set(name, JSON.parse(readFileSync(path, "utf8")) as BoardComment);
    }
  }

  dir(id?: string): string {
    const root = join(stateDir(this.store.root), "comments");
    return id ? join(root, id) : root;
  }

  list(): BoardComment[] {
    return [...this.comments.values()];
  }

  get(id: string): BoardComment {
    const comment = this.comments.get(id);
    if (!comment) throw new Refused(`no comment ${id}`, "canvae comments  # every comment with its id");
    return comment;
  }

  /** Whether pictures of the user's words are still being made; the comment is announced again when they are in. */
  shotPending(comment: BoardComment): boolean {
    return comment.thread.some((message) => message.author === USER && this.picturing.has(message));
  }

  private save(comment: BoardComment): void {
    mkdirSync(this.dir(comment.id), { recursive: true });
    writeAtomic(join(this.dir(comment.id), "comment.json"), `${JSON.stringify(comment, null, 2)}\n`);
    this.comments.set(comment.id, comment);
  }

  add(page: string, region: Region | null, text: string, author = USER, nonce?: string, cards?: string[], where?: Where | null): Promise<BoardComment> {
    if (!nonce) return this.create(page, region, text, author, cards, where);
    const earlier = this.sent.get(nonce);
    if (earlier) return earlier;
    const made = this.create(page, region, text, author, cards, where);
    this.sent.set(nonce, made);
    made.catch(() => this.sent.delete(nonce));
    return made;
  }

  /** `cards`, when given, names the cards the comment is about (a click on one card); otherwise they are the cards the region overlaps, or none for a comment on the whole page. */
  private async create(page: string, region: Region | null, text: string, author: string, cards?: string[], where?: Where | null): Promise<BoardComment> {
    this.store.page(page);
    if (!text.trim() && !region) throw new Refused("a comment needs a message or a region", 'canvae comment add --page <page> --region x,y,w,h --text "<message>"');
    if (region !== null && (!Array.isArray(region) || region.length !== 4 || region.some((v) => !Number.isFinite(v)) || region[2] <= 0 || region[3] <= 0))
      throw new Refused(`a region is x,y,w,h with positive w and h; got ${JSON.stringify(region)}`, "--region 0,0,400,300, or no --region for the whole page");
    for (const card of cards ?? []) this.store.card(page, card);
    const now = new Date().toISOString();
    const comment: BoardComment = {
      id: commentId(new Date(), Math.random()),
      page,
      region,
      cards: cards ?? (region ? coveredCards(region, this.store.cardsOf(page)) : []),
      thread: [{ author, at: now, text, ...(where ? { where } : {}) }],
      status: statusAfter(author),
      createdAt: now,
      updatedAt: now,
    };
    this.save(comment);
    this.pictureLater(comment, 0);
    return comment;
  }

  async reply(id: string, text: string, author: string, where?: Where | null): Promise<BoardComment> {
    const comment = this.get(id);
    if (!text.trim()) throw new Refused("a reply needs a message", `canvae comment reply ${id} --text "<message>"`);
    if ((comment.status === "resolved" || comment.status === "held") && author !== USER)
      throw new Refused(`comment ${id} is ${comment.status}; agents leave it until the user moves it back to the queue`, "canvae comments --open");
    const message: CommentMessage = { author, at: new Date().toISOString(), text, ...(where ? { where } : {}) };
    comment.thread.push(message);
    comment.status = statusAfter(author);
    comment.updatedAt = new Date().toISOString();
    this.save(comment);
    if (author === USER) this.pictureLater(comment, comment.thread.length - 1);
    return comment;
  }

  resolve(id: string, author: string): BoardComment {
    if (author !== USER) throw new Refused("only the user resolves a comment; an agent's reply marks it answered", `canvae comment reply ${id} --text "<what was done>"`);
    const comment = this.get(id);
    comment.status = "resolved";
    comment.updatedAt = new Date().toISOString();
    this.save(comment);
    return comment;
  }

  /** A move on the board: the user parks, releases, resolves or reopens a comment, or sets its place in the Queue. */
  move(id: string, author: string, status?: CommentStatus, rank?: number): BoardComment {
    if (author !== USER) throw new Refused("only the user moves comments on the board", `canvae comment reply ${id} --text "<answer>"`);
    const comment = this.get(id);
    if (status !== undefined) {
      if (!["open", "answered", "held", "resolved"].includes(status)) throw new Refused(`no status ${status}`, "status is open, answered, held or resolved");
      comment.status = status;
    }
    if (rank !== undefined) {
      if (!Number.isFinite(rank)) throw new Refused("rank must be a number", "rank: the midpoint of the new neighbours' ranks");
      comment.rank = rank;
    }
    comment.updatedAt = new Date().toISOString();
    this.save(comment);
    return comment;
  }

  private async launch(): Promise<Browser | null> {
    try {
      const { chromium } = await import("playwright");
      return await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
    } catch (error) {
      process.stderr.write(`comment screenshots need Playwright and its Chromium (bunx playwright install chromium): ${(error as Error).message.split("\n")[0]}\n`);
      return null;
    }
  }

  /** Picture a message after it has been saved and answered, then save the pictures into the message and announce it. */
  private pictureLater(comment: BoardComment, index: number): void {
    const message = comment.thread[index]!;
    this.picturing.add(message);
    void this.picture(comment, message, index).then(() => {
      this.picturing.delete(message);
      comment.updatedAt = new Date().toISOString();
      this.save(comment);
      this.shotTaken(comment, message);
    });
  }

  /** The browser's own pictures of the message when it sends them in time, else the region and the user's view rendered here. */
  private async picture(comment: BoardComment, message: CommentMessage, index: number): Promise<void> {
    const folder = this.dir(comment.id);
    const viewName = `view-${index}.png`;
    const shotName = `shot-${index}.png`;
    if (message.where) {
      const key = `${comment.id}/${index}`;
      const sent = await new Promise<Pictures>((done) => {
        const timer = setTimeout(() => done({ failed: `no picture came from the browser within ${BROWSER_PICTURES_WAIT / 1000} s` }), BROWSER_PICTURES_WAIT);
        this.awaited.set(key, (pictures) => {
          clearTimeout(timer);
          done(pictures);
        });
      });
      this.awaited.delete(key);
      if ("view" in sent) {
        writeAtomic(join(folder, viewName), Buffer.from(sent.view.slice(PNG.length), "base64"));
        if (sent.region) writeAtomic(join(folder, shotName), Buffer.from(sent.region.slice(PNG.length), "base64"));
        message.capture = "browser";
        message.view = viewName;
        message.shot = sent.region ? shotName : viewName;
        return;
      }
      message.captureNote = sent.failed;
    }
    const shot = await this.shot(comment.page, comment.region, join(folder, shotName));
    const where = message.where;
    if (where) {
      const [, , width, height] = where.canvas;
      const shown: Region = [-where.camera.x, -where.camera.y, width / where.camera.z, height / where.camera.z];
      const size = { width, height, density: Math.min(PICTURE_DENSITY_MAX, where.devicePixelRatio) };
      if (await this.shot(where.page ?? comment.page, shown, join(folder, viewName), size)) message.view = viewName;
    }
    if (shot) message.shot = shotName;
    message.capture = "server";
  }

  /** The browser's pictures of message `index` of comment `id`: data URLs of PNGs, or `failed` with the reason; refused when that message waits for none. */
  pictures(id: string, index: number, body: Record<string, unknown>): { taken: true } {
    const take = this.awaited.get(`${id}/${index}`);
    if (!take) throw new Refused(`message ${index} of comment ${id} waits for no pictures`, "pictures are sent once, right after the message");
    if (typeof body.failed === "string") return (take({ failed: body.failed }), { taken: true });
    const region = body.region === null || body.region === undefined ? null : body.region;
    if (typeof body.view !== "string" || !body.view.startsWith(PNG) || (region !== null && (typeof region !== "string" || !region.startsWith(PNG))))
      throw new Refused("pictures are PNG data URLs: {view, region}", '{"view": "data:image/png;base64,...", "region": null}');
    take({ view: body.view, region });
    return { taken: true };
  }

  /** A screenshot of a region of a page (the whole page when none is given) into `file`, by default fitted to about 1600 x 1200; `size` gives the window (CSS pixels) and its density instead, so a region of that window's shape is shown at the zoom the window had. False when none could be taken. */
  async shot(pageId: string, region: Region | null, file: string, size?: { width: number; height: number; density: number }): Promise<boolean> {
    this.browser ??= this.launch();
    const browser = await this.browser;
    if (!browser) return false;
    const box = region ?? this.pageBounds(pageId);
    if (!box) return false;
    const [x, y, w, h] = box;
    const scale = Math.min(2, 1600 / w, 1200 / h);
    const viewport = size ? { width: Math.round(size.width), height: Math.round(size.height) } : { width: Math.ceil(w * scale), height: Math.ceil(h * scale) };
    const page = await browser.newPage({ viewport, deviceScaleFactor: size?.density ?? 1 });
    try {
      await page.goto(`${this.base()}/?shot=${encodeURIComponent(pageId)}&region=${x},${y},${w},${h}`, { waitUntil: "load" });
      await page.waitForFunction(() => (window as unknown as { __CANVAE_READY__?: boolean }).__CANVAE_READY__ === true, null, { timeout: 30_000 });
      await framesReady(page);
      await page.screenshot({ path: file });
      return true;
    } catch (error) {
      process.stderr.write(`no screenshot of ${pageId}: ${(error as Error).message.split("\n")[0]}\n`);
      return false;
    } finally {
      await page.close();
    }
  }

  /** A PNG of one HTML frame loaded alone at `width` x `height`, with the bound variables posted in as the board does, taken once `ready` (a CSS selector) matches when one is given; false when none could be taken. */
  async frameShot(url: string, width: number, height: number, file: string, values: Record<string, Variable["value"]>, density = 1, ready?: string): Promise<boolean> {
    this.browser ??= this.launch();
    const browser = await this.browser;
    if (!browser) return false;
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: density });
    const temporary = `${file}.${process.pid}.tmp.png`;
    try {
      await page.goto(url, { waitUntil: "load" });
      if (Object.keys(values).length) await page.evaluate((held) => window.postMessage({ board: "variables", values: held }, "*"), values);
      if (ready) await page.waitForSelector(ready, { timeout: 30_000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: temporary, omitBackground: true });
      renameSync(temporary, file);
      return true;
    } catch (error) {
      process.stderr.write(`no poster of ${url}: ${(error as Error).message.split("\n")[0]}\n`);
      return false;
    } finally {
      await page.close();
    }
  }

  /** Load a page headless with measuring on, so every card takes the height of its content, and wait until no height changes; false when no browser started. */
  async settle(pageId: string): Promise<boolean> {
    this.browser ??= this.launch();
    const browser = await this.browser;
    if (!browser) return false;
    const box = this.pageBounds(pageId);
    if (!box) return true;
    const [x, y, w, h] = box;
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const heights = () => this.store.cardsOf(pageId).map((card) => `${card.id}:${card.y}:${card.h}`).join(",");
    try {
      await page.goto(`${this.base()}/?shot=${encodeURIComponent(pageId)}&region=${x},${y},${w},${h}&settle=1`, { waitUntil: "load" });
      await page.waitForFunction(() => (window as unknown as { __CANVAE_READY__?: boolean }).__CANVAE_READY__ === true, null, { timeout: 30_000 });
      await framesReady(page);
      let last = heights();
      for (let quiet = 0, i = 0; quiet < 3 && i < 40; i++) {
        await page.waitForTimeout(500);
        const now = heights();
        quiet = now === last ? quiet + 1 : 0;
        last = now;
      }
      return true;
    } catch (error) {
      process.stderr.write(`could not settle ${pageId}: ${(error as Error).message.split("\n")[0]}\n`);
      return false;
    } finally {
      await page.close();
    }
  }

  /** Every card of a page with a margin around them: what a comment on the whole page shows. */
  private pageBounds(page: string): Region | null {
    const cards = this.store.cardsOf(page);
    if (!cards.length) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const card of cards) {
      left = Math.min(left, card.x);
      top = Math.min(top, card.y);
      right = Math.max(right, card.x + card.w);
      bottom = Math.max(bottom, card.y + card.h);
    }
    return [left - 24, top - 24, right - left + 48, bottom - top + 48];
  }

  async close(): Promise<void> {
    const browser = await this.browser;
    await browser?.close();
  }
}
