/**
 * Copying cards between canvae and other programs (docs/clipboard.md), checked in Chromium against a throwaway board. Run with
 * `bun test/clipboard.ts`. Prints one line per check and exits 1 on any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const main = join(import.meta.dir, "..", "src/cli/main.ts");
const dir = mkdtempSync(join(tmpdir(), "canvae-clipboard-"));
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
const until = async <T>(read: () => T | Promise<T>, ms = 8000): Promise<T> => {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 60))) {
    const found = await read();
    if (found || Date.now() > end) return found;
  }
};
const cardsDir = join(boardDir, "pages", "main", "cards");
const readCard = (id: string) => JSON.parse(readFileSync(join(cardsDir, id, "card.json"), "utf8")) as { title?: string; text?: string; embed?: string; cite?: string; w: number };
const known = new Set<string>();
/** The one card made since the last call. */
const made = () => until(() => {
  const id = readdirSync(cardsDir).find((name) => !known.has(name) && existsSync(join(cardsDir, name, "card.json")));
  if (id) known.add(id);
  return id;
});

const CHART = { kind: "line", x: { label: "Image", data: [0, 1, 2] }, y: { label: "$E$ (eV)" }, series: [{ label: "hop", data: [0, 0.3, 0] }], lines: [{ y: { $var: "level" }, label: "level" }] };
writeFileSync(join(dir, "data.csv"), "1,2\n");
writeFileSync(join(dir, "chart.py"), `import json\nprint(json.dumps({"chart": json.loads(${JSON.stringify(JSON.stringify(CHART))}), "inputs": [${JSON.stringify(join(dir, "data.csv"))}]}))\n`);
writeFileSync(join(dir, "table.py"), 'import json\nprint(json.dumps({"table": {"columns": ["Site", "E"], "rows": [["A & B", 0.31], ["C", None]]}}))\n');
const WORDS = "## Point\n\n**Bold** and $x^2$, costs \\$5, see [here](https://example.org/a)\n\n- one\n   - two";
const plan = { pages: [{ id: "main", title: "Main", variables: { level: { type: "number", min: 0, max: 1, value: 0.2 } }, cards: [
  { id: "words", text: WORDS, x: 12, y: 0, w: 456, h: 160 },
  { id: "chart", title: "Hop", script: join(dir, "chart.py"), x: 492, y: 0, w: 456, h: 320 },
  { id: "table", title: "Energies", script: join(dir, "table.py"), x: 972, y: 0, w: 456, h: 160 },
] }] };

canvae("new", boardDir, "--title", "Clipboard check");
const port = 4800 + Math.floor(Math.random() * 90);
const server = spawn(process.execPath, [main, "serve", boardDir, "--foreground", "--port", String(port)], { stdio: "ignore", cwd: dir });
const { token } = JSON.parse(readFileSync(join(boardDir, "board.json"), "utf8")) as { token: string };
const base = `http://localhost:${port}/${token}`;
const browser = await chromium.launch();
const errors: string[] = [];

