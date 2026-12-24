/**
 * A chart's plot on the board: the live SVG while the board rests, a picture of it while the board moves or rests
 * zoomed far out, since the browser lays SVG text out again at every new scale. The live SVG is not taken out for that
 * but skipped (`content-visibility: hidden`), which keeps its layout, so showing it again costs little. Drawing the
 * plot, taking its picture and showing the live SVG again all wait in the quiet queue (quiet.ts). A chart far off the
 * screen keeps only its picture, a compressed image the browser decodes when it is shown.
 */
import { react } from "@tldraw/state";
import { zoomedOut } from "./camera";
import { dotsIn, dotTitleAt, type Dots } from "./chartDots";
import { editor } from "./editor";
import { dropQuiet, NO_WAIT, quietly, whenIdle } from "./quiet";

type Draw = (width: number, height: number) => Element;
type Kept = { of: object; variant: string; url: string; width: number; height: number };

const PICTURE_DENSITY_MAX = 2;
const SMALLEST = 40;
/** Places in the quiet queue: what is on screen before what is not. */
const RANK = { show: 0, draw: 1, picture: 2, faraway: 5 };

/** The last picture of each chart card, kept when its page is left, so it shows at once on return. */
const pictures = new Map<string, Kept>();
const stages = new Set<ChartStage>();

react("charts show pictures while the board moves", () => {
  const still = editor.getCameraState() === "moving" || zoomedOut.get();
  for (const stage of stages) stage.hold(still);
});

