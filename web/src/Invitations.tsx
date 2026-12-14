/**
 * Invitations: an agent asks the user to look at a page, a card or a region (`canvae invite`). Every open view of the
 * board shows the oldest pending one as a dialog: who invites, the message (Markdown and $math$, as a text card shows
 * it), the target in words, and Follow or Not now; the others wait behind it with a count. Follow takes the view to the
 * target (page switched, camera flown so the target fills the clear part of the screen, the target ringed for a
 * moment); Not now, Escape or a click outside declines. On the read-only address the answer stays in this browser and
 * Follow only moves the view. After the confirm-dialog pattern of WAI-ARIA's alertdialog and Apple's alert sheets.
 */
import { atom } from "@tldraw/state";
import { useValue } from "@tldraw/state-react";
import { ArrowRight, LocateFixed } from "lucide-react";
import { useEffect, useRef } from "react";
import { Box, type Editor, useEditor } from "./editor";
import { MarkdownView } from "./Markdown";
import { ensurePage, hasCards, placeCamera } from "./pages";
import { answeredHere, answerInvitation, board, invitations, pageIdOf, problem, shapeIdOf, type Card, type Invitation } from "./model";

const FOLLOW_MS = 700;
const RING_MS = 2400;
const MAX_FOLLOW_ZOOM = 2;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The target being ringed after a Follow, and when the ring started (a new Follow restarts it). */
const ringed = atom<{ page: string; card: string | null; region: [number, number, number, number] | null; at: number } | null>("ringed", null);

