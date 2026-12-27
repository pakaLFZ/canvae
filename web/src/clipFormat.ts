/**
 * What a copied card looks like to every other program, and what a paste from one looks like to the board (docs/clipboard.md). The clipboard's own formats carry it: a picture as `image/png`, words, tables and pictures as ordinary `text/html` that Word, Excel or a browser read. Each item sits in an element whose `data-clip` attribute adds, as JSON, what plain HTML cannot say (a chart's numbers, a paper's DOI); a program that does not know the attribute ignores it.
 *
 * Mathematics stays as `$...$` inside `<span data-math>`, so a literal dollar sign is never taken for it.
 */
import { Marked } from "marked";

export const MATH = /\$\$[^$]+\$\$|\$[^$\n]+\$/;

/** The JSON in `data-clip`. `w` and `h` are the item's size on the board or slide it came from, in CSS pixels. */
export interface ClipNote {
  clip: 1;
  from: string;
  /** The card it came from, `<board>/<page>/<card>`. */
  place?: string;
  kind: "text" | "table" | "picture" | "paper";
  title?: string;
  w?: number;
  h?: number;
  /** A chart's data, in canvae's chart form (docs/reference.md). */
  chart?: unknown;
  /** The paper: `doi:...`, `arxiv:...` or another key canvae reads. */
  cite?: string;
  /** What drew the picture: file names and sha256 only, never a path. */
  source?: { script?: string; sha256?: string; inputs?: { file: string; sha256: string | null }[] };
}

export type Clip =
  | { kind: "text"; note: ClipNote | null; markdown: string }
  | { kind: "table"; note: ClipNote | null; columns: string[]; rows: string[][]; title: string }
  | { kind: "picture"; note: ClipNote | null; src: string; title: string }
  | { kind: "paper"; note: ClipNote; cite: string };

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const clipHtml = (note: ClipNote, inner: string) => `<div data-clip="${escapeHtml(JSON.stringify(note))}">${inner}</div>`;

const mathSpan = (source: string) => `<span data-math="">${escapeHtml(source)}</span>`;

/** Words with their `$...$` marked as mathematics and everything else as plain text. */
function plainHtml(text: string): string {
  let html = "";
  for (const part of text.split(new RegExp(`(${MATH.source})`))) html += MATH.test(part) ? mathSpan(part) : escapeHtml(part);
  return html;
}

const copied = new Marked({ gfm: true, breaks: true }, {
  extensions: [{
    name: "mathSource",
    level: "inline",
    start: (src) => src.indexOf("$"),
    tokenizer(src) {
      const found = new RegExp(`^(?:${MATH.source})`).exec(src);
      return found ? { type: "mathSource", raw: found[0] } : undefined;
    },
    renderer: (token) => mathSpan(token.raw),
  }],
  renderer: {
    link({ href, tokens }) {
      const words = this.parser.parseInline(tokens);
      return /^https?:/i.test(href) ? `<a href="${escapeHtml(href)}">${words}</a>` : words;
    },
  },
});

/** A text block's Markdown as plain HTML, its mathematics left as written. */
export const markdownHtml = (markdown: string) => copied.parse(markdown, { async: false }) as string;

export function tableHtml(columns: string[], rows: (string | number | null)[][], title: string): string {
  let html = "<table>";
  if (title) html += `<caption>${plainHtml(title)}</caption>`;
  html += "<thead><tr>";
  for (const column of columns) html += `<th>${plainHtml(column)}</th>`;
  html += "</tr></thead><tbody>";
  for (const row of rows) {
    html += "<tr>";
    for (const cell of row) html += `<td>${plainHtml(String(cell ?? ""))}</td>`;
    html += "</tr>";
  }
  return `${html}</tbody></table>`;
}

export const pictureHtml = (src: string, w: number, h: number, title: string) => `<img src="${escapeHtml(src)}" width="${Math.round(w)}" height="${Math.round(h)}" alt="${escapeHtml(title)}">`;

const inline = (node: Node): string => [...node.childNodes].map(inlineOf).join("");

