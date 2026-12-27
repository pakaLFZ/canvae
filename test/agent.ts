/**
 * What an agent reads from a board: `canvae watch`, `comments --open`, `outline` and `search`, and the page showing an answer given while it was cut off from the server. Run with `bun test/agent.ts`. Prints one line per check and exits 1 on any failure.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { chromium } from "playwright";

const main = join(import.meta.dir, "..", "src/cli/main.ts");
const dir = realpathSync(mkdtempSync(join(tmpdir(), "canvae-agent-")));
const root = join(dir, "work");
const boardDir = join(root, "boards", "agent-check");
const env = { ...process.env, CANVAE_HOME: root };
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${ok || detail === "" ? "" : `  (${JSON.stringify(detail)})`}\n`);
};
const run = (args: string[], cwd = boardDir) => spawnSync(process.execPath, [main, ...args], { encoding: "utf8", cwd, env, timeout: 20_000 });
const canvae = (...args: string[]) => {
  const done = run(args);
  if (done.status !== 0) throw new Error(`canvae ${args.join(" ")}: ${done.stderr}${done.stdout}`);
  return done.stdout;
};
const until = async <T>(read: () => T | Promise<T>, ms = 15_000): Promise<T> => {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 60))) {
    const found = await read();
    if (found || Date.now() > end) return found;
  }
};

interface Line { comment: string; status: string; at: string; text: string; shot: string | null }
interface Saved { id: string; status: string; updatedAt: string; thread: { shot?: string; capture?: string }[] }
const linesOf = (out: string) => out.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line);
/** A `canvae watch` left running, with what it has printed. */
const watching = (...args: string[]) => {
  const child = spawn(process.execPath, [main, "watch", ...args], { cwd: boardDir, env, stdio: ["ignore", "pipe", "pipe"] });
  const held = { child, out: "", err: "", code: null as number | null, lines: () => linesOf(held.out) };
  child.stdout.on("data", (chunk: Buffer) => (held.out += chunk));
  child.stderr.on("data", (chunk: Buffer) => (held.err += chunk));
  child.on("close", (code) => (held.code = code));
  return held;
};

