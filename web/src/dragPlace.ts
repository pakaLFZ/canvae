/**
 * dnd-kit places what is dragged in the window's coordinates, but under the top row the page's body holds its fixed layers and
 * begins below the row, so a dragged row would stand that much under the pointer. This takes the body's own place off again.
 */
import type { Modifier } from "@dnd-kit/core";

export const atPointer: Modifier[] = [
  ({ transform }) => {
    const { left, top } = document.body.getBoundingClientRect();
    return { ...transform, x: transform.x - left, y: transform.y - top };
  },
];
