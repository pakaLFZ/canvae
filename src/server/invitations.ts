/**
 * Invitations on disk, one file each, `.canvae/invitations/<id>.json`, so a pending one survives a server restart and
 * is shown when the board is next opened.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Refused, type Region } from "../core/board.js";
import { ANSWERS, DEFAULT_INVITER, invitationId, type Invitation, type InvitationAnswer } from "../core/invitations.js";
import type { BoardStore } from "./store.js";
import { writeAtomic } from "./store.js";
import { stateDir } from "../core/names.js";

const INVITE = 'canvae invite --text "<message>" [--page P] [--card C | --region X,Y,W,H]';

export class InvitationStore {
  private invitations = new Map<string, Invitation>();

  constructor(private readonly store: BoardStore) {
    const dir = this.dir();
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(".json")) continue;
      const invitation = JSON.parse(readFileSync(join(dir, name), "utf8")) as Invitation;
      this.invitations.set(invitation.id, invitation);
    }
  }

  private dir(): string {
    return join(stateDir(this.store.root), "invitations");
  }

  private save(invitation: Invitation): void {
    mkdirSync(this.dir(), { recursive: true });
    writeAtomic(join(this.dir(), `${invitation.id}.json`), `${JSON.stringify(invitation, null, 2)}\n`);
    this.invitations.set(invitation.id, invitation);
  }

  list(): Invitation[] {
    return [...this.invitations.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  get(id: string): Invitation {
    const invitation = this.invitations.get(id);
    if (!invitation) throw new Refused(`no invitation ${id}`, "canvae invitations  # every invitation with its id");
    return invitation;
  }

  add(page: string, card: string | null, region: Region | null, text: string, from: string | null): Invitation {
    if (!text.trim()) throw new Refused("an invitation needs a message", INVITE);
    this.store.page(page);
    if (card !== null && region !== null) throw new Refused("an invitation goes to a card or to a region, not both", INVITE);
    if (card !== null) this.store.card(page, card);
    if (region !== null && (!Array.isArray(region) || region.length !== 4 || region.some((v) => typeof v !== "number" || !Number.isFinite(v)) || region[2] <= 0 || region[3] <= 0))
      throw new Refused(`a region is x,y,w,h with positive w and h; got ${JSON.stringify(region)}`, "--region 0,0,400,300");
    const now = new Date();
    const invitation: Invitation = {
      id: invitationId(now, Math.random()),
      from: from?.trim() || DEFAULT_INVITER,
      text,
      page,
      card,
      region,
      status: "pending",
      createdAt: now.toISOString(),
    };
    this.save(invitation);
    return invitation;
  }

  /** The user's answer. The first answer settles it; a later one (another tab, a second click) returns it unchanged. */
  answer(id: string, answer: string): { invitation: Invitation; changed: boolean } {
    const invitation = this.get(id);
    if (!ANSWERS.includes(answer as InvitationAnswer)) throw new Refused(`no answer ${answer}`, `answer is ${ANSWERS.join(" or ")}`);
    if (invitation.status !== "pending") return { invitation, changed: false };
    invitation.status = answer as InvitationAnswer;
    invitation.answeredAt = new Date().toISOString();
    this.save(invitation);
    return { invitation, changed: true };
  }
}
