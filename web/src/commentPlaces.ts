/**
 * Where a comment's region falls inside each card it touches, measured in the user's browser at the moment of sending: the part of the card in card-local board units and in window pixels, and, for a card showing a same-site page, the part in that page's document pixels with the elements under the region's centre and the ones the region holds, so an agent can tell which element inside the card was meant.
 */
import { CARD, editor, type CardShape } from "./editor";

export type Rect = [number, number, number, number];

export interface ElementSeen {
  tag: string;
  id?: string;
  class?: string;
  text?: string;
  /** In the frame's document pixels for an element of a card's page; in card-local board units for an element the board draws itself. */
  box: Rect;
  path: string;
}

export interface FrameSeen {
  src: string | null;
  /** The frame's own window in CSS pixels, before the board's zoom. */
  size?: [number, number];
  scroll?: [number, number];
  /** The region inside the frame's document, in its CSS pixels (scroll included). */
  part?: Rect;
  centre?: ElementSeen[];
  inside?: ElementSeen[];
  insideCount?: number;
  unreadable?: string;
}

export interface CardSeen {
  card: string;
  box: Rect;
  /** The region's part of the card, from the card's top-left corner, in board units. */
  part: Rect;
  /** The same part in the user's window, CSS pixels. */
  partPx: Rect;
  /** What the card showed: "live" (its page running), "picture" (a poster of its page), or "board" (drawn by the board: a table, chart, text, control). */
  shows: "live" | "picture" | "board";
  frame?: FrameSeen;
  centre?: ElementSeen[];
  inside?: ElementSeen[];
  insideCount?: number;
}

const SKIPPED = new Set(["html", "body", "head", "script", "style", "meta", "link", "title", "noscript", "template", "br", "defs", "clippath", "lineargradient", "radialgradient", "stop", "mask", "pattern", "symbol", "marker", "filter"]);
const NAMED = new Set(["circle", "ellipse", "rect", "path", "line", "polyline", "polygon", "text", "image", "img", "canvas", "video", "button", "input", "select", "textarea", "a", "td", "th", "li", "label", "summary"]);
const CENTRE_MAX = 6;
const INSIDE_MAX = 20;
const TEXT_MAX = 80;

const round = (value: number) => Math.round(value * 10) / 10;
const rounded = (rect: Rect): Rect => [round(rect[0]), round(rect[1]), round(rect[2]), round(rect[3])];

export function overlap(a: Rect, b: Rect): Rect | null {
  const left = Math.max(a[0], b[0]);
  const top = Math.max(a[1], b[1]);
  const right = Math.min(a[0] + a[2], b[0] + b[2]);
  const bottom = Math.min(a[1] + a[3], b[1] + b[3]);
  return right > left && bottom > top ? [left, top, right - left, bottom - top] : null;
}

function classOf(element: Element): string {
  return (element.getAttribute("class") ?? "").trim().replace(/\s+/g, " ");
}

/** A short CSS path to the element: tag, id and first classes of it and its ancestors, up to one with an id. */
function pathOf(element: Element): string {
  const steps: string[] = [];
  for (let at: Element | null = element; at && steps.length < 5; at = at.parentElement) {
    const tag = at.tagName.toLowerCase();
    if (tag === "html" || tag === "body") break;
    if (at.id) {
      steps.unshift(`${tag}#${at.id}`);
      break;
    }
    const classes = classOf(at).split(" ").filter(Boolean).slice(0, 2);
    steps.unshift(tag + classes.map((name) => `.${name}`).join(""));
  }
  return steps.join(" > ");
}

function ownText(element: Element): string {
  let text = "";
  for (const node of element.childNodes) if (node.nodeType === 3) text += node.textContent ?? "";
  return text.trim();
}

function describe(element: Element, box: Rect): ElementSeen {
  const seen: ElementSeen = { tag: element.tagName.toLowerCase(), box: rounded(box), path: pathOf(element) };
  if (element.id) seen.id = element.id;
  const classes = classOf(element);
  if (classes) seen.class = classes;
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text) seen.text = text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text;
  return seen;
}

/**
 * The elements of `root` under the centre of `rect` (topmost first) and the meaningful ones `rect` overlaps, most covered first. `rect` is in the client pixels of root's window; `toOut` turns a client rectangle into the units reported.
 */
