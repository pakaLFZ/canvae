/**
 * The left rail, as folio's: a pane over the canvas listing the board's pages, shut or open by the panel button in
 * the top-left corner (remembered per browser), and as wide as its inner edge is dragged. A page is chosen by a click,
 * renamed by a double-click, added at the foot. It lists pages only. While it is shut, and if the settings' page dots are on, the pages stand under the panel
 * button as round glass buttons holding their numbers, each widening into a pill with its page's name under the pointer.
 */
import { Check, House, Copy, FolderClosed, FolderOpen, FolderPlus, PanelLeft, Pencil, Plus, Trash2, X } from "lucide-react";
import { closestCenter, DndContext, DragOverlay, MeasuringStrategy, pointerWithin, PointerSensor, useSensor, useSensors, type CollisionDetection, type DragMoveEvent, type DragStartEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useValue } from "@tldraw/state-react";
import type { Editor } from "./editor";
import { paneInset } from "./paneInset";
import { addFolder, addPage, board, copyText, deleteFolder, deletePage, moveFolder, movePage, READ_ONLY, renameBoard, renameFolder, renamePage, say, TOKEN, copyPageReference, pageDots, viewOnly, type Folder } from "./model";
import { atPointer } from "./dragPlace";

const SLIDE = { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };

const OPEN_KEY = "canvae.rail";
const WIDTH_KEY = "canvae.rail.width";
const SHUT_KEY = `canvae.rail.shut.${TOKEN}`;
const MIN_W = 220;
const MAX_W = 420;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

function slug(title: string, taken: string[]): string {
  let id = title.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "page";
  for (let n = 2; taken.includes(id); n++) id = `${id.replace(/-\d+$/, "")}-${n}`;
  return id;
}

/** An inline field for a name: Enter or leaving it saves (the server refuses an empty name with its own message), Escape cancels. */
function NameField({ value, label, className, onSave, onDone }: { value: string; label: string; className: string; onSave: (name: string) => Promise<unknown>; onDone: () => void }) {
  const [draft, setDraft] = useState(value);
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onDone();
    if (save && draft.trim() !== value) void onSave(draft.trim()).catch(() => undefined);
  };
  return (
    <input
      className={className}
      autoFocus
      aria-label={label}
      value={draft}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
    />
  );
}

function BoardTitle({ title }: { title: string | undefined }) {
  const [renaming, setRenaming] = useState(false);
  const locked = useValue(viewOnly);
  const editable = !READ_ONLY && !locked && title !== undefined;
  if (renaming && title !== undefined) return <NameField value={title} label="Board title" className="rail-input rail-title-input" onSave={renameBoard} onDone={() => setRenaming(false)} />;
  return (
    <div className="rail-title-row">
      <h1 className="rail-title" onDoubleClick={() => editable && setRenaming(true)}>
        {title}
      </h1>
      {editable ? (
        <button className="icon-button small rail-title-edit" aria-label="Rename the board" onClick={() => setRenaming(true)}>
          <Pencil size={13} strokeWidth={1.75} />
        </button>
      ) : null}
    </div>
  );
}

/** One row of the rail as the drag sees it: a folder, or a page on the top level (folder null) or in a folder. */
interface Row {
  id: string;
  kind: "page" | "folder";
  folder: string | null;
}

interface Tree {
  rail: string[];
  folders: Record<string, Folder>;
}

function rowsOf(tree: Tree, open: (folder: string) => boolean): Row[] {
  const rows: Row[] = [];
  for (const item of tree.rail) {
    const folder = tree.folders[item];
    if (!folder) {
      rows.push({ id: item, kind: "page", folder: null });
      continue;
    }
    rows.push({ id: item, kind: "folder", folder: null });
    if (open(item)) for (const page of folder.pages) rows.push({ id: page, kind: "page", folder: item });
  }
  return rows;
}

/**
 * Where a dragged row would land: the rows in their new order and the folder the dragged page would join. A page held over a folder's title goes into that folder, last (over the top quarter of the title it goes before the folder instead); a page held over another page takes that page's place and joins its folder, or the top level; a folder moves on the top level only. As in a file tree (VS Code's explorer, macOS Finder's list view).
 */
