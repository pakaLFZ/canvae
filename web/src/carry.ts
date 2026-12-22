/**
 * What a dragged section takes along: every card and section wholly inside it when the drag starts moves with it, by the same offset, while it is dragged. The server applies the same rule (src/core/sections.ts carries) when the section's new place is saved, so only the section is written.
 */
import { carries } from "../../src/core/sections";
import { Box, boxOf, CARD, editor, type Shape, type ShapeId, type ShapePatch } from "./editor";

const carried = new Map<ShapeId, { by: ShapeId; from: Box }>();

const framed = (shape: Shape) => ({ id: shape.id, x: shape.x, y: shape.y, w: shape.props.w, h: shape.props.h, section: shape.type === CARD && !!shape.props.section });

export const isCarried = (id: ShapeId) => carried.has(id);

/** Find what the dragged sections carry; a dragged card inside a dragged section is carried, and leaves `dragged`. */
export function startCarry(dragged: Map<ShapeId, Box>): void {
  carried.clear();
  const sections: Shape[] = [];
  for (const id of dragged.keys()) {
    const shape = editor.getShape(id);
    if (shape?.type === CARD && shape.props.section) sections.push(shape);
  }
  if (!sections.length) return;
  sections.sort((a, b) => b.props.w * b.props.h - a.props.w * a.props.h);
  for (const section of sections) {
    if (carried.has(section.id)) continue;
    for (const other of editor.pageShapes.get()) {
      if (other.type !== CARD || carried.has(other.id) || !carries(framed(section), framed(other))) continue;
      carried.set(other.id, { by: section.id, from: boxOf(other) });
      dragged.delete(other.id);
    }
  }
}

/** Where the carried cards stand once their sections stand where `patches` put them. */
export function carryAlong(started: Map<ShapeId, Box>, patches: ShapePatch[]): ShapePatch[] {
  const offsets = new Map<ShapeId, { x: number; y: number }>();
  for (const patch of patches) {
    const from = started.get(patch.id);
    if (from) offsets.set(patch.id, { x: (patch.x ?? from.x) - from.x, y: (patch.y ?? from.y) - from.y });
  }
  const along: ShapePatch[] = [];
  for (const [id, { by, from }] of carried) {
    const offset = offsets.get(by);
    if (offset) along.push({ id, x: from.x + offset.x, y: from.y + offset.y });
  }
  return along;
}

/** End the drag: sections and what they carry come to rest on whole units, as they are saved. Returns where each carried card stood before. */
export function endCarry(started: Map<ShapeId, Box>): Map<ShapeId, Box> {
  const before = new Map<ShapeId, Box>();
  if (!carried.size) return before;
  for (const [id, { from }] of carried) before.set(id, from);
  const rest: ShapePatch[] = [];
  for (const id of started.keys()) {
    const shape = editor.getShape(id);
    if (shape) rest.push({ id, x: Math.round(shape.x), y: Math.round(shape.y) });
  }
  editor.updateShapes([...rest, ...carryAlong(started, rest)]);
  carried.clear();
  return before;
}
