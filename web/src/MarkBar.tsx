/**
 * The Region tool: drag a box over a part of the board, or click a card, and say in the bar beside it what should change;
 * it goes to the agent as a comment. The bar stands beside the pointer and goes with it, through a drag as well, and rests
 * where the pointer lets go. Typing without a drag takes the card under the pointer. Space in the empty bar, or Esc, puts the tool down.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { useValue } from "@tldraw/state-react";
import { CommentInput } from "./CommentInput";
import { useEditor, type Editor } from "./editor";
import { addComment, comments, openComment, tool } from "./model";
import { cardAt } from "./cardAt";
import { seeNow } from "./commentView";

type Box = [number, number, number, number];
type Point = { x: number; y: number };

const CLICK_PX = 4;
const BESIDE = { x: 16, y: 14 };
const EDGE = 8;

const currentPage = (editor: Editor) => editor.getCurrentPageId().slice("page:".length);
const round = (box: Box): Box => [Math.round(box[0]), Math.round(box[1]), Math.max(1, Math.round(box[2])), Math.max(1, Math.round(box[3]))];

/** The pointer's last place over the board, in the window. */
let pointer: Point | null = null;
for (const kind of ["pointermove", "pointerup"] as const)
  addEventListener(kind, (event) => {
    if (event.target instanceof Element && event.target.closest(".board-canvas")) pointer = { x: event.clientX, y: event.clientY };
  }, true);

/** What an open panel leaves free at the window's sides. */
const paneWidth = (name: "--rail-w" | "--panel-w") => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

export function CommentLayer() {
  const editor = useEditor();
  const opened = useValue("opened", () => comments.get().find((c) => c.id === openComment.get()) ?? null, []);
  const page = useValue("page", () => currentPage(editor), [editor]);
  const regioning = useValue("regioning", () => tool.get() === "comment", []);
  useValue("camera while a box shows", () => (opened?.region || regioning ? editor.getCamera() : null), [editor, opened, regioning]);
  return (
    <div className="comment-layer">
      {opened && opened.page === page && opened.region ? <div className={`comment-box ${opened.status}`} style={screenBox(editor, opened.region)} /> : null}
      {regioning ? <Marking key={page} editor={editor} page={page} /> : null}
    </div>
  );
}

function screenBox(editor: Editor, [x, y, w, h]: Box) {
  const a = editor.pageToViewport({ x, y });
  const b = editor.pageToViewport({ x: x + w, y: y + h });
  return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
}

function Marking({ editor, page }: { editor: Editor; page: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [text, setText] = useState("");
  /** Where the bar rests, its corner in page coordinates; null while it goes with the pointer. */
  const [rest, setRest] = useState<Point | null>(null);
  const press = useRef<{ from: Point; x: number; y: number } | null>(null);
  const toPage = (at: Point) => editor.screenToPage(at);

  const put = (x: number, y: number) => {
    const el = bar.current;
    const layer = el?.offsetParent?.getBoundingClientRect();
    if (el && layer) el.style.translate = `${x - layer.left}px ${y - layer.top}px`;
  };
  /** Beside the pointer, on its other side where the free part of the window ends. */
  const beside = (at: Point): Point => {
    const wide = bar.current?.offsetWidth ?? 0;
    const tall = bar.current?.offsetHeight ?? 0;
    const right = innerWidth - Math.max(EDGE, paneWidth("--panel-w"));
    return {
      x: Math.max(EDGE, at.x + BESIDE.x + wide <= right ? at.x + BESIDE.x : at.x - BESIDE.x - wide),
      y: Math.max(EDGE, at.y + BESIDE.y + tall <= innerHeight - EDGE ? at.y + BESIDE.y : at.y - BESIDE.y - tall),
    };
  };
  const hold = (at: Point) => setRest(toPage(beside(at)));
  const middle = (): Point => pointer ?? { x: innerWidth / 2, y: innerHeight / 2 };

  useLayoutEffect(() => {
    if (rest) return;
    const follow = (event?: PointerEvent) => {
      if (event && !(event.target instanceof Element && event.target.closest(".board-canvas"))) return;
      const at = beside(event ? { x: event.clientX, y: event.clientY } : middle());
      put(at.x, at.y);
    };
    follow();
    const move = (event: PointerEvent) => follow(event);
    addEventListener("pointermove", move, true);
    return () => removeEventListener("pointermove", move, true);
  }, [rest]);

  useLayoutEffect(() => {
    if (!rest) return;
    const at = editor.pageToScreen(rest);
    put(at.x, at.y);
  });

  const clear = () => {
    setBox(null);
    setCard(null);
    setText("");
    setRest(null);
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
    } else if (!next && press.current === null && text && !dragged.current) clear();
    setText(next);
  };
  /** Whether the box comes from a drag or a click, which an emptied bar does not take back. */
  const dragged = useRef(false);
  const ready = !!box && (dragged.current || !!text.trim());
  const send = async (words: string) => {
    const region = box;
    if (!region) return;
    const named = card ? [card] : [];
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const sent = addComment(page, round(region), words, nonce, named.length ? named : undefined, seeNow(page, region, named));
    dragged.current = false;
    clear();
    await sent;
  };

  return (
    <>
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
      {box ? <div className="comment-box drawing" style={screenBox(editor, box)} /> : null}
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
    </>
  );
}
