/**
 * What the user saw when they sent a comment, taken in their own browser at that moment: a picture of the window as it showed (live frames in their current state, canvases and WebGL included) and the region cut from it, and where everything stood (camera, window, the region on screen, the cards and the elements under it).
 *
 * The picture is made by SnapDOM (https://github.com/zumerlab/snapdom, MIT), which copies the rendered DOM, same-site frames and readable canvases into an SVG and draws it on a canvas; every card page is served with WebGL's drawn buffer kept (`preserveDrawingBuffer`), so its canvases read back. The capture starts as the message is sent and is uploaded after the message is saved; when it fails the server renders the view again headless and says so.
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

/** Elements the window shows only while a comment is written: the composer and the dashed box (the region is outlined on the view instead). */
const WRITING = [".composer", ".comment-box"];
const PICTURE_DENSITY_MAX = 2;
const OUTLINE = "#ff2d55";

let library: Promise<typeof import("@zumer/snapdom")> | null = null;
const loadCapture = () => (library ??= import("@zumer/snapdom"));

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

async function picture(regionPx: Rect | null): Promise<Pictures> {
  const { snapdom } = await loadCapture();
  const shot = await snapdom(document.body, { clip: "viewport", dpr: Math.min(devicePixelRatio || 1, PICTURE_DENSITY_MAX), exclude: WRITING });
  const view = await shot.toCanvas();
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
