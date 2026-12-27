/** The agent guide of skill/SKILL.md, the one text behind `canvae skill`, `canvae manual` and an installed skill: the part before its first `## <topic>: <title>` heading is the start, and each such heading begins a topic. */
import { readFileSync } from "node:fs";
import { Refused } from "../core/board.js";
import { shipped } from "../core/names.js";

export const MANUAL = shipped("skill", "SKILL.md");
export const SKILL_FIRST = 'Agents: run "canvae skill" first';
export const COMMENTS_GUIDE = "Guide: canvae skill comments\n";

/** What `canvae skill [topic | all]` prints. */
export function skillText(asked = ""): string {
  const text = readFileSync(MANUAL, "utf8").replaceAll("\r\n", "\n").replace(/^---\n[\s\S]*?\n---\n+/, "");
  if (asked === "all") return text;
  const parts = text.split(/^(?=## [a-z-]+: )/m);
  if (!asked) return `${parts[0]!.trimEnd()}\n`;
  const topics: string[] = [];
  for (const part of parts.slice(1)) {
    const name = part.slice(3, part.indexOf(":"));
    if (name === asked) return `${part.trimEnd()}\n`;
    topics.push(name);
  }
  throw new Refused(`the skill has no topic ${asked}; its topics: ${topics.join(", ")}`, "canvae skill  # the start, with what each topic holds");
}

const TOPIC_OF: Record<string, string> = {
  apply: "plan",
  page: "plan",
  folder: "plan",
  card: "cards",
  text: "cards",
  code: "cards",
  embed: "cards",
  button: "cards",
  paper: "cards",
  section: "grid",
  space: "grid",
  stack: "grid",
  arrange: "grid",
  arrow: "grid",
  group: "grid",
  thread: "grid",
  var: "variables",
  control: "variables",
  refs: "citations",
  comment: "comments",
  comments: "comments",
  invite: "invitations",
  board: "workspaces",
  project: "workspaces",
};

/** The topic that explains a refusal of `canvae <verb>`, if one does. */
export function topicOfRefusal(verb: string | undefined, refused: Refused): string | undefined {
  if (/would overlap|closer than/.test(refused.message)) return "grid";
  if (/--table-style|--column-widths/.test(refused.fix)) return "tables";
  return TOPIC_OF[verb ?? ""];
}
