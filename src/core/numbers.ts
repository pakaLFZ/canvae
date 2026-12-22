/**
 * Figure and group numbers, the one place that decides them. A card (a figure) or a section (the titled region that holds a group of cards) is given its number once and keeps it: moving, adding or removing others never changes it. Cards that have none yet are numbered in page order, then top to bottom, left to right; a section inside another takes its parent's number and the next place under it (2.1, 2.2 inside section 2). A number whose card is gone is not given again. Only a renumbering, asked for by the user, starts over from the cards' places. The numbers are kept in the board's numbers.json (src/server/numberbook.ts).
 */
import { sectionParents } from "./sections.js";

export interface Numbered {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  section?: boolean;
  text?: string;
  source?: string;
  control?: string;
  button?: string;
}

/** The numbers given so far, by `page/card`; `last` holds the last number given among the figures ("figures"), the top-level sections ("groups") and the sections under each group number ("2"). */
export interface Numbers {
  figures: Record<string, number>;
  groups: Record<string, string>;
  last: Record<string, number>;
}

export const noNumbers = (): Numbers => ({ figures: {}, groups: {}, last: {} });

/** Whether a card is a figure: a chart, an image, a viewer, a table or an embed. */
export const isFigure = (card: Numbered) => card.text === undefined && card.source === undefined && card.control === undefined && card.button === undefined && !card.section;

const byPlace = (a: Numbered, b: Numbered) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);

/**
 * Give a number to every section, and with `figures` to every figure card, that has none; numbers already given stay.
 *
 * @param numbers the numbers so far, added to in place.
 * @param pages the board's pages in order, with their cards.
 * @returns whether any number was given.
 */
export function fillNumbers(numbers: Numbers, pages: { id: string; cards: Numbered[] }[], figures: boolean): boolean {
  let added = false;
  const next = (list: string): number => {
    added = true;
    return (numbers.last[list] = (numbers.last[list] ?? 0) + 1);
  };
  for (const page of pages) {
    const placed = [...page.cards].sort(byPlace);
    if (figures) for (const card of placed) if (isFigure(card)) numbers.figures[`${page.id}/${card.id}`] ??= next("figures");
    const sections = placed.filter((card) => card.section);
    const parents = sectionParents(sections);
    const label = (id: string): string => {
      const parent = parents[id];
      return (numbers.groups[`${page.id}/${id}`] ??= parent ? `${label(parent)}.${next(label(parent))}` : String(next("groups")));
    };
    for (const section of sections) if (!parents[section.id]) label(section.id);
    for (const section of sections) label(section.id);
  }
  return added;
}

/** A group number as it stands in front of a section's title: "3." for a top-level section, "2.1" for one inside another. */
export const numberLabel = (number: string) => (number.includes(".") ? number : `${number}.`);
