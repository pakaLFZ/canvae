/**
 * The `canvae` command. Every verb that changes a board goes through the board's running server, so the browser
 * sees the change at once and two writers never race on the files.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { Refused, tableStyle } from "../core/board.js";
import { lastAsked, USER, type BoardComment, type CommentMessage } from "../core/comments.js";
import { parseLink } from "../core/refs.js";
import { initWorkspace, workspaceOf, WorkspaceServer } from "../server/workspace.js";
import { BoardStore, writeAtomic } from "../server/store.js";
import type { RunsView } from "../server/runs.js";
import { waitForRuns } from "./runs.js";
import { openOnDevice } from "./vscode.js";
import { findWorkspace, older, startedWith } from "./workspaces.js";
import canvae from "../../package.json" with { type: "json" };
import { COMMENTS_GUIDE, MANUAL, SKILL_FIRST, skillText, topicOfRefusal } from "./skill.js";
import { homedir, hostname } from "node:os";
import { COMPILED, setting, stateDir, workspaceFile } from "../core/names.js";

const HELP = `canvae: a canvas of live cards driven by page variables
${SKILL_FIRST}

  canvae                                       the same as canvae home; canvae --help prints this
  canvae home [dir]                            serve the default workspace (\$CANVAE_HOME, else ~/canvae-boards) and open its home page
  canvae init [dir] [--title NAME]             make a workspace: a folder of boards, sorted into projects
  canvae new --title <title> [--into PROJECT]  a new board in the workspace (its server running), on the page grid
  canvae new <dir> --title <title>             a new board in a folder of your choosing
  canvae serve [dir] [--port N] [--open]       start the server (port 4321 when free) of the workspace (or the lone board) holding dir
  canvae serve [dir] --find --take-over        what the desktop app runs: serve the workspace that has boards (dir if it has some, else the one
                                               found in the home folder), in the place of an older canvae that serves it
  canvae open [dir] [--read-only]              open a board, or the workspace's home page, on your device through VS Code or your ssh session;
                                               --read-only opens the board's read-only address instead
  canvae link [dir]                            the board's read-only address: it shows the board and changes nothing,
                                               served on the address your ssh came in on; it lasts until the server stops
  canvae stop [dir] [--pid N]                  stop that server; --pid: only if it is still that process
  canvae boards                                every board of the workspace: token, title, project, archived
  canvae project create <name> | list          projects: folders that hold boards
  canvae board move --into <project> | --out   move this board into a project or out of every project
  canvae board archive | unarchive             hide the board from the home page, or show it again
  canvae board set --title <title>
  canvae board set --look paper|cards          paper: no card border, background or title bar, a white page, titles as captions
  canvae board set --figure-numbers | --no-figure-numbers   captions of figure cards read "Fig. 1. <title>"; a figure keeps its number
  canvae show                                  the board as JSON: pages, variables, cards and their state

  canvae page add <id> --title <title> [--into <folder>]
  canvae page set <id> --title <title>
  canvae page rm <id>                          take the page off the board (its folder goes to .canvae/trash/)
  canvae page move <id> --before <id> | --last put a page before another page or a folder, or last (a plan's page order also sets it);
                                               before a page in a folder puts it in that folder
  canvae page move <id> --into <folder> [--before <page>]   into a folder of the rail, before one of its pages or last
  canvae page move <id> --out [--before <id>]  out of its folder, onto the rail's top level, before a page or folder or last
  canvae folder add <id> --title <title> [--before <page or folder>]   a folder of pages in the rail (one level: no folder in a folder)
  canvae folder set <id> --title <title>
  canvae folder move <id> --before <page or folder> | --last
  canvae folder rm <id>                        take the folder off the rail; its pages stay where it stood
  canvae var add <name> --number MIN,MAX[,STEP] --value V [--page P] [--x X --y Y --w W --h H | --no-control]
  canvae var add <name> --choice A,B,C --value V [--page P] [...]
  canvae var add <name> --multi A,B,C --value A,C [--page P] [...]   any number of the options (--value "" for none)
                                               a variable and its control (slider, segmented control, toggles or select)
                                               as a card on the canvas; without --x/--y the control goes below the page's
                                               cards. On a name the page already has, var add declares it anew (another
                                               type, options or range: a choice becomes a multi), keeps its control cards
                                               and reruns the cards that depend on it
  canvae control add <id> --var <name> --x X --y Y --w W --h H [--page P]   another control for a variable
  canvae var set <name> <value> [--page P]     a multi takes its chosen options joined by commas: var set bands A,C (or "")
  canvae card add <id> --script <file.py> | --html <file.html> [placing] [--w W] [--h H] [--title T] [--depends a,b] [--bind c] [--timeout S]
                 [--collapsed] [--fixed] [--trigger] [--cover IMAGE] [--clear] [--link TARGET] [--page P]
                                               a card takes the height of its output (HTML, table, image) and the cards
                                               below it move to keep their gaps; --fixed keeps --h; --collapsed shows the
                                               title alone and opens the output over the cards around it on a click.
                                               An HTML card shows its cover while it is not live: --cover IMAGE (or the
                                               script's "cover"), else the server's picture of it; --trigger keeps the
                                               cover until the card is clicked, and only then loads the live card (its
                                               close button brings the cover back); --clear gives an HTML card no fill, so
                                               what is behind it shows where its page, cover and poster are transparent
                                               (the default in the paper look; --no-clear keeps the paper fill there)
  canvae card set <id> [any card add option, --no-collapsed, --no-fixed, --no-trigger, --no-clear, --cover none] [--page P]
                 [--table-style JSON | --no-table-style] [--column-widths 120,auto,80 | --no-column-widths]
                                               a table's style laid over its script's: border rows|grid|outer|header|none,
                                               stripes, density compact|normal|roomy, align [left|right|center per column],
                                               font mono|sans, header muted|bold|hidden; '{}' clears it. Column widths
                                               in px (auto: automatic) win over the script's and the user's drags set them
  canvae text add <id> --text <markdown> | --file notes.md [placing] [--w W] [--link TARGET] [--page P]
                                               a text block in Markdown: lists, headings, tables, code, $math$,
                                               citations in any form ([@doi:..], bare DOIs, arXiv:, pmid:, [@pb:..])
  canvae text set <id> --text <markdown> [--page P]
  canvae code add <id> --file <path> | --text <code> [--lang L] [placing] [--w W] [--title T] [--page P]
                                               a code block: the file (followed: it changes when the file does) or the
                                               text, highlighted; the language comes from the file's extension or --lang
  canvae code set <id> [any code add option] [--page P]
  canvae embed add <id> --url <address> | --file <path> [placing] [--w W] [--h H] [--title T] [--page P]
                                               a PDF, a YouTube video or any page in a frame, with no script
  canvae embed set <id> [any embed add option] [--page P]
  canvae button add <id> --label <words> --link TARGET [placing] [--w W --h H] [--page P]
                                               a button that goes to its link in one click
  canvae button set <id> [any button add option] [--page P]
  canvae paper add <id> --cite <DOI | arXiv:.. | pmid:.. | isbn:.. | pb:<paperbank id> | BibTeX key> [--collapsed]
  canvae section add <id> --title T --x X --y Y --w W --h H   a titled region behind cards; moving it moves them
                                               its group number stands in front of its title and stays with it wherever it moves
  canvae section add <id> --title T --in <section> [--x X --y Y --w W --h H]   a section nested in another: it must lie wholly
                                               inside it; without a box it takes the outer's width, below the outer's cards
                                               (a section whose box lies wholly inside another's is nested, however it was made);
                                               nested sections number within their parent (2.1, 2.2), move with it, and a card
                                               that grows pushes only the cards of its innermost section, which grows its parent
  canvae section set <id> [--x --y --w --h | --span N]   a section's width is any whole number of columns (--span 22 is 2616
                                               wide), not only the standard spans
  canvae section add|set <id> [--fill none|tint|COLOUR] [--border none|line|COLOUR] [--border-width N]
                                               a section's look over its level's: a top-level section is a
                                               faint ground with no line, one inside it a frame with no fill
                                               and an ink line, one deeper a grey frame; --fill none shows what
                                               is behind, tint is the ground's tint; --border COLOUR draws the
                                               line in that colour (#000 is black), line is the grey hairline,
                                               none takes it away; --border-width N in px (default 1); corners
                                               stay 2 px. On a board with a grid the frame is drawn 8 outside
                                               the box (8 more per level of sections it holds): place cards at
                                               the box's edges; a frame keeps 8 from other frames and cards
                                               outside it (refused, and check's section-margin, with the
                                               canvae space command that makes room)
  canvae card copy <id>[,<id>...] [--page P] [--to-page Q] [--to-board TOKEN] [--as <new id>] [placing]
                                               a full copy of any cards (script, text, code, embed, button, paper, control,
                                               section with every card inside it): each card's folder copied whole and every
                                               field kept, under the id <id>_copy (_copy2, ...) or --as for the first card;
                                               the arrows between copied cards, the groups wholly copied and the strokes
                                               drawn inside a copied card come along; variables the target page lacks are
                                               declared as on the original's. Placing moves the copy's top-left corner
                                               (--x X --y Y, --below, --right-of; without any, below every card); the cards
                                               keep their places inside it. A copied script is told its original's id as
                                               "card" (and its own as "copy"), so it runs as the original does
  canvae card rm <id> [--page P]               any card; it goes to the trash
  canvae card restore <id> [--page P]          bring the last trashed card of that id back
  canvae trash | trash restore <name>          what is in the trash, and bring one back
  canvae card run <id> [--page P]              run again, ignoring the cache
  canvae refresh --stale [--page P] [--wait [--timeout S]]   run again only the cards whose inputs ("inputs" in their output) changed
                                               since they ran, the cards canvae check calls stale
  canvae wait [--page P] [--timeout S] [--json]   return once no card's script is queued or running, and name the failed cards;
                                               exit 1 if any failed, 3 if S seconds passed first
  Placing: --below <card> | --right-of <card> | --stack <name> [--gap G] | --x X --y Y; without any, below every card.
  --step N gives a reading order (the arrow keys walk it); --html <file.html> makes a static card that follows its file.

  canvae apply plan.json [--prune] [--wait [--timeout S]]   make or change pages, variables, stacks, cards and arrows in one
                                               call; with --wait, then wait as canvae wait does
  canvae outline                               one line per card: id, kind, box, stack, step, link, state
  canvae trace [--json]                        each script card's script and inputs with their sha256, and the inputs
                                               changed since it ran (a script lists its inputs as "inputs": [paths])
  canvae space --at <card> --right N | --down N   make room: move every card and section right of the card whose rows meet
                                               its rows N columns right, or below it whose columns meet its columns N rows
                                               down; --at col:N (a column line) or row:N (a row line) moves everything past
                                               the line; a moved section takes its cards; nothing else moves
  canvae migrate-grid                          put the board on the grid: every card snapped, a card that would land on
                                               another left where it is and reported; nothing else changes
  canvae check [--json]                        overlaps, cut-off content, pages past the screen, broken links, failed or stale cards, missing files,
                                               unresolved citations and covers under twice the card's width, each with its fix; exit 1 if any
  canvae shot [--page P] [--card C]            a PNG of the page or one card, as the browser shows it
  canvae settle [--page P]                     load each page (or one) headless so every card takes the height of its
                                               content; run it after building a board without a browser open, then check
  canvae stack set <name> <a,b,c> [--gap G] | stack rm <name>   a column of cards, kept in line as they grow
  canvae arrange <a,b,c> [--columns N]         deal cards into N columns, each card into the shortest
  canvae arrow add <from> <to> [--title label] | arrow rm <id>
  canvae group add <id> <a,b,c> [--title T]    cards (and groups) that select and move together, as grouped objects in a slide
                                               editor; a member that names a group nests it: group add outer inner,c
  canvae group rm <id>                         ungroup one level: the group goes, its cards and inner groups go to the group
                                               that held it (or stand alone)
  canvae group move <id> --x X --y Y           every member moves by the same offset, the group's top-left corner landing on X, Y
  canvae group add <id> <a,b,c> --thread T [--after ITEM]   put the new group in thread T, after that group or card (else last)
  canvae group move <id> --thread T [--after ITEM]          move a group to another thread, or within its thread
  canvae card set <id> --thread T [--after ITEM]            put a card in no group into thread T (a group of one)
  canvae thread add <id> --title T [--after THREAD | --first]   a thread: a column (a topic or subtopic) of groups, laid out top to bottom
  canvae thread set <id> --title T | thread rm <id> | thread move <id> --after THREAD | --first
  canvae drawing [--page P]                    the strokes the user drew on the page (pen, line, arrow, rect, ellipse, older ones
                                               highlighter; page coordinates), kept in the page's drawings.json
  canvae drawing clear [--page P]              take every stroke off the page
  canvae search "<words>"                      cards of every board of the workspace by their words
  canvae refs [--format bibtex|ris]            every citation on the board, as BibTeX or RIS

  Grid: every board has "grid" in board.json (migrate-grid puts an older one on it): 12 columns of 96, gutters 24, margins 12 (1440 wide) and an 8-unit row.
  An agent's box (card add/set, apply) snaps to it, its width to a standard span (3, 4, 6, 8 or 12 columns: 336, 456,
  696, 936, 1416), and is refused if it would overlap a card; the refusal names the nearest free cell and the
  canvae space command that makes room. The user's drags snap and may overlap; such cards are marked user-placed and
  check lists their overlaps without counting them. A card that grows pushes only the cards of its own section or
  stack; with no room below, it stays and check reports it cut off with the space command that frees it.

  A link (--link, on any card) is https://..., <page>, <page>/<card>, <board token>, <board token>/<page> or
  <board token>/<page>/<card>; the card shows a link icon beside its title that goes there.

  canvae comments [--open]                     every comment, or with --open the Queue: those waiting for an agent, top first
  canvae comment add [--region X,Y,W,H] --text <message> [--page P] [--as NAME]   no region: on the whole page
  canvae comment reply <id> --text <message> [--as NAME]
  canvae watch [--once] [--since TIME]         one JSON line per comment that waits for an agent, then per comment or reply the user writes, per comment
                                               they move to Queue or Held ("status"), and per invitation they answer; --once ends after the first
                                               of these; --since (the "at" of the last line) starts with what the user changed after it instead;
                                               exit 2 when the server stops
  canvae invite --text <message> [--page P] [--card C | --region X,Y,W,H] [--from NAME] [--wait [--timeout S]]
                                               invite the user to look: every open view of the board shows the message and offers
                                               Follow (the view goes to the page, card or region) or Not now; with --wait, block and
                                               print {"answer": "followed" | "declined" | "timeout"}
  canvae invite --to <token>/<page>[/<card>] --text <message>   the same, the target written as a link (another board by its token)
  canvae invitations [--pending]               every invitation with its answer, or only those waiting for the user

  canvae skill                                 the start of the agent guide and the list of its topics; read it before anything else
  canvae skill <topic> | all                   one topic in full, or everything
  canvae manual                                the whole guide as the skill file holds it
  canvae skill install [--claude|--agents|--dir DIR]   optional: the same guide as the skill \`canvae\` (default ~/.claude/skills/canvae)

Scripts run several at once: a quarter of the machine's cores, 4 to 12, for all boards of a server together. Set another number (1 to 64)
with $CANVAE_RUNS_AT_ONCE or "runsAtOnce" in canvae.json; "runsAtOnce" in a board.json lowers it for that board. Read when the server starts.

The board is --board <dir>, else $CANVAE_BOARD, else the nearest folder above the working directory holding board.json.
A card script reads {"variables", "page", "card", "out_dir", "board_dir"} on stdin (a copy also "copy": its own id, "card" being its original's; "variables" holds the values of the variables it depends on, a multi's as the list of its chosen options), writes files into out_dir and prints
one last stdout line: {"image": "<file>"}, {"html": "<file>"} or {"table": {"columns": [...], "rows": [[...]]}}.
`;

const OPTIONS = {
  board: { type: "string" },
  title: { type: "string" },
  port: { type: "string" },
  open: { type: "boolean" },
  "read-only": { type: "boolean" },
  foreground: { type: "boolean" },
  find: { type: "boolean" },
  "take-over": { type: "boolean" },
  pid: { type: "string" },
  page: { type: "string" },
  number: { type: "string" },
  choice: { type: "string" },
  multi: { type: "string" },
  value: { type: "string" },
  script: { type: "string" },
  x: { type: "string" },
  y: { type: "string" },
  w: { type: "string" },
  h: { type: "string" },
  depends: { type: "string" },
  bind: { type: "string" },
  timeout: { type: "string" },
  region: { type: "string" },
  text: { type: "string" },
  as: { type: "string" },
  once: { type: "boolean" },
  since: { type: "string" },
  var: { type: "string" },
  "no-control": { type: "boolean" },
  into: { type: "string" },
  out: { type: "boolean" },
  claude: { type: "boolean" },
  agents: { type: "boolean" },
  dir: { type: "string" },
  help: { type: "boolean" },
  link: { type: "string" },
  collapsed: { type: "boolean" },
  fixed: { type: "boolean" },
  label: { type: "string" },
  url: { type: "string" },
  file: { type: "string" },
  html: { type: "string" },
  below: { type: "string" },
  "right-of": { type: "string" },
  stack: { type: "string" },
  gap: { type: "string" },
  step: { type: "string" },
  cite: { type: "string" },
  columns: { type: "string" },
  prune: { type: "boolean" },
  before: { type: "string" },
  look: { type: "string" },
  "figure-numbers": { type: "boolean" },
  "no-figure-numbers": { type: "boolean" },
  "no-collapsed": { type: "boolean" },
  "no-fixed": { type: "boolean" },
  "no-trigger": { type: "boolean" },
  "no-clear": { type: "boolean" },
  last: { type: "boolean" },
  thread: { type: "string" },
  after: { type: "string" },
  first: { type: "boolean" },
  format: { type: "string" },
  card: { type: "string" },
  json: { type: "boolean" },
  at: { type: "string" },
  lang: { type: "string" },
  right: { type: "string" },
  down: { type: "string" },
  "table-style": { type: "string" },
  "no-table-style": { type: "boolean" },
  cover: { type: "string" },
  trigger: { type: "boolean" },
  clear: { type: "boolean" },
  fill: { type: "string" },
  border: { type: "string" },
  "border-width": { type: "string" },
  "column-widths": { type: "string" },
  "no-column-widths": { type: "boolean" },
  in: { type: "string" },
  span: { type: "string" },
  to: { type: "string" },
  "to-page": { type: "string" },
  "to-board": { type: "string" },
  from: { type: "string" },
  wait: { type: "boolean" },
  pending: { type: "boolean" },
  stale: { type: "boolean" },
} as const;

type Values = ReturnType<typeof parse>["values"];

/** `--x -90` reads as two flags to parseArgs; a negative number after a numeric option is that option's value. */
function joinNegatives(args: string[]): string[] {
  const joined: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const next = args[i + 1];
    if (["--x", "--y", "--w", "--h", "--region"].includes(args[i]!) && next !== undefined && /^-\d/.test(next)) {
      joined.push(`${args[i]}=${next}`);
      i += 1;
    } else joined.push(args[i]!);
  }
  return joined;
}

