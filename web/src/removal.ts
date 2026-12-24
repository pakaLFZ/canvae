/** Taking cards off a page into the board's trash, as one undo step that also puts back the groups they were in. */
import { board, deleteCard, replaceGroups, restoreCard } from "./model";
import { pushUndo } from "./undo";

/**
 * Remove cards of one page.
 *
 * @param page the page's id.
 * @param ids the cards' ids.
 */
export function removeCards(page: string, ids: string[]): void {
  const gone = new Set(ids);
  const groupsBefore = board.get()?.pages.find((p) => p.id === page)?.groups ?? {};
  const affected = Object.values(groupsBefore).some((group) => group.cards.some((id) => gone.has(id)));
  const removeAll = () => Promise.all(ids.map((id) => deleteCard(page, id)));
  let removal = removeAll();
  pushUndo({
    undo: () =>
      void removal
        .then((answers) => Promise.all(answers.map((answer) => restoreCard(answer.kept))))
        .then(async () => {
          if (affected) await replaceGroups(page, groupsBefore);
        }),
    redo: () => (removal = removal.then(() => removeAll())),
  });
}
