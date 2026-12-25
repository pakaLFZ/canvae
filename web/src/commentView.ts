/**
 * What the user saw when they sent a comment, taken in their own browser at that moment: a picture of the window as it showed (live frames in their current state, canvases and WebGL included) and the region cut from it, and where everything stood (camera, window, the region on screen, the cards and the elements under it).
 *
 * The picture is made by SnapDOM (https://github.com/zumerlab/snapdom, MIT), which copies the rendered DOM and readable canvases into an SVG and draws it on a canvas; every card page is served with WebGL's drawn buffer kept (`preserveDrawingBuffer`), so its canvases read back. Each same-site frame on screen is pictured from its own document, at its own size, and laid into the window's picture where the frame stands: SnapDOM's own frame copy resizes a frame to its zoomed size while it copies it, and a page that lays itself out to its width (a graph fitted to the frame) is pictured, and for a moment shown, in another layout. The capture starts as the message is sent and is uploaded after the message is saved; when it fails the server renders the view again headless and says so.
 */
import { editor } from "./editor";
import { BASE, READ_ONLY } from "./model";
import { cardsSeen, overlap, type CardSeen, type Rect } from "./commentPlaces";

export interface Where {
  camera: { x: number; y: number; z: number };
  /** The browser window, CSS pixels. */
  viewport: { width: number; height: number };
  devicePixelRatio: number;
  /** The board's canvas inside the window, CSS pixels: a board point (x, y) shows at ((x + camera.x) * camera.z + canvas[0], (y + camera.y) * camera.z + canvas[1]). */
  canvas: Rect;
  /** The page the window showed, which may not be the comment's when a reply is written on another page. */
  page: string;
  /** The region in the window, CSS pixels; null for a comment on the whole page or one not on the page shown. */
  regionPx: Rect | null;
  cards: CardSeen[];
}

export interface Seen {
  where: Where;
  /** Upload the pictures once the message is saved as message `index` of comment `id`. */
  send(id: string, index: number): Promise<void>;
}

type Pictures = { view: string; region: string | null } | { failed: string };
type Snapdom = typeof import("@zumer/snapdom").snapdom;

/** A same-site frame on screen being pictured: its part on screen (in its document's pixels and in its parent's), and the picture. */
interface FrameShot {
  parent: HTMLElement;
  at: Rect;
  picture: Promise<HTMLCanvasElement | null>;
}

const FRAME_MARK = "data-canvae-picture-frame";
/** A rule given as a function makes SnapDOM copy afresh every time, never reuse an earlier copy it thinks unchanged: a canvas redrawn or a frame's page changed leaves no trace it watches. */
const keepAll = () => true;
const isFrame = (element: Element) => element.tagName === "IFRAME";

/** Elements the window shows only while a comment is written: the composer and the dashed box (the region is outlined on the view instead). */
const WRITING = [".composer", ".comment-box"];
const PICTURE_DENSITY_MAX = 2;
const OUTLINE = "#ff2d55";

let library: Promise<typeof import("@zumer/snapdom")> | null = null;
export const loadCapture = () => (library ??= import("@zumer/snapdom"));

/** Fetch the capture code once a comment is being written, so its capture starts at once when it is sent and a board nobody comments on never loads it. */
export function preloadCapture(): void {
  if (!READ_ONLY) void loadCapture().catch(() => (library = null));
}

function outline(view: HTMLCanvasElement, rect: Rect, scale: number): void {
  const pen = view.getContext("2d")!;
  pen.strokeStyle = OUTLINE;
  pen.lineWidth = 2 * scale;
  pen.strokeRect(rect[0] * scale, rect[1] * scale, rect[2] * scale, rect[3] * scale);
}

