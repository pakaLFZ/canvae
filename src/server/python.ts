/**
 * The Python of a card script when neither the board nor $CANVAE_PYTHON names one. Python's Windows installer puts no `python3` on the PATH, and `python` only when asked to; its launcher `py` always comes along. Where no Python is installed, Windows' own `python` and `python3` only point to Microsoft's Store, so each is tried once by running it.
 */
import { spawnSync } from "node:child_process";

const WINDOWS = process.platform === "win32";
const NO_PYTHON = 'No Python found. Install it from python.org, or name one in the board\'s settings ("python" in board.json).';
let found: string[] | undefined;

/** Whether this command starts a Python 3. A `py` with no Python to start would install one unasked; that needs the user's word. */
function starts([program, ...args]: string[]): boolean {
  const env = { ...process.env, PYTHON_MANAGER_AUTOMATIC_INSTALL: "false" };
  return spawnSync(program!, [...args, "-c", "import sys; sys.exit(sys.version_info < (3,))"], { env, stdio: "ignore", timeout: 15_000, windowsHide: true }).status === 0;
}

/** The program and its first arguments. What was found holds until it is missing (`missingPython`); where nothing is, `python` fails with Windows' own words. */
export function usualPython(): string[] {
  if (!WINDOWS) return ["python3"];
  found ??= [["python"], ["py", "-3"]].find(starts);
  return found ?? ["python"];
}

/**
 * What to say when a script did not run because Windows has no Python, else the error as it is. Parameters: python, the command; error, what is known; code, how it ended, null when it did not start; stderr, its words.
 * The pointer to the Store ends with 9009, which some runtimes cut to its last byte.
 */
export function missingPython(python: string[], error: string, code: number | null, stderr: string): string {
  const pointer = (code === 9009 || code === 49) && stderr.includes("Microsoft Store");
  const usual = python[0] === "python" || python[0] === "py";
  if (!WINDOWS || !(pointer || (code === null && usual))) return error;
  found = undefined;
  return `${NO_PYTHON}\n${error}`;
}
