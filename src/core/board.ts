/**
 * The board's records and the pure rules about them. A board is a folder: `board.json`, one folder per page holding
 * `page.json`, and one folder per card holding `card.json` and the card's script (README, "The board on disk").
 */
import { z } from "zod";
import { isCssColour, SECTION_BORDER_FORMS, SECTION_FILL_FORMS } from "./colours.js";
import { gridSpec } from "./grid.js";
export { BARE_CITATION, canonicalKey, CITATION_GROUP, citationsIn, embedSource, fillValues, groupKeys, isModel, LINK_TARGETS, netronPage, parseLink, type LinkTarget } from "./refs.js";

export const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const id = z.string().regex(ID, "an id is lowercase letters, digits, _ or -, starting with a letter or digit");

export const numberVariable = z
  .object({ type: z.literal("number"), min: z.number(), max: z.number(), step: z.number().positive().default(1), value: z.number() })
  .strict()
  .refine((v) => v.min <= v.max, { message: "min must not exceed max" })
  .refine((v) => v.value >= v.min && v.value <= v.max, { message: "value must lie between min and max" });

export const choiceVariable = z
  .object({ type: z.literal("choice"), options: z.array(z.string()).min(1), value: z.string() })
  .strict()
  .refine((v) => v.options.includes(v.value), { message: "value must be one of options" });

export const multiVariable = z
  .object({ type: z.literal("multi"), options: z.array(z.string()).min(1), value: z.array(z.string()) })
  .strict()
  .refine((v) => unknownOptions(v.options, v.value).length === 0, { error: (issue) => {
    const v = issue.input as { options: string[]; value: string[] };
    return `value holds ${unknownOptions(v.options, v.value).join(", ")}, not among options ${v.options.join(", ")}`;
  } })
  .transform((v) => ({ ...v, value: v.options.filter((option) => v.value.includes(option)) }));

export const variable = z.discriminatedUnion("type", [numberVariable, choiceVariable, multiVariable]);
export type Variable = z.infer<typeof variable>;

export const TOKEN = /^[0-9a-f]{8}$/;

/** The image files a cover may be. */
export const COVER_FILE = /\.(png|jpe?g|webp|gif|svg)$/i;

/** The most card scripts a server may be told to run at once. */
export const RUNS_AT_ONCE_MAX = 64;

export const boardFile = z
  .object({
    title: z.string().min(1),
    pages: z.array(id),
    /** The rail's top level in order, loose pages and folders (src/core/folders.ts); written only while the board has a folder, and `pages` is then this order with each folder's pages in its place. */
    rail: z.array(id).optional(),
    /** Folders of pages by id, each with its title and its pages in order. */
    folders: z.record(id, z.object({ title: z.string().min(1), pages: z.array(id) }).strict()).optional(),
    python: z.string().min(1).optional(),
    /** The most of this board's scripts to run at once, within the server's own limit (src/server/runpool.ts). */
    runsAtOnce: z.number().int().min(1).max(RUNS_AT_ONCE_MAX).optional(),
    /** The board's address, `/<token>/`: 8 hex digits made once, kept when the board moves between projects. */
    token: z.string().regex(TOKEN).optional(),
    archived: z.boolean().optional(),
    /** The screen a page must fit, in page units; `canvae check` reports a page whose cards reach past it. */
    screen: z.object({ w: z.number().positive(), h: z.number().positive() }).strict().optional(),
    /** "paper": cards have no border, background or title bar, the page is white and a card's title is its caption, as in a printed figure. */
    look: z.enum(["cards", "paper"]).optional(),
    /** Number the captions of figure cards (charts, images, viewers, tables, embeds) "Fig. 1.", "Fig. 2." across the board, in page order and by position. */
    figureNumbers: z.boolean().optional(),
    /** The page grid (src/core/grid.ts): agents' boxes snap to it and may not overlap; the user's drags snap to it and may. A board without one keeps free placement. */
    grid: gridSpec.optional(),
  })
  .strict();
export const SCREEN = { w: 1440, h: 810 };

export type BoardFile = z.infer<typeof boardFile>;

/** An arrow from one card to another on the same page, drawn from border to border, so it follows both cards. */
export const arrow = z.object({ from: id, to: id, label: z.string().optional() }).strict();
export type Arrow = z.infer<typeof arrow>;