function elementsIn(root: Element, rect: Rect, toOut: (box: Rect) => Rect): { centre: ElementSeen[]; inside: ElementSeen[]; insideCount: number } {
  const doc = root.ownerDocument;
  const centre: ElementSeen[] = [];
  for (const element of doc.elementsFromPoint(rect[0] + rect[2] / 2, rect[1] + rect[3] / 2)) {
    if (centre.length >= CENTRE_MAX) break;
    if (SKIPPED.has(element.tagName.toLowerCase()) || !root.contains(element) || element === root) continue;
    const box = element.getBoundingClientRect();
    centre.push(describe(element, toOut([box.left, box.top, box.width, box.height])));
  }
  const found: { element: Element; box: Rect; covered: number }[] = [];
  for (const element of root.querySelectorAll("*")) {
    if (SKIPPED.has(element.tagName.toLowerCase())) continue;
    const bounds = element.getBoundingClientRect();
    if (bounds.width < 1 && bounds.height < 1) continue;
    const box: Rect = [bounds.left, bounds.top, bounds.width, bounds.height];
    const shared = overlap(box, rect);
    if (!shared) continue;
    if (!element.id && !NAMED.has(element.tagName.toLowerCase()) && element.childElementCount > 0 && !ownText(element)) continue;
    const view = doc.defaultView?.getComputedStyle(element);
    if (view && (view.visibility === "hidden" || view.opacity === "0")) continue;
    found.push({ element, box, covered: (shared[2] * shared[3]) / Math.max(1, box[2] * box[3]) });
  }
  found.sort((a, b) => b.covered - a.covered || b.box[2] * b.box[3] - a.box[2] * a.box[3]);
  const inside: ElementSeen[] = [];
  for (const { element, box } of found.slice(0, INSIDE_MAX)) inside.push(describe(element, toOut(box)));
  return { centre, inside, insideCount: found.length };
}

/** The region inside a card's live frame, from its window pixels: the frame's document pixels and the elements there. */
function inFrame(frame: HTMLIFrameElement, partPx: Rect): FrameSeen {
  const seen: FrameSeen = { src: frame.getAttribute("src") };
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) return { ...seen, unreadable: "the frame's page is from another site, so its inside cannot be read" };
    const box = frame.getBoundingClientRect();
    const scale = box.width / Math.max(1, frame.offsetWidth);
    const client: Rect = [(partPx[0] - box.left) / scale - frame.clientLeft, (partPx[1] - box.top) / scale - frame.clientTop, partPx[2] / scale, partPx[3] / scale];
    const toDocument = (rect: Rect): Rect => [rect[0] + win.scrollX, rect[1] + win.scrollY, rect[2], rect[3]];
    const found = elementsIn(doc.body ?? doc.documentElement, client, toDocument);
    return { ...seen, size: [frame.clientWidth, frame.clientHeight], scroll: [round(win.scrollX), round(win.scrollY)], part: rounded(toDocument(client)), ...found };
  } catch {
    return { ...seen, unreadable: "the frame's page is from another site, so its inside cannot be read" };
  }
}

/**
 * Each card on the current page that `region` (board units) touches, or the cards named, with the region's part of it measured in board units, window pixels and, for a live page, the page's own pixels and elements. `toPx` turns a board rectangle into window pixels.
 */
export function cardsSeen(region: Rect, named: string[], toPx: (rect: Rect) => Rect): CardSeen[] {
  const seen: CardSeen[] = [];
  const zoom = editor.getCamera().z;
  for (const shape of editor.pageShapes.get()) {
    if (shape.type !== CARD) continue;
    const card = shape as CardShape;
    const box: Rect = [card.x, card.y, card.props.w, card.props.h];
    const part = overlap(region, box);
    if (!part || (named.length && !named.includes(card.props.card))) continue;
    const partPx = toPx(part);
    const entry: CardSeen = { card: card.props.card, box: rounded(box), part: rounded([part[0] - box[0], part[1] - box[1], part[2], part[3]]), partPx: rounded(partPx), shows: "board" };
    const shell = document.querySelector<HTMLElement>(`.shape-shell[data-shape-id="${CSS.escape(card.id)}"]`);
    const frame = shell?.querySelector<HTMLIFrameElement>("iframe.card-frame:not(.incoming)");
    if (frame) {
      entry.shows = "live";
      entry.frame = inFrame(frame, partPx);
    } else if (shell) {
      if (shell.querySelector("img.card-poster")) entry.shows = "picture";
      const origin = toPx(box);
      const toCard = (rect: Rect): Rect => [(rect[0] - origin[0]) / zoom, (rect[1] - origin[1]) / zoom, rect[2] / zoom, rect[3] / zoom];
      Object.assign(entry, elementsIn(shell, partPx, toCard));
    }
    seen.push(entry);
  }
  return seen;
}
