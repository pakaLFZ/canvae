/** What a board's runs stand at, and the rerun of the cards whose inputs changed: the answers behind `canvae wait` and `canvae refresh --stale`. */
import { runs, type Card } from "../core/board.js";
import type { Runner } from "./runner.js";
import type { BoardStore } from "./store.js";

export interface RunsView {
  /** Cards with a script in the pages asked about. */
  cards: number;
  running: string[];
  queued: string[];
  failed: { page: string; card: string; error: string }[];
  /** How many scripts this board may run at once. */
  atOnce: number;
}

/** The cards with a script on a page, or on every page. An unknown page is refused by the store. */
function scriptCards(store: BoardStore, page?: string): Card[] {
  const pages = page === undefined ? store.board.pages : [store.page(page).id];
  return pages.flatMap((id) => store.cardsOf(id).filter(runs));
}

/** Which cards are running, waiting to run or failed. A running card asked to run again counts as running until its last run is over. */
export function runsView(store: BoardStore, runner: Runner, page?: string): RunsView {
  const view: RunsView = { cards: 0, running: [], queued: [], failed: [], atOnce: runner.atOnce };
  for (const card of scriptCards(store, page)) {
    const name = `${card.page}/${card.id}`;
    const { error } = runner.state(card);
    const stage = runner.stage(card);
    view.cards += 1;
    if (stage !== "idle") view[stage].push(name);
    else if (error) view.failed.push({ page: card.page, card: card.id, error: told(error) });
  }
  return view;
}

/** Run again the cards whose recorded inputs changed or are gone since their last run, and no others. Returns their names. */
export function refreshStale(store: BoardStore, runner: Runner, page?: string): string[] {
  const hashes = new Map<string, string | null>();
  const stale = scriptCards(store, page).filter((card) => runner.changedInputs(card, hashes).length);
  for (const card of stale) runner.refresh(card, true);
  return stale.map((card) => `${card.page}/${card.id}`);
}

/** How a script failed and the last thing it said, which names the reason. */
function told(error: string): string {
  const lines = error.split("\n").filter((line) => line.trim());
  return lines.length > 1 ? `${lines[0]}: ${lines.at(-1)!.trim()}` : lines[0]!;
}