/** A group: cards and groups that are selected and moved together, as grouped objects in a slide editor; groups nest (src/core/groups.ts). A card or a group is a member of at most one group, and a group holds at least two members: its `cards` and its `groups`. */
export const group = z
  .object({ cards: z.array(id).default([]), groups: z.array(id).optional(), title: z.string().optional() })
  .strict()
  .refine((g) => g.cards.length + (g.groups?.length ?? 0) >= 2, { message: "a group holds at least two members (cards and groups)" });
export type Group = z.infer<typeof group>;

/** A thread: one column of a page, a topic or a subtopic. Its items run down the page in this order: a group id, or the id of a card in no group (a group of one). */
export const thread = z.object({ id, title: z.string().default(""), groups: z.array(id).default([]) }).strict();
export type Thread = z.infer<typeof thread>;

export const pageFile = z
  .object({
    title: z.string().min(1),
    variables: z.record(id, variable).default({}),
    arrows: z.record(id, arrow).optional(),
    /** Column stacks by name: the cards whose `stack` names one sit in a column, in order of y, `gap` apart. */
    stacks: z.record(id, z.object({ gap: z.number().nonnegative(), cards: z.array(id).optional() }).strict()).optional(),
    /** Columns along x, left to right, each a topic; the page lays its groups out in them (src/core/layout.ts). Pages without threads keep free placement. */
    threads: z.array(thread).optional(),
    /** Where the first thread starts: set at the first layout, kept after. */
    threadsAt: z.object({ x: z.number(), y: z.number() }).strict().optional(),
    /** Groups by name: the cards of a group select and move together. */
    groups: z.record(id, group).optional(),
  })
  .strict();
export type PageFile = z.infer<typeof pageFile>;

/** What a stroke was drawn with: a freehand pen stroke runs through its points; a line, arrow, rectangle or ellipse runs from its first point to its last. The highlighter drew until 0.2.0, and its strokes are still shown. */
export const STROKE_TOOLS = ["pen", "highlighter", "line", "arrow", "rect", "ellipse"] as const;

/** A stroke drawn on a page in the browser's drawing mode, in page coordinates, kept in the page's drawings.json. Its id begins with the time it was drawn (base 36), so strokes sort in the order they were drawn. Points are [x, y, pressure]; `pen` marks a stylus's real pressure, else the pressure is simulated from speed. */
export const stroke = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "a stroke id is letters, digits, _ or -"),
    tool: z.enum(STROKE_TOOLS),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "a colour is #rrggbb"),
    width: z.number().positive().max(400),
    points: z.array(z.tuple([z.number(), z.number(), z.number().min(0).max(1)])).min(1).max(50000),
    pen: z.boolean().optional(),
  })
  .strict();
export type Stroke = z.infer<typeof stroke>;

export const drawingsFile = z.object({ strokes: z.array(stroke) }).strict();

/** How a table is drawn; each key is optional and the default is the quiet look: rules between rows, monospace, a muted header. A card's `tableStyle` is laid over the script's. */
export const tableStyle = z
  .object({
    border: z.enum(["rows", "grid", "outer", "header", "none"]).optional(),
    stripes: z.boolean().optional(),
    density: z.enum(["compact", "normal", "roomy"]).optional(),
    align: z.array(z.enum(["left", "right", "center"])).optional(),
    font: z.enum(["mono", "sans"]).optional(),
    header: z.enum(["muted", "bold", "hidden"]).optional(),
  })
  .strict();
export type TableStyle = z.infer<typeof tableStyle>;

/** A column's width in px, or null for automatic. */
export const columnWidths = z.array(z.number().positive().nullable());

export const table = z
  .object({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
    widths: columnWidths.optional(),
    style: tableStyle.optional(),
  })
  .strict();

const sectionFill = z.string().superRefine((value, ctx) => {
  if (value !== "none" && value !== "tint" && !isCssColour(value)) ctx.addIssue({ code: "custom", message: `fill ${JSON.stringify(value)} is unknown: a fill is ${SECTION_FILL_FORMS}` });
});
const sectionBorder = z.string().superRefine((value, ctx) => {
  if (value !== "none" && value !== "line" && !isCssColour(value)) ctx.addIssue({ code: "custom", message: `border ${JSON.stringify(value)} is unknown: a border is ${SECTION_BORDER_FORMS}` });
});
const sectionBorderWidth = z.number().superRefine((value, ctx) => {
  if (!(value > 0 && value <= 16)) ctx.addIssue({ code: "custom", message: `border width ${value} is out of range: a border is more than 0 and at most 16 px wide` });
});

