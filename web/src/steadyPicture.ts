/**
 * A picture that changes its address without a blank frame. The board asks for a sharper or a lighter copy of a card's
 * picture each time the camera rests (CardShape.tsx usePictureWidth), which during a zoom by mouse wheel is between
 * every notch. Setting a new src on a shown <img decoding="async"> makes Chromium paint the box empty until the new copy
 * has arrived and been decoded, so the picture flickered on every change of width. Here the <img> keeps the copy it shows
 * until the new one is decoded in the background, then swaps to it in one frame.
 */
import { useEffect, useState } from "react";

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