run(["init", root, "--title", "Agent check"], dir);
const port = 4900 + Math.floor(Math.random() * 90);
const origin = `http://127.0.0.1:${port}`;
let server: ChildProcess;
const start = async () => {
  server = spawn(process.execPath, [main, "serve", root, "--foreground", "--port", String(port)], { stdio: "ignore", cwd: dir, env });
  if (!(await until(async () => (await fetch(`${origin}/api/workspace`).catch(() => null))?.ok))) throw new Error("the server did not start");
};
const stop = async () => {
  server.kill();
  await until(() => server.exitCode !== null || server.signalCode !== null);
};
const watchers: ReturnType<typeof watching>[] = [];
let asker: ChildProcess | null = null;
const browser = await chromium.launch();
try {
  await start();
  const { token } = JSON.parse(run(["new", "--title", "Agent check"], root).stdout) as { token: string };
  const base = `${origin}/${token}`;
  const send = async (method: string, path: string, body: object) => (await (await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as Saved;
  const saved = async (id: string) => ((await (await fetch(`${base}/api/comments`)).json()) as Saved[]).find((one) => one.id === id)!;
  const pictured = (id: string) => until(async () => (await saved(id)).thread.every((message) => message.capture));
  const plan = { pages: [{ id: "main", title: "Main", cards: [
    { id: "words", text: "the barrier is low", x: 12, y: 0, w: 336, h: 80, fixed: true },
    { id: "figure", title: "Energy", embed: "https://example.com/", x: 372, y: 0, w: 336, h: 240, fixed: true },
  ] }] };
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  canvae("apply", join(dir, "plan.json"));

  const found = run(["search", "barrier"], root);
  check("search runs from the workspace root with no board named", found.status === 0 && found.stdout.includes('"words"'), found.stderr);

  check("the outline names no figure number while the board shows none", !canvae("outline").includes("Fig."));
  canvae("board", "set", "--figure-numbers");
  const outline = canvae("outline").split("\n");
  check("the outline prints the figure numbers the board shows", outline.some((line) => line.includes("figure ") && line.endsWith('"Fig. 1. Energy"')) && !outline.some((line) => line.includes("words ") && line.includes("Fig.")), outline);
  const unnumbered = run(["board", "set", "--no-figure-numbers"]);
  check("and none again once --no-figure-numbers turns them off", unnumbered.status === 0 && !canvae("outline").includes("Fig."), unnumbered.stderr);

  const cardFile = join(boardDir, "pages", "main", "cards", "figure", "card.json");
  const styled = () => JSON.parse(readFileSync(cardFile, "utf8")) as { tableStyle?: object; columnWidths?: number[] };
  canvae("card", "set", "figure", "--page", "main", "--table-style", '{"border": "grid"}', "--column-widths", "120,auto");
  const wasStyled = !!styled().tableStyle && !!styled().columnWidths;
  const plain = run(["card", "set", "figure", "--page", "main", "--no-table-style", "--no-column-widths"]);
  check("--no-table-style and --no-column-widths clear what was set", wasStyled && plain.status === 0 && !styled().tableStyle && !styled().columnWidths, [plain.stderr, styled()]);
  const bare = run(["var", "add", "alone", "--number", "0,9", "--value", "1", "--page", "main", "--no-control"]);
  check("var add --no-control makes the variable and no card for it", bare.status === 0 && canvae("outline").includes("alone=1") && !/ control /.test(canvae("outline")), bare.stderr);
  canvae("card", "set", "figure", "--page", "main", "--no-fixed");
  check("--no-fixed still takes a switch off", !(JSON.parse(readFileSync(cardFile, "utf8")) as { fixed?: boolean }).fixed);
  canvae("card", "set", "figure", "--page", "main", "--fixed");

  const elsewhere = run(["outline", "--board", token, "--page", "main"], dir);
  check("a copied page's command reads it from any folder", elsewhere.stdout.includes('page main "Main"'), elsewhere.stderr);

  const first = await send("POST", "/api/comments", { page: "main", region: [0, 0, 400, 200], text: "make it red" });
  await pictured(first.id);
  const early = run(["watch", "--once"]);
  const [waiting] = linesOf(early.stdout);
  check("watch prints a comment written before it started, with its picture", early.status === 0 && linesOf(early.stdout).length === 1 && waiting?.text === "make it red" && waiting.status === "open" && !!waiting.shot && existsSync(waiting.shot), early.stdout + early.stderr);
  const [queued] = JSON.parse(canvae("comments", "--open")) as Saved[];
  check("comments --open gives full picture paths", isAbsolute(queued?.thread[0]?.shot ?? "") && existsSync(queued!.thread[0]!.shot!), queued?.thread);

  const second = await send("POST", "/api/comments", { page: "main", region: null, text: "larger" });
  await send("POST", `/api/comments/${second.id}/messages`, { text: "and blue" });
  const live = watching();
  watchers.push(live);
  await until(() => live.lines().some((line) => line.text === "and blue"));
  const texts = live.lines().map((line) => line.text);
  check("comments whose pictures are still being made follow the waiting ones, and no word is lost", texts[0] === "make it red" && texts.filter((text) => text === "make it red").length === 1 && texts.some((text) => text.includes("larger")), texts);

  canvae("comment", "reply", first.id, "--text", "red now");
  let seen = live.lines().length;
  await send("PATCH", `/api/comments/${first.id}`, { status: "open" });
  await until(() => live.lines().length > seen);
  check("a comment moved back to the Queue is printed with the user's words", live.lines().length === seen + 1 && live.lines()[seen]?.comment === first.id && live.lines()[seen]?.status === "open" && live.lines()[seen]?.text === "make it red", live.lines().slice(seen));
  seen = live.lines().length;
  await send("PATCH", `/api/comments/${first.id}`, { rank: 5 });
  await send("PATCH", `/api/comments/${first.id}`, { status: "held" });
  await until(() => live.lines().length > seen);
  await new Promise((r) => setTimeout(r, 300));
  check("one moved to Held is printed too, a change of order is not", live.lines().length === seen + 1 && live.lines()[seen]?.status === "held", live.lines().slice(seen));

  const last = live.lines()[seen]!;
  const between = await send("POST", "/api/comments", { page: "main", region: null, text: "between two runs" });
  await pictured(between.id);
  const missed = run(["watch", "--once", "--since", last.at]);
  check("--since prints what the user changed after that time and nothing older", linesOf(missed.stdout).map((line) => line.text).join() === "between two runs", missed.stdout + missed.stderr);
  const next = watching("--once", "--since", linesOf(missed.stdout)[0]!.at);
  watchers.push(next);
  await new Promise((r) => setTimeout(r, 1500));
  check("with nothing new since then it waits", next.out === "" && next.code === null, next.out);
  canvae("comment", "reply", between.id, "--text", "done");
  await send("POST", `/api/comments/${between.id}/messages`, { text: "one more" });
  await until(() => next.code !== null);
  check("and returns with the user's next words", next.code === 0 && next.lines().map((line) => line.text).join() === "one more", next.out);
  const refused = run(["watch", "--since", "yesterday-ish"]);
  check("a --since that is no time is refused", refused.status === 2 && refused.stderr.includes("--since takes a time"), refused.stderr);

  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await page.goto(`${base}/?page=main`);
  await page.getByRole("button", { name: "Show comments" }).click();
  await page.locator('.thread[data-status="open"]', { hasText: "larger" }).waitFor({ timeout: 10_000 });
  const asking = (asker = spawn(process.execPath, [main, "invite", "--page", "main", "--text", "Look", "--wait"], { cwd: boardDir, env, stdio: ["ignore", "pipe", "pipe"] }));
  const asked = { out: "", err: "", code: null as number | null };
  asking.stdout.on("data", (chunk: Buffer) => (asked.out += chunk));
  asking.stderr.on("data", (chunk: Buffer) => (asked.err += chunk));
  asking.on("close", (code) => (asked.code = code));
  await until(async () => canvae("invitations", "--pending").includes("Look"));
  await new Promise((r) => setTimeout(r, 500));
  await stop();
  await until(() => live.code !== null);
  await until(() => asked.code !== null);
  check("invite --wait says the server has stopped and exits 2, and gives no answer", asked.code === 2 && asked.out === "" && asked.err === `canvae: the server has stopped; start it again with: canvae serve ${root}\n`, asked);
  check("when the server stops, watch says so in one line and exits 2", live.code === 2 && live.err === `canvae: the server has stopped; start it again with: canvae serve ${root}\n`, [live.code, live.err]);
  const file = join(boardDir, ".canvae", "comments", second.id, "comment.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), status: "answered" }));
  await start();
  const answered = await page.locator('.thread[data-status="answered"]', { hasText: "larger" }).waitFor({ timeout: 15_000 }).then(() => true, () => false);
  check("a page that reconnects shows the answer given meanwhile", answered);
  const killed = watching();
  watchers.push(killed);
  await until(() => killed.out);
  server!.kill("SIGKILL");
  await until(() => killed.code !== null);
  check("a server that is killed is reported the same way", killed.code === 2 && killed.err.includes("the server has stopped"), [killed.code, killed.err]);
} catch (error) {
  check("the run ended", false, String(error));
} finally {
  await browser.close();
  for (const one of watchers) one.child.kill();
  asker?.kill();
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