export const cardFile = z
  .object({
    title: z.string().default(""),
    x: z.number(),
    y: z.number(),
    w: z.number().positive(),
    h: z.number().positive(),
    script: z.string().min(1).default("card.py"),
    depends: z.array(id).default([]),
    bind: z.array(id).default([]),
    timeout: z.number().positive().default(300),
    text: z.string().optional(),
    control: id.optional(),
    /** A web address or an absolute file path shown in a frame of its own, with no script: a PDF, a YouTube video, a page. */
    embed: z.string().min(1).optional(),
    /** The picture an HTML card shows while it is not live: an image (PNG, JPEG, WebP, GIF or SVG; an absolute path), over the script's "cover", else the server's picture of the card. */
    cover: z.string().min(1).optional(),
    /** An HTML card that stays its cover until it is clicked: the live card loads only then, and its close button brings the cover back. */
    trigger: z.boolean().optional(),
    /** An HTML card drawn with no fill of its own, so a page with no background (a cavitas viewer with show_background=False) shows the page or the section's tint behind it: true by default in the paper look, false (the paper fill) in the cards look. */
    clear: z.boolean().optional(),
    /** A button's label; the button follows the card's link. */
    button: z.string().min(1).optional(),
    /** Where the card's link icon (or a button) goes: a link target (LINK_TARGETS). */
    link: z.string().min(1).optional(),
    /** Shown as its title alone; a click opens the output over the cards around it. */
    collapsed: z.boolean().optional(),
    /** Keep `h` as set: the card does not take the height of its content. */
    fixed: z.boolean().optional(),
    /** A titled region drawn behind the cards; moving it moves the cards inside it. */
    section: z.boolean().optional(),
    /** A section's fill: "none" (transparent, so the page or the outer section shows through), "tint" (the default faint tint) or a CSS colour. */
    fill: sectionFill.optional(),
    /** A section's line: "none", "line" (the default thin line) or a CSS colour. */
    border: sectionBorder.optional(),
    /** A section's line width in px (default 1). */
    borderWidth: sectionBorderWidth.optional(),
    /** A paper card: any citation form (DOI, arXiv, PMID, ISBN, BibTeX key, paperbank id), shown as its full reference. */
    cite: z.string().min(1).optional(),
    /** A code block: the language of the text block's words (python, typescript, bash, json, ...), shown highlighted in a monospace face instead of as Markdown; with `source` it shows and follows that file. */
    code: z.string().min(1).optional(),
    /** A Markdown file a text block shows and follows: the block changes when the file does. */
    source: z.string().min(1).optional(),
    /** The card's place in the page's reading order: the arrow keys step through the cards by it. */
    step: z.number().int().positive().optional(),
    /** The column stack the card sits in (the page's `stacks`). */
    stack: id.optional(),
    /** "user": the user put this card where it is by hand (a drag, a resize, a drop), so it may overlap others and agents leave it alone. */
    placed: z.literal("user").optional(),
    /** A table's style laid over the one its script prints (`canvae card set --table-style`). */
    tableStyle: tableStyle.optional(),
    /** A table's column widths in px (null: automatic), set by dragging the header's edges or `canvae card set --column-widths`; they win over the script's. */
    columnWidths: columnWidths.optional(),
    /** The card this one is a copy of (the first original, for a copy of a copy): its script is told that id as `card`, so a script that reads its card's id runs in the copy as in the original. */
    copyOf: id.optional(),
  })
  .strict()
  .refine((c) => [c.text, c.control, c.embed, c.button, c.section || undefined, c.cite].filter((kind) => kind !== undefined).length <= 1, {
    message: "a card is at most one of a text block, a control, an embed, a button, a section or a paper",
  })
  .refine((c) => runs(c) || (c.depends.length === 0 && c.bind.length === 0), {
    message: "a text block, a control, an embed or a button has no depends or bind",
  })
  .refine((c) => c.button === undefined || c.link !== undefined, { message: "a button needs a link" })
  .refine((c) => !c.collapsed || runs(c) || c.embed !== undefined || c.cite !== undefined, { message: "only a script card, an embed or a paper can be collapsed" })
  .refine((c) => c.cover === undefined || runs(c) || c.embed !== undefined, { message: "only a script card or an HTML embed has a cover" })
  .refine((c) => !c.trigger || runs(c) || c.embed !== undefined, { message: "only a script card or an HTML embed is triggered" })
  .refine((c) => c.clear === undefined || runs(c) || c.embed !== undefined, { message: "only a script card or an HTML embed is clear" })
  .refine((c) => c.cover === undefined || COVER_FILE.test(c.cover), { message: "a cover is a .png, .jpg, .jpeg, .webp, .gif or .svg file" })
  .refine((c) => c.section || (c.fill === undefined && c.border === undefined && c.borderWidth === undefined), { message: "only a section has a fill, a border or a border width" })
  .refine((c) => c.source === undefined || c.text !== undefined, { message: "only a text block follows a source file" })
  .refine((c) => c.code === undefined || c.text !== undefined, { message: "a code block is a text block: it has text or a source file" });
