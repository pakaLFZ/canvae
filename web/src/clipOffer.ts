/**
 * Selected cards as every other program can take them (docs/clipboard.md): words, tables and papers as HTML, a chart, an image or an HTML card as a picture. Words need no work and go on the clipboard with the copy itself; a picture is drawn first, so it joins the clipboard a moment later, and until then the clipboard holds what the board's own paste needs.
 */
import { fillValues } from "../../src/core/refs";
import { CITATION_GROUP, BARE_CITATION, canonicalKey, citationsIn, groupKeys } from "../../src/core/refs";
import type { ChartSpec } from "./Chart";
import { pictureOf } from "./cardPictures";
import { clipHtml, escapeHtml, markdownHtml, pictureHtml, tableHtml, type ClipNote } from "./clipFormat";
import { board, cardKey, cardStates, citations, say, TOKEN, traces, values, type Card, type Citation, type CopiedCards } from "./model";

const FROM = "canvae";
/** The most chart data a picture carries with it (characters of JSON). */
const CHART_DATA_MAX = 1_000_000;

const nameOf = (path: string) => path.split(/[\\/]/).pop()!;
const noteFor = (card: Card, kind: ClipNote["kind"]): ClipNote => ({ clip: 1, from: FROM, place: `${TOKEN}/${card.page}/${card.id}`, kind, ...(card.title ? { title: card.title } : {}), w: card.w, h: card.h });

function cardsOf(copied: CopiedCards): Card[] {
  const page = board.get()?.pages.find((p) => p.id === copied.page);
  const chosen = page?.cards.filter((card) => copied.cards.includes(card.id)) ?? [];
  return chosen.sort((a, b) => a.y - b.y || a.x - b.x);
}

const wordsOf = (card: Card) => fillValues(card.text ?? "", (name) => cardStates.get()[name.includes("/") ? name : cardKey(card.page, name)]?.values).text;

