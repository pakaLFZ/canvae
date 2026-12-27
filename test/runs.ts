/**
 * Card runs: how many go at once, `canvae wait`, `apply --wait`, `refresh --stale` and a rerun asked for during a run,
 * checked against a throwaway workspace. Run with `bun test/runs.ts` (CANVAE_PYTHON names a Python 3 other than the usual one); one line per
 * check, exit 1 on any failure.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRuns, RunPool, runsAtOnce } from "../src/server/runpool";

const main = join(import.meta.dir, "..", "src/cli/main.ts");
const dir = mkdtempSync(join(tmpdir(), "canvae-runs-"));
const root = join(dir, "work");
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}\n`);
};
const canvae = (args: string[], cwd = root, env: Record<string, string> = {}) => {
  const started = Date.now();
  const run = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", cwd, env: { ...process.env, CANVAE_HOME: root, ...env } });
  return { code: run.status, out: run.stdout, err: run.stderr, seconds: (Date.now() - started) / 1000 };
};
const ok = (args: string[], cwd = root, env: Record<string, string> = {}) => {
  const run = canvae(args, cwd, env);
  if (run.code !== 0) throw new Error(`canvae ${args.join(" ")}: ${run.err}${run.out}`);
  return run.out;
};

/** A script that notes when it starts and ends, sleeps, and prints what its input file holds. */
const script = (sleep: number, input: string) => `import json, sys, time
r = json.load(sys.stdin)
log = open(${JSON.stringify(join(dir, "log.txt"))}, "a")
log.write(f"start {r['card']} {time.time()}\\n"); log.flush()
time.sleep(${sleep})
words = open(${JSON.stringify(input)}).read()
if words == "broken": sys.exit("no such molecule")
log.write(f"end {r['card']} {time.time()}\\n")
print(json.dumps({"table": {"columns": ["words"], "rows": [[words]]}, "inputs": [${JSON.stringify(input)}]}))
`;
type Entry = { what: string; card: string; at: number };
const log = (): Entry[] => readFileSync(join(dir, "log.txt"), "utf8").trim().split("\n").filter(Boolean).map((line) => { const [what, card, at] = line.split(" "); return { what: what!, card: card!, at: Number(at) }; });
const clearLog = () => writeFileSync(join(dir, "log.txt"), "");
const started = () => log().filter((e) => e.what === "start").map((e) => e.card).sort().join();
const most = () => {
  let [now, peak] = [0, 0];
  for (const entry of log().sort((a, b) => a.at - b.at || (a.what === "end" ? -1 : 1))) peak = Math.max(peak, (now += entry.what === "start" ? 1 : -1));
  return peak;
};
const input = (name: string, words: string) => { writeFileSync(join(dir, name), words); return join(dir, name); };
const plan = (ids: string[], sleep: number, inputOf: (id: string) => string) => {
  const cards = ids.map((id, i) => { writeFileSync(join(dir, `${id}.py`), script(sleep, inputOf(id))); return { id, script: `${id}.py`, x: 12, y: i * 104, w: 336, h: 80, fixed: true }; });
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ pages: [{ id: "one", title: "One", cards: [...cards, { id: "words", text: "a text card never runs", x: 492, y: 0, w: 336, h: 80 }] }] }));
  return join(dir, "plan.json");
};
const ids = (count: number, stem = "c") => Array.from({ length: count }, (_, i) => `${stem}${i}`);

check("the default is a share of the cores, 4 to 12", [2, 12, 24, 32, 64, 256].map(defaultRuns).join() === "4,4,6,8,12,12", [2, 12, 24, 32, 64, 256].map(defaultRuns));
check("the environment wins over the file", runsAtOnce("7", 3) === 7 && runsAtOnce(undefined, 3) === 3 && runsAtOnce("", 3) === 3);
const refusal = (environment: string | undefined, file: unknown) => { try { runsAtOnce(environment, file); return ""; } catch (error) { return (error as Error).message; } };
check("a number out of range is refused by the setting's name", refusal("0", null).includes("$CANVAE_RUNS_AT_ONCE") && refusal(undefined, 65).includes('"runsAtOnce"') && refusal("many", null) !== "" && refusal(undefined, 2.5) !== "", refusal("0", null));
{
  const pool = new RunPool(1);
  const order: string[] = [];
  const runner = (name: string, left: number) => { const pump = () => { while (left > 0 && pool.take(pump)) { left -= 1; order.push(name); setTimeout(() => { pool.give(); pump(); }, 1); } }; return pump; };
  runner("big", 5)();
  runner("small", 1)();
  await new Promise((r) => setTimeout(r, 100));
  check("a board with many runs does not keep another waiting", order.indexOf("small") <= 2 && order.length === 6, order);
}

