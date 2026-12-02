/**
 * Nested sections, the one place that decides which section holds which, shared by the server (moves, reflow, check, outline) and the browser (numbers, drawing order). Sections nest by their boxes: a section that lies wholly inside another is its child, and its parent is the smallest section that holds it. Nothing is stored; moving a section in or out changes the tree.
 */
export interface Framed {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const area = (box: Framed) => box.w * box.h;
const inside = (inner: Framed, outer: Framed) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** Whether section `outer` holds section `inner`: inner lies wholly inside it and is smaller (of two equal boxes, the one whose id sorts first holds the other). */
export function holds(outer: Framed, inner: Framed): boolean {
  if (outer.id === inner.id || !inside(inner, outer)) return false;
  if (area(outer) !== area(inner)) return area(outer) > area(inner);
  return outer.id < inner.id;
}

/** The innermost section that wholly holds a box (a card, or another section when `self` names it), or null. */
export function innermostSection<T extends Framed>(box: Omit<Framed, "id">, sections: T[], self?: string): T | null {
  let found: T | null = null;
  const framed = { ...box, id: self ?? "" };
  for (const section of sections) {
    if (section.id === self) continue;
    const holding = self === undefined ? inside(framed, section) : holds(section, framed);
    if (holding && (!found || holds(found, section) || (!holds(section, found) && area(section) < area(found)))) found = section;
  }
  return found;
}

/** Each section's parent section (null at the top), by id. */
export function sectionParents<T extends Framed>(sections: T[]): Record<string, string | null> {
  const parents: Record<string, string | null> = {};
  for (const section of sections) parents[section.id] = innermostSection(section, sections, section.id)?.id ?? null;
  return parents;
}

/** How deep a section sits: 0 at the top, 1 inside one section, and so on. */
export function sectionDepth(parents: Record<string, string | null>, id: string): number {
  let depth = 0;
  for (let at = parents[id]; at && depth < 64; at = parents[at]) depth += 1;
  return depth;
}