function parse(args: string[]) {
  return parseArgs({ args: joinNegatives(args), options: OPTIONS, allowPositionals: true, strict: true });
}

/** The board folder at or above `from`, or null. */
function boardAbove(from: string): string | null {
  let dir = from;
  while (true) {
    if (existsSync(join(dir, "board.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** The folder of the board whose token is `token`, asked of the server running for each of `places` (a workspace, or a board served alone), then of the home workspace's. */
async function boardOfToken(token: string, places: string[]): Promise<string> {
  const roots: string[] = [];
  for (const place of places) {
    const near = workspaceOf(place) ?? boardAbove(place);
    if (near && !roots.includes(near)) roots.push(near);
  }
  const home = resolve(setting("HOME") ?? join(homedir(), "canvae-boards"));
  if (existsSync(workspaceFile(home)) && !roots.includes(home)) roots.push(home);
  for (const root of roots) {
    if (!(await runningBase(root))) continue;
    const rows = (await workspaceCall(root, "GET", "/api/boards")) as { token: string; dir: string }[];
    const found = rows.find((row) => row.token === token);
    if (found) return found.dir;
  }
  throw new Refused(`no running workspace server holds a board with the token ${token}`, "canvae boards  # in the workspace, lists every board's token; or pass --board <dir>");
}

/** Where to look for the server that knows a board token: the working folder, a --board folder, $CANVAE_BOARD. */
function tokenPlaces(values: Values): string[] {
  const places = [process.cwd()];
  if (values.board && existsSync(resolve(values.board))) places.push(resolve(values.board));
  const boardSetting = setting("BOARD");
  if (boardSetting) places.push(resolve(boardSetting));
  return places;
}

function findBoard(values: Values, given?: string): string {
  const from = given ? resolve(given) : values.board ? resolve(values.board) : resolve(setting("BOARD") ?? process.cwd());
  const board = boardAbove(from);
  if (!board) throw new Refused(`no board at ${from}: no board.json there or above it`, "canvae new <dir> --title <title>, or pass --board <dir>");
  return board;
}

/** What a server serves for a folder: its workspace when it is in one, else the board it is in. */
function servedRoot(from: string): string {
  const workspace = workspaceOf(from);
  if (workspace) return workspace;
  const board = boardAbove(from);
  if (!board) throw new Refused(`${from} is in no workspace and no board`, `canvae init ${from}  # a workspace, or canvae new ${from} --title "<title>"`);
  return board;
}

function findRoot(values: Values, given?: string): string {
  return servedRoot(given ? resolve(given) : values.board ? resolve(values.board) : resolve(setting("BOARD") ?? process.cwd()));
}

/** The workspace of `new`, `boards`, `project` and `search`: the one named or stood in, and from any other folder the default one, so that an agent reaches the app's boards from wherever it works. `stop` never goes by this. */
function reachedRoot(values: Values, given?: string): string {
  if (given || values.board || setting("BOARD")) return findRoot(values, given);
  const here = process.cwd();
  const home = resolve(setting("HOME") ?? join(homedir(), "canvae-boards"));
  return workspaceOf(here) ?? boardAbove(here) ?? (existsSync(workspaceFile(home)) ? home : servedRoot(here));
}

/** The default workspace `canvae home` opens: $CANVAE_HOME, else ~/canvae-boards, made on first use. */
function homeWorkspace(given?: string): string {
  const root = given ? resolve(given) : resolve(setting("HOME") ?? join(homedir(), "canvae-boards"));
  const found = workspaceOf(root);
  if (found) return found;
  initWorkspace(root, "canvae");
  process.stdout.write(`made the workspace ${root}\n`);
  return root;
}

function serverFile(root: string): string {
  return join(stateDir(root), "server.json");
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function runningBase(root: string): Promise<string | null> {
  if (!existsSync(serverFile(root))) return null;
  const { port, pid } = JSON.parse(readFileSync(serverFile(root), "utf8")) as { port: number; pid: number };
  if (!alive(pid)) return null;
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(`${base}/api/workspace`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!res?.ok) return null;
  const served = ((await res.json()) as { root: string }).root;
  return existsSync(served) && realpathSync(served) === realpathSync(root) ? base : null;
}

async function base(root: string): Promise<string> {
  const found = await runningBase(root);
  if (!found) throw new Refused(`no canvae server is running for ${root}`, `canvae serve ${root}`);
  return found;
}

async function request(url: string, method: string, body?: unknown): Promise<unknown> {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const answer = (await res.json()) as { error?: string; fix?: string };
  if (!res.ok) throw new Refused(answer.error ?? `HTTP ${res.status}`, answer.fix ?? "canvae --help");
  return answer;
}

/** A call to the workspace server itself: boards, projects. */
async function workspaceCall(root: string, method: string, path: string, body?: unknown): Promise<unknown> {
  return request(`${await base(root)}${path}`, method, body);
}

/** The token of a board, read from its board.json; a board the server has not seen yet is mounted first. */
async function tokenOf(board: string): Promise<string> {
  const read = () => (JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token?: string }).token;
  if (!read()) await workspaceCall(servedRoot(board), "POST", "/api/rescan");
  const token = read();
  if (!token) throw new Refused(`${board} has no token and the server did not give it one`, `canvae serve ${servedRoot(board)}`);
  return token;
}

/** A call to one board's app, at `/<token>/api/...`. */
async function call(board: string, method: string, path: string, body?: unknown): Promise<unknown> {
  return request(`${await base(servedRoot(board))}/${await tokenOf(board)}${path}`, method, body);
}

function need<T>(value: T | undefined, what: string, fix: string): T {
  if (value === undefined) throw new Refused(`${what} is missing`, fix);
  return value;
}

function numberOf(raw: string | undefined, name: string): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Refused(`--${name} must be a number; got ${raw}`, `--${name} 0`);
  return value;
}

function listOf(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const items: string[] = [];
  for (const item of raw.split(",")) if (item.trim()) items.push(item.trim());
  return items;
}

async function pageOf(board: string, values: Values): Promise<string> {
  if (values.page) return values.page;
  const view = (await call(board, "GET", "/api/board")) as { pages: { id: string }[] };
  if (view.pages.length === 1) return view.pages[0]!.id;
  throw new Refused(`the board has ${view.pages.length} pages; say which`, `--page <one of ${view.pages.map((p) => p.id).join(", ") || "none: canvae page add <id> --title <title>"}>`);
}

function cardFields(values: Values): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const key of ["x", "y", "w", "h", "timeout"] as const) {
    const value = numberOf(values[key], key);
    if (value !== undefined) fields[key] = value;
  }
  if (values.title !== undefined) fields.title = values.title;
  if (values.link !== undefined) fields.link = values.link || null;
  if (values.below !== undefined) fields.below = values.below;
  if (values.in !== undefined) fields.in = values.in;
  const span = numberOf(values.span, "span");
  if (span !== undefined) fields.span = span;
  if (values["right-of"] !== undefined) fields.rightOf = values["right-of"];
  if (values.stack !== undefined) fields.stack = values.stack || null;
  const gap = numberOf(values.gap, "gap");
  if (gap !== undefined) fields.gap = gap;
  const step = numberOf(values.step, "step");
  if (step !== undefined) fields.step = step;
  if (values.cite !== undefined) fields.cite = values.cite;
  if (values.html !== undefined) {
    if (!existsSync(values.html)) throw new Refused(`no file ${values.html}`, "--html <path to an existing .html file>");
    fields.embed = resolve(values.html);
  }
  if (values.cover === "none") fields.cover = null;
  else if (values.cover !== undefined) {
    if (!existsSync(values.cover)) throw new Refused(`no file ${values.cover}`, "--cover <path to an existing .png, .jpg, .webp, .gif or .svg file> (or --cover none)");
    fields.cover = resolve(values.cover);
  }
  for (const name of ["collapsed", "fixed", "trigger", "clear"] as const) {
    if (values[name]) fields[name] = true;
    if (values[`no-${name}`]) fields[name] = false;
  }
  if (values.fill !== undefined) fields.fill = values.fill;
  if (values.border !== undefined) fields.border = values.border;
  const borderWidth = numberOf(values["border-width"], "border-width");
  if (borderWidth !== undefined) fields.borderWidth = borderWidth;
  if (values.label !== undefined) fields.button = values.label;
  if (values.url !== undefined && values.file !== undefined) throw new Refused("an embed is --url or --file, not both", "--url https://... or --file <path>");
  if (values.url !== undefined) fields.embed = values.url;
  if (values.file !== undefined) {
    if (!existsSync(values.file)) throw new Refused(`no file ${values.file}`, "--file <path to an existing file>");
    fields.embed = resolve(values.file);
  }
  const depends = listOf(values.depends);
  if (depends) fields.depends = depends;
  const bind = listOf(values.bind);
  if (bind) fields.bind = bind;
  if (values["table-style"] !== undefined) fields.tableStyle = tableStyleOf(values["table-style"]);
  if (values["no-table-style"]) fields.tableStyle = null;
  if (values["column-widths"] !== undefined) fields.columnWidths = columnWidthsOf(values["column-widths"]);
  if (values["no-column-widths"]) fields.columnWidths = null;
  if (values.script !== undefined) {
    if (!existsSync(values.script)) throw new Refused(`no script file ${values.script}`, "--script <path to an existing .py file>");
    fields.script = readFileSync(values.script, "utf8");
  }
  return fields;
}

const TABLE_STYLE_EXAMPLE = `--table-style '{"border": "grid", "stripes": true, "density": "compact", "align": ["left", "right"]}'`;

/** A table style from its JSON; an empty object clears the card's. */
function tableStyleOf(raw: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Refused(`--table-style is not JSON: ${raw}`, TABLE_STYLE_EXAMPLE);
  }
  const parsed = tableStyle.safeParse(value);
  if (!parsed.success) {
    const issues: string[] = [];
    for (const issue of parsed.error.issues) issues.push(issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message);
    throw new Refused(`--table-style: ${issues.join("; ")}`, `${TABLE_STYLE_EXAMPLE}  # keys: border, stripes, density, align, font, header`);
  }
  return Object.keys(parsed.data).length ? parsed.data : null;
}

/** Column widths from "120,auto,80": px, or auto for automatic; an empty list clears the card's. */
function columnWidthsOf(raw: string): (number | null)[] | null {
  const widths: (number | null)[] = [];
  for (const item of raw.split(",")) {
    const text = item.trim();
    if (text === "auto") widths.push(null);
    else if (Number(text) > 0) widths.push(Number(text));
    else if (text !== "" || raw.trim() !== "") throw new Refused(`--column-widths takes px or auto for each column; got ${JSON.stringify(text)}`, "--column-widths 120,auto,80");
  }
  return widths.length ? widths : null;
}

/** The highlighting language of a file, by its extension; plaintext when unknown. */
const LANGUAGES: Record<string, string> = {
  py: "python",
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  mjs: "javascript",
  sh: "bash",
  bash: "bash",
  pbs: "bash",
  json: "json",
  toml: "ini",
  ini: "ini",
  yaml: "yaml",
  yml: "yaml",
  md: "markdown",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  hpp: "cpp",
  f90: "fortran",
  f: "fortran",
  jl: "julia",
  r: "r",
  sql: "sql",
  html: "xml",
  xml: "xml",
  css: "css",
  rs: "rust",
  go: "go",
  tex: "latex",
};

function languageOf(path: string): string {
  const extension = basename(path).split(".").pop()?.toLowerCase() ?? "";
  return LANGUAGES[extension] ?? "plaintext";
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** The port a server takes when none is given, so an ssh config can forward it (`LocalForward 4321 127.0.0.1:4321`); a random one when taken. */
const DEFAULT_PORT = 4321;

async function serve(root: string, values: Values & { quiet?: boolean }, path = ""): Promise<string> {
  if (values.foreground) {
    const server = new WorkspaceServer(root);
    const asked = numberOf(values.port, "port");
    const port = asked !== undefined ? await server.listen(asked) : await server.listen(DEFAULT_PORT).catch(() => server.listen(0));
    mkdirSync(stateDir(root), { recursive: true });
    /* Two windows of the desktop app that start at once share the first one's server. */
    if (setting("SAY_PID") && (await runningBase(root))) process.exit(0);
    writeAtomic(serverFile(root), `${JSON.stringify({ port, pid: process.pid, started: new Date().toISOString() })}\n`);
    process.stdout.write(`canvae serving ${root} on http://127.0.0.1:${port}/\n`);
    process.on("SIGTERM", () => void server.close().finally(() => process.exit(0)));
    return `http://127.0.0.1:${port}`;
  }
  let found = await runningBase(root);
  if (found && values["take-over"]) found = await takeOver(root, found, values);
  else if (found) process.stdout.write(`already serving ${root} on ${found}/\n`);
  if (!found) {
    new WorkspaceServer(root);
    mkdirSync(stateDir(root), { recursive: true });
    const log = openSync(join(stateDir(root), "server.log"), "a");
    const self = COMPILED ? [] : [fileURLToPath(import.meta.url)];
    const args = [...self, "serve", root, "--foreground", ...(values.port ? ["--port", values.port] : [])];
    const child = spawn(process.execPath, args, { detached: true, stdio: ["ignore", log, log], windowsHide: true });
    child.unref();
    if (setting("SAY_PID")) process.stdout.write(`canvae starting ${root} (pid ${child.pid})\n`);
    for (let i = 0; i < 100 && !found; i++) {
      await new Promise((r) => setTimeout(r, 200));
      found = await runningBase(root);
      if (!alive(child.pid!)) break;
    }
    if (!found) throw new Refused(`the server did not start; its log is ${join(stateDir(root), "server.log")}`, `canvae serve ${root} --foreground  # to see the error`);
    if ((JSON.parse(readFileSync(serverFile(root), "utf8")) as { pid: number }).pid !== child.pid) {
      if (alive(child.pid!)) process.kill(child.pid!, "SIGTERM");
      process.stdout.write(`already serving ${root} on ${found}/\n`);
    } else if (!values.quiet) process.stdout.write(`canvae serving ${root} on ${found}/ (pid ${child.pid}, log ${join(stateDir(root), "server.log")})\n`);
  }
  if (values.open) await openOnDevice(found, path);
  return found;
}

/** Tells the agents that wait on a server that another takes its place. */
const movingFile = (root: string) => join(stateDir(root), "moving");

/** Starts this canvae in the place of an older one that serves `root`, on the same port; when it does not start, the older one is started again. Returns the address. */
async function takeOver(root: string, found: string, values: Values): Promise<string> {
  const { version } = (await (await fetch(`${found}/api/workspace`)).json()) as { version?: string };
  if (!older(version ?? "", canvae.version)) {
    process.stdout.write(`already serving ${root} on ${found}/\n`);
    return found;
  }
  const { pid, port } = JSON.parse(readFileSync(serverFile(root), "utf8")) as { pid: number; port: number };
  const before = startedWith(pid);
  writeAtomic(movingFile(root), `${process.pid}\n`);
  try {
    await stop(root);
    try {
      const now = await serve(root, { ...values, port: String(port), "take-over": undefined, open: undefined, quiet: true });
      process.stdout.write(`${root} moved from canvae ${version || "without a version"} to ${canvae.version} on ${now}/\n`);
      return now;
    } catch (error) {
      if (!before) throw error;
      spawn(before[0]!, before.slice(1), { detached: true, stdio: "ignore", cwd: homedir() }).unref();
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const again = await runningBase(root);
        if (!again) continue;
        process.stderr.write(`canvae ${canvae.version} did not start, so the older one goes on: ${(error as Error).message}\n`);
        process.stdout.write(`already serving ${root} on ${again}/\n`);
        return again;
      }
      throw error;
    }
  } finally {
    rmSync(movingFile(root), { force: true });
  }
}

/** After an event stream has ended: whether another server takes the old one's place, once it answers. */
async function movedOn(board: string): Promise<boolean> {
  const root = servedRoot(board);
  for (let i = 0; i < 200 && existsSync(movingFile(root)); i++) await new Promise((r) => setTimeout(r, 200));
  return (await runningBase(root)) !== null;
}

async function stop(root: string, only?: number): Promise<void> {
  if (!existsSync(serverFile(root))) throw new Refused(`no server record for ${root}`, `canvae serve ${root}`);
  const { pid } = JSON.parse(readFileSync(serverFile(root), "utf8")) as { pid: number };
  if (only !== undefined && only !== pid) {
    process.stdout.write(`${root} has another server now (pid ${pid}); it goes on\n`);
    return;
  }
  if (!alive(pid)) {
    process.stdout.write(`the server (pid ${pid}) had already stopped\n`);
    return;
  }
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 150 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive(pid)) throw new Refused(`pid ${pid} is still running after SIGTERM`, `kill -9 ${pid}`);
  process.stdout.write(`stopped the server (pid ${pid})\n`);
}

