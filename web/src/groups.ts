/**
 * Grouping, as in a slide editor, with groups inside groups as in Figma. Ctrl/Cmd+G (or the Group button) groups the selected cards and groups into a new group (inside the group the user has entered, if any), Ctrl/Cmd+Shift+G (or Ungroup) takes the selected group apart one level. A click on any card selects its outermost group, a drag moves every card of it, a double-click enters one level and selects the member under the pointer (a card or an inner group); Escape leaves one level, a click outside leaves them all. The groups live in the page's file on the server; this file only reads them and asks the server to change them. The rules of nesting are src/core/groups.ts.
 */
import { cardsIn, chainOf, dissolve, heightOf, parentOf, unitOf } from "../../src/core/groups";
import { CARD, type CardShape, type Editor, type ShapeId } from "./editor";
import { board, enteredGroup, READ_ONLY, replaceGroups, saveGroup, shapeIdOf, type Group } from "./model";
import { pushUndo } from "./undo";

const pageOf = (editor: Editor) => editor.getCurrentPageId().slice("page:".length);

export const groupsOn = (page: string): Record<string, Group> => board.get()?.pages.find((p) => p.id === page)?.groups ?? {};

/** The group the user has entered on a page, or null. */
export function enteredOn(page: string): string | null {
  const entered = enteredGroup.get();
  return entered?.page === page && groupsOn(page)[entered.id] ? entered.id : null;
}

/** What a click on a card selects: the member of the entered group that holds it, or its outermost group, or the card alone. */
export function unitOfCard(page: string, card: string): { group: string | null; cards: string[] } {
  return unitOf(groupsOn(page), card, enteredOn(page));
}

export function selectedCards(editor: Editor): CardShape[] {
  const cards: CardShape[] = [];
  for (const shape of editor.getSelectedShapes()) if (shape.type === CARD) cards.push(shape as CardShape);
  return cards;
}

/** The selection as units, in order: each a group (the member of the entered group, or an outermost group) or a card alone. */
export function selectedUnits(editor: Editor): { group: string | null; card: string }[] {
  const units: { group: string | null; card: string }[] = [];
  const seen = new Set<string>();
  for (const card of selectedCards(editor)) {
    const unit = unitOfCard(card.props.page, card.props.card);
    const key = unit.group ?? `card:${card.props.card}`;
    if (seen.has(key)) continue;
    seen.add(key);
    units.push({ group: unit.group, card: card.props.card });
  }
  return units;
}

/** The groups the selection holds as units: what Ungroup takes apart. */
export function selectedGroups(editor: Editor): string[] {
  const names: string[] = [];
  for (const unit of selectedUnits(editor)) if (unit.group) names.push(unit.group);
  return names;
}

/** Whether the selection is exactly one group, so grouping it again would change nothing. */
export function selectionIsOneGroup(editor: Editor): boolean {
  const units = selectedUnits(editor);
  return units.length === 1 && units[0]!.group !== null;
}

export function groupSelected(editor: Editor): void {
  const units = selectedUnits(editor);
  if (READ_ONLY || units.length < 2) return;
  const page = pageOf(editor);
  const before = groupsOn(page);
  const members: string[] = [];
  for (const unit of units) members.push(unit.group ?? unit.card);
  let after = before;
  pushUndo({ undo: () => void replaceGroups(page, before), redo: () => void replaceGroups(page, after) });
  void saveGroup(page, `group-${Date.now().toString(36)}`, members).then(({ groups }) => (after = groups));
}

export function ungroupSelected(editor: Editor): void {
  const names = selectedGroups(editor);
  if (READ_ONLY || !names.length) return;
  const page = pageOf(editor);
  const before = groupsOn(page);
  let after = before;
  for (const name of names) after = dissolve(after, name);
  const entered = enteredOn(page);
  if (entered && !after[entered]) enteredGroup.set(null);
  pushUndo({ undo: () => void replaceGroups(page, before), redo: () => void replaceGroups(page, after) });
  void replaceGroups(page, after);
}

