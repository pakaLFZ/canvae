/** The right panel's settings popover, and the page and board actions it offers. */
import { Settings as Cog } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useValue } from "@tldraw/state-react";
import { alignPage, board, pageDots, putNumbers, READ_ONLY, renumber, saveCard, say, setPageDots, setSmartGesture, setWarmAll, setWrapCode, smartGestures, warmsAll, wrapsCode } from "./model";
import { pushUndo } from "./undo";

/** Auto align the page once, undoable: the cards that moved go back where they were. */
async function autoAlign(page: string): Promise<void> {
  const before = new Map<string, { x: number; y: number }>();
  for (const card of board.get()?.pages.find((p) => p.id === page)?.cards ?? []) before.set(card.id, { x: card.x, y: card.y });
  const { moved } = await alignPage(page);
  if (!moved.length) return;
  pushUndo({
    undo: () => {
      for (const card of moved) void saveCard(page, card.id, { ...before.get(card.id)!, from: "undo" });
    },
    redo: () => {
      for (const card of moved) void saveCard(page, card.id, { x: card.x, y: card.y, from: "undo" });
    },
  });
}

/** Number the board's figures and groups afresh by place, undoable. */
async function renumberBoard(): Promise<void> {
  const { before, after } = await renumber();
  pushUndo({ undo: () => void putNumbers(before), redo: () => void putNumbers(after) });
  say("Numbered the figures and groups by place");
}

/** The panel's settings: a button over its head (the stylesheet hides it, and Read only, while the panel is shut; the desktop app keeps both in its top row) opening a popover of options for the page in view. */
export function Settings({ page, shut }: { page: string; shut: boolean }) {
  const [open, setOpen] = useState(false);
  const dots = useValue(pageDots);
  const warm = useValue("warm every card", () => warmsAll(page), [page]);
  const gestures = useValue(smartGestures);
  const wrap = useValue(wrapsCode);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof PointerEvent && root.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    addEventListener("pointerdown", close, true);
    addEventListener("keydown", close, true);
    return () => {
      removeEventListener("pointerdown", close, true);
      removeEventListener("keydown", close, true);
    };
  }, [open]);
  return (
    <div ref={root} className={shut ? "panel-settings shut" : "panel-settings"}>
      <button className="icon-button" aria-label="Settings" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Cog size={16} strokeWidth={1.75} />
      </button>
      {open ? (
        <div className="settings-popover pane" role="dialog" aria-label="Settings">
          <label className="settings-row">
            <span className="settings-name">Warm up every card on this page</span>
            <input type="checkbox" role="switch" className="switch" aria-label="Warm up every card on this page" checked={warm} onChange={(event) => setWarmAll(page, event.currentTarget.checked)} />
          </label>
          <label className="settings-row">
            <span className="settings-name">Smart cards keep the wheel and pinch</span>
            <input type="checkbox" role="switch" className="switch" aria-label="Smart cards keep the wheel and pinch" checked={gestures.wheel} onChange={(event) => setSmartGesture("wheel", event.currentTarget.checked)} />
          </label>
          <label className="settings-row">
            <span className="settings-name">Smart cards keep the right-button drag</span>
            <input type="checkbox" role="switch" className="switch" aria-label="Smart cards keep the right-button drag" checked={gestures.right} onChange={(event) => setSmartGesture("right", event.currentTarget.checked)} />
          </label>
          <label className="settings-row">
            <span className="settings-name">Show page dots while the left panel is closed</span>
            <input type="checkbox" role="switch" className="switch" aria-label="Show page dots while the left panel is closed" checked={dots} onChange={(event) => setPageDots(event.currentTarget.checked)} />
          </label>
          {READ_ONLY ? null : (
            <div className="settings-row">
              <span className="settings-name">Figure and group numbers stay with their cards; number them afresh by place</span>
              <button className="text-button" onClick={() => void renumberBoard()}>
                Renumber
              </button>
            </div>
          )}
          {READ_ONLY ? null : (
            <div className="settings-row">
              <span className="settings-name">Tidy this page once: every card keeps its column and rises into the gaps</span>
              <button className="text-button" onClick={() => void autoAlign(page)}>
                Auto align
              </button>
            </div>
          )}
          <label className="settings-row">
            <span className="settings-name">Wrap long lines in code cards</span>
            <input type="checkbox" role="switch" className="switch" aria-label="Wrap long lines in code cards" checked={wrap} onChange={(event) => setWrapCode(event.currentTarget.checked)} />
          </label>
        </div>
      ) : null}
    </div>
  );
}