const linked = (found: Citation | undefined, key: string) => (found?.ok ? (found.url ? `[${found.short}](${found.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : found.short!) : key);

/** A text with each citation written out as its author and year, linked to the paper. */
function withCitations(markdown: string, found: Record<string, Citation>): string {
  const grouped = markdown.replace(CITATION_GROUP, (whole, group: string) => {
    const parts: string[] = [];
    for (const { key, note } of groupKeys(group)) parts.push(`${linked(found[canonicalKey(key)], key)}${note ? `, ${note}` : ""}`);
    return parts.length ? `(${parts.join("; ")})` : whole;
  });
  return grouped.replace(new RegExp(BARE_CITATION.source, BARE_CITATION.flags.includes("g") ? BARE_CITATION.flags : `${BARE_CITATION.flags}g`), (whole, doi?: string, arxiv?: string, other?: string) => {
    const key = canonicalKey(doi ? `doi:${doi}` : arxiv ? `arxiv:${arxiv}` : (other ?? whole));
    return found[key]?.ok ? `(${linked(found[key], key)})` : whole;
  });
}

/** A card of words or a table as HTML, or null when it takes work (a paper, words that cite) or is no words at all. */
function readyHtml(card: Card): string | null {
  if (card.text !== undefined) {
    const words = wordsOf(card);
    if (card.code) return clipHtml(noteFor(card, "text"), `<pre><code>${escapeHtml(words)}</code></pre>`);
    return citationsIn(words).length ? null : clipHtml(noteFor(card, "text"), markdownHtml(words));
  }
  const output = cardStates.get()[cardKey(card.page, card.id)]?.output;
  if (output && "table" in output) return clipHtml(noteFor(card, "table"), tableHtml(output.table.columns, output.table.rows, card.title));
  if (card.embed && /^https?:/.test(card.embed)) return clipHtml(noteFor(card, "text"), `<p><a href="${escapeHtml(card.embed)}">${escapeHtml(card.title || card.embed)}</a></p>`);
  return null;
}

/** The copy as HTML when every card is words or a table; null when some card must be drawn or looked up first (offerCards). */
export function wordsHtml(copied: CopiedCards): string | null {
  const parts: string[] = [];
  for (const card of cardsOf(copied)) {
    const html = readyHtml(card);
    if (!html) return null;
    parts.push(html);
  }
  return parts.length ? parts.join("\n") : null;
}

/** A chart's data with its reference lines where the page's variables hold them now. */
function settledChart(card: Card, spec: ChartSpec): ChartSpec {
  const held = values.get()[card.page] ?? {};
  const lines: ChartSpec["lines"] = [];
  for (const line of spec.lines) {
    const settled = { ...line };
    for (const axis of ["x", "y"] as const) {
      const position = line[axis];
      if (typeof position !== "object") continue;
      const value = held[position.$var];
      if (typeof value === "number") settled[axis] = value;
      else delete settled[axis];
    }
    if (settled.x !== undefined || settled.y !== undefined || settled.slope !== undefined) lines.push(settled);
  }
  return { ...spec, lines };
}

async function sourceOf(card: Card): Promise<ClipNote["source"]> {
  const trace = (await traces().catch(() => [])).find((t) => t.page === card.page && t.card === card.id);
  if (!trace?.script_sha256) return undefined;
  const inputs: { file: string; sha256: string | null }[] = [];
  for (const input of trace.inputs ?? []) inputs.push({ file: nameOf(input.path), sha256: input.sha256 });
  return { script: nameOf(trace.script), sha256: trace.script_sha256, inputs };
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

interface Offer {
  html: string;
  png?: Blob;
}

/** The work one card takes before it can go on the clipboard; null for a card with nothing to give (a control, a section, a button). */
function offerOf(card: Card): Promise<Offer> | null {
  const ready = readyHtml(card);
  if (ready) return Promise.resolve({ html: ready });
  if (card.cite) {
    const cite = canonicalKey(card.cite);
    return citations([cite]).then((found) => ({ html: clipHtml({ ...noteFor(card, "paper"), cite: found[cite]?.doi ? `doi:${found[cite]!.doi}` : cite }, `<p>${found[cite]?.reference ?? escapeHtml(cite)}</p>`) }));
  }
  if (card.text !== undefined) {
    const words = wordsOf(card);
    return citations(citationsIn(words)).then((found) => ({ html: clipHtml(noteFor(card, "text"), markdownHtml(withCitations(words, found))) }));
  }
  const draw = pictureOf(card);
  if (!draw) return null;
  const output = cardStates.get()[cardKey(card.page, card.id)]?.output;
  const chart = output && "chart" in output ? settledChart(card, output.chart) : undefined;
  return Promise.all([draw(), sourceOf(card)]).then(async ([picture, source]) => {
    const note: ClipNote = { ...noteFor(card, "picture"), w: Math.round(picture.w), h: Math.round(picture.h), ...(source ? { source } : {}) };
    if (chart && JSON.stringify(chart).length <= CHART_DATA_MAX) note.chart = chart;
    return { html: clipHtml(note, pictureHtml(await dataUrl(picture.png), picture.w, picture.h, card.title)), png: picture.png };
  });
}

/** Put the cards on the clipboard for other programs, the pictures as soon as they are drawn; the clipboard keeps the plain copy when the browser refuses (a page on plain http has no such access). */
export function offerCards(copied: CopiedCards & { words: string }): void {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
  const offers: Promise<Offer>[] = [];
  for (const card of cardsOf(copied)) {
    const offer = offerOf(card);
    if (offer) offers.push(offer);
  }
  if (!offers.length) return;
  const all = Promise.all(offers);
  const formats: Record<string, Promise<Blob> | Blob> = {
    "text/html": all.then((parts) => new Blob([parts.map((part) => part.html).join("\n")], { type: "text/html" })),
    "text/plain": new Blob([copied.words], { type: "text/plain" }),
  };
  const single = cardsOf(copied).length === 1 && pictureOf(cardsOf(copied)[0]!);
  if (single) formats["image/png"] = all.then((parts) => parts[0]!.png!);
  navigator.clipboard.write([new ClipboardItem(formats)]).catch(() => all.catch(() => say("Copied for this workspace only: the picture could not be drawn")));
}
