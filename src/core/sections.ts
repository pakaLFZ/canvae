/**
 * Nested sections, the one place that decides which section holds which, shared by the server (moves, reflow, check, outline) and the browser (numbers, drawing order). Sections nest by their boxes: a section that lies wholly inside another is its child, and its parent is the smallest section that holds it. Nothing is stored; moving a section in or out changes the tree.
 */
import { columnAt, pitch, upToRow, type Grid } from "./grid.js";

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

/** Whether moving a section takes a card or section along: everything wholly inside it, but not a section around or equal to it. */
export function carries(section: Framed, other: Framed & { section?: boolean }): boolean {
  return other.id !== section.id && inside(other, section) && (!other.section || !inside(section, other) || area(other) < area(section));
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

/**
 * A section's frame (its fill, its line and its title) is drawn outset from its box, so the cards inside, which sit on the column grid at the box's edges, have room to breathe: SECTION_MARGIN on every side of a section that holds no section, and one SECTION_NEST_STEP more for each level of sections it holds, so a section's frame always lies a step outside the frames of the sections inside it, even where their boxes share an edge. 8 and 8 keep every visible interval on the board's 8-unit row: card to frame 8, frame to the frame of a nested section 8, and two neighbouring frames a gutter (24) apart keep 8 between them.
 */
export const SECTION_MARGIN = 8;
export const SECTION_NEST_STEP = 8;
/** How a board spaces its section frames: on the page grid, outset as above; a board with no grid keeps its frames on the boxes, as it was laid out (its sections often sit 8 apart, so outset frames would overlap). */
export interface FrameSpacing {
  margin: number;
  step: number;
}
export const OUTSET_FRAMES: FrameSpacing = { margin: SECTION_MARGIN, step: SECTION_NEST_STEP };
export const FLUSH_FRAMES: FrameSpacing = { margin: 0, step: 0 };
export const frameSpacing = (onGrid: boolean): FrameSpacing => (onGrid ? OUTSET_FRAMES : FLUSH_FRAMES);
/** The least room between a section's frame and anything outside it (another frame, a card): frames that touch read as one shape. */
export const FRAME_GAP = 8;
/** The band at the top of a section's box that holds its title: nothing nested in the section reaches into it. */
export const SECTION_TITLE_BAND = 24;

/** How many levels of sections each section holds: 0 for a section that holds none. */
export function sectionHeights<T extends Framed>(sections: T[]): Record<string, number> {
  const parents = sectionParents(sections);
  const heights: Record<string, number> = {};
  for (const section of sections) heights[section.id] = 0;
  for (const section of sections) {
    let level = 1;
    for (let at = parents[section.id]; at && level < 64; at = parents[at]) {
      heights[at] = Math.max(heights[at] ?? 0, level);
      level += 1;
    }
  }
  return heights;
}

/** How far each section's frame lies outside its box. */
export function sectionOutsets<T extends Framed>(sections: T[], spacing: FrameSpacing = OUTSET_FRAMES): Record<string, number> {
  const heights = sectionHeights(sections);
  const outsets: Record<string, number> = {};
  for (const section of sections) outsets[section.id] = spacing.margin + spacing.step * (heights[section.id] ?? 0);
  return outsets;
}

export const outsetBox = <T extends Omit<Framed, "id">>(box: T, by: number) => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by });

const overlap = (a: Omit<Framed, "id">, b: Omit<Framed, "id">) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface FrameClash {
  /** The section whose frame is in the way. */
  section: string;
  /** What its frame meets: another section's frame, a card outside it, or a section nested in it that reaches into its title band. */
  other: string;
  kind: "frames" | "card" | "title";
}

/**
 * Where section frames run into something: two frames closer than FRAME_GAP where neither section holds the other, a frame closer than FRAME_GAP to a card lying outside that section's box, and a nested section whose frame reaches into its parent's title band. Each pair is listed once.
 */
