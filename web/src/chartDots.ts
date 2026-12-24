/**
 * The dots of a chart series with many points, as one picture inside the chart's SVG instead of an SVG circle and a
 * tooltip per point: 9,500 points were 19,000 elements, which the browser styles and lays out whenever the chart is
 * shown or hidden. A worker paints the picture, so the page never waits for it; it is painted again, denser, when the
 * board is zoomed in. The point under the pointer is found from the positions kept here.
 */
import type * as Plot from "@observablehq/plot";
import { paintDots, type DotsJob } from "./dotsPaint";

/** A series with more points than this is painted. */
export const DOTS_AS_ELEMENTS = 250;
const SVG = "http://www.w3.org/2000/svg";
const DENSITY_MIN = 2;
const PIXELS_MAX = 12_000_000;
/** How near (CSS px) the pointer must be to a dot, past its edge, to name it. */
const REACH = 2;

export interface DotStyle {
  radius: number;
  fill: string;
  fillOpacity: number;
  stroke?: string;
  strokeWidth?: number;
}

export interface Dots {
  image: SVGImageElement;
  at: Float32Array;
  rows: Uint32Array;
  radius: number;
  title: (row: number) => string;
  /** Paint the dots at a density (device pixels per CSS pixel), unless they are already that dense. */
  paint: (density: number) => Promise<void>;
}

const dotsOf = new WeakMap<Element, Dots>();
/** The last picture of each series, so a chart drawn again with its dots in the same places reuses it. */
const painted = new WeakMap<object, { places: string; density: number; url: string }>();

let worker: Worker | null | undefined;
let asked = 0;
const answers = new Map<number, (message: { url?: string; error?: string }) => void>();

function dotsWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof OffscreenCanvas === "undefined") return (worker = null);
  worker = new Worker(new URL("./dotsWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<{ id: number; url?: string; error?: string }>) => {
    answers.get(data.id)?.(data);
    answers.delete(data.id);
  };
  worker.onerror = () => {
    worker = null;
    for (const answer of answers.values()) answer({ error: "the dots worker failed" });
    answers.clear();
  };
  return worker;
}

function paintHere(job: DotsJob): string {
  const canvas = document.createElement("canvas");
  canvas.width = job.pixelWidth;
  canvas.height = job.pixelHeight;
  paintDots(canvas.getContext("2d")!, job);
  return canvas.toDataURL("image/png");
}

async function pictureOf(job: DotsJob): Promise<string> {
  const helper = dotsWorker();
  if (!helper) return paintHere(job);
  const id = ++asked;
  const { url } = await new Promise<{ url?: string }>((resolve) => {
    answers.set(id, resolve);
    helper.postMessage({ id, job });
  });
  return url ?? paintHere(job);
}

/** The box the dots cover, no further than one chart past each edge of the chart. */
function boxOf(at: Float32Array, reach: number, width: number, height: number) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < at.length; i += 2) {
    left = Math.min(left, at[i]!);
    right = Math.max(right, at[i]!);
    top = Math.min(top, at[i + 1]!);
    bottom = Math.max(bottom, at[i + 1]!);
  }
  left = Math.max(-width, Math.floor(left - reach));
  top = Math.max(-height, Math.floor(top - reach));
  right = Math.min(2 * width, Math.ceil(right + reach));
  bottom = Math.min(2 * height, Math.ceil(bottom + reach));
  return { left, top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}

/**
 * An Observable Plot render function that puts a series' dots in the chart as one picture.
 *
 * @param series the series, the key its picture is kept under.
 * @param style how each dot is drawn.
 * @param title the tooltip of a row.
 */
export function dotsPicture(series: object, style: DotStyle, title: (row: number) => string): Plot.RenderFunction {
  return (index, _scales, values, dims) => {
    const xs = values.x as ArrayLike<number>;
    const ys = values.y as ArrayLike<number>;
    const at = new Float32Array(index.length * 2);
    // Plot draws dots half a pixel off on a screen of density 1 (its src/style.js, `offset`).
    const offset = devicePixelRatio > 1 ? 0 : 0.5;
    index.forEach((row, i) => {
      at[2 * i] = xs[row]! + offset;
      at[2 * i + 1] = ys[row]! + offset;
    });
    const box = boxOf(at, style.radius + (style.strokeWidth ?? 0), dims.width, dims.height);
    const image = document.createElementNS(SVG, "image");
    for (const [name, value] of Object.entries({ x: box.left, y: box.top, width: box.w, height: box.h })) image.setAttribute(name, String(value));
    image.setAttribute("preserveAspectRatio", "none");
    image.setAttribute("pointer-events", "none");
    const places = [box.left, box.top, box.w, box.h, at.length, at[0], at[1], at.at(-2), at.at(-1)].join();
    let shown = 0;
    const paint = async (wanted: number) => {
      const density = Math.min(Math.max(DENSITY_MIN, wanted), Math.sqrt(PIXELS_MAX / (box.w * box.h)));
      if (density <= shown) return;
      let picture = painted.get(series);
      if (picture?.places !== places || picture.density < density) {
        const job: DotsJob = { at, radius: style.radius, fill: style.fill, fillOpacity: style.fillOpacity, stroke: style.stroke ?? null, strokeWidth: style.strokeWidth ?? 0, left: box.left, top: box.top, density, pixelWidth: Math.ceil(box.w * density), pixelHeight: Math.ceil(box.h * density) };
        picture = { places, density, url: await pictureOf(job) };
        painted.set(series, picture);
      }
      shown = picture.density;
      image.setAttribute("href", picture.url);
    };
    dotsOf.set(image, { image, at, rows: Uint32Array.from(index), radius: style.radius, title, paint });
    return image;
  };
}

/** The painted series of a drawn chart, in drawing order. */
export function dotsIn(chart: Element): Dots[] {
  const all: Dots[] = [];
  for (const image of chart.querySelectorAll("image")) {
    const dots = dotsOf.get(image);
    if (dots) all.push(dots);
  }
  return all;
}

/** The tooltip of the painted dot nearest a point of the chart (CSS px), the topmost series first, or null. */
export function dotTitleAt(series: Dots[], x: number, y: number): string | null {
  for (let s = series.length - 1; s >= 0; s--) {
    const { at, rows, radius, title } = series[s]!;
    let best = -1;
    let nearest = (radius + REACH) ** 2;
    for (let i = 0; i < at.length; i += 2) {
      const far = (at[i]! - x) ** 2 + (at[i + 1]! - y) ** 2;
      if (far <= nearest) [best, nearest] = [i / 2, far];
    }
    if (best >= 0) return title(rows[best]!);
  }
  return null;
}
