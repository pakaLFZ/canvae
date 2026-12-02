/**
 * Nested groups, the one place that decides how groups hold one another, shared by the server (which stores them) and the browser (which selects by them). A group lists its member cards in `cards` and its member groups in `groups`; it holds at least two members, a card or a group is a member of at most one group, and no group holds itself. A card's chain runs from the group it is in to the outermost one; the outermost group is what a click selects, a drag moves and a thread lays out as one item.
 *
 * After Figma's nested groups (a click selects the outermost group, a double-click goes one level in, Escape one level out; https://help.figma.com/hc/en-us/articles/360039832054-The-difference-between-frames-and-groups) and Excalidraw's groupIds (each element carries its groups innermost to outermost; https://github.com/excalidraw/excalidraw, the element field `groupIds`).
 */
import type { Group } from "./board.js";

export type Groups = Record<string, Group>;

/** A group's members: its cards, then its groups. */
export function membersOf(group: Group): string[] {
  return [...group.cards, ...(group.groups ?? [])];
}

/** The group that lists a card or a group as its member, if any. */
export function parentOf(groups: Groups, id: string): string | undefined {
  for (const [name, group] of Object.entries(groups)) if (group.cards.includes(id) || group.groups?.includes(id)) return name;
  return undefined;
}

/** The groups around a card or a group, innermost first (a group's own name is not in it). */
export function chainOf(groups: Groups, id: string): string[] {
  const chain: string[] = [];
  for (let at = parentOf(groups, id); at !== undefined && !chain.includes(at); at = parentOf(groups, at)) chain.push(at);
  return chain;
}

/** The outermost group around a card or a group, or the id itself when nothing holds it. */
export function topOf(groups: Groups, id: string): string {
  const chain = chainOf(groups, id);
  return chain[chain.length - 1] ?? id;
}

/** Every card of a group, its nested groups' cards included, in member order. */
export function cardsIn(groups: Groups, name: string, seen = new Set<string>()): string[] {
  const group = groups[name];
  if (!group || seen.has(name)) return [];
  seen.add(name);
  const found = [...group.cards];
  for (const inner of group.groups ?? []) found.push(...cardsIn(groups, inner, seen));
  return found;
}

/** The groups no group holds. */
export function topGroups(groups: Groups): string[] {
  const top: string[] = [];
  for (const name of Object.keys(groups)) if (parentOf(groups, name) === undefined) top.push(name);
  return top;
}

/** How many levels of groups a group holds below itself: 0 for a group of cards alone. */
export function heightOf(groups: Groups, name: string, seen = new Set<string>()): number {
  if (seen.has(name)) return 0;
  seen.add(name);
  let height = 0;
  for (const inner of groups[name]?.groups ?? []) height = Math.max(height, 1 + heightOf(groups, inner, seen));
  return height;
}

/**
 * What a click on a card selects: the member of the entered group that holds the card (a group or the card itself), or the card's outermost group when the card is not inside the entered group. `group` is null when the card is selected alone.
 */
export function unitOf(groups: Groups, card: string, entered: string | null): { group: string | null; cards: string[] } {
  const chain = chainOf(groups, card);
  const at = entered === null ? -1 : chain.indexOf(entered);
  const index = at < 0 ? chain.length - 1 : at - 1;
  const group = index >= 0 ? chain[index]! : null;
  return { group, cards: group ? cardsIn(groups, group) : [card] };
}

/** What is wrong with a page's groups, each as a sentence; empty when they are sound. */
export function groupProblems(groups: Groups, cards: Set<string>): string[] {
  const problems: string[] = [];
  const holder = new Map<string, string>();
  for (const [name, group] of Object.entries(groups)) {
    if (membersOf(group).length < 2) problems.push(`group ${name} holds fewer than two members`);
    for (const card of group.cards) {
      if (!cards.has(card)) problems.push(`group ${name} names card ${card}, which the page does not have`);
      if (holder.has(card)) problems.push(`card ${card} is in two groups, ${holder.get(card)} and ${name}`);
      holder.set(card, name);
    }
    for (const inner of group.groups ?? []) {
      if (!groups[inner]) problems.push(`group ${name} names group ${inner}, which the page does not have`);
      if (holder.has(`group:${inner}`)) problems.push(`group ${inner} is in two groups, ${holder.get(`group:${inner}`)} and ${name}`);
      holder.set(`group:${inner}`, name);
    }
  }
  for (const name of Object.keys(groups)) {
    const visited = new Set<string>([name]);
    for (let at = parentOf(groups, name); at !== undefined; at = parentOf(groups, at)) {
      if (visited.has(at)) {
        problems.push(`group ${name} holds itself through ${[...visited].join(" > ")}`);
        break;
      }
      visited.add(at);
    }
  }
  return problems;
}

