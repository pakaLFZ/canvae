/**
 * Running card scripts. Each run is a fresh subprocess, so no state survives between runs. The script gets one JSON
 * object on stdin, `{"variables", "page", "card", "out_dir", "board_dir"}` (a copied card's `card` is its original's id and `copy` its own), writes any file it shows into `out_dir`,
 * and prints its output as the last stdout line: `{"image": "<file>"}`, `{"html": "<file>"}` or
 * `{"table": {"columns", "rows"}}`. A finished output is cached under the hash of the script and the values it was
 * given, so moving a slider back to a value already seen shows the result at once. The output may also list
 * `"inputs": [paths]`, the files the script read; the runner keeps the sha256 of the script and of each input, so a
 * card can be traced to its bytes and `canvae check` can say when an input changed after the run.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { cardOutput, chartVariables, COVER_FILE, dependedValues, runs, tableOutput, type Card, type CardOutput } from "../core/board.js";
import type { RunPool } from "./runpool.js";
import type { BoardStore } from "./store.js";
import { writeAtomic } from "./store.js";
import { stateDir } from "../core/names.js";

const STDERR_KEPT = 4000;
const WINDOWS = process.platform === "win32";
/** The Python of a card script when neither the board nor $CANVAE_PYTHON names one: Python's Windows installer puts no `python3` on the PATH. */
export const PYTHON = WINDOWS ? "python" : "python3";
const NO_PYTHON = 'No Python found. Install it from python.org, or name one in the board\'s settings ("python" in board.json).';

export interface CardState {
  key: string;
  running: boolean;
  output: CardOutput | null;
  outputKey: string | null;
  error: string | null;
  seconds: number | null;
  /** Counts the finished runs, so a run that gives the same cache key still reloads the card's frame. */
  run: number;
  trace?: Trace;
  /** Numbers and words the script printed as `"values": {...}`, which text cards of the page show as `{{card.key}}`. */
  values?: Record<string, string | number>;
}

export interface Trace {
  script_sha256: string;
  inputs: { path: string; sha256: string | null }[];
  ran_at: string;
}

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const fileHash = (path: string) => (existsSync(path) ? sha256(readFileSync(path)) : null);

interface Slot {
  state: CardState;
  wanted: string | null;
  force: boolean;
}

export class Runner {
  private slots = new Map<string, Slot>();
  private queue: string[] = [];
  private active = 0;

  constructor(
    private readonly store: BoardStore,
    private readonly python: () => string,
    private readonly changed: (page: string, card: string, state: CardState) => void,
    private readonly pool: RunPool,
  ) {}

  /** How many of this board's scripts may run at once: the server's limit, or the board's own when that is lower. */
  get atOnce(): number {
    return Math.min(this.pool.limit, this.store.board.runsAtOnce ?? Infinity);
  }

  cacheDir(key: string): string {
    return join(stateDir(this.store.root), "cache", key);
  }

  keyOf(card: Card): string {
    const hash = createHash("sha256");
    hash.update(`${card.page}/${card.id}\0`);
    hash.update(this.store.scriptOf(card));
    hash.update("\0");
    hash.update(JSON.stringify(dependedValues(card, this.store.page(card.page))));
    return hash.digest("hex").slice(0, 32);
  }

  state(card: Card): CardState {
    return this.slot(card).state;
  }

  private slot(card: Card): Slot {
    const name = `${card.page}/${card.id}`;
    let slot = this.slots.get(name);
    if (!slot) {
      slot = { state: { key: "", running: false, output: null, outputKey: null, error: null, seconds: null, run: 0 }, wanted: null, force: false };
      this.slots.set(name, slot);
    }
    return slot;
  }

  /** Where a card stands: its script running, waiting to run, or neither. */
  stage(card: Card): "running" | "queued" | "idle" {
    const slot = this.slots.get(`${card.page}/${card.id}`);
    if (slot?.state.running) return "running";
    return slot && slot.wanted !== null ? "queued" : "idle";
  }