export type CardFile = z.infer<typeof cardFile>;


const varRef = z.object({ $var: id }).strict();
const position = z.union([z.number(), varRef]);
const axis = z
  .object({ label: z.string().optional(), min: z.number().optional(), max: z.number().optional(), data: z.array(z.union([z.number(), z.string()])).optional(), log: z.boolean().optional() })
  .strict();
const kind = z.enum(["line", "scatter", "bar"]);
const nullableNumbers = z.array(z.union([z.number(), z.null()]));
const series = z
  .object({
    label: z.string().optional(),
    kind: kind.optional(),
    data: nullableNumbers.optional(),
    points: z.array(z.object({ x: z.number(), y: z.number(), ey: z.number().optional() }).strict()).optional(),
    lo: nullableNumbers.optional(),
    hi: nullableNumbers.optional(),
    color: z.string().optional(),
    size: z.number().positive().optional(),
    width: z.number().positive().optional(),
    dash: z.boolean().optional(),
    marker: z.boolean().optional(),
    opacity: z.number().min(0).max(1).optional(),
  })
  .strict();
const referenceLine = z
  .object({ x: position.optional(), y: position.optional(), slope: z.number().optional(), intercept: z.number().optional(), label: z.string().optional(), dash: z.boolean().optional(), color: z.string().optional() })
  .strict();

/** A chart drawn in the browser (Observable Plot). Each series may set its own kind, so scatter, line and bar share one pair of axes. Reference lines are vertical (`x`), horizontal (`y`) or sloped (`slope`, `intercept`); `x` and `y` may take their position from a page variable: `{"$var": "image"}`. */
export const chart = z
  .object({
    kind,
    x: axis.optional(),
    y: axis.optional(),
    series: z.array(series).min(1),
    lines: z.array(referenceLine).default([]),
    legend: z.enum(["bottom", "top", "none"]).optional(),
    font: z.number().positive().optional(),
    grid: z.boolean().optional(),
    equal: z.boolean().optional(),
  })
  .strict()
  .refine((c) => c.series.every((s) => ((s.kind ?? c.kind) === "scatter" ? s.points !== undefined : s.points !== undefined || (s.data !== undefined && c.x?.data !== undefined))), {
    message: "a scatter series gives points [{x, y}]; a line or bar series gives data aligned with x.data (a line series may give points instead)",
  })
  .refine((c) => c.lines.every((l) => l.x !== undefined || l.y !== undefined || l.slope !== undefined), {
    message: "a reference line gives x, y, or slope (with an optional intercept)",
  });
export type Chart = z.infer<typeof chart>;

/** Every page variable a chart's reference lines name. */
export function chartVariables(value: Chart): string[] {
  const names: string[] = [];
  for (const line of value.lines) for (const at of [line.x, line.y]) if (at && typeof at === "object" && !names.includes(at.$var)) names.push(at.$var);
  return names;
}

export const tableOutput = z.object({ table }).strict();

/** What a card script prints as its last stdout line. */
export const cardOutput = z.union([
  z.object({ chart }).strict(),
  z.object({ image: z.string().min(1) }).strict(),
  z.object({ html: z.string().min(1), cover: z.string().min(1).optional() }).strict(),
  tableOutput,
]);
export type CardOutput = z.infer<typeof cardOutput>;

/** A text card holds its words in card.json and has no script. */
export const isText = (card: Pick<CardFile, "text">) => card.text !== undefined;

/** A control card is the slider or select of one page variable, placed on the canvas like any card; it has no script. */
export const isControl = (card: Pick<CardFile, "control">) => card.control !== undefined;

/** Whether a card runs a script: every card but a text block, a control, an embed and a button. */
export function runs(card: { text?: string; control?: string; embed?: string; button?: string; section?: boolean; cite?: string }): boolean {
  return card.text === undefined && card.control === undefined && card.embed === undefined && card.button === undefined && !card.section && card.cite === undefined;
}