/** A double-click on a card of a group not yet entered enters one level and selects the member under the pointer (a card, or an inner group whole); true when it did. */
export function enterGroup(editor: Editor, shape: CardShape): boolean {
  const { page, card } = shape.props;
  const unit = unitOfCard(page, card);
  if (!unit.group) return false;
  enteredGroup.set({ page, id: unit.group });
  const inner = unitOfCard(page, card);
  const ids: ShapeId[] = [];
  for (const id of inner.cards) ids.push(shapeIdOf(page, id));
  editor.setSelectedShapes(ids);
  return true;
}

/** Leave the entered group one level, leaving the whole group selected; true when there was one to leave. */
export function leaveGroup(editor: Editor): boolean {
  const entered = enteredGroup.get();
  if (!entered) return false;
  const groups = groupsOn(entered.page);
  const parent = parentOf(groups, entered.id);
  enteredGroup.set(parent ? { page: entered.page, id: parent } : null);
  const ids: ShapeId[] = [];
  for (const card of cardsIn(groups, entered.id)) ids.push(shapeIdOf(entered.page, card));
  editor.setSelectedShapes(ids);
  return true;
}

/**
 * A selection that holds some cards of a unit (the member of the entered group, or an outermost group) holds all of them. A card taken out of a wholly selected unit (shift-click) takes the rest out too. A selection with nothing inside the entered group leaves it, every level.
 */
export function keepGroupsSelected(editor: Editor): () => void {
  let applying = false;
  return editor.onSelectionChange((before, after) => {
    if (applying) return;
    const page = editor.getCurrentPageId().slice("page:".length);
    const groups = groupsOn(page);
    const entered = enteredOn(page);
    const selected = new Set<string>(after);
    const wasSelected = new Set<string>(before);
    const next = new Set(selected);
    if (entered) {
      let inside = false;
      for (const card of cardsIn(groups, entered)) if (selected.has(shapeIdOf(page, card))) inside = true;
      if (!inside) enteredGroup.set(null);
    }
    const units = new Map<string, string[]>();
    for (const id of selected) {
      const shape = editor.getShape(id as ShapeId);
      if (!shape || shape.type !== CARD) continue;
      const unit = unitOfCard(page, (shape as CardShape).props.card);
      if (unit.group) units.set(unit.group, unit.cards);
    }
    for (const cards of units.values()) {
      const ids: string[] = [];
      for (const card of cards) ids.push(shapeIdOf(page, card));
      const picked = ids.filter((id) => selected.has(id));
      if (picked.length === ids.length) continue;
      const wasWhole = ids.every((id) => wasSelected.has(id));
      for (const id of ids) {
        if (wasWhole) next.delete(id);
        else next.add(id);
      }
    }
    if (next.size === selected.size && [...next].every((id) => selected.has(id))) return;
    applying = true;
    try {
      editor.setSelectedShapes([...next] as ShapeId[]);
    } finally {
      applying = false;
    }
  });
}

/** The frames to draw around groups: every group the selection holds as a unit, with the groups inside it, and the entered group with the groups around it (`entered`, drawn dashed). `depth` is how many levels of groups a frame holds, so it can stand further out than the frames inside it. */
export function groupFrames(page: string, selectedCards: string[]): { name: string; title?: string; cards: string[]; entered: boolean; nested: boolean; depth: number }[] {
  const groups = groupsOn(page);
  const frames: { name: string; title?: string; cards: string[]; entered: boolean; nested: boolean; depth: number }[] = [];
  const shown = new Set<string>();
  const add = (name: string, nested: boolean) => {
    if (shown.has(name) || !groups[name]) return;
    shown.add(name);
    frames.push({ name, title: groups[name]!.title, cards: cardsIn(groups, name), entered: false, nested, depth: heightOf(groups, name) });
    for (const inner of groups[name]!.groups ?? []) add(inner, true);
  };
  const entered = enteredOn(page);
  if (entered) for (const outer of [entered, ...chainOf(groups, entered)]) {
    if (shown.has(outer)) continue;
    shown.add(outer);
    frames.push({ name: outer, title: groups[outer]!.title, cards: cardsIn(groups, outer), entered: true, nested: false, depth: heightOf(groups, outer) });
  }
  for (const card of selectedCards) {
    const unit = unitOfCard(page, card);
    if (unit.group) add(unit.group, false);
  }
  return frames;
}