/** The page `canvae open` shows for a folder: the board's `/<token>/` inside a board, the home page otherwise. */
async function pathFor(from: string): Promise<string> {
  const board = boardAbove(from);
  const workspace = workspaceOf(from);
  if (board && (!workspace || board.startsWith(workspace + "/"))) return `${await tokenOf(board)}/`;
  return "";
}

/** `pathFor` once the server runs, since a board's token may be written by the server on its first start. */
async function pathAfterStart(root: string, from: string): Promise<string> {
  const board = boardAbove(from);
  if (!board || (root !== board && !board.startsWith(root + "/"))) return "";
  const read = (JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token?: string }).token;
  if (read) return `${read}/`;
  new WorkspaceServer(root);
  return `${(JSON.parse(readFileSync(join(board, "board.json"), "utf8")) as { token: string }).token}/`;
}

/** The board's read-only path on its server, `<secret>/<token>/`. */
async function readOnlyPath(board: string): Promise<string> {
  const { secret } = (await workspaceCall(servedRoot(board), "GET", "/api/read-only")) as { secret: string };
  return `${secret}/${await tokenOf(board)}/`;
}

/** The address the user's ssh landed on (the third field of SSH_CONNECTION), after cavitas's reach; "" off ssh. */
function sshHost(): string {
  const fields = (process.env.SSH_CONNECTION ?? "").split(" ");
  return fields.length === 4 ? fields[2]! : "";
}

