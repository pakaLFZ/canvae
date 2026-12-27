/**
 * The one input bar for what is marked on the canvas, as canvae's sibling apps folio and narro have it. With the Region
 * tool it stands beside the pointer and goes with it, through a drag as well, and rests where the pointer lets go. With
 * a drawing tool it comes with the first stroke, or with the first letter typed, and stays there for all strokes of the
 * same comment; it moves only when a stroke comes to lie under it. Typing without a drag keeps the pointer's place.
 * Space in the empty bar, or Esc, puts the tool down. What is drawn stays on the board either way: the board is where
 * it belongs, and Send to agent sends a comment on it.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { useValue } from "@tldraw/state-react";
import { CommentInput } from "./CommentInput";
import { boundsOf, choice, forgetMarked, markedStrokes } from "./Draw";
import { useEditor, type Editor } from "./editor";
import { addComment, comments, openComment, tool } from "./model";
import { cardAt } from "./cardAt";
import { seeNow } from "./commentView";

type Box = [number, number, number, number];
type Point = { x: number; y: number };

const CLICK_PX = 4;
const BESIDE = { x: 16, y: 14 };
const EDGE = 8;
const APART = 6;

const currentPage = (editor: Editor) => editor.getCurrentPageId().slice("page:".length);
const round = (box: Box): Box => [Math.round(box[0]), Math.round(box[1]), Math.max(1, Math.round(box[2])), Math.max(1, Math.round(box[3]))];

/** The pointer's last place over the board, in the window. */
let pointer: Point | null = null;
addEventListener("pointermove", (event) => {
  if (event.target instanceof Element && event.target.closest(".board-canvas")) pointer = { x: event.clientX, y: event.clientY };
}, true);

/** Sends the marks and the words as one comment; the bar and Send to agent both come here. */
export const markBar: { send: () => void } = { send: () => undefined };

export function CommentLayer() {
  const editor = useEditor();
  const opened = useValue("opened", () => comments.get().find((c) => c.id === openComment.get()) ?? null, []);
  const page = useValue("page", () => currentPage(editor), [editor]);
  const regioning = useValue("regioning", () => tool.get() === "comment", []);
  const drawing = useValue("drawing marks", () => tool.get() === "draw" && choice.get().tool !== "eraser", []);
  useValue("camera while a box shows", () => (opened?.region || regioning || drawing ? editor.getCamera() : null), [editor, opened, regioning, drawing]);
  return (
    <div className="comment-layer">
      {opened && opened.page === page && opened.region ? <div className={`comment-box ${opened.status}`} style={screenBox(editor, opened.region)} /> : null}
      {regioning || drawing ? <Marking key={`${page} ${regioning}`} editor={editor} page={page} regioning={regioning} /> : null}
    </div>
  );
}

function screenBox(editor: Editor, [x, y, w, h]: Box) {
  const a = editor.pageToViewport({ x, y });
  const b = editor.pageToViewport({ x: x + w, y: y + h });
  return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
}

