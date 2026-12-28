/**
 * Fixed numbers, whole-section drags, page dots and the Windows app's top row and panels, checked in Chromium against a
 * throwaway board, with the app's injected scripts and a stand-in for its window calls. Run with `bun test/desktop.ts` on
 * any system; SHOTS=<folder> keeps screenshots. Prints one line per check and exits 1 on any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

const root = join(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "canvae-desktop-"));
const boardDir = join(dir, "board");
const shots = process.env.SHOTS;
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}\n`);
};
const canvae = (...args: string[]) => {
  const run = spawnSync(process.execPath, [join(root, "src/cli/main.ts"), ...args], { encoding: "utf8", cwd: dir });
  if (run.status !== 0) throw new Error(`canvae ${args.join(" ")}: ${run.stderr}${run.stdout}`);
  return run.stdout;
};
const until = async (test: () => boolean | Promise<boolean>, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await test()) return true;
  return test();
};
const cardOnDisk = (id: string) => JSON.parse(readFileSync(join(boardDir, "pages", "main", "cards", id, "card.json"), "utf8")) as { x: number; y: number };

canvae("new", boardDir, "--title", "Desktop check");
const port = 4700 + Math.floor(Math.random() * 200);
const server = spawn(process.execPath, [join(root, "src/cli/main.ts"), "serve", boardDir, "--foreground", "--port", String(port)], { stdio: "ignore", cwd: dir });
const text = (id: string, x: number, y: number) => ({ id, text: id, x, y, w: 336, h: 80, fixed: true });
const plan = { pages: [{ id: "main", title: "Main", cards: [
  { id: "one", section: true, title: "One", x: 12, y: 0, w: 696, h: 320 },
  { id: "inner", section: true, title: "Inner", x: 372, y: 80, w: 336, h: 200 },
  { id: "two", section: true, title: "Two", x: 12, y: 400, w: 696, h: 240 },
  text("a", 12, 80), text("b", 372, 160), text("c", 12, 480), text("d", 372, 480), text("loose", 972, 80),
  { id: "fig-a", embed: "https://example.com/a", x: 972, y: 240, w: 336, h: 80, fixed: true },
  { id: "fig-b", embed: "https://example.com/b", x: 972, y: 400, w: 336, h: 80, fixed: true },
] }, { id: "second", title: "Second", cards: [{ id: "three", section: true, title: "Three", x: 12, y: 0, w: 696, h: 320 }] }] };
const { token } = JSON.parse(readFileSync(join(boardDir, "board.json"), "utf8")) as { token: string };
const base = `http://127.0.0.1:${port}/${token}`;
const browser = await chromium.launch();
const errors: string[] = [];

type Win = { __CANVAE_EDITOR__: { getShape(id: string): { x: number; y: number } | undefined; setCamera(c: object, o: object): void } };
const shapes = (page: Page, ids: string[]) => page.evaluate((ids) => ids.map((id) => {
  const s = (window as unknown as Win).__CANVAE_EDITOR__.getShape(`shape:main__${id}`)!;
  const box = document.querySelector(`[data-shape-id="shape:main__${id}"]`)!.getBoundingClientRect();
  return { x: s.x, y: s.y, left: box.left, top: box.top };
}), ids);
const titles = (page: Page) => page.locator(".section-title").allTextContents().then((all) => all.sort().join(","));
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };

const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

/** What is wrong with where the buttons on the screen lie: every pair that overlaps, and every button something else covers in part. One wholly behind a panel is not on the screen, and the cards pass under the panels. Runs in the page. */
function crowding(): string[] {
  const faults: string[] = [];
  const name = (node: Element) => node.getAttribute("aria-label") ?? node.textContent ?? "";
  const shown: { node: Element; box: DOMRect }[] = [];
  for (const node of document.querySelectorAll("button, a[href]")) {
    const box = node.getBoundingClientRect();
    const onScreen = box.width > 1 && box.height > 1 && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight;
    if (!onScreen || node.closest(".board-canvas") || !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
    const covers: (Element | null)[] = [];
    for (const [px, py] of [[x, y], [box.left + 2, y], [box.right - 2, y], [x, box.top + 2], [x, box.bottom - 2]] as const) {
      const hit = document.elementFromPoint(px, py);
      covers.push(hit && (node.contains(hit) || hit.contains(node)) ? null : (hit ?? document.body));
    }
    if (covers.every((cover) => cover && !cover.closest("button, a[href]"))) continue;
    if (covers.some((cover) => cover)) faults.push(`${name(node)} is partly covered`);
    shown.push({ node, box });
  }
  for (const [i, a] of shown.entries()) for (const b of shown.slice(i + 1)) {
    if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
    const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
    const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
    if (across > 0.5 && down > 0.5) faults.push(`${name(a.node)} on ${name(b.node)}`);
  }
  return faults;
}

async function open(size: { width: number; height: number }, desktop: boolean, agent = WINDOWS): Promise<Page> {
  const context = await browser.newContext({ viewport: size, ...(desktop ? { userAgent: agent } : {}) });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  if (desktop) {
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: "main" } }, invoke: async (cmd: string) => (cmd === "device_states" ? { chosen: "local", devices: [] } : cmd === "devices_get" ? { devices: [], chosen: "local" } : false) };
    });
    for (const file of ["desktop-style", "desktop", "titlebar", "fold", "top-row", "panels"]) await page.addInitScript({ path: join(root, "desktop/inject", `${file}.js`) });
  }
  await page.goto(`${base}/?page=main`);
  await page.locator('[data-shape-id="shape:main__a"]').waitFor({ timeout: 20_000 });
  await page.waitForTimeout(700);
  return page;
}

