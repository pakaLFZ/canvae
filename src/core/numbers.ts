/**
 * Group numbers, the one place that decides them, shared by the browser (which writes the number in front of a section's title) and the server (which prints it in the outline). Every section of a board, the titled region that holds a group of cards, is numbered as the figures of a paper are: in page order, then top to bottom, left to right. Nothing is stored: the number follows the section's place, so adding, removing or moving a section renumbers the ones after it.
 */
export interface Numbered {
  id: string;
  x: number;
  y: number;
  section?: boolean;
}

/** The group number of every section of the board, by page id and card id. */
export function groupNumbers(pages: { id: string; cards: Numbered[] }[]): Record<string, Record<string, number>> {
  const numbers: Record<string, Record<string, number>> = {};
  let number = 0;
  for (const page of pages) {
    const sections: Numbered[] = [];
    for (const card of page.cards) if (card.section) sections.push(card);
    sections.sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
    const ofPage: Record<string, number> = {};
    for (const section of sections) {
      number += 1;
      ofPage[section.id] = number;
    }
    numbers[page.id] = ofPage;
  }
  return numbers;
}
