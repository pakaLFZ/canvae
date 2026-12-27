/**
 * The desktop app's own screen, its list of devices and the strip over a board whose device is away, checked in a headless browser with a stand-in for the app's Rust side. Run with `bun test/devices.ts`; BROWSER=webkit uses WebKit, SHOTS=<folder> keeps screenshots. Prints one line per check and exits 1 on any failure.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, type Page } from "playwright";

const root = join(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "canvae-devices-"));
const boardDir = join(dir, "board");
const shots = process.env.SHOTS;
const port = 4900 + Math.floor(Math.random() * 90);
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${detail})`}\n`);
};
const canvae = (...args: string[]) => {
  const run = spawnSync(process.execPath, [join(root, "src/cli/main.ts"), ...args], { encoding: "utf8", cwd: dir });
  if (run.status !== 0) throw new Error(`canvae ${args.join(" ")}: ${run.stderr}${run.stdout}`);
};
const until = async (test: () => boolean | Promise<boolean>, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await test()) return true;
  return test();
};
const answers = () => fetch(`http://127.0.0.1:${port}/api/workspace`).then((r) => r.json() as Promise<{ version?: string }>, () => null);
const serve = async () => {
  const child = spawn(process.execPath, [join(root, "src/cli/main.ts"), "serve", boardDir, "--foreground", "--port", String(port)], { stdio: "ignore", cwd: dir });
  await until(async () => !!(await answers()));
  return child;
};
const end = async (child: ChildProcess) => {
  child.kill("SIGKILL");
  await until(async () => !(await answers()));
};

const local = { id: "local", name: "This computer", kind: "local", place: "~/canvae-boards", state: "idle", error: "", step: "", question: null, again: false, advice: null as string | null };
const lab = { ...local, id: "lab", name: "lab", kind: "ssh", place: "lab:~/canvae-boards" };
const SCREEN = Bun.serve({ port: 0, hostname: "localhost", fetch: () => new Response(Bun.file(join(root, "desktop/loading/index.html"))) });
const browser = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();

/** A window of the app: its injected scripts, and a stand-in that answers with the states given and writes down what is asked of it. */
async function open(url: string, lab: object): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.addInitScript((states) => {
    const app = { states, found: ["gpu", "spare"], asked: [] as string[] };
    const answer: Record<string, () => unknown> = {
      device_states: () => app.states,
      devices_get: () => ({ chosen: "lab", devices: app.states.devices.map((d) => ({ id: d.id, name: d.name, kind: d.kind, alias: d.id === "lab" ? "lab" : "" })) }),
      hosts_found: () => app.found,
      host_key_scan: () => [{ host: "lab", kind: "ED25519", fingerprint: "SHA256:abc", line: "lab ssh-ed25519 AAAA" }],
    };
    Object.assign(window, { app, __TAURI_INTERNALS__: { invoke: async (cmd: string, args: object) => {
      if (answer[cmd]) return structuredClone(answer[cmd]!());
      app.asked.push(`${cmd} ${JSON.stringify(args ?? {})}`);
    } } });
  }, { chosen: "lab", devices: [local, lab as typeof local] });
  for (const file of ["desktop-style", "desktop"]) await page.addInitScript({ path: join(root, "desktop/inject", `${file}.js`) });
  await page.goto(url);
  return page;
}
const turn = (page: Page, change: object) => page.evaluate((change) => Object.assign((window as never as { app: { states: { devices: object[] } } }).app.states.devices[1]!, change), change);
const asked = (page: Page) => page.evaluate(() => (window as never as { app: { asked: string[] } }).app.asked.join("\n"));
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const screen = await open(String(SCREEN.url), { ...lab, state: "connecting" });
await until(() => screen.getByText("Connecting to lab").isVisible());
check("while it connects the screen says so and offers another device", await button(screen, "Change device").isVisible() && !(await button(screen, "Reconnect").isVisible()));
await turn(screen, { state: "failed", again: true, error: "ssh: connect to host lab port 22: Operation timed out" });
check("a device that can't be reached is named", await until(() => screen.getByText("Can't reach lab").isVisible()));
check("both ways on are there", await button(screen, "Reconnect").isVisible() && await button(screen, "Change device").isVisible());
await shot(screen, "away");
await button(screen, "Reconnect").click();
check("Reconnect asks the app", (await asked(screen)).includes('device_retry {"id":"lab"}'));
await button(screen, "Change device").click();
const list = screen.getByRole("dialog", { name: "Change device" });
check("Change device lists this computer and the hosts of the ssh settings", await until(async () => (await list.innerText()).includes("Found in your ssh settings")) && /This computer[\s\S]*lab[\s\S]*gpu[\s\S]*spare/.test(await list.innerText()), await list.innerText());
await shot(screen, "change-device");
await list.getByRole("menuitem", { name: "gpu" }).click();
check("a found host opens in one click", (await asked(screen)).includes('host_open {"alias":"gpu"}'));
await screen.keyboard.press("Escape");
check("Escape closes the list", !(await list.isVisible()));
await turn(screen, { state: "failed", again: false, error: "cannot run ssh: program not found", advice: "Windows' OpenSSH client is missing. Add it in Settings, System, Optional features." });
const size = (text: string) => screen.getByText(text).evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
check("a missing ssh says what to do, with the reason small below it", await until(() => screen.getByText("Add it in Settings, System, Optional features.").isVisible()) && await size("program not found") < await size("Optional features"));
await shot(screen, "no-ssh");
await turn(screen, { state: "failed", again: false, advice: null, error: "Host key verification failed." });
await until(() => button(screen, "Fetch host key").isVisible());
await button(screen, "Fetch host key").click();
check("an unknown host shows its fingerprint before it is trusted", await until(() => screen.getByText("SHA256:abc").isVisible()) && !(await asked(screen)).includes("host_key_trust"));
await shot(screen, "host-key");
await button(screen, "Trust this host").click();
check("trusting is the user's click", await until(async () => (await asked(screen)).includes("host_key_trust")));
await turn(screen, { state: "asks", question: { what: "setup" }, error: "" });
check("setting up is one question", await until(() => screen.getByText("Set up canvae on lab?").isVisible()) && await screen.getByText("no admin rights needed").isVisible());
await shot(screen, "set-up");
await button(screen, "Set up").click();
check("yes sets it up", (await asked(screen)).includes('device_setup {"id":"lab","yes":true}'));
await turn(screen, { state: "connecting", question: null, step: "Copying canvae to lab" });
check("the steps are shown", await until(() => screen.getByText("Copying canvae to lab").isVisible()));
await turn(screen, { state: "asks", step: "", question: { what: "update" } });
await until(() => screen.getByText("Update canvae on lab?").isVisible());
await button(screen, "Not now").click();
check("an older canvae can go on", (await asked(screen)).includes('device_setup {"id":"lab","yes":false}'));
await turn(screen, { state: "connected", question: null });
check("once connected it goes to the board", await until(async () => (await asked(screen)).includes('device_open {"id":"lab"}')));