function Marking({ editor, page, regioning }: { editor: Editor; page: string; regioning: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [called, setCalled] = useState(false);
  /** Where the bar rests, its corner in page coordinates; null while it goes with the pointer. */
  const [rest, setRest] = useState<Point | null>(null);
  const press = useRef<{ from: Point; x: number; y: number } | null>(null);
  const strokes = useValue("strokes not sent", () => markedStrokes(page), [page]);
  const toPage = (at: Point) => editor.screenToPage(at);
  const shown = regioning || strokes.length > 0 || called;

  const put = (x: number, y: number) => {
    const el = bar.current;
    const layer = el?.offsetParent?.getBoundingClientRect();
    if (el && layer) el.style.translate = `${x - layer.left}px ${y - layer.top}px`;
  };
  /** Beside the pointer, on its other side where the window ends. */
  const beside = (at: Point): Point => {
    const wide = bar.current?.offsetWidth ?? 0;
    const tall = bar.current?.offsetHeight ?? 0;
    return {
      x: Math.max(EDGE, at.x + BESIDE.x + wide <= innerWidth - EDGE ? at.x + BESIDE.x : at.x - BESIDE.x - wide),
      y: Math.max(EDGE, at.y + BESIDE.y + tall <= innerHeight - EDGE ? at.y + BESIDE.y : at.y - BESIDE.y - tall),
    };
  };
  const hold = (at: Point) => setRest(toPage(beside(at)));
  const middle = (): Point => pointer ?? { x: innerWidth / 2, y: innerHeight / 2 };

  useLayoutEffect(() => {
    if (!shown || rest) return;
    const follow = (event?: PointerEvent) => {
      if (event && !(event.target instanceof Element && event.target.closest(".board-canvas"))) return;
      const at = beside(event ? { x: event.clientX, y: event.clientY } : middle());
      put(at.x, at.y);
    };
    follow();
    const move = (event: PointerEvent) => follow(event);
    addEventListener("pointermove", move, true);
    return () => removeEventListener("pointermove", move, true);
  }, [shown, rest]);

  useLayoutEffect(() => {
    if (!rest) return;
    const at = editor.pageToScreen(rest);
    put(at.x, at.y);
  });

  /** The bar goes to the end of a new stroke when it is the first, or lies over the bar. */
  useLayoutEffect(() => {
    if (regioning) return;
    const newest = strokes.at(-1);
    if (!newest) return setRest(null);
    const el = bar.current?.getBoundingClientRect();
    if (!el) return;
    const covered = strokes.some((stroke) => {
      const [x, y, w, h] = boundsOf([stroke]);
      const a = editor.pageToScreen({ x, y });
      const b = editor.pageToScreen({ x: x + w, y: y + h });
      return a.x < el.right && b.x > el.left && a.y < el.bottom && b.y > el.top;
    });
    if (rest && !covered) return;
    const [x, y, w, h] = boundsOf([newest]);
    const end = editor.pageToScreen({ x: x + w, y: y + h });
    const below = end.y + APART + el.height <= innerHeight - EDGE;
    setRest(toPage({ x: Math.min(Math.max(EDGE, end.x - el.width), innerWidth - EDGE - el.width), y: below ? end.y + APART : editor.pageToScreen({ x, y }).y - APART - el.height }));
  }, [strokes.length]);

  const clear = () => {
    setBox(null);
    setCard(null);
    setText("");
    setRest(null);
    setCalled(false);
    forgetMarked();
  };
  const leave = () => {
    clear();
    tool.set("select");
  };
  const typed = (next: string) => {
    if (next && !rest && !box) {
      const at = middle();
      const under = cardAt(editor, toPage(at));
      setBox(under?.box ?? [toPage(at).x, toPage(at).y, 1, 1]);
      setCard(under?.card ?? null);
      hold(at);
    } else if (!next && regioning && press.current === null && text && !dragged.current) clear();
    setText(next);
  };
  /** Whether the box comes from a drag or a click, which an emptied bar does not take back. */
  const dragged = useRef(false);
  const ready = strokes.length > 0 || (!!box && (dragged.current || !!text.trim()));
  const send = async (words: string) => {
    const region = strokes.length ? boundsOf(strokes) : box;
    if (!region) return;
    const named = card && !strokes.length ? [card] : [];
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const sent = addComment(page, round(region), words, nonce, named.length ? named : undefined, seeNow(page, region, named));
    dragged.current = false;
    clear();
    await sent;
  };
  markBar.send = () => ready && void send(text.trim());

  /** The first letter with a drawing tool opens the bar at the pointer and goes into it. */
  useLayoutEffect(() => {
    if (regioning || shown) return;
    const key = (event: KeyboardEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.key === " " || (event.key.length !== 1 && event.keyCode !== 229)) return;
      event.stopImmediatePropagation();
      setCalled(true);
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [regioning, shown]);

  return (
    <>
      {regioning ? (
        <div
          className="comment-capture"
          onPointerDown={(event) => {
            event.stopPropagation();
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            press.current = { from: toPage({ x: event.clientX, y: event.clientY }), x: event.clientX, y: event.clientY };
            setBox(null);
            setCard(null);
            setRest(null);
          }}
          onPointerMove={(event) => {
            const start = press.current;
            if (!start) return;
            const at = toPage({ x: event.clientX, y: event.clientY });
            setBox([Math.min(start.from.x, at.x), Math.min(start.from.y, at.y), Math.abs(at.x - start.from.x), Math.abs(at.y - start.from.y)]);
          }}
          onPointerUp={(event) => {
            const start = press.current;
            press.current = null;
            if (!start) return;
            const at = { x: event.clientX, y: event.clientY };
            if (Math.abs(at.x - start.x) < CLICK_PX && Math.abs(at.y - start.y) < CLICK_PX) {
              const under = cardAt(editor, start.from);
              setBox(under?.box ?? [start.from.x, start.from.y, 1, 1]);
              setCard(under?.card ?? null);
            }
            dragged.current = true;
            hold(at);
          }}
        />
      ) : null}
      {box && regioning ? <div className="comment-box drawing" style={screenBox(editor, box)} /> : null}
      {shown ? (
        <div ref={bar} className={rest ? "composer" : "composer following"} onPointerDown={(e) => e.stopPropagation()}>
          <CommentInput
            autoFocus
            text={text}
            onText={typed}
            bare={ready}
            onLeave={leave}
            placeholder={rest ? "What should change here?" : "Type a comment, or drag a box"}
            label="Comment on what is marked"
            onSend={send}
            onCancel={leave}
          />
        </div>
      ) : null}
    </>
  );
}