function project(rows: Row[], active: string, over: string | null, zone: Zone): { rows: Row[]; folder: string | null; into: boolean } {
  const from = rows.findIndex((r) => r.id === active);
  const row = rows[from];
  const target = rows.find((r) => r.id === over);
  if (!row || !target || target.id === active) return { rows, folder: row?.folder ?? null, into: false };
  if (row.kind === "page" && target.kind === "folder") {
    const rest = rows.filter((r) => r.id !== active);
    let at = rest.findIndex((r) => r.id === target.id);
    if (zone === "into") while (rest[at + 1]?.folder === target.id) at += 1;
    rest.splice(zone === "into" ? at + 1 : at, 0, { ...row, folder: zone === "into" ? target.id : null });
    return { rows: rest, folder: zone === "into" ? target.id : null, into: zone === "into" };
  }
  const to = rows.indexOf(row.kind === "folder" && target.folder ? rows.find((r) => r.id === target.folder)! : target);
  return { rows: arrayMove(rows, from, to), folder: row.kind === "folder" ? null : target.folder, into: false };
}

/** Over a folder's title: its top quarter puts a page before the folder, the rest into it. */
type Zone = "before" | "into";
/** The tree the rows make once the dragged row has landed; a folder whose pages are not among the rows keeps them. */
function rebuild(tree: Tree, rows: Row[], active: string, folder: string | null, shown: (folder: string) => boolean): Tree {
  const folders: Record<string, Folder> = {};
  for (const [id, f] of Object.entries(tree.folders)) folders[id] = { title: f.title, pages: shown(id) ? [] : f.pages.filter((p) => p !== active) };
  const top: string[] = [];
  for (const row of rows) {
    if (row.kind === "folder") {
      top.push(row.id);
      continue;
    }
    const parent = row.id === active ? folder : row.folder;
    if (parent === null) top.push(row.id);
    else folders[parent]!.pages.push(row.id);
  }
  return { rail: top, folders };
}

/** The row under the pointer, else the nearest one. */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : closestCenter(args);
};

function nextIn(list: string[], id: string): string | null {
  return list[list.indexOf(id) + 1] ?? null;
}

/** A row's hover tools: rename, then whatever else it offers, then delete with a confirmation in place. */
function RowTools({ title, noun, locked, onRename, onDelete, children }: { title: string; noun: string; locked: boolean; onRename: () => void; onDelete: () => void; children?: React.ReactNode }) {
  const [confirming, setConfirming] = useState(false);
  if (READ_ONLY) return <>{children}</>;
  if (confirming)
    return (
      <span className="confirm" role="group" aria-label={`Delete the ${noun} ${title}?`}>
        <button className="icon-button small" aria-label={`Keep the ${noun}`} onClick={() => setConfirming(false)}>
          <X size={14} strokeWidth={1.75} />
        </button>
        <button
          className="icon-button small danger-solid"
          aria-label={`Delete the ${noun}`}
          onClick={() => {
            setConfirming(false);
            onDelete();
          }}
          autoFocus
        >
          <Check size={14} strokeWidth={1.75} />
        </button>
      </span>
    );
  return (
    <>
      {locked ? null : (
        <button className="icon-button small rail-row-edit" aria-label={`Rename ${noun} ${title}`} onClick={onRename}>
          <Pencil size={13} strokeWidth={1.75} />
        </button>
      )}
      {children}
      {locked ? null : (
        <button className="icon-button small rail-row-delete" aria-label={`Delete ${noun} ${title}`} onClick={() => setConfirming(true)}>
          <Trash2 size={13} strokeWidth={1.75} />
        </button>
      )}
    </>
  );
}

/** A sortable row: it slides aside while another row is dragged past, and stands as the landing place, indented as it will land, while it is itself dragged. */
function SortableRow({ id, depth, landing, target, disabled, children }: { id: string; depth: number; landing: boolean; target: Zone | null; disabled: boolean; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id, disabled, transition: SLIDE });
  const style = { transform: transform ? CSS.Translate.toString({ ...transform, x: 0 }) : undefined, transition, "--depth": depth } as React.CSSProperties;
  const classes = ["rail-row-wrap"];
  if (landing) classes.push("landing");
  if (target === "into") classes.push("drop-target");
  if (target === "before") classes.push("drop-before");
  return (
    <div ref={setNodeRef} style={style} className={classes.join(" ")} {...attributes} {...listeners} aria-disabled={undefined} tabIndex={-1}>
      {children}
    </div>
  );
}

