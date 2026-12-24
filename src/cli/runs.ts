/** `canvae wait`: block until no script of the board is queued or running, then name the failed cards. */
import { Refused } from "../core/board.js";
import type { RunsView } from "../server/runs.js";

const POLL_MS = 300;
/** Exit codes: 1 when a card failed, as `canvae check`; 3 when the time ran out first. */
const FAILED = 1;
const TIMED_OUT = 3;

const some = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join(", ")} and ${names.length - 8} more` : names.join(", "));

function report(view: RunsView, over: boolean): void {
  if (!over) process.stdout.write(`time is up: ${view.running.length} running (${some(view.running)}), ${view.queued.length} queued\n`);
  else process.stdout.write(`${view.cards} cards with a script, none running, ${view.failed.length} failed\n`);
  for (const { page, card, error } of view.failed) process.stdout.write(`failed          ${page}/${card}: ${error}\n                fix: its script, then canvae card run ${card} --page ${page}\n`);
}

/**
 * Wait for the board's runs and print how they ended.
 *
 * @param ask fetches the board's runs from its server.
 * @param options timeout in seconds (none: as long as it takes), and whether to print JSON.
 * @returns the exit code: 0, FAILED or TIMED_OUT.
 */
export async function waitForRuns(ask: () => Promise<RunsView>, { timeout, json }: { timeout?: number; json?: boolean }): Promise<number> {
  if (timeout !== undefined && timeout < 0) throw new Refused(`--timeout is a number of seconds; got ${timeout}`, "canvae wait --timeout 600");
  const end = timeout === undefined ? Infinity : Date.now() + timeout * 1000;
  let view = await ask();
  while (view.running.length + view.queued.length && Date.now() < end) {
    await new Promise((done) => setTimeout(done, Math.min(POLL_MS, Math.max(0, end - Date.now()))));
    view = await ask();
  }
  const over = !view.running.length && !view.queued.length;
  if (json) process.stdout.write(`${JSON.stringify({ over, ...view }, null, 2)}\n`);
  else report(view, over);
  return !over ? TIMED_OUT : view.failed.length ? FAILED : 0;
}
