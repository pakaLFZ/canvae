/**
 * Region comments, after folio's (`folio/packages/core/src/comments.ts`): a region on a page, the cards it covers,
 * a thread, and whose turn it is. Only the user resolves; an agent's reply marks the comment answered.
 */
import type { Region } from "./board.js";

export const USER = "user";

/** open: the agent's turn (the Queue); answered: the user's turn; held: parked by the user, agents leave it; resolved: done. */
export type CommentStatus = "open" | "answered" | "held" | "resolved";

export interface CommentMessage {
  author: string;
  at: string;
  text: string;
  /** The region's screenshot when this message was written (the whole view for a comment on the whole page), a file in the comment's folder. */
  shot?: string;
  /** The picture of the user's whole window when this message was written (the region outlined), a file in the comment's folder. */
  view?: string;
  /** Who made the pictures: "browser", the user's own view captured in their browser at the moment of sending, or "server", the board rendered again headless. */
  capture?: "browser" | "server";
  /** Why the browser's own capture was not used, when it was expected and failed. */
  captureNote?: string;
  /** Where things stood in the user's browser when the message was sent: only a message sent from the board carries it. */
  where?: Where;
}

/** Measured in the user's browser at the moment of sending (web/src/commentView.ts, web/src/commentPlaces.ts); the server keeps it as sent. */
export interface Where {
  camera: { x: number; y: number; z: number };
  viewport: { width: number; height: number };
  devicePixelRatio: number;
  canvas: [number, number, number, number];
  page: string;
  regionPx: [number, number, number, number] | null;
  cards: unknown[];
}

/** A `where` as the browser sent it, or null when it is missing or not one. */
export function whereOf(value: unknown): Where | null {
  const where = value as Where | null;
  if (!where || typeof where !== "object" || !where.camera || !where.viewport || !Array.isArray(where.canvas) || !Array.isArray(where.cards)) return null;
  const numbers = [where.camera.x, where.camera.y, where.camera.z, where.viewport.width, where.viewport.height, where.devicePixelRatio, ...where.canvas];
  return numbers.every((n) => typeof n === "number" && Number.isFinite(n)) && where.camera.z > 0 ? where : null;
}

export interface BoardComment {
  id: string;
  page: string;
  /** The box the comment was drawn on, in page coordinates; null for a comment on the whole page. */
  region: Region | null;
  cards: string[];
  thread: CommentMessage[];
  status: CommentStatus;
  /** Queue order, lower first; set by dragging on the board. Missing means the creation time in ms. */
  rank?: number;
  createdAt: string;
  updatedAt: string;
}

/** The status a comment takes after a message from `author`: the user's message reopens it, anyone else's answers it. */
export function statusAfter(author: string): CommentStatus {
  return author === USER ? "open" : "answered";
}

export const rankOf = (comment: BoardComment) => comment.rank ?? Date.parse(comment.createdAt);

/** Comments in the order agents work them: the Queue by rank, top first. */
export function queueOrder(comments: BoardComment[]): BoardComment[] {
  const open: BoardComment[] = [];
  for (const comment of comments) if (comment.status === "open") open.push(comment);
  return open.sort((a, b) => rankOf(a) - rankOf(b));
}

/** What the user last wrote in the thread, with everything they wrote since an agent answered as one text. */
export function lastAsked(comment: BoardComment): CommentMessage {
  let asked: CommentMessage | null = null;
  let answered = false;
  for (const message of comment.thread) {
    if (message.author === USER) asked = { ...message, text: asked && !answered ? `${asked.text}\n\n${message.text}` : message.text };
    answered = message.author !== USER;
  }
  return asked ?? comment.thread[comment.thread.length - 1]!;
}

/** A new comment id, sortable by creation time. */
export function commentId(now: Date, random: number): string {
  const stamp = now.toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  return `c${stamp}-${Math.floor(random * 0xffff).toString(16).padStart(4, "0")}`;
}
