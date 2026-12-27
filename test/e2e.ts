/**
 * The end-to-end check: a fresh board in a temporary folder, built only through the CLI, then driven in headless
 * Chromium. Run with `bun test/e2e.ts`; it prints one line per check and exits 1 on any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { get } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Locator } from "playwright";
import { commentViewChecks } from "./commentview";

const CANVAE = fileURLToPath(new URL("../bin/canvae", import.meta.url));
const PYTHON = process.env.CANVAE_PYTHON ?? "python3";
const dir = mkdtempSync(join(tmpdir(), "canvae-e2e-"));
const board = join(dir, "board");
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}\n`);
}

async function until(test: () => boolean, ms = 8000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return test();
}

/** An element's box once the board has stopped moving to its opening view. */
async function standing(element: Locator) {
  let box = (await element.boundingBox())!;
  for (let still = 0; still < 5; ) {
    await new Promise((r) => setTimeout(r, 100));
    const now = (await element.boundingBox())!;
    still = now.x === box.x && now.y === box.y ? still + 1 : 0;
    box = now;
  }
  return box;
}

function canvae(...args: string[]): string {
  const run = spawnSync(CANVAE, [...args, "--board", board], { encoding: "utf8", env: { ...process.env, CANVAE_PYTHON: PYTHON } });
  if (run.status !== 0) throw new Error(`canvae ${args.join(" ")} failed: ${run.stderr}`);
  return run.stdout;
}

writeFileSync(
  join(dir, "table.py"),
  `import json, sys\nv = json.load(sys.stdin)["variables"]["n"]\nprint(json.dumps({"table": {"columns": ["n", "square"], "rows": [[v, v * v]]}}))\n`,
);
writeFileSync(
  join(dir, "svg.py"),
  `import json, os, sys\nr = json.load(sys.stdin)\nv = r["variables"]["n"]\nopen(os.path.join(r["out_dir"], "dot.svg"), "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><circle cx="{10 + v * 9}" cy="50" r="8"/></svg>')\nprint(json.dumps({"image": "dot.svg"}))\n`,
);
writeFileSync(
  join(dir, "live.py"),
  `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "live.html"), "w").write('<body><b id="v">none</b><script>addEventListener("message", e => { if (e.data && e.data.board === "variables") document.getElementById("v").textContent = e.data.values.n })</script></body>')\nprint(json.dumps({"html": "live.html"}))\n`,
);
writeFileSync(
  join(dir, "chart.py"),
  `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["board_dir"], "chart-runs.txt"), "a").write("run\\n")\nxs = list(range(21))\nprint(json.dumps({"chart": {"kind": "line", "x": {"label": "image", "data": xs}, "y": {"label": "energy"}, "series": [{"label": "band", "data": [x * x / 10 for x in xs]}], "lines": [{"x": {"$var": "n"}}]}}))\n`,
);
writeFileSync(join(dir, "long.py"), `import json\nprint(json.dumps({"table": {"columns": ["i", "square"], "rows": [[i, i * i] for i in range(80)]}}))\n`);
writeFileSync(
  join(dir, "drag.py"),
  `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "drag.html"), "w").write('<body style="margin:0;height:100vh"><b id="moves">0</b><script>let n = 0; addEventListener("pointermove", e => { if (e.buttons) document.getElementById("moves").textContent = ++n })</script></body>')\nprint(json.dumps({"html": "drag.html"}))\n`,
);
writeFileSync(join(dir, "tall.py"), `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "t.html"), "w").write('<body style="margin:8px">' + "".join(f"<p>line {i}</p>" for i in range(20)) + '</body>')\nprint(json.dumps({"html": "t.html"}))\n`);
writeFileSync(
  join(dir, "covered.py"),
  `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "live.html"), "w").write('<body style="margin:0;background:#c00"><b id="alive">alive</b></body>')\nopen(os.path.join(r["out_dir"], "cover.svg"), "w").write('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#00c"/></svg>')\nprint(json.dumps({"html": "live.html", "cover": "cover.svg"}))\n`,
);
writeFileSync(join(dir, "broken.py"), `import sys\nsys.exit("this card is broken on purpose")\n`);

const runStatus = spawnSync(CANVAE, ["new", board, "--title", "E2E"], { encoding: "utf8" });
check("canvae new makes a board", runStatus.status === 0, runStatus.stderr);
const madeBoard = JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { grid?: { columns: number } };
check("a new board is on the page grid", madeBoard.grid?.columns === 12, JSON.stringify(madeBoard.grid));
// The checks below were written for free placement; this board drops its grid to keep them, and the grid has its own board further down.
delete madeBoard.grid;
writeFileSync(join(board, "board.json"), JSON.stringify(madeBoard, null, 2));
canvae("serve");
const port = (JSON.parse(readFileSync(join(board, ".canvae", "server.json"), "utf8")) as { port: number; pid: number }).port;
const origin = `http://127.0.0.1:${port}`;
const token = (JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token: string }).token;
const base = `${origin}/${token}`;
canvae("page", "add", "main", "--title", "Main");
canvae("var", "add", "n", "--number", "0,20,1", "--value", "0", "--x", "0", "--y", "360", "--w", "600", "--h", "64");
canvae("card", "add", "table", "--script", join(dir, "table.py"), "--x", "0", "--y", "0", "--w", "300", "--h", "140", "--depends", "n");
canvae("card", "add", "dot", "--script", join(dir, "svg.py"), "--x", "340", "--y", "0", "--w", "260", "--h", "160", "--depends", "n");
canvae("card", "add", "live", "--script", join(dir, "live.py"), "--x", "0", "--y", "200", "--w", "300", "--h", "120", "--bind", "n");
canvae("card", "add", "chart", "--title", "Chart", "--script", join(dir, "chart.py"), "--x", "640", "--y", "0", "--w", "420", "--h", "300");
canvae("card", "add", "long", "--title", "Long table", "--script", join(dir, "long.py"), "--x", "1100", "--y", "0", "--w", "300", "--h", "260", "--fixed");
canvae("card", "add", "drag", "--title", "Drag", "--script", join(dir, "drag.py"), "--x", "1100", "--y", "300", "--w", "300", "--h", "200");
canvae("card", "add", "broken", "--script", join(dir, "broken.py"), "--x", "340", "--y", "560", "--w", "260", "--h", "120");
writeFileSync(
  join(dir, "viewer.py"),
  `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "viewer.html"), "w").write('<body style="margin:0;height:100vh"><div id="host" style="width:100%;height:100%"></div><b id="wheel">0</b> <b id="right">0</b><script>let w = 0, r = 0; const c = document.createElement("canvas"); c.width = 300; c.height = 170; c.style.cssText = "width:100%;height:100%;display:block"; document.getElementById("host").attachShadow({ mode: "open" }).append(c); c.addEventListener("wheel", e => { e.preventDefault(); document.getElementById("wheel").textContent = ++w }, { passive: false }); c.addEventListener("pointermove", e => { if (e.buttons === 2) document.getElementById("right").textContent = ++r }); c.addEventListener("contextmenu", e => e.preventDefault())</script></body>')\nprint(json.dumps({"html": "viewer.html"}))\n`,
);


const refused = spawnSync(CANVAE, ["var", "set", "n", "99", "--board", board], { encoding: "utf8" });
check("an out-of-range value is refused by name", refused.status === 2 && refused.stderr.includes("runs from 0 to 20"), refused.stderr.trim());

