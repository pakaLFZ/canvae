/**
 * The tools canvae shares with folio and narro, on a fresh board in a temporary folder, in headless Chromium: their order, the
 * bar that stays beside the pointer through a region's drag and rests there, one bar for all strokes, typing without a drag,
 * Space that puts a tool down, and a comment sent without words. Run with `bun test/marks.ts`; exits 1 on any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const CANVAE = fileURLToPath(new URL("../bin/canvae", import.meta.url));
const board = join(mkdtempSync(join(tmpdir(), "canvae-marks-")), "board");
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}\n`);
}

function canvae(...args: string[]): string {
  const run = spawnSync(CANVAE, [...args, "--board", board], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`canvae ${args.join(" ")} failed: ${run.stderr}`);
  return run.stdout;
}

interface Saved {
  id: string;
  region: [number, number, number, number] | null;
  cards: string[];
  thread: { text: string }[];
  createdAt: string;
}

function saved(): Saved[] {
  const folder = join(board, ".canvae", "comments");
  const all: Saved[] = [];
  if (existsSync(folder)) for (const id of readdirSync(folder)) if (existsSync(join(folder, id, "comment.json"))) all.push(JSON.parse(readFileSync(join(folder, id, "comment.json"), "utf8")) as Saved);
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function until<T>(read: () => T | undefined, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error("waited too long");
    await new Promise((done) => setTimeout(done, 60));
  }
}

spawnSync(CANVAE, ["new", board, "--title", "Marks"], { encoding: "utf8" });
const port = 4900 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [fileURLToPath(new URL("../src/cli/main.ts", import.meta.url)), "serve", board, "--foreground", "--port", String(port)], { stdio: "ignore" });
const { token } = JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token: string };
for (let i = 0; i < 100; i++) {
  if (await fetch(`http://localhost:${port}/${token}/`).then((answer) => answer.ok, () => false)) break;
  await new Promise((done) => setTimeout(done, 100));
}
canvae("page", "add", "main", "--title", "Main");
writeFileSync(join(board, "note.html"), "<body>A note to point at</body>");
canvae("card", "add", "note", "--html", join(board, "note.html"), "--x", "0", "--y", "0", "--w", "300", "--h", "120");

process.on("exit", () => server.kill());
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (error) => check("no error on the page", false, error.message));
await page.goto(`http://localhost:${port}/${token}/`);
await page.waitForSelector(".shared-tools");
await page.waitForSelector("[data-card=note]");
await page.waitForTimeout(600);
const bar = page.locator(".composer");
const words = bar.locator("textarea");
const pressed = async () => page.locator(".shared-tools [aria-pressed=true]").getAttribute("aria-label");
const drag = async (from: [number, number], to: [number, number]) => {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
};

const names = await page.locator(".shared-tools button").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
check("the first five tools, then canvae's own", names.join(" ") === "Select Region Pen Box Text Hand Arrow Highlighter Shapes Eraser", names.join(" "));
check("Select is in hand from the start", (await pressed()) === "Select" && (await bar.count()) === 0);

await page.mouse.move(500, 500);
await page.keyboard.press("r");
await page.mouse.move(520, 520);
await page.mouse.down();
let apart = 0;
for (const [x, y] of [[560, 540], [700, 640], [600, 560], [760, 660]] as [number, number][]) {
  await page.mouse.move(x, y);
  const box = (await bar.boundingBox())!;
  const area = (await page.locator(".comment-box.drawing").boundingBox())!;
  apart = Math.max(apart, Math.abs(box.x - x - 16), Math.abs(box.y - y - 14), Math.abs(area.x + area.width - x), Math.abs(area.y + area.height - y));
}
check("the bar and the box's corner stay with the pointer during the drag", apart < 1.6, `${apart.toFixed(2)} px off`);
await page.mouse.up();
await page.mouse.move(900, 300);
const rest = (await bar.boundingBox())!;
check("the bar rests where the pointer let go", Math.abs(rest.x - 776) < 1.6 && Math.abs(rest.y - 674) < 1.6, `${rest.x}, ${rest.y}`);
await page.keyboard.press("Space");
check("Space in the empty bar puts the tool down and saves nothing", (await pressed()) === "Select" && (await bar.count()) === 0 && saved().length === 0);

const card = (await page.locator("[data-card=note]").first().boundingBox())!;
await page.keyboard.press("r");
await page.mouse.move(card.x + 40, card.y + 40);
await page.keyboard.type("Shorter here");
await page.mouse.move(900, 700);
check("letters go into the bar", (await words.inputValue()) === "Shorter here");
await page.keyboard.press("Enter");
const typed = await until(() => saved()[0]);
check("typing without a drag takes the card under the pointer", typed.thread[0]!.text === "Shorter here" && typed.cards.join() === "note", JSON.stringify(typed.cards));
check("the tool stays in hand", (await pressed()) === "Region");
await page.keyboard.press("Space");

await page.keyboard.press("p");
check("the pen has its options", await page.locator("adnotae-options").isVisible());
await drag([500, 300], [620, 310]);
const first = (await bar.boundingBox())!;
check("the bar rests beside the pointer that drew the stroke", Math.abs(first.x - 636) < 1.6 && Math.abs(first.y - 324) < 1.6, `${first.x}, ${first.y}`);
await drag([500, 600], [620, 610]);
const then = (await bar.boundingBox())!;
check("one bar for all strokes, where it was", (await bar.count()) === 1 && Math.abs(first.x - then.x) < 1 && Math.abs(first.y - then.y) < 1);
await page.locator("adnotae-options .an-send").click();
const drawn = await until(() => saved()[1]);
check("two strokes go as one comment without words", drawn.thread[0]!.text === "" && drawn.region![3] > 250, JSON.stringify(drawn.region));
check("they stay on the board", (await page.locator(".drawing-layer [data-stroke]").count()) === 2);
check("the bar is gone, the pen stays", (await bar.count()) === 0 && (await pressed()) === "Pen");
await page.mouse.move(800, 500);
await page.keyboard.type("Like this");
check("typing with the pen opens the bar at the pointer", (await words.inputValue()) === "Like this");
await page.keyboard.press("Escape");
check("Esc puts the tool down", (await pressed()) === "Select" && (await bar.count()) === 0);

await page.locator(".shared-tools [aria-label=Box]").click();
await drag([500, 400], [660, 480]);
const boxed = (await bar.boundingBox())!;
check("and beside the pointer that drew a box", Math.abs(boxed.x - 676) < 1.6 && Math.abs(boxed.y - 494) < 1.6, `${boxed.x}, ${boxed.y}`);
await page.keyboard.press("Escape");

const news = page.locator(".panel-toggle .news");
check("no dot while no agent has answered", (await news.count()) === 0);
const { id } = saved().find((each) => each.thread[0]!.text === "Shorter here")!;
canvae("comment", "reply", id, "--text", "Shortened");
await news.waitFor({ timeout: 8000 });
check("an agent's answer puts a dot on the panel button, without a number", (await news.textContent()) === "");
if (!(await page.locator(".side-panel").isVisible())) await page.locator(".panel-toggle").click();
check("the open panel keeps it until the answer is opened", await news.isVisible());
await page.locator(".thread", { hasText: "Shorter here" }).locator(".thread-press").click();
await news.waitFor({ state: "detached", timeout: 3000 });
await page.reload();
await page.waitForSelector(".shared-tools");
await page.waitForTimeout(500);
check("opened, it goes, and stays away after a reload", (await news.count()) === 0);

if (process.env.CANVAE_SHOTS) {
  await page.keyboard.press("p");
  await drag([520, 420], [680, 436]);
  await page.keyboard.type("Say this with a verb");
  if (!(await page.locator(".side-panel").isVisible())) await page.locator(".panel-toggle").click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${process.env.CANVAE_SHOTS}/canvae-browser.png` });
}
await browser.close();
server.kill();
process.exit(failures ? 1 : 0);