/** Wrap words in a Markdown mark, keeping the spaces at their ends outside it, where Markdown needs them. */
function marked(words: string, mark: string): string {
  const [, before, middle, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(words)!;
  return middle ? `${before}${mark}${middle}${mark}${after}` : words;
}

function inlineOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/[ \t\n\r]+/g, " ").replace(/[\\*$]/g, (c) => `\\${c}`);
  if (!(node instanceof Element)) return "";
  const tag = node.tagName;
  if (node.hasAttribute("data-math")) return node.textContent ?? "";
  if (tag === "BR") return "\n";
  if (tag === "IMG" || tag === "SCRIPT" || tag === "STYLE") return "";
  const words = inline(node);
  if (!words) return "";
  if (tag === "B" || tag === "STRONG") return marked(words, "**");
  if (tag === "I" || tag === "EM") return marked(words, "*");
  if (tag === "S" || tag === "DEL" || tag === "STRIKE") return marked(words, "~~");
  if (tag === "SUB" || tag === "SUP" || tag === "U") return `<${tag.toLowerCase()}>${words}</${tag.toLowerCase()}>`;
  if (tag === "CODE") return `\`${node.textContent ?? ""}\``;
  const href = tag === "A" ? node.getAttribute("href") ?? "" : "";
  return /^https?:/i.test(href) ? `[${words}](${href.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : words;
}

const BLOCKS = /^(P|DIV|H[1-6]|UL|OL|LI|PRE|BLOCKQUOTE|TABLE|SECTION|ARTICLE|FIGURE)$/;

function listOf(list: Element, depth: number): string {
  const lines: string[] = [];
  let count = 0;
  for (const item of list.children) {
    if (/^(UL|OL)$/.test(item.tagName)) {
      lines.push(listOf(item, depth + 1));
      continue;
    }
    if (item.tagName !== "LI") continue;
    count += 1;
    const own: string[] = [];
    const inner: string[] = [];
    for (const child of item.childNodes) {
      if (child instanceof Element && /^(UL|OL)$/.test(child.tagName)) inner.push(listOf(child, depth + 1));
      else own.push(inlineOf(child));
    }
    lines.push(`${"   ".repeat(depth)}${list.tagName === "OL" ? `${count}.` : "-"} ${own.join("").trim()}`, ...inner);
  }
  return lines.join("\n");
}

/** The Markdown of pasted words: paragraphs, headings, lists, code, links and character styles; anything else keeps its words. */
export function markdownOf(root: Element): string {
  const blocks: string[] = [];
  let line = "";
  const flush = () => {
    if (line.trim()) blocks.push(line.trim());
    line = "";
  };
  for (const node of root.childNodes) {
    if (!(node instanceof Element) || !BLOCKS.test(node.tagName)) {
      line += inlineOf(node);
      continue;
    }
    flush();
    const heading = /^H([1-6])$/.exec(node.tagName);
    if (heading) blocks.push(`${"#".repeat(Number(heading[1]))} ${inline(node).trim()}`);
    else if (/^(UL|OL)$/.test(node.tagName)) blocks.push(listOf(node, 0));
    else if (node.tagName === "PRE") blocks.push(`\`\`\`\n${(node.textContent ?? "").replace(/\n$/, "")}\n\`\`\``);
    else {
      const inner = markdownOf(node);
      if (inner) blocks.push(inner);
    }
  }
  flush();
  return blocks.join("\n\n");
}

const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉₊₋";
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻";

/** A cell's words for a board's table, whose cells are plain text: raised and lowered digits keep their place as Unicode, mathematics stays as written. */
function cellOf(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  for (const script of copy.querySelectorAll("sub, sup")) {
    const words = (script.textContent ?? "").replace(/−/g, "-");
    const drawn = script.tagName === "SUB" ? SUBSCRIPTS : SUPERSCRIPTS;
    if (/^[0-9+-]+$/.test(words)) script.textContent = words.replace(/./g, (c) => drawn["0123456789+-".indexOf(c)]!);
  }
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function tableOf(table: HTMLTableElement, note: ClipNote | null): Clip | null {
  const lines: string[][] = [];
  let width = 0;
  for (const row of table.rows) {
    const cells: string[] = [];
    for (const cell of row.cells) {
      cells.push(cellOf(cell));
      for (let more = 1; more < cell.colSpan; more++) cells.push("");
    }
    lines.push(cells);
    width = Math.max(width, cells.length);
  }
  if (!lines.length || !width) return null;
  for (const line of lines) while (line.length < width) line.push("");
  return { kind: "table", note, columns: lines[0]!, rows: lines.slice(1), title: note?.title ?? table.caption?.textContent?.trim() ?? "" };
}

function noteOf(element: Element): ClipNote | null {
  try {
    const note = JSON.parse(element.getAttribute("data-clip") ?? "null") as ClipNote | null;
    return note?.clip === 1 ? note : null;
  } catch {
    return null;
  }
}

/** The items a program that writes `data-clip` put on the clipboard, in order; empty for any other HTML. */
export function clipsIn(html: string): Clip[] {
  if (!html.includes("data-clip")) return [];
  const clips: Clip[] = [];
  for (const element of new DOMParser().parseFromString(html, "text/html").querySelectorAll("[data-clip]")) {
    const note = noteOf(element);
    if (!note) continue;
    const table = element.querySelector("table");
    const picture = element.querySelector("img");
    if (note.kind === "paper" && note.cite) clips.push({ kind: "paper", note, cite: note.cite });
    else if (note.kind === "table" && table) {
      const clip = tableOf(table, note);
      if (clip) clips.push(clip);
    } else if (note.kind === "picture" && picture) clips.push({ kind: "picture", note, src: picture.getAttribute("src") ?? "", title: note.title ?? picture.alt });
    else {
      const markdown = markdownOf(element);
      if (markdown) clips.push({ kind: "text", note, markdown });
    }
  }
  return clips;
}

/** A table copied from any other program, when the clipboard's HTML holds one table and no words beside it. */
export function loneTable(html: string): Clip | null {
  if (!/<table/i.test(html)) return null;
  const body = new DOMParser().parseFromString(html, "text/html").body;
  const tables = body.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const clip = tableOf(tables[0]!, null);
  tables[0]!.remove();
  for (const extra of body.querySelectorAll("style, script")) extra.remove();
  return body.textContent?.trim() ? null : clip;
}