async function link(board: string): Promise<void> {
  const root = servedRoot(board);
  const path = await readOnlyPath(board);
  const port = new URL(await base(root)).port;
  const title = ((await call(board, "GET", "/api/board")) as { title: string }).title;
  const lines = [`the read-only address of "${title}": it shows the board and changes nothing, and it lasts until the server stops`];
  const host = sshHost();
  if (host) {
    const direct = (await workspaceCall(root, "POST", "/api/read-only/direct", { host })) as { host: string; port: number };
    lines.push(`  http://${direct.host}:${direct.port}/${path}`, "served on the address your ssh came in on; the address is the secret, so treat it as one. If nothing answers, forward the port:");
  } else lines.push("forward the port, then open the address:");
  lines.push(`  ssh -L ${port}:127.0.0.1:${port} ${hostname()}`, `  http://localhost:${port}/${path}`);
  process.stdout.write(`${lines.join("\n")}\n`);
}

type Invitation = { id: string; from: string; text: string; page: string; card: string | null; region: number[] | null; status: string; answeredAt?: string };

/** Every event the board's server sends, one at a time, until `opened` or `take` returns true; false when the stream ended first. */
async function events(board: string, take: (event: Record<string, any>) => boolean, signal?: AbortSignal, opened?: () => unknown): Promise<boolean> {
  const res = await fetch(`${await base(servedRoot(board))}/${await tokenOf(board)}/api/events`, { signal });
  if (!res.body) throw new Refused("the server sent no event stream", `canvae serve ${board}`);
  if ((await opened?.()) === true) return true;
  const decoder = new TextDecoder();
  const reader = res.body.getReader();
  const next = () => reader.read().catch(() => ({ done: true, value: undefined }));
  let buffer = "";
  for (let part = await next(); !part.done; part = await next()) {
    buffer += decoder.decode(part.value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
      if (frame.startsWith("data: ") && take(JSON.parse(frame.slice(6)))) return true;
    }
  }
  return false;
}