/** A card named in words: its title, else its button, else the first line of its text, else its id. */
function cardName(card: Card): string {
  if (card.title?.trim()) return card.title.trim();
  if (card.button?.trim()) return card.button.trim();
  const firstLine = (card.text ?? "").split("\n").find((line) => line.trim()) ?? "";
  const words = firstLine.replace(/^[#>\-*\s]+/, "").replace(/[*_`]/g, "").trim();
  if (words) return words.length > 60 ? `${words.slice(0, 59)}…` : words;
  return card.id;
}

/** Where the invitation goes, in words: the page title, then the card's name or "a marked area". */
function targetWords(invitation: Invitation): string[] {
  const page = board.get()?.pages.find((p) => p.id === invitation.page);
  if (!page) return [invitation.page];
  const words = [page.title || page.id];
  const card = invitation.card ? page.cards.find((c) => c.id === invitation.card) : null;
  if (card) words.push(cardName(card));
  else if (invitation.card) words.push(invitation.card);
  else if (invitation.region) words.push("a marked area");
  return words;
}

/** The part of the screen no panel covers (the pages panel on the left, the comments panel on the right), in screen px from the canvas's corner. */
function clearArea(editor: Editor): { x: number; y: number; w: number; h: number } {
  const screen = editor.screen.get();
  let left = 0;
  let right = screen.w;
  const rail = document.querySelector(".rail")?.getBoundingClientRect();
  const panel = document.querySelector(".side-panel")?.getBoundingClientRect();
  if (rail && rail.width > 0 && rail.height > screen.h * 0.6) left = Math.max(left, rail.right - screen.x);
  if (panel && panel.width > 0 && panel.height > screen.h * 0.6) right = Math.min(right, panel.left - screen.x);
  if (right - left < screen.w * 0.45) return { x: 0, y: 0, w: screen.w, h: screen.h };
  return { x: left, y: 0, w: right - left, h: screen.h };
}

/** Take the view to the invitation's target: its page, then the camera flown so the target fills the clear part of the screen with a margin, then a ring round it. */
export function follow(editor: Editor, invitation: Invitation): void {
  const page = board.get()?.pages.find((p) => p.id === invitation.page);
  if (!page) return void problem.set(`this board has no page ${invitation.page} any more`);
  if (!hasCards(page.id)) return void ensurePage(page.id).then(() => follow(editor, invitation));
  const card = invitation.card && page.cards.some((c) => c.id === invitation.card) ? invitation.card : null;
  placeCamera(page.id);
  history.pushState({ page: page.id, card }, "", `?${new URLSearchParams({ page: page.id, ...(card ? { card } : {}) })}`);
  editor.setCurrentPage(pageIdOf(page.id));
  const target = card ? editor.getShapePageBounds(shapeIdOf(page.id, card)) : invitation.region ? new Box(...invitation.region) : null;
  const bounds = target ?? editor.getCurrentPageBounds();
  if (!bounds) return;
  const area = clearArea(editor);
  const margin = Math.min(96, Math.max(24, Math.min(area.w, area.h) * 0.1));
  let z = Math.min((area.w - margin * 2) / Math.max(1, bounds.w), (area.h - margin * 2) / Math.max(1, bounds.h), MAX_FOLLOW_ZOOM);
  if (!(z > 0)) z = 0.1;
  const middle = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
  const duration = reducedMotion() ? 0 : FOLLOW_MS;
  editor.setCamera({ x: middle.x / z - (bounds.x + bounds.w / 2), y: middle.y / z - (bounds.y + bounds.h / 2), z }, duration ? { animation: { duration } } : { immediate: true });
  if (!target) return;
  const ring = { page: page.id, card, region: card ? null : invitation.region, at: performance.now() };
  setTimeout(() => ringed.set(ring), duration * 0.7);
}

/** The ring round a followed target, drawn over the canvas while it lasts, following the camera. */
export function InvitationHighlight() {
  const editor = useEditor();
  const ring = useValue(ringed);
  const box = useValue(
    "ringed box",
    () => {
      if (!ring || editor.getCurrentPageId() !== pageIdOf(ring.page)) return null;
      editor.getCamera();
      const bounds = ring.card ? editor.getShapePageBounds(shapeIdOf(ring.page, ring.card)) : ring.region ? new Box(...ring.region) : null;
      if (!bounds) return null;
      const a = editor.pageToViewport({ x: bounds.x, y: bounds.y });
      const b = editor.pageToViewport({ x: bounds.x + bounds.w, y: bounds.y + bounds.h });
      return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
    },
    [editor, ring],
  );
  useEffect(() => {
    if (!ring) return;
    const timer = setTimeout(() => ringed.get() === ring && ringed.set(null), RING_MS);
    return () => clearTimeout(timer);
  }, [ring]);
  if (!ring || !box) return null;
  return <div key={ring.at} className="invitation-ring" style={box} aria-hidden="true" />;
}

export function InvitationDialog({ editor }: { editor: Editor }) {
  const waiting = useValue(
    "waiting invitations",
    () => {
      if (!board.get()) return [];
      const here = answeredHere.get();
      const pending: Invitation[] = [];
      for (const invitation of invitations.get()) if (invitation.status === "pending" && !here.includes(invitation.id)) pending.push(invitation);
      return pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    },
    [],
  );
  const current = waiting[0] ?? null;
  const followButton = useRef<HTMLButtonElement>(null);
  const answer = (choice: "followed" | "declined") => {
    if (!current) return;
    void answerInvitation(current.id, choice).catch(() => undefined);
    if (choice === "followed") follow(editor, current);
  };
  useEffect(() => {
    if (!current) return;
    const before = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => followButton.current?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      answer("declined");
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (before && document.contains(before) && before !== document.body) before.focus();
    };
  }, [current?.id]);
  if (!current) return null;
  const where = targetWords(current);
  const keepFocusIn = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button, a[href]")];
    if (!stops.length) return;
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    if (event.shiftKey && document.activeElement === first) (event.preventDefault(), last.focus());
    else if (!event.shiftKey && document.activeElement === last) (event.preventDefault(), first.focus());
  };
  return (
    <div className="invitation-backdrop" onPointerDown={(e) => e.target === e.currentTarget && answer("declined")}>
      <div key={current.id} className="invitation pane" role="alertdialog" aria-modal="true" aria-labelledby="invitation-from" aria-describedby="invitation-message" onKeyDown={keepFocusIn}>
        <div className="invitation-head">
          <span className="invitation-mark" aria-hidden="true">
            {current.from.trim().charAt(0).toUpperCase() || "A"}
          </span>
          <span id="invitation-from" className="invitation-from">
            {current.from} invites you to look
          </span>
          {waiting.length > 1 ? (
            <span className="invitation-count" aria-label={`invitation 1 of ${waiting.length}`}>
              1 of {waiting.length}
            </span>
          ) : null}
        </div>
        <div id="invitation-message" className="invitation-message">
          <MarkdownView text={current.text} onFollow={() => undefined} onPlace={null} />
        </div>
        <div className="invitation-target">
          <LocateFixed size={14} strokeWidth={1.75} aria-hidden="true" />
          <span className="invitation-target-words">
            {where.map((word, i) => (
              <span key={i} className={i === 0 ? "invitation-page" : "invitation-card"}>
                {word}
              </span>
            ))}
          </span>
        </div>
        <div className="invitation-actions">
          <button type="button" className="invitation-button quiet" onClick={() => answer("declined")}>
            Not now
          </button>
          <button ref={followButton} type="button" className="invitation-button primary" onClick={() => answer("followed")}>
            <span>Follow</span>
            <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
