/**
 * Checks of what a comment carries from the user's browser: the user's own view captured at the moment of sending (a live frame in a state it reached after loading, a 2D canvas and a WebGL canvas), the region cut from it, and the coordinates of the region on screen, in the card, in the frame's document and the elements under it; the server's headless pictures when the browser's capture fails; and `canvae watch` printing all of it. Run from test/e2e.ts.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";

type Rect = [number, number, number, number];
interface Element { id?: string; tag: string; box: Rect }
interface Message { text: string; capture?: string; captureNote?: string; shot?: string; view?: string; where?: { camera: { x: number; y: number; z: number }; viewport: { width: number; height: number }; devicePixelRatio: number; canvas: Rect; regionPx: Rect | null; cards: { card: string; box: Rect; part: Rect; partPx: Rect; shows: string; frame?: { part: Rect; centre: Element[]; inside: Element[] }; inside?: Element[] }[] } }
interface Comment { id: string; region: Rect | null; thread: Message[] }
interface Context { browser: Browser; origin: string; token: string; board: string; dir: string; canvae: (...args: string[]) => string; check: (name: string, ok: boolean, detail?: string) => void; bin: string; errors: string[] }

const PROBE = `<!doctype html><body style="margin:0;background:#fff"><div id="target" style="position:absolute;left:100px;top:50px;width:80px;height:40px;background:#0000ff">B</div><canvas id="flat" width="200" height="60" style="position:absolute;left:0;top:120px;width:200px;height:60px"></canvas><canvas id="gl" width="200" height="60" style="position:absolute;left:220px;top:120px;width:200px;height:60px"></canvas><div id="edge" style="position:absolute;top:10px;width:40px;height:40px;background:#0000aa"></div><script>window.resized = 0; new ResizeObserver(() => { window.resized += 1; document.getElementById("edge").style.left = (innerWidth - 60) + "px"; }).observe(document.documentElement);document.getElementById("target").addEventListener("click", (e) => { e.target.style.background = "#ff8800"; e.target.textContent = "folded"; }); const flat = document.getElementById("flat").getContext("2d"); flat.fillStyle = "#00aa00"; flat.fillRect(0, 0, 200, 60); const gl = document.getElementById("gl").getContext("webgl"); gl.clearColor(0.8, 0, 0.8, 1); gl.clear(gl.COLOR_BUFFER_BIT);</script></body>`;

const near = (a: number[] | null | undefined, b: number[], within = 1.5) => !!a && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= within);

/** The colour of one pixel of a PNG on disk, read by the browser. */
async function pixel(page: Page, file: string, x: number, y: number): Promise<number[]> {
  const url = `data:image/png;base64,${readFileSync(file).toString("base64")}`;
  return page.evaluate(
    async ([source, px, py]) => {
      const image = new Image();
      image.src = source as string;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const pen = canvas.getContext("2d")!;
      pen.drawImage(image, 0, 0);
      return [...pen.getImageData(Math.round(px as number), Math.round(py as number), 1, 1).data].slice(0, 3);
    },
    [url, x, y] as const,
  );
}

const close = (colour: number[], want: number[]) => colour.every((v, i) => Math.abs(v - want[i]!) <= 40);

async function comments(base: string): Promise<Comment[]> {
  return (await (await fetch(`${base}/api/comments`)).json()) as Comment[];
}

/** Wait until the comment whose first message is `text` has its pictures, and return it. */
async function pictured(base: string, text: string, index = 0): Promise<Comment | undefined> {
  for (let i = 0; i < 80; i++) {
    const found = (await comments(base)).find((c) => c.thread[0]?.text === text);
    if (found?.thread[index]?.capture) return found;
    await new Promise((r) => setTimeout(r, 250));
  }
  return (await comments(base)).find((c) => c.thread[0]?.text === text);
}