/** The line `watch` prints when the user answers an invitation. */
const answeredLine = (invitation: Invitation) => ({ invitation: invitation.id, answer: invitation.status, page: invitation.page, card: invitation.card, region: invitation.region, text: invitation.text, from: invitation.from, at: invitation.answeredAt ?? null });

function serverStopped(board: string): never {
  process.stderr.write(`canvae: the server has stopped; start it again with: canvae serve ${servedRoot(board)}\n`);
  process.exit(2);
}

async function invite(board: string, values: Values): Promise<void> {
  if (values.card !== undefined && values.region !== undefined) throw new Refused("an invitation goes to a card or to a region, not both", 'canvae invite --text "<message>" --card <id>');
  let region: (number | undefined)[] | null = null;
  if (values.region !== undefined) {
    region = [];
    for (const part of listOf(values.region)!) region.push(numberOf(part, "region"));
  }
  const timeout = numberOf(values.timeout, "timeout");
  if (timeout !== undefined && !values.wait) throw new Refused("--timeout is for --wait", 'canvae invite --text "<message>" --wait --timeout 600');
  const body = { page: await pageOf(board, values), card: values.card ?? null, region, text: need(values.text, "--text", 'canvae invite --text "<message>"'), from: values.from ?? null };
  if (!values.wait) return print(await call(board, "POST", "/api/invitations", body));
  const stop = new AbortController();
  let made: Invitation | null = null;
  let answer: string | null = null;
  let stopped = false;
  const settled = (invitation: Invitation) => invitation.status !== "pending" && (answer = invitation.status) !== null;
  const listening = new Promise<void>((opened, fail) => {
    const answered = async (): Promise<boolean> => {
      do {
        const taken = await events(board, (event) => event.type === "invitation" && !!made && event.invitation?.id === made.id && settled(event.invitation), stop.signal, opened);
        if (taken || stop.signal.aborted) return true;
        if (!(await movedOn(board))) return false;
      } while (!made || !settled((await call(board, "GET", `/api/invitations/${made.id}`)) as Invitation));
      return true;
    };
    answered().then((taken) => {
      stopped = !taken && !stop.signal.aborted;
      stop.abort();
    }, (error) => (stop.signal.aborted ? undefined : fail(error)));
  });
  await listening;
  made = (await call(board, "POST", "/api/invitations", body)) as Invitation;
  const timer = timeout !== undefined ? setTimeout(() => stop.abort(), timeout * 1000) : undefined;
  if (!settled((await call(board, "GET", `/api/invitations/${made.id}`)) as Invitation)) await new Promise<void>((done) => stop.signal.addEventListener("abort", () => done(), { once: true }));
  clearTimeout(timer);
  if (stopped) serverStopped(board);
  stop.abort();
  print({ invitation: made.id, answer: answer ?? "timeout" });
  process.exit(0);
}

/** Wait for the board's runs (or one page's) and leave their exit code. */
async function wait(board: string, values: Values): Promise<void> {
  const url = `${await base(servedRoot(board))}/${await tokenOf(board)}/api/runs${values.page ? `/${encodeURIComponent(values.page)}` : ""}`;
  const ask = async () => {
    try {
      return (await request(url, "GET")) as RunsView;
    } catch (error) {
      if (error instanceof Refused || !(await movedOn(board))) throw error;
      return (await request(url, "GET")) as RunsView;
    }
  };
  process.exitCode = await waitForRuns(ask, { timeout: numberOf(values.timeout, "timeout"), json: values.json });
}

const picturePath = (board: string, comment: BoardComment, name?: string) => (name ? join(stateDir(board), "comments", comment.id, name) : null);

/** The line `watch` prints for a comment and one message of it. */
function commentLine(board: string, comment: BoardComment, message: CommentMessage) {
  const where = message.where;
  return {
    comment: comment.id,
    status: comment.status,
    at: comment.updatedAt,
    page: comment.page,
    cards: comment.cards,
    region: comment.region,
    text: message.text,
    shot: picturePath(board, comment, message.shot),
    view: picturePath(board, comment, message.view),
    capture: message.capture ?? null,
    ...(message.captureNote ? { captureNote: message.captureNote } : {}),
    regionPx: where?.regionPx ?? null,
    camera: where?.camera ?? null,
    viewport: where?.viewport ?? null,
    devicePixelRatio: where?.devicePixelRatio ?? null,
    canvas: where?.canvas ?? null,
    shownPage: where?.page ?? null,
    inCards: where?.cards ?? [],
    reply: `canvae comment reply ${comment.id} --text "<answer>"`,
  };
}

