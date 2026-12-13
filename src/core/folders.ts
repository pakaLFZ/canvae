/**
 * Folders of pages in the rail. The rail's top level holds loose pages and folders in order, and a folder holds pages in order (one level: no folder in a folder). `pages` in board.json stays every page in reading order, each folder's pages in its place, so everything that reads page order is unchanged; `rail` and `folders` are written only while the board has a folder.
 */
import { Refused, type BoardFile } from "./board.js";

export interface Folder {
  title: string;
  pages: string[];
}

export interface Tree {
  rail: string[];
  folders: Record<string, Folder>;
}

export function treeOf(board: Pick<BoardFile, "pages" | "rail" | "folders">): Tree {
  if (!board.rail) return { rail: [...board.pages], folders: {} };
  const folders: Record<string, Folder> = {};
  for (const [id, folder] of Object.entries(board.folders ?? {})) folders[id] = { title: folder.title, pages: [...folder.pages] };
  return { rail: [...board.rail], folders };
}

/** Every page in reading order: the rail with each folder's pages in its place. */
export function flatten(tree: Tree): string[] {
  const pages: string[] = [];
  for (const item of tree.rail) {
    const folder = tree.folders[item];
    if (!folder) pages.push(item);
    else for (const page of folder.pages) pages.push(page);
  }
  return pages;
}

/** Write a tree into a board file: its pages in reading order, and the rail and folders only while there is a folder. */
export function plant(board: BoardFile, tree: Tree): void {
  board.pages = flatten(tree);
  if (Object.keys(tree.folders).length) {
    board.rail = tree.rail;
    board.folders = tree.folders;
  } else {
    delete board.rail;
    delete board.folders;
  }
}

/** The folder a page is in, or null on the rail's top level. */
export function folderOf(tree: Tree, page: string): string | null {
  for (const [id, folder] of Object.entries(tree.folders)) if (folder.pages.includes(page)) return id;
  return null;
}

function where(folder: string | null): string {
  return folder === null ? "the top level of the rail" : `folder ${folder}`;
}

function mustHold(list: string[], before: string | null, folder: string | null): void {
  if (before !== null && !list.includes(before)) throw new Refused(`${before} is not in ${where(folder)}`, folder === null ? "--before takes a loose page or a folder; canvae outline lists them" : `--before takes a page of folder ${folder}, or leave it out to put the page last`);
}

function insert(list: string[], item: string, before: string | null): void {
  if (before === null) list.push(item);
  else list.splice(list.indexOf(before), 0, item);
}

function needFolder(tree: Tree, folder: string): Folder {
  const found = tree.folders[folder];
  if (!found) throw new Refused(`no folder ${folder}; folders are ${Object.keys(tree.folders).join(", ") || "none yet"}`, `canvae folder add ${folder} --title "<title>"`);
  return found;
}

/** Take a page off the rail and out of its folder. */
export function takePage(tree: Tree, page: string): void {
  drop(tree.rail, page);
  for (const folder of Object.values(tree.folders)) drop(folder.pages, page);
}

function drop(list: string[], item: string): void {
  const at = list.indexOf(item);
  if (at >= 0) list.splice(at, 1);
}

/** Put a page into a folder (null: the rail's top level), before an item of that list, or last. */
export function placePage(tree: Tree, page: string, folder: string | null, before: string | null): void {
  if (before === page) return;
  const list = folder === null ? tree.rail : needFolder(tree, folder).pages;
  mustHold(list, before, folder);
  takePage(tree, page);
  insert(list, page, before);
}

/** Put a folder before an item of the rail's top level, or last. */
export function placeFolder(tree: Tree, folder: string, before: string | null): void {
  needFolder(tree, folder);
  if (before === folder) return;
  mustHold(tree.rail, before, null);
  drop(tree.rail, folder);
  insert(tree.rail, folder, before);
}

export function addFolder(tree: Tree, id: string, title: string, before: string | null): void {
  if (tree.folders[id]) throw new Refused(`folder ${id} exists`, `canvae folder set ${id} --title "<title>"`);
  if (!title.trim()) throw new Refused("a folder needs a title", `canvae folder add ${id} --title "<title>"`);
  mustHold(tree.rail, before, null);
  tree.folders[id] = { title: title.trim(), pages: [] };
  insert(tree.rail, id, before);
}

/** Take a folder off the rail; its pages stay, on the top level where the folder stood. */
export function removeFolder(tree: Tree, id: string): void {
  const folder = needFolder(tree, id);
  const at = tree.rail.indexOf(id);
  tree.rail.splice(at, 1, ...folder.pages);
  delete tree.folders[id];
}

export function renameFolder(tree: Tree, id: string, title: string): void {
  const folder = needFolder(tree, id);
  if (!title.trim()) throw new Refused("a folder title cannot be empty", `canvae folder set ${id} --title "<title>"`);
  folder.title = title.trim();
}

/** Give the pages the reading order `order` (the same pages, reordered) while every folder keeps its places: the page at each place is replaced by the page `order` puts there. */
export function reorder(tree: Tree, order: string[]): void {
  let next = 0;
  const swap = (item: string) => (tree.folders[item] ? item : order[next++]!);
  tree.rail = tree.rail.map((item) => {
    const folder = tree.folders[item];
    if (folder) folder.pages = folder.pages.map(swap);
    return swap(item);
  });
}
