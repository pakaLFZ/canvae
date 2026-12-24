/**
 * Loading the pictures the server makes of HTML cards (`/posters/...`). The server holds a request for a picture it has
 * still to make until it is made, two at a time, and a browser opens at most six connections to a server, one of them
 * the board's event stream. Asked for all at once, unmade pictures took every connection, so another page of the board
 * or a change to it could not load until they were done, or until the board was left. Here a few are asked for at a
 * time, and one that is not ready soon gives its place up and is asked for again later, waited for longer each time.
 */

const AT_ONCE = 3;
/** How long (ms) the first request for a picture may take; doubled at each new try, since a slow line needs longer too. */
const PATIENCE = 1000;
const PATIENCE_MAX = 30_000;
const AGAIN_AFTER = 600;

interface Ask {
  src: string;
  tell: (loaded: boolean) => void;
  patience: number;
  from: number;
  image: HTMLImageElement | null;
}

const waiting: Ask[] = [];
const started = new Set<Ask>();
const ready = new Set<string>();
let wake: ReturnType<typeof setTimeout> | undefined;

export const isPoster = (src: string): boolean => /\/posters\/[^/]+\/[^/]+\.png/.test(src);

/** Whether a picture has loaded in this page before, so it can be shown without asking again. */
export const posterReady = (src: string): boolean => ready.has(src);

/** Stop a request: an image given an empty address drops the connection. */
function drop(ask: Ask): void {
  const image = ask.image;
  if (!image) return;
  ask.image = null;
  started.delete(ask);
  image.onload = image.onerror = null;
  image.src = "";
}

function start(ask: Ask): void {
  started.add(ask);
  const image = new Image();
  ask.image = image;
  const patience = setTimeout(() => {
    if (ask.image !== image) return;
    drop(ask);
    waiting.push({ ...ask, patience: Math.min(PATIENCE_MAX, ask.patience * 2), from: performance.now() + AGAIN_AFTER });
    next();
  }, ask.patience);
  const end = (loaded: boolean) => {
    clearTimeout(patience);
    if (ask.image !== image) return;
    ask.image = null;
    started.delete(ask);
    if (loaded) ready.add(ask.src);
    ask.tell(loaded);
    next();
  };
  image.onload = () => end(true);
  image.onerror = () => end(false);
  image.src = ask.src;
}

function next(): void {
  clearTimeout(wake);
  while (started.size < AT_ONCE && waiting.length) {
    const now = performance.now();
    const at = waiting.findIndex((ask) => ask.from <= now);
    if (at < 0) {
      wake = setTimeout(next, Math.max(20, Math.min(...waiting.map((ask) => ask.from)) - now));
      return;
    }
    start(waiting.splice(at, 1)[0]!);
  }
}

/**
 * Ask for a picture.
 *
 * @param src its address.
 * @param tell called once, with false when the server has no such picture.
 * @returns a call that stops asking (the card left the screen, or wants another copy).
 */
export function loadPoster(src: string, tell: (loaded: boolean) => void): () => void {
  let live = true;
  const asked: Ask = { src, tell: (loaded) => live && tell(loaded), patience: PATIENCE, from: 0, image: null };
  waiting.push(asked);
  next();
  return () => {
    live = false;
    for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i]!.tell === asked.tell) waiting.splice(i, 1);
    for (const ask of started) if (ask.tell === asked.tell) drop(ask);
    next();
  };
}