canvae("new", boardDir, "--title", "Away check");
let server = await serve();
check("the server says its version", (await answers())?.version === (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version);
canvae("page", "add", "main", "--title", "Main", "--board", boardDir);
canvae("text", "add", "note", "--text", "still here", "--x", "12", "--y", "80", "--page", "main", "--board", boardDir);
const { token } = JSON.parse(readFileSync(join(boardDir, "board.json"), "utf8")) as { token: string };
const board = await open(`http://127.0.0.1:${port}/${token}/`, { ...lab, state: "connected" });
await board.getByText("still here").waitFor();
check("a connected board has no strip", !(await board.locator("#cvd-toast").count()));
await end(server);
await turn(board, { state: "failed", again: true, error: "the connection was lost" });
check("a lost connection is said over the board", await until(() => board.getByText("Can't reach lab").isVisible()));
check("the board stays readable", await board.getByText("still here").isVisible());
check("the strip has both ways on", await button(board, "Reconnect").isVisible() && await button(board, "Change device").isVisible());
check("it is said once", !(await board.locator(".problem").isVisible()));
const box = board.getByRole("textbox", { name: "Comment on this page" });
if (!(await box.isVisible())) await board.locator(".panel-toggle").click();
await box.fill("typed while away");
await box.press("Enter");
await shot(board, "board-away");
server = await serve();
await turn(board, { state: "connected", again: false, error: "" });
check("a comment typed meanwhile is sent once it is back", await until(async () => JSON.stringify(await (await fetch(`http://127.0.0.1:${port}/${token}/api/comments`)).json()).split("typed while away").length === 2));
check("the strip goes", await until(async () => !(await board.locator("#cvd-toast").count())));

await browser.close();
await end(server);
await SCREEN.stop(true);
rmSync(dir, { recursive: true, force: true });
process.stdout.write(failures ? `${failures} failed\n` : "all passed\n");
process.exit(failures ? 1 : 0);
