/**
 * Opening a board shows its cards: a page too large for the smallest zoom opens at its top and not beside its cards; and
 * while the server still renders the cards' pictures, or someone keeps editing faster than the page loads, other pages
 * open and changes show without leaving the board. Run with `bun test/open.ts`; one line per check, exit 1 on any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { fitCamera } from "../web/src/fit";

/** How long (ms) each card's page takes before its picture may be taken, and how soon the board must answer all the same. */
const DRAWS_FOR = 6000;
const SOON = 2500;
const main = join(import.meta.dir, "..", "src/cli/main.ts");
const dir = mkdtempSync(join(tmpdir(), "canvae-open-"));
const board = join(dir, "board");
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${detail === "" ? "" : `  (${JSON.stringify(detail)})`}\n`);
};
const canvae = (...args: string[]) => {
  const run = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", cwd: dir });
  if (run.status !== 0) throw new Error(`canvae ${args.join(" ")}: ${run.stderr}${run.stdout}`);
};
/** The part of the window a page point shows at, in shares of the free part of the board (0 to 1 is on screen). */
const strip = { minX: 12, minY: 0, midX: 480, midY: 11584, w: 936, h: 23168 };
for (const [w, h] of [[720, 440], [1248, 760], [2400, 1400]] as const) {
  const { x, y, z } = fitCamera(strip as never, { w, h }, 264, 0);
  const [left, right, top] = [(strip.minX + x) * z, (strip.minX + strip.w + x) * z, (strip.minY + y) * z];
  check(`a strip 23168 tall opens at its top in a board ${w} x ${h}, whole across`, left >= 264 && right <= w && top >= 0 && top < 100 && z >= 0.3, { left, right, top, z });
}
canvae("new", board, "--title", "Open check");
const port = 4600 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [main, "serve", board, "--foreground", "--port", String(port)], { stdio: "ignore", cwd: dir });
const { token } = JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token: string };
const base = `http://127.0.0.1:${port}/${token}`;
writeFileSync(join(dir, "slow.html"), `<!doctype html><meta name="canvae-ready" content=".done"><body>drawing<script>setTimeout(() => { document.body.className = "done"; document.body.textContent = "drawn"; }, ${DRAWS_FOR});</script>`);
const cards: object[] = [{ id: "words", text: "before", x: 12, y: 0, w: 336, h: 40 }];
for (let i = 0; i < 16; i++) cards.push({ id: `v${i}`, html: "slow.html", title: `v${i}`, x: 12 + (i % 4) * 360, y: 80 + Math.floor(i / 4) * 160, w: 336, h: 136, fixed: true });
writeFileSync(join(dir, "plan.json"), JSON.stringify({ pages: [{ id: "tall", title: "Tall", cards: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, text: `tall ${i}.`, x: 12, y: i * 600, w: 936, h: 560, fixed: true })) }, { id: "one", title: "One", cards }, { id: "two", title: "Two", cards: [{ id: "there", text: "the second page", x: 12, y: 0, w: 336, h: 40 }] }] }));
const browser = await chromium.launch();
try {
  for (let i = 0; i < 60 && !(await fetch(`${base}/api/board/shell`).catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 200));
  canvae("apply", join(dir, "plan.json"), "--board", board);
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const timed = async (act: () => Promise<unknown>, words: string) => {
    const from = Date.now();
    await act();
    const seen = await page.locator(".text-words", { hasText: words }).waitFor({ timeout: 20_000 }).then(() => true, () => false);
    return seen ? Date.now() - from : Infinity;
  };
  const opened = await timed(() => page.goto(`${base}/?page=one`), "before");
  check("the board opens while its pictures are still to be made", opened < 2 * SOON, opened);
  await page.setViewportSize({ width: 720, height: 480 });
  const inView = async (words: string) => {
    await page.locator(".text-words", { hasText: words }).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(600);
    const at = (await page.locator(".text-words", { hasText: words }).boundingBox())!;
    return at.x > 240 && at.x < 720 && at.y >= 0 && at.y < 480;
  };
  const other = await browser.newPage({ viewport: { width: 720, height: 480 } });
  await other.goto(`${base}/`);
  await other.locator(".text-words", { hasText: "tall 0." }).waitFor({ timeout: 10_000 });
  await other.waitForTimeout(500);
  const first = (await other.locator(".text-words", { hasText: "tall 0." }).boundingBox())!;
  check("a board whose first page is very tall opens on its first card, in a small window", first.x > 240 && first.x < 720 && first.y >= 0 && first.y < 480, first);
  await other.close();
  await fetch(`${base}/api/pages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "blank", title: "Blank" }) });
  const blank = await browser.newPage({ viewport: { width: 720, height: 480 } });
  await blank.goto(`${base}/?page=blank`);
  await blank.locator(".rail-row", { hasText: "Blank" }).waitFor({ timeout: 10_000 });
  await blank.waitForTimeout(800);
  await fetch(`${base}/api/pages/blank/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "first", text: "first words", x: 12, y: 0, w: 336, h: 40 }) });
  const words = blank.locator(".text-words", { hasText: "first words" });
  await words.waitFor({ timeout: 10_000 });
  await blank.waitForTimeout(400);
  const seenAt = (await words.boundingBox())!;
  check("an open, empty page shows the first card that comes from elsewhere, clear of the left panel", seenAt.x > 240 && seenAt.x < 720 && seenAt.y > 40 && seenAt.y < 480, seenAt);
  await blank.close();
  await page.locator(".rail-row", { hasText: "Tall" }).click();
  check("so does the page opened from the list", await inView("tall 0."));
  await page.locator(".rail-row", { hasText: "One" }).click();
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.waitForTimeout(400);
  const changed = await timed(async () => void (await fetch(`${base}/api/pages/one/cards/words`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "after" }) })), "after");
  check("a change made elsewhere shows without leaving the board", changed < SOON, changed);
  await page.route("**/api/board/pages/one", async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue().catch(() => undefined); });
  let edits = 0;
  // A new card, unlike a change to one, makes every open board fetch its page again.
  const write = () => void fetch(`${base}/api/pages/one/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: `e${++edits}`, text: `edit ${edits}.`, x: 1452, y: edits * 48, w: 336, h: 40, fixed: true }) });
  const editor = setInterval(write, 300);
  const seen = await page.locator(".text-words", { hasText: /edit \d+/ }).first().waitFor({ timeout: 6000 }).then(() => edits, () => 0);
  clearInterval(editor);
  check("changes show while someone keeps editing faster than the page loads", seen > 0, seen);
  const last = await page.locator(".text-words", { hasText: `edit ${edits}.` }).waitFor({ timeout: 6000 }).then(() => true, () => false);
  check("and the last of them shows in the end", last, edits);
  await page.unroute("**/api/board/pages/one");
  const turned = await timed(() => page.locator(".rail-row", { hasText: "Two" }).click(), "the second page");
  check("another page opens at once", turned < SOON, turned);
  await page.locator(".rail-row", { hasText: "One" }).click();
  const drawn = () => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>("img.card-poster")].filter((img) => img.complete && img.naturalWidth > 0).length);
  let shown = 0;
  for (const end = Date.now() + 75_000; Date.now() < end && shown < 16; await new Promise((r) => setTimeout(r, 500))) shown = await drawn();
  check("every card gets its picture once it is made", shown === 16, shown);
} catch (error) {
  check("the run finished", false, (error as Error).message.split("\n").slice(0, 4));
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => setTimeout(r, 500));
  try { rmSync(dir, { recursive: true, force: true }); } catch { process.stdout.write(`left behind: ${dir}\n`); }
}
process.exit(failures ? 1 : 0);