  /** The inputs of the card's last run whose bytes differ now (or that are gone). `hashes` keeps the files already read, for a caller that asks about many cards with the same inputs. */
  changedInputs(card: Card, hashes: Map<string, string | null> = new Map()): string[] {
    const trace = this.slots.get(`${card.page}/${card.id}`)?.state.trace;
    const changed: string[] = [];
    for (const { path, sha256: before } of trace?.inputs ?? []) {
      if (!hashes.has(path)) hashes.set(path, fileHash(path));
      if (hashes.get(path) !== before) changed.push(path);
    }
    return changed;
  }

  forget(card: Card): void {
    this.slots.delete(`${card.page}/${card.id}`);
  }

  /** Bring a card up to date: show the cached output for its current values, or queue a run. */
  refresh(card: Card, force = false): void {
    if (!runs(card)) return;
    const slot = this.slot(card);
    const key = this.keyOf(card);
    slot.state.key = key;
    const cached = force ? null : this.cached(key);
    if (cached) {
      slot.state = { ...slot.state, output: cached.output, trace: cached.trace, values: cached.values, outputKey: key, error: null, running: slot.state.running };
      slot.wanted = null;
      this.changed(card.page, card.id, slot.state);
      return;
    }
    slot.wanted = key;
    slot.force ||= force;
    const name = `${card.page}/${card.id}`;
    if (!slot.state.running && !this.queue.includes(name)) this.queue.push(name);
    this.pump();
  }

  private cached(key: string): { output: CardOutput; trace?: Trace; values?: Record<string, string | number> } | null {
    const path = join(this.cacheDir(key), "result.json");
    if (!existsSync(path)) return null;
    try {
      const stored = JSON.parse(readFileSync(path, "utf8"));
      return { output: cardOutput.parse(stored.output), trace: stored.trace, values: stored.values };
    } catch {
      return null;
    }
  }

  /** The first queued card that still wants a run, left at the head of the queue; those that no longer do are dropped. */
  private next(): { card: Card; slot: Slot } | null {
    while (this.queue.length) {
      const name = this.queue[0]!;
      const [page, id] = name.split("/") as [string, string];
      const card = this.store.cards.get(page)?.get(id);
      const slot = this.slots.get(name);
      if (card && slot && slot.wanted !== null) return { card, slot };
      this.queue.shift();
    }
    return null;
  }

  /** Start queued runs while the board and the server have room for them. */
  private readonly pump = (): void => {
    while (this.active < this.atOnce) {
      const next = this.next();
      if (!next || !this.pool.take(this.pump)) return;
      const { card, slot } = next;
      this.queue.shift();
      this.active += 1;
      void this.run(card, slot).finally(() => {
        this.active -= 1;
        const latest = this.store.cards.get(card.page)?.get(card.id);
        if (latest && slot.wanted !== null) this.refresh(latest, slot.force);
        this.pool.give();
        this.pump();
      });
    }
  };

  private async run(card: Card, slot: Slot): Promise<void> {
    const key = this.keyOf(card);
    slot.wanted = null;
    slot.force = false;
    slot.state = { ...slot.state, key, running: true };
    this.changed(card.page, card.id, slot.state);
    const outDir = this.cacheDir(key);
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const request = {
      variables: dependedValues(card, this.store.page(card.page)),
      page: card.page,
      card: card.copyOf ?? card.id,
      ...(card.copyOf ? { copy: card.id } : {}),
      out_dir: outDir,
      board_dir: this.store.root,
    };
    const started = Date.now();
    const script = join(this.store.cardDir(card.page, card.id), card.script);
    const scriptHash = sha256(readFileSync(script));
    const result = await runScript(this.python(), script, request, card.timeout * 1000);
    const seconds = (Date.now() - started) / 1000;
    let output: CardOutput | null = null;
    let trace: Trace | undefined;
    let values: Record<string, string | number> | undefined;
    let error = result.error;
    if (!error) {
      try {
        const { inputs, values: printed, ...raw } = JSON.parse(result.lastLine);
        if (printed !== undefined && (typeof printed !== "object" || printed === null || Array.isArray(printed) || Object.values(printed).some((v) => typeof v !== "string" && typeof v !== "number")))
          throw new Error('"values" is an object of numbers and words, {"name": value}');
        values = printed;
        if (inputs !== undefined && (!Array.isArray(inputs) || inputs.some((input) => typeof input !== "string")))
          throw new Error('"inputs" is a list of the paths of the files the script read');
        output = checkOutput(raw, outDir, Object.keys(this.store.page(card.page).variables));
        const read: Trace["inputs"] = [];
        for (const input of (inputs ?? []) as string[]) {
          const path = resolve(script, "..", input);
          read.push({ path, sha256: fileHash(path) });
        }
        trace = { script_sha256: scriptHash, inputs: read, ran_at: new Date().toISOString() };
      } catch (problem) {
        error = `the last stdout line must be {"image": file}, {"html": file, "cover"?: image}, {"table": {"columns", "rows", "widths"?, "style"?}} or {"chart": {...}}, optionally with "inputs": [paths] and "values": {...}: ${(problem as Error).message}`;
      }
    }
    if (output) {
      writeAtomic(join(outDir, "result.json"), `${JSON.stringify({ output, trace, values, seconds, stderr: result.stderr })}\n`);
      slot.state = { key, running: false, output, outputKey: key, error: null, seconds, run: slot.state.run + 1, trace, values };
    } else {
      slot.state = { ...slot.state, key, running: false, error: `${error}\n${result.stderr}`.trim(), seconds };
    }
    this.changed(card.page, card.id, slot.state);
  }
}

