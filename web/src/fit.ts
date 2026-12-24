/** The camera's zoom limits, and where it stands to show a whole page. */
import type { Box, Camera } from "./editor";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

const SIDES = 120;
const ENDS = 160;

/**
 * The camera that shows every card of a page, never past 100%. A page too large for that even at the smallest zoom
 * opens at its top, at the zoom its width fits: its first cards large enough to read, where the whole would be a speck.
 *
 * @param bounds the box round the page's cards.
 * @param view the board's size on the screen.
 * @param left how much of it the left panel covers, and `right` the right panel.
 */
export function fitCamera(bounds: Box, view: { w: number; h: number }, left: number, right: number): Camera {
  const width = view.w - left - right;
  const across = (width - SIDES) / bounds.w;
  const whole = Math.min(1, across, (view.h - ENDS) / bounds.h);
  const middle = left + width / 2;
  if (whole >= MIN_ZOOM) return { x: middle / whole - bounds.midX, y: view.h / 2 / whole - bounds.midY, z: whole };
  const z = Math.min(1, Math.max(MIN_ZOOM, across));
  const x = across >= MIN_ZOOM ? middle / z - bounds.midX : (left + SIDES / 2) / z - bounds.minX;
  return { x, y: ENDS / 2 / z - bounds.minY, z };
}
