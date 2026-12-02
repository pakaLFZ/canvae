# tabula

A canvas of live cards for research. A board has pages; each page has a title, variables (sliders and choices) and cards. A card is a script whose output (a chart, a table, an image or an HTML page) is shown on the canvas, a text block, or a variable's control (a slider, a segmented control or a select), and every card stands wherever it is placed on the page. When a variable changes, the cards that depend on it run again; HTML cards that bind it get the new value at once, without a rerun. Comments are drawn as boxes over the cards and answered by agents from the command line.

The canvas is drawn by [React Flow](https://reactflow.dev) (`@xyflow/react`, MIT), with the board's state in tldraw's signals library ([`@tldraw/state`](https://github.com/tldraw/tldraw/tree/main/packages/state), MIT); tabula itself decides selection, groups, snapping and saving (`web/src/Board.tsx`, `web/src/editor.ts`). The comment model, the cache and the VS Code open path are taken from folio.

## Install

```bash
cd ~/tabula && bun install && (cd web && bun install && bunx vite build)
ln -s ~/tabula/bin/tabula ~/.local/bin/tabula
```

`bin/tabula` runs `src/cli/main.ts` with bun. Comment screenshots use Playwright's Chromium (`bunx playwright install chromium`); without it a comment is kept without one.

## Workspaces and projects

A workspace is a folder of boards, after folio's: `tabula.json`, and `boards/` holding each board's folder, either directly or inside a project folder (`boards/<project>/<board>/`, the project's name as typed in `project.json`). One server serves the whole workspace: the home page at `/` lists the projects, then the boards in no project, like a file manager (Up and a breadcrumb, search by title or token, sort by last edit or by name, Move, Archive), and each board lives at `/<token>/`, an 8-hex token made once and kept when the board moves. A board folder outside any workspace is served alone.

```bash
tabula home                                         # the default workspace ($TABULA_HOME, else ~/tabula-boards), opened on your device
tabula init lab --title "Lab"                       # a workspace of your own
tabula project create "NEB bands"
tabula new --title "CO2 hop" --into neb-bands       # a board in a project (the workspace's server running)
tabula board move --into neb-bands | --out          # run inside the board's folder
tabula board archive | unarchive
tabula boards                                       # every board: token, title, project, archived
```

## Use

```bash
tabula new boards/neb --title "NEB bands"
cd boards/neb && tabula serve --open                  # start the server, open it in your browser through VS Code
tabula page add bands --title "Four bands"
tabula var add image --number 0,20,1 --value 0 --x 0 --y 400 --w 520 --h 64   # the variable and its slider card
tabula card add energy --script energy.py --x 0 --y 0 --w 520 --h 360 --depends image
tabula card add viewer --script viewer.py --x 560 --y 0 --w 520 --h 360 --bind image
tabula text add note --text "Barrier from the CI-NEB image" --x 0 --y -80 --w 520 --h 60
tabula var set image 12
tabula watch                                          # one JSON line per comment or reply you write
tabula comment reply <id> --text "done: widened the table"
tabula invite --page bands --card energy --text 'The barrier that matters' --wait   # the user's view goes there on Follow; prints the answer
```

`tabula --help` lists every verb. Every refusal says what was wrong and the command that fixes it, and exits 2.

## A card script

The script gets one JSON object on stdin:

```json
{"variables": {"image": 12}, "page": "bands", "card": "energy", "out_dir": "/…/.tabula/cache/<key>", "board_dir": "/…/neb"}
```

`variables` holds only the variables the card depends on. The script writes any file it shows into `out_dir` and prints one last stdout line:

| Output | Last stdout line |
|---|---|
| A chart, drawn in the browser by Observable Plot (SVG; scatter, line and bar series on shared axes, sloped reference lines, LaTeX labels; see the skill) | `{"chart": {"kind": "line", "x": {"label": "NEB image", "data": [0, 1, 2]}, "y": {"label": "E (eV)"}, "series": [{"label": "CO2", "data": [0, 0.4, 0.1]}], "lines": [{"x": {"$var": "image"}}]}}` |
| An image (png, svg, jpg) | `{"image": "picture.png"}` |
| An HTML page | `{"html": "index.html"}` |
| A table, optionally with column widths (px, `null` automatic) and a style (`border` rows/grid/outer/header/none, `stripes`, `density` compact/normal/roomy, `align` per column, `font` mono/sans, `header` muted/bold/hidden) | `{"table": {"columns": ["band", "barrier_eV"], "rows": [["CO2", 0.41]], "widths": [120, null], "style": {"border": "grid", "align": ["left", "right"]}}}` |

The user sets a table's column widths by dragging the right edge of a header cell (a double-click or double-tap makes the column automatic again); they are saved to the card as `columnWidths` and win over the script's. `tabula card set <id> --table-style '{"border": "outer"}'` lays a style over the script's, and `--column-widths 120,auto,80` sets widths from the command line. After [TanStack Table's column sizing](https://tanstack.com/table/latest/docs/guide/column-sizing), [AG Grid's resizable columns](https://www.ag-grid.com/javascript-data-grid/column-sizing/), and the density and zebra stripes of [Material's](https://m2.material.io/components/data-tables) and [Carbon's](https://carbondesignsystem.com/components/data-table/usage/) data tables.

Each run is a new process with the board's Python (`"python"` in `board.json`, else `$TABULA_PYTHON`, else `python3`), with the card's folder as the working directory, stopped after the card's `timeout` (300 s by default). Outputs are cached by the card, its script bytes and the values it depends on, so returning to a value already seen shows the result at once. A failed run keeps the last good output and shows the error on the card.

Charts are chart cards, never Python plots: importing a plotting library and saving a figure costs seconds on every run, while a chart card's script runs once and its reference lines (`{"$var": name}`) follow the variable in the browser. `kind` is `line`, `scatter` (series of `points: [{x, y}]`) or `bar`; axes take `label`, `min`, `max`, `log`.

An HTML card with `bind` receives every change of the bound variables as a message, and once on load:

```js
addEventListener("message", (event) => {
  if (event.data?.board === "variables") show(event.data.values.image);
});
```

### Posters: HTML cards load only while they are used

A page of many viewers would exceed the browser's limit of about 16 live WebGL contexts, so an HTML card (a script card with `{"html": ...}`, a `--html` card, an HTML embed) keeps its iframe only while it is worth one:

- By default the warm-up of every card is off, so a page of many viewers stays within the limit. Turned on for a page (the right panel's settings, "Warm up every card on this page"), every HTML card of that page is live. With it off:
- The iframe is mounted only when the card is on screen (plus half a viewport around it), at least 200 screen pixels wide, and wanted: the pointer is over the card or within 120 screen pixels of it (at once), it was clicked into, or the warm-up woke it. The warm-up wakes the cards on screen one every 80 ms once the board stops moving, nearest the pointer first, keeping at most six live besides the ones the pointer is near, so a viewer is usually live before the pointer reaches it. A card outside that range mounts no iframe and no image.
- A card's output is served from a folder named by the hash of what made it, so the browser may keep it (`immutable`, a week): a frame put to sleep and woken again, or prefetched while the card is near the screen, loads from the browser's cache.
- The server sends every frame page gzipped, and moves each inline script or style of 32 KB or more out of it into the board's shared files, `.tabula/shared/<sha256>.js|css`, served at `/<token>/shared/<sha256>.js|css` (`immutable`). Every cavitas viewer carries the same 2.5 MB of code, so twenty viewers download it once, not twenty times, and only their own structure data each.
- Otherwise a poster, a PNG of the card, stands in at the same size and place. The server renders it in headless Chromium from the card's own HTML at the size of the card's body, with the bound variables posted in as the browser does, whenever the output (or the embedded file) or the card's size changes. It holds two device pixels per CSS pixel of the card, a retina screen's at zoom 1, and is kept beside the output, `.tabula/cache/<key>/poster-clear-<w>x<h>@2x.png` (embeds: `.tabula/posters/`), and served at `/<token>/posters/<page>/<card>.png`; a card whose poster cannot be made (no Chromium) stays live while it is on screen.
- A live card stays live, touched or not, while at least half of it is in view and that part fills a tenth of the screen. Otherwise, after the pointer has left (4 s), it returns to its poster.
- The poster a card returns to is a picture of its own last view, kept until the output changes. Just before the frame unmounts the browser posts `{"board": "snapshot"}` to it; a frame that answers `parent.postMessage({board: "snapshot", png: canvas.toDataURL()}, "*")` within 250 ms has that picture shown. Without an answer the browser copies the frame's drawn canvases (in its shadow roots and same-site frames too) over the server's poster; it takes this copy every second while the frame is live, since a card that has left the screen is no longer drawn, unless the frame has said it answers by posting `{board: "snapshots"}` to its parent once it is ready (a cavitas export does). Each copy of another frame's canvas holds GPU memory the browser frees late: sixty live viewers copied every second grew it by about 100 MB a second. Every HTML page served to a card frame starts with a script that asks WebGL to keep its drawn buffer (`preserveDrawingBuffer`), so a canvas can be read at any time; a WebGPU canvas cannot, and the server's poster shows in its place.
- **A live viewer stays sharp when the board is zoomed in** (user, 2026-12-02: "the zoomed in look of cavitas the resolution drops so much as if cavitas perceived the screen to be small"). The board zooms with a CSS transform, which the browser redraws for text and SVG but not for a canvas: a frame's window keeps its size and its `devicePixelRatio`, so its canvases keep the pixels they chose at zoom 1 and are stretched. Once the camera rests zoomed in past 1, every live frame on screen is told the density it is shown at, the screen's density times the zoom: the frame's `devicePixelRatio` reads that value, a `resize` event is sent (what most canvas libraries redraw on), and `{"board": "density", "density": d, "zoom": z}` is posted to it; at zoom 1 or below, and for a live frame off screen, `density` is `null`, which gives the page its own choice back, so zooming out frees the pixels again. The density stops at 6 and at what keeps the backing stores of the frames on screen to 8 million pixels between them (about two and a half iPad-mini screens at density 2), so a page of many viewers stays inside the browser's canvas memory. The page asks again when a frame loads, resizes or says it answers (`{board: "snapshots"}`). A cavitas export draws every canvas at the density given and refits at once. The picture kept when a frame goes to sleep is asked at the frame's density, at most 4 (`{"board": "snapshot", "density": d}`), and the server's poster holds two device pixels per CSS pixel. After the high-DPI canvas pattern on MDN (https://developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio#correcting_resolution_in_a_canvas): the backing store is the box's CSS size times the density it is shown at.
- A card whose height has not been measured yet in this browser tab (not `fixed`) is mounted once, to measure it, and goes back to its poster after the measurement is steady.
- `tabula settle` keeps every frame live, `tabula shot` every frame near the shot, so measuring, shots and comment screenshots show the live content. The read-only address works the same way as the editor.

## The board on disk

```
board.json                          {"title", "pages": [page ids], "python"?}
pages/<page>/page.json              {"title", "variables": {name: {"type": "number", "min", "max", "step", "value"} | {"type": "choice", "options", "value"}},
                                     "stacks"?: {name: {"gap", "cards"?: [stored order]}}, "arrows"?: {id: {"from", "to", "label"?}},
                                     "groups"?: {id: {"cards": [card ids], "groups"?: [inner group ids], "title"?}},
                                     "threads"?: [{"id", "title", "groups": [group ids or ids of cards in no group]}], "threadsAt"?: {"x", "y"}}
pages/<page>/drawings.json          {"strokes": [{"id", "tool": pen|highlighter|line|arrow|rect|ellipse, "color": "#rrggbb", "width",
                                     "points": [[x, y, pressure], ...], "pen"?}]}: what the user drew in drawing mode, one stroke a line
pages/<page>/cards/<card>/card.json {"title", "x", "y", "w", "h", "script", "depends", "bind", "timeout",
                                     one kind at most: "text"? (Markdown; "source"? a .md file it follows), "control"?, "embed"? (an address or
                                     an absolute file path), "button"? (its label), "section"?, "cite"? (any citation form),
                                     and "link"?, "collapsed"?, "fixed"?, "trigger"?, "cover"?, "clear"?, "step"?, "stack"?}
pages/<page>/cards/<card>/card.py   the script (only a script card has one)
references.bib                      optional: BibTeX keys that citations on this board may use
files/                              files dropped or pasted on the board
.tabula/                            server record and log, output cache, comments with their screenshots,
                                    trash/ (pages and cards removed), shots/ (tabula shot), citations.json (resolved, at the workspace root)
```

A workspace's `tabula.json` may name a paperbank library, so a cited paper the library holds opens its PDF from the board:
`"paperbank": {"command": "<paperbank CLI>", "library": "<data root>/library"}` (or `TABULA_PAPERBANK_COMMAND` and
`TABULA_PAPERBANK_LIBRARY`).

## Layout

- A card takes the height of its content: the browser measures an HTML page, a table, an image, a text block, a paper or a
  link preview and the server stores the height. A chart, a control, a button, a section and a PDF keep theirs; `--fixed`
  keeps any card's, and `tabula check` reports a fixed card whose content is cut off.
- The page grid: every board has `"grid": {"columns": 12, "column": 96, "gutter": 24, "margin": 12, "row": 8}` in `board.json` (`tabula migrate-grid` puts an older board on it, snapping every card and reporting any it could not place without landing on another). Column k starts at x = 12 + 120 k; widths are column spans (3: 336, 4: 456, 6: 696, 8: 936, 12: 1416 are the standard ones); every y and height is a multiple of 8. An agent's box (`card add`, `card set`, `apply`, `var add`) snaps to it, its width to the nearest standard span, and is refused if it would overlap a card: the refusal names the cards, the nearest free cell of the same size and the `tabula space` command that makes room. A plan is checked as a whole before anything is written. The user's drags and resizes snap to it too (the board's columns show faintly while a card moves) but may overlap; such a card is stored with `"placed": "user"` and `check` lists its overlaps apart, not as defects. After Tableau's tiled and floating items, Grafana's `gridPos` and react-grid-layout's collision rules (see Design references); the decision and its sources are in the Research repository's plan 40.
- `tabula space --at <card> --right N` moves every card and section whose left edge is at or right of the card's right edge and whose rows meet its rows N columns right; `--down N` moves every card at or below its bottom whose columns meet its columns N rows down; `--at col:N` (the left edge of column N, 1 the first) and `--at row:N` (y = 8 N) move everything past the line. A moved section takes its cards. Nothing outside the band moves, and the browser offers it as one undo step.
- Reflow stays inside its container. When a card grows or shrinks, only the cards of its own section below it move (the section grows into free space below itself), or the rest of its stack; a card that merely shares its width elsewhere never moves. A card with no room to grow keeps its height, scrolls inside its cells, and `check` reports it `cut-off` with the `tabula space` command that frees it; it grows as soon as the room is there. (A board whose `board.json` has no grid still moves the page-level cards below a card that changed height, as before.)
- A stack is a column: its cards sit one under another, `gap` apart (24), in their stored order (`stacks.<name>.cards`, written by `stack set`, `arrange` and a drag within the column; a card added without a place goes last), at the x of the first card. The order is never read back from y, so moving the head card moves the whole column and puts no member above its heading. Dragging
  a card within its column changes its place; dragging it out takes it out of the stack. `arrange` makes columns of the
  selected cards, each card into the shortest column (a masonry layout).
- A group is cards that select and move together, as grouped objects in a slide editor, and groups nest: a group may hold groups as well as cards (`"groups": [inner ids]` beside `"cards"` in `page.json`). A card or a group is a member of at most one group, a group holds at least two members, no group holds itself, and a card removed from the board leaves its group (a group left with one member dissolves into the group that held it). A click on any card selects its outermost group, a drag moves every card of it; a double-click enters one level and selects the member under the pointer (an inner group whole, or the card); inside an entered group a click selects that group's member under the pointer; Escape leaves one level with the group left selected, a click outside leaves every level. Ctrl/Cmd+G groups the selected members (cards and whole groups) into a new group, which goes inside the entered group when the user is in one; Ctrl/Cmd+Shift+G takes the selected group apart one level (its members go to the group that held it); the selection bar has Group and Ungroup buttons, and undo and redo cover both. A selected group is outlined, with the groups nested in it; the entered group and those around it are outlined dashed; each frame stands 8 further out per level of groups it holds, and a group with a title shows it above its frame. CLI: `tabula group add <id> <a,b,c> [--title T]`, where a member that names a group nests it (`group add outer inner,c`), `group rm <id>` (one level), `group move <id> --x X --y Y` (every card of it, nested ones included); a plan lists `"groups": [{"id", "cards", "groups"?, "title"?}]` per page, in any order, and `--prune` dissolves the groups it does not list. `outline` writes a card's chain (`group ab in outer`) and each group with the groups it holds, indented. On a threaded page an item is a top-level group (with everything nested in it) or a card in no group; a nested group cannot be placed in a thread on its own. References: Figma's nested groups (a click selects the outermost group, double-click goes one level in, Escape one level out; https://help.figma.com/hc/en-us/articles/360039832054-The-difference-between-frames-and-groups) and Excalidraw's `groupIds` (each element carries its groups innermost to outermost; https://github.com/excalidraw/excalidraw, the element field `groupIds`). The rules live in `src/core/groups.ts`, shared by the server and the browser.
- Threads (`tabula thread add <id> --title T [--after THREAD | --first]`, `thread set <id> --title T`, `thread rm <id>`, `thread move <id> --after THREAD | --first`) turn a page into columns along x, each a topic or subtopic with its title as a header above it. Along y a thread holds an ordered list of items: a group, or a card in no group (a group of one). The server places everything: an item's frame fits around its cards, which keep their places relative to each other; items stack down the thread `24` apart; a thread is as wide as its widest item and threads sit `48` apart. A card that grows inside a group pushes only the cards of that group below it that share its width; the group's frame grows and only the items below it in the same thread move. A push never crosses into another thread, and widening an item moves the threads to its right. The order (thread order, item order) is stored in `page.json`, never read from y. A page without threads keeps free placement; a card in no group on a threaded page is a group of one, adopted at the foot of the last thread when no thread lists it, and a thread-placed card refuses `--x`/`--y` (`tabula card set <id> --thread T [--after ITEM]`, `group add ... --thread T [--after ITEM]`, `group move <id> --thread T [--after ITEM]` place it). Removing a thread hands its items to the thread before it. A plan lists `"threads": [{"id", "title", "groups": [...]}]` per page in order; `--prune` removes the threads it does not list. `tabula outline` shows thread, group and card; `tabula check` reports no overlap between items laid out by threads. In the browser a dragged group or card follows the pointer while the items around it slide, animated, to where the layout would put them; letting go saves the place. A thread header dragged sideways reorders the threads. Alt+Left/Right moves the selected group to the previous or next thread, Alt+Up/Down moves it within its thread. References: [Figma auto layout](https://help.figma.com/hc/en-us/articles/360040451373) (frames that hug their content in a stacked flow) and [react-grid-layout](https://github.com/react-grid-layout/react-grid-layout) (live push-aside while dragging).
- `tabula settle` loads each page with nothing culled, so a card far outside the viewport is measured too.
- Sections nest by their boxes: a section that lies wholly inside another is its child, and its parent is the smallest section holding it (`src/core/sections.ts`); nothing is stored. `tabula section add <id> --in <section>` (`"in"` on a card of a plan) places a new card or section inside a section, by default at the section's width below what it already holds, and refuses a box that would not lie wholly inside it.
- Every section carries a group number in front of its title, on the board and in `tabula outline` (`3. Unit cell fixed`), as a figure number is: top-level sections count in page order, then top to bottom, left to right; a section inside another takes its parent's number and its place among its siblings (`2.1 Inner`, `2.1.1` a level deeper). The number is not stored; it follows the section's place. `outline` indents each card and section under its innermost section.
- Moving a section, by a drag or by the CLI, moves the cards and the sections inside it, nested ones with theirs. A card that grows inside nested sections pushes only the cards (and child sections, with what they hold) of its innermost section; that section grows into its parent, which pushes its own cards below it and grows in turn, up to a top-level section, which grows only into free space. `check` reports a section that lies partly inside another as `crosses-section`, never one that lies wholly inside. A section's width is any whole number of columns (`--span N`, `"span"` in a plan; 22 columns is 2616 wide), since it frames other cards; `check` reports a non-standard span only for other cards. Arrows are drawn from card to card, border to border, so they follow the cards.
- A new card is placed `--below` or `--right-of` another, at the foot of a `--stack`, at `--x --y`, or else below every card.

One file per card, so two agents editing two cards never write the same file. The server validates every file at start and refuses a board whose cards name undeclared variables.

## In the browser

| Do | How |
|---|---|
| Select, move, resize | Select tool (V); drag a card by its title bar |
| Pan | Hand tool (H), two-finger scroll, or space-drag |
| Zoom | pinch, Cmd/Ctrl + or −, Cmd/Ctrl 0 for 100%, Shift 1 to fit the cards. Once the camera rests zoomed in, each text block lays its words out at the zoom and scales them back down on a layer of its own, so the letters are drawn at the screen's pixels: Safari otherwise draws the board at its own size and stretches the picture, and the words blur (user, 2026-11-29); each live viewer on screen is told the density it is shown at and draws its canvas that dense (user, 2026-12-02) |
| Write | Text tool (T) and click; double-click a text block to edit it, Esc or a click elsewhere to finish; a block shown from a file (`--file`) saves what was typed into that file |
| Delete, undo | select cards, then Delete or Backspace; the cards go to `.tabula/trash/cards/`; Cmd/Ctrl+Z brings them back and undoes moves, resizes and text edits, Cmd/Ctrl+Shift+Z redoes |
| Search | Cmd/Ctrl+K or the toolbar's search: cards of every board by title and words, Enter goes there |
| Links | a card with `link` shows a link icon by its title; a button is one big link; a Markdown link whose address is `page/card` moves the board; the address bar names the page and card in view, so Back returns |
| Selection | with cards selected, a bar above the toolbar offers Stack, Arrange, Connect (two cards) and Copy link (one card) |
| Steps | on a page whose cards have `step`, the arrow keys and the toolbar's step buttons walk through them in order |
| Drop and paste | a file dropped or pasted becomes a card where it fell (Markdown a text block, other files an embed); a pasted DOI, doi.org, arXiv or PubMed address a paper; another address an embed; words a text block |
| Popout | a collapsed card shows its title alone; a click opens its output over the cards around it, Escape or a click elsewhere closes it |
| Cover and trigger | an HTML card shows its cover (its own image, its script's `"cover"`, else the server's picture of it) while it is not live; a triggered card (`--trigger`) stays its cover until clicked, loads the live card in place on the click, and its close button brings the cover back, after the facade pattern of lazy embeds |
| Clear cards | a script card or HTML embed with `"clear"` (`--clear`; the default in the paper look, `--no-clear` keeps the paper fill) has no fill of its own: where its cover, the server's poster (rendered with a transparent background), its live frame or the picture kept when the frame sleeps is transparent, the page or the section's tint shows through; a popout keeps its fill; text cards, tables and charts keep their look (how a frame shows through: an iframe is transparent unless its page or a differing `color-scheme` paints it, https://drafts.csswg.org/css-color-adjust-1/#color-scheme-effect; the poster render: Playwright's `omitBackground`, https://playwright.dev/docs/api/class-page#page-screenshot) |
| Draw | the pencil on the tool bar (P) is the pen (freehand): it opens drawing mode with the pen in hand and shows pressed, and the bar unfolds, in place, into the other tools, Highlighter, Shapes (a menu of line, arrow, rectangle, ellipse), Eraser (takes off every stroke it touches, whole), Colour (a palette of seven and any colour), Width (2, 4, 8, 16) and Undo/Redo; a press on the board draws, over the cards, in page coordinates, so strokes pan and zoom with it. Mouse, finger and Apple Pencil (its pressure) draw; a second finger cancels the stroke and pans or pinches; once a pencil has drawn, one finger pans. Choosing another tool takes the pen out of hand (the pencil no longer shows pressed; drawing mode stays); the pencil then takes the pen back, and the pencil with the pen in hand, or Escape, leaves. Strokes are kept per page in `drawings.json`, survive reloads, follow in other tabs, show on the read-only address and in screenshots, and are no cards (no overlaps, no `check`); Cmd/Ctrl+Z undoes and redoes them with the card edits. `tabula drawing [--page P]` prints a page's strokes, `tabula drawing clear [--page P]` removes them |
| Comment | Comment tool (C), drag a box or click one card, type, Enter or the send button; or the bar at the top of the Comments tab for the whole page; the canvas shows a comment's box only while it is open in the right panel |
| Board | the right panel's Board tab: Queue (agents work it top first; drag to reorder), Answered, Held (agents leave it), Done; drag between columns to park, release, resolve or reopen; a column's header collapses it |
| Pages | the left panel (toggle top left, drag its edge to resize); each page row shows its title alone, with no card count (user, 2026-11-14); click a page, double-click to rename, New page to add, the bin on a row (confirmed with ✓) to delete; a deleted page's folder goes to `.tabula/trash/`. With the panel shut, the pages stand under its toggle as round matte glass buttons holding their numbers, sliding in one after another; under the pointer a button widens into a one-line pill with its page's name, and a click opens the page (user, 2026-11-29) |
| Align | dragging or resizing a card snaps it to the page grid (its columns show faintly while the drag lasts) and its edges and centre to the other cards' within 4 screen px, with blue guides |
| Scroll | a two-finger scroll or pinch anywhere on the board moves or zooms the canvas, over HTML cards too; the browser page never scrolls, bounces or swipes back. Over a smart card's drawing (a canvas in an HTML card: a cavitas viewer, a WebGL plot), or wherever the card's page takes the wheel itself, the scroll, the pinch and a right-button drag are the card's, so turning, panning or zooming a structure never moves the board; a scroll that began on the board stays the board's while it lasts (250 ms after its last event). Click into a card to give it the scroll (a blue outline shows it) until the pointer leaves the card or Escape; clicks always reach the card's content. A frame from another site (YouTube, a PDF) has a clear cover until clicked |
| Controls | each variable's control is a card with no frame of its own, its name and one control: a number a slider with its value, a choice of at most five options that fit the card a segmented control, a longer one a select with a glass menu (Base UI parts; keyboard: arrows, Enter, Escape; the board's keys stay off while a control has focus); drag it by its name anywhere; the panel's button puts a missing one back |
| Settings | the gear in the right panel's head opens its options: "Warm up every card on this page" (off by default) keeps every HTML card of the page live, on screen or not; turned off, cards wake as they come into view or near the pointer (remembered per browser and page). "Smart cards keep the wheel and pinch" and "Smart cards keep the right-button drag" (both on) hand those gestures over a viewer's drawing to the card or, off, to the board |
| Read only | `tabula link` prints the board's read-only address, after cavitas's: `/<secret>/<token>/`, one secret per server start, served also on the address your ssh came in on. The server answers only GET there; the page offers Select, Hand and zoom, shows comments without inputs and the page's drawings, and its controls do not move. `tabula open --read-only` opens it through VS Code |
| Invitations | an agent's `tabula invite` shows in every open view of the board as a glass dialog: who invites, the message (Markdown with $math$), the target in words (page, then card or "a marked area"), and Not now and Follow; Follow switches to the page, flies the camera so the target fills the screen left clear by the panels and rings it for a moment (Back returns), Not now, Escape or a click outside declines; several queue oldest first with a count; one sent while no browser is open shows when the board is next opened, and pending ones are kept in `.tabula/invitations/` across restarts. The answer goes back to `tabula invite --wait`, `tabula invitations` and `tabula watch`. On the read-only address Follow only moves that view and the answer stays in that browser |

## Citations

A code block (`tabula code add <id> --file script.py`, or `--text "<code>" --lang python`) is a text block shown as code: highlighted by [highlight.js](https://highlightjs.org) (BSD-3-Clause) under a caption naming its file (or its title, or its language), following the file as it changes; the language comes from the file's extension or `--lang`. Double-click an inline one to edit it. A press on its text selects text (drag, double-click a word, Cmd/Ctrl+C copies); a press anywhere else on the card (caption, margins, the space after a line) selects, moves and resizes it. A line wider than the card wraps and goes on at its own indentation; the right panel's settings switch wrapping off (remembered per browser), and a long line then scrolls sideways.

A text block is Markdown (lists, headings, tables, code, footnotes, `$math$`) and reads citations in any form:
`[@doi:10.1126/sciadv.ade1473]`, `[@a; @b, p. 5]` (pandoc), a bare DOI or doi.org address, `arXiv:2401.12345`, `pmid:123`,
`PMC123`, `isbn:...`, `wikidata:Q...`, `[@pb:<paperbank id>]`, a key from `references.bib`, or an author-year key
(`[@Evans2022]`) that matches exactly one library paper. Each shows as its author and year; a click shows the full
reference, the DOI, the library PDF and a button that puts the paper on the board; the block ends with its reference
list. Identifiers are resolved with Citation.js (DOI content negotiation, PubMed, Google Books and Open Library, Wikidata)
and kept; nothing is guessed: a key that matches two library papers is refused. `tabula refs [--format ris]` exports
every citation of the board.

## For agents

`skill/SKILL.md` is the agent manual: `tabula manual` prints it and `tabula skill install [--claude|--agents|--dir DIR]` installs it as the skill `tabula` (default `~/.claude/skills/tabula`). `skill/llms.txt` is the short link list.

## Check

`bun test/e2e.ts`, `bun test/workspace.ts` and `bun test/invitations.ts` (set `TABULA_PYTHON` to any Python 3) builds a board in a temporary folder through the CLI, drives it in headless Chromium and prints one line per check: rendering, controls as cards, charts and their live reference lines with no rerun, reruns, binding, dragging, the pages panel, zoom, pinch, trackpad pan over cards and frames, the page never scrolling, a click handing a card the scroll, text blocks (one shown from a file saving into it, words laid out at the zoom), Markdown and citations, the round page buttons of the shut pages panel, code blocks following their file, content height and the cards below moving, a smart card keeping the wheel and the right button, the page grid (snapping, refused overlaps, a plan passing through an overlap, `space` by card and by line, reflow inside a section, a section moved with its cards, a cut-off card growing once room is made, a user's drag snapping and overlapping, `check`'s near-miss, gap, crosses-section and one-line off-screen, `migrate-grid`), posters of 42 WebGL cards (served, warm-up of the cards on screen, the panel's setting that warms every card of a page, hover mounts a live frame, a card leaving the screen returns to the poster, a large card in view stays live, a sleeping card shows its own last view, regenerated on a new output, settle and shot still live), popouts, buttons and Back, search, delete and undo, `outline`, `check`, `apply`, comments with screenshots, `watch`, reload, stop; and invitations (a card on another page followed, ringed and in view, declined by Not now, Escape and a click outside, two queued with a count, one sent with no browser open shown on load, `--wait` printing followed, declined and timeout, the read-only address, an iPad mini screen, `watch` lines, a server restart).

## Design references

- Cards of every media handled alike, boards within boards, columns: Muse ([Muse for Mac](https://allume.com/memos/2022-03-muse-for-mac/)), Milanote ([cards, columns, lines](https://scarebear.org/blog/milanote-one-of-my-favourite-finds-in-2020/)).
- Drop anything onto a zooming canvas, PDFs and web pages in place: Kosmik ([Ness Labs interview](https://nesslabs.com/kosmik-featured-tool), [Kosmik vs Milanote](https://www.kosmik.app/blog/kosmik-vs-milanote)).
- Sections, arrows between cards, global search, a card's location on a whiteboard, citations back to the source: Heptabase ([fundamental elements](https://wiki.heptabase.com/fundamental-elements), [interface logic](https://wiki.heptabase.com/user-interface-logic)).
- One card one concept, expand for details, the whole card clickable: [Cards design pattern](https://ui-patterns.com/patterns/cards).
- Citations from any identifier to a formatted reference: [Citation.js](https://citation.js.org/) (Willighagen, PeerJ CS 2019).
- Drawing mode: freehand strokes by [perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT; pressure from a stylus, simulated from speed otherwise, outline filled as an SVG path after its README's `getSvgPathFromStroke`); a draw tool beside the selection tools, an eraser that takes whole strokes and fades them while it passes, after [tldraw](https://tldraw.dev/) ([draw and eraser tools](https://tldraw.dev/docs/tools)); fingers pan once a pencil has drawn, after Excalidraw's pen mode ([Excalidraw](https://github.com/excalidraw/excalidraw)); the palette is step 9 of [Radix Colors](https://www.radix-ui.com/colors).
- Invitations: the dialog follows WAI-ARIA's [alert dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/) (focus moves to the default action and stays inside, Escape cancels) and Apple's [alerts](https://developer.apple.com/design/human-interface-guidelines/alerts) (one clear default action beside a cancel, a short message); bringing someone to a place on the canvas is after Figma's [spotlight](https://help.figma.com/hc/en-us/articles/360040322673-Present-to-collaborators-using-spotlight), and the flight to the target after tldraw's [`zoomToBounds`](https://tldraw.dev/reference/editor/Editor).
- Controls: Base UI's Slider, RadioGroup and Select (https://base-ui.com/react/components/slider, https://base-ui.com/react/components/radio-group, https://base-ui.com/react/components/select), styled after Apple's segmented control (https://developer.apple.com/design/human-interface-guidelines/segmented-controls) and WAI-ARIA's radio group (https://www.w3.org/WAI/ARIA/apg/patterns/radio/); Base UI (MIT) is unstyled, so the controls take tabula's tokens, and its slider keeps a real `<input type="range">` and its select a listbox, so keyboards, screen readers and touch work as they do natively. A control card and a button card have no frame of their own: a surface is declared once, never a box in a box (the user's comment on the "Type" control of the board "ALF kinetics", 2026-12-02).

## Why chart cards use Observable Plot

Chosen on 2026-11-26 against the needs of a manuscript figure (the nature-figure skill): mixed series kinds on one pair of axes, a solid `y = x` line beside scatter points, small markers and a small legend, log axes, error bars and shaded bands, left and bottom spines only with no grid, Arial at 7 to 11 pt, and LaTeX in labels. MUI X Charts could not draw a sloped reference line beside a scatter series and set large markers and legends.

| Library | Fit |
|---|---|
| Observable Plot (chosen) | Marks layer freely on shared scales (dot, line, area, bar, rule, link, custom render functions); output is SVG with editable text, like the SVG-first export the figure skill asks for; log scales, error ticks, no grid by default; ISC licence |
| uPlot | Fastest canvas charts, but built for time series; no free layering of scatter and sloped lines; canvas output |
| Plotly.js | Broad scientific coverage and WebGL for very large scatters, but a 3 MB bundle and its own house look |
| Vega-Lite | Declarative grammar with layering, but a second JSON language to learn and a heavier runtime |

References: [Observable Plot marks](https://observablehq.com/plot/features/marks), [Observable Plot scales](https://observablehq.com/plot/features/scales), [uPlot](https://leeoniya.github.io/uPlot), [TanStack charts comparison](https://tanstack.com/charts/latest/docs/comparison), [Plotly.js alternatives](https://lightningchart.com/blog/7-best-plotly-js-alternatives-in-2026-faster-lighter-no-context-limits/).
