/**
 * The invitations check: a board in a temporary folder, invitations sent with `tabula invite`, answered in headless
 * Chromium. Run with `bun test/invitations.ts` (TABULA_SHOTS=<dir> keeps the screenshots); one line per check, exit 1 on
 * any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const TABULA = fileURLToPath(new URL("../bin/tabula", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "tabula-invite-"));
const S = process.env.TABULA_SHOTS ?? dir;
mkdirSync(join(S, "shots"), { recursive: true });
const BOARD = join(dir, "board");
spawnSync(TABULA, ["new", BOARD, "--title", "Invitations"], { encoding: "utf8" });
spawnSync(TABULA, ["serve", BOARD, "--port", "0"], { encoding: "utf8" });
const plan = {
  pages: [
    { id: "intro", title: "Introduction", cards: [{ id: "hello", text: "## The question\nWhich cavity holds the CO2 longest?", x: 12, y: 0, w: 456, h: 120 }, { id: "other", text: "Another card on the first page.", x: 492, y: 0, w: 456, h: 120 }] },
    { id: "results", title: "Results", cards: [{ id: "notes", text: "Notes beside the chart.", x: 12, y: 0, w: 456, h: 120 }, { id: "energy", title: "Energy along the band", text: "The barrier is **0.41 eV** from image 0 to image 12.\n\nA second line so the card has some body.", x: 1452, y: 640, w: 456, h: 200 }] },
  ],
};
writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
spawnSync(TABULA, ["apply", join(dir, "plan.json"), "--board", BOARD], { encoding: "utf8" });
const token = JSON.parse(readFileSync(BOARD + "/board.json", "utf8")).token;
const origin = `http://127.0.0.1:${JSON.parse(readFileSync(join(BOARD, ".tabula", "server.json"), "utf8")).port}`;
let failures = 0;
const check = (name: string, ok: boolean | null | undefined, detail = "") => { if (!ok) failures++; console.log((ok ? "pass" : "FAIL") + "  " + name + (detail ? "  (" + detail + ")" : "")); };
const tab = (...a: string[]) => spawnSync(TABULA, [...a, "--board", BOARD], { encoding: "utf8" });
const later = (...a: string[]) => { const p = spawn(TABULA, [...a, "--board", BOARD], { stdio: ["ignore", "pipe", "pipe"] }); let out = ""; p.stdout.on("data", (c) => (out += c)); p.stderr.on("data", (c) => (out += c)); return { done: new Promise<{ code: number | null; out: string }>((r) => p.on("exit", (code) => r({ code, out }))), get out() { return out; } }; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const watcher = (() => { const p = spawn(TABULA, ["watch", "--board", BOARD], { stdio: ["ignore", "pipe", "pipe"] }); const held = { out: "", kill: () => p.kill() }; p.stdout.on("data", (c) => (held.out += c)); return held; })();
await sleep(500);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(origin + "/" + token + "/?page=intro");
await page.locator("[data-shape-id='shape:intro__hello']").waitFor({ timeout: 20000 });
const editorPage = () => page.evaluate(() => (window as any).__TABULA_EDITOR__.getCurrentPageId());
const dialog = page.locator(".invitation[role=alertdialog]");

// 1. invite to a card on another page, Follow
const one = later("invite", "--page", "results", "--card", "energy", "--from", "Claude", "--text", "The barrier here is the one that matters: $E_\\mathrm{a} = 0.41$ eV, **lower** than the other band.", "--wait");
await dialog.waitFor({ timeout: 10000 });
await sleep(400);
await page.screenshot({ path: S + "/shots/1-invite-card.png" });
const text1 = (await dialog.textContent()) ?? "";
check("the dialog names who invites", text1.includes("Claude invites you to look"), text1);
check("the dialog names the page and the card in words", text1.includes("Results") && text1.includes("Energy along the band"));
check("the message is Markdown with math", (await dialog.locator(".katex").count()) >= 1 && (await dialog.locator("strong").count()) === 1);
check("Follow has the focus", await page.evaluate(() => document.activeElement?.textContent?.includes("Follow")));
await dialog.getByRole("button", { name: "Follow" }).click();
await sleep(500);
const ringSeen = (await page.locator(".invitation-ring").count()) === 1;
await sleep(600);
await page.screenshot({ path: S + "/shots/2-followed-ring.png" });
check("Follow switches to the card's page", (await editorPage()) === "page:results", await editorPage());
const box = await page.locator("[data-shape-id='shape:results__energy']").boundingBox();
check("the card is in view after Follow", box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1400 && box.y + box.height <= 860, JSON.stringify(box));
check("the card fills the view comfortably", box && (box.width / 1400 > 0.35 || box.height / 860 > 0.35), JSON.stringify(box));
check("the card is ringed for a moment", ringSeen);
check("the address names the page and card", page.url().includes("page=results") && page.url().includes("card=energy"), page.url());
const r1 = await one.done;
check("invite --wait prints followed", r1.out.includes('"answer": "followed"'), r1.out.trim());
check("the dialog is gone after the answer", (await dialog.count()) === 0);
await sleep(2500);
check("the ring fades away", (await page.locator(".invitation-ring").count()) === 0);

// 2. decline with Not now, Escape, click outside
for (const [how, act] of <[string, () => Promise<unknown>][]>[["Not now", async () => dialog.getByRole("button", { name: "Not now" }).click()], ["Escape", async () => page.keyboard.press("Escape")], ["a click outside", async () => page.mouse.click(30, 830)]]) {
  const run = later("invite", "--page", "intro", "--text", "Decline me by " + how, "--wait");
  await dialog.waitFor({ timeout: 10000 });
  const before = await editorPage();
  await act();
  const r = await run.done;
  check("invite --wait prints declined after " + how, r.out.includes('"answer": "declined"'), r.out.trim());
  check("declining leaves the view where it was (" + how + ")", (await editorPage()) === before);
}

// 3. two queued invitations
tab("invite", "--page", "intro", "--card", "hello", "--text", "First: the question card.");
await sleep(50);
tab("invite", "--page", "results", "--region", "0,0,500,140", "--from", "pi-session", "--text", "Second: a region of the results page.");
await dialog.waitFor();
await sleep(300);
await page.screenshot({ path: S + "/shots/3-two-queued.png" });
check("two pending invitations show a count", (await dialog.locator(".invitation-count").textContent()) === "1 of 2");
check("the oldest shows first", ((await dialog.textContent()) ?? "").includes("First: the question card."));
await dialog.getByRole("button", { name: "Not now" }).click();
await sleep(400);
check("the next one shows after an answer, with no count", ((await dialog.textContent()) ?? "").includes("Second: a region") && (await dialog.locator(".invitation-count").count()) === 0);
check("the second names who invites (--from)", ((await dialog.textContent()) ?? "").includes("pi-session invites you to look"));
check("a region is named in words", ((await dialog.textContent()) ?? "").includes("a marked area"));
await dialog.getByRole("button", { name: "Follow" }).click();
await sleep(500);
check("Follow to a region rings it", (await page.locator(".invitation-ring").count()) === 1);
await sleep(800);
await page.screenshot({ path: S + "/shots/4-region-followed.png" });
check("Follow to a region switches the page", (await editorPage()) === "page:results");

// 4. an invitation made with no browser open
await page.close();
tab("invite", "--page", "intro", "--card", "other", "--text", "Made while no browser was open.");
const page2 = await browser.newPage({ viewport: { width: 1400, height: 860 } });
page2.on("pageerror", (e) => errors.push(String(e)));
await page2.goto(origin + "/" + token + "/?page=results");
const dialog2 = page2.locator(".invitation[role=alertdialog]");
await dialog2.waitFor({ timeout: 15000 });
check("an invitation sent with no browser open shows on load", ((await dialog2.textContent()) ?? "").includes("Made while no browser was open."));
const titled = await page2.evaluate(() => [...document.querySelectorAll("[title]")].map((e) => e.outerHTML.slice(0, 80)));
check("no element has a title attribute", titled.length === 0, titled.join(" | "));
await page2.screenshot({ path: S + "/shots/5-on-load.png" });
await dialog2.getByRole("button", { name: "Follow" }).click();
await sleep(1000);
check("Follow from a fresh load goes to the other page", (await page2.evaluate(() => (window as any).__TABULA_EDITOR__.getCurrentPageId())) === "page:intro");

// 5. timeout
const t0 = Date.now();
const timed = await later("invite", "--page", "intro", "--text", "Nobody answers this one.", "--wait", "--timeout", "2").done;
check("invite --wait --timeout prints timeout", timed.out.includes('"answer": "timeout"') && Date.now() - t0 < 6000, timed.out.trim() + " in " + (Date.now() - t0) + " ms");
await dialog2.waitFor();
check("a timed-out invitation stays pending on the board", ((await dialog2.textContent()) ?? "").includes("Nobody answers this one."));

// 6. the read-only address
const secret = ((await (await fetch(origin + "/api/read-only")).json()) as { secret: string }).secret;
const ro = await browser.newPage({ viewport: { width: 1400, height: 860 } });
ro.on("pageerror", (e) => errors.push(String(e)));
await ro.goto(origin + "/" + secret + "/" + token + "/?page=results");
const dialog3 = ro.locator(".invitation[role=alertdialog]");
await dialog3.waitFor({ timeout: 15000 });
check("the read-only address shows invitations", ((await dialog3.textContent()) ?? "").includes("Nobody answers this one."));
await sleep(500);
await ro.screenshot({ path: S + "/shots/9-read-only.png" });
await dialog3.getByRole("button", { name: "Follow" }).click();
await sleep(1000);
check("Follow on the read-only address moves the view", (await ro.evaluate(() => (window as any).__TABULA_EDITOR__.getCurrentPageId())) === "page:intro");
const stillPending = JSON.parse(tab("invitations", "--pending").stdout) as { text: string }[];
check("an answer on the read-only address changes nothing on the server", stillPending.some((i) => i.text === "Nobody answers this one."));
await ro.reload();
await ro.locator("[data-shape-id]").first().waitFor();
await sleep(1500);
check("the read-only view does not show it again after a reload", (await dialog3.count()) === 0);
await ro.close();
check("the owner's view still shows it", (await dialog2.count()) === 1);

// 7. iPad mini portrait and landscape
const ipad = await browser.newPage({ viewport: { width: 744, height: 1133 }, hasTouch: true });
await ipad.goto(origin + "/" + token + "/?page=results");
await ipad.locator(".invitation").waitFor();
await sleep(400);
await ipad.screenshot({ path: S + "/shots/6-ipad-portrait.png" });
const ib = await ipad.locator(".invitation").boundingBox();
check("the dialog fits an iPad mini in portrait", !!ib && ib.x >= 0 && ib.x + ib.width <= 744 && ib.y + ib.height <= 1133, JSON.stringify(ib));
await ipad.setViewportSize({ width: 1133, height: 744 });
await sleep(300);
await ipad.screenshot({ path: S + "/shots/7-ipad-landscape.png" });
await ipad.locator(".invitation").getByRole("button", { name: "Follow" }).tap();
await sleep(1200);
await ipad.screenshot({ path: S + "/shots/8-ipad-followed.png" });
await ipad.close();

// watch lines
await sleep(300);
const lines = watcher.out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { invitation?: string; answer?: string });
const answers = lines.filter((l) => l.invitation).map((l) => l.answer);
check("tabula watch prints a line per answered invitation", answers.filter((a) => a === "followed").length >= 4 && answers.filter((a) => a === "declined").length >= 4, JSON.stringify(answers));
tab("invite", "--page", "intro", "--text", "Left pending for the listing.");
const all = JSON.parse(tab("invitations").stdout) as { status: string }[];
check("tabula invitations lists pending and answered ones", all.some((i) => i.status === "pending") && all.some((i) => i.status === "followed") && all.some((i) => i.status === "declined"), all.map((i) => i.status).join(","));
const refusedBoth = tab("invite", "--page", "intro", "--card", "hello", "--region", "0,0,10,10", "--text", "x");
check("a card and a region together are refused", refusedBoth.status === 2 && refusedBoth.stderr.includes("not both"), refusedBoth.stderr.trim());
const refusedCard = tab("invite", "--page", "intro", "--card", "nope", "--text", "x");
check("an unknown card is refused by name", refusedCard.status === 2 && refusedCard.stderr.includes("nope"), refusedCard.stderr.trim());
const viaLink = spawnSync(TABULA, ["invite", "--to", token + "/results/energy", "--text", "By link."], { encoding: "utf8", cwd: BOARD });
check("--to takes a link target with a board token", viaLink.status === 0 && (JSON.parse(viaLink.stdout || "{}") as { card?: string }).card === "energy", viaLink.stderr.trim());
const viaToken = spawnSync(TABULA, ["invitations", "--pending", "--board", token], { encoding: "utf8", cwd: BOARD });
check("--board takes a board token", viaToken.status === 0 && (JSON.parse(viaToken.stdout || "[]") as unknown[]).length >= 1, viaToken.stderr.trim());
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
watcher.kill();
const pendingBefore = tab("invitations", "--pending").stdout;
tab("stop");
spawnSync(TABULA, ["serve", BOARD, "--port", "0"], { encoding: "utf8" });
check("pending invitations survive a server restart", tab("invitations", "--pending").stdout === pendingBefore && JSON.parse(pendingBefore).length >= 1);
const stopped = tab("stop");
check("tabula stop stops the server", stopped.status === 0 && stopped.stdout.includes("stopped"), stopped.stdout.trim());
process.exit(failures ? 1 : 0);
