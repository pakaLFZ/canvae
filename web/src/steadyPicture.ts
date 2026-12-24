/**
 * A picture that changes its address without a blank frame. The board asks for a sharper or a lighter copy of a card's
 * picture each time the camera rests (CardShape.tsx usePictureWidth), which during a zoom by mouse wheel is between
 * every notch. Setting a new src on a shown <img decoding="async"> makes Chromium paint the box empty until the new copy
 * has arrived and been decoded, so the picture flickered on every change of width. Here the <img> keeps the copy it shows
 * until the new one is decoded in the background, then swaps to it in one frame.
 */
import { useEffect, useRef, useState } from "react";
import { isPoster, loadPoster, posterReady } from "./posterQueue";
import { NO_WAIT } from "./quiet";

/**
 * The address an <img> should show for the wanted one.
 *
 * @param wanted the address the picture should end up showing.
 * @returns `wanted` on the first render; after a change, the address shown before until `wanted` has loaded and
 * decoded (or failed, so the <img> still reports the error), then `wanted`. A change superseded before its decode
 * ends is dropped.
 *
 * Usage: `const src = useSteadySrc(narrowed(picture, width)); return <img src={src} />;`
 */
export function useSteadySrc(wanted: string): string {
  const [shown, setShown] = useState(wanted);
  useEffect(() => {
    if (wanted === shown) return;
    let current = true;
    const next = new Image();
    next.src = wanted;
    void next
      .decode()
      .catch(() => undefined)
      .then(() => {
        if (current) setShown(wanted);
      });
    return () => {
      current = false;
    };
  }, [wanted]);
  return shown;
}

/**
 * As useSteadySrc, for a picture the server may still have to make: such a one is asked for through the queue
 * (posterQueue.ts) and has no address until it has loaded. While the server photographs the board nothing waits.
 *
 * @param wanted the address the picture should end up showing.
 * @param near whether the card is on or near the screen; no picture is asked for before it is.
 * @returns `src`, the picture shown last until the wanted one has loaded (undefined before the first), and `missing`,
 * true when the server has none.
 */
export function usePosterSrc(wanted: string, near: boolean): { src: string | undefined; missing: boolean } {
  const queued = !NO_WAIT && isPoster(wanted);
  const steady = useSteadySrc(queued ? "" : wanted);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const last = useRef<string | undefined>(undefined);
  const has = loaded === wanted || (queued && posterReady(wanted));
  useEffect(() => {
    if (queued && near && !has) return loadPoster(wanted, (found) => (found ? setLoaded(wanted) : setMissing(wanted)));
  }, [wanted, queued, near, has]);
  if (queued ? has : steady) last.current = queued ? wanted : steady;
  return { src: last.current, missing: queued && missing === wanted };
}