function PageRow({ editor, id, title, current, locked, setRenaming }: { editor: Editor; id: string; title: string; current: boolean; locked: boolean; setRenaming: (on: boolean) => void }) {
  return (
    <>
      <button
        className="rail-row"
        aria-current={current ? "page" : undefined}
        onClick={() => editor.setCurrentPage(`page:${id}` as never)}
        onDoubleClick={() => {
          if (!READ_ONLY && !locked) setRenaming(true);
        }}
      >
        <span className="rail-row-title">{title}</span>
      </button>
      <RowTools title={title} noun="page" locked={locked} onRename={() => setRenaming(true)} onDelete={() => void deletePage(id)}>
        <button className="icon-button small rail-row-copy" aria-label="Copy page reference" data-tip="Copy page reference" onClick={() => copyPageReference(id)}>
          <Copy size={13} strokeWidth={1.75} />
        </button>
      </RowTools>
    </>
  );
}

function FolderRow({ id, title, open, holdsCurrent, locked, toggle, setRenaming }: { id: string; title: string; open: boolean; holdsCurrent: boolean; locked: boolean; toggle: () => void; setRenaming: (on: boolean) => void }) {
  return (
    <>
      <button
        className={holdsCurrent ? "rail-row rail-folder holds-current" : "rail-row rail-folder"}
        aria-expanded={open}
        aria-label={`Folder ${title}`}
        onClick={toggle}
        onDoubleClick={() => {
          if (!READ_ONLY && !locked) setRenaming(true);
        }}
      >
        {open ? <FolderOpen className="rail-folder-icon" size={14} strokeWidth={1.75} /> : <FolderClosed className="rail-folder-icon" size={14} strokeWidth={1.75} />}
        <span className="rail-row-title">{title}</span>
      </button>
      <RowTools title={title} noun="folder" locked={locked} onRename={() => setRenaming(true)} onDelete={() => void deleteFolder(id)} />
    </>
  );
}

/** The pages while the rail is shut: a round button per page, numbered in page order, that slides in after the one above it and widens into its page's name on hover; an open folder's pages stand together, set apart from the rest by a little space, and a shut folder's pages are not shown (the numbers stay the pages' places in reading order). */
function PageDock({ editor, tree, shut, pages, current }: { editor: Editor; tree: Tree; shut: Set<string>; pages: { id: string; title: string }[]; current: string }) {
  let index = 0;
  const button = (id: string) => {
    const page = pages.find((p) => p.id === id);
    if (!page) return null;
    const number = ++index;
    return (
      <button
        key={page.id}
        className="dock-page"
        style={{ animationDelay: `${(number - 1) * 30}ms` }}
        aria-label={page.title}
        aria-current={page.id === current ? "page" : undefined}
        onClick={() => editor.setCurrentPage(`page:${page.id}` as never)}
      >
        <span className="dock-number">{number}</span>
        <span className="dock-title">{page.title}</span>
      </button>
    );
  };
  const items = [];
  for (const item of tree.rail) {
    const folder = tree.folders[item];
    if (!folder) {
      items.push(button(item));
      continue;
    }
    if (shut.has(item)) {
      index += folder.pages.length;
      continue;
    }
    if (!folder.pages.length) continue;
    const buttons = [];
    for (const page of folder.pages) buttons.push(button(page));
    items.push(
      <div key={item} className="dock-folder" role="group" aria-label={folder.title}>
        {buttons}
      </div>,
    );
  }
  return (
    <nav className="page-dock" aria-label="Pages">
      {items}
    </nav>
  );
}

