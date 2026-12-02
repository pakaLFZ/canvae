/**
 * Invitations: an agent asks the user to look at something on the board, a page, a card on it or a region of it, with
 * a message. Every open view of the board shows it as a dialog; the user follows it (the view goes there) or declines
 * it, and the answer goes back to the agent. One answer settles it: the first view to answer wins.
 */
import type { Region } from "./board.js";

export type InvitationAnswer = "followed" | "declined";
export type InvitationStatus = "pending" | InvitationAnswer;

export const ANSWERS: InvitationAnswer[] = ["followed", "declined"];

/** Who invites when the agent gives no name. */
export const DEFAULT_INVITER = "Claude";

export interface Invitation {
  id: string;
  /** Who invites: the agent, or the session name it gave. */
  from: string;
  /** Markdown, with $math$, rendered as a text card renders it. */
  text: string;
  page: string;
  /** A card on the page, or null. */
  card: string | null;
  /** A box on the page in page coordinates, or null; never set together with a card. */
  region: Region | null;
  status: InvitationStatus;
  createdAt: string;
  answeredAt?: string;
}

/** A new invitation id, sortable by creation time. */
export function invitationId(now: Date, random: number): string {
  const stamp = now.toISOString().replace(/[-:T.Z]/g, "").slice(0, 17);
  return `i${stamp}-${Math.floor(random * 0xffff).toString(16).padStart(4, "0")}`;
}

/** Pending invitations in the order the user sees them: oldest first, the newest last. */
export function pendingOrder(invitations: Invitation[]): Invitation[] {
  const pending: Invitation[] = [];
  for (const invitation of invitations) if (invitation.status === "pending") pending.push(invitation);
  return pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