try {
  clearLog();
  ok(["init", root, "--title", "Runs"], dir);
  const config = JSON.parse(readFileSync(join(root, "canvae.json"), "utf8")) as object;
  writeFileSync(join(root, "canvae.json"), JSON.stringify({ ...config, runsAtOnce: 99 }));
  const bad = canvae(["serve"]);
  check("a wrong number in canvae.json stops the start and says what to write", bad.code === 2 && bad.err.includes('"runsAtOnce" is a whole number from 1 to 64; got 99'), bad.err + bad.out);
  writeFileSync(join(root, "canvae.json"), JSON.stringify({ ...config, runsAtOnce: 6 }));
  ok(["serve"]);
  const board = (title: string) => { ok(["new", "--title", title]); return join(root, "boards", title.toLowerCase()); };
  const first = board("First");
  const shared = input("shared.txt", "alpha");
  const own = input("own.txt", "beta");

  const applied = canvae(["apply", plan(ids(12), 1, (id) => (id === "c0" || id === "c1" ? shared : own)), "--wait"], first);
  check("apply --wait returns once every script is over, text cards aside", applied.code === 0 && applied.out.includes("12 cards with a script, none running, 0 failed") && log().filter((e) => e.what === "end").length === 12, applied);
  check("as many run at once as canvae.json says", most() === 6, most());
  const idle = canvae(["wait"], first);
  check("wait returns at once when nothing runs", idle.code === 0 && idle.seconds < 3, idle);

  clearLog();
  const fresh = canvae(["refresh", "--stale", "--wait"], first);
  check("refresh --stale reruns nothing while no input changed", fresh.code === 0 && fresh.out.includes("no card's inputs changed") && started() === "", fresh);
  input("shared.txt", "gamma");
  const stale = canvae(["refresh", "--stale", "--wait"], first);
  check("refresh --stale reruns the cards whose input changed, and only them", stale.code === 0 && started() === "c0,c1" && stale.out.includes("rerunning 2: one/c0, one/c1"), [stale.out, started()]);
  check("and their output is new", ok(["show"], first).includes("gamma") && !canvae(["check"], first).out.includes("stale"));
  check("refresh without --stale says what it is for", canvae(["refresh"], first).code === 2);

  input("shared.txt", "broken");
  const failed = canvae(["refresh", "--stale", "--wait"], first);
  check("wait names the failed cards with what their scripts said last, and exits 1", failed.code === 1 && failed.out.includes("2 failed") && failed.out.includes("one/c0: exited with code 1: no such molecule"), failed);
  const listed = canvae(["wait", "--json"], first);
  check("wait --json gives the same as JSON", listed.code === 1 && (JSON.parse(listed.out) as { over: boolean; failed: unknown[]; atOnce: number }).failed.length === 2 && JSON.parse(listed.out).atOnce === 6, listed.out);
  input("shared.txt", "delta");
  check("a page with no such name is refused", canvae(["wait", "--page", "nope"], first).code === 2);

  const second = board("Second");
  const file = join(second, "board.json");
  ok(["stop"]);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), runsAtOnce: 2 }));
  clearLog();
  ok(["serve"], root, { CANVAE_RUNS_AT_ONCE: "3" });
  canvae(["wait"], first);
  await new Promise((r) => setTimeout(r, 1500));
  check("a server that starts runs each card without an output once", started() === "c0,c1", started());
  clearLog();
  ok(["apply", plan(ids(4, "s"), 1, () => own)], second);
  ok(["apply", plan(ids(6, "f"), 1, () => own), "--prune"], first);
  const late = canvae(["wait", "--timeout", "1"], first);
  check("wait gives up after --timeout, says what is left and exits 3", late.code === 3 && late.out.includes("time is up") && late.seconds < 5, late);
  check("both boards end", canvae(["wait"], first).code === 0 && canvae(["wait"], second).code === 0);
  check("two boards share the server's limit, which the environment set", most() === 3, most());
  const secondOnly = log().filter((e) => e.card.startsWith("s")).sort((a, b) => a.at - b.at || (a.what === "end" ? -1 : 1));
  let [now, peak] = [0, 0];
  for (const entry of secondOnly) peak = Math.max(peak, (now += entry.what === "start" ? 1 : -1));
  check("a board's own lower number holds for that board", peak <= 2 && peak > 0, peak);

  clearLog();
  ok(["card", "run", "f0", "--page", "one"], first);
  await new Promise((r) => setTimeout(r, 500));
  ok(["card", "run", "f0", "--page", "one"], first);
  canvae(["wait"], first);
  check("a rerun asked for while the card runs is not lost", log().filter((e) => e.what === "start").length === 2, log());

  const third = board("Third");
  const words = "Größe 你好";
  writeFileSync(join(dir, "words.py"), `import json, sys\nr = json.load(sys.stdin)\nprint(json.dumps({"table": {"columns": ["${words}"], "rows": [[r["variables"]["name"]]]}}, ensure_ascii=False))\n`);
  ok(["page", "add", "one", "--title", "One"], third);
  ok(["var", "add", "name", "--choice", "Zoë,Łódź", "--value", "Łódź", "--no-control"], third);
  ok(["card", "add", "words", "--script", join(dir, "words.py"), "--depends", "name"], third);
  const told = canvae(["wait"], third);
  const shown = ok(["show"], third);
  check("a script reads and prints words outside ASCII", told.code === 0 && shown.includes(words) && shown.includes("Łódź"), told.out + shown);
  const thirdFile = join(third, "board.json");
  const python = (name: string) => writeFileSync(thirdFile, JSON.stringify({ ...JSON.parse(readFileSync(thirdFile, "utf8")), python: name }));
  python("no-such-python");
  ok(["page", "add", "two", "--title", "Two"], third);
  ok(["card", "run", "words", "--page", "one"], third);
  const other = canvae(["wait"], third);
  check("a Python named in board.json while the server runs is kept and used", other.code === 1 && other.out.includes("could not start no-such-python") && JSON.parse(readFileSync(thirdFile, "utf8")).python === "no-such-python", other);
  if (process.platform === "win32") {
    /* What Windows' own `python` does where none is installed. */
    writeFileSync(join(dir, "pointer.py"), 'import sys\nsys.stderr.write("Python was not found; run without arguments to install from the Microsoft Store")\nsys.exit(9009)\n');
    python("");
    ok(["card", "add", "pointer", "--script", join(dir, "pointer.py"), "--page", "two"], third);
    canvae(["wait"], third);
    const none = ok(["show"], third);
    check("without a Python the card says what to do, with Windows' own words below", none.includes("No Python found. Install it from python.org") && none.includes("Python was not found"), none);
    const folders = (process.env.PATH ?? "").split(";").filter(Boolean);
    const picked = (path: string[]) => {
      const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH")), PATH: path.join(";") };
      return spawnSync(process.execPath, ["-e", `import { usualPython } from ${JSON.stringify(join(import.meta.dir, "..", "src/server/python.ts"))}; console.log(usualPython().join(" "))`], { encoding: "utf8", env }).stdout.trim();
    };
    const pointers = folders.filter((folder) => /WindowsApps/i.test(folder));
    const launcher = folders.filter((folder) => existsSync(join(folder, "py.exe")));
    check("python is the usual one", picked(folders) === "python", picked(folders));
    if (launcher.length) check("where python is only the pointer to the Store, py runs", picked([...pointers, ...launcher]) === "py -3", picked([...pointers, ...launcher]));
    check("with neither, python is left to say so", picked(pointers) === "python", picked(pointers));
  }
} catch (error) {
  check("the run finished", false, (error as Error).message);
} finally {
  canvae(["stop"]);
  await new Promise((r) => setTimeout(r, 500));
  try { rmSync(dir, { recursive: true, force: true }); } catch { process.stdout.write(`left behind: ${dir}\n`); }
}
process.exit(failures ? 1 : 0);