/** Open the page at a known camera, change the probe's state with a click, and draw a comment box exactly over its target. */
async function commentOnTarget(page: Page, base: string, text: string): Promise<{ target: Rect; flat: Rect; gl: Rect; edge: Rect; resized: number }> {
  await page.goto(`${base}/?page=main`);
  await page.locator("[data-card=probe]").waitFor({ timeout: 20_000 });
  await page.evaluate(() => (window as unknown as { __CANVAE_EDITOR__: { setCamera(c: object, m: object): void } }).__CANVAE_EDITOR__.setCamera({ x: -2300, y: 40, z: 1.5 }, { immediate: true }));
  await page.locator("[data-card=probe]").hover();
  const frame = page.frameLocator("[data-card=probe] iframe.card-frame:not(.incoming)");
  await frame.locator("#target").waitFor({ timeout: 20_000 });
  await frame.locator("#target").click();
  await frame.locator("#target", { hasText: "folded" }).waitFor({ timeout: 5000 });
  const box = async (selector: string): Promise<Rect> => {
    const b = (await frame.locator(selector).boundingBox())!;
    return [b.x, b.y, b.width, b.height];
  };
  const shown = { target: await box("#target"), flat: await box("#flat"), gl: await box("#gl"), edge: await box("#edge") };
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  const [x, y, w, h] = shown.target;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + w / 2, y + h / 2, { steps: 3 });
  await page.mouse.move(x + w, y + h, { steps: 3 });
  await page.mouse.up();
  await page.locator(".composer textarea").fill(text);
  const resized = await frame.locator("body").evaluate(() => (window as unknown as { resized: number }).resized);
  await page.keyboard.press("Enter");
  return { ...shown, resized };
}