/** The groups with one group taken apart, one level: its members go to the group that held it, in its place, or stand alone. */
export function dissolve(groups: Groups, name: string): Groups {
  const gone = groups[name];
  if (!gone) return groups;
  const parent = parentOf(groups, name);
  const next: Groups = {};
  for (const [key, group] of Object.entries(groups)) {
    if (key === name) continue;
    if (key !== parent) {
      next[key] = group;
      continue;
    }
    const inner: string[] = [];
    for (const id of group.groups ?? []) {
      if (id === name) inner.push(...(gone.groups ?? []));
      else inner.push(id);
    }
    const merged: Group = { ...group, cards: [...group.cards, ...gone.cards], groups: inner };
    if (!inner.length) delete merged.groups;
    next[key] = merged;
  }
  return next;
}

/** Dissolve every group left with fewer than two members (its one member goes to the group that held it), until none is. */
export function settle(groups: Groups): Groups {
  let next = groups;
  for (let thin = findThin(next); thin !== undefined; thin = findThin(next)) next = dissolve(next, thin);
  return next;
}

function findThin(groups: Groups): string | undefined {
  for (const [name, group] of Object.entries(groups)) if (membersOf(group).length < 2) return name;
  return undefined;
}

/** The groups without the given cards; a group left with fewer than two members dissolves, its last member going to the group that held it. */
export function withoutCards(groups: Groups, ids: string[]): Groups {
  const next: Groups = {};
  for (const [name, group] of Object.entries(groups)) {
    const cards: string[] = [];
    for (const id of group.cards) if (!ids.includes(id)) cards.push(id);
    next[name] = { ...group, cards };
  }
  return settle(next);
}

/**
 * The groups with a new (or remade) group `name` holding `cards` and `inner` groups, which leave the groups they were in. The group stays in the group that held it; a new group goes into the group that held all of its members, when one did (grouping inside an entered group), else it stands alone. A group remade without some of its old members hands those to the group that held it.
 */
export function withGroup(groups: Groups, name: string, cards: string[], inner: string[], title?: string): Groups {
  const old = groups[name];
  let parent = old ? parentOf(groups, name) : undefined;
  if (!old) {
    const parents = new Set<string | undefined>();
    for (const id of [...cards, ...inner]) parents.add(parentOf(groups, id));
    if (parents.size === 1) parent = [...parents][0];
  }
  let next: Groups = { ...groups };
  if (old) {
    const dropped: string[] = [];
    for (const id of membersOf(old)) if (!cards.includes(id) && !inner.includes(id)) dropped.push(id);
    if (parent && dropped.length) {
      const holder = next[parent]!;
      const droppedCards = dropped.filter((id) => old.cards.includes(id));
      const droppedGroups = dropped.filter((id) => old.groups?.includes(id));
      next[parent] = { ...holder, cards: [...holder.cards, ...droppedCards], ...(droppedGroups.length || holder.groups?.length ? { groups: [...(holder.groups ?? []), ...droppedGroups] } : {}) };
    }
  }
  const made: Group = { cards: [...cards], ...(inner.length ? { groups: [...inner] } : {}), ...(title ? { title } : {}) };
  const members = new Set([...cards, ...inner]);
  const stripped: Groups = {};
  for (const [key, group] of Object.entries(next)) {
    if (key === name) continue;
    const keptCards: string[] = [];
    for (const id of group.cards) if (!members.has(id)) keptCards.push(id);
    const keptGroups: string[] = [];
    for (const id of group.groups ?? []) if (!members.has(id)) keptGroups.push(id);
    if (key === parent && !keptGroups.includes(name)) keptGroups.push(name);
    stripped[key] = { ...group, cards: keptCards, ...(keptGroups.length ? { groups: keptGroups } : {}) };
    if (!keptGroups.length) delete stripped[key]!.groups;
  }
  next = {};
  const order = old ? Object.keys(groups) : [...Object.keys(groups), name];
  for (const key of order) {
    if (key === name) next[key] = made;
    else if (stripped[key]) next[key] = stripped[key]!;
  }
  return settle(next);
}