type Win = { __CANVAE_EDITOR__: { setCamera(c: object, o: object): void; setSelectedShapes(ids: string[]): void; getSelectedShapes(): { id: string }[]; getPageShapeIds(page: string): string[]; getCurrentPageId(): string } };
interface Held { types: string[]; html: string; text: string; png: number }
try {
  if (!(await until(async () => (await fetch(`${base}/api/board/shell`).catch(() => null))?.ok ?? false, 15_000))) throw new Error("the server did not start");
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  canvae("apply", join(dir, "plan.json"), "--board", boardDir, "--wait");
  for (const card of plan.pages[0]!.cards) known.add(card.id);
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${base}/?page=main`);
  await page.locator('[data-card="chart"] svg').first().waitFor({ timeout: 20_000 });
  await page.evaluate(() => (window as unknown as Win).__CANVAE_EDITOR__.setCamera({ x: 320, y: 60, z: 0.5 }, { immediate: true }));
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const select = (...ids: string[]) => page.evaluate((ids) => {
    const editor = (window as unknown as Win).__CANVAE_EDITOR__;
    (document.activeElement as HTMLElement | null)?.blur();
    editor.setSelectedShapes(editor.getPageShapeIds(editor.getCurrentPageId()).filter((shape) => ids.some((id) => shape.endsWith(`__${id}`))));
  }, ids);
  const held = () => page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type: string) => (item!.types.includes(type) ? await (await item!.getType(type)).text() : "");
    return { types: [...item!.types], html: await read("text/html"), text: await read("text/plain"), png: item!.types.includes("image/png") ? (await item!.getType("image/png")).size : 0 };
  }) as Promise<Held>;
  const put = (html: string, text = "plain") => page.evaluate(([html, text]) => navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html!], { type: "text/html" }), "text/plain": new Blob([text!], { type: "text/plain" }) })]), [html, text]);
  const paste = async (x = 700, y = 700) => {
    await select();
    await page.mouse.move(x, y);
    await page.waitForTimeout(60);
    await page.keyboard.press(`${mod}+v`);
  };
  /** The clipboard's own HTML as another program sees it: without the copy this browser keeps, so a paste reads the clipboard alone. */
  const asOther = async () => {
    const { html } = await held();
    await put(html, "from another program");
  };

  /** The card a paste just made, once the page has selected it: a paste selects its cards when it ends, which would undo a selection made before. */
  const pasted = async () => {
    const id = await made();
    await until(() => page.evaluate((id) => (window as unknown as Win).__CANVAE_EDITOR__.getSelectedShapes().some((shape) => shape.id.endsWith(`__${id}`)), id), 3000);
    return id;
  };

  await select("words");
  await page.keyboard.press(`${mod}+c`);
  const words = await until(async () => (await held()).html && held());
  check("copied words are plain HTML: heading, bold, link, nested list, formula as written", !!words && /<h2>Point<\/h2>/.test(words.html) && /<strong>Bold<\/strong>/.test(words.html) && /<a href="https:\/\/example\.org\/a">/.test(words.html) && /<li>one[\s\S]*<li>two/.test(words.html) && /<span data-math="">\$x\^2\$<\/span>/.test(words.html), words && words.html);
  check("the plain text still names the card", !!words && words.text === `canvae card ${token}/main/words`, words && words.text);
  await asOther();
  await paste();
  const text = await pasted();
  check("and pasted back from outside they are the same words", !!text && readCard(text).text === WORDS, text && readCard(text).text);

  await select("table");
  await page.keyboard.press(`${mod}+c`);
  const table = await until(async () => (await held()).html.includes("<table") && held());
  check("a copied table is an HTML table", !!table && /<th>Site<\/th>/.test(table.html) && /<td>A &#38; B<\/td><td>0\.31<\/td>|<td>A &amp; B<\/td><td>0\.31<\/td>/.test(table.html), table && table.html);
  await asOther();
  await paste();
  const tableCard = await pasted();
  const data = tableCard && JSON.parse(readFileSync(join(cardsDir, tableCard, "data.json"), "utf8"));
  check("and pasted from outside it is a table card with its data beside it", JSON.stringify(data) === '{"table":{"columns":["Site","E"],"rows":[["A & B","0.31"],["C",""]]}}', data);

  await select("chart");
  await page.keyboard.press(`${mod}+c`);
  const chart = await until(async () => (await held()).png > 0 && held());
  const note = chart ? (await page.evaluate((html) => JSON.parse(new DOMParser().parseFromString(html, "text/html").querySelector("[data-clip]")!.getAttribute("data-clip")!), chart.html)) as { chart?: { lines: { y: unknown }[] }; source?: { inputs: { file: string }[] }; place?: string; w: number } : null;
  const size = chart ? await page.evaluate(async (html) => {
    const image = new Image();
    image.src = new DOMParser().parseFromString(html, "text/html").querySelector("img")!.getAttribute("src")!;
    await image.decode();
    return image.naturalWidth;
  }, chart.html) : 0;
  check("a copied chart is a PNG at 450 dots an inch", !!note && Math.abs(size - (note.w * 450) / 96) <= 2, [size, note?.w]);
  check("it carries its data, with the reference line where the variable stands, and what it was drawn from by name only", note?.chart?.lines[0]?.y === 0.2 && note.source?.inputs[0]?.file === "data.csv" && !chart!.html.includes(dir), note);
  check("it says which card it came from", note?.place === `${token}/main/chart`, note?.place);
  await asOther();
  await paste();
  const chartCard = await pasted();
  const state = await until(async () => {
    const view = (await (await fetch(`${base}/api/board/pages/main`)).json()) as { cards: { id: string; state?: { output?: { chart?: unknown }; error?: string } }[] };
    const card = view.cards.find((c) => c.id === chartCard);
    return card?.state?.output ?? card?.state?.error;
  });
  check("and pasted from outside it is a chart again", typeof state === "object" && "chart" in state!, state);
  await page.keyboard.press(`${mod}+z`);
  check("undo takes the pasted card off", !!(await until(() => !existsSync(join(cardsDir, chartCard!, "card.json")))));

  await select("chart");
  await page.keyboard.press(`${mod}+c`);
  await until(async () => (await held()).png > 0);
  await paste();
  const own = await pasted();
  check("the board's own paste of a chart is still a full copy of the card", !!own && existsSync(join(cardsDir, own, "card.py")) && !existsSync(join(cardsDir, own, "data.json")), own);

  const attribute = (value: object) => JSON.stringify({ clip: 1, from: "elsewhere", ...value }).replaceAll('"', "&quot;");
  const png = await page.evaluate(() => Object.assign(document.createElement("canvas"), { width: 40, height: 20 }).toDataURL());
  await put(`<div data-clip="${attribute({ kind: "picture", title: "A slide", w: 640, h: 360 })}"><img src="${png}"></div>`);
  await paste();
  const picture = await pasted();
  check("a picture from another program is an image card with its title and width", !!picture && readCard(picture).title === "A slide" && !!readCard(picture).embed?.endsWith(".png") && readCard(picture).w >= 600, picture && readCard(picture));
  await put("<table><tr><th>a</th></tr><tr><td>H<sub>2</sub>O</td></tr></table>");
  await paste();
  const lone = await pasted();
  check("a table from any program is a table card", !!lone && readFileSync(join(cardsDir, lone, "data.json"), "utf8").includes("H₂O"), lone);
  await page.evaluate(() => navigator.clipboard.writeText("only words"));
  await paste();
  const plain = await pasted();
  check("words with nothing else still make a text block", !!plain && readCard(plain).text === "only words", plain && readCard(plain));
  check("no page errors", !errors.length, errors);
} catch (error) {
  check("the run ended", false, String(error));
} finally {
  await browser.close();
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
