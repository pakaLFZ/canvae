/**
 * A card as a picture for the clipboard: a chart drawn again out of sight at PICTURE_DENSITY, an image card's own file, an HTML card as it shows now (its live frame, else its cover or the server's poster).
 */
import { createRoot } from "react-dom/client";
import type { ChartSpec } from "./Chart";
import { ChartView } from "./Chart";
import { loadCapture } from "./commentView";
import { BASE, cardKey, cardStates, PREFIX, type Card } from "./model";

/** Device pixels per CSS pixel: 450 dots an inch when the picture is shown at the card's size (a CSS pixel is 1/96 inch). */
const PICTURE_DENSITY = 450 / 96;
/** The longest side a picture is drawn at, so a large card stays a picture every program opens. */
const LONGEST = 6000;
const DRAW_WAIT_MS = 4000;
const CHROME_W = 16;
const CHROME_H = 34;

export interface CardPicture {
  png: Blob;
  /** Its size on the board, CSS pixels. */
  w: number;
  h: number;
}

const pngOf = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("the browser drew no picture"))), "image/png"));
const density = (w: number, h: number) => Math.min(PICTURE_DENSITY, LONGEST / Math.max(w, h));

const frame = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Draw a chart again at the card's own size, whatever the board's zoom, and picture it. */
async function chartPicture(card: Card, spec: ChartSpec): Promise<CardPicture> {
  const w = Math.max(120, card.w - CHROME_W);
  const h = Math.max(90, card.h - CHROME_H);
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:${h}px;background:#ffffff`;
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(<ChartView spec={spec} page={card.page} name={`copy:${cardKey(card.page, card.id)}`} near />);
    for (const end = Date.now() + DRAW_WAIT_MS; !host.querySelector(".chart-live > *") && Date.now() < end; ) await frame();
    await document.fonts.ready;
    await frame();
    const { snapdom } = await loadCapture();
    const shot = await snapdom(host.firstElementChild as HTMLElement, { dpr: density(w, h), backgroundColor: "#ffffff", filter: () => true });
    return { png: await pngOf(await shot.toCanvas()), w, h };
  } finally {
    root.unmount();
    host.remove();
  }
}

async function loaded(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/** A picture file as PNG: a PNG as it is, any other kind drawn at its own size, an SVG at PICTURE_DENSITY. */
async function filePicture(src: string, w: number): Promise<CardPicture> {
  const answer = await fetch(src);
  if (!answer.ok) throw new Error(`no picture at ${src}`);
  const blob = await answer.blob();
  const url = URL.createObjectURL(blob);
  try {
    const image = await loaded(url);
    const h = (w * image.naturalHeight) / image.naturalWidth;
    if (blob.type === "image/png") return { png: blob, w, h };
    const vector = blob.type.includes("svg");
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vector ? w * density(w, h) : image.naturalWidth);
    canvas.height = Math.round(vector ? h * density(w, h) : image.naturalHeight);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { png: await pngOf(canvas), w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** An HTML card as it shows now: its live frame pictured from its own document, turned and zoomed as the user left it. */
async function framePicture(card: Card, element: Element | null): Promise<CardPicture> {
  const live = element?.querySelector<HTMLIFrameElement>("iframe.card-frame:not(.incoming)");
  const doc = live?.contentDocument;
  if (live && doc?.documentElement && live.clientWidth) {
    const [w, h] = [live.clientWidth, live.clientHeight];
    const { snapdom } = await loadCapture();
    const shot = await snapdom(doc.documentElement, { clip: { x: 0, y: 0, width: w, height: h }, dpr: density(w, h), filter: () => true });
    return { png: await pngOf(await shot.toCanvas()), w, h };
  }
  const cover = element?.querySelector<HTMLImageElement>("img.card-cover")?.src.replace(/([?&])w=\d+/, "$1");
  return filePicture(cover ?? `${BASE}/posters/${card.page}/${card.id}.png`, card.w);
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const PAGE = /\.html?$/i;

/** How to picture a card, or null for a card that is no picture (words, a table, a control, a page on the web). */
export function pictureOf(card: Card): (() => Promise<CardPicture>) | null {
  const element = document.querySelector(`[data-card="${CSS.escape(card.id)}"]`);
  if (card.embed) {
    if (/^https?:/.test(card.embed)) return null;
    const src = `${BASE}/embed/${card.page}/${card.id}/${encodeURIComponent(card.embed.split("/").pop()!)}`;
    if (IMAGE.test(card.embed)) return () => filePicture(src, card.w);
    return PAGE.test(card.embed) ? () => framePicture(card, element) : null;
  }
  const state = cardStates.get()[cardKey(card.page, card.id)];
  const output = state?.output;
  if (!output) return null;
  if ("chart" in output) return () => chartPicture(card, output.chart);
  if ("image" in output) return () => filePicture(`${PREFIX}${state.base}${output.image}`, card.w);
  return "html" in output ? () => framePicture(card, element) : null;
}
