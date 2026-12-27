export {};

export interface AdnotaeItem {
  name: string;
  label: string;
  /** A name in src/icons.js, or the markup inside a 24 by 24 SVG. Left out, the item's own name is looked up. */
  icon?: string;
  /** One capital letter. */
  key?: string;
  disabled?: boolean;
}

export type AdnotaeMarkKind = "pen" | "highlight" | "box" | "ellipse" | "line" | "arrow" | "text" | "region" | "point";

export interface AdnotaeChoice {
  kind: "choice";
  name: string;
  label: string;
  value: string | number;
  choices: { value: string | number; label: string; icon?: string; colour?: string; thick?: number; letter?: number }[];
}

export type AdnotaeOption = AdnotaeChoice | { kind: "colour"; value: string } | { kind: "width" | "size"; value: number } | { kind: "name"; text: string } | { kind: "button"; name: string; label: string; icon?: string };

export interface AdnotaeTool extends AdnotaeItem {
  /** What a drag leaves behind. "shape" takes the kind from the option named "shape". Left out, the content gets the pointer. */
  mark?: Exclude<AdnotaeMarkKind, "region" | "point"> | "shape";
  options?: AdnotaeOption[];
}

/** Places and sizes are fractions of the sheet; width and size are fractions of the sheet's width. */
export interface AdnotaeMark {
  kind: AdnotaeMarkKind;
  sheet: string;
  box?: [x: number, y: number, w: number, h: number];
  points?: [x: number, y: number][];
  text?: string;
  name?: string;
  colour?: string;
  width?: number;
  size?: number;
}

export interface AdnotaeComment {
  id: string;
  marks: AdnotaeMark[];
  words: string;
  files: { name: string }[];
  /** Where it is, in words for the agent. */
  place: string;
  status: "waiting" | "answered" | "done";
  /** An answer not read yet. */
  unread?: boolean;
  /** by: "you", or the agent's name. */
  replies: { by: string; words: string; files?: { name: string }[] }[];
}

/** An entry of an app's own row: a button (tool: true for a tool, colour for one that shows a colour), "|" for a line, or the document's name. */
export type AdnotaeOwnItem = "|" | { title: string; text?: string } | (AdnotaeTool & { tool?: boolean; colour?: string });

export interface AdnotaeRow extends HTMLElement {
  /** An app's own row in its own order, instead of the shared one. Nothing is added and nothing folds. */
  own: { left: AdnotaeOwnItem[]; right: AdnotaeOwnItem[] } | null;
  tools: AdnotaeTool[];
  actions: AdnotaeItem[];
  menu: AdnotaeItem[];
  place: string | (() => string) | null;
  chosen: string;
  panel(side: "left" | "right", open: boolean, news?: boolean): void;
}

/** The second row alone, for an app that keeps its own window. */
export interface AdnotaeOptions extends HTMLElement {
  shown: { label: string; items: AdnotaeOption[]; send: boolean | null } | null;
}

export interface AdnotaeContents extends HTMLElement {
  items: { id: string; label: string; thumb?: HTMLElement }[];
  current: string | null;
}

export interface AdnotaePanel extends HTMLElement {
  open: boolean;
  width: number;
}

export interface AdnotaeWindow extends HTMLElement {
  comments: AdnotaeComment[];
  tool: string;
  readonly chosen: string | null;
  pick(part: { sheet: string; box: [number, number, number, number]; name: string; options?: AdnotaeOption[] } | null): void;
  openComment(id: string | null): void;
  togglePanels(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    "adnotae-window": AdnotaeWindow;
    "adnotae-row": AdnotaeRow;
    "adnotae-options": AdnotaeOptions;
    "adnotae-panel": AdnotaePanel;
    "adnotae-contents": AdnotaeContents;
    "adnotae-comments": HTMLElement;
    "adnotae-marks": HTMLElement;
  }
  interface HTMLElementEventMap {
    "adnotae-press": CustomEvent<{ name: string }>;
    "adnotae-tool": CustomEvent<{ tool: string }>;
    "adnotae-option": CustomEvent<{ name: string; value: string | number }>;
    "adnotae-send": CustomEvent<AdnotaeComment>;
    "adnotae-reply": CustomEvent<{ id: string; words: string; files: File[] }>;
    "adnotae-mark": CustomEvent<{ mark: AdnotaeMark }>;
    "adnotae-copied": CustomEvent<{ text: string; written: boolean }>;
    "adnotae-send-now": CustomEvent;
    "adnotae-finish": CustomEvent;
    "adnotae-done": CustomEvent<{ id: string }>;
    "adnotae-open": CustomEvent<{ id: string | null }>;
    "adnotae-go": CustomEvent<{ id: string }>;
    "adnotae-order": CustomEvent<{ ids: string[] }>;
  }
}
