/**
 * Group numbers, the one place that decides them, shared by the browser (which writes the number in front of a section's title) and the server (which prints it in the outline). Every section of a board, the titled region that holds a group of cards, is numbered as the figures and sub-figures of a paper are: the top-level sections in page order, then top to bottom, left to right (1, 2, 3 across the board); a section inside another takes its parent's number and its own place among its siblings (2.1, 2.2 inside section 2), at any depth. Nothing is stored: the number follows the section's place, so adding, removing or moving a section renumbers the ones after it.
 */
import { sectionParents } from "./sections.js";

export interface Numbered {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  section?: boolean;
}

/** The group number of every section of the board ("2", "2.1"), by page id and card id. */
export function groupNumbers(pages: { id: string; cards: Numbered[] }[]): Record<string, Record<string, string>> {
  const numbers: Record<string, Record<string, string>> = {};
  let top = 0;
  for (const page of pages) {
    const sections: Numbered[] = [];
    for (const card of page.cards) if (card.section) sections.push(card);
    sections.sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
    const parents = sectionParents(sections);
    const ofPage: Record<string, string> = {};
    const children = new Map<string, number>();
    const label = (section: Numbered): string => {
      const known = ofPage[section.id];
      if (known) return known;
      const parent = parents[section.id];
      let made: string;
      if (!parent) {
        top += 1;
        made = String(top);
      } else {
        const prefix = label(sections.find((s) => s.id === parent)!);
        const count = (children.get(parent) ?? 0) + 1;
        children.set(parent, count);
        made = `${prefix}.${count}`;
      }
      ofPage[section.id] = made;
      return made;
    };
    for (const section of sections) if (!parents[section.id]) label(section);
    for (const section of sections) label(section);
    numbers[page.id] = ofPage;
  }
  return numbers;
}

/** A group number as it stands in front of a section's title: "3." for a top-level section, "2.1" for one inside another. */
export const numberLabel = (number: string) => (number.includes(".") ? number : `${number}.`);
