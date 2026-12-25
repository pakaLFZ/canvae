/**
 * Cards made of what another program copied: words a text block, a table a table card, a picture an image card (or the chart it was drawn from, when its data came along), a paper a paper card. Several items go one below the other.
 */
import { freeId } from "./CardShape";
import type { Clip } from "./clipFormat";
import { editor } from "./editor";
import { addCard, addData, deleteCard, problem, shapeIdOf, TAB, uploadFile, type Card } from "./model";
import { pushUndo } from "./undo";

const GAP = 24;
const TEXT_W = 360;
const TABLE_W = 456;
const CHART_W = 456;
const PICTURE_W = 480;
const WIDEST = 1416;

const widthOf = (wanted: number | undefined, fallback: number) => Math.round(Math.min(WIDEST, Math.max(120, wanted || fallback)));

async function pictureFile(src: string, title: string): Promise<File> {
  const blob = await (await fetch(src)).blob();
  const kind = /^image\/([a-z]+)/.exec(blob.type)?.[1] ?? "png";
  const name = title.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "picture";
  return new File([blob], `${name}.${kind === "jpeg" ? "jpg" : kind}`, { type: blob.type });
}

async function place(clip: Clip, page: string, at: { x: number; y: number }): Promise<Card | null> {
  const [x, y] = [Math.round(at.x), Math.round(at.y)];
  const box = { x, y, from: TAB };
  if (clip.kind === "paper") return addCard(page, { ...box, id: freeId(page, clip.cite.replace(/[:/.]/g, "-")), cite: clip.cite, w: 420, h: 120 });
  if (clip.kind === "text") return addCard(page, { ...box, id: freeId(page, "text"), text: clip.markdown, w: widthOf(clip.note?.w, TEXT_W), h: 40 });
  if (clip.kind === "table")
    return addData(page, { ...box, id: freeId(page, clip.title || "table"), title: clip.title, table: { columns: clip.columns, rows: clip.rows }, w: widthOf(clip.note?.w, TABLE_W), h: 60 + 28 * clip.rows.length });
  if (clip.note?.chart) {
    const w = widthOf(clip.note.w, CHART_W);
    const h = clip.note.h && clip.note.w ? Math.round((clip.note.h * w) / clip.note.w) : 320;
    const made = await addData(page, { ...box, id: freeId(page, clip.title || "chart"), title: clip.title, chart: clip.note.chart, w, h }).catch(() => null);
    if (made) return made;
  }
  return uploadFile(page, await pictureFile(clip.src, clip.title), at, { w: widthOf(clip.note?.w, PICTURE_W), title: clip.title });
}

export async function pasteClips(clips: Clip[], page: string, at: { x: number; y: number }): Promise<void> {
  const made: Card[] = [];
  let y = at.y;
  for (const clip of clips) {
    try {
      const card = await place(clip, page, { x: at.x, y });
      if (!card) continue;
      made.push(card);
      y = card.y + card.h + GAP;
    } catch (error) {
      problem.set((error as Error).message);
    }
  }
  if (!made.length) return;
  pushUndo({
    undo: () => {
      for (const card of made) void deleteCard(page, card.id);
    },
    redo: () => void pasteClips(clips, page, at),
  });
  const shapes = made.map((card) => shapeIdOf(page, card.id));
  for (let i = 0; i < 50 && !shapes.every((id) => editor.getShape(id)); i++) await new Promise((r) => setTimeout(r, 50));
  editor.setSelectedShapes(shapes.filter((id) => editor.getShape(id)));
}