/** Start a picture of the part on screen of every same-site frame, each from its own document at its own size and `density` times the zoom it is shown at. */
function pictureFrames(snapdom: Snapdom, density: number): FrameShot[] {
  const shots: FrameShot[] = [];
  for (const frame of document.querySelectorAll("iframe")) {
    const parent = frame.parentElement;
    const box = frame.getBoundingClientRect();
    const shown = overlap([box.left, box.top, box.width, box.height], [0, 0, innerWidth, innerHeight]);
    if (!parent || !shown || !frame.offsetWidth) continue;
    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      continue;
    }
    const win = doc?.defaultView;
    if (!doc || !win) continue;
    const scale = box.width / frame.offsetWidth;
    const inside: Rect = [(shown[0] - box.left) / scale - frame.clientLeft, (shown[1] - box.top) / scale - frame.clientTop, shown[2] / scale, shown[3] / scale];
    const clip = { x: inside[0] + win.scrollX, y: inside[1] + win.scrollY, width: inside[2], height: inside[3] };
    const picture = snapdom(doc.documentElement, { clip, dpr: density * scale, filter: keepAll })
      .then((made) => made.toCanvas())
      .catch(() => null);
    const host = parent.getBoundingClientRect();
    parent.setAttribute(FRAME_MARK, String(shots.length));
    shots.push({ parent, at: [(shown[0] - host.left) / scale, (shown[1] - host.top) / scale, inside[2], inside[3]], picture });
  }
  return shots;
}

/** A SnapDOM plugin that lays each frame's picture into the copied window where the frame stands, under whatever covers it there. */
function frameLayer(shots: FrameShot[]) {
  return {
    name: "canvae-frames",
    async afterClone(context: { clone?: HTMLElement | SVGElement | null }) {
      for (const [index, shot] of shots.entries()) {
        const canvas = await shot.picture;
        const parent = context.clone?.querySelector<HTMLElement>(`[${FRAME_MARK}="${index}"]`);
        if (!canvas || !parent) continue;
        if (getComputedStyle(shot.parent).position === "static") parent.style.position = "relative";
        const image = document.createElement("img");
        image.src = canvas.toDataURL("image/png");
        const [left, top, width, height] = shot.at;
        image.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;display:block;visibility:visible;max-width:none`;
        parent.appendChild(image);
      }
    },
  };
}

async function picture(regionPx: Rect | null): Promise<Pictures> {
  const { snapdom } = await loadCapture();
  const density = Math.min(devicePixelRatio || 1, PICTURE_DENSITY_MAX);
  const frames = pictureFrames(snapdom, density);
  let view: HTMLCanvasElement;
  try {
    const shot = await snapdom(document.body, { clip: "viewport", dpr: density, exclude: [...WRITING, isFrame], plugins: [frameLayer(frames)] });
    view = await shot.toCanvas();
  } finally {
    for (const frame of frames) frame.parent.removeAttribute(FRAME_MARK);
  }
  const scale = view.width / innerWidth;
  const shown = regionPx ? overlap(regionPx, [0, 0, innerWidth, innerHeight]) : null;
  let region: string | null = null;
  if (shown) {
    const crop = document.createElement("canvas");
    crop.width = Math.max(1, Math.round(shown[2] * scale));
    crop.height = Math.max(1, Math.round(shown[3] * scale));
    crop.getContext("2d")!.drawImage(view, shown[0] * scale, shown[1] * scale, shown[2] * scale, shown[3] * scale, 0, 0, crop.width, crop.height);
    region = crop.toDataURL("image/png");
    outline(view, shown, scale);
  }
  return { view: view.toDataURL("image/png"), region };
}

/** Measure where everything stands now and start the picture; null on the read-only address, where no comment is sent. */
export function seeNow(page: string, region: Rect | null, named: string[]): Seen | null {
  if (READ_ONLY) return null;
  const camera = editor.getCamera();
  const screen = editor.screen.get();
  const shownPage = editor.getCurrentPageId().slice("page:".length);
  const toPx = (rect: Rect): Rect => [(rect[0] + camera.x) * camera.z + screen.x, (rect[1] + camera.y) * camera.z + screen.y, rect[2] * camera.z, rect[3] * camera.z];
  const onPage = shownPage === page ? region : null;
  const where: Where = {
    camera: { x: camera.x, y: camera.y, z: camera.z },
    viewport: { width: innerWidth, height: innerHeight },
    devicePixelRatio: devicePixelRatio || 1,
    canvas: [screen.x, screen.y, screen.w, screen.h],
    page: shownPage,
    regionPx: onPage ? toPx(onPage) : null,
    cards: onPage ? cardsSeen(onPage, named, toPx) : [],
  };
  const pictures = picture(where.regionPx).catch((error: unknown): Pictures => ({ failed: `the browser could not picture the view: ${error instanceof Error ? error.message : String(error)}` }));
  return {
    where,
    send: async (id, index) => {
      const body = JSON.stringify(await pictures);
      await fetch(`${BASE}/api/comments/${id}/messages/${index}/pictures`, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => undefined);
    },
  };
}