export async function commentViewChecks({ browser, origin, token, board, dir, canvae, check, bin, errors }: Context): Promise<void> {
  const base = `${origin}/${token}`;
  writeFileSync(join(dir, "probe.py"), `import json, os, sys\nr = json.load(sys.stdin)\nopen(os.path.join(r["out_dir"], "probe.html"), "w").write(${JSON.stringify(PROBE)})\nprint(json.dumps({"html": "probe.html"}))\n`);
  canvae("card", "add", "probe", "--page", "main", "--title", "Probe", "--script", join(dir, "probe.py"), "--x", "2400", "--y", "0", "--w", "600", "--h", "260", "--fixed");
  const watch = spawn(bin, ["watch", "--board", board], { stdio: ["ignore", "pipe", "pipe"] });
  let lines = "";
  watch.stdout.on("data", (chunk: Buffer) => (lines += chunk.toString()));
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: 2 });
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    const shown = await commentOnTarget(page, base, "what is this box?");
    const sentAt = Date.now();
    const made = await pictured(base, "what is this box?");
    const message = made?.thread[0];
    const folder = join(board, ".canvae", "comments", made?.id ?? "none");
    check("a comment sent from the board is pictured by the user's own browser", message?.capture === "browser" && !!message.view && existsSync(join(folder, message.view)) && !!message.shot && existsSync(join(folder, message.shot)), `${message?.capture} ${message?.captureNote ?? ""} after ${Date.now() - sentAt} ms`);
    const view = join(folder, message?.view ?? "none");
    const scale = 2;
    const middle = (r: Rect) => [(r[0] + r[2] / 2) * scale, (r[1] + r[3] / 2) * scale] as const;
    const target = await pixel(page, view, ...middle(shown.target));
    const crop = await pixel(page, join(folder, message?.shot ?? "none"), shown.target[2], shown.target[3]);
    check("the view shows a live frame in the state it reached after loading (the clicked box turned orange)", close(target, [255, 136, 0]) && close(crop, [255, 136, 0]), `view ${target} region ${crop}`);
    const flat = await pixel(page, view, ...middle(shown.flat));
    const gl = await pixel(page, view, ...middle(shown.gl));
    check("the view shows a frame's 2D canvas and its WebGL canvas as drawn", close(flat, [0, 170, 0]) && close(gl, [204, 0, 204]), `2d ${flat} webgl ${gl}`);
    const edge = await pixel(page, view, ...middle(shown.edge));
    const resizedAfter = await page.frameLocator("[data-card=probe] iframe.card-frame:not(.incoming)").locator("body").evaluate(() => (window as unknown as { resized: number }).resized);
    check("a zoomed frame is pictured at its own size: its page is never resized and what it lays out to its width stands where it is shown", close(edge, [0, 0, 170]) && resizedAfter === shown.resized, `edge ${edge}, resized ${shown.resized} -> ${resizedAfter}`);
    const where = message?.where;
    check("where holds the camera, the window and its density", where?.camera.z === 1.5 && where.camera.x === -2300 && where.viewport.width === 1400 && where.viewport.height === 800 && where.devicePixelRatio === 2, JSON.stringify(where && { camera: where.camera, viewport: where.viewport, dpr: where.devicePixelRatio }));
    check("the region in window pixels is the box drawn", near(where?.regionPx, shown.target), `${where?.regionPx} vs ${shown.target}`);
    const region = made?.region ?? [0, 0, 0, 0];
    const fromScreen = where ? [(shown.target[0] - where.canvas[0]) / 1.5 + 2300, (shown.target[1] - where.canvas[1]) / 1.5 - 40, shown.target[2] / 1.5, shown.target[3] / 1.5] : [];
    check("the region in board units follows from the camera", near(region, fromScreen, 1.5), `${region} vs ${fromScreen.map((v) => v.toFixed(1))}`);
    const probe = where?.cards.find((c) => c.card === "probe");
    check("the card's part is the region from the card's corner, in board units", !!probe && near(probe.part, [region[0] - probe.box[0], region[1] - probe.box[1], region[2], region[3]], 0.2) && probe.box[0] === 2400 && probe.shows === "live", JSON.stringify(probe && { part: probe.part, box: probe.box, shows: probe.shows }));
    check("the region in the frame's document pixels is the target's box", near(probe?.frame?.part, [100, 50, 80, 40], 1.5), JSON.stringify(probe?.frame?.part));
    check("the element under the region's centre and the first one inside it is the target", probe?.frame?.centre[0]?.id === "target" && probe.frame.inside[0]?.id === "target" && near(probe.frame.inside[0].box, [100, 50, 80, 40], 0.5), JSON.stringify(probe?.frame && { centre: probe.frame.centre[0], inside: probe.frame.inside[0] }));
    for (let i = 0; i < 40 && !lines.includes("what is this box?"); i++) await new Promise((r) => setTimeout(r, 100));
    const line = JSON.parse(lines.split("\n").find((l) => l.includes("what is this box?")) ?? "{}") as { capture?: string; view?: string; regionPx?: number[]; camera?: { z: number }; viewport?: object; devicePixelRatio?: number; inCards?: { frame?: { part: number[] } }[] };
    check("canvae watch prints the capture, the view and every coordinate", line.capture === "browser" && !!line.view?.endsWith(".png") && near(line.regionPx, shown.target) && line.camera?.z === 1.5 && !!line.viewport && line.devicePixelRatio === 2 && near(line.inCards?.[0]?.frame?.part, [100, 50, 80, 40]), JSON.stringify(line).slice(0, 300));

    const table = (await comments(base)).find((c) => c.thread[0]?.text === "is this right?")?.thread[0]?.where?.cards[0];
    check("a card the board draws itself names its elements in card units", table?.shows === "board" && !!table.inside?.some((e) => e.tag === "td"), JSON.stringify(table?.inside?.slice(0, 2)));
    const reply = (await pictured(base, "the whole page looks off", 1))?.thread[1];
    check("a reply written in the panel is pictured by the browser too", reply?.capture === "browser" && !!reply.view, `${reply?.capture} ${reply?.captureNote ?? ""}`);

    const failing = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: 2 });
    await failing.route(/snapdom-.*\.js$/, (route) => route.abort());
    await commentOnTarget(failing, base, "and without the browser's picture?");
    const fallen = (await pictured(base, "and without the browser's picture?"))?.thread[0];
    const fallenFolder = join(board, ".canvae", "comments", (await comments(base)).find((c) => c.thread[0]?.text === "and without the browser's picture?")?.id ?? "none");
    check("when the browser cannot picture the view the server renders the region and the user's view, and says so", fallen?.capture === "server" && !!fallen.captureNote?.includes("could not picture") && !!fallen.view && existsSync(join(fallenFolder, fallen.view)) && !!fallen.shot, `${fallen?.capture} ${fallen?.captureNote} ${fallen?.view}`);
    await failing.close();

    const { secret } = (await (await fetch(`${origin}/api/read-only`)).json()) as { secret: string };
    const viewer = await browser.newPage({ viewport: { width: 1133, height: 744 }, deviceScaleFactor: 2 });
    const fetched: string[] = [];
    viewer.on("request", (request) => fetched.push(request.url()));
    viewer.on("pageerror", (error) => errors.push(String(error)));
    await viewer.goto(`${origin}/${secret}/${token}/?page=main`);
    await viewer.locator("[data-card=probe]").waitFor({ timeout: 20_000 });
    await viewer.waitForTimeout(3500);
    check("the read-only address offers no comment and loads no capture code", (await viewer.getByLabel("Comment on this page").count()) === 0 && !fetched.some((url) => url.includes("snapdom")), fetched.filter((url) => url.includes("snapdom")).join(" "));
    await viewer.close();
  } finally {
    await page.close();
    watch.kill();
    canvae("card", "rm", "probe", "--page", "main");
  }
}