/** The height a card takes on the page: a collapsed card shows its title bar alone. */
export const COLLAPSED_H = 28;
export const footprint = (card: Pick<CardFile, "h" | "collapsed">) => (card.collapsed ? COLLAPSED_H : card.h);



/** The name of the group a card is in directly (the innermost), if any. */
export function groupOf(page: Pick<PageFile, "groups">, cardId: string): string | undefined {
  for (const [name, members] of Object.entries(page.groups ?? {})) if (members.cards.includes(cardId)) return name;
  return undefined;
}

export interface Card extends CardFile {
  id: string;
  page: string;
}

export interface Page extends PageFile {
  id: string;
}

/** A refusal that names what was wrong and the command or edit that fixes it. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly fix: string,
  ) {
    super(message);
  }
}

/** Read one record, refusing by field name and the file it came from. */
export function parseRecord<T>(schema: z.ZodType<T>, value: unknown, where: string, fix: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issues: string[] = [];
  for (const issue of parsed.error.issues) issues.push(`${issue.path.join(".") || "(top)"}: ${issue.message}`);
  throw new Refused(`${where}: ${issues.join("; ")}`, fix);
}

/** Every name a card depends on or binds that its page does not declare. */
export function undeclared(card: Pick<CardFile, "depends" | "bind" | "control">, page: PageFile): string[] {
  const missing: string[] = [];
  const names = [...card.depends, ...card.bind];
  if (card.control !== undefined) names.push(card.control);
  for (const name of names) if (!(name in page.variables) && !missing.includes(name)) missing.push(name);
  return missing;
}

/** The values a card's script sees: only the variables it depends on, in name order, so the cache key is stable. */
export function dependedValues(card: Pick<CardFile, "depends">, page: PageFile): Record<string, Variable["value"]> {
  const values: Record<string, Variable["value"]> = {};
  for (const name of [...card.depends].sort()) {
    const known = page.variables[name];
    if (known) values[name] = known.value;
  }
  return values;
}

function unknownOptions(options: string[], chosen: string[]): string[] {
  const unknown: string[] = [];
  for (const option of chosen) if (!options.includes(option)) unknown.push(option);
  return unknown;
}

/** Whether two declarations of a variable differ only in their value. */
export function sameDeclaration(a: Variable, b: Variable): boolean {
  const { value: _a, ...declaredA } = a;
  const { value: _b, ...declaredB } = b;
  return JSON.stringify(declaredA) === JSON.stringify(declaredB);
}

/** Check a new value for a variable and return the variable holding it. A multi variable takes a list, or its options joined by commas ("" for none). */
export function withValue(current: Variable, raw: string | number | string[], name: string): Variable {
  if (current.type === "multi") {
    const chosen: string[] = [];
    for (const option of Array.isArray(raw) ? raw : String(raw).split(",")) if (String(option).trim()) chosen.push(String(option).trim());
    const unknown = unknownOptions(current.options, chosen);
    if (unknown.length) throw new Refused(`variable ${name} takes any of ${current.options.join(", ")}; not ${unknown.join(", ")}`, `canvae var set ${name} <some of ${current.options.join(",")}, or "">`);
    return { ...current, value: current.options.filter((option) => chosen.includes(option)) };
  }
  if (Array.isArray(raw)) throw new Refused(`variable ${name} is a ${current.type}; it takes one value, not a list`, `canvae var set ${name} <value>`);
  if (current.type === "number") {
    const value = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(value)) throw new Refused(`variable ${name} is a number; ${raw} is not`, `canvae var set ${name} <number>`);
    if (value < current.min || value > current.max)
      throw new Refused(`variable ${name} runs from ${current.min} to ${current.max}; ${value} is outside`, `canvae var set ${name} <value between ${current.min} and ${current.max}>`);
    return { ...current, value };
  }
  const value = String(raw);
  if (!current.options.includes(value)) throw new Refused(`variable ${name} is one of ${current.options.join(", ")}; not ${value}`, `canvae var set ${name} <one of ${current.options.join("|")}>`);
  return { ...current, value };
}

export type Region = [number, number, number, number];

/** The cards a region on a page overlaps, in page coordinates. */
export function coveredCards(region: Region, cards: Card[]): string[] {
  const [x, y, w, h] = region;
  const covered: string[] = [];
  for (const card of cards) {
    const apart = card.x >= x + w || card.x + card.w <= x || card.y >= y + h || card.y + card.h <= y;
    if (!apart) covered.push(card.id);
  }
  return covered;
}
