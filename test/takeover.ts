/**
 * What the app does with a canvae that was on a computer before it, in a home of its own: the workspace with the boards is found
 * wherever it lies and no empty one wins, an older server gives its place to this version on the same port while agents go on
 * waiting, a newer one stays, and the older one goes on when this version does not start. Run with `bun test/takeover.ts`.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL("..", import.meta.url));
const home = realpathSync(mkdtempSync(join(tmpdir(), "canvae-home-")));
const env = { ...process.env, HOME: home, CANVAE_HOME: "", TABULA_HOME: "" };
let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}\n`);
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A canvae of another version: this one's files under another number. */
function copy(version: string): string {
  const dir = join(home, "copies", version);
  mkdirSync(join(dir, "web"), { recursive: true });
  for (const name of ["src", "skill", "web/dist"]) cpSync(join(HERE, name), join(dir, name), { recursive: true });
  writeFileSync(join(dir, "package.json"), readFileSync(join(HERE, "package.json"), "utf8").replace(/"version": "[^"]*"/, `"version": "${version}"`));
  symlinkSync(join(HERE, "node_modules"), join(dir, "node_modules"));
  return dir;
}
const main = (dir: string) => join(dir, "src", "cli", "main.ts");
function run(dir: string, ...args: string[]): { out: string; err: string; status: number | null } {
  const done = spawnSync(process.execPath, [main(dir), ...args], { encoding: "utf8", env, cwd: home });
  return { out: done.stdout, err: done.stderr, status: done.status };
}
const versionAt = async (port: number) => ((await (await fetch(`http://127.0.0.1:${port}/api/workspace`)).json()) as { version: string }).version;
const pidOf = (root: string) => (JSON.parse(readFileSync(join(root, ".canvae", "server.json"), "utf8")) as { pid: number }).pid;

const mine = "9.0.0";
const [old, now, newer] = [copy("0.1.0"), copy(mine), copy("9.1.0")];
const port = 4800 + Math.floor(Math.random() * 90);
const real = join(home, "work", "my-boards");
const empty = join(home, "canvae-boards");
run(old, "init", real, "--title", "mine");
run(old, "init", empty, "--title", "canvae");
const board = join(real, "boards", "first");
run(old, "new", board, "--title", "First");

check("the workspace with the boards is found, not the empty one asked for", run(now, "serve", "--find", empty).out.includes(real));
run(now, "stop", real);
run(old, "serve", real, "--port", String(port));
run(old, "page", "add", "main", "--title", "Main", "--board", board);
check("the older one serves", (await versionAt(port)) === "0.1.0");

let heard = "";
const agent: ChildProcess = spawn(process.execPath, [main(now), "watch", "--board", board], { env, cwd: home });
agent.stdout!.on("data", (part) => (heard += part));
let ended: number | null = null;
agent.on("exit", (code) => (ended = code));
await sleep(1200);

const moved = run(now, "serve", "--find", "--take-over");
check("this version takes its place on the same port", (await versionAt(port)) === mine && moved.out.includes(`http://127.0.0.1:${port}/`), moved.out + moved.err);
check("the app is not told that the server is its own to stop", !/^canvae serving /m.test(moved.out));
const pid = pidOf(real);
check("a second start finds it and leaves it", run(now, "serve", "--find", "--take-over").out.includes("already serving") && pidOf(real) === pid);
await sleep(800);
const { token } = JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token: string };
const sent = await fetch(`http://127.0.0.1:${port}/${token}/api/comments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ page: "main", region: null, text: "after the move" }) });
for (let i = 0; i < 150 && !heard.includes("after the move"); i++) await sleep(200);
check("an agent that waited goes on and hears the user", ended === null && heard.includes("after the move"), `${sent.status} ended ${ended} ${heard.slice(0, 160)}`);

check("an older one leaves this version alone", run(old, "serve", "--find", "--take-over", real).out.includes("already serving") && (await versionAt(port)) === mine);
check("a newer one takes over in its turn", run(newer, "serve", "--find", "--take-over").status === 0 && (await versionAt(port)) === "9.1.0");
run(newer, "stop", real);
for (let i = 0; i < 40 && ended === null; i++) await sleep(200);
check("when the server is stopped for good the agent is told at once", ended === 2, String(ended));

run(old, "serve", real, "--port", String(port));
const broken = copy("9.2.0");
writeFileSync(join(broken, "src", "server", "workspace.ts"), `${readFileSync(join(broken, "src", "server", "workspace.ts"), "utf8")}\nWorkspaceServer.prototype.listen = () => Promise.reject(new Error("it does not start"));\n`);
const back = run(broken, "serve", "--find", "--take-over");
check("when the new one does not start the older one goes on", (await versionAt(port).catch(() => "none")) === "0.1.0" && back.out.includes(String(port)) && back.err.includes("the older one goes on"), back.out + back.err);
run(now, "stop", real);
rmSync(home, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