export function Rail({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(() => stored(OPEN_KEY) !== "shut");
  const [width, setWidth] = useState(() => Math.min(MAX_W, Math.max(MIN_W, Number(stored(WIDTH_KEY)) || 232)));
  const [adding, setAdding] = useState<"page" | "folder" | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [shut, setShut] = useState<Set<string>>(() => new Set(JSON.parse(stored(SHUT_KEY) ?? "[]") as string[]));
  const loaded = useValue(board);
  const currentPage = useValue("page", () => editor.getCurrentPageId().slice("page:".length), [editor]);
  const locked = useValue(viewOnly);
  const dots = useValue(pageDots);
  const resizing = useRef(false);
  const [preview, setPreview] = useState<Tree | null>(null);
  const [drag, setDrag] = useState<{ id: string; kind: Row["kind"]; over: string | null; zone: Zone } | null>(null);
  const pointer = useSensor(PointerSensor, { activationConstraint: { distance: 4 } });
  const sensors = useSensors(...(READ_ONLY ? [] : [pointer]));
  useEffect(() => {
    if (!drag) setPreview(null);
  }, [loaded]);
  useEffect(() => {
    if (READ_ONLY || locked) return;
    const onKey = (event: KeyboardEvent) => {
      const active = document.activeElement;
      if (event.key !== "F2" || editor.getEditingShapeId() || (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || (active as HTMLElement).isContentEditable))) return;
      event.preventDefault();
      setRenaming(currentPage);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editor, currentPage, locked]);
  const pages = loaded?.pages ?? [];
  const tree: Tree = preview ?? { rail: loaded?.rail ?? pages.map((p) => p.id), folders: loaded?.folders ?? {} };
  const shown = (folder: string) => !shut.has(folder) && drag?.kind !== "folder";
  const rows = rowsOf(tree, shown);
  const landing = drag ? project(rows, drag.id, drag.over, drag.zone) : null;
  const setFolderShut = (folder: string, on: boolean) => {
    const next = new Set(shut);
    if (on) next.add(folder);
    else next.delete(folder);
    store(SHUT_KEY, JSON.stringify([...next]));
    setShut(next);
  };
  const begin = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    setPreview(tree);
    setDrag({ id, kind: tree.folders[id] ? "folder" : "page", over: id, zone: "into" });
  };
  const moving = ({ over, activatorEvent, delta }: DragMoveEvent) => {
    const overId = over ? String(over.id) : null;
    const pointerY = (activatorEvent as PointerEvent).clientY + delta.y;
    const zone: Zone = over && pointerY < over.rect.top + over.rect.height / 4 ? "before" : "into";
    setDrag((now) => (now && (now.over !== overId || now.zone !== zone) ? { ...now, over: overId, zone } : now));
  };
  const cancel = () => {
    setDrag(null);
    setPreview(null);
  };
  const drop = () => {
    if (!drag || !landing) return cancel();
    const after = rebuild(tree, landing.rows, drag.id, landing.folder, shown);
    setDrag(null);
    if (JSON.stringify(after) === JSON.stringify(tree)) return setPreview(null);
    setPreview(after);
    if (landing.folder) setFolderShut(landing.folder, false);
    const sent = drag.kind === "folder" ? moveFolder(drag.id, nextIn(after.rail, drag.id)) : movePage(drag.id, landing.folder, nextIn(landing.folder ? after.folders[landing.folder]!.pages : after.rail, drag.id));
    sent.catch(() => setPreview(null));
  };
  useEffect(() => {
    document.documentElement.style.setProperty("--rail-w", `${open ? width : 0}px`);
  }, [open, width]);
  const toggle = () => {
    store(OPEN_KEY, open ? "shut" : "open");
    setOpen(!open);
  };
  const add = () => {
    const kind = adding;
    setAdding(null);
    const name = title.trim();
    setTitle("");
    if (!name || !loaded) return;
    const taken: string[] = [];
    for (const page of loaded.pages) taken.push(page.id);
    for (const folder of Object.keys(loaded.folders ?? {})) taken.push(folder);
    if (kind === "folder") void addFolder(slug(name, taken), name);
    else void addPage(slug(name, taken), name);
  };
  const resize = (event: React.PointerEvent) => {
    resizing.current = true;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    document.documentElement.dataset.resizing = "";
  };
  const rowFor = (row: Row) => {
    const folder = row.kind === "folder" ? tree.folders[row.id] : undefined;
    const name = folder ? folder.title : (pages.find((p) => p.id === row.id)?.title ?? row.id);
    const isLanding = drag?.id === row.id;
    const depth = isLanding && !landing?.into ? (landing?.folder ? 1 : 0) : row.folder ? 1 : 0;
    const overTitle = drag?.kind === "page" && drag.over === row.id && row.kind === "folder";
    const target = overTitle ? drag.zone : null;
    const editing = renaming === row.id;
    return (
      <SortableRow key={row.id} id={row.id} depth={depth} landing={isLanding} target={target} disabled={READ_ONLY || locked || editing}>
        {editing ? (
          <NameField value={name} label={folder ? "Folder title" : "Page title"} className="rail-input" onSave={(next) => (folder ? renameFolder(row.id, next) : renamePage(row.id, next))} onDone={() => setRenaming(null)} />
        ) : folder ? (
          <FolderRow id={row.id} title={name} open={!shut.has(row.id)} holdsCurrent={shut.has(row.id) && folder.pages.includes(currentPage)} locked={locked} toggle={() => setFolderShut(row.id, !shut.has(row.id))} setRenaming={(on) => setRenaming(on ? row.id : null)} />
        ) : (
          <PageRow editor={editor} id={row.id} title={name} current={row.id === currentPage} locked={locked} setRenaming={(on) => setRenaming(on ? row.id : null)} />
        )}
      </SortableRow>
    );
  };
  const lifted = drag ? (drag.kind === "folder" ? tree.folders[drag.id]?.title : pages.find((p) => p.id === drag.id)?.title) : undefined;
  const adder = READ_ONLY || locked || !adding ? null : (
    <input
      className="rail-input"
      autoFocus
      aria-label={adding === "folder" ? "Folder title" : "Page title"}
      placeholder={adding === "folder" ? "Folder title" : "Page title"}
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={add}
      onKeyDown={(e) => {
        if (e.key === "Enter") add();
        if (e.key === "Escape") {
          setTitle("");
          setAdding(null);
        }
      }}
    />
  );
  const addButton = (kind: "page" | "folder") => (
    <button key={kind} className="icon-button rail-home" aria-label={kind === "folder" ? "New folder" : "New page"} aria-pressed={adding === kind} onClick={() => setAdding(kind)}>
      {kind === "folder" ? <FolderPlus size={16} strokeWidth={1.75} /> : <Plus size={16} strokeWidth={1.75} />}
    </button>
  );
  return (
    <>
      <button className={open ? "rail-toggle" : "rail-toggle shut"} aria-label={open ? "Hide pages" : "Show pages"} aria-expanded={open} onClick={toggle}>
        <PanelLeft size={16} strokeWidth={1.75} />
      </button>
      <aside className="rail pane" style={{ width, transform: open ? "none" : `translateX(calc(-100% - 24px))`, visibility: open ? "visible" : "hidden" }} aria-label="Pages">
        <header className="rail-head">
          <button className="icon-button rail-home" aria-label="Back to the workspace home" onClick={() => location.assign("/")}>
            <House size={16} strokeWidth={1.75} />
          </button>
          <button
            className="icon-button rail-home"
            aria-label="Copy board id"
            onClick={() => {
              void copyText(TOKEN ?? "");
              say(`Copied the board id ${TOKEN}`);
            }}
          >
            <Copy size={16} strokeWidth={1.75} />
          </button>
          {READ_ONLY || locked ? null : [addButton("page"), addButton("folder")]}
        </header>
        {adder ? <div className="rail-adder">{adder}</div> : null}
        <BoardTitle title={loaded?.title} />
        <div className="rail-section">
          <DndContext sensors={sensors} collisionDetection={underPointer} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }} onDragStart={begin} onDragMove={moving} onDragEnd={drop} onDragCancel={cancel}>
            <SortableContext items={rows.map((r) => r.id)} strategy={drag?.kind === "page" && drag.over && tree.folders[drag.over] ? () => null : verticalListSortingStrategy}>
              {rows.map(rowFor)}
            </SortableContext>
            {createPortal(<DragOverlay modifiers={atPointer} dropAnimation={{ duration: 200, easing: SLIDE.easing }}>
              {lifted !== undefined ? (
                <div className="rail-row-wrap lifted">
                  <span className={drag?.kind === "folder" ? "rail-row rail-folder" : "rail-row"}>
                    {drag?.kind === "folder" ? <FolderClosed className="rail-folder-icon" size={14} strokeWidth={1.75} /> : null}
                    <span className="rail-row-title">{lifted}</span>
                  </span>
                </div>
              ) : null}
            </DragOverlay>, document.body)}
          </DndContext>
        </div>
      </aside>
      {open || !dots ? null : <PageDock editor={editor} tree={tree} shut={shut} pages={pages} current={currentPage} />}
      {open ? (
        <div
          className="rail-resizer"
          style={{ left: `calc(var(--inset) + ${width}px - 4px)` }}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the pages panel"
          onPointerDown={resize}
          onPointerMove={(event) => {
            if (resizing.current) setWidth(Math.min(MAX_W, Math.max(MIN_W, event.clientX - paneInset())));
          }}
          onPointerUp={() => {
            resizing.current = false;
            delete document.documentElement.dataset.resizing;
            store(WIDTH_KEY, String(width));
          }}
        />
      ) : null}
    </>
  );
}
