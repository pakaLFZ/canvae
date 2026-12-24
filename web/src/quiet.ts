/**
 * Work that may wait: charts drawn and swapped, sharper pictures, text laid out at a new zoom, viewers put to sleep.
 * It runs one piece at a time in the browser's idle moments and only while the board is quiet (the camera at rest, no
 * card dragged, no pan held), so a pan or a zoom finds the main thread free; a gesture that begins leaves the rest of
 * the queue for afterwards. The queue is this project's own; the idle moments are the browser's requestIdleCallback.
 */
import { react } from "@tldraw/state";
import { useEffect, useRef, useState } from "react";
import { editor } from "./editor";

type Piece = { run: () => unknown; rank: number };

/** The longest (ms) a piece waits for an idle moment once the board is quiet, so a live viewer that animates cannot starve the queue. */
const IDLE_WAIT = 400;

const waiting = new Map<unknown, Piece>();
let running = false;

/** While the server measures or photographs the board nothing waits. */
export const NO_WAIT = ["shot", "settle"].some((name) => new URLSearchParams(location.search).has(name));

export const boardQuiet = (): boolean => editor.getCameraState() === "idle" && editor.interaction.get() === "idle";

/** Run when the browser has a spare moment. */
export function whenIdle(run: () => void): void {
  if ("requestIdleCallback" in window) requestIdleCallback(() => run(), { timeout: IDLE_WAIT });
  else setTimeout(run, 16);
}

function runNext(): void {
  if (running || !waiting.size || !boardQuiet()) return;
  running = true;
  whenIdle(() => {
    const finish = () => {
      running = false;
      runNext();
    };
    if (!boardQuiet()) return finish();
    let next: [unknown, Piece] | undefined;
    for (const entry of waiting) if (!next || entry[1].rank < next[1].rank) next = entry;
    if (!next) return finish();
    waiting.delete(next[0]);
    void Promise.resolve()
      .then(next[1].run)
      .catch((error: unknown) => console.error(error))
      .then(finish);
  });
}

react("run what waited once the board is quiet", () => {
  if (boardQuiet()) runNext();
});

/**
 * Queue one piece of work.
 *
 * @param key names the piece; a later piece with the same key takes its place.
 * @param run the work; a promise it returns is awaited before the next piece starts.
 * @param rank lower runs first (0 for what is on screen).
 */
export function quietly(key: unknown, run: () => unknown, rank = 0): void {
  if (NO_WAIT) return void run();
  waiting.set(key, { run, rank });
  runNext();
}

export function dropQuiet(key: unknown): void {
  waiting.delete(key);
}

/**
 * A value that follows `wanted` through the queue, for one whose change makes the browser lay out or load something.
 *
 * @returns `wanted` on the first render, afterwards the value last applied.
 */
export function useQuiet<T extends string | number | null>(wanted: T): T {
  const [applied, apply] = useState(wanted);
  const key = useRef({}).current;
  useEffect(() => {
    if (wanted === applied) dropQuiet(key);
    else quietly(key, () => apply(wanted));
  }, [wanted, applied]);
  useEffect(() => () => dropQuiet(key), []);
  return NO_WAIT ? wanted : applied;
}
