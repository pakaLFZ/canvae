/**
 * Whether an agent has answered a comment the user has not opened since. Remembered per browser and board: the time of the
 * last answer read of each comment, and the time this began to be kept, before which every answer counts as read.
 */
import { useEffect } from "react";
import { atom } from "@tldraw/state";
import { useValue } from "@tldraw/state-react";
import { comments, openComment, READ_ONLY, TOKEN, type BoardComment } from "./model";

const KEY = `canvae.read.${TOKEN}`;

interface Read {
  since: string;
  answers: Record<string, string>;
}

function stored(): Read {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Read | null;
    if (kept) return kept;
    const first = { since: new Date().toISOString(), answers: {} };
    localStorage.setItem(KEY, JSON.stringify(first));
    return first;
  } catch {
    return { since: new Date().toISOString(), answers: {} };
  }
}

const read = atom<Read>("read answers", stored());

const lastAnswer = (comment: BoardComment) => comment.thread.filter((message) => message.author !== "user").at(-1)?.at;

function unread(comment: BoardComment): boolean {
  const { since, answers } = read.get();
  const at = lastAnswer(comment);
  return comment.status !== "resolved" && !!at && at > (answers[comment.id] ?? since);
}

export const hasNews = () => !READ_ONLY && comments.get().some(unread);

/** An opened comment is read, and so is an answer that comes while it is open. */
export function useReading(): void {
  const opened = useValue("answer being read", () => {
    const comment = comments.get().find((each) => each.id === openComment.get());
    return comment && unread(comment) ? `${comment.id} ${lastAnswer(comment)}` : null;
  }, []);
  useEffect(() => {
    if (!opened) return;
    const [id, at] = opened.split(" ") as [string, string];
    const next = { ...read.get(), answers: { ...read.get().answers, [id]: at } };
    read.set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* A browser that keeps nothing shows the dot again after a reload. */
    }
  }, [opened]);
}