const watcher = spawn(CANVAE, ["watch", "--once", "--board", board], { stdio: ["ignore", "pipe", "pipe"] });
let watched = "";
watcher.stdout.on("data", (chunk: Buffer) => (watched += chunk.toString()));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
// No page warms all its cards by default; the checks below of posters, sleep and measuring also say so explicitly for their pages.
const coolPages = (token: string, pages: string[]) => {
  const off: Record<string, boolean> = {};
  for (const id of pages) off[id] = false;
  return `localStorage.setItem("canvae.warm.${token}", ${JSON.stringify(JSON.stringify(off))})`;
};
const errors: string[] = [];
page.on("pageerror", (error) => errors.push(String(error)));
try {
  await page.goto(`${base}/`);
  await page.locator("[data-card=table] .card-table td").first().waitFor({ timeout: 20_000 });
  check("cards render their outputs", (await page.locator("[data-card=table] .card-table td").first().textContent()) === "0");
  await page.locator(".card-error").waitFor({ timeout: 20_000 });
  check("a failing card shows its error", ((await page.locator(".card-error").textContent()) ?? "").includes("broken on purpose"));

  check("var add puts its control on the canvas as a card", existsSync(join(board, "pages", "main", "cards", "control-n", "card.json")));
  await page.locator(".card-chart svg").first().waitFor({ timeout: 20_000 });
  const lineAt = () => page.evaluate(() => {
    const root = document.querySelector('.chart-reference');
    const mark = root?.querySelector("line, path, polyline");
    return mark ? (mark.getAttribute("x1") ?? mark.getAttribute("d")) : null;
  });
  const lineBefore = await lineAt();
  check("a chart card draws its series in the browser", (await page.locator(".card-chart svg path").count()) > 0 && lineBefore !== null, String(lineBefore));
  const runsBefore = readFileSync(join(board, "chart-runs.txt"), "utf8").split("\n").length;
  const dotBefore = await page.locator(".card-image").getAttribute("src");
  const slider = page.locator("input[type=range]");
  await slider.focus();
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector("[data-card=table] .card-table td")?.textContent === "7", null, { timeout: 20_000 });
  check("a depends card reruns when the slider moves", true);
  await page.waitForFunction((before) => document.querySelector(".card-image")?.getAttribute("src") !== before, dotBefore, { timeout: 20_000 });
  check("an image card shows its new output", true);
  const lineAfter = await lineAt();
  check("the chart's reference line follows the slider", lineAfter !== null && lineAfter !== lineBefore, `${lineBefore} -> ${lineAfter}`);
  const runsAfter = readFileSync(join(board, "chart-runs.txt"), "utf8").split("\n").length;
  check("the chart script did not run again", runsAfter === runsBefore, `${runsBefore - 1} -> ${runsAfter - 1} runs`);
  const live = await page.frameLocator("[data-card=live] iframe").locator("#v").textContent();
  check("a bind card receives the value without a rerun", live === "7", `got ${live}`);
  check("every HTML card of a page is live by default", (await page.locator("[data-card=live] iframe").count()) === 1 && (await page.locator("[data-card=drag] iframe").count()) === 1);

  const title = page.locator("[data-card=table] .card-title");
  const box = (await title.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + box.height / 2 + 60, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const moved = JSON.parse(readFileSync(join(board, "pages", "main", "cards", "table", "card.json"), "utf8")) as { x: number; y: number };
  check("dragging a card writes its position to card.json", moved.x > 20 && moved.y > 20, `x ${moved.x}, y ${moved.y}`);

  const cameraNow = () => page.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { getCamera(): { x: number; y: number; z: number } } }).__CANVAE_EDITOR__.getCamera());
  await page.locator("[data-card=long] .card-title").waitFor({ timeout: 20_000 });
  const longBody = (await page.locator("[data-card=long] .card-table-wrap").boundingBox())!;
  await page.mouse.move(longBody.x + longBody.width / 2, longBody.y + longBody.height / 2);
  const camBefore = await cameraNow();
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
  const camAfter = await cameraNow();
  const scrolledBefore = await page.locator("[data-card=long] .card-table-wrap").evaluate((el) => el.scrollTop);
  check("a two-finger scroll over a card moves the canvas, not the card", camAfter.y !== camBefore.y && scrolledBefore === 0, `camera y ${camBefore.y} -> ${camAfter.y}, scrollTop ${scrolledBefore}`);
  const longNow = (await page.locator("[data-card=long] .card-table-wrap").boundingBox())!;
  await page.mouse.click(longNow.x + longNow.width / 2, longNow.y + 40);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
  const scrolled = await page.locator("[data-card=long] .card-table-wrap").evaluate((el) => el.scrollTop);
  check("after a click into the card, the scroll is the card's", scrolled > 0 && (await page.locator("[data-card=long].active").count()) === 1, `scrollTop ${scrolled}`);
  await page.keyboard.press("Escape");
  const dragFrame = page.frameLocator("[data-card=drag] iframe");
  await dragFrame.locator("#moves").waitFor({ timeout: 20_000 });
  const dragBox = (await page.locator("[data-card=drag] iframe").boundingBox())!;
  await page.mouse.move(dragBox.x + 60, dragBox.y + 80);
  await page.mouse.down();
  await page.mouse.move(dragBox.x + 160, dragBox.y + 120, { steps: 10 });
  await page.mouse.up();
  const moves = Number(await dragFrame.locator("#moves").textContent());
  check("dragging inside an HTML card reaches the page in it", moves >= 5, `${moves} pointer moves with a button down`);
  const dragTitle = (await page.locator("[data-card=drag] .card-title").boundingBox())!;
  await page.mouse.click(dragTitle.x + 30, dragTitle.y + dragTitle.height / 2);
  await page.mouse.move(dragBox.x + 60, dragBox.y + 80);
  await page.mouse.down();
  await page.mouse.move(dragBox.x + 160, dragBox.y + 120, { steps: 10 });
  await page.mouse.up();
  const selectedMoves = Number(await dragFrame.locator("#moves").textContent()) - moves;
  check("dragging inside a selected HTML card still reaches the page in it", selectedMoves >= 5, `${selectedMoves} pointer moves with a button down`);
  await page.getByRole("button", { name: "Fit all cards" }).click();
  await page.waitForTimeout(400);

  const camera = () => page.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { getCamera(): { x: number; y: number; z: number } } }).__CANVAE_EDITOR__.getCamera());
  const zoomBefore = (await camera()).z;
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(400);
  check("the zoom-in button zooms", (await camera()).z > zoomBefore, `${zoomBefore} -> ${(await camera()).z}`);
  const imageBox = (await page.locator(".card-image").boundingBox())!;
  await page.mouse.move(imageBox.x + imageBox.width / 2, imageBox.y + imageBox.height / 2);
  const panBefore = await camera();
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(300);
  const panAfter = await camera();
  check("a two-finger scroll over a card pans the canvas", panAfter.y !== panBefore.y && panAfter.z === panBefore.z, `y ${panBefore.y} -> ${panAfter.y}`);
  await page.getByRole("button", { name: "Fit all cards" }).click();
  await page.waitForTimeout(400);
  const frameBefore = await camera();
  const dragNow = (await page.locator("[data-card=drag] iframe").boundingBox())!;
  await page.mouse.move(dragNow.x + dragNow.width / 2, dragNow.y + dragNow.height / 2);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(300);
  const frameAfter = await camera();
  check("a scroll over an HTML card's frame moves the canvas", frameAfter.y !== frameBefore.y, `${JSON.stringify(frameBefore)} -> ${JSON.stringify(frameAfter)}`);
  check("the browser page never scrolls", (await page.evaluate(() => scrollY + scrollX)) === 0);
  const pinchFrom = (await camera()).z;
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await page.waitForTimeout(300);
  check("a pinch (ctrl + wheel) zooms the canvas", (await camera()).z > pinchFrom, `${pinchFrom} -> ${(await camera()).z}`);
  const cameraBeforeViewer = await camera();
  canvae("card", "add", "viewer", "--title", "Viewer", "--script", join(dir, "viewer.py"), "--x", "1100", "--y", "760", "--w", "300", "--h", "200", "--fixed");
  await page.locator("[data-card=viewer]").waitFor({ timeout: 20_000 });
  await page.evaluate(() => void (window as unknown as { __CANVAE_EDITOR__: { centerOnPoint(p: { x: number; y: number }, o: object): void } }).__CANVAE_EDITOR__.centerOnPoint({ x: 1250, y: 860 }, { immediate: true }));
  await page.waitForTimeout(400);
  const viewerFrame = page.frameLocator("[data-card=viewer] iframe");
  const viewerBox = (await page.locator("[data-card=viewer] .card-body").boundingBox())!;
  await page.mouse.move(viewerBox.x + viewerBox.width / 2, viewerBox.y + viewerBox.height / 2);
  await viewerFrame.locator("#wheel").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(400);
  const viewerCamera = await camera();
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(300);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(300);
  check("a scroll over a smart card's drawing is the card's, and the board stays", (await camera()).y === viewerCamera.y && Number(await viewerFrame.locator("#wheel").textContent()) >= 2, `camera y ${viewerCamera.y} -> ${(await camera()).y}, card wheels ${await viewerFrame.locator("#wheel").textContent()}`);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(viewerBox.x + viewerBox.width / 2 + 60, viewerBox.y + viewerBox.height / 2 + 30, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await page.waitForTimeout(300);
  check("a right-button drag over a smart card's drawing (a canvas in a shadow root, as cavitas draws) is the card's, and the board stays", (await camera()).x === viewerCamera.x && Number(await viewerFrame.locator("#right").textContent()) >= 4, `camera x ${viewerCamera.x} -> ${(await camera()).x}, card moves ${await viewerFrame.locator("#right").textContent()}`);
  const panelWasOpen = (await page.locator(".panel-toggle[aria-expanded=true]").count()) === 1;
  if (!panelWasOpen) await page.locator(".panel-toggle").click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Smart cards keep the right-button drag" }).uncheck();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const releasedFrom = await camera();
  await page.mouse.move(viewerBox.x + viewerBox.width / 2, viewerBox.y + viewerBox.height / 2);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(viewerBox.x + viewerBox.width / 2 + 60, viewerBox.y + viewerBox.height / 2 + 30, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await page.waitForTimeout(300);
  check("with the right-button drag released in the settings, it pans the board over a smart card", (await camera()).x !== releasedFrom.x, `camera x ${releasedFrom.x} -> ${(await camera()).x}`);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Smart cards keep the right-button drag" }).check();
  await page.keyboard.press("Escape");
  if (!panelWasOpen) await page.locator(".panel-toggle").click();
  canvae("card", "rm", "viewer");
  await page.evaluate((c) => void (window as unknown as { __CANVAE_EDITOR__: { setCamera(c: object, o: object): void } }).__CANVAE_EDITOR__.setCamera(c, { immediate: true }), { x: cameraBeforeViewer.x, y: cameraBeforeViewer.y, z: cameraBeforeViewer.z });
  await page.waitForTimeout(400);
  const pageZoomHeld = (selector: string) =>
    page.evaluate((s) => {
      const target = document.querySelector(s);
      if (!target) return `no ${s}`;
      return target.dispatchEvent(new WheelEvent("wheel", { deltaY: -60, ctrlKey: true, bubbles: true, cancelable: true })) ? "reached the browser" : "held";
    }, selector);
  const frameZoomHeld = () =>
    page.frameLocator("[data-card=drag] iframe").locator("body").evaluate((body) => (body.dispatchEvent(new WheelEvent("wheel", { deltaY: -60, ctrlKey: true, bubbles: true, cancelable: true })) ? "reached the browser" : "held"));
  const heldBefore = [await pageZoomHeld(".board-canvas"), await pageZoomHeld(".rail"), await pageZoomHeld(".side-panel"), await frameZoomHeld()];
  const longCard = (await page.locator("[data-card=long] .card-body").boundingBox())!;
  await page.mouse.click(longCard.x + 20, longCard.y + 20);
  const heldActiveBody = await pageZoomHeld("[data-card=long] .card-body td");
  await page.keyboard.press("Escape");
  const dragAgain = (await page.locator("[data-card=drag] iframe").boundingBox())!;
  await page.mouse.click(dragAgain.x + 20, dragAgain.y + 20);
  const heldActiveFrame = await frameZoomHeld();
  await page.keyboard.press("Escape");
  const zoomHeld = [...heldBefore, heldActiveBody, heldActiveFrame];
  const dragActive = (await page.locator("[data-card=drag] iframe").boundingBox())!;
  await page.mouse.click(dragActive.x + 20, dragActive.y + 20);
  const activeZoomFrom = (await camera()).z;
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await page.waitForTimeout(300);
  check("ctrl + wheel over a clicked-into HTML card that does not use the wheel zooms the board", (await camera()).z > activeZoomFrom, `${activeZoomFrom} -> ${(await camera()).z}`);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(dragActive.x + 80, dragActive.y + 60, { steps: 6 });
  await page.mouse.up({ button: "right" });
  const releasedAt = await camera();
  await page.mouse.move(dragActive.x + 160, dragActive.y + 120, { steps: 6 });
  await page.waitForTimeout(200);
  const afterRelease = await camera();
  check("after a right-button drag over a card is released, the board no longer follows the pointer", afterRelease.x === releasedAt.x && afterRelease.y === releasedAt.y, `${JSON.stringify(releasedAt)} -> ${JSON.stringify(afterRelease)}`);
  await page.keyboard.press("Escape");
  check("ctrl + wheel never zooms the browser page: canvas, rail, panel, a frame, an active card, an active frame", zoomHeld.every((h) => h === "held"), zoomHeld.join(", "));
  await page.getByRole("button", { name: "Fit all cards" }).click();
  await page.waitForTimeout(400);

  const zoomNow = (await cameraNow()).z;
  const brokenTitle0 = (await page.locator("[data-card=broken] .card-title").boundingBox())!;
  const startX = brokenTitle0.x + 30, startY = brokenTitle0.y + brokenTitle0.height / 2;
  const targetDx = (640 + 3 - 340) * zoomNow;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(startX + (targetDx * i) / 40, startY);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(250);
  await page.mouse.move(startX + targetDx + 0.5, startY);
  await page.waitForTimeout(250);
  await page.mouse.up();
  await page.waitForTimeout(800);
  const snapped = JSON.parse(readFileSync(join(board, "pages", "main", "cards", "broken", "card.json"), "utf8")) as { x: number };
  check("a dragged card snaps its left edge to another card's", snapped.x === 640, `x ${snapped.x} (aimed at 643, the chart's left edge is 640)`);

  await page.keyboard.press("t");
  const free = (await page.locator(".text-capture").boundingBox())!;
  const empty = await page.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { pageToScreen(p: { x: number; y: number }): { x: number; y: number } } }).__CANVAE_EDITOR__.pageToScreen({ x: 20, y: 470 }));
  await page.mouse.click(empty.x, empty.y);
  await page.waitForFunction(() => document.activeElement?.classList.contains("text-edit"), null, { timeout: 10_000 });
  await page.keyboard.type("Notes on the band");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  const textCard = JSON.parse(readFileSync(join(board, "pages", "main", "cards", "text-1", "card.json"), "utf8")) as { text?: string };
  check("the Text tool places a block and typing saves it", textCard.text === "Notes on the band", JSON.stringify(textCard.text));
  const words = (await page.locator(".text-words", { hasText: "Notes on the band" }).boundingBox())!;
  await page.mouse.dblclick(words.x + 30, words.y + 12);
  await page.waitForFunction(() => document.activeElement?.classList.contains("text-edit"), null, { timeout: 10_000 });
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await page.keyboard.type(", image 7");
  await page.mouse.click(free.x + free.width / 2, free.y + 8);
  await page.waitForTimeout(800);
  const edited = JSON.parse(readFileSync(join(board, "pages", "main", "cards", "text-1", "card.json"), "utf8")) as { text?: string };
  check("double-clicking a text block edits it", edited.text === "Notes on the band, image 7", JSON.stringify(edited.text));

  const brokenTitle = (await page.locator("[data-card=broken] .card-title").boundingBox())!;
  await page.mouse.click(brokenTitle.x + 30, brokenTitle.y + brokenTitle.height / 2);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => ![...document.querySelectorAll(".card-title")].some((t) => t.textContent?.includes("broken")), null, { timeout: 10_000 });
  check("Delete removes the selected card from the board", !existsSync(join(board, "pages", "main", "cards", "broken")));

  await page.getByRole("button", { name: "Hide pages" }).click();
  await page.waitForTimeout(400);
  check("the pages panel collapses", !(await page.locator(".rail").isVisible()));
  await page.getByRole("button", { name: "Show pages" }).click();
  await page.waitForTimeout(400);

  // Cavitas's pane opens in one frame — its own filmstrip (cavitas-open-2..4.png) shows frames 2–4 identical, and
  // Panel.tsx says "nothing here is transitioned". The pane floats over the full-bleed canvas, so an instant flip
  // cannot move the camera; the transition-duration is read off the stylesheet, not guessed.
  const panelMotion = await page.evaluate(() => {
    const read = (sel: string) => {
      const el = document.querySelector(sel);
      const style = el ? getComputedStyle(el) : null;
      return style ? { duration: style.transitionDuration } : null;
    };
    return { rail: read(".rail"), panel: read(".side-panel") };
  });
  check("the pages panel opens instantly, as cavitas's does", (panelMotion.rail?.duration ?? "").trim() === "0s", JSON.stringify(panelMotion.rail));
  check("the comments panel opens instantly, as cavitas's does", (panelMotion.panel?.duration ?? "").trim() === "0s", JSON.stringify(panelMotion.panel));

  // No native grey tooltips anywhere: nothing carries a DOM title attribute.
  const titled = await page.evaluate(() => [...document.querySelectorAll("[title]")].map((el) => el.outerHTML.slice(0, 160)));
  check("no element has a title attribute", titled.length === 0, titled.join(" | "));

  // Copy page reference puts a sentence naming the canvae board and page, with its <token>/<page> link, on the clipboard.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const mainRow = page.locator(".rail-row-wrap", { hasText: "Main" });
  await mainRow.hover();
  await mainRow.getByRole("button", { name: "Copy page reference" }).click();
  const clipped = await page.evaluate(() => navigator.clipboard.readText());
  check("Copy page reference puts a short line with the board id and page id on the clipboard", clipped.startsWith(`canvae page ${token}/main: "Main"`) && clipped.includes(`canvae outline --board ${token} --page main`) && clipped.length < 160, clipped);

  // The home button goes to the workspace home, and the board is reached again after.
  await page.getByRole("button", { name: "Back to the workspace home" }).click();
  await page.locator(".home").waitFor({ timeout: 10_000 });
  check("the home button goes to the workspace home", new URL(page.url()).pathname === "/", page.url());
  await page.goto(`${base}/`);
  await page.locator("[data-card=table] .card-table td").first().waitFor({ timeout: 20_000 });

  await page.getByRole("button", { name: "New page" }).click();
  await page.locator(".rail-input").fill("Second");
  await page.keyboard.press("Enter");
  await page.locator(".rail-row", { hasText: "Second" }).waitFor({ timeout: 10_000 });
  check("a page added in the panel is on the board", JSON.parse(readFileSync(join(board, "board.json"), "utf8")).pages.includes("second"));
  await page.locator(".rail-row", { hasText: "Main" }).click();
  await page.waitForTimeout(300);

  await page.getByRole("button", { name: "Show comments" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Region", exact: true }).click();
  const tableTitle = (await page.locator("[data-card=table] .card-title").boundingBox())!;
  await page.mouse.click(tableTitle.x + 60, tableTitle.y + 40);
  await page.locator(".composer textarea").fill("is this right?");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const sentAt = Date.now();
  await page.waitForFunction(() => document.querySelector(".composer.following") && !document.querySelector(".comment-box.drawing"), null, { timeout: 30_000 });
  const shownAfter = await page.waitForFunction(() => [...document.querySelectorAll(".thread")].some((t) => t.textContent?.includes("is this right?")), null, { timeout: 30_000 }).then(() => Date.now() - sentAt);
  check("a sent comment shows in the panel at once, before its screenshot", shownAfter < 500, `${shownAfter} ms`);
  await page.keyboard.press("Escape");
  check("the bar goes on with the pointer after a comment, and Esc puts Region down", (await page.locator(".composer").count()) === 0);
  await page.waitForTimeout(800);
  const listed = (await (await fetch(`${base}/api/comments`)).json()) as { id: string; cards: string[]; region: number[]; thread: { shot?: string }[] }[];
  const tableCard = JSON.parse(readFileSync(join(board, "pages", "main", "cards", "table", "card.json"), "utf8")) as { x: number; y: number; w: number; h: number };
  check("Enter pressed twice sends the comment once", listed.length === 1, `${listed.length} comments`);
  check("a single click with the comment tool takes the whole card", JSON.stringify(listed[0]?.region) === JSON.stringify([tableCard.x, tableCard.y, tableCard.w, tableCard.h]) && listed[0]?.cards.join() === "table", `${JSON.stringify(listed[0]?.region)} ${listed[0]?.cards}`);
  let shotLanded = !!listed[0]?.thread[0]?.shot;
  for (let i = 0; i < 60 && !shotLanded; i++) {
    await page.waitForTimeout(500);
    const again = (await (await fetch(`${base}/api/comments`)).json()) as { thread: { shot?: string }[] }[];
    shotLanded = !!again[0]?.thread[0]?.shot;
  }
  check("the comment has a screenshot, taken after the send was answered", shotLanded);
  check("a sent comment draws no box until it is opened", (await page.locator(".comment-box").count()) === 0);
  await page.locator(".thread-press").first().click();
  await page.waitForTimeout(300);
  check("opening the comment in the panel draws its box", (await page.locator(".comment-box").count()) === 1);
  for (let i = 0; i < 50 && !watched; i++) await new Promise((r) => setTimeout(r, 100));
  check("canvae watch prints the user's comment", watched.includes("is this right?"));

  await page.getByRole("tab", { name: "Board" }).click();
  await page.waitForTimeout(400);
  // No subtitles and no count indicators in the panels: no count badge on a tab or queue, no "N replies", and no
  // section header or tab whose text carries a number.
  const counts = await page.evaluate(() => {
    const badges = document.querySelectorAll(".count, .column-count, .thread-more").length;
    const heads = [...document.querySelectorAll(".column-head, .panel-tabs .pill, .rail-label")].map((el) => el.textContent ?? "").filter((t) => /\d/.test(t));
    return { badges, heads };
  });
  check("no section header or tab carries a count", counts.badges === 0 && counts.heads.length === 0, JSON.stringify(counts));
  const task = (await page.locator(".task").first().boundingBox())!;
  const held = (await page.locator("section.column[aria-label='Held']").boundingBox())!;
  await page.mouse.move(task.x + 30, task.y + 15);
  await page.mouse.down();
  await page.mouse.move(task.x + 40, task.y + 30, { steps: 4 });
  await page.mouse.move(held.x + 40, held.y + 20, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  const afterDrag = (await (await fetch(`${base}/api/comments`)).json()) as { status: string }[];
  check("dragging a task to Held parks it", afterDrag[0]?.status === "held", afterDrag[0]?.status);
  const queue = (await (await fetch(`${base}/api/queue`)).json()) as unknown[];
  check("a held comment leaves the agents' queue", queue.length === 0, `${queue.length} in queue`);

  await page.locator("section.column[aria-label='Done'] .column-head").click();
  await page.waitForTimeout(200);
  check("a board column collapses from its header", (await page.locator("section.column[aria-label='Done'] .column-head").getAttribute("aria-expanded")) === "false");
  await page.getByRole("tab", { name: "Comments" }).click();
  await page.getByLabel("Comment on this page").fill("the whole page looks off");
  await page.locator(".comments-foot .comment-send").click();
  await page.waitForFunction(() => [...document.querySelectorAll(".thread")].some((t) => t.textContent?.includes("the whole page looks off")), null, { timeout: 30_000 });
  let pageWide: { region: unknown; thread: { text: string; shot?: string }[] } | undefined;
  for (let i = 0; i < 60 && !pageWide?.thread[0]?.shot; i++) {
    if (i) await page.waitForTimeout(500);
    pageWide = ((await (await fetch(`${base}/api/comments`)).json()) as { region: unknown; thread: { text: string; shot?: string }[] }[]).find((c) => c.thread[0]?.text === "the whole page looks off");
  }
  check("the send button sends a comment on the whole page", !!pageWide && pageWide.region === null, JSON.stringify(pageWide?.region));
  check("a whole-page comment has a screenshot of the page", !!pageWide?.thread[0]?.shot);
  await page.locator(".thread-press", { hasText: "the whole page looks off" }).click();
  await page.getByLabel("Reply").fill("and the chart axis");
  await page.getByLabel("Reply").press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".message")].some((m) => m.textContent?.includes("and the chart axis")), null, { timeout: 30_000 });
  check("the shared input sends a reply", true);
  await commentViewChecks({ browser, origin, token, board, dir, canvae, check, bin: CANVAE, errors });

  writeFileSync(join(board, "references.bib"), "@article{smith2020, title={A band}, author={Smith, Jane}, year={2020}, journal={J. Tests}}\n");
  canvae("text", "add", "notes", "--page", "main", "--text", "# Notes\n- one [@smith2020, p. 2]\n  - nested $E_\\mathrm{a}$\n\nSee [the table](main/table).", "--x", "0", "--y", "900", "--w", "400");
  canvae("card", "add", "tall", "--page", "main", "--script", join(dir, "tall.py"), "--x", "1500", "--y", "0", "--w", "300", "--h", "100");
  canvae("text", "add", "under", "--page", "main", "--text", "under the tall card", "--below", "tall");
  canvae("card", "add", "pop", "--page", "main", "--title", "Popout", "--script", join(dir, "tall.py"), "--collapsed", "--x", "1500", "--y", "-200", "--w", "300");
  canvae("button", "add", "go", "--page", "main", "--label", "Go to the table", "--link", "main/table", "--x", "1850", "--y", "0");
  await page.waitForFunction(() => document.querySelector(".cite")?.textContent === "(Smith, 2020, p. 2)", null, { timeout: 20_000 }).catch(() => undefined);
  check("a citation shows its author and year, the page and its reference", (await page.locator(".cite").first().textContent()) === "(Smith, 2020, p. 2)" && ((await page.locator("ol.references").first().textContent()) ?? "").includes("A band"), (await page.locator(".cite").first().textContent()) ?? "");
  check("Markdown renders nested lists and math", (await page.locator(".markdown li li").count()) === 1 && (await page.locator(".markdown .katex").count()) >= 1);
  const tallCard = () => JSON.parse(readFileSync(join(board, "pages", "main", "cards", "tall", "card.json"), "utf8")) as { h: number; y: number };
  const underCard = () => JSON.parse(readFileSync(join(board, "pages", "main", "cards", "under", "card.json"), "utf8")) as { y: number };
  await page.getByRole("button", { name: "Fit all cards" }).click();
  for (let i = 0; i < 80 && tallCard().h < 300; i++) await page.waitForTimeout(250);
  check("a card takes the height of its content", tallCard().h > 300, `h ${tallCard().h}`);
  check("the card below it moves down to keep its gap", underCard().y === tallCard().y + tallCard().h + 24, `under y ${underCard().y}, tall bottom ${tallCard().y + tallCard().h}`);
  writeFileSync(join(dir, "shown.py"), "def square(n):\n    return n * n\n");
  canvae("code", "add", "listing", "--page", "main", "--file", join(dir, "shown.py"), "--x", "2700", "--y", "0", "--w", "420");
  const cameraBeforeCode = await page.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { getCamera(): { x: number; y: number; z: number } } }).__CANVAE_EDITOR__.getCamera());
  await page.evaluate(() => void (window as unknown as { __CANVAE_EDITOR__: { centerOnPoint(p: { x: number; y: number }, o: object): void } }).__CANVAE_EDITOR__.centerOnPoint({ x: 2900, y: 60 }, { immediate: true }));
  const codeShown = await page.locator(".code-card .hljs-keyword").first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check("a code card shows its file highlighted, under the file's name", codeShown && (await page.locator(".code-card .code-caption").first().textContent()) === "shown.py" && ((await page.locator(".code-card code").first().textContent()) ?? "").includes("def square"), (await page.locator(".code-card").first().textContent().catch(() => "none")) ?? "");
  const codeGrew = await until(() => (JSON.parse(readFileSync(join(board, "pages", "main", "cards", "listing", "card.json"), "utf8")) as { h: number }).h > 60, 8000);
  check("a code card takes the height of its code", codeGrew, String((JSON.parse(readFileSync(join(board, "pages", "main", "cards", "listing", "card.json"), "utf8")) as { h: number }).h));
  await page.waitForTimeout(400);
  const codeBox = (await page.locator(".code-card pre").first().boundingBox())!;
  const firstWord = (await page.locator(".code-card .hljs-keyword").first().boundingBox())!;
  await page.mouse.click(codeBox.x + codeBox.width - 10, firstWord.y + firstWord.height / 2);
  const pickedByMargin = await page.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { getSelectedShapeIds(): string[] } }).__CANVAE_EDITOR__.getSelectedShapeIds());
  check("a click on a code card beside its text selects the card", pickedByMargin.length === 1 && pickedByMargin[0]!.endsWith("listing"), JSON.stringify(pickedByMargin));
  await page.mouse.move(firstWord.x + 1, firstWord.y + firstWord.height / 2);
  await page.mouse.down();
  await page.mouse.move(codeBox.x + codeBox.width - 10, codeBox.y + codeBox.height - 8, { steps: 8 });
  await page.mouse.up();
  const selectedCode = await page.evaluate(() => getSelection()?.toString() ?? "");
  check("a drag over a code card selects its text, and the card stays put", selectedCode.includes("square") && /"x": 2700/.test(readFileSync(join(board, "pages", "main", "cards", "listing", "card.json"), "utf8")), JSON.stringify(selectedCode));
  writeFileSync(join(dir, "shown.py"), "def cube(n):\n    return n * n * n\n");
  check("a code card follows its file", await page.waitForFunction(() => document.querySelector(".code-card code")?.textContent?.includes("def cube"), null, { timeout: 10_000 }).then(() => true, () => false));
  check("outline names a code card", /listing\s+code/.test(canvae("outline")));
  canvae("card", "rm", "listing", "--page", "main");
  await page.evaluate((c) => void (window as unknown as { __CANVAE_EDITOR__: { setCamera(c: object, o: object): void } }).__CANVAE_EDITOR__.setCamera(c, { immediate: true }), { x: cameraBeforeCode.x, y: cameraBeforeCode.y, z: cameraBeforeCode.z });
  await page.waitForTimeout(300);
  const popTitle = (await page.locator("[data-card=pop] .card-title").boundingBox())!;
  await page.mouse.click(popTitle.x + 30, popTitle.y + popTitle.height / 2);
  await page.locator("[data-card=pop] .popout iframe").waitFor({ timeout: 10_000 });
  check("a collapsed card opens its output over the board on a click", true);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Escape closes it", (await page.locator("[data-card=pop] .popout").count()) === 0);
  canvae("card", "add", "covered", "--page", "main", "--title", "Covered", "--script", join(dir, "covered.py"), "--x", "1500", "--y", "-700", "--w", "300", "--h", "240", "--fixed");
  await page.evaluate(() => void (window as unknown as { __CANVAE_EDITOR__: { centerOnPoint(p: { x: number; y: number }, o: object): void } }).__CANVAE_EDITOR__.centerOnPoint({ x: 1650, y: -580 }, { immediate: true }));
  await page.mouse.move(5, 5);
  const coverAsPoster = await page.waitForFunction(() => document.querySelector<HTMLImageElement>("[data-card=covered] img.card-poster")?.src.includes("cover.svg"), null, { timeout: 15_000 }).then(() => true, () => false);
  check("a smart card's cover stands in as its picture while it is not live", coverAsPoster);
  canvae("card", "set", "covered", "--page", "main", "--trigger");
  const coverShown = await page.locator("[data-card=covered] img.card-cover").waitFor({ timeout: 15_000 }).then(() => true, () => false);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(800);
  check("a card with a cover shows the cover and its open button, and no frame", coverShown && (await page.locator("[data-card=covered] .cover-open").count()) === 1 && (await page.locator("[data-card=covered] iframe").count()) === 0);
  check("the server renders no poster for a covered card", (await fetch(`${base}/posters/main/covered.png`)).status === 404);
  const coverBox = (await page.locator("[data-card=covered] .cover-host").boundingBox())!;
  await page.mouse.click(coverBox.x + coverBox.width / 2, coverBox.y + coverBox.height / 2);
  const coverOpened = await page.locator("[data-card=covered] iframe.card-frame").waitFor({ timeout: 10_000 }).then(() => true, () => false);
  const aliveText = coverOpened ? await page.frameLocator("[data-card=covered] iframe.card-frame").locator("#alive").textContent({ timeout: 10_000 }).catch(() => null) : null;
  check("a click on the cover loads the live card in its place", coverOpened && aliveText === "alive", String(aliveText));
  check("the live card keeps the cover's size", JSON.stringify((await page.locator("[data-card=covered] .cover-host").boundingBox())) === JSON.stringify(coverBox));
  await page.locator("[data-card=covered] .cover-close").click();
  await page.waitForTimeout(300);
  check("the close button brings the cover back and drops the frame", (await page.locator("[data-card=covered] iframe").count()) === 0 && (await page.locator("[data-card=covered] img.card-cover").count()) === 1);
  const pictureFile = join(dir, "own-cover.svg");
  writeFileSync(pictureFile, '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#0c0"/></svg>');
  canvae("card", "set", "covered", "--page", "main", "--cover", pictureFile);
  const ownCover = await page.waitForFunction(() => document.querySelector<HTMLImageElement>("[data-card=covered] img.card-cover")?.src.includes("/cover/main/covered"), null, { timeout: 10_000 }).then(() => true, () => false);
  check("canvae card set --cover lays the card's own picture over the script's", ownCover);
  check("the card's own cover is served", (await fetch(`${base}/cover/main/covered`)).headers.get("content-type")?.includes("svg") ?? false);
  const refusedCover = spawnSync(CANVAE, ["card", "set", "notes", "--page", "main", "--cover", pictureFile, "--board", board], { encoding: "utf8" });
  check("a text block refuses a cover, naming why", refusedCover.status !== 0 && refusedCover.stderr.includes("cover"), refusedCover.stderr.trim().split("\n")[0]);
  canvae("card", "set", "covered", "--page", "main", "--cover", "none");
  check("--cover none takes the card's own cover off", !readFileSync(join(board, "pages", "main", "cards", "covered", "card.json"), "utf8").includes('"cover"'));
  canvae("card", "add", "plaintrig", "--page", "main", "--title", "Triggered", "--script", join(dir, "live.py"), "--x", "1850", "--y", "-700", "--w", "300", "--h", "200", "--fixed", "--trigger");
  const posterCover = await page.waitForFunction(() => document.querySelector<HTMLImageElement>("[data-card=plaintrig] img.card-cover")?.src.includes("/posters/main/plaintrig.png"), null, { timeout: 15_000 }).then(() => true, () => false);
  check("a triggered card with no cover of its own shows the server's picture of it until clicked", posterCover && (await page.locator("[data-card=plaintrig] iframe").count()) === 0);
  const posterAlpha = await page.evaluate(async () => {
    const img = document.querySelector<HTMLImageElement>("[data-card=plaintrig] img.card-cover");
    if (!img) return -1;
    await img.decode().catch(() => undefined);
    const pen = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight }).getContext("2d")!;
    pen.drawImage(img, 0, 0);
    return pen.getImageData(img.naturalWidth - 2, img.naturalHeight - 2, 1, 1).data[3];
  });
  check("the server's picture of a page with no background is transparent there", posterAlpha === 0, String(posterAlpha));
  canvae("card", "set", "plaintrig", "--page", "main", "--clear");
  const clearCard = await page
    .waitForFunction(() => document.querySelector("[data-card=plaintrig]")?.classList.contains("clear") && getComputedStyle(document.querySelector("[data-card=plaintrig] .cover-host")!).backgroundColor === "rgba(0, 0, 0, 0)", null, { timeout: 10_000 })
    .then(() => true, () => false);
  check("--clear gives an HTML card no fill of its own, so what is behind it shows through", clearCard);
  canvae("card", "set", "plaintrig", "--page", "main", "--no-trigger");
  check("--no-trigger makes it an ordinary smart card again", !readFileSync(join(board, "pages", "main", "cards", "plaintrig", "card.json"), "utf8").includes('"trigger": true'));
  canvae("card", "rm", "plaintrig", "--page", "main");
  canvae("card", "rm", "covered", "--page", "main");
  const go = (await page.locator(".button-face").boundingBox())!;
  await page.mouse.click(go.x + 20, go.y + go.height / 2);
  await page.waitForTimeout(600);
  check("a button goes to its link and the address names the card", page.url().includes("card=table"), page.url());
  await page.goBack();
  await page.waitForTimeout(400);
  check("Back returns from the jump", !page.url().includes("card=table"), page.url());
  await page.keyboard.press("Control+k");
  await page.locator(".search-field").fill("Notes");
  await page.locator(".search-hit").first().waitFor({ timeout: 10_000 });
  check("search finds a card by its words", ((await page.locator(".search-hit-title").first().textContent()) ?? "").length > 0);
  await page.keyboard.press("Escape");
  const under = JSON.parse(readFileSync(join(board, "pages", "main", "cards", "under", "card.json"), "utf8")) as { x: number; y: number; w: number; h: number };
  await page.evaluate((p) => void (window as unknown as { __CANVAE_EDITOR__: { centerOnPoint(p: { x: number; y: number }, o: object): void } }).__CANVAE_EDITOR__.centerOnPoint(p, { immediate: true }), { x: under.x + under.w / 2, y: under.y + under.h / 2 });
  await page.waitForTimeout(300);
  const underBox = (await page.locator(".text-words", { hasText: "under the tall card" }).boundingBox())!;
  await page.mouse.click(underBox.x + 20, underBox.y + 8);
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => ![...document.querySelectorAll(".text-words")].some((t) => t.textContent?.includes("under the tall card")), null, { timeout: 10_000 });
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => [...document.querySelectorAll(".text-words")].some((t) => t.textContent?.includes("under the tall card")), null, { timeout: 10_000 }).catch(() => undefined);
  check("Ctrl+Z brings a deleted card back from the trash", existsSync(join(board, "pages", "main", "cards", "under", "card.json")));
  canvae("card", "add", "broken2", "--page", "main", "--script", join(dir, "broken.py"), "--x", "2200", "--y", "0", "--w", "200");
  await page.waitForTimeout(1500);
  const outline = canvae("outline");
  check("canvae outline lists every card in one line", outline.includes("tall") && outline.includes("button") && outline.includes("collapsed"), outline.split("\n").length + " lines");
  const checked = spawnSync(CANVAE, ["check", "--board", board], { encoding: "utf8" });
  check("canvae check names each problem with its fix", checked.stdout.includes("failed") && checked.stdout.includes("fix:"), checked.stdout.split("\n")[0]);
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ pages: [{ id: "plan", title: "Plan", cards: [{ id: "a", text: "first" }, { id: "b", text: "second", below: "a" }], arrows: [{ from: "a", to: "b" }] }] }));
  const applied = JSON.parse(canvae("apply", join(dir, "plan.json"))) as { made: string[] };
  check("canvae apply builds a page in one call", applied.made.length === 2 && canvae("outline").includes("arrow a-to-b"), JSON.stringify(applied));


  canvae("page", "add", "grp", "--title", "Grouping");
  canvae("text", "add", "ga", "--page", "grp", "--text", "alpha", "--x", "0", "--y", "0", "--w", "300");
  canvae("text", "add", "gb", "--page", "grp", "--text", "beta", "--x", "400", "--y", "0", "--w", "300");
  canvae("text", "add", "gc", "--page", "grp", "--text", "gamma", "--x", "0", "--y", "200", "--w", "300");
  canvae("text", "add", "gd", "--page", "grp", "--text", "delta", "--x", "400", "--y", "200", "--w", "300");
  const groupsOf = (pageId: string) => (JSON.parse(readFileSync(join(board, "pages", pageId, "page.json"), "utf8")) as { groups?: Record<string, { cards: string[]; title?: string }> }).groups ?? {};
  const cardAt = (pageId: string, id: string) => JSON.parse(readFileSync(join(board, "pages", pageId, "cards", id, "card.json"), "utf8")) as { x: number; y: number };

  const added = JSON.parse(canvae("group", "add", "pair", "ga,gb", "--page", "grp", "--title", "Pair")) as { id: string };
  check("canvae group add writes the group into the page file", added.id === "pair" && groupsOf("grp").pair?.cards.join() === "ga,gb" && groupsOf("grp").pair?.title === "Pair", JSON.stringify(groupsOf("grp")));
  const grouped = canvae("outline", "--page", "grp");
  check("canvae outline shows each card's group and the group", grouped.includes("group pair") && grouped.includes("group pair: ga, gb"), grouped.split("\n").filter((l) => l.includes("group")).join(" | "));
  check("canvae show includes the groups", (JSON.parse(canvae("show")) as { pages: { id: string; groups?: object }[] }).pages.find((p) => p.id === "grp")?.groups !== undefined);
  canvae("group", "move", "pair", "--x", "100", "--y", "50", "--page", "grp");
  check("canvae group move shifts every member by the same offset", cardAt("grp", "ga").x === 100 && cardAt("grp", "ga").y === 50 && cardAt("grp", "gb").x === 500 && cardAt("grp", "gb").y === 50, JSON.stringify([cardAt("grp", "ga"), cardAt("grp", "gb")]));
  canvae("group", "move", "pair", "--x", "0", "--y", "0", "--page", "grp");
  canvae("group", "add", "other", "gb,gc", "--page", "grp");
  check("a card put in a new group leaves its old one, which dissolves below two cards", Object.keys(groupsOf("grp")).join() === "other", JSON.stringify(groupsOf("grp")));
  canvae("group", "rm", "other", "--page", "grp");
  check("canvae group rm ungroups and leaves the cards", Object.keys(groupsOf("grp")).length === 0 && existsSync(join(board, "pages", "grp", "cards", "gb", "card.json")));
  canvae("group", "add", "trio", "ga,gb,gc", "--page", "grp");
  canvae("card", "rm", "gc", "--page", "grp");
  check("removing a card takes it out of its group", groupsOf("grp").trio?.cards.join() === "ga,gb", JSON.stringify(groupsOf("grp")));
  canvae("card", "rm", "gb", "--page", "grp");
  check("a group left with one card dissolves", Object.keys(groupsOf("grp")).length === 0);
  canvae("text", "add", "gb", "--page", "grp", "--text", "beta", "--x", "400", "--y", "0", "--w", "300");
  canvae("text", "add", "gc", "--page", "grp", "--text", "gamma", "--x", "0", "--y", "200", "--w", "300");

  const planCards = [{ id: "a", text: "one" }, { id: "b", text: "two", below: "a" }, { id: "c", text: "three", below: "b" }, { id: "d", text: "four", below: "c" }];
  writeFileSync(join(dir, "groups-plan.json"), JSON.stringify({ pages: [{ id: "gplan", title: "Group plan", cards: planCards, groups: [{ id: "ab", cards: ["a", "b"], title: "First two" }, { id: "cd", cards: ["c", "d"] }] }] }));
  canvae("apply", join(dir, "groups-plan.json"));
  check("canvae apply makes the groups of a plan", Object.keys(groupsOf("gplan")).join() === "ab,cd" && groupsOf("gplan").ab?.title === "First two", JSON.stringify(groupsOf("gplan")));
  writeFileSync(join(dir, "groups-plan2.json"), JSON.stringify({ pages: [{ id: "gplan", title: "Group plan", cards: planCards, groups: [{ id: "ab", cards: ["a", "b"] }] }] }));
  canvae("apply", join(dir, "groups-plan2.json"));
  check("without --prune a plan leaves the groups it does not list", Object.keys(groupsOf("gplan")).join() === "ab,cd", JSON.stringify(groupsOf("gplan")));
  canvae("apply", join(dir, "groups-plan2.json"), "--prune");
  check("--prune removes the groups the plan no longer lists", Object.keys(groupsOf("gplan")).join() === "ab", JSON.stringify(groupsOf("gplan")));
  writeFileSync(join(dir, "groups-plan3.json"), JSON.stringify({ pages: [{ id: "gplan", title: "Group plan", cards: planCards, groups: [{ id: "outer", cards: ["c"], groups: ["ab"], title: "Outer" }, { id: "ab", cards: ["a", "b"] }] }] }));
  canvae("apply", join(dir, "groups-plan3.json"), "--prune");
  check("a plan nests a group in a group, in any order", groupsOf("gplan").outer?.groups?.join() === "ab" && groupsOf("gplan").ab?.cards.join() === "a,b", JSON.stringify(groupsOf("gplan")));
  canvae("group", "add", "top", "outer,d", "--page", "gplan");
  check("canvae group add takes groups as members", (groupsOf("gplan").top as { groups?: string[] } | undefined)?.groups?.join() === "outer" && groupsOf("gplan").top?.cards.join() === "d", JSON.stringify(groupsOf("gplan")));
  const nestedOutline = canvae("outline", "--page", "gplan");
  check("canvae outline shows the nesting", nestedOutline.includes("group ab in outer in top") && nestedOutline.includes("group top: d; holds group outer") && nestedOutline.includes("    group outer: c; holds group ab"), nestedOutline.split("\n").filter((l) => l.includes("group")).join(" | "));
  const circle = spawnSync(CANVAE, ["group", "add", "ab", "a,top", "--page", "gplan", "--board", board], { encoding: "utf8" });
  check("a group that would hold a group around it is refused", circle.status === 2 && circle.stderr.includes("cannot hold it"), circle.stderr.trim());
  canvae("group", "rm", "top", "--page", "gplan");
  check("canvae group rm takes one level apart", !groupsOf("gplan").top && groupsOf("gplan").outer?.groups?.join() === "ab", JSON.stringify(groupsOf("gplan")));
  canvae("apply", join(dir, "groups-plan2.json"), "--prune");
  writeFileSync(join(dir, "nested-sections.json"), JSON.stringify({ pages: [{ id: "nest", title: "Nested sections", cards: [
    { id: "outer", section: true, title: "Outer", x: 0, y: 0, w: 1000, h: 600 },
    { id: "inner", section: true, title: "Inner", in: "outer", x: 20, y: 40, w: 400, h: 300 },
    { id: "deep", text: "deep", x: 40, y: 80, w: 300, h: 100, fixed: true },
    { id: "under", text: "under", x: 40, y: 200, w: 300, h: 60, fixed: true },
    { id: "loose", text: "loose in outer", x: 20, y: 400, w: 300, h: 60, fixed: true },
    { id: "next", section: true, title: "Next", x: 0, y: 700, w: 400, h: 100 },
  ] }] }));
  canvae("apply", join(dir, "nested-sections.json"));
  const nestLine = (id: string) => canvae("outline", "--page", "nest").split("\n").find((line) => line.trim().startsWith(`${id} `)) ?? "";
  const outerNumber = /"(\d+)\. Outer"/.exec(nestLine("outer"))?.[1];
  check("a section inside another is numbered within it and indented under it in the outline", !!outerNumber && nestLine("inner").includes(`"${outerNumber}.1 Inner"`) && nestLine("inner").startsWith("    inner") && nestLine("deep").startsWith("      deep") && nestLine("next").includes(`"${Number(outerNumber) + 1}. Next"`), [nestLine("outer"), nestLine("inner"), nestLine("deep"), nestLine("next")].join(" | "));
  canvae("section", "set", "outer", "--x", "100", "--page", "nest");
  check("moving the outer section moves the inner section and every card in both", cardAt("nest", "inner").x === 120 && cardAt("nest", "deep").x === 140 && cardAt("nest", "loose").x === 120 && cardAt("nest", "next").x === 0, JSON.stringify([cardAt("nest", "inner").x, cardAt("nest", "deep").x, cardAt("nest", "loose").x, cardAt("nest", "next").x]));
  canvae("card", "set", "deep", "--h", "140", "--page", "nest");
  check("a card that grows pushes only its innermost section's cards; that section grows and pushes the outer's cards below it", cardAt("nest", "under").y === 240 && (cardAt("nest", "inner") as { h: number }).h === 340 && cardAt("nest", "loose").y === 440, JSON.stringify([cardAt("nest", "under").y, (cardAt("nest", "inner") as { h: number }).h, cardAt("nest", "loose").y]));
  const nestCheck = spawnSync(CANVAE, ["check", "--board", board], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.includes("nest/"));
  check("check does not report a nested section as crossing its outer one", !nestCheck.some((l) => l.includes("crosses-section")), nestCheck.join(" | "));
  canvae("section", "add", "half", "--title", "Half", "--x", "300", "--y", "300", "--w", "300", "--h", "100", "--page", "nest");
  const halfCheck = spawnSync(CANVAE, ["check", "--board", board], { encoding: "utf8" }).stdout;
  check("check reports a section that lies partly inside another", halfCheck.includes("section half lies partly inside section inner"), halfCheck.split("\n").filter((l) => l.includes("half")).join(" | "));
  canvae("card", "rm", "half", "--page", "nest");
  const outside = spawnSync(CANVAE, ["section", "add", "wide", "--title", "Wide", "--in", "inner", "--x", "120", "--y", "100", "--w", "800", "--h", "100", "--page", "nest", "--board", board], { encoding: "utf8" });
  check("a section placed --in another that would not fit inside it is refused", outside.status === 2 && outside.stderr.includes("would not lie wholly inside section inner"), outside.stderr.trim());
  canvae("section", "set", "inner", "--fill", "none", "--border", "#000", "--border-width", "2", "--page", "nest");
  check("a section's look is stored and shown by outline", nestLine("inner").includes("fill none  border #000  border-width 2") && !nestLine("outer").includes("fill"), nestLine("inner"));
  const badLook = spawnSync(CANVAE, ["section", "set", "inner", "--fill", "blurple", "--page", "nest", "--board", board], { encoding: "utf8" });
  check("an unknown section fill is refused by name", badLook.status === 2 && badLook.stderr.includes('fill "blurple" is unknown'), badLook.stderr.trim());
  const textLook = spawnSync(CANVAE, ["text", "set", "deep", "--text", "deep", "--border", "#000", "--page", "nest", "--board", board], { encoding: "utf8" });
  check("only a section takes a look", textLook.status === 2 && textLook.stderr.includes("only a section has a fill"), textLook.stderr.trim());
  const lp = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await lp.goto(`${base}/?page=nest`);
  await lp.locator(".section-card", { hasText: "Inner" }).waitFor({ timeout: 20_000 });
  const looks = await lp.$$eval(".section-card", (els) => els.map((el) => { const frame = getComputedStyle(el.querySelector(".section-frame")!); return [el.textContent, frame.backgroundColor, `${frame.borderTopColor} ${frame.borderTopWidth}`]; }));
  const innerLook = looks.find((l) => l[0]?.endsWith("Inner"));
  const outerLook = looks.find((l) => l[0]?.endsWith("Outer"));
  check("the board draws a section's own look (no fill, a 2 px black line) and its outer keeps a top-level section's ground (the tint, no line)", innerLook?.[1] === "rgba(0, 0, 0, 0)" && innerLook?.[2] === "rgb(0, 0, 0) 2px" && /^rgba\(0, 0, 0, 0\.04\d*\)$/.test(outerLook?.[1] ?? "") && outerLook?.[2] === "rgba(0, 0, 0, 0) 1px", JSON.stringify(looks));
  await lp.close();

  const gp = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  gp.on("pageerror", (error) => errors.push(String(error)));
  await gp.goto(`${base}/?page=grp`);
  await gp.locator(".text-words", { hasText: "alpha" }).waitFor({ timeout: 20_000 });
  await gp.getByRole("button", { name: "Fit all cards" }).click();
  await gp.waitForTimeout(500);
  const selectedCount = () => gp.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { getSelectedShapeIds(): string[] } }).__CANVAE_EDITOR__.getSelectedShapeIds().length);
  const wordsOf = (text: string) => gp.locator(".text-words", { hasText: text });
  const centre = async (text: string) => {
    const box = (await wordsOf(text).boundingBox())!;
    return { x: box.x + 30, y: box.y + 12 };
  };
  const clickWord = async (text: string, modifiers: "Shift"[] = []) => {
    const at = await centre(text);
    for (const key of modifiers) await gp.keyboard.down(key);
    await gp.mouse.click(at.x, at.y);
    for (const key of modifiers) await gp.keyboard.up(key);
  };
  const clickEmpty = async () => {
    const at = await gp.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { pageToScreen(p: { x: number; y: number }): { x: number; y: number } } }).__CANVAE_EDITOR__.pageToScreen({ x: 850, y: 420 }));
    await gp.mouse.click(at.x, at.y);
  };

  await clickWord("alpha");
  await clickWord("beta", ["Shift"]);
  check("two cards selected show a Group button", (await selectedCount()) === 2 && (await gp.getByRole("button", { name: "Group", exact: true }).count()) === 1 && (await gp.getByRole("button", { name: "Ungroup" }).count()) === 0);
  await gp.keyboard.press("Control+g");
  check("Ctrl+G groups the selected cards", await until(() => Object.values(groupsOf("grp")).some((g) => g.cards.join() === "ga,gb")), JSON.stringify(groupsOf("grp")));
  await clickEmpty();
  check("a click on empty canvas clears the selection", (await selectedCount()) === 0);
  await clickWord("alpha");
  check("a click on one member selects the whole group", (await selectedCount()) === 2, String(await selectedCount()));
  check("a selected group shows an Ungroup button and no Group button", (await gp.getByRole("button", { name: "Ungroup" }).count()) === 1 && (await gp.getByRole("button", { name: "Group", exact: true }).count()) === 0);

  const groupBefore = [cardAt("grp", "ga"), cardAt("grp", "gb")];
  const from = await centre("alpha");
  await gp.waitForTimeout(600);
  await gp.mouse.move(from.x, from.y);
  await gp.mouse.down();
  await gp.mouse.move(from.x + 90, from.y + 60, { steps: 10 });
  await gp.mouse.up();
  await until(() => cardAt("grp", "ga").x !== groupBefore[0]!.x && cardAt("grp", "gb").x !== groupBefore[1]!.x, 5000);
  await gp.waitForTimeout(400);
  const groupAfter = [cardAt("grp", "ga"), cardAt("grp", "gb")];
  const shifts = [groupAfter[0]!.x - groupBefore[0]!.x, groupAfter[0]!.y - groupBefore[0]!.y, groupAfter[1]!.x - groupBefore[1]!.x, groupAfter[1]!.y - groupBefore[1]!.y];
  check("dragging one member moves every member by the same offset", shifts[0]! > 20 && shifts[1]! > 10 && shifts[0] === shifts[2] && shifts[1] === shifts[3], shifts.join(" "));
  await gp.keyboard.press("Control+z");
  check("one undo puts the whole dragged group back", await until(() => cardAt("grp", "ga").x === groupBefore[0]!.x && cardAt("grp", "gb").x === groupBefore[1]!.x), JSON.stringify([cardAt("grp", "ga"), cardAt("grp", "gb")]));

  await gp.waitForTimeout(500);
  const inside = await centre("alpha");
  await gp.mouse.dblclick(inside.x, inside.y);
  await gp.waitForTimeout(300);
  const editingText = await gp.evaluate(() => document.activeElement?.classList.contains("text-edit") ?? false);
  check("a double-click on a member enters the group and selects that member alone", (await selectedCount()) === 1 && !editingText, `${await selectedCount()} selected, editing ${editingText}`);
  await clickWord("beta");
  check("inside the group another member is selected on its own", (await selectedCount()) === 1);
  await gp.keyboard.press("Escape");
  check("Escape leaves the group with the whole group selected", (await selectedCount()) === 2, String(await selectedCount()));
  await clickEmpty();

  await clickWord("alpha");
  await gp.getByRole("button", { name: "Ungroup" }).click();
  check("the Ungroup button takes the group apart", await until(() => Object.keys(groupsOf("grp")).length === 0));
  await gp.keyboard.press("Control+z");
  check("undo of Ungroup brings the group back", await until(() => Object.keys(groupsOf("grp")).length === 1));
  await gp.keyboard.press("Control+Shift+z");
  check("redo of Ungroup takes it apart again", await until(() => Object.keys(groupsOf("grp")).length === 0));
  await gp.waitForTimeout(400);
  await clickEmpty();
  await clickWord("alpha");
  await clickWord("gamma", ["Shift"]);
  await gp.getByRole("button", { name: "Group", exact: true }).click();
  check("the Group button groups the selected cards", await until(() => Object.values(groupsOf("grp")).some((g) => g.cards.join() === "ga,gc")), JSON.stringify(groupsOf("grp")));
  await gp.keyboard.press("Control+z");
  check("undo of Group removes the group", await until(() => Object.keys(groupsOf("grp")).length === 0));
  await gp.keyboard.press("Control+Shift+z");
  check("redo of Group makes it again", await until(() => Object.keys(groupsOf("grp")).length === 1));
  await gp.waitForTimeout(400);
  await gp.keyboard.press("Control+Shift+g");
  check("Ctrl+Shift+G ungroups the selected group", await until(() => Object.keys(groupsOf("grp")).length === 0), JSON.stringify(groupsOf("grp")));

  canvae("group", "add", "kept", "ga,gb", "--page", "grp");
  await gp.reload();
  await wordsOf("alpha").waitFor({ timeout: 20_000 });
  await gp.getByRole("button", { name: "Fit all cards" }).click();
  await gp.waitForTimeout(500);
  await clickWord("beta");
  check("a group written by the CLI selects as one after a reload", (await selectedCount()) === 2, String(await selectedCount()));
  await gp.keyboard.press("Delete");
  check("Delete on a selected group deletes its members", await until(() => !existsSync(join(board, "pages", "grp", "cards", "ga")) && !existsSync(join(board, "pages", "grp", "cards", "gb"))) && Object.keys(groupsOf("grp")).length === 0);
  await gp.keyboard.press("Control+z");
  check("undo of the delete brings back the cards and their group", await until(() => existsSync(join(board, "pages", "grp", "cards", "ga", "card.json")) && existsSync(join(board, "pages", "grp", "cards", "gb", "card.json")) && groupsOf("grp").kept?.cards.length === 2), JSON.stringify(groupsOf("grp")));

  const titleOnDisk = () => (JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { title: string }).title;
  await gp.locator(".rail-title").dblclick();
  await gp.getByLabel("Board title").fill("E2E renamed");
  await gp.keyboard.press("Enter");
  check("double-clicking the board title edits it and Enter saves it", await until(() => titleOnDisk() === "E2E renamed"), titleOnDisk());
  await gp.locator(".rail-title-row").hover();
  await gp.getByRole("button", { name: "Rename the board" }).click();
  await gp.getByLabel("Board title").fill("Dropped");
  await gp.keyboard.press("Escape");
  await gp.waitForTimeout(300);
  check("Escape cancels a board rename", titleOnDisk() === "E2E renamed" && (await gp.locator(".rail-title").textContent()) === "E2E renamed");
  await gp.locator(".rail-title-row").hover();
  await gp.getByRole("button", { name: "Rename the board" }).click();
  await gp.getByLabel("Board title").fill("   ");
  await gp.keyboard.press("Enter");
  await gp.locator(".problem").waitFor({ timeout: 5_000 });
  check("an empty board title is refused with the server's message", titleOnDisk() === "E2E renamed" && ((await gp.locator(".problem").textContent()) ?? "").includes("cannot be empty"), (await gp.locator(".problem").textContent()) ?? "");
  await gp.locator(".rail-title-row").hover();
  await gp.getByRole("button", { name: "Rename the board" }).click();
  await gp.getByLabel("Board title").fill("E2E");
  await gp.getByLabel("Board title").blur();
  check("leaving the field saves the board title", await until(() => titleOnDisk() === "E2E"), titleOnDisk());

  const pageTitleOnDisk = () => (JSON.parse(readFileSync(join(board, "pages", "grp", "page.json"), "utf8")) as { title: string }).title;
  const groupingRow = gp.locator(".rail-row-wrap", { hasText: "Grouping" });
  await groupingRow.hover();
  await gp.getByRole("button", { name: "Rename page Grouping", exact: true }).click();
  await gp.getByLabel("Page title").fill("Grouped");
  await gp.keyboard.press("Enter");
  check("the pencil on a page row renames the page", await until(() => pageTitleOnDisk() === "Grouped"), pageTitleOnDisk());
  await gp.locator(".rail-row-wrap", { hasText: "Grouped" }).locator(".rail-row").click();
  await gp.keyboard.press("F2");
  await gp.getByLabel("Page title").fill("Grouping");
  await gp.keyboard.press("Enter");
  check("F2 renames the current page", await until(() => pageTitleOnDisk() === "Grouping"), pageTitleOnDisk());
  await gp.keyboard.press("F2");
  await gp.getByLabel("Page title").fill("");
  await gp.keyboard.press("Enter");
  await gp.locator(".problem").waitFor({ timeout: 5_000 });
  check("an empty page title is refused with the server's message", pageTitleOnDisk() === "Grouping" && ((await gp.locator(".problem").textContent()) ?? "").includes("cannot be empty"));
  await gp.close();

  canvae("page", "add", "tables", "--title", "Tables");
  writeFileSync(
    join(dir, "styled.py"),
    `import json\nprint(json.dumps({"table": {"columns": ["name", "value"], "rows": [["alpha", 1.5], ["beta", 22.25], ["gamma", 333.125], ["delta", 4]], "style": {"border": "grid", "stripes": True, "align": ["left", "right"], "density": "compact"}}}))\n`,
  );
  writeFileSync(join(dir, "badstyle.py"), `import json\nprint(json.dumps({"table": {"columns": ["a"], "rows": [[1]], "style": {"colour": "red"}}}))\n`);
  canvae("card", "add", "styled", "--page", "tables", "--script", join(dir, "styled.py"), "--x", "12", "--y", "16", "--w", "456", "--h", "200");
  canvae("card", "add", "badstyle", "--page", "tables", "--script", join(dir, "badstyle.py"), "--x", "12", "--y", "400", "--w", "456", "--h", "120");
  const tp = await browser.newPage({ viewport: { width: 1133, height: 744 } });
  tp.on("pageerror", (error) => errors.push(String(error)));
  await tp.goto(`${base}/?page=tables`);
  const styled = tp.locator("[data-card=styled] .card-table table");
  await styled.locator("td").first().waitFor({ timeout: 20_000 });
  const look = await styled.evaluate((table) => {
    const valueCell = table.querySelector("tbody td:nth-child(2)")!;
    const firstCell = table.querySelector("tbody td")!;
    return {
      border: table.dataset.border,
      density: table.dataset.density,
      stripes: table.dataset.stripes !== undefined,
      align: getComputedStyle(valueCell).textAlign,
      cellLeftBorder: getComputedStyle(firstCell).borderLeftWidth,
      stripe: getComputedStyle(table.querySelector("tbody tr:nth-child(2) td")!).backgroundColor,
      plain: getComputedStyle(firstCell).backgroundColor,
      padding: getComputedStyle(firstCell).paddingTop,
    };
  });
  check(
    "a table's style from its script draws a grid, stripes, a right-aligned column and compact rows",
    look.border === "grid" && look.density === "compact" && look.stripes && look.align === "right" && look.cellLeftBorder === "1px" && look.stripe !== look.plain && look.padding === "1px",
    JSON.stringify(look),
  );
  await tp.locator("[data-card=badstyle] .card-error").waitFor({ timeout: 20_000 });
  const badStyle = (await tp.locator("[data-card=badstyle] .card-error").textContent()) ?? "";
  check("a table style with an unknown key is refused by its name", badStyle.includes("table.style") && badStyle.includes('"colour"'), badStyle.split("\n")[0]);
  const styledPath = join(board, "pages", "tables", "cards", "styled", "card.json");
  const styledCard = () => JSON.parse(readFileSync(styledPath, "utf8")) as { x: number; y: number; h: number; columnWidths?: (number | null)[]; tableStyle?: unknown };
  check("a table card still takes the height of its table", await until(() => styledCard().h < 150), `h ${styledCard().h}`);
  const firstHeader = tp.locator("[data-card=styled] th").first();
  const headerSize = () => firstHeader.evaluate((th: HTMLElement) => ({ width: th.offsetWidth, scale: th.getBoundingClientRect().width / th.offsetWidth }));
  const handleCentre = async () => {
    const box = await standing(tp.locator("[data-card=styled] th .column-handle").first());
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const placedBefore = styledCard();
  const sizeBefore = await headerSize();
  const grip = await handleCentre();
  await tp.mouse.move(grip.x, grip.y);
  await tp.mouse.down();
  await tp.mouse.move(grip.x + 120, grip.y, { steps: 8 });
  const sizeDuring = await headerSize();
  await tp.mouse.up();
  const expected = sizeBefore.width + 120 / sizeBefore.scale;
  const widthSaved = await until(() => typeof styledCard().columnWidths?.[0] === "number");
  const placedAfter = styledCard();
  check(
    "dragging a header's edge widens its column live and writes the width to card.json, the card staying where it is",
    widthSaved && Math.abs(sizeDuring.width - expected) <= 3 && Math.abs(placedAfter.columnWidths![0]! - expected) <= 3 && placedAfter.columnWidths![1] === null && placedAfter.x === placedBefore.x && placedAfter.y === placedBefore.y,
    `${sizeBefore.width} -> live ${sizeDuring.width}, saved ${JSON.stringify(placedAfter.columnWidths)}, expected ${Math.round(expected)}; card at ${placedAfter.x},${placedAfter.y}`,
  );
  await tp.reload();
  await styled.locator("td").first().waitFor({ timeout: 20_000 });
  const sizeReloaded = await headerSize();
  check("a reload keeps the column's width", Math.abs(sizeReloaded.width - placedAfter.columnWidths![0]!) <= 2, `${sizeReloaded.width} vs ${placedAfter.columnWidths![0]}`);
  const resetGrip = await handleCentre();
  await tp.mouse.dblclick(resetGrip.x, resetGrip.y);
  const reset = await until(() => styledCard().columnWidths?.[0] === null);
  const sizedAfterReset = await styled.evaluate((table) => table.dataset.sized !== undefined);
  check("a double-click on the edge makes the column automatic again", reset && !sizedAfterReset, `${JSON.stringify(styledCard().columnWidths)}, fixed layout ${sizedAfterReset}`);
  canvae("card", "set", "styled", "--page", "tables", "--table-style", '{"border": "none"}');
  const borderNone = await tp.waitForFunction(() => (document.querySelector("[data-card=styled] .card-table table") as HTMLElement | null)?.dataset.border === "none", null, { timeout: 10_000 }).then(() => true, () => false);
  const stripesKept = await styled.evaluate((table) => table.dataset.stripes !== undefined);
  const noLine = await styled.evaluate((table) => getComputedStyle(table.querySelector("tbody td")!).borderBottomWidth);
  check("card set --table-style changes the rendered border, laid over the script's style", borderNone && stripesKept && noLine === "0px" && JSON.stringify(styledCard().tableStyle) === '{"border":"none"}', `border none ${borderNone}, stripes kept ${stripesKept}, cell line ${noLine}`);
  canvae("card", "set", "styled", "--page", "tables", "--table-style", "{}", "--column-widths", "150,auto");
  const cleared = await tp.waitForFunction(() => (document.querySelector("[data-card=styled] .card-table table") as HTMLElement | null)?.dataset.border === "grid", null, { timeout: 10_000 }).then(() => true, () => false);
  await tp.waitForFunction(() => (document.querySelector("[data-card=styled] th") as HTMLElement | null)?.offsetWidth === 150, null, { timeout: 10_000 }).catch(() => undefined);
  const cliWidth = (await headerSize()).width;
  check("--table-style '{}' clears the card's style and --column-widths sets widths", cleared && styledCard().tableStyle === undefined && JSON.stringify(styledCard().columnWidths) === "[150,null]" && Math.abs(cliWidth - 150) <= 2, `border back ${cleared}, ${JSON.stringify(styledCard())}, width ${cliWidth}`);
  const unknownKey = spawnSync(CANVAE, ["card", "set", "styled", "--page", "tables", "--table-style", '{"colour": "red"}', "--board", board], { encoding: "utf8" });
  const badWidth = spawnSync(CANVAE, ["card", "set", "styled", "--page", "tables", "--column-widths", "120,wide", "--board", board], { encoding: "utf8" });
  check(
    "a style with an unknown key and a width that is no number are refused, each with its fix",
    unknownKey.status === 2 && unknownKey.stderr.includes('Unrecognized key: "colour"') && unknownKey.stderr.includes("Fix: --table-style") && badWidth.status === 2 && badWidth.stderr.includes('"wide"') && badWidth.stderr.includes("Fix: --column-widths"),
    `${unknownKey.stderr.trim()} | ${badWidth.stderr.trim()}`,
  );
  await tp.close();
  const dp = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  dp.on("pageerror", (error) => errors.push(String(error)));
  await dp.goto(`${base}/?page=main`);
  await dp.locator(".toolbar").waitFor();
  const pen = dp.locator('.shared-tools button[aria-label="Pen"]');
  const highlighter = dp.locator('.shared-tools button[aria-label="Highlighter"]');
  const options = dp.locator(".toolbar adnotae-options");
  const pencilPressed = async () => (await pen.getAttribute("aria-pressed")) === "true";
  await pen.click();
  check("the pen opens the second row with its colours and thicknesses", (await options.isVisible()) && (await options.locator('[aria-label="Colour"] button').count()) > 3 && (await options.locator('[aria-label="Thickness"] button').count()) > 1);
  check("the pen shows pressed, and it is there once", (await pencilPressed()) && (await dp.locator('.toolbar button[aria-label="Pen"]').count()) === 1);
  const drawn = join(board, "pages", "main", "drawings.json");
  const strokesSaved = () => (existsSync(drawn) ? (JSON.parse(readFileSync(drawn, "utf8")) as { strokes: { tool: string }[] }).strokes : []);
  await dp.mouse.move(700, 380);
  await dp.mouse.down();
  for (let i = 1; i <= 20; i++) await dp.mouse.move(700 + i * 8, 380 + Math.sin(i / 3) * 30, { steps: 2 });
  await dp.mouse.up();
  check("a freehand stroke is drawn over the cards and kept in the page's drawings.json", await until(() => strokesSaved().length === 1 && strokesSaved()[0]!.tool === "pen"), JSON.stringify(strokesSaved().map((s) => s.tool)));
  await highlighter.click();
  check("another drawing tool takes the pen's place and the second row stays", !(await pencilPressed()) && (await highlighter.getAttribute("aria-pressed")) === "true" && (await options.isVisible()));
  await pen.click();
  check("the pen comes back from another drawing tool", (await pencilPressed()) && (await options.isVisible()));
  await pen.click();
  await dp.waitForTimeout(400);
  check("the pen pressed again is put down", !(await pencilPressed()) && !(await options.isVisible()));
  await dp.keyboard.press("p");
  await dp.waitForTimeout(400);
  await dp.keyboard.press("Escape");
  await dp.waitForTimeout(400);
  check("Escape leaves drawing mode and the layer takes no presses", !(await options.isVisible()) && (await dp.locator(".drawing-layer.active").count()) === 0);
  await dp.close();
  const { secret: drawSecret } = (await (await fetch(`${origin}/api/read-only`)).json()) as { secret: string };
  const drawViewer = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await drawViewer.goto(`${origin}/${drawSecret}/${token}/?page=main`);
  await drawViewer.locator(".drawing-layer [data-stroke]").first().waitFor({ timeout: 10_000 }).catch(() => undefined);
  check("the read-only address shows the drawing and offers no pen", (await drawViewer.locator(".drawing-layer [data-stroke]").count()) === 1 && (await drawViewer.locator('.toolbar button[aria-label="Pen"]').count()) === 0);
  await drawViewer.close();
  canvae("drawing", "clear", "--page", "main");
  check("canvae drawing clear takes the strokes off the page", strokesSaved().length === 0);
  canvae("page", "add", "thr", "--title", "Threads");
  for (const [id, x, y] of [["ta", 0, 0], ["tb", 0, 100], ["tc", 400, 0], ["td", 400, 300]] as const) canvae("text", "add", id, "--page", "thr", "--text", id, "--x", String(x), "--y", String(y), "--w", "300", "--h", "60");
  canvae("group", "add", "g1", "ta,tb", "--page", "thr");
  canvae("thread", "add", "t1", "--title", "One", "--page", "thr");
  canvae("thread", "add", "t2", "--title", "Two", "--page", "thr");
  const threadsOf = (pageId: string) => (JSON.parse(readFileSync(join(board, "pages", pageId, "page.json"), "utf8")) as { threads?: { id: string; title: string; groups: string[] }[] }).threads ?? [];
  const order = (pageId: string) => threadsOf(pageId).map((t) => `${t.id}:${t.groups.join("+")}`).join(" ");
  check("a thread added to a page adopts its groups and loose cards into the last thread", order("thr") === "t1:g1+tc+td t2:", order("thr"));
  canvae("card", "set", "tc", "--thread", "t2", "--page", "thr");
  check("a card in no group goes to a thread as a group of one", order("thr") === "t1:g1+td t2:tc", order("thr"));
  check("threads lay out side by side: the second starts one thread width and a gap to the right", cardAt("thr", "tc").x === 348 && cardAt("thr", "tc").y === 44 && cardAt("thr", "td").x === 0 && cardAt("thr", "td").y === 228, JSON.stringify([cardAt("thr", "tc"), cardAt("thr", "td")]));
  const tree = canvae("outline", "--page", "thr");
  check("canvae outline shows thread, group and card", tree.includes('thread t1 "One"') && tree.includes("    group g1") && tree.includes("      ta ") && tree.includes("    td "), tree);
  canvae("text", "add", "late", "--page", "thr", "--text", "late", "--x", "900", "--y", "900", "--w", "300", "--h", "60");
  check("a card added to a threaded page without a place is adopted at the foot of the last thread", order("thr") === "t1:g1+td t2:tc+late" && cardAt("thr", "late").x === 348 && cardAt("thr", "late").y === 128, order("thr") + " " + JSON.stringify(cardAt("thr", "late")));
  canvae("card", "rm", "late", "--page", "thr");
  const refusedMove = spawnSync(CANVAE, ["card", "set", "td", "--x", "5", "--page", "thr", "--board", board], { encoding: "utf8" });
  check("a laid-out card's x is refused with the command that moves it", refusedMove.status === 2 && refusedMove.stderr.includes("--thread"), refusedMove.stderr.trim());
  canvae("card", "set", "ta", "--h", "200", "--page", "thr");
  check("a card growing inside a group pushes its group and the groups below it in its thread, and no other thread", cardAt("thr", "tb").y === 284 && cardAt("thr", "td").y === 368 && cardAt("thr", "tc").y === 44, JSON.stringify([cardAt("thr", "tb"), cardAt("thr", "td"), cardAt("thr", "tc")]));
  canvae("card", "set", "ta", "--w", "500", "--page", "thr");
  check("a group that widens its thread shifts the threads to the right", cardAt("thr", "tc").x === 548 && cardAt("thr", "td").x === 0, JSON.stringify([cardAt("thr", "tc"), cardAt("thr", "td")]));
  canvae("card", "set", "ta", "--w", "300", "--h", "60", "--page", "thr");
  canvae("thread", "move", "t2", "--first", "--page", "thr");
  check("canvae thread move reorders the threads and the layout follows", order("thr") === "t2:tc t1:g1+td" && cardAt("thr", "tc").x === 0 && cardAt("thr", "ta").x === 348, order("thr"));
  canvae("thread", "move", "t2", "--after", "t1", "--page", "thr");
  canvae("thread", "set", "t2", "--title", "Second", "--page", "thr");
  check("canvae thread set renames a thread", threadsOf("thr").find((t) => t.id === "t2")?.title === "Second");
  const checkedThr = spawnSync(CANVAE, ["check", "--board", board], { encoding: "utf8" });
  check("canvae check reports no overlap between groups laid out by threads", !checkedThr.stdout.split("\n").some((l) => l.includes("overlap") && l.includes("thr/")), checkedThr.stdout.split("\n").filter((l) => l.includes("thr/")).join(" | "));

  writeFileSync(join(dir, "threads-plan.json"), JSON.stringify({ pages: [{ id: "tplan", title: "Thread plan", cards: [{ id: "a", text: "one" }, { id: "b", text: "two", below: "a" }, { id: "c", text: "three", below: "b" }], threads: [{ id: "x", title: "X", groups: ["a", "b"] }, { id: "y", title: "Y", groups: ["c"] }] }] }));
  canvae("apply", join(dir, "threads-plan.json"));
  check("canvae apply makes the threads of a plan, in the plan's order", order("tplan") === "x:a+b y:c" && threadsOf("tplan")[0]?.title === "X", order("tplan"));
  writeFileSync(join(dir, "threads-plan2.json"), JSON.stringify({ pages: [{ id: "tplan", title: "Thread plan", cards: [{ id: "a", text: "one" }, { id: "b", text: "two" }, { id: "c", text: "three" }], threads: [{ id: "z", title: "Z", groups: ["c", "a", "b"] }] }] }));
  canvae("apply", join(dir, "threads-plan2.json"));
  check("without --prune a plan leaves the threads it does not list", order("tplan") === "z:c+a+b x: y:", order("tplan"));
  canvae("apply", join(dir, "threads-plan2.json"), "--prune");
  check("--prune removes the threads the plan no longer lists", order("tplan") === "z:c+a+b", order("tplan"));

  canvae("page", "add", "stk", "--title", "Stack");
  for (const [id, y] of [["sx", 0], ["sy", 100], ["sz", 200]] as const) canvae("text", "add", id, "--page", "stk", "--text", id, "--x", "0", "--y", String(y), "--w", "300");
  canvae("stack", "set", "col", "sx,sy,sz", "--page", "stk");
  canvae("card", "set", "sx", "--y", "600", "--page", "stk");
  canvae("card", "set", "sy", "--h", "120", "--page", "stk");
  const stacked = ["sx", "sy", "sz"].map((id) => cardAt("stk", id).y);
  check("a stack keeps its stored order when its head card is moved: members stay below it", stacked[0]! === 600 && stacked[1]! > stacked[0]! && stacked[2]! > stacked[1]!, stacked.join(" "));
  check("the stack's order is stored in the page file", (JSON.parse(readFileSync(join(board, "pages", "stk", "page.json"), "utf8")) as { stacks: { col: { cards: string[] } } }).stacks.col.cards.join() === "sx,sy,sz");

  canvae("page", "add", "far", "--title", "Far");
  canvae("text", "add", "near", "--page", "far", "--text", "near", "--x", "0", "--y", "0", "--w", "300");
  canvae("text", "add", "remote", "--page", "far", "--text", "one\n\ntwo\n\nthree\n\nfour\n\nfive\n\nsix", "--x", "6000", "--y", "6000", "--w", "300");
  const settled = spawnSync(CANVAE, ["settle", "--page", "far", "--board", board], { encoding: "utf8" });
  check("canvae settle measures a card far outside the viewport", settled.status === 0 && (JSON.parse(readFileSync(join(board, "pages", "far", "cards", "remote", "card.json"), "utf8")) as { h: number }).h > 150, `h ${(JSON.parse(readFileSync(join(board, "pages", "far", "cards", "remote", "card.json"), "utf8")) as { h: number }).h} ${settled.stderr.trim()}`);

  // Controls: a choice whose options fit is a segmented control, a long one a select with a menu, a number a slider; each is keyboard-operable and has no frame of its own.
  canvae("page", "add", "ctl", "--title", "Controls");
  canvae("var", "add", "kind", "--page", "ctl", "--choice", "first path,sideways path,1x1x1 cell", "--value", "first path", "--x", "12", "--y", "40", "--w", "456", "--h", "48");
  canvae("var", "add", "atom", "--page", "ctl", "--choice", "H,He,Li,Be,B,C,N,O,F,Ne,Na,Mg", "--value", "C", "--x", "12", "--y", "120", "--w", "456", "--h", "48");
  const ctlValue = (name: string) => (JSON.parse(readFileSync(join(board, "pages", "ctl", "page.json"), "utf8")) as { variables: Record<string, { value: string }> }).variables[name]!.value;
  const cp = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  cp.on("pageerror", (error) => errors.push(String(error)));
  await cp.goto(`${base}/?page=ctl`);
  await cp.locator(".control-segments").first().waitFor({ timeout: 20_000 });
  check("a choice with few options is a segmented control and a long one a select", (await cp.locator(".control-segments [role=radio]").count()) === 3 && (await cp.locator(".control-select").count()) === 1);
  const ctlFrame = await cp.locator(".control-card").first().evaluate((el) => { const s = getComputedStyle(el); return `${s.borderTopWidth} ${s.backgroundColor}`; });
  check("a control card has no frame of its own", ctlFrame === "0px rgba(0, 0, 0, 0)", ctlFrame);
  await cp.locator(".control-segments [role=radio][aria-checked=true]").focus();
  await cp.keyboard.press("ArrowRight");
  check("ArrowRight on the segmented control chooses the next option", await until(() => ctlValue("kind") === "sideways path"), ctlValue("kind"));
  await cp.locator(".control-select").click();
  await cp.locator(".control-menu-item", { hasText: /^N$/ }).click();
  check("a click on a menu item of the select chooses it", await until(() => ctlValue("atom") === "N"), ctlValue("atom"));
  await cp.locator(".control-select").focus();
  await cp.keyboard.press("ArrowDown");
  await cp.waitForFunction(() => document.activeElement?.classList.contains("control-menu-item"), null, { timeout: 5_000 });
  await cp.keyboard.press("End");
  await cp.keyboard.press("Enter");
  check("the select opens and chooses from the keyboard", await until(() => ctlValue("atom") === "Mg"), ctlValue("atom"));
  check("no control carries a native tooltip", (await cp.locator(".control-card [title], .control-menu [title]").count()) === 0);
  await cp.close();

  canvae("page", "add", "thd", "--title", "Drag");
  for (const [id, x, y, text] of [["da", 0, 0, "alpha"], ["db", 0, 100, "beta"], ["dc", 400, 0, "gamma"], ["dd", 400, 300, "delta"]] as const) canvae("text", "add", id, "--page", "thd", "--text", text, "--x", String(x), "--y", String(y), "--w", "300", "--h", "60");
  canvae("group", "add", "dg", "da,db", "--page", "thd");
  canvae("thread", "add", "u1", "--title", "Left", "--page", "thd");
  canvae("thread", "add", "u2", "--title", "Right", "--page", "thd");
  canvae("card", "set", "dc", "--thread", "u2", "--page", "thd");
  const td = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  td.on("pageerror", (error) => errors.push(String(error)));
  await td.goto(`${base}/?page=thd`);
  await td.locator(".text-words", { hasText: "alpha" }).waitFor({ timeout: 20_000 });
  await td.locator(".thread-header").first().waitFor({ timeout: 20_000 });
  await td.getByRole("button", { name: "Fit all cards" }).click();
  await td.waitForTimeout(500);
  check("a thread's header is drawn above its column", (await td.locator(".thread-header").count()) === 2 && ((await td.locator(".thread-header").first().textContent()) ?? "").includes("Left"));
  const alpha = (await td.locator(".text-words", { hasText: "alpha" }).boundingBox())!;
  await td.mouse.click(alpha.x + 30, alpha.y + 12);
  await td.waitForTimeout(600);
  await td.keyboard.press("Alt+ArrowRight");
  check("Alt+Right moves the selected group to the next thread", await until(() => order("thd") === "u1:dd u2:dg+dc"), order("thd"));
  await td.waitForTimeout(600);
  await td.keyboard.press("Alt+ArrowDown");
  check("Alt+Down moves it down within its thread", await until(() => order("thd") === "u1:dd u2:dc+dg"), order("thd"));
  await td.keyboard.press("Control+z");
  check("undo of a move puts the group back where it was", await until(() => order("thd") === "u1:dd u2:dg+dc"), order("thd"));
  await td.waitForTimeout(600);
  await td.keyboard.press("Alt+ArrowLeft");
  check("Alt+Left moves it to the previous thread", await until(() => order("thd") === "u1:dg+dd u2:dc"), order("thd"));
  await td.waitForTimeout(600);
  await td.keyboard.press("Alt+ArrowDown");
  await until(() => order("thd") === "u1:dd+dg u2:dc");
  await td.waitForTimeout(600);
  await td.keyboard.press("Alt+ArrowUp");
  check("Alt+Up moves it up within its thread", await until(() => order("thd") === "u1:dg+dd u2:dc"), order("thd"));
  await td.waitForTimeout(600);
  await td.keyboard.press("Escape");
  const rightHeader = (await td.locator(".thread-header", { hasText: "Right" }).boundingBox())!;
  const leftHeader = (await td.locator(".thread-header", { hasText: "Left" }).boundingBox())!;
  await td.mouse.click(rightHeader.x + 20, rightHeader.y + 10);
  await td.waitForTimeout(600);
  await td.mouse.move(rightHeader.x + 20, rightHeader.y + 10);
  await td.mouse.down();
  await td.mouse.move(leftHeader.x - 10, leftHeader.y + 10, { steps: 12 });
  await td.waitForTimeout(500);
  await td.mouse.up();
  check("dragging a thread header past another reorders the threads", await until(() => order("thd") === "u2:dc u1:dg+dd"), order("thd"));
  await td.waitForTimeout(600);
  await td.keyboard.press("Escape");
  const deltaStood = cardAt("thd", "dd");
  const alphaNow = (await td.locator(".text-words", { hasText: "alpha" }).boundingBox())!;
  await td.mouse.move(alphaNow.x + 30, alphaNow.y + 12);
  await td.mouse.down();
  await td.mouse.move(alphaNow.x + 90, alphaNow.y + 252, { steps: 12 });
  await td.mouse.up();
  check("a group dragged out of its thread ends the page's threads", await until(() => order("thd") === ""), order("thd"));
  await td.waitForTimeout(500);
  const alphaLanded = (await td.locator(".text-words", { hasText: "alpha" }).boundingBox())!;
  check("it stays where it was dropped and the other cards stay where they stood", Math.abs(alphaLanded.y - alphaNow.y - 240) < 30 && cardAt("thd", "dd").x === deltaStood.x && cardAt("thd", "dd").y === deltaStood.y, JSON.stringify([alphaNow, alphaLanded, deltaStood, cardAt("thd", "dd")]));
  await td.close();

  await page.reload();
  await page.locator("[data-card=table] .card-table td").first().waitFor({ timeout: 20_000 });
  check("after a reload the value and outputs are the server's", (await page.locator("[data-card=table] .card-table td").first().textContent()) === "7");

  const { secret } = (await (await fetch(`${origin}/api/read-only`)).json()) as { secret: string };
  const viewer = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  viewer.on("pageerror", (error) => errors.push(String(error)));
  await viewer.goto(`${origin}/${secret}/${token}/`);
  await viewer.locator("[data-card=table] .card-table td").first().waitFor({ timeout: 20_000 });
  check("the read-only address shows the board", (await viewer.locator("[data-card=table] .card-table td").first().textContent()) === "7");
  check("the read-only page offers only Select and Hand", (await viewer.locator(".toolbar .icon-button[aria-pressed]").count()) === 2 && (await viewer.locator(".read-only-mark").count()) === 1);
  check("its slider is disabled", await viewer.locator(".control-card input[type=range]").first().isDisabled());
  check("it has no comment input", (await viewer.getByLabel("Comment on this page").count()) === 0);
  const before = ((await (await fetch(`${base}/api/board`)).json()) as { pages: { cards: { id: string; x: number }[] }[] }).pages[0]!.cards.find((c) => c.id === "dot")!.x;
  const dot = (await viewer.locator("[data-card=dot] .card-title").boundingBox())!;
  await viewer.mouse.move(dot.x + 40, dot.y + 10);
  await viewer.mouse.down();
  await viewer.mouse.move(dot.x + 240, dot.y + 110, { steps: 8 });
  await viewer.mouse.up();
  await viewer.waitForTimeout(600);
  const after = ((await (await fetch(`${base}/api/board`)).json()) as { pages: { cards: { id: string; x: number }[] }[] }).pages[0]!.cards.find((c) => c.id === "dot")!.x;
  check("dragging a card on the read-only page moves nothing", before === after, `${before} -> ${after}`);
  const write = await fetch(`${origin}/${secret}/${token}/api/pages/main/variables/n`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ value: 3 }) });
  check("a write through the read-only address is refused", write.status === 403);
  const otherHost = process.platform === "darwin" ? "127.0.0.1" : "127.0.0.2"; // macOS has no 127.0.0.2
  const direct = (await (await fetch(`${origin}/api/read-only/direct`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ host: otherHost }) })).json()) as { host: string; port: number };
  const at = `http://${otherHost}:${direct.port}`;
  const statusOf = (url: string) => new Promise<number>((done, fail) => get(url, (res) => (res.resume(), done(res.statusCode ?? 0))).on("error", fail));
  const [home, open, hidden] = await Promise.all([statusOf(`${at}/`), statusOf(`${at}/${token}/api/board`), statusOf(`${at}/${secret}/${token}/api/board`)]);
  check("the direct listener answers only the secret address", home === 404 && open === 404 && hidden === 200, `${home} ${open} ${hidden}`);
  const linked = spawnSync(CANVAE, ["link", "--board", board], { encoding: "utf8", env: { ...process.env, SSH_CONNECTION: `10.0.0.9 5000 ${otherHost} 22` } });
  check("canvae link prints the read-only address on the ssh address", linked.stdout.includes(`http://${otherHost}:${direct.port}/${secret}/${token}/`), linked.stdout.trim() || linked.stderr.trim());
  await viewer.close();

  // A workspace with two boards: the copied <token>/<page> link navigates across boards.
  const wsDir = mkdtempSync(join(tmpdir(), "canvae-ws-"));
  const wsRoot = join(wsDir, "lab");
  check("canvae init makes a workspace", spawnSync(CANVAE, ["init", wsRoot, "--title", "Lab"], { encoding: "utf8" }).status === 0);
  spawnSync(CANVAE, ["new", join(wsRoot, "boards", "alpha"), "--title", "Alpha"], { encoding: "utf8" });
  spawnSync(CANVAE, ["new", join(wsRoot, "boards", "beta"), "--title", "Beta"], { encoding: "utf8" });
  const served = spawnSync(CANVAE, ["serve", wsRoot], { encoding: "utf8" });
  check("the workspace serves", served.status === 0, served.stderr.trim());
  const wsPort = (JSON.parse(readFileSync(join(wsRoot, ".canvae", "server.json"), "utf8")) as { port: number }).port;
  const wsOrigin = `http://127.0.0.1:${wsPort}`;
  const alphaDir = join(wsRoot, "boards", "alpha");
  const betaDir = join(wsRoot, "boards", "beta");
  const tokenAlpha = (JSON.parse(readFileSync(join(alphaDir, "board.json"), "utf8")) as { token: string }).token;
  const tokenBeta = (JSON.parse(readFileSync(join(betaDir, "board.json"), "utf8")) as { token: string }).token;
  spawnSync(CANVAE, ["page", "add", "one", "--title", "One", "--board", alphaDir], { encoding: "utf8" });
  spawnSync(CANVAE, ["page", "add", "b", "--title", "Beta", "--board", betaDir], { encoding: "utf8" });
  spawnSync(CANVAE, ["button", "add", "go", "--page", "b", "--label", "To alpha", "--link", `${tokenAlpha}/one`, "--board", betaDir], { encoding: "utf8" });
  const cross = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  cross.on("pageerror", (error) => errors.push(String(error)));
  await cross.goto(`${wsOrigin}/${tokenBeta}/`);
  await cross.locator(".button-face").waitFor({ timeout: 20_000 });
  await cross.locator(".button-face").click();
  await cross.waitForURL((url) => url.pathname.includes(`/${tokenAlpha}/`) && url.searchParams.get("page") === "one", { timeout: 10_000 });
  check("a <token>/<page> link on another board navigates there", true, cross.url());
  await cross.close();
  spawnSync(CANVAE, ["page", "add", "two", "--title", "Two", "--board", alphaDir], { encoding: "utf8" });
  spawnSync(CANVAE, ["page", "add", "three", "--title", "Three", "--board", alphaDir], { encoding: "utf8" });
  const sorter = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  sorter.on("pageerror", (error) => errors.push(String(error)));
  await sorter.goto(`${wsOrigin}/${tokenAlpha}/?page=one`);
  await sorter.locator(".rail-row-wrap").nth(2).waitFor({ timeout: 20_000 });
  const firstRow = (await sorter.locator(".rail-row-wrap").nth(0).boundingBox())!;
  const lastRow = (await sorter.locator(".rail-row-wrap").nth(2).boundingBox())!;
  await sorter.mouse.move(firstRow.x + 30, firstRow.y + firstRow.height / 2);
  await sorter.mouse.down();
  for (let step = 1; step <= 10; step++) await sorter.mouse.move(firstRow.x + 30, firstRow.y + firstRow.height / 2 + ((lastRow.y - firstRow.y + 4) * step) / 10);
  await sorter.waitForTimeout(250);
  const liftedRow = await sorter.locator(".rail-row-wrap.lifted").boundingBox();
  check("a dragged page row follows the pointer", !!liftedRow && Math.abs(liftedRow.y - lastRow.y) < 12, `${firstRow.y} -> ${liftedRow?.y}`);
  await sorter.mouse.up();
  await sorter.waitForFunction(() => document.querySelectorAll(".rail-row-wrap")[2]?.textContent === "One", null, { timeout: 5_000 });
  const savedOrder = (JSON.parse(readFileSync(join(alphaDir, "board.json"), "utf8")) as { pages: string[] }).pages;
  check("dropping a page row saves the new page order", savedOrder.join(",") === "two,three,one", savedOrder.join(","));
  await sorter.waitForTimeout(600);
  const copyShut = await sorter.locator(".panel-copy").boundingBox();
  await sorter.locator(".panel-toggle").click();
  await sorter.waitForTimeout(300);
  const copyOpen = await sorter.locator(".panel-copy").boundingBox();
  check("the right panel opens from its toggle", (await sorter.locator(".panel-toggle").getAttribute("aria-expanded")) === "true" && (await sorter.locator(".panel-lock").count()) === 1, `expanded ${await sorter.locator(".panel-toggle").getAttribute("aria-expanded")}, locks ${await sorter.locator(".panel-lock").count()}, stored ${await sorter.evaluate(() => localStorage.getItem("canvae.panel"))}`);
  await sorter.getByRole("button", { name: "Read only" }).click();
  await sorter.waitForTimeout(300);
  const lockedState = await sorter.evaluate(() => ({ toolbar: document.querySelectorAll(".toolbar").length, readonly: (window as unknown as { __CANVAE_EDITOR__: { getInstanceState(): { isReadonly: boolean } } }).__CANVAE_EDITOR__.getInstanceState().isReadonly, newPage: document.querySelectorAll('[aria-label="New page"]').length > 0 }));
  check("Read only hides the tool row and locks the canvas and the page list", lockedState.toolbar === 0 && lockedState.readonly && !lockedState.newPage, JSON.stringify(lockedState));
  await sorter.getByRole("button", { name: "Read only" }).click();
  await sorter.waitForTimeout(300);
  const unlockedState = await sorter.evaluate(() => ({ toolbar: document.querySelectorAll(".toolbar").length, readonly: (window as unknown as { __CANVAE_EDITOR__: { getInstanceState(): { isReadonly: boolean } } }).__CANVAE_EDITOR__.getInstanceState().isReadonly }));
  check("Read only switched off brings the tool row back and unlocks the canvas", unlockedState.toolbar === 1 && !unlockedState.readonly, JSON.stringify(unlockedState));
  check("the right panel's Copy page reference shows open and shut, in one place", !!copyShut && !!copyOpen && copyShut.x === copyOpen.x && copyShut.y === copyOpen.y, `${JSON.stringify(copyShut)} ${JSON.stringify(copyOpen)}`);
  await sorter.close();
  spawnSync(CANVAE, ["stop", wsRoot], { encoding: "utf8" });
  rmSync(wsDir, { recursive: true, force: true });


  {
  // Posters: 42 WebGL iframe cards on one page. The poster paints blue and the live frame red (it sees "run=" in its address), so a screenshot says which of the two it shows.
  const glHtml = "<body style=\"margin:0\"><canvas id=\"c\" width=\"300\" height=\"160\" style=\"width:100%;height:100%;display:block\"></canvas><script>\nvar live = location.search.indexOf(\"run=\") >= 0;\nvar c = document.getElementById(\"c\");\nvar gl = c.getContext(\"webgl\", {preserveDrawingBuffer: true});\nvar colour = live ? [0.86, 0.16, 0.16] : [0.16, 0.16, 0.86];\nif (gl) { gl.clearColor(colour[0], colour[1], colour[2], 1); gl.clear(gl.COLOR_BUFFER_BIT); }\nelse { var g = c.getContext(\"2d\"); g.fillStyle = live ? \"#dc2a2a\" : \"#2a2adc\"; g.fillRect(0, 0, 300, 160); }\naddEventListener(\"message\", function (e) { if (e.data && e.data.board === \"snapshot\") parent.postMessage({board: \"snapshot\", png: c.toDataURL()}, \"*\"); });\n</script></body>";
  const glScript = (extra: string) => `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "gl.html"), "w").write(${JSON.stringify(glHtml + extra)})\nprint(json.dumps({"html": "gl.html"}))\n`;
  writeFileSync(join(dir, "gl.py"), glScript(""));
  writeFileSync(join(dir, "gl2.py"), glScript("<!-- changed -->"));
  canvae("page", "add", "gl", "--title", "GL");
  for (let i = 0; i < 42; i++) canvae("card", "add", `gl-${i}`, "--page", "gl", "--script", join(dir, "gl.py"), "--x", String((i % 7) * 340), "--y", String(Math.floor(i / 7) * 260), "--w", "300", "--h", "200", "--fixed");
  const posterFiles = () => {
    const cache = join(board, ".canvae", "cache");
    const found: string[] = [];
    for (const name of existsSync(cache) ? readdirSync(cache) : []) for (const file of readdirSync(join(cache, name))) if (file === "poster-clear-298x171@2x.png") found.push(join(cache, name, file));
    return found;
  };
  check("the server renders a poster for each of 42 WebGL cards", await until(() => posterFiles().length >= 42, 120_000), `${posterFiles().length} posters`);
  const pngMagic = async (url: string) => {
    const res = await fetch(url);
    const bytes = new Uint8Array(await res.arrayBuffer());
    return res.status === 200 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? bytes.length : 0;
  };
  check("a poster is served as a PNG", (await pngMagic(`${base}/posters/gl/gl-5.png`)) > 100);
  const pixelOf = async (file: string, x: number, y: number) => {
    const probe = await browser.newPage();
    const data = `data:image/png;base64,${readFileSync(file).toString("base64")}`;
    const rgb = await probe.evaluate(async ({ data, x, y }) => {
      const image = new Image();
      image.src = data;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
    }, { data, x, y });
    await probe.close();
    return rgb;
  };
  const redder = (rgb: number[]) => rgb[0]! > 150 && rgb[2]! < 100;
  const bluer = (rgb: number[]) => rgb[2]! > 150 && rgb[0]! < 100;
  writeFileSync(join(dir, "gl-embed.html"), glHtml);
  canvae("card", "add", "gl-embed", "--page", "gl", "--html", join(dir, "gl-embed.html"), "--x", "0", "--y", "1600", "--w", "300", "--h", "200", "--fixed");
  check("a static HTML card gets a poster too", (await pngMagic(`${base}/posters/gl/gl-embed.png`)) > 100 && existsSync(join(board, ".canvae", "posters")));
  const posterOne = join(dir, "poster-gl-5.png");
  writeFileSync(posterOne, new Uint8Array(await (await fetch(`${base}/posters/gl/gl-5.png`)).arrayBuffer()));
  check("the poster is a picture of the card's own HTML", bluer(await pixelOf(posterOne, 40, 40)), JSON.stringify(await pixelOf(posterOne, 40, 40)));

  const glp = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await glp.addInitScript(coolPages(token, ["gl"]));
  glp.on("pageerror", (error) => errors.push(String(error)));
  const glCamera = (x: number, y: number) => glp.evaluate(({ x, y }) => void (window as unknown as { __CANVAE_EDITOR__: { setCamera(c: { x: number; y: number; z: number }, o: object): void } }).__CANVAE_EDITOR__.setCamera({ x, y, z: 1 }, { immediate: true }), { x, y });
  await glp.goto(`${base}/?page=gl`);
  await glp.locator("[data-card=gl-0]").waitFor({ timeout: 30_000 });
  await glCamera(300, 100);
  await glp.waitForTimeout(1200);
  const frames = () => glp.locator("[data-card^=gl-] iframe").count();
  const loadedPosters = () => glp.evaluate(() => [...document.querySelectorAll<HTMLImageElement>(".card-poster")].filter((img) => img.complete && img.naturalWidth > 0).length);
  check("untouched cards on screen warm up a few at a time, the rest showing posters", (await frames()) >= 1 && (await frames()) <= 6 && (await loadedPosters()) >= 12, `${await frames()} frames, ${await loadedPosters()} posters`);
  check("a card far outside the viewport mounts neither frame nor poster", (await glp.locator("[data-card=gl-41] .card-poster, [data-card=gl-41] iframe").count()) === 0);
  const sizeBefore = (await glp.locator("[data-card=gl-0] .card-body").boundingBox())!;
  const at = (await glp.locator("[data-card=gl-0] .card-body").boundingBox())!;
  await glp.mouse.move(at.x + 60, at.y + 60);
  await glp.locator("[data-card=gl-0] iframe").waitFor({ timeout: 5_000 });
  await glp.waitForTimeout(300);
  const sizeLive = (await glp.locator("[data-card=gl-0] .card-body").boundingBox())!;
  check("hovering a card mounts its live frame", (await glp.locator("[data-card=gl-0] iframe").count()) === 1);
  check("the poster and the live frame are the same size in the same place", JSON.stringify(sizeBefore) === JSON.stringify(sizeLive) && !!(await glp.locator("[data-card=gl-0] iframe").boundingBox()) && Math.abs((await glp.locator("[data-card=gl-0] iframe").boundingBox())!.width - sizeLive.width) < 1, JSON.stringify([sizeBefore, sizeLive]));
  await glp.mouse.move(1390, 790);
  await glCamera(300, -1300);
  await glp.waitForFunction(() => document.querySelectorAll("[data-card=gl-0] iframe").length === 0, null, { timeout: 6_000 });
  await glCamera(300, 100);
  await glp.waitForTimeout(600);
  check("a card that left the screen returns to its poster", (await glp.locator("[data-card=gl-0] .card-poster").count()) === 1);
  const kept = (await glp.locator("[data-card=gl-0] .card-poster").getAttribute("src")) ?? "";
  check("the frame's own snapshot becomes the poster until the output changes", kept.startsWith("data:image/png"), kept.slice(0, 30));
  await glp.mouse.move(at.x + 60, at.y + 60);
  await glp.locator("[data-card=gl-0] iframe").waitFor({ timeout: 5_000 });
  await glp.waitForFunction(() => (document.querySelector("[data-card=gl-0] iframe") as HTMLIFrameElement | null)?.contentDocument?.readyState === "complete", null, { timeout: 10_000 });
  await glp.waitForTimeout(300);
  await glp.mouse.click(at.x + 60, at.y + 60);
  await glp.waitForTimeout(2500);
  check("a card clicked into keeps its live frame", (await glp.locator("[data-card=gl-0] iframe").count()) === 1 && (await glp.locator("[data-card=gl-0].active").count()) === 1);
  await glp.keyboard.press("Escape");
  await glp.mouse.move(1390, 790);
  await glCamera(-1500, -1000);
  await glp.waitForTimeout(1500);
  check("after panning, the cards now on screen show posters", (await glp.locator("[data-card=gl-41] .card-poster").count()) === 1 && (await glp.evaluate(() => { const img = document.querySelector<HTMLImageElement>("[data-card=gl-41] .card-poster"); return !!img && img.complete && img.naturalWidth > 0; })));
  check("after panning, the cards left behind drop theirs", (await glp.locator("[data-card=gl-0] .card-poster, [data-card=gl-0] iframe").count()) === 0);
  // A frame that keeps no buffer of its own and answers no snapshot: red inside the board, blue when the server renders it alone for its poster.
  writeFileSync(join(dir, "gl-quiet.html"), "<body style=\"margin:0\"><canvas id=\"c\" width=\"600\" height=\"374\" style=\"width:100%;height:100%;display:block\"></canvas><script>\nvar c = document.getElementById(\"c\");\nvar gl = c.getContext(\"webgl\");\nvar framed = window.parent !== window;\nif (gl) { gl.clearColor(framed ? 0.86 : 0.16, 0.16, framed ? 0.16 : 0.86, 1); gl.clear(gl.COLOR_BUFFER_BIT); }\n</script></body>");
  canvae("card", "add", "gl-quiet", "--page", "gl", "--html", join(dir, "gl-quiet.html"), "--x", "0", "--y", "2000", "--w", "600", "--h", "400", "--fixed");
  await glp.waitForTimeout(800);
  await glp.mouse.move(1350, 780);
  await glCamera(100, -1900);
  const warmed = await glp.locator("[data-card=gl-quiet] iframe").waitFor({ timeout: 3_000 }).then(() => true, () => false);
  check("a large card in view goes live without the pointer touching it", warmed);
  await glp.waitForTimeout(800);
  const quietAt = (await glp.locator("[data-card=gl-quiet] .card-body").boundingBox())!;
  await glp.mouse.move(quietAt.x + 100, quietAt.y + 100);
  await glp.locator("[data-card=gl-quiet] iframe").waitFor({ timeout: 5_000 });
  await glp.mouse.move(1350, 780);
  await glp.waitForTimeout(3000);
  check("a large card in view stays live after the pointer leaves it", (await glp.locator("[data-card=gl-quiet] iframe").count()) === 1);
  await glCamera(100, -6000);
  const quietSlept = await glp.waitForFunction(() => document.querySelectorAll("[data-card=gl-quiet] iframe").length === 0, null, { timeout: 6_000 }).then(() => true, () => false);
  check("a large card out of view goes back to its poster", quietSlept);
  await glp.evaluate(() => void (window as unknown as { __CANVAE_EDITOR__: { setCamera(c: { x: number; y: number; z: number }, o: object): void } }).__CANVAE_EDITOR__.setCamera({ x: 400, y: -900, z: 0.4 }, { immediate: true }));
  await glp.waitForTimeout(1200);
  const quietPoster = (await glp.locator("[data-card=gl-quiet] .card-poster").getAttribute("src")) ?? "";
  const quietPixel = await glp.evaluate(async (data) => {
    const image = new Image();
    image.src = data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return [...context.getImageData(20, 20, 1, 1).data.slice(0, 3)];
  }, quietPoster);
  check("a card put to sleep takes a picture of its live view as its poster", quietPoster.startsWith("data:image/png") && redder(quietPixel), `${quietPoster.slice(0, 30)} ${JSON.stringify(quietPixel)}`);
  await glCamera(-1500, -1000);
  await glp.getByRole("button", { name: "Fit all cards" }).click();
  await glp.waitForTimeout(1500);
  check("zoomed out far enough that cards are small, no frame is mounted", (await frames()) === 0 && (await loadedPosters()) >= 30, `${await frames()} frames, ${await loadedPosters()} posters`);
  const smallBox = (await glp.locator("[data-card=gl-8] .card-body").boundingBox())!;
  await glp.mouse.move(smallBox.x + 10, smallBox.y + 10);
  await glp.waitForTimeout(500);
  check("a small card stays a poster even under the pointer", (await frames()) === 0, `card ${Math.round(smallBox.width)} px wide`);
  if ((await glp.locator(".panel-toggle[aria-expanded=true]").count()) === 0) await glp.locator(".panel-toggle").click();
  await glp.getByRole("button", { name: "Settings" }).click();
  check("the setting reads off on a page turned cool", !(await glp.getByRole("switch", { name: "Warm up every card on this page" }).isChecked()));
  await glp.getByRole("switch", { name: "Warm up every card on this page" }).check();
  const allWarm = await glp.waitForFunction(() => document.querySelectorAll("[data-card^=gl-] iframe").length >= 42, null, { timeout: 30_000 }).then(() => true, () => false);
  check("the panel's setting warms up every card on the page, small or off screen", allWarm, `${await frames()} frames`);
  await glp.getByRole("switch", { name: "Warm up every card on this page" }).uncheck();
  await glp.keyboard.press("Escape");
  const cooled = await glp.waitForFunction(() => document.querySelectorAll("[data-card^=gl-] iframe").length === 0, null, { timeout: 15_000 }).then(() => true, () => false);
  check("turning the setting off lets them sleep again", cooled, `${await frames()} frames`);
  await glp.close();

  const before = posterFiles().length;
  canvae("card", "set", "gl-3", "--page", "gl", "--script", join(dir, "gl2.py"));
  check("a new output makes the server render a new poster", await until(() => posterFiles().length > before, 30_000), `${before} -> ${posterFiles().length}`);

  const settled = spawnSync(CANVAE, ["settle", "--page", "gl", "--board", board], { encoding: "utf8", env: { ...process.env, CANVAE_PYTHON: PYTHON } });
  check("canvae settle still works on the page of 42 frames", settled.status === 0, settled.stderr.trim() || settled.stdout.trim());
  const shotOut = JSON.parse(spawnSync(CANVAE, ["shot", "--page", "gl", "--card", "gl-0", "--board", board], { encoding: "utf8", env: { ...process.env, CANVAE_PYTHON: PYTHON } }).stdout) as { shot: string };
  const shotSize = readFileSync(shotOut.shot).length;
  const shotPixel = await pixelOf(shotOut.shot, 120, 120);
  check("canvae shot shows the live frame, not the poster", shotSize > 1000 && redder(shotPixel), JSON.stringify(shotPixel));

  }
  {
  // The page grid: a board made by canvae new, agents refused on overlap, canvae space, reflow inside a section, check, migrate-grid.
  const gridBoard = join(dir, "grid-board");
  spawnSync(CANVAE, ["new", gridBoard, "--title", "Grid"], { encoding: "utf8" });
  const gt = (...args: string[]) => spawnSync(CANVAE, [...args, "--board", gridBoard], { encoding: "utf8", env: { ...process.env, CANVAE_PYTHON: PYTHON } });
  gt("serve");
  const gridCard = (pageId: string, id: string) => JSON.parse(readFileSync(join(gridBoard, "pages", pageId, "cards", id, "card.json"), "utf8")) as { x: number; y: number; w: number; h: number; placed?: string };
  writeFileSync(join(dir, "grid-plan.json"), JSON.stringify({ pages: [{ id: "g", title: "Grid", cards: [{ id: "a", text: "first", x: 5, y: 3, w: 350, h: 197, fixed: true }] }] }));
  gt("apply", join(dir, "grid-plan.json"));
  check("an agent's off-grid box is stored on the grid, its width a standard span", JSON.stringify(gridCard("g", "a")) .includes('"x":12,"y":0,"w":336,"h":200'), JSON.stringify(gridCard("g", "a")));
  const onTop = gt("text", "add", "b", "--page", "g", "--text", "second", "--x", "40", "--y", "40", "--w", "360");
  check("a card added on top of another is refused, naming both, the nearest free cell and the space command", onTop.status === 2 && onTop.stderr.includes("b would overlap a") && onTop.stderr.includes("--x") && onTop.stderr.includes("canvae space"), onTop.stderr.trim());
  writeFileSync(join(dir, "grid-plan2.json"), JSON.stringify({ pages: [{ id: "g", title: "Grid", cards: [{ id: "a", x: 12, y: 300 }, { id: "c", text: "third", x: 12, y: 0, w: 360, h: 200, fixed: true }] }] }));
  const passing = gt("apply", join(dir, "grid-plan2.json"));
  check("a plan may pass through an overlap on its way to a clean end", passing.status === 0, passing.stderr.trim());
  writeFileSync(join(dir, "grid-plan3.json"), JSON.stringify({ pages: [{ id: "cols", title: "Columns", cards: [
    { id: "left", text: "L", x: 12, y: 0, w: 456, h: 200, fixed: true },
    { id: "mid", text: "M", x: 492, y: 0, w: 456, h: 200, fixed: true },
    { id: "right", text: "R", x: 972, y: 0, w: 456, h: 200, fixed: true },
    { id: "under", text: "U", x: 492, y: 400, w: 456, h: 80, fixed: true },
  ] }] }));
  gt("apply", join(dir, "grid-plan3.json"));
  gt("space", "--at", "mid", "--right", "4", "--page", "cols");
  check("space --at <middle> --right 4 moves the right column only, by four columns", gridCard("cols", "right").x === 1452 && gridCard("cols", "mid").x === 492 && gridCard("cols", "left").x === 12 && gridCard("cols", "under").x === 492, JSON.stringify([gridCard("cols", "left").x, gridCard("cols", "mid").x, gridCard("cols", "right").x, gridCard("cols", "under").x]));
  gt("space", "--at", "row:30", "--down", "5", "--page", "cols");
  check("space --at row:R --down N moves everything below the line by N rows", gridCard("cols", "under").y === 440 && gridCard("cols", "mid").y === 0, JSON.stringify([gridCard("cols", "under").y, gridCard("cols", "mid").y]));
  writeFileSync(join(dir, "grid-plan4.json"), JSON.stringify({ pages: [{ id: "sec", title: "Sections", cards: [
    { id: "s1", section: true, title: "One", x: 12, y: 0, w: 696, h: 800 },
    { id: "s2", section: true, title: "Two", x: 732, y: 0, w: 696, h: 800 },
    { id: "viewer", text: "viewer", x: 12, y: 40, w: 696, h: 400, fixed: true },
    { id: "below", text: "below the viewer", x: 12, y: 464, w: 696, h: 80, fixed: true },
    { id: "beside", text: "in the next section", x: 732, y: 464, w: 696, h: 80, fixed: true },
  ] }] }));
  gt("apply", join(dir, "grid-plan4.json"));
  gt("card", "set", "viewer", "--h", "240", "--page", "sec");
  check("a card that shrinks moves the cards of its own section only", gridCard("sec", "below").y === 304 && gridCard("sec", "beside").y === 464, JSON.stringify([gridCard("sec", "below").y, gridCard("sec", "beside").y]));
  gt("section", "set", "s2", "--x", "1452", "--page", "sec");
  check("moving a section with the CLI moves its cards", gridCard("sec", "beside").x === 1452, String(gridCard("sec", "beside").x));
  const sectionLine = (id: string) => gt("outline").stdout.split("\n").find((line) => line.trim().startsWith(`${id} `)) ?? "";
  const firstGroup = Number(/"(\d+)\. One"/.exec(sectionLine("s1"))?.[1]);
  check("outline writes each section's group number in front of its title, numbered top to bottom, left to right", firstGroup >= 1 && sectionLine("s2").includes(`"${firstGroup + 1}. Two"`), `${sectionLine("s1")} | ${sectionLine("s2")}`);
  writeFileSync(join(dir, "grid-plan5.json"), JSON.stringify({ pages: [{ id: "cut", title: "Cut", cards: [
    { id: "notes", text: Array.from({ length: 14 }, (_, i) => `line ${i}`).join("\n\n"), x: 12, y: 0, w: 360, h: 40 },
    { id: "blocker", text: "right below", x: 12, y: 64, w: 360, h: 40, fixed: true },
  ] }] }));
  gt("apply", join(dir, "grid-plan5.json"));
  gt("settle", "--page", "cut");
  const cutCheck = gt("check");
  check("a card with no room to grow stays, and check reports it cut off with the space command", gridCard("cut", "notes").h === 40 && cutCheck.stdout.includes("cut-off") && cutCheck.stdout.includes("canvae space --at notes --down"), cutCheck.stdout.split("\n").filter((l) => l.includes("notes")).join(" | "));
  const room = /canvae space --at notes --down (\d+)/.exec(cutCheck.stdout)?.[1] ?? "40";
  gt("space", "--at", "notes", "--down", room, "--page", "cut");
  check("once space is made, the cut-off card grows into it", await until(() => gridCard("cut", "notes").h > 40, 8000), String(gridCard("cut", "notes").h));
  const gbase = `http://127.0.0.1:${(JSON.parse(readFileSync(join(gridBoard, ".canvae", "server.json"), "utf8")) as { port: number }).port}/${(JSON.parse(readFileSync(join(gridBoard, "board.json"), "utf8")) as { token: string }).token}`;
  const gp3 = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  gp3.on("pageerror", (error) => errors.push(String(error)));
  await gp3.goto(`${gbase}/?page=sec`);
  await gp3.locator(".section-title").first().waitFor({ state: "attached", timeout: 20_000 });
  const sectionTitles = await gp3.locator(".section-title").allTextContents();
  check("a section's title on the board starts with its group number", sectionTitles.includes(`${firstGroup}.One`) && sectionTitles.includes(`${firstGroup + 1}.Two`), JSON.stringify(sectionTitles));
  await gp3.close();
  gt("page", "add", "margins", "--title", "Margins");
  gt("section", "add", "outer", "--title", "Outer", "--x", "12", "--y", "0", "--w", "1416", "--h", "560", "--page", "margins");
  gt("section", "add", "inner", "--title", "Inner", "--in", "outer", "--x", "12", "--w", "696", "--h", "480", "--fill", "none", "--border", "#000", "--page", "margins");
  gt("text", "add", "held", "--text", "held", "--x", "12", "--y", "80", "--w", "336", "--h", "80", "--fixed", "--page", "margins");
  check("a section placed --in another starts below the title and its own margin", gridCard("margins", "inner").y === 40, JSON.stringify(gridCard("margins", "inner")));
  const crowding = gt("text", "add", "crowding", "--text", "too close", "--x", "12", "--y", "568", "--w", "336", "--h", "40", "--fixed", "--page", "margins");
  check("a card in a section's margin is refused with the space command that makes room", crowding.status === 2 && crowding.stderr.includes("closer than 8 to the frame of section outer") && crowding.stderr.includes("canvae space --at row:71 --down"), crowding.stderr.trim());
  const beside = gt("section", "add", "beside", "--title", "Beside", "--x", "1452", "--y", "0", "--w", "456", "--h", "200", "--page", "margins");
  check("a section whose frame would come within 8 of another's is refused with the space command", beside.status === 2 && beside.stderr.includes("frames of sections") && beside.stderr.includes("canvae space --at col:13 --right 1"), beside.stderr.trim());
  const mp = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  mp.on("pageerror", (error) => errors.push(String(error)));
  await mp.goto(`${gbase}/?page=margins`);
  await mp.locator(".section-frame").first().waitFor({ state: "attached", timeout: 20_000 });
  await mp.waitForTimeout(800);
  const frames = await mp.$$eval(".section-card", (els) => els.map((el) => {
    const box = el.getBoundingClientRect();
    const frame = el.querySelector(".section-frame")!.getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(el.querySelector(".section-title")!);
    return { title: el.textContent, outset: (frame.width - box.width) / 2 / (box.width / el.clientWidth), titleLeft: (words.getBoundingClientRect().x - box.x) / (box.width / el.clientWidth) };
  }));
  const outerFrame = frames.find((f) => f.title?.endsWith("Outer"));
  const innerFrame = frames.find((f) => f.title?.endsWith("Inner"));
  check("a section's frame is drawn 8 outside its box, a step more for each level it holds, its title on the cards' left edge", Math.round(innerFrame?.outset ?? 0) === 8 && Math.round(outerFrame?.outset ?? 0) === 16 && Math.abs(innerFrame?.titleLeft ?? 9) < 1 && Math.abs(outerFrame?.titleLeft ?? 9) < 1, JSON.stringify(frames));
  await mp.close();
  const plainAdd = gt("section", "add", "plain", "--title", "Plain", "--in", "outer", "--x", "852", "--y", "40", "--span", "5", "--h", "480", "--page", "margins");
  const deeperAdd = gt("section", "add", "deeper", "--title", "Deeper", "--in", "plain", "--x", "852", "--w", "456", "--h", "200", "--page", "margins");
  check("a section holding a section takes one more column beside its sibling, and nests a third level", plainAdd.status === 0 && deeperAdd.status === 0, `${plainAdd.stderr} ${deeperAdd.stderr}`.trim());
  gt("text", "add", "held2", "--text", "held two", "--x", "372", "--y", "80", "--w", "336", "--h", "80", "--fixed", "--page", "margins");
  gt("group", "add", "helds", "held,held2", "--title", "Helds", "--page", "margins");
  const lv = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  lv.on("pageerror", (error) => errors.push(String(error)));
  await lv.goto(`${gbase}/?page=margins`);
  await lv.locator(".section-card", { hasText: "Deeper" }).waitFor({ timeout: 20_000 });
  await lv.waitForTimeout(800);
  const levels = await lv.$$eval(".section-card", (els) => els.map((el) => { const frame = getComputedStyle(el.querySelector(".section-frame")!); return [el.querySelector(".section-name")!.textContent, (el as HTMLElement).dataset.level, frame.backgroundColor, `${frame.borderTopColor} ${frame.borderTopWidth}`]; }));
  const level = (name: string) => levels.find((l) => l[0] === name) ?? [];
  check("sections read by level: a top-level ground (tint, no line), a frame inside it (no fill, ink line), a lighter frame a level deeper", level("Outer")[1] === "ground" && /^rgba\(0, 0, 0, 0\.04\d*\)$/.test(level("Outer")[2] ?? "") && level("Plain")[1] === "frame" && level("Plain")[2] === "rgba(0, 0, 0, 0)" && level("Plain")[3] === "rgb(17, 17, 17) 1px" && level("Deeper")[1] === "inner" && level("Deeper")[3] === "rgb(107, 107, 107) 1px", JSON.stringify(levels));
  const layers = await lv.$$eval(".react-flow__node", (els) => els.map((el) => [(el.querySelector(".section-name")?.textContent ?? el.querySelector(".text-card")?.textContent ?? "").trim(), Number(getComputedStyle(el).zIndex)]));
  const layerOf = (name: string) => layers.find((l) => l[0] === name)?.[1] as number;
  check("a nested section lies over the section holding it, and every card over every section", layerOf("Outer") < layerOf("Plain") && layerOf("Plain") < layerOf("Deeper") && layerOf("Deeper") < layerOf("held"), JSON.stringify(layers));
  await lv.evaluate(() => { (window as unknown as { menus: boolean[] }).menus = []; addEventListener("contextmenu", (e) => (window as unknown as { menus: boolean[] }).menus.push(e.defaultPrevented)); });
  const rightClick = async (x: number, y: number) => { await lv.mouse.click(x, y, { button: "right" }); return lv.evaluate(() => (window as unknown as { menus: boolean[] }).menus.splice(0)); };
  const outerBox = (await lv.locator(".section-card", { hasText: "Outer" }).first().boundingBox())!;
  const plainTitle = (await lv.locator(".section-title", { hasText: "Plain" }).boundingBox())!;
  const onGround = await rightClick(outerBox.x + outerBox.width - 10, outerBox.y + outerBox.height - 6);
  const onTitle = await rightClick(plainTitle.x + plainTitle.width / 2, plainTitle.y + plainTitle.height / 2);
  const heldBox = (await lv.locator(".text-card", { hasText: "held two" }).boundingBox())!;
  await lv.mouse.click(heldBox.x + 20, heldBox.y + 10);
  await lv.locator(".group-frame rect").first().waitFor({ state: "attached", timeout: 5_000 });
  const groupRect = (await lv.locator(".group-frame rect").first().boundingBox())!;
  const heldLeft = (await lv.locator(".text-card", { hasText: "held" }).first().boundingBox())!;
  const scale = heldBox.width / 336;
  check("a group's frame stands 8 outside its cards, as a section's does", Math.abs((heldLeft.x - groupRect.x) / scale - 8) < 1.5 && Math.abs((groupRect.x + groupRect.width - heldBox.x - heldBox.width) / scale - 8) < 1.5, JSON.stringify([groupRect, heldLeft, heldBox, scale]));
  const onFrame = await rightClick(groupRect.x + groupRect.width / 2, groupRect.y);
  await lv.keyboard.press("Escape");
  await lv.mouse.dblclick(heldBox.x + 20, heldBox.y + 10);
  await lv.waitForTimeout(400);
  await lv.mouse.dblclick(heldBox.x + 20, heldBox.y + 10);
  await lv.locator(".text-card.editing textarea").waitFor({ timeout: 5_000 });
  const fieldBox = (await lv.locator(".text-card.editing textarea").boundingBox())!;
  const inField = await rightClick(fieldBox.x + 10, fieldBox.y + 8);
  check("a right-click on a section's ground, a nested section's title or a group's frame opens no browser menu; a text card being edited keeps it", onGround.join() === "true" && onTitle.join() === "true" && onFrame.join() === "true" && inField.join() === "false", JSON.stringify({ onGround, onTitle, onFrame, inField }));
  await lv.close();
  const gp2 = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  gp2.on("pageerror", (error) => errors.push(String(error)));
  await gp2.goto(`${gbase}/?page=cols`);
  await gp2.locator(".text-words", { hasText: "M" }).first().waitFor({ timeout: 20_000 });
  await gp2.getByRole("button", { name: "Fit all cards" }).click();
  await gp2.waitForTimeout(800);
  const leftBox = (await gp2.locator(".text-words", { hasText: /^\s*L\s*$/ }).boundingBox())!;
  const midBox = (await gp2.locator(".text-words", { hasText: /^\s*M\s*$/ }).boundingBox())!;
  await gp2.mouse.click(leftBox.x + leftBox.width / 2, leftBox.y + 6);
  await gp2.waitForTimeout(600);
  await gp2.mouse.move(leftBox.x + leftBox.width / 2, leftBox.y + 6);
  await gp2.mouse.down();
  await gp2.mouse.move(midBox.x + 40, midBox.y + 30, { steps: 12 });
  await gp2.mouse.up();
  check("the user's drag snaps to the grid and may overlap; the card is marked user-placed", await until(() => gridCard("cols", "left").placed === "user", 5000) && (gridCard("cols", "left").x - 12) % 120 === 0 && gridCard("cols", "left").y % 8 === 0, JSON.stringify(gridCard("cols", "left")));
  const userCheck = gt("check");
  check("check lists the user's overlap apart, not as a defect", userCheck.stdout.includes("placed by the user, not defects") && (userCheck.stdout.includes("left and mid overlap") || userCheck.stdout.includes("mid and left overlap")), userCheck.stdout.split("\n").filter((l) => l.includes("overlap")).join(" | "));
  await gp2.close();
  const freeBoard = join(dir, "free-board");
  spawnSync(CANVAE, ["new", freeBoard, "--title", "Free"], { encoding: "utf8" });
  const freeJson = JSON.parse(readFileSync(join(freeBoard, "board.json"), "utf8")) as Record<string, unknown>;
  delete freeJson.grid;
  writeFileSync(join(freeBoard, "board.json"), JSON.stringify(freeJson));
  const ft = (...args: string[]) => spawnSync(CANVAE, [...args, "--board", freeBoard], { encoding: "utf8", env: { ...process.env, CANVAE_PYTHON: PYTHON } });
  ft("serve");
  writeFileSync(join(dir, "free-plan.json"), JSON.stringify({ pages: [{ id: "f", title: "Free", cards: [
    { id: "p", text: "p", x: 0, y: 50, w: 300, h: 100, fixed: true },
    { id: "q", text: "q", x: 324, y: 54, w: 300, h: 100, fixed: true },
    { id: "r", text: "r", x: 702, y: 50, w: 300, h: 100, fixed: true },
    { id: "far", text: "far", x: 3000, y: 2000, w: 300, h: 100, fixed: true },
    { id: "zone", section: true, title: "Zone", x: 0, y: 300, w: 400, h: 300 },
    { id: "half", text: "half in", x: 300, y: 400, w: 300, h: 100, fixed: true },
  ] }] }));
  ft("apply", join(dir, "free-plan.json"));
  const freeCheck = ft("check").stdout;
  const count = (kind: string) => freeCheck.split("\n").filter((l) => l.startsWith(kind)).length;
  check("check reports a near miss, an uneven gap, a card across a section and one off-screen line per page", count("near-miss") >= 1 && freeCheck.includes("q and r are 78 apart") && count("crosses-section") === 1 && count("off-screen") === 1, freeCheck.split("\n").filter((l) => /^(near-miss|gap|crosses|off-screen)/.test(l)).join(" | "));
  const migrated = JSON.parse(ft("migrate-grid").stdout) as { moved: number; unplaced: string[] };
  const afterMigrate = ft("check").stdout;
  check("migrate-grid puts the board on the grid and reports what it could not place", migrated.moved > 0 && !afterMigrate.includes("off-grid") && !afterMigrate.includes("near-miss") && (JSON.parse(readFileSync(join(freeBoard, "board.json"), "utf8")) as { grid?: unknown }).grid !== undefined, `${JSON.stringify(migrated)} ${afterMigrate.split("\n").filter((l) => /off-grid|near-miss/.test(l)).join(" | ")}`);
  ft("stop");
  gt("stop");
  }

  canvae("page", "add", "src", "--title", "Source text");
  writeFileSync(join(dir, "kept.md"), "# Kept in a file\n\nWords that live in kept.md.\n");
  canvae("text", "add", "kept", "--page", "src", "--file", join(dir, "kept.md"), "--x", "12", "--y", "16", "--w", "456");
  const sp = await browser.newPage({ viewport: { width: 1133, height: 744 } });
  sp.on("pageerror", (error) => errors.push(String(error)));
  await sp.goto(`${base}/?page=src`);
  await sp.waitForSelector(".markdown h1", { timeout: 15_000 });
  const keptWords = await standing(sp.locator(".markdown h1"));
  await sp.mouse.dblclick(keptWords.x + 20, keptWords.y + 10);
  const keptEditing = await sp.waitForFunction(() => document.activeElement?.classList.contains("text-edit"), null, { timeout: 10_000 }).then(() => true, () => false);
  await sp.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  await sp.keyboard.type("Typed on the board.");
  await sp.mouse.click(1000, 650);
  check("double-clicking a text block shown from a file edits it and saves into the file", keptEditing && (await until(() => readFileSync(join(dir, "kept.md"), "utf8").endsWith("Typed on the board."))), JSON.stringify(readFileSync(join(dir, "kept.md"), "utf8")));
  await sp.evaluate(() => {
    const editor = (window as unknown as { __CANVAE_EDITOR__: { getCamera(): { x: number; y: number; z: number }; setCamera(c: { x: number; y: number; z: number }, o: { immediate: boolean }): void } }).__CANVAE_EDITOR__;
    const camera = editor.getCamera();
    editor.setCamera({ x: camera.x, y: camera.y, z: 3 }, { immediate: true });
  });
  await sp.waitForFunction(() => (document.querySelector(".text-words") as HTMLElement | null)?.style.zoom === "3", null, { timeout: 5000 }).catch(() => undefined);
  const laid = await sp.evaluate(() => (document.querySelector(".text-words") as HTMLElement).style.cssText);
  check("zoomed in, a text block lays its words out at the zoom and scales them back, so they are drawn sharp", laid.includes("zoom: 3") && laid.includes("scale(0.333"), laid);
  await sp.evaluate(() => localStorage.setItem("canvae.page-dots", "on"));
  await sp.reload();
  await sp.locator(".text-words").first().waitFor({ timeout: 20_000 });
  await sp.click(".rail-toggle");
  const dockWidths = async () => await sp.locator(".dock-page").evaluateAll((buttons) => buttons.map((b) => Math.round(b.getBoundingClientRect().width)));
  await sp.locator(".dock-page").last().waitFor();
  await sp.waitForFunction(() => [...document.querySelectorAll(".dock-page")].every((button) => button.getAnimations().every((one) => one.playState === "finished")));
  const shutWidths = await dockWidths();
  await sp.hover(`.dock-page[aria-label="Source text"]`);
  await sp.waitForTimeout(500);
  const hoverWidth = Math.round((await sp.locator(`.dock-page[aria-label="Source text"]`).boundingBox())!.width);
  check("with the rail shut, the pages are round buttons that widen into their names on hover", shutWidths.length > 1 && shutWidths.every((w) => w === shutWidths[0]) && hoverWidth > shutWidths[0]! + 40, `${JSON.stringify(shutWidths)} -> ${hoverWidth}`);
  await sp.click(".rail-toggle");
  check("opening the rail takes the round page buttons away", (await sp.locator(".dock-page").count()) === 0);
  await sp.close();
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("the browser run finished", false, (error as Error).message.split("\n").slice(0, 6).join(" | "));
} finally {
  await browser.close();
  watcher.kill();
  const stopped = spawnSync(CANVAE, ["stop", "--board", board], { encoding: "utf8" });
  check("canvae stop stops the server", stopped.status === 0 && stopped.stdout.includes("stopped"), stopped.stdout.trim());
  if (!failures) rmSync(dir, { recursive: true, force: true });
  else process.stdout.write(`board kept for a look: ${board}\n`);
}
process.exit(failures ? 1 : 0);
