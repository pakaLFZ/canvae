/**
 * The names canvae gives its own files and settings. Boards and workspaces made before the rename from tabula keep `.tabula/` and `tabula.json`, and settings may still come as TABULA_*: those are read where no canvae name exists, and nothing is moved.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const STATE_DIR = ".canvae";
const LEGACY_STATE_DIR = ".tabula";
export const STATE_DIRS = [STATE_DIR, LEGACY_STATE_DIR];

/** The folder where a board or workspace keeps its state (cache, comments, trash, server.json). */
export function stateDir(root: string): string {
  const current = join(root, STATE_DIR);
  const legacy = join(root, LEGACY_STATE_DIR);
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

/** The file that makes a folder a workspace. */
export function workspaceFile(root: string): string {
  const current = join(root, "canvae.json");
  const legacy = join(root, "tabula.json");
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

/** An environment setting: CANVAE_<name>, else TABULA_<name>. */
export function setting(name: string): string | undefined {
  return process.env[`CANVAE_${name}`] ?? process.env[`TABULA_${name}`];
}

/** True inside a single-file build (bun build --compile), whose own modules live in a virtual file system. */
export const COMPILED = /\$bunfs|~BUN/.test(import.meta.url);

/** A file shipped with canvae (the web app, the manual): beside the executable in a single-file build, else in the source tree. */
export function shipped(...parts: string[]): string {
  return COMPILED ? join(dirname(process.execPath), ...parts) : fileURLToPath(new URL(`../../${parts.join("/")}`, import.meta.url));
}