/** Drag from a point of a card by (dx, dy); `midway` runs before the button is let go. */
async function drag(page: Page, id: string, at: { x: number; y: number }, dx: number, dy: number, midway: () => Promise<void>): Promise<void> {
  const box = (await page.locator(`[data-shape-id="shape:main__${id}"]`).boundingBox())!;
  const from = { x: box.x + at.x, y: box.y + at.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 });
  await page.waitForTimeout(80);
  await midway();
  await page.mouse.up();
}

try {
  if (!(await until(async () => (await fetch(`${base}/api/board/shell`).catch(() => null))?.ok ?? false, 15_000))) throw new Error("the server did not start");
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  canvae("apply", join(dir, "plan.json"), "--board", boardDir);
  const token2 = (extra: Record<string, unknown>) => fetch(`http://127.0.0.1:${port}/api/boards/${token}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(extra) });
  await token2({ figureNumbers: true });

  const page = await open({ width: 1400, height: 900 }, false);
  check("sections are numbered by place at first", (await titles(page)) === "1.1Inner,1.One,2.Two", await titles(page));
  check("in the browser the tools are in the top row too", (await page.locator(".toolbar").boundingBox())!.y < 10);

  const carried = ["one", "inner", "a", "b"];
  const before = await shapes(page, [...carried, "c"]);
  let apart = "";
  await drag(page, "one", { x: 500, y: 12 }, 0, 420, async () => {
    const now = await shapes(page, [...carried, "c"]);
    const moved = now.map((s, i) => [Math.round(s.left - before[i]!.left), Math.round(s.top - before[i]!.top)].join());
    apart = moved.join(" ");
    check("while a section is dragged, every card and section in it moves with it", new Set(moved.slice(0, 4)).size === 1 && moved[0] !== "0,0" && moved[4] === "0,0", apart);
    await shot(page, "drag-midway");
  });
  const start = before[0]!;
  await until(() => cardOnDisk("one").y !== start.y && cardOnDisk("b").y !== before[3]!.y);
  await page.waitForTimeout(500);
  const rest = await shapes(page, carried);
  check("after the drop the cards on the board stand where they were saved", carried.every((id, i) => rest[i]!.x === cardOnDisk(id).x && rest[i]!.y === cardOnDisk(id).y), JSON.stringify(rest.map((s) => [s.x, s.y])));
  check("a section dragged below another keeps its number, and so do the rest", (await titles(page)) === "1.1Inner,1.One,2.Two", await titles(page));
  check("the outline prints the same numbers", canvae("outline", "--board", boardDir).includes('"1. One"'));
  await page.mouse.click(1300, 700);
  await page.keyboard.press("Control+z");
  check("one undo brings the section and its cards back", await until(() => carried.every((id, i) => cardOnDisk(id).x === before[i]!.x && cardOnDisk(id).y === before[i]!.y)));
  await page.waitForTimeout(400);
  check("undo leaves the cards lying where the section was dropped", cardOnDisk("c").y === 480 && cardOnDisk("d").y === 480, `${cardOnDisk("c").y} ${cardOnDisk("d").y}`);
  await page.keyboard.press("Control+Shift+z");
  check("redo moves the section and its cards again, and no other card", (await until(() => carried.every((id, i) => cardOnDisk(id).y === rest[i]!.y))) && cardOnDisk("c").y === 480);
  await page.keyboard.press("Control+z");
  await until(() => carried.every((id, i) => cardOnDisk(id).y === before[i]!.y));
  await page.waitForTimeout(400);

  await fetch(`${base}/api/pages/main/cards/two`, { method: "DELETE" });
  canvae("section", "add", "late", "--title", "Late", "--x", "12", "--y", "800", "--w", "456", "--h", "160", "--page", "main", "--board", boardDir);
  check("a new section takes the next free number, not a deleted one", await until(async () => (await titles(page)) === "1.1Inner,1.One,4.Late"), await titles(page));
  const figures = () => (JSON.parse(readFileSync(join(boardDir, "numbers.json"), "utf8")) as { figures: Record<string, number> }).figures;
  await fetch(`${base}/api/pages/main/cards/fig-b`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ y: 0, x: 1332, from: "test" }) });
  await fetch(`${base}/api/board/shell`);
  check("a figure moved above another keeps its number", figures()["main/fig-a"] === 1 && figures()["main/fig-b"] === 2, JSON.stringify(figures()));

  check("page dots are off by default", await (async () => {
    await page.getByRole("button", { name: "Hide pages" }).click();
    await page.waitForTimeout(300);
    return (await page.locator(".dock-page").count()) === 0;
  })());
  await page.getByRole("button", { name: "Show comments" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Show page dots while the left panel is closed").check();
  check("the settings switch brings the page dots back", (await page.locator(".dock-page").count()) === 2);
  await page.getByRole("button", { name: "Renumber" }).click();
  check("Renumber numbers afresh by place", await until(async () => (await titles(page)) === "1.1Inner,1.One,2.Late"), await titles(page));
  check("Renumber covers figures too", await until(() => figures()["main/fig-b"] === 1), JSON.stringify(figures()));
  await page.mouse.click(700, 750);
  await page.keyboard.press("Control+z");
  check("undo gives the old numbers back", await until(async () => (await titles(page)) === "1.1Inner,1.One,4.Late"), await titles(page));
  await page.close();

  for (const width of [720, 900, 1400]) {
    const app = await open({ width, height: 640 }, true);
    const row = async () => app.evaluate(() => {
      const out: { name: string; left: number; right: number; top: number; bottom: number }[] = [];
      for (const node of document.querySelectorAll(".cvt-nav, .cvt-btn, .rail-toggle, .panel-copy, .panel-lock, .panel-settings > button, .panel-toggle, .cvr-more, .toolbar > .icon-button, .toolbar .zoom button")) {
        const box = node.getBoundingClientRect();
        if (box.width) out.push({ name: node.getAttribute("aria-label") ?? "", left: box.left, right: box.right, top: box.top, bottom: box.bottom });
      }
      return out.sort((a, b) => a.left - b.left);
    });
    const fits = (items: Awaited<ReturnType<typeof row>>) => items.every((item, i) => item.top >= 0 && item.bottom <= 40 && (i === 0 || item.left >= items[i - 1]!.right - 0.5));
    let items = await row();
    const names = items.map((i) => i.name).join(" | ");
    check(`at ${width} px every control is in the top row and none overlap`, fits(items), names);
    check(`at ${width} px Copy follows the left toggle and never folds, and Read only stands after it`, items[4]?.name === "Copy page reference" && items[5]?.name === "Read only" && names.includes(" | Settings"), names);
    check(`at ${width} px the row has no Delete button`, !names.includes("Delete"));
    check(`at ${width} px the left toggle is at the left and the right toggle beside the window buttons`, items[3]?.name.endsWith("pages") === true && items[items.length - 4]?.name.endsWith("comments") === true, names);
    await shot(app, `row-${width}`);
    await app.locator(".panel-settings > button").click();
    const sheet = (await app.locator(".settings-popover").boundingBox())!;
    check(`at ${width} px Settings opens on the screen under the row`, sheet.y >= 40 && sheet.x >= 0 && sheet.x + sheet.width <= width && sheet.y + sheet.height <= 640, JSON.stringify(sheet));
    await shot(app, `settings-${width}`);
    await app.locator(".panel-settings > button").click();
    const middle = async (selector: string) => { const b = (await app.locator(selector).boundingBox())!; return b.y + b.height / 2; };
    const line = [await middle(".rail-title"), await middle('.rail [aria-label="New page"]'), await middle('.rail [aria-label="New folder"]')];
    check(`at ${width} px New page and New folder share the board title's line, and Copy is gone`, Math.max(...line) - Math.min(...line) < 2 && !(await app.locator('.rail [aria-label="Copy board id"]').isVisible()), line.join(" "));
    await app.locator(".panel-toggle").click();
    await app.waitForTimeout(300);
    items = await row();
    check(`at ${width} px the row still fits with the right panel open`, fits(items) && items.some((i) => i.name === "Read only"), items.map((i) => i.name).join(" | "));
    const panel = (await app.locator(".side-panel").boundingBox())!;
    check(`at ${width} px the right panel is flush with the window's edges`, Math.round(panel.x + panel.width) === width && Math.round(panel.y) === 40 && Math.round(panel.y + panel.height) === 640, JSON.stringify(panel));
    {
      const rail = (await app.locator(".rail").boundingBox())!;
      check(`at ${width} px the left panel is flush with the window's edges`, rail.x === 0 && Math.round(rail.y) === 40 && Math.round(rail.y + rail.height) === 640 && rail.width < 300, JSON.stringify(rail));
    }
    await shot(app, `panels-${width}`);
    await app.locator(".panel-toggle").click();
    if (await app.locator(".cvr-more").isVisible()) {
      await app.locator(".cvr-more").click();
      check(`at ${width} px "..." holds the folded controls`, (await app.locator(".cvr-menu button").count()) > 0, (await app.locator(".cvr-menu button").allTextContents()).join(" | "));
      await shot(app, `more-${width}`);
      await app.keyboard.press("Escape");
    }
    await app.locator('.toolbar button[aria-label="Pen"]').click();
    await app.waitForTimeout(450);
    const options = (await app.locator(".toolbar adnotae-options").boundingBox())!;
    const between = await app.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return { left: parseFloat(root.getPropertyValue("--rail-w")) || 0, right: innerWidth - (parseFloat(root.getPropertyValue("--panel-w")) || 0) };
    });
    check(`at ${width} px the drawing options are a second row between the panels`, Math.round(options.x) === Math.round(between.left) && Math.round(options.y) === 40 && Math.round(options.x + options.width) === Math.round(between.right), JSON.stringify({ options, between }));
    await shot(app, `draw-${width}`);
    await app.close();
  }

  for (const kind of ["windows", "mac", "browser"] as const) {
    for (const width of [640, 720, 760, 800, 840, 880, 1000, 1440]) {
      const app = await open({ width, height: 640 }, kind !== "browser", kind === "mac" ? MAC : WINDOWS);
      const faults: string[] = [];
      const look = async (what: string) => {
        await app.waitForTimeout(350);
        for (const fault of await app.evaluate(crowding)) faults.push(`${what}: ${fault}`);
        await shot(app, `${kind}-${width}-${what.replaceAll(" ", "-")}`);
      };
      const press = (selector: string) => app.locator(selector).evaluate((node) => (node as HTMLElement).click());
      await look("left panel open");
      const hand = app.locator('.toolbar [aria-label="Hand"]');
      if (!(await hand.isVisible())) {
        await app.locator(".cvr-more").click();
        await app.getByRole("menuitemcheckbox", { name: "Hand" }).click();
        check(`${kind} at ${width} px a folded tool works from "..." and shows there`, (await hand.getAttribute("aria-pressed")) === "true" && await app.locator(".cvr-more[data-chosen]").isVisible() && !(await app.locator(".cvr-menu").count()));
        await press('.toolbar [aria-label="Select"]');
      }
      const gone: string[] = [];
      for (const name of ["Select", "Text", "Region", "Pen"]) if (!(await app.locator(`.shared-tools > [aria-label="${name}"]`).isVisible())) gone.push(name);
      check(`${kind} at ${width} px every tool but Hand stays`, !gone.length, gone.join());
      await press(".panel-toggle");
      await look("both panels open");
      await press(".rail-toggle");
      await look("right panel open");
      await press(".panel-toggle");
      await look("no panel open");
      check(`${kind} at ${width} px no button lies on another or under a panel's edge`, !faults.length, faults.slice(0, 6).join("; "));
      await app.close();
    }
  }
  {
    const app = await open({ width: 1440, height: 640 }, true);
    const whole = await app.locator(".cvr-more").isVisible();
    await app.setViewportSize({ width: 720, height: 640 });
    await app.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const narrow = [await app.locator(".cvr-more").isVisible(), (await app.evaluate(crowding)).length];
    await app.setViewportSize({ width: 1440, height: 640 });
    await app.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    check("the row follows the window's width at once, both ways", !whole && narrow[0] === true && narrow[1] === 0 && !(await app.locator(".cvr-more").isVisible()), narrow.join(" "));
    await app.close();
  }

  const mac = await (await browser.newContext({ viewport: { width: 1200, height: 700 }, userAgent: MAC })).newPage();
  mac.on("pageerror", (error) => errors.push(String(error)));
  await mac.addInitScript(() => {
    const own = window as unknown as { full: boolean; __TAURI_INTERNALS__: object };
    own.full = sessionStorage.getItem("full") === "yes";
    own.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: "main" } }, invoke: async (cmd: string) => (cmd === "plugin:window|is_fullscreen" ? own.full : cmd === "device_states" || cmd === "devices_get" ? { chosen: "local", devices: [] } : false) };
  });
  for (const file of ["desktop-style", "desktop", "titlebar", "fold", "top-row", "panels"]) await mac.addInitScript({ path: join(root, "desktop/inject", `${file}.js`) });
  await mac.goto(`${base}/?page=main`);
  await mac.locator(".toolbar").waitFor({ timeout: 20_000 });
  const lefts = () => mac.evaluate(() => [".cvt-nav", ".rail-toggle", ".panel-copy", ".shared-tools", ".panel-toggle"].map((each) => Math.round(document.querySelector(each)!.getBoundingClientRect().left)));
  const settled = (first: number) => until(async () => (await lefts())[0] === first);
  const setFull = (full: boolean) => mac.evaluate((full) => { (window as unknown as { full: boolean }).full = full; }, full);
  check("in a Mac window the row keeps 82 px for the traffic lights", await settled(82), (await lefts()).join(" "));
  const small = await lefts();
  await setFull(true);
  await mac.evaluate(() => dispatchEvent(new Event("resize")));
  const filled = await settled(8);
  await mac.waitForTimeout(100);
  const large = await lefts();
  check("in full screen the left group moves to the edge, and nothing else moves", filled && small.slice(0, 3).every((left, i) => left - large[i]! === 74) && small.slice(3).every((left, i) => left === large[i + 3]), `${small.join(" ")} -> ${large.join(" ")}`);
  await mac.evaluate(() => dispatchEvent(new Event("resize")));
  await mac.waitForTimeout(150);
  await setFull(false);
  check("leaving full screen gives the place back, though no resize comes after the window has shrunk", await settled(82), (await lefts()).join(" "));
  await mac.evaluate(() => sessionStorage.setItem("full", "yes"));
  await mac.reload();
  await mac.locator(".toolbar").waitFor({ timeout: 20_000 });
  check("a window that starts in full screen has its row at the edge", await settled(8), (await lefts()).join(" "));
  await shot(mac, "mac-full");
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("the run finished", false, (error as Error).message.split("\n").slice(0, 6).join(" | "));
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => setTimeout(r, 500));
  try {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  } catch {
    process.stdout.write(`left behind: ${dir}\n`);
  }
}
process.exit(failures ? 1 : 0);