/** A table's mistakes are named by their place (`table.style: Unrecognized key: "colour"`) rather than as a failed match against every output form. */
function parseOutput(raw: unknown): CardOutput {
  if (!(raw && typeof raw === "object" && "table" in raw)) return cardOutput.parse(raw);
  const parsed = tableOutput.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issues: string[] = [];
  for (const issue of parsed.error.issues) issues.push(`${issue.path.join(".")}: ${issue.message}`);
  throw new Error(issues.join("; "));
}

function checkOutput(raw: unknown, outDir: string, variables: string[]): CardOutput {
  const output = parseOutput(raw);
  if ("chart" in output) {
    const missing: string[] = [];
    for (const name of chartVariables(output.chart)) if (!variables.includes(name)) missing.push(name);
    if (missing.length) throw new Error(`the chart's lines name ${missing.join(", ")}, which the page does not declare (it has ${variables.join(", ") || "none"})`);
  }
  const files: string[] = [];
  if ("image" in output) files.push(output.image);
  if ("html" in output) files.push(output.html);
  if ("html" in output && output.cover !== undefined) {
    if (!COVER_FILE.test(output.cover)) throw new Error(`the cover ${output.cover} is not a .png, .jpg, .jpeg, .webp, .gif or .svg file`);
    files.push(output.cover);
  }
  for (const file of files) {
    const full = resolve(outDir, file);
    if (!full.startsWith(resolve(outDir) + sep)) throw new Error(`${file} is outside out_dir`);
    if (!existsSync(full)) throw new Error(`${file} was not written into out_dir`);
  }
  return output;
}

interface ScriptResult {
  lastLine: string;
  stderr: string;
  error: string | null;
}

function runScript(python: string, script: string, request: object, timeoutMs: number): Promise<ScriptResult> {
  return new Promise((done) => {
    const child = spawn(python, [script], { cwd: resolve(script, ".."), stdio: ["pipe", "pipe", "pipe"], windowsHide: true, ...(WINDOWS ? { env: { PYTHONUTF8: "1", ...process.env } } : {}) });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_KEPT)));
    child.on("error", (problem) => {
      clearTimeout(timer);
      const error = `could not start ${python}: ${problem.message}`;
      done({ lastLine: "", stderr, error: WINDOWS && python === PYTHON ? `${NO_PYTHON}\n${error}` : error });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const lines = stdout.trim().split("\n");
      const lastLine = lines[lines.length - 1] ?? "";
      let error = timedOut ? `stopped after ${timeoutMs / 1000} s (the card's timeout)` : code !== 0 ? `exited with code ${code}` : null;
      /* Without a Python, Windows' own `python` only points to its Store and ends with 9009, which some runtimes cut to its last byte. */
      if (WINDOWS && !timedOut && (code === 9009 || code === 49) && stderr.includes("Microsoft Store")) error = `${NO_PYTHON}\n${error}`;
      done({ lastLine, stderr, error });
    });
    child.stdin.on("error", (problem: NodeJS.ErrnoException) => {
      if (problem.code !== "EPIPE") stderr += `\nstdin: ${problem.message}`;
    });
    child.stdin.end(JSON.stringify(request));
  });
}
