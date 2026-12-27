/**
 * The Text tool, checked in Chromium against a throwaway board whose server answers late, as one over ssh does. Run with
 * `bun test/text.ts`; SHOTS=<folder> keeps screenshots. Prints one line per check and exits 1 on any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const LATE = 700;
const main = join(import.meta.dir, "..", "src/cli/main.ts");
const dir = mkdtempSync(join(tmpdir(), "canvae-text-"));
const boardDir = join(dir, "board");
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${ok || detail === "" ? "" : `  (${JSON.stringify(detail)})`}\n`);
};
const canvae = (...args: string[]) => {
  const run = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", cwd: dir });
  if (run.status !== 0) throw new Error(`canvae ${args.join(" ")}: ${run.stderr}${run.stdout}`);
};
const until = async (test: () => boolean | Promise<boolean>, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await test()) return true;
  return test();
};
const cardsDir = join(boardDir, "pages", "main", "cards");
const onDisk = () => readdirSync(cardsDir).filter((id) => existsSync(join(cardsDir, id, "card.json"))).sort();
const card = (id: string) => JSON.parse(readFileSync(join(cardsDir, id, "card.json"), "utf8")) as { text?: string; x: number; y: number; w: number };
const textOf = (id: string) => (existsSync(join(cardsDir, id, "card.json")) ? card(id).text : undefined);

canvae("new", boardDir, "--title", "Text check");
const port = 4900 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [main, "serve", boardDir, "--foreground", "--port", String(port)], { stdio: "ignore", cwd: dir });
const block = (id: string, x: number, y: number, text: string) => ({ id, text, x, y, w: 456, h: 80 });
const plan = { pages: [{ id: "main", title: "Main", cards: [block("a", 12, 0, "Alpha words and **bold words** then more words"), block("b", 12, 200, "Beta"), block("c", 12, 400, "Gamma goes")] }, { id: "other", title: "Other", cards: [] }] };
const { token } = JSON.parse(readFileSync(join(boardDir, "board.json"), "utf8")) as { token: string };
const base = `http://127.0.0.1:${port}/${token}`;
const browser = await chromium.launch();
const errors: string[] = [];

type Win = { __CANVAE_EDITOR__: { setCamera(c: object, o: object): void; getCamera(): { x: number; y: number }; getEditingShapeId(): string | null; pageToScreen(p: object): { x: number; y: number } } };
try {
  if (!(await until(async () => (await fetch(`${base}/api/board/shell`).catch(() => null))?.ok ?? false, 15_000))) throw new Error("the server did not start");
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  canvae("apply", join(dir, "plan.json"), "--board", boardDir);
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "GET") await new Promise((r) => setTimeout(r, LATE));
    await route.continue();
  });
  await page.goto(`${base}/?page=main`);
  await page.locator(".text-words", { hasText: "Alpha" }).waitFor({ timeout: 20_000 });
  await page.evaluate(() => (window as unknown as Win).__CANVAE_EDITOR__.setCamera({ x: 320, y: 100, z: 1 }, { immediate: true }));
  await page.waitForTimeout(500);
  const at = (x: number, y: number) => page.evaluate((p) => (window as unknown as Win).__CANVAE_EDITOR__.pageToScreen(p), { x, y });
  const editing = () => page.evaluate(() => (window as unknown as Win).__CANVAE_EDITOR__.getEditingShapeId());
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `text-${name}.png`) }); };
  const spot = (words: string) => page.evaluate((words) => {
    const walker = document.createTreeWalker(document.querySelector(".board-flow")!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const from = node.data.indexOf(words);
      if (from < 0) continue;
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + words.length);
      const box = range.getBoundingClientRect();
      return { x: box.left + 1, y: box.top + box.height / 2 };
    }
    throw new Error(`no ${words}`);
  }, words);

  await page.keyboard.press("t");
  const more = await spot("more words");
  await page.mouse.move(more.x, more.y);
  check("the Text tool outlines the block a click would open", (await page.locator(".text-target").count()) === 1);
  await shot("hover");
  await page.mouse.click(more.x, more.y);
  check("a click of the Text tool on a block opens that block", (await editing()) === "shape:main__a", await editing());
  await page.keyboard.type("MANY ");
  await page.keyboard.press("Escape");
  check("typing goes in where the click fell", await until(() => textOf("a") === "Alpha words and **bold words** then MANY more words"), textOf("a"));
  check("and no new block is made", onDisk().join() === "a,b,c", onDisk());
  const bold = await spot("bold words");
  await page.mouse.dblclick(bold.x, bold.y);
  await page.keyboard.type("X");
  await page.keyboard.press("Control+Enter");
  check("a double-click puts the caret there too, inside bold words, and Ctrl+Enter finishes", await until(() => textOf("a")?.includes("**Xbold words**") === true) && (await editing()) === null, textOf("a"));

  const empty = await at(700, 100);
  await page.keyboard.press("t");
  await page.mouse.click(empty.x, empty.y);
  await page.keyboard.type("very quick typing");
  check("a new block takes the typing at once, before the server has answered", (await page.locator("textarea.text-edit").inputValue()) === "very quick typing" && !onDisk().includes("text-1"));
  await shot("new");
  await page.waitForTimeout(LATE + 600);
  check("and keeps it when the server's answer and reload arrive", (await page.locator("textarea.text-edit").inputValue()) === "very quick typing" && (await editing()) === "shape:main__text-1");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 9; i++) await page.keyboard.type(`line ${i}\n`);
  const grown = await page.locator("textarea.text-edit").evaluate((n) => ({ seen: n.clientHeight, whole: n.scrollHeight }));
  check("the box grows with the words", grown.seen >= grown.whole && grown.seen > 200, grown);
  await shot("grown");
  await page.keyboard.press("Escape");
  check("the new block is saved", await until(() => textOf("text-1")?.startsWith("very quick typing\nline 0") === true), textOf("text-1"));
  await page.keyboard.press("Control+z");
  check("one undo takes the new block away", await until(() => !onDisk().includes("text-1")), onDisk());
  await page.keyboard.press("Control+Shift+z");
  check("redo brings it back with its words", await until(() => textOf("text-1")?.startsWith("very quick") === true), onDisk());

  const free = await at(700, 600);
  await page.keyboard.press("t");
  await page.mouse.click(free.x, free.y);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3 * LATE);
  check("a new block left empty leaves nothing behind", onDisk().join() === "a,b,c,text-1" && (await page.locator(".text-card").count()) === 4, onDisk());

  await page.keyboard.press("t");
  await page.mouse.move(free.x, free.y);
  await page.mouse.down();
  await page.mouse.move(free.x + 300, free.y + 10, { steps: 8 });
  await shot("drag");
  await page.mouse.up();
  await page.keyboard.type("wide");
  await page.keyboard.press("Escape");
  check("a drag sets the new block's width", (await until(() => textOf("text-3") === "wide")) && Math.abs(card("text-3").w - 300) <= 60, existsSync(join(cardsDir, "text-3")) ? card("text-3") : onDisk());

  const clash = await at(700, 450);
  await page.keyboard.press("t");
  await page.mouse.click(clash.x, clash.y);
  await fetch(`${base}/api/pages/main/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "text-4", text: "By an agent", x: 12, y: 640, w: 456, h: 80 }) });
  await page.keyboard.type("mine too");
  await page.waitForTimeout(LATE + 400);
  await page.keyboard.press("Escape");
  check("when someone else takes the block's id meanwhile, both blocks are kept", (await until(() => textOf("text-5") === "mine too")) && textOf("text-4") === "By an agent", onDisk());
  await page.waitForTimeout(500);
  const beta = await spot("Beta");
  await page.mouse.click(beta.x, beta.y);
  await page.keyboard.press("Enter");
  check("Enter opens the selected block", (await editing()) === "shape:main__b", await editing());
  const field = (await page.locator("textarea.text-edit").boundingBox())!;
  await page.evaluate(() => addEventListener("contextmenu", (e) => ((window as unknown as { menu: boolean }).menu = !e.defaultPrevented)));
  await page.mouse.click(field.x + 20, field.y + 12, { button: "right" });
  check("a right-click in the box keeps the browser's menu and the typing", (await page.evaluate(() => (window as unknown as { menu?: boolean }).menu)) === true && (await editing()) === "shape:main__b");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("Control+Enter");
  check("Ctrl+B makes the selected words bold", await until(() => textOf("b") === "**Beta**"), textOf("b"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Escape");
  check("a block emptied goes away", await until(() => !onDisk().includes("b")), onDisk());
  await page.keyboard.press("Control+z");
  check("and undo brings it back with its words", await until(() => textOf("b") === "**Beta**"), textOf("b"));

  const before = await page.evaluate(() => (window as unknown as Win).__CANVAE_EDITOR__.getCamera().x);
  await page.keyboard.press("t");
  await page.mouse.move(free.x, free.y - 60);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(free.x - 120, free.y - 60, { steps: 6 });
  await page.mouse.up({ button: "right" });
  const after = await page.evaluate(() => (window as unknown as Win).__CANVAE_EDITOR__.getCamera().x);
  check("the right button pans with the Text tool on and makes no block", after < before - 100 && (await editing()) === null, [before, after]);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const gamma = await spot("goes");
  await page.mouse.dblclick(gamma.x, gamma.y);
  await page.keyboard.type("still ");
  await page.locator(".rail-row", { hasText: "Other" }).click();
  check("opening another page while typing saves the words", await until(() => textOf("c") === "Gamma still goes"), textOf("c"));
  check("no page errors", !errors.length, errors);
} catch (error) {
  check("the run finished", false, (error as Error).message.split("\n").slice(0, 5));
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => setTimeout(r, 500));
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    process.stdout.write(`left behind: ${dir}\n`);
  }
}
process.exit(failures ? 1 : 0);
