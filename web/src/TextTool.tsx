/**
 * The Text tool's layer over the board. A click on a text block opens it, with the caret where the click fell (as in
 * Miro and Figma); a click anywhere else starts a new block there; a drag sets the new block's width (as in Figma and
 * tldraw). The block a click would open is outlined under the pointer. Only the left button writes: the others pan.
 */
import { useValue } from "@tldraw/state-react";
import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { canEdit } from "./CardShape";
import { CARD, useEditor, type CardShape } from "./editor";
import { tool } from "./model";
import { editText, writeNew } from "./textEditing";
import { choose } from "./Toolbar";

/** How far (screen px) a drag must go sideways to set a width, so a shaky click does not make a one-letter column. */
const DRAG_WIDTH = 24;

export function TextTool() {
  const active = useValue("placing text", () => tool.get() === "text", []);
  return active ? <TextLayer /> : null;
}

function TextLayer() {
  const editor = useEditor();
  const layer = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; y: number } | null>(null);
  const [target, setTarget] = useState<CardShape | null>(null);
  const camera = useValue("camera while writing", () => editor.getCamera(), [editor]);

  const blockAt = (event: ReactPointerEvent): CardShape | null => {
    const shape = editor.getShapeAtPoint(editor.screenToPage({ x: event.clientX, y: event.clientY }));
    return shape?.type === CARD && canEdit(shape) ? shape : null;
  };
  const drop = () => {
    press.current = null;
    setDrag(null);
  };
  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (!event.isPrimary) return drop();
    press.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onMove = (event: ReactPointerEvent) => {
    const from = press.current;
    if (!from) return setTarget(blockAt(event));
    if (event.pointerId !== from.id) return;
    const wide = Math.abs(event.clientX - from.x) >= DRAG_WIDTH;
    setDrag(wide ? { from: from.x, to: event.clientX, y: from.y } : null);
  };
  const onUp = (event: ReactPointerEvent) => {
    const from = press.current;
    if (!from || event.pointerId !== from.id) return;
    const width = drag ? Math.abs(drag.to - drag.from) : 0;
    const block = width ? null : blockAt(event);
    // The words under the layer are found by screen point, so the layer steps aside for that.
    layer.current!.style.pointerEvents = "none";
    drop();
    choose(editor, "select");
    if (block) return editText(block, { x: event.clientX, y: event.clientY });
    const start = editor.screenToPage({ x: width ? Math.min(drag!.from, drag!.to) : from.x, y: from.y });
    writeNew(width ? { ...start, w: width / editor.getZoomLevel() } : start);
  };

  const outline = (): CSSProperties | null => {
    if (!target || drag) return null;
    const corner = editor.pageToViewport(target);
    return { left: corner.x, top: corner.y, width: target.props.w * camera.z, height: target.props.h * camera.z };
  };
  const box = editor.screen.get();
  const over = outline();
  return (
    <div ref={layer} className="comment-capture text-capture" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={drop} onPointerLeave={() => setTarget(null)}>
      {over ? <div className="text-target" style={over} /> : null}
      {drag ? <div className="text-width" style={{ left: Math.min(drag.from, drag.to) - box.x, top: drag.y - box.y - 17 * camera.z, width: Math.abs(drag.to - drag.from), height: 34 * camera.z }} /> : null}
    </div>
  );
}