export function frameClashes<T extends Framed & { section?: boolean }>(items: T[], spacing: FrameSpacing = OUTSET_FRAMES): FrameClash[] {
  if (spacing.margin === 0 && spacing.step === 0) return [];
  const sections = items.filter((item) => item.section);
  const outsets = sectionOutsets(sections, spacing);
  const parents = sectionParents(sections);
  const frame = (section: T) => outsetBox(section, outsets[section.id] ?? spacing.margin);
  const clashes: FrameClash[] = [];
  for (const section of sections) {
    for (const other of sections) {
      if (other.id <= section.id || holds(section, other) || holds(other, section)) continue;
      if (overlap(outsetBox(frame(section), FRAME_GAP), frame(other))) clashes.push({ section: section.id, other: other.id, kind: "frames" });
    }
    for (const card of items) if (!card.section && !inside(card, section) && overlap(outsetBox(frame(section), FRAME_GAP), card)) clashes.push({ section: section.id, other: card.id, kind: "card" });
  }
  for (const section of sections) {
    const parent = sections.find((s) => s.id === parents[section.id]);
    if (!parent) continue;
    const band = { x: parent.x, y: parent.y, w: parent.w, h: SECTION_TITLE_BAND };
    if (overlap(frame(section), band)) clashes.push({ section: parent.id, other: section.id, kind: "title" });
  }
  return clashes;
}

/** A frame clash in words. */
export function clashMessage(clash: FrameClash, pageId: string, now = false): string {
  if (clash.kind === "frames") return `the frames of sections ${clash.section} and ${clash.other} ${now ? "are closer than" : "would come closer than"} ${FRAME_GAP} on page ${pageId}: a section's frame is drawn ${SECTION_MARGIN} outside its box (${SECTION_NEST_STEP} more for each level of sections it holds)`;
  if (clash.kind === "card") return `card ${clash.other} ${now ? "lies" : "would lie"} closer than ${FRAME_GAP} to the frame of section ${clash.section} on page ${pageId}: a section's frame is drawn ${SECTION_MARGIN} outside its box (${SECTION_NEST_STEP} more for each level of sections it holds)`;
  return `section ${clash.other}'s frame ${now ? "reaches" : "would reach"} into the title of section ${clash.section} on page ${pageId}`;
}

/** The command that clears a frame clash: `canvae space` past the one of the two that lies lower (or further right), by as many rows (or columns) as the frames overlap; a nested section reaching into its parent's title moves down. */
export function clashFix(clash: FrameClash, items: { id: string; x: number; y: number; w: number; h: number; section?: boolean }[], outsets: Record<string, number>, grid: Grid, pageId: string): string {
  const a = items.find((i) => i.id === clash.section)!;
  const b = items.find((i) => i.id === clash.other)!;
  if (clash.kind === "title") return `move it below the title: canvae section set ${b.id} --y ${upToRow(grid, a.y + SECTION_TITLE_BAND + (outsets[b.id] ?? SECTION_MARGIN))} --page ${pageId}, after making room below it with canvae space --at ${b.id} --down N`;
  const fa = outsetBox(a, outsets[a.id] ?? 0);
  const fb = outsetBox(b, outsets[b.id] ?? 0);
  const [upper, lower, fu, fl] = fa.y <= fb.y ? [a, b, fa, fb] : [b, a, fb, fa];
  const [lefter, righter, fle, fri] = fa.x <= fb.x ? [a, b, fa, fb] : [b, a, fb, fa];
  const down = fu.y + fu.h + FRAME_GAP - fl.y;
  const across = fle.x + fle.w + FRAME_GAP - fri.x;
  if (lower.y >= upper.y + upper.h && (down <= across || righter.x < lefter.x + lefter.w)) return `make room: canvae space --at row:${Math.floor(lower.y / grid.row)} --down ${Math.ceil(down / grid.row)} --page ${pageId}`;
  if (righter.x >= lefter.x + lefter.w) return `make room: canvae space --at col:${columnAt(grid, righter.x) + 1} --right ${Math.ceil(across / pitch(grid))} --page ${pageId}`;
  return `move one of them: canvae card set ${b.id} --x X --y Y --page ${pageId}`;
}