/** A picture of an SVG, drawn at the screen's density and compressed off the main thread. */
async function photograph(svg: SVGSVGElement, width: number, height: number): Promise<string | null> {
  const vector = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  try {
    const drawing = new Image();
    drawing.src = vector;
    await drawing.decode();
    await new Promise<void>((done) => whenIdle(done));
    const canvas = document.createElement("canvas");
    const density = Math.min(PICTURE_DENSITY_MAX, devicePixelRatio || 1);
    canvas.width = Math.ceil(width * density);
    canvas.height = Math.ceil(height * density);
    canvas.getContext("2d")!.drawImage(drawing, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    canvas.width = canvas.height = 0;
    return blob && URL.createObjectURL(blob);
  } finally {
    URL.revokeObjectURL(vector);
  }
}

export class ChartStage {
  private readonly live = document.createElement("div");
  private readonly picture = new Image();
  private readonly observer: ResizeObserver;
  private readonly jobs = { draw: {}, show: {}, sharpen: {}, picture: {} };
  private readonly unwatch: () => void;
  private spec: object | null = null;
  private variant = "";
  private draw: Draw | null = null;
  private drawn: { spec: object; variant: string; width: number; height: number } | null = null;
  private dots: Dots[] = [];
  private near = true;
  private held = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly name: string,
  ) {
    this.live.className = "chart-live";
    this.picture.className = "chart-still";
    this.picture.alt = "";
    this.picture.decoding = "sync";
    this.picture.draggable = false;
    host.replaceChildren(this.live);
    this.observer = new ResizeObserver(() => this.redraw());
    this.observer.observe(host);
    host.addEventListener("pointermove", this.nameDot);
    this.unwatch = react("sharpen a chart's dots", () => {
      if (editor.getCameraState() === "idle" && editor.getZoomLevel() > 1) quietly(this.jobs.sharpen, () => this.sharpen(), RANK.picture);
    });
    stages.add(this);
    this.held = !NO_WAIT && (editor.getCameraState() === "moving" || zoomedOut.get());
  }

  /** Show a spec (with its reference lines at `variant`), drawn by `draw`. A plot on screen follows at once, so a reference line keeps up with its slider; any other waits for a quiet moment. */
  show(spec: object, variant: string, draw: Draw): void {
    const following = this.drawn?.spec === spec && this.near && !this.held;
    [this.spec, this.variant, this.draw] = [spec, variant, draw];
    const kept = pictures.get(this.name);
    if (!this.drawn && kept?.of === spec && kept.variant === variant) this.putPicture(kept);
    if (following) this.drawNow();
    else this.redraw();
  }

  setNear(near: boolean): void {
    this.near = near;
    this.redraw();
  }

  /** Put the picture in the live plot's place, or, in a quiet moment, the live plot back. */
  hold(held: boolean): void {
    if (NO_WAIT) return;
    this.held = held;
    if (!held) return quietly(this.jobs.show, () => this.release(), this.near ? RANK.show : RANK.faraway);
    dropQuiet(this.jobs.show);
    if (this.near && this.picture.isConnected && this.pictureFits()) this.host.classList.add("still");
  }

  close(): void {
    stages.delete(this);
    this.observer.disconnect();
    this.unwatch();
    this.host.removeEventListener("pointermove", this.nameDot);
    for (const job of Object.values(this.jobs)) dropQuiet(job);
    this.host.replaceChildren();
    this.host.classList.remove("still");
  }

  private release(): void {
    if (!this.held && this.drawn) this.host.classList.remove("still");
  }

  private redraw(): void {
    quietly(this.jobs.draw, () => this.drawNow(), this.near ? RANK.draw : RANK.faraway);
  }

  private current(width: number, height: number): boolean {
    return !!this.drawn && this.drawn.spec === this.spec && this.drawn.variant === this.variant && this.drawn.width === width && this.drawn.height === height;
  }

  private pictureFits(): boolean {
    const kept = pictures.get(this.name);
    return !!kept && kept.of === this.spec && kept.variant === this.variant;
  }

  /** Draw the plot if what it shows changed. A chart far off the screen is drawn only to take its first picture, then let go. */
  private async drawNow(): Promise<void> {
    if (!this.draw || !this.spec) return;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    if (width < SMALLEST || height < SMALLEST) return;
    const kept = pictures.get(this.name);
    const pictured = this.pictureFits() && kept!.width === width && kept!.height === height;
    if (!this.near && pictured) return this.letGo();
    if (this.current(width, height)) return;
    let plot: Element;
    try {
      plot = this.draw(width, height);
    } catch (error) {
      plot = document.createElement("div");
      plot.className = "card-error";
      plot.textContent = `chart: ${(error as Error).message}`;
    }
    this.drawn = { spec: this.spec, variant: this.variant, width, height };
    this.dots = dotsIn(plot);
    this.live.replaceChildren(plot);
    this.host.removeAttribute("title");
    if (!this.held) this.host.classList.remove("still");
    await this.sharpen();
    if (plot instanceof SVGSVGElement && !NO_WAIT && !pictured) quietly(this.jobs.picture, () => this.takePicture(plot), this.near ? RANK.picture : RANK.faraway);
  }

  private async sharpen(): Promise<void> {
    const density = (devicePixelRatio || 1) * Math.max(1, editor.getZoomLevel());
    await Promise.all(this.dots.map((dots) => dots.paint(this.near ? density : 1)));
  }

  private async takePicture(svg: SVGSVGElement): Promise<void> {
    const drawn = this.drawn;
    if (!drawn || !svg.isConnected) return;
    const url = await photograph(svg, svg.width.baseVal.value, svg.height.baseVal.value);
    if (!url) return;
    if (this.drawn !== drawn || !stages.has(this)) return URL.revokeObjectURL(url);
    const before = pictures.get(this.name);
    const kept = { of: drawn.spec, variant: drawn.variant, url, width: drawn.width, height: drawn.height };
    pictures.set(this.name, kept);
    await this.putPicture(kept);
    if (before) URL.revokeObjectURL(before.url);
    if (!this.near) this.letGo();
    else if (this.held) this.host.classList.add("still");
  }

  private async putPicture(kept: Kept): Promise<void> {
    this.picture.src = kept.url;
    if (!this.picture.isConnected) this.host.append(this.picture);
    if (!this.drawn) this.host.classList.add("still");
    await this.picture.decode().catch(() => undefined);
  }

  /** Take the live plot out, leaving its picture. */
  private letGo(): void {
    this.host.classList.add("still");
    this.live.replaceChildren();
    this.drawn = null;
    this.dots = [];
  }

  /** The painted dot under the pointer names itself in the plot's tooltip, as an SVG circle's title would. */
  private readonly nameDot = (event: PointerEvent): void => {
    const plot = this.live.firstElementChild;
    if (!this.dots.length || !plot || this.host.classList.contains("still")) return;
    const box = plot.getBoundingClientRect();
    const scale = box.width / (this.drawn?.width || box.width) || 1;
    const title = dotTitleAt(this.dots, (event.clientX - box.left) / scale, (event.clientY - box.top) / scale);
    if (title === null) this.host.removeAttribute("title");
    else if (this.host.title !== title) this.host.title = title;
  };
}
