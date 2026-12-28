/** Finds the workspace a person already has on this computer, so the app opens that one instead of making an empty one beside it (user, 2026-12-28). */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setting } from "../core/names.js";

/** How many folders deep boards lie in a workspace: projects, folders in them, the board. */
const DEEP = 4;

const folders = (dir: string): string[] => {
  const found: string[] = [];
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory() && !entry.name.startsWith(".")) found.push(join(dir, entry.name));
  } catch {
    return [];
  }
  return found;
};

/** How many boards a workspace holds. */
export function boardsIn(root: string): number {
  let count = 0;
  const look = (dir: string, left: number) => {
    if (existsSync(join(dir, "board.json"))) return void (count += 1);
    if (left) for (const each of folders(dir)) look(each, left - 1);
  };
  look(join(root, "boards"), DEEP);
  return count;
}

/** Where programs put what they throw away; a workspace there is a try-out, never the user's. */
const PASSING = /^(\/private)?(\/tmp|\/var\/tmp|\/var\/folders)\//;

/** The folders canvae servers of this user serve now, read from what their processes were started with. */
function served(): string[] {
  if (process.platform === "win32") return [];
  const listed = spawnSync("ps", ["-u", String(process.getuid!()), "-o", "args="], { encoding: "utf8" }).stdout ?? "";
  const found: string[] = [];
  for (const line of listed.split("\n")) {
    const dir = /(?:cli\/main\.ts|canvae) serve (\/.+?) --foreground/.exec(line)?.[1];
    if (dir && !PASSING.test(dir)) found.push(dir);
  }
  return found;
}

const isWorkspace = (dir: string) => existsSync(join(dir, "canvae.json")) || existsSync(join(dir, "tabula.json"));

/** Of some folders, the workspace with the most boards, the first of equals; undefined when none has any. */
function fullest(places: string[]): string | undefined {
  const seen = new Set<string>();
  let best: { root: string; boards: number } | undefined;
  for (const place of places) {
    if (!place || !isWorkspace(place)) continue;
    const root = realpathSync(place);
    if (seen.has(root)) continue;
    seen.add(root);
    const boards = boardsIn(root);
    if (boards > (best?.boards ?? 0)) best = { root, boards };
  }
  return best?.root;
}

/** The user's workspace: the one asked for if it has boards, else the fullest in the home folder (or named by $CANVAE_HOME), else the fullest a server of theirs serves elsewhere; undefined when there are no boards anywhere. */
export function findWorkspace(asked?: string): string | undefined {
  if (asked && boardsIn(resolve(asked))) return resolve(asked);
  const home = homedir();
  const places = [setting("HOME") ?? "", join(home, "canvae-boards"), join(home, "tabula-boards")];
  for (const near of folders(home)) places.push(near, ...folders(near));
  return fullest(places) ?? fullest(served());
}

/** What a process was started with, or null where the system does not say. */
export function startedWith(pid: number): string[] | null {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
  } catch {
    if (process.platform === "win32") return null;
    const line = spawnSync("ps", ["-ww", "-o", "args=", "-p", String(pid)], { encoding: "utf8" }).stdout?.trim();
    return line ? line.split(" ") : null;
  }
}

/** Whether version `a` comes before `b`; a server from before versions were told has none and comes before every other. */
export function older(a: string, b: string): boolean {
  const [x, y] = [a.split("."), b.split(".")];
  for (let i = 0; i < 3; i++) {
    const [m, n] = [Number(x[i] || -1), Number(y[i] || -1)];
    if (m !== n) return m < n;
  }
  return false;
}
