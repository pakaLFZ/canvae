/**
 * How many card scripts run at once. The limit is the server's, shared by all its boards, since they share its machine:
 * `$CANVAE_RUNS_AT_ONCE`, else `"runsAtOnce"` in canvae.json (board.json for a board served alone), else a share of the
 * cores. A board of a workspace may set a lower `"runsAtOnce"` for itself. All are read when the server starts.
 */
import { availableParallelism } from "node:os";
import { Refused, RUNS_AT_ONCE_MAX } from "../core/board.js";

const DEFAULT_LEAST = 4;
const DEFAULT_MOST = 12;
/** One run to this many cores: a login node is shared, and a script may use more than one core itself. */
const CORES_PER_RUN = 4;

/** The limit when none is set. Parameter: cores, how many the process may use. */
export const defaultRuns = (cores = availableParallelism()): number => Math.min(DEFAULT_MOST, Math.max(DEFAULT_LEAST, Math.floor(cores / CORES_PER_RUN)));

/**
 * The server's limit from its settings.
 *
 * @param environment the environment's value, which wins; empty counts as not set.
 * @param file the value in canvae.json or board.json.
 * @returns a whole number from 1 to RUNS_AT_ONCE_MAX; anything else set is refused by name.
 */
export function runsAtOnce(environment: string | undefined, file: unknown): number {
  const fromEnvironment = !!environment?.trim();
  const raw = fromEnvironment ? Number(environment) : file;
  if (raw === undefined || raw === null) return defaultRuns();
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= RUNS_AT_ONCE_MAX) return raw;
  const name = fromEnvironment ? "$CANVAE_RUNS_AT_ONCE" : '"runsAtOnce"';
  throw new Refused(`${name} is a whole number from 1 to ${RUNS_AT_ONCE_MAX}; got ${fromEnvironment ? environment : JSON.stringify(file)}`, `${name} ${fromEnvironment ? "=" : ":"} ${defaultRuns()}, or leave it out`);
}

/** The places for runs. A runner that finds none free is called back when one is, the longest waiting first, so a large board does not keep the others out. */
export class RunPool {
  private active = 0;
  private readonly waiting = new Set<() => void>();

  /** With `opened` false no place is given until `open()`: a server made only to check a folder, never listening, must start no script. */
  constructor(
    readonly limit: number,
    private opened = true,
  ) {}

  /** Give places from now on, first to the runners already waiting. */
  open(): void {
    this.opened = true;
    this.offer();
  }

  /** Take a place, or be called back at `retry` when there may be one. Every place taken is given back once. */
  take(retry: () => void): boolean {
    if (!this.opened || this.active >= this.limit) {
      this.waiting.add(retry);
      return false;
    }
    this.active += 1;
    return true;
  }

  give(): void {
    this.active -= 1;
    this.offer();
  }

  private offer(): void {
    while (this.active < this.limit) {
      const next = this.waiting.values().next().value;
      if (!next) return;
      this.waiting.delete(next);
      next();
    }
  }
}