/** Print what waits for an agent (with `since`, what the user changed after it), then each thing the user does; a comment whose pictures are still being made is printed when they are in. */
async function watch(board: string, once: boolean, since?: string): Promise<void> {
  const after = since === undefined ? null : Date.parse(since);
  if (Number.isNaN(after)) throw new Refused(`--since takes a time; got ${since}`, "canvae watch --since <the last line's at>");
  const printed = new Set<string>();
  const unpictured = new Set<string>();
  const printLine = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`);
  const printComment = (comment: BoardComment, message: CommentMessage) => {
    const key = `${comment.id} ${comment.updatedAt}`;
    if (printed.has(key)) return false;
    printed.add(key);
    printLine(commentLine(board, comment, message));
    return once;
  };
  const printWaiting = async () => {
    const comments = (await call(board, "GET", "/api/comments")) as (BoardComment & { shotPending?: true })[];
    comments.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    let done = false;
    for (const comment of comments) {
      if (comment.shotPending) unpictured.add(comment.id);
      else if (after === null ? comment.status === "open" : ["open", "held"].includes(comment.status) && Date.parse(comment.updatedAt) > after) done = printComment(comment, lastAsked(comment)) || done;
    }
    return done;
  };
  const followed = () => events(board, (event) => {
    if (event.type === "invitation" && event.invitation && event.invitation.status !== "pending") {
      printLine(answeredLine(event.invitation));
      return once;
    }
    if (event.type !== "comment" || event.shotPending) return false;
    const comment = event.comment as BoardComment;
    if (event.moved && ["open", "held"].includes(comment.status)) return printComment(comment, lastAsked(comment));
    if (event.message?.author !== USER) return false;
    return printComment(comment, unpictured.delete(comment.id) ? lastAsked(comment) : event.message);
  }, undefined, printWaiting);
  while (!(await followed())) if (!(await movedOn(board))) serverStopped(board);
  process.exit(0);
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv);
  const [verb, sub, ...rest] = positionals;
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  if (!verb) {
    process.stdout.write(`${SKILL_FIRST}\n`);
    await serve(homeWorkspace(), { ...values, open: true });
    return;
  }
  if (verb === "new") {
    const title = need(values.title, "--title", 'canvae new [dir] --title "<title>" [--project P]');
    if (!sub) {
      const root = reachedRoot(values);
      return print(await workspaceCall(root, "POST", "/api/boards", { title, project: values.into ?? null }));
    }
    const dir = resolve(sub);
    BoardStore.create(dir, title);
    const root = workspaceOf(dir);
    if (root && (await runningBase(root))) await workspaceCall(root, "POST", "/api/rescan");
    process.stdout.write(`made board ${dir}; next: canvae serve ${root ?? dir}\n`);
    return;
  }
  if (verb === "init") {
    const dir = resolve(sub ?? ".");
    initWorkspace(dir, values.title ?? basename(dir));
    process.stdout.write(`made the workspace ${dir}; boards go under ${join(dir, "boards")}; next: canvae serve ${dir}\n`);
    return;
  }
  if (verb === "manual") {
    process.stdout.write(readFileSync(MANUAL, "utf8"));
    return;
  }
  if (verb === "skill") {
    if (sub !== "install") {
      process.stdout.write(skillText(sub));
      return;
    }
    const base = values.dir ? resolve(values.dir) : join(homedir(), values.agents ? ".agents" : ".claude", "skills");
    const folder = join(base, "canvae");
    mkdirSync(folder, { recursive: true });
    writeAtomic(join(folder, "SKILL.md"), readFileSync(MANUAL, "utf8"));
    return print({ installed: join(folder, "SKILL.md") });
  }
  if (verb === "home") {
    const root = homeWorkspace(sub);
    await serve(root, { ...values, open: true });
    return;
  }
  if (verb === "serve" && values.find) {
    const root = findWorkspace(sub) ?? homeWorkspace(sub);
    await serve(root, values);
    return;
  }
  if (verb === "serve") {
    const from = sub ? resolve(sub) : values.board ? resolve(values.board) : process.cwd();
    const root = servedRoot(from);
    await serve(root, values, values.open ? await pathAfterStart(root, from) : "");
    return;
  }
  if (verb === "stop") return stop(findRoot(values, sub), numberOf(values.pid, "pid"));
  if (verb === "open") {
    const from = sub ? resolve(sub) : values.board ? resolve(values.board) : process.cwd();
    const root = servedRoot(from);
    const path = values["read-only"] ? await readOnlyPath(findBoard(values, sub)) : await pathFor(from);
    process.exitCode = (await openOnDevice(await base(root), path)) ? 0 : 1;
    return;
  }
  if (verb === "link") return link(findBoard(values, sub));
  if (verb === "boards") return print(await workspaceCall(reachedRoot(values, sub), "GET", "/api/boards"));
  if (verb === "project") {
    const root = reachedRoot(values);
    if (sub === "create") return print(await workspaceCall(root, "POST", "/api/projects", { name: need(rest[0], "the project name", 'canvae project create "<name>"') }));
    if (sub === "list") return print(await workspaceCall(root, "GET", "/api/projects"));
  }
  if (verb === "invite" && values.to !== undefined) {
    const target = parseLink(values.to, []);
    if (!target || "url" in target || (target.board === null && values.board !== undefined)) throw new Refused(`--to takes <page>, <page>/<card>, <token>/<page> or <token>/<page>/<card>; got ${values.to}`, "canvae invite --to <token>/<page>/<card> --text \"<message>\"");
    if (target.board) values.board = await boardOfToken(target.board, tokenPlaces(values));
    if (target.page) values.page = target.page;
    if (target.card) values.card = target.card;
  } else if (values.board !== undefined && /^[0-9a-f]{8}$/.test(values.board) && !existsSync(resolve(values.board))) values.board = await boardOfToken(values.board, tokenPlaces(values));
  if (verb === "search") return print(await workspaceCall(reachedRoot(values), "POST", "/api/search", { query: need(sub, "the words", 'canvae search "<words>"') }));
  const board = findBoard(values);
  if (verb === "board") {
    const root = servedRoot(board);
    const token = await tokenOf(board);
    if (sub === "move") {
      if (!values.into && !values.out) throw new Refused("say where: --into <project> or --out", "canvae board move --into <project>");
      return print(await workspaceCall(root, "POST", `/api/boards/${token}/move`, { project: values.out ? null : values.into }));
    }
    if (sub === "archive" || sub === "unarchive") return print(await workspaceCall(root, "POST", `/api/boards/${token}/${sub}`, {}));
    if (sub === "set") {
      const patch: Record<string, unknown> = {};
      if (values.title) patch.title = values.title;
      if (values.look) patch.look = values.look;
      if (values["figure-numbers"]) patch.figureNumbers = true;
      if (values["no-figure-numbers"]) patch.figureNumbers = false;
      if (!Object.keys(patch).length) throw new Refused("say what to set", 'canvae board set --title "<title>" | --look paper|cards | --figure-numbers | --no-figure-numbers');
      return print(await workspaceCall(root, "PATCH", `/api/boards/${token}`, patch));
    }
  }
  if (verb === "show") return print(await call(board, "GET", "/api/board"));
  if (verb === "watch") return watch(board, !!values.once, values.since);
  if (verb === "page") {
    const id = need(rest[0], "the page id", `canvae page ${sub ?? "add"} <id> --title <title>`);
    if (sub === "rm") return print(await call(board, "DELETE", `/api/pages/${id}`));
    if (sub === "move") {
      if (!values.before && !values.last && !values.into && !values.out) throw new Refused("say where: --before <page or folder>, --last, --into <folder> or --out", `canvae page move ${id} --before <page>`);
      const folder = values.into ? { folder: values.into } : values.out ? { folder: null } : {};
      return print(await call(board, "POST", `/api/pages/${id}/move`, { before: values.last ? null : (values.before ?? null), ...folder }));
    }
    const title = need(values.title, "--title", `canvae page ${sub} ${id} --title <title>`);
    if (sub === "add") return print(await call(board, "POST", "/api/pages", { id, title, ...(values.into ? { folder: values.into } : {}) }));
    if (sub === "set") return print(await call(board, "PATCH", `/api/pages/${id}`, { title }));
  }
  if (verb === "folder") {
    const id = need(rest[0], "the folder id", `canvae folder ${sub ?? "add"} <id> --title <title>`);
    if (sub === "rm") return print(await call(board, "DELETE", `/api/folders/${id}`));
    if (sub === "move") {
      if (!values.before && !values.last) throw new Refused("say where: --before <page or folder> or --last", `canvae folder move ${id} --before <page or folder>`);
      return print(await call(board, "POST", `/api/folders/${id}/move`, { before: values.last ? null : values.before }));
    }
    const title = need(values.title, "--title", `canvae folder ${sub} ${id} --title <title>`);
    if (sub === "add") return print(await call(board, "POST", "/api/folders", { id, title, before: values.before ?? null }));
    if (sub === "set") return print(await call(board, "PATCH", `/api/folders/${id}`, { title }));
  }
  if (verb === "var") {
    const name = need(rest[0], "the variable name", `canvae var ${sub ?? "add"} <name> ...`);
    const page = await pageOf(board, values);
    if (sub === "add") {
      const value = need(values.value, "--value", `canvae var add ${name} ... --value <start>`);
      let variable: Record<string, unknown>;
      if (values.number) {
        const parts = values.number.split(",");
        if (parts.length < 2) throw new Refused("--number is MIN,MAX or MIN,MAX,STEP", `canvae var add ${name} --number 0,20,1 --value 0`);
        variable = { type: "number", min: numberOf(parts[0], "number"), max: numberOf(parts[1], "number"), value: numberOf(value, "value") };
        if (parts[2]) variable.step = numberOf(parts[2], "number");
      } else if (values.choice) variable = { type: "choice", options: listOf(values.choice), value };
      else if (values.multi) variable = { type: "multi", options: listOf(values.multi), value: listOf(value) };
      else throw new Refused("a variable is --number MIN,MAX[,STEP], --choice A,B,C or --multi A,B,C", `canvae var add ${name} --number 0,20 --value 0`);
      const box: Record<string, number> = {};
      for (const key of ["x", "y", "w", "h"] as const) {
        const value = numberOf(values[key], key);
        if (value !== undefined) box[key] = value;
      }
      return print(await call(board, "POST", `/api/pages/${page}/variables`, { name, variable, place: values["no-control"] ? false : box }));
    }
    if (sub === "set") {
      const raw = need(rest[1], "the value", `canvae var set ${name} <value>`);
      const number = Number(raw);
      return print(await call(board, "PUT", `/api/pages/${page}/variables/${name}`, { value: raw.trim() !== "" && Number.isFinite(number) ? number : raw, from: "cli" }));
    }
  }
  if (verb === "card") {
    const id = need(rest[0], "the card id", `canvae card ${sub ?? "add"} <id> ...`);
    const page = await pageOf(board, values);
    if (sub === "add") {
      const fields = cardFields(values);
      if (fields.script === undefined && fields.embed === undefined) throw new Refused("a card needs --script <file.py> or --html <file.html>", `canvae card add ${id} --script <file.py> [--below <card> | --stack <name> | --x X --y Y] [--w W]`);
      return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, ...fields }));
    }
    if (sub === "set") {
      const fields = cardFields(values);
      if (values.thread) await call(board, "POST", `/api/pages/${page}/items/${id}/move`, { thread: values.thread, ...(values.after ? { after: values.after } : {}) });
      if (values.thread && !Object.keys(fields).length) return print({ card: id, thread: values.thread });
      return print(await call(board, "PATCH", `/api/pages/${page}/cards/${id}`, { ...fields, from: "cli" }));
    }
    if (sub === "copy") {
      const place: Record<string, unknown> = {};
      for (const key of ["x", "y", "gap"] as const) if (values[key] !== undefined) place[key] = numberOf(values[key], key);
      if (values.below !== undefined) place.below = values.below;
      if (values["right-of"] !== undefined) place.rightOf = values["right-of"];
      const into = { ...(values["to-page"] ? { to: values["to-page"] } : {}), ...(values["to-board"] ? { board: values["to-board"] } : {}), ...(values.as ? { as: values.as } : {}) };
      return print(await call(board, "POST", `/api/pages/${page}/copy`, { cards: listOf(id), ...into, ...place, from: "cli" }));
    }
    if (sub === "rm") return print(await call(board, "DELETE", `/api/pages/${page}/cards/${id}`));
    if (sub === "run") return print(await call(board, "POST", `/api/pages/${page}/cards/${id}/run`, {}));
    if (sub === "restore") return print(await call(board, "POST", "/api/trash/restore", { card: id, page: values.page }));
  }
  if (verb === "text") {
    const id = need(rest[0], "the text block id", `canvae text ${sub ?? "add"} <id> --text <markdown>`);
    const page = await pageOf(board, values);
    const fields: Record<string, unknown> = cardFields({ ...values, text: undefined, script: undefined, file: undefined });
    if (values.file !== undefined) {
      if (!existsSync(values.file)) throw new Refused(`no file ${values.file}`, "--file <path to an existing Markdown file>");
      fields.source = resolve(values.file);
      fields.text = "";
    } else fields.text = need(values.text, "--text or --file", `canvae text ${sub} ${id} --text "<markdown>" | --file notes.md`);
    if (sub === "add") return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, h: 40, ...fields }));
    if (sub === "set") return print(await call(board, "PATCH", `/api/pages/${page}/cards/${id}`, { ...fields, from: "cli" }));
  }
  if (verb === "code") {
    const id = need(rest[0], "the code block id", `canvae code ${sub ?? "add"} <id> --file <path> | --text <code> [--lang L]`);
    const page = await pageOf(board, values);
    const fields: Record<string, unknown> = cardFields({ ...values, text: undefined, script: undefined, file: undefined });
    if (values.file !== undefined) {
      if (!existsSync(values.file)) throw new Refused(`no file ${values.file}`, "--file <path to an existing file>");
      fields.source = resolve(values.file);
      fields.text = "";
      fields.code = values.lang ?? languageOf(values.file);
    } else if (values.text !== undefined) {
      fields.text = values.text;
      fields.code = values.lang ?? "plaintext";
    } else if (sub === "add") throw new Refused("a code block shows --file <path> or --text <code>", `canvae code add ${id} --file script.py`);
    else if (values.lang !== undefined) fields.code = values.lang;
    if (sub === "add") return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, h: 40, ...fields }));
    if (sub === "set") return print(await call(board, "PATCH", `/api/pages/${page}/cards/${id}`, { ...fields, from: "cli" }));
    throw new Refused(`code takes add or set, not ${sub}`, `canvae code add ${id} --file script.py`);
  }
  if (verb === "embed" || verb === "button" || verb === "section" || verb === "paper") {
    const id = need(rest[0], `the ${verb} id`, `canvae ${verb} ${sub ?? "add"} <id> ...`);
    const page = await pageOf(board, values);
    const fields = cardFields({ ...values, text: undefined, script: undefined });
    if (sub === "set") return print(await call(board, "PATCH", `/api/pages/${page}/cards/${id}`, { ...fields, from: "cli" }));
    if (sub !== "add") throw new Refused(`${verb} takes add or set`, `canvae ${verb} add ${id} ...`);
    if (verb === "embed") {
      const embed = need(fields.embed as string | undefined, "--url or --file", `canvae embed add ${id} --url <address> | --file <path> [--w 640]`);
      const w = (fields.w as number | undefined) ?? 640;
      const youtube = /youtu\.?be/.test(embed);
      const pdf = /\.pdf$/i.test(embed);
      const h = youtube ? Math.round((w * 9) / 16) + 28 : pdf ? Math.round(w * 1.3) + 28 : 240;
      return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, w, h, ...(pdf ? { fixed: true } : {}), ...fields }));
    }
    if (verb === "button") {
      need(fields.button, "--label", `canvae button add ${id} --label <words> --link <target>`);
      need(fields.link, "--link", `canvae button add ${id} --label <words> --link <target>`);
      return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, w: 180, h: 44, fixed: true, ...fields }));
    }
    if (verb === "section") {
      need(fields.title, "--title", `canvae section add ${id} --title <title> --x X --y Y --w W --h H`);
      if (fields.in === undefined) for (const key of ["x", "y", "w", "h"]) if (!(key === "w" && fields.span !== undefined)) need(fields[key], `--${key}`, `canvae section add ${id} --title <title> --x X --y Y --w W --h H, or --in <section> [--x X --y Y --w W --h H]`);
      return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, section: true, fixed: true, ...fields }));
    }
    need(fields.cite, "--cite", `canvae paper add ${id} --cite <DOI | arXiv:... | pmid:... | isbn:... | pb:<paperbank id> | BibTeX key>`);
    return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, w: 420, h: 120, ...fields }));
  }
  if (verb === "stack") {
    const name = need(rest[0], "the stack name", "canvae stack set <name> <card,card,...> [--gap G]");
    const page = await pageOf(board, values);
    if (sub === "set") return print(await call(board, "POST", `/api/pages/${page}/stacks/${name}`, { cards: listOf(rest[1]) ?? [], ...(values.gap ? { gap: numberOf(values.gap, "gap") } : {}) }));
    if (sub === "rm") return print(await call(board, "DELETE", `/api/pages/${page}/stacks/${name}`));
  }
  if (verb === "arrange") {
    const page = await pageOf(board, values);
    return print(await call(board, "POST", `/api/pages/${page}/arrange`, { cards: listOf(rest[0] ?? sub) ?? [], columns: numberOf(values.columns, "columns") ?? 3, ...(values.gap ? { gap: numberOf(values.gap, "gap") } : {}) }));
  }
  if (verb === "arrow") {
    const page = await pageOf(board, values);
    if (sub === "add") return print(await call(board, "POST", `/api/pages/${page}/arrows`, { from: need(rest[0], "the from card", "canvae arrow add <from> <to> [--title label]"), to: need(rest[1], "the to card", "canvae arrow add <from> <to>"), ...(values.title ? { label: values.title } : {}) }));
    if (sub === "rm") return print(await call(board, "DELETE", `/api/pages/${page}/arrows/${need(rest[0], "the arrow id", "canvae outline  # lists the arrows")}`));
  }
  if (verb === "group") {
    const name = need(rest[0], "the group id", `canvae group ${sub ?? "add"} <id> ...`);
    const page = await pageOf(board, values);
    if (sub === "add") return print(await call(board, "POST", `/api/pages/${page}/groups`, { id: name, cards: need(listOf(rest[1]), "the cards", `canvae group add ${name} <card,card,...>`), ...(values.title ? { title: values.title } : {}), ...(values.thread ? { thread: values.thread, ...(values.after ? { after: values.after } : {}) } : {}) }));
    if (sub === "rm") return print(await call(board, "DELETE", `/api/pages/${page}/groups/${name}`));
    if (sub === "move" && values.thread) return print(await call(board, "POST", `/api/pages/${page}/groups/${name}/move`, { thread: values.thread, ...(values.after ? { after: values.after } : {}) }));
    if (sub === "move") {
      const x = need(numberOf(values.x, "x"), "--x", `canvae group move ${name} --x X --y Y`);
      const y = need(numberOf(values.y, "y"), "--y", `canvae group move ${name} --x X --y Y`);
      return print(await call(board, "POST", `/api/pages/${page}/groups/${name}/move`, { x, y }));
    }
    throw new Refused(`group takes add, rm or move, not ${sub}`, "canvae group add <id> <a,b,c>");
  }
  if (verb === "thread") {
    const id = need(rest[0], "the thread id", `canvae thread ${sub ?? "add"} <id> ...`);
    const page = await pageOf(board, values);
    if (sub === "add") return print(await call(board, "POST", `/api/pages/${page}/threads`, { id, title: values.title ?? id, ...(values.first ? { after: null } : values.after ? { after: values.after } : {}) }));
    if (sub === "set") return print(await call(board, "PATCH", `/api/pages/${page}/threads/${id}`, { title: need(values.title, "--title", `canvae thread set ${id} --title "<title>"`) }));
    if (sub === "rm") return print(await call(board, "DELETE", `/api/pages/${page}/threads/${id}`));
    if (sub === "move") {
      if (!values.first && !values.after) throw new Refused("say where: --after <thread> or --first", `canvae thread move ${id} --after <thread>`);
      return print(await call(board, "POST", `/api/pages/${page}/threads/${id}/move`, { after: values.first ? null : values.after }));
    }
    throw new Refused(`thread takes add, set, rm or move, not ${sub}`, 'canvae thread add <id> --title "<title>"');
  }
  if (verb === "drawing") {
    const page = await pageOf(board, values);
    if (sub === "clear") return print(await call(board, "DELETE", `/api/pages/${page}/drawings`));
    if (sub === undefined) return print({ page, strokes: ((await call(board, "GET", "/api/drawings")) as Record<string, unknown>)[page] ?? [] });
    throw new Refused(`drawing takes clear or nothing, not ${sub}`, `canvae drawing clear --page ${page}`);
  }
  if (verb === "trash") {
    if (sub === "restore") return print(await call(board, "POST", "/api/trash/restore", { kept: need(rest[0], "the trashed name", "canvae trash  # lists them") }));
    return print(await call(board, "GET", "/api/trash"));
  }
  if (verb === "outline") {
    const outline = ((await call(board, "GET", "/api/outline")) as { outline: string }).outline;
    if (!values.page) return void process.stdout.write(outline);
    const lines = outline.split("\n");
    const shown = [lines[0]!];
    let inPage = false;
    for (const line of lines.slice(1)) {
      if (!line.startsWith(" ")) inPage = line.startsWith(`page ${values.page} `);
      if (inPage) shown.push(line);
    }
    if (shown.length === 1) throw new Refused(`the board has no page ${values.page}`, "canvae outline  # lists every page");
    process.stdout.write(`${shown.join("\n")}\n`);
    return;
  }
  if (verb === "trace") {
    const cards = (await call(board, "GET", "/api/trace")) as { page: string; card: string; script: string; script_sha256?: string; inputs?: { path: string; sha256: string | null }[]; ran_at?: string; changed: string[] }[];
    if (values.json) return print(cards);
    for (const card of cards) {
      process.stdout.write(`${card.page}/${card.card}  ${card.script}  ${card.script_sha256?.slice(0, 12) ?? "not run"}${card.ran_at ? `  ran ${card.ran_at}` : ""}\n`);
      for (const input of card.inputs ?? []) process.stdout.write(`    ${input.sha256?.slice(0, 12) ?? "missing"}  ${input.path}${card.changed.includes(input.path) ? "  CHANGED" : ""}\n`);
    }
    return;
  }
  if (verb === "wait") return wait(board, values);
  if (verb === "refresh") {
    if (!values.stale) throw new Refused("canvae refresh reruns the cards whose inputs changed, and says so", "canvae refresh --stale [--page P] [--wait], or canvae card run <id> for one card");
    const { rerun } = (await call(board, "POST", "/api/refresh-stale", values.page ? { page: values.page } : {})) as { rerun: string[] };
    if (!values.json) process.stdout.write(rerun.length ? `rerunning ${rerun.length}: ${rerun.join(", ")}\n` : "no card's inputs changed since it ran\n");
    else if (!values.wait) print({ rerun });
    return values.wait ? wait(board, values) : undefined;
  }
  if (verb === "check") {
    const problems = (await call(board, "GET", "/api/check")) as { kind: string; page: string; card: string; message: string; fix: string }[];
    if (values.json) return print(problems);
    const defects = problems.filter((p) => p.kind !== "user-overlap");
    const userPlaced = problems.filter((p) => p.kind === "user-overlap");
    if (!defects.length) process.stdout.write("no problems\n");
    for (const problem of defects) process.stdout.write(`${problem.kind.padEnd(15)} ${problem.page}${problem.card ? `/${problem.card}` : ""}: ${problem.message}\n                fix: ${problem.fix}\n`);
    if (userPlaced.length) process.stdout.write(`placed by the user, not defects; leave them:\n${userPlaced.map((p) => `  ${p.page}/${p.card}: ${p.message}\n`).join("")}`);
    process.exitCode = defects.length ? 1 : 0;
    return;
  }
  if (verb === "space") {
    const page = await pageOf(board, values);
    const usage = "canvae space --at <card> | --at col:N | --at row:N  --right N | --down N [--page P]";
    const at = need(values.at, "--at", usage);
    const right = numberOf(values.right, "right");
    const down = numberOf(values.down, "down");
    return print(await call(board, "POST", `/api/pages/${page}/space`, { at, ...(right !== undefined ? { right } : {}), ...(down !== undefined ? { down } : {}) }));
  }
  if (verb === "migrate-grid") return print(await call(board, "POST", "/api/migrate-grid", {}));
  if (verb === "settle") return print(await call(board, "POST", "/api/settle", values.page ? { page: values.page } : {}));
  if (verb === "shot") {
    const page = await pageOf(board, values);
    return print(await call(board, "POST", "/api/shot", { page, ...(values.card ? { card: values.card } : {}) }));
  }
  if (verb === "refs") {
    const answer = (await call(board, "POST", "/api/refs", { format: values.format === "ris" ? "ris" : "bibtex" })) as { text: string };
    process.stdout.write(answer.text.endsWith("\n") ? answer.text : `${answer.text}\n`);
    return;
  }
  if (verb === "apply") {
    const file = need(sub, "the plan file", "canvae apply plan.json [--prune]");
    const plan = JSON.parse(readFileSync(file, "utf8")) as { pages?: { cards?: Record<string, unknown>[] }[]; prune?: boolean };
    const here = dirname(resolve(file));
    for (const page of plan.pages ?? [])
      for (const card of page.cards ?? []) {
        for (const key of ["script", "html", "file", "source", "cover"]) {
          if (typeof card[key] !== "string" || /^https?:\/\//.test(card[key] as string)) continue;
          const path = resolve(here, card[key] as string);
          if (!existsSync(path)) throw new Refused(`card ${String(card.id)}: no file ${path}`, "paths in a plan are relative to the plan file");
          if (key === "script") card.script = readFileSync(path, "utf8");
          else if (key === "source" || key === "cover") card[key] = path;
          else {
            card.embed = path;
            delete card[key];
          }
        }
        if (typeof card.url === "string") {
          card.embed = card.url;
          delete card.url;
        }
        if (card.source !== undefined && card.text === undefined) card.text = "";
      }
    const applied = await call(board, "POST", "/api/apply", { ...plan, prune: values.prune ?? plan.prune ?? false });
    if (!values.wait || !values.json) print(applied);
    return values.wait ? wait(board, values) : undefined;
  }
  if (verb === "control" && sub === "add") {
    const id = need(rest[0], "the control id", "canvae control add <id> --var <name> ...");
    const page = await pageOf(board, values);
    const fields = { ...cardFields({ ...values, text: undefined, script: undefined }), control: need(values.var, "--var", `canvae control add ${id} --var <name> ...`) };
    for (const key of ["x", "y", "w", "h"]) need(fields[key as keyof typeof fields], `--${key}`, `canvae control add ${id} --var <name> --x 0 --y 0 --w 420 --h 64`);
    return print(await call(board, "POST", `/api/pages/${page}/cards`, { id, ...fields }));
  }
  if (verb === "invitations") {
    const all = (await call(board, "GET", "/api/invitations")) as { status: string }[];
    return print(values.pending ? all.filter((one) => one.status === "pending") : all);
  }
  if (verb === "invite") return invite(board, values);
  if (verb === "comments") {
    const comments = (await call(board, "GET", values.open ? "/api/queue" : "/api/comments")) as BoardComment[];
    for (const comment of comments)
      for (const message of comment.thread) {
        if (message.shot) message.shot = picturePath(board, comment, message.shot)!;
        if (message.view) message.view = picturePath(board, comment, message.view)!;
      }
    if (values.open && comments.length) process.stderr.write(COMMENTS_GUIDE);
    return print(comments);
  }
  if (verb === "comment") {
    const author = values.as ?? "agent";
    if (sub === "add") {
      let numbers: (number | undefined)[] | null = null;
      if (values.region !== undefined) {
        numbers = [];
        for (const part of listOf(values.region)!) numbers.push(numberOf(part, "region"));
      }
      return print(await call(board, "POST", "/api/comments", { page: await pageOf(board, values), region: numbers, text: need(values.text, "--text", '--text "<message>"'), author }));
    }
    const id = need(rest[0], "the comment id", "canvae comments  # lists ids");
    if (sub === "reply") return print(await call(board, "POST", `/api/comments/${id}/messages`, { text: need(values.text, "--text", '--text "<message>"'), author }));
  }
  throw new Refused(`unknown command: canvae ${positionals.join(" ")}`, "canvae --help");
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof Refused) {
    const topic = topicOfRefusal(process.argv[2], error);
    process.stderr.write(`canvae: ${error.message}\nFix: ${error.fix}\n${topic ? `Guide: canvae skill ${topic}\n` : ""}`);
    process.exit(2);
  }
  if (error instanceof TypeError && (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) {
    process.stderr.write(`canvae: ${error.message}\nFix: canvae --help\n`);
    process.exit(2);
  }
  throw error;
});
