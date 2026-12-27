/** `canvae skill`: the agent guide the command prints, checked against skill/SKILL.md. Run with `bun test/skill.ts`; one line per check, exit 1 on any failure. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "canvae-skill-"));
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}\n`);
};
const canvae = (...args: string[]) => spawnSync(process.execPath, [join(root, "src/cli/main.ts"), ...args], { encoding: "utf8", cwd: dir });

const source = readFileSync(join(root, "skill", "SKILL.md"), "utf8");
const start = canvae("skill").stdout;
const all = canvae("skill", "all").stdout;
const topics = [...source.matchAll(/^## ([a-z-]+): /gm)].map((found) => found[1]!);
const listed = [...start.matchAll(/^\| `([a-z-]+)` \|/gm)].map((found) => found[1]!);

check("canvae skill prints at most 8 KB", start.startsWith("# Building a canvae board") && Buffer.byteLength(start) <= 8192, Buffer.byteLength(start));
check("it lists every topic, in the file's order", topics.length > 10 && listed.join() === topics.join(), { listed, topics });
const wrong = topics.filter((topic) => { const text = canvae("skill", topic).stdout; return !text.startsWith(`## ${topic}: `) || text.length < 300 || !all.includes(text.trimEnd()); });
check("every topic prints in full", wrong.length === 0, wrong);
check("the start and the topics are all of it", start.length + topics.reduce((sum, topic) => sum + canvae("skill", topic).stdout.length + 1, 0) === all.length);
const named = [...source.matchAll(/`canvae skill ([a-z-]+)`/g)].map((found) => found[1]!).filter((name) => name !== "all" && !topics.includes(name));
check("every topic the text points to exists", named.length === 0, named);

const COMMANDS = ["serve", "open", "home", "new", "boards", "project create", "board move", "board archive", "board set --look paper", "board set --figure-numbers", "outline", "show", "search", "apply", "wait", "refresh --stale", "settle", "check", "trace", "shot", "space --at", "migrate-grid", "page rm", "page move", "page add", "folder add", "stack set", "stack rm", "arrange", "section add", "arrow add", "arrow rm", "thread add", "group add", "group rm", "group move", "card add", "card set", "card rm", "card restore", "card copy", "card run", "trash", "text set", "text add", "var add", "var set", "control add", "refs", "watch", "comments --open", "comment reply", "comment add", "invite", "invitations", "drawing --page", "drawing clear", "link", "open --read-only"];
const words = all.replace(/\s+/g, " ");
const lost = COMMANDS.filter((command) => !words.includes(`canvae ${command}`));
check("canvae skill all holds every command of the manual", lost.length === 0, lost);

const unknown = canvae("skill", "nope");
check("an unknown topic is refused with the list", unknown.status === 2 && topics.every((topic) => unknown.stderr.includes(topic)), unknown.stderr);
check("canvae --help names it in its first lines", canvae("--help").stdout.split("\n").slice(0, 3).includes('Agents: run "canvae skill" first'));
canvae("skill", "install", "--dir", dir);
check("an installed skill and canvae manual are the same file", readFileSync(join(dir, "canvae", "SKILL.md"), "utf8") === source && canvae("manual").stdout === source);
check("the page's skill.md is the same file: cp skill/SKILL.md site/skill.md", readFileSync(join(root, "site", "skill.md"), "utf8") === source);

rmSync(dir, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
