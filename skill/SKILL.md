---
name: canvae
description: Build and drive a canvae board: a mood board of live cards (charts, tables, images, HTML, Markdown text blocks with citations, PDFs, videos, papers, buttons, links, sections, arrows, slider and select controls) on titled pages, built in one call with `canvae apply` and checked with `canvae outline` and `canvae check`, where page variables rerun or move the cards that depend on them, the user's region comments reach you through `canvae watch`, and `canvae invite` brings the user to what matters. Use when the user asks for a board, a canvas, a moodboard or a linked workspace of plots, tables and viewers, mentions canvae or board.json, or comments on a board.
---

# Building a canvae board

A board is a folder (`board.json`, one folder per page, one folder per card) served by `canvae serve` and opened on the
user's machine with `canvae open`. Everything you do goes through the `canvae` command while the server runs, so the
user sees each change at once. Every refusal says on stderr `canvae: what was wrong`, `Fix: the command` and, where a
topic explains it, `Guide: canvae skill <topic>`, and exits 2. `canvae --help` lists every verb.

This first part is what `canvae skill` prints. `canvae skill TOPIC` prints one topic of the list at its end in full,
`canvae skill all` everything; read the topic before you do its kind of work.

## See what is there

```bash
canvae boards                                       # every board of the workspace: token, title, project, archived
canvae outline                                      # one line per card: id, kind, box, stack, step, link, state, figure number ("Fig. 3.") as the board shows it
canvae comments --open                              # the Queue: comments waiting for an agent, in the user's order, top first
canvae search "barrier"                             # cards of every board by their words; runs anywhere in the workspace
canvae new --title "NEB bands"                      # a new board in the workspace you stand in, from any other folder in the default one (the app's; `canvae home` starts it)
```

The board is `--board <dir or token>`, else `$CANVAE_BOARD`, else the nearest folder above the working directory holding
`board.json`.

## Build, wait, check, look

Build or change a whole board with one plan file (`canvae skill plan`):

```bash
canvae apply plan.json --wait      # prints what was made, changed, removed, then waits until every script is over and names the failed cards
canvae wait [--page P] [--timeout S]   # the same wait on its own: exit 1 if a card failed, 3 if S seconds passed first
canvae refresh --stale [--wait]    # run again only the cards whose recorded inputs changed
canvae settle                      # load every page headless so each card takes the height of its content
canvae check                       # overlaps, cut-off content, broken links, failed or stale cards and more, each with its fix; exit 1 if any
canvae space --at <card> --right N | --down N   # make room
canvae trace                       # each script card's script and inputs, and what changed since it ran
canvae shot --page bands [--card energy]   # a PNG of the page or one card, as the user sees it
```

The plan is the board's single source: change the plan and re-apply it, so a re-apply never brings back what was
removed by hand. Wait for the scripts with `--wait` or `canvae wait`, never by a loop of your own: only cards with a
script report a finished run. Then, with no browser open, run `canvae settle` before `canvae check`: text heights are only
measured when a browser loads a page. Read `outline` and `check`, not `show`, unless you need the full JSON. Look at a
`shot` of every page before telling the user a board is done.

## Changing a board

```bash
canvae var set image 12
canvae card set energy --script energy.py           # new script: reruns
canvae card set energy --x 0 --y 0 --w 800 --h 500  # move or resize
canvae card set bands --table-style '{"border": "grid"}' --column-widths 160,auto  # a table's look
canvae text set note --text "..."
canvae card rm note                                 # any card; it goes to the trash (canvae card restore note)
canvae card copy energy --to-page other --x 12 --y 0   # a full copy: folder, every field; id energy_copy (or --as)
canvae card run energy                              # rerun, ignoring the cache
canvae show                                         # the whole board as JSON (prefer canvae outline)
```

## Answer the user's comments

The user draws a box over cards, clicks one card (the comment is then about that card alone), or writes on the whole
page from the panel (its `region` is null). Keep `canvae watch` running while you work on a board: it first prints
the comments that already wait for you, then one JSON line per comment or reply the user writes, with the pictures of what
the user saw (`shot`, `view`) and what the box covers (`canvae skill comments`). Do the work, then answer in the thread:

```bash
canvae watch                                        # blocks; exit 2 when the server stops: start it again, then watch again
canvae watch --once --since <at>                    # returns after what the user changed since the last line's "at", or their next action
canvae comment reply <id> --text "Widened the table to 800 and sorted it by barrier"
canvae comment add --text "..." [--region X,Y,W,H]    # your own comment; no region means the whole page
```

Work the Queue top first: the user orders it by dragging on the Board tab. Only the user resolves a comment; your reply
marks it answered. A held comment is parked by the user: leave it until it is back in the Queue (a reply to it is
refused).

## Find where a number comes from

The script that drew a card is kept in the card's folder with the sha256 of that script and of every data file it lists
as an input. `canvae trace` lists them, `canvae check` names a card whose data changed after it ran (`stale`), and
`canvae refresh --stale` reruns exactly those. So every script prints `"inputs"`, and every number in a text card comes
from a card's `"values"` (`{{card.zr_gain}}`), never typed (`canvae skill scripts`).

## Name a place

A page is `<page>`, a card `<page>/<card>`, and on another board of the workspace `<board token>/<page>/<card>`; a
`--link`, a Markdown link and `canvae invite --to` take these. The user's Copy page reference pastes as `canvae page
<board id>/<page id>: "<page title>" ...`: run the command it ends with. When the user names "group 3"
(or "group 2.1") or "Fig. 2", find it in `canvae outline`. To show the user a place, `canvae invite`.

## Rules

- Draw every chart as a chart card, never with matplotlib, plotly, seaborn or any other Python plotting library.
- Show each structure as its own card, a cavitas viewer with a cover, never a `cavitas.Split(...)`.
- You may not overlap a card; leave the cards `outline` calls `user-placed`, and the user's column widths, where the user put them.
- Never copy a card by hand (`canvae card copy`), never edit `numbers.json`, never type a number into a section's title.
- Never delete a board's folder; archive it (`canvae board archive`).
- Only the user renumbers figures and groups.
- One writer per board: before changing a board another session is working on, agree who writes, and say when you are
  done.

## Topics

| `canvae skill ...` | Holds |
|---|---|
| `charts` | the chart card's JSON: lines, scatter, bars, axes, bands, reference lines that follow a variable |
| `structures` | cavitas viewers: one per card, covers, energies, panels |
| `look` | the paper look, figure numbers, clear cards |
| `dense` | pages read at 120% zoom: small cards, full-size text, gaps, borders |
| `workspaces` | the workspace folder, projects, opening on the user's machine |
| `plan` | the plan file of `canvae apply`, page order, folders |
| `grid` | the page grid, making room, columns, sections, arrows, threads, stacks, groups, steps |
| `cards` | every card kind and its command, links, collapsed cards, copies, the trash |
| `citations` | citation forms, `canvae refs` |
| `variables` | sliders, choices and multis, and their control cards |
| `scripts` | what a card script reads and prints, `inputs`, `values`, depends and bind, covers and triggers, live frames |
| `tables` | column widths and table styles |
| `comments` | every field of a comment's line: camera, regions, what the box covers inside a card |
| `invitations` | `canvae invite`: bring the user to a page, card or region, and wait for the answer |
| `browser` | what the user does in the browser, gestures over HTML cards, drawings |
| `read-only` | `canvae link`, the address that changes nothing |
| `science` | how the user's science boards are built, page by page |

## charts: Charts are chart cards, never Python plots

**Draw every chart as a chart card: the script prints the data, the browser draws it (Observable Plot, SVG). Never draw a chart
with matplotlib, plotly, seaborn or any other Python plotting library.** Python plotting is slow: importing matplotlib
and saving a figure costs seconds on every run, and a card that reruns on each slider step stalls the board. A chart
card's script runs once, prints numbers, and its marker lines follow the slider in the browser with no rerun at all.
An image card is for pictures that are not charts (a rendered structure, a micrograph).

```python
import json, sys
request = json.load(sys.stdin)
print(json.dumps({"chart": {
    "kind": "line",                                        # line, scatter or bar
    "x": {"label": "NEB image", "data": list(range(21))},  # line and bar: x.data; scatter: each series' points
    "y": {"label": "E - E0 (eV)"},
    "series": [{"label": "CO2 hop", "data": energies}],    # data aligned with x.data; null for a gap
    "lines": [{"x": {"$var": "image"}}],                   # a reference line that follows the variable `image`
}}))
```

A scatter series is `{"label", "points": [{"x", "y"}, ...]}`; a point may carry `"ey"` for an error bar. Each series may set
its own `"kind"` (`line`, `scatter`, `bar`), so scatter points, a fitted line and bars share one pair of axes; a line
series takes `data` aligned with `x.data`, or `points`. A line series with `"lo"` and `"hi"` (aligned with `data`) gets a
shaded band. Per series: `color`, `size` (marker radius in px, default 2), `width` (line width in px, default 1.25),
`"dash": true`, `"marker": true | false` (line markers; default on up to 60 points), `opacity`.

An axis takes `label`, `min`, `max` and `"log": true`. Axis labels and series labels render `$...$` as LaTeX
(`"$E_\\mathrm{DFT}$ (eV atom$^{-1}$)"`). A reference line is `{"x": number | {"$var": name}}`, `{"y": ...}`, or a
sloped line `{"slope": 1, "intercept": 0}` across the whole frame (the parity diagonal), each with optional `label`,
`"dash": true` and `color`. A `$var` must be a variable of the card's page; the server refuses the output otherwise,
naming it. A multi variable's list draws no line.

Chart options: `"equal": true` gives both axes the same range and a square frame (parity plots); `"legend"`:
`bottom` (default when there are two or more series), `top` or `none`; `"font"`: text size in px (default 11);
`"grid": true` adds grid lines (off by default).

```python
print(json.dumps({"chart": {
    "kind": "scatter", "equal": True,
    "x": {"label": "$E_\\mathrm{DFT}$ (eV atom$^{-1}$)"}, "y": {"label": "$E_\\mathrm{MACE}$ (eV atom$^{-1}$)"},
    "series": [{"label": "train", "points": train, "size": 1.5, "opacity": 0.5}, {"label": "test", "points": test, "size": 1.5}],
    "lines": [{"slope": 1}],
}}))
```

## structures: Structures: one cavitas panel per card, never a Split

**Show each structure as its own card: a script card that exports one `cavitas.View(...)` and prints `{"html": "view.html"}`. Never put a `cavitas.Split(...)` on a board** (user, 2026-11-23). A Split locks its panes inside one card, so they cannot be moved, resized, commented on or set beside their own chart, and a page cannot spread a large set of structures out as a mood board does.

Panels that are compared still move together, as a Split's panes do: rotation, pan, zoom and play are bonded across the cards, and one control card on the page drives them. cavitas does not link separate cards yet (the link and the control card are wanted cavitas features). Until it does, give compared panels the same `camera_view` and `camera_projection` so they start from the same view.

```python
view = cavitas.View(atoms, title="Zr centred, current", camera_view="x", camera_projection="orthographic", height=520)
view.export(Path(request["out_dir"]) / "view.html")
print(json.dumps({"html": "view.html"}))
```

**Every cavitas viewer is a smart card with a cover and the Open button** (user, 2026-12-02). The script writes a still beside the HTML and names it (`{"html": "view.html", "cover": "trace.png"}`), and the card is a trigger card (`"trigger": true` in a plan, `--trigger` on the command line), so the page shows the picture with canvae's Open pill and loads the live viewer only when clicked (see "Cover and trigger" in `canvae skill scripts`). Never build a toggle button of your own inside the HTML. **A NEB band's cover is its trace by default:** `cavitas.trace_band(<the band's image CIFs, in order>, out_dir / "trace.png", camera_view=...)`; when it refuses for too many poses, raise `shift=` or `turn=`. An MD run's cover is the trace of its guest. Another picture (a map, a labelled still) is the cover only when the user asks for it. **Write a cover at least twice the card's width in pixels**, so it is as sharp as the live viewer on a retina screen: cavitas's stills already draw at `scale=2` (`save_frames`, `save_trace`, `trace_band`), so give them `size=(<card width>, <height>)` or larger, and `scale=3` for a board read zoomed in; `canvae check` reports a PNG cover narrower than that (`low-res-cover`) with the size to write.

Every cavitas viewer on a board follows three defaults (user, 2026-11-24):

- **It carries the energy of every frame in its properties.** Pass `properties={"energy": [...]}` (one value per frame, eV) unless the frames already carry it (an ASE calculator, `info["energy"]`, a pymatgen `Vasprun`); a viewer whose Properties panel says "These frames carry no energy" is not done.
- **The settings panel starts closed:** `panel_open=False`.
- **Buttons hidden until the pointer is over the viewer:** `chrome_on_hover=True` (keep `show_chrome` on). The buttons fade in on hover and out when the pointer leaves, so play, frame steps and the panel toggle stay reachable; `show_chrome=False` removes them for good and is not used.

```python
view = cavitas.View(trajectory, properties={"energy": energies}, panel_open=False, chrome_on_hover=True, camera_view="x", camera_projection="orthographic", height=560)
```

## look: The paper look

`canvae board set --look paper` draws cards as figures in a paper: no border, background or title bar, a white page,
the title as a caption above the content. `canvae board set --figure-numbers` captions every figure card (charts,
images, viewers, tables, embeds) "Fig. 1.", "Fig. 2." across the board, first in page order and top to bottom, then each figure keeps its number; text cards,
buttons and controls are not numbered. Science boards use both.

**Clear cards.** In the paper look every script card and HTML embed is clear by default: it has no fill of its own, so wherever its content is transparent the page or the section's tint shows through, on every path: the cover, the server's poster (rendered with a transparent background where the page has none), the live frame and the picture kept when a frame goes to sleep. So a cavitas viewer made with `show_background=False` and a transparent cover (`cavitas.save_frames(..., transparent=True)` or a trace) sits on a section with no white box. Text cards, tables and charts keep their look. `--clear` (`"clear": true` in a plan) makes a card clear in the cards look too; `--no-clear` (`"clear": false`) gives it the paper fill in either look, and `"clear": null` in a plan goes back to the look's default. A popout (a collapsed card opened) keeps its fill, since it floats over other cards. An HTML page that declares a `color-scheme` other than the board's is painted opaque by the browser, so leave `color-scheme` unset in a clear card's page (how a frame shows through: an iframe is transparent unless its page or a differing `color-scheme` paints it, https://drafts.csswg.org/css-color-adjust-1/#color-scheme-effect; the poster render: Playwright's `omitBackground`, https://playwright.dev/docs/api/class-page#page-screenshot).

## dense: Dense pages: the user reads at 120% zoom

The user reads a board at 120% browser zoom (user, 2026-11-26: "at 120% zoom I get the best font size reading but I am barely having any info"), so a page must carry its information in little space while its text stays at full size. These rules come from the redesign of the VASP page of the board "Global minimum of the collaboration hosts":

- **Small cards, full-size text.** Size cards for content, not for air: when a page feels empty at 120%, cut every card to half its width and height (or less) and scale the positions by the same factor, so the layout stays and the text keeps its size. A structure viewer can go to 150 x 150 and an MD viewer to 320 x 310.
- **A section fills one screen at 120%**, about 1184 x 656 page units on a 1440 x 810 screen: a grid of charts sized so the whole section is seen at once with nothing else needed (user, 2026-11-26, on the PXRD grid: "see how this one can be improved with display in full screen at 120%").
- **One gap, 8.** Cards sit 8 apart; on a board with a grid, cards in a section sit on the section's box edges (its columns) and 32 below its top, and canvae draws the frame 8 outside that box, so the margin is drawn, not placed. Card captions, section titles and text cards then share the same left edge; nothing is indented on its own.
- **Square, thin, the same border everywhere.** Cards, sections, code blocks, controls and buttons all have a 2 px corner; cards and code blocks share the same thin line, sections read by level (a top-level section a faint ground with no line, a section inside it an ink frame with no fill, deeper a grey frame), while a control card and a button card have no frame of their own (the control's tinted track or the button's ink face is their only surface) (canvae's default since 2026-11-26: `--radius-card: 2px`, caption strip 20 px, section title 13 px on a frame and 16 px on a ground, one line, chart padding 2 px, table cells 3/6 px, no padding on paper text cards). Never bring back rounded pills or 16 px corners.
- **No legend under each chart of a grid.** A grid of charts that share series gets one key line above the grid (which colour is what, and any offset each curve is raised by), the chart's own differences go into its caption, and every chart sets `"legend": "none"`. Axis labels are short and in LaTeX (`$2\\theta$ ($^\\circ$)`, "Normalised intensity"), so the plot takes most of the card.
- **A script that draws its own SVG draws it at the card's size.** An HTML chart with a fixed viewBox scales its text down with the card (a 540-wide viewBox in a 276-wide card gives 5 px text): set the viewBox to the card's width and height and keep the text at 11 px, leaving room for labels at the right edge. A cavitas view's `height` is the card height minus the 20 px caption.
- **Headings inside sections are bold paragraphs** (`**Zr**`, 20 high), not `###`, which needs 30 px and is clipped in a dense row.
- **Text that will not fit at half size scrolls inside its card** (`--fixed` at the halved height) rather than growing past its neighbours; say which cards scroll.

## workspaces: Workspaces and projects

Boards usually live in a workspace (a folder with `canvae.json`; boards under `boards/`, grouped into project folders).
One server serves it: the home page at `/`, each board at `/<token>/`. `canvae serve` and `canvae open` in a board's
folder find the workspace above it; `canvae open` opens that board, and `canvae open` at the workspace root opens
the home page. In a plain ssh terminal (no VS Code) `canvae`, `canvae home` and `canvae open` ask `folio opener` on
the user's machine at once through the session's return channel (`~/.folio/opener.json`), and without that channel
print the link and the ssh config lines that make it at once; in a VS Code terminal they open through VS Code. `canvae new --title T [--into PROJECT]` makes a board in the running workspace; `canvae project
create "<name>"`, `canvae board move --into <project> | --out`, `canvae board archive`, `canvae boards`. A page is
deleted with `canvae page rm <id>` (its folder goes to the board's `.canvae/trash/`). Never delete a board's folder;
archive it.

## plan: A board in one call

Build or change a whole board with one plan file: pages, variables, stacks, cards and arrows. Cards that exist are
changed, new ones made; with `--prune` the cards a listed page holds but the plan does not go to the trash. Paths in the
plan (`script`, `html`, `file`, `source`) are relative to the plan file.

```json
{"pages": [{"id": "bands", "title": "Four bands",
  "variables": {"image": {"type": "number", "min": 0, "max": 20, "value": 0}},
  "stacks": {"left": {"gap": 24}},
  "cards": [
    {"id": "h1", "text": "## Barriers", "stack": "left", "x": 0, "y": 0, "w": 640},
    {"id": "energy", "title": "Energy along each band", "script": "energy.py", "depends": ["image"], "stack": "left"},
    {"id": "notes", "source": "notes.md", "stack": "left"},
    {"id": "viewer", "title": "Band viewer", "html": "viewer.html", "rightOf": "energy", "collapsed": true},
    {"id": "paper", "cite": "10.1126/sciadv.ade1473", "rightOf": "h1"},
    {"id": "next", "button": "Next: the MD runs", "link": "md", "below": "paper"}
  ],
  "arrows": [{"from": "energy", "to": "paper", "label": "compare"}]}]}
```

`canvae page move <id> --before <id> | --last` reorders
pages. Folders group pages in the rail (one level): `canvae folder add <id> --title T`, `folder set | move | rm` (its pages
stay), `canvae page add <id> --title T --into <folder>`, `canvae page move <id> --into <folder> | --out`; a plan takes
`"folders": [{"id", "title", "pages": [...]}]` beside `"pages"`. In the browser a page dropped on a folder's title goes into
that folder, and dropped among loose pages it leaves its folder. A page must fit one screen: `"screen": {"w": 1440, "h": 810}` in `board.json` is the default `check` uses.

`canvae check` reports overlaps, cut-off content, the page past the screen, cards or sections across a section (never one nested wholly inside), near-miss edges, uneven gaps, off-grid boxes, non-standard spans, broken links, failed or stale cards, unresolved values, missing files, citations, PNG covers narrower than twice the card (low-res-cover); each with its fix; exit 1 if any (the user's own overlaps are listed apart and do not count).

## grid: Placing cards: the page grid

Every board has a page grid (`"grid"` in `board.json`; `canvae migrate-grid` puts an older board on it): 12 columns of
96 with 24 gutters and 12 margins tile the 1440-wide screen, and every y and height is a multiple of the 8-unit row.
Column k (0-based) starts at x = 12 + 120 k; the columns repeat past the screen at the same pitch.

| Span | Width | Use |
|---|---|---|
| 3 | 336 | a small chart, a term card, a narrow text block |
| 4 | 456 | a cavitas panel (4 columns × at least 456 high), a standard chart |
| 6 | 696 | a wide chart, a two-panel comparison |
| 8 | 936 | a page headline, a long text block (keep its text at 560 or less) |
| 12 | 1416 | a full-width section |

- Your boxes snap to the grid: x to the nearest column line, y and h to the row, w to the nearest standard span. Give
  spans and columns, not pixels you then hope survive.
- You may not overlap a card. `card add`, `card set`, `apply` and `var add` refuse a box that would, naming the cards in
  the way, the nearest free cell of the same size, and the `canvae space` command that makes room. A plan is checked as a
  whole before anything is written, so it may pass through an overlap on its way to a clean end.
- Make room with `canvae space --at <card> --right N` (every card and section right of that card whose rows meet its
  rows moves N columns right) or `--down N` (every card below it whose columns meet its columns moves N rows down);
  `--at col:N` or `--at row:N` moves everything past that line. A moved section takes its cards. Nothing else moves,
  and the user can undo it in the browser.
- The user's drags and resizes snap to the grid and may overlap: such a card is marked `"placed": "user"`, `outline`
  says `user-placed`, and `check` lists its overlaps apart. Leave those cards where the user put them.
- Reflow stays inside its container. A card takes the height of its content, but a card that grows pushes only the cards
  of its own section (the section grows into free space below it) or its stack, never a neighbour that merely shares its
  width. With no room below, it keeps its height, scrolls inside its cells, and `check` reports it `cut-off` with the
  `canvae space --at <card> --down N` that frees it; it grows as soon as the room is there. So put a column of cards
  whose heights come from their content in a stack, and leave room under a card that will grow.
- `--below <card>`, `--right-of <card>` (`below`, `rightOf` in a plan) or `--stack <name>` (the foot of that column)
  still place a card one gutter away; without any, a card goes below every card of the page. `--fixed` keeps a set `--h`
  (charts, viewers that fill their frame).
- Keep every position in the board's one plan file, and change the layout by changing the plan and re-applying it.

Sources: Material Design's 12-column grid and 8 dp baseline (https://m2.material.io/design/layout/responsive-layout-grid.html),
Tableau's tiled and floating items (https://help.tableau.com/current/pro/desktop/en-us/dashboards_organize_floatingandtiled.htm),
Grafana's `gridPos` (https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/view-dashboard-json-model/),
react-grid-layout's collision rules (https://github.com/react-grid-layout/react-grid-layout), the Nature figure guide
(https://research-figure-guide.nature.com/figures/building-and-exporting-figure-panels/).

- Columns: `canvae stack set <name> a,b,c [--gap 24]` lines cards up in that order; `canvae stack rm <name>` frees them.
  `canvae arrange a,b,c,d,e --columns 2` deals cards into columns, each into the shortest (a masonry layout).
- Sections: `canvae section add <id> --title "..." --x --y --w --h` draws a titled region behind cards; moving it (by a
  drag, `section set --x --y` or `space`) moves the cards inside, and a card that grows inside it moves only its cards.
  `check` reports a card that lies partly inside a section (`crosses-section`).
  Every section carries a group number, written in front of its title on the board (`3. Unit cell fixed`) and in `outline`, as a figure number is. No flag turns it on. A section keeps its number for good, wherever it moves; a new one takes the next free number, and a deleted number is not given again. The numbers are kept in the board's `numbers.json`, which the server writes: never edit it. Only the user renumbers, with Renumber in the right panel's settings. Never type a number into a section's title, and when the user names "group 3" (or "group 2.1"), find it in `canvae outline`.
- Section look and margin: a section's frame (its fill, its line and its title) is drawn outset from its box on a board with a grid: 8 outside the box of a section that holds no section, 8 more for each level of sections it holds, so an outer section's line always stands 8 outside its inner sections' lines even where their boxes share an edge. Place cards on the grid at the box's edges and let the frame breathe; the title stays in the box's top 24 band, its words on the cards' left edge (12 below a leaf's frame line, 8 above the cards). A frame keeps 8 from every other frame and from every card outside its section: `card add`, `section add`, `set` and a plan refuse a box that would come closer (naming the `canvae space` command that makes room), a top-level section grows only while its frame keeps that gap, and `check` reports a clash as `section-margin` with the same command. `section add --in` places a nested section 40 below its parent's top (title band, then its own margin). So sections in neighbouring columns (a gutter, 24, apart) keep 8 between their frames when neither holds a section; a section that holds sections needs one more column (or 2 rows) of room beside another section. A board with no grid draws frames on the boxes, as it was laid out. Sections read by level, with no flags: a top-level section is a ground (a faint tint, no line), a section inside it a frame (no fill, a 1 px ink line), a section deeper still a lighter frame (no fill, a grey hairline); titles are 16 px on a ground, 13 px on a frame. A nested section draws over its parent; a selected section's outline and handles sit on its frame. Each section may override its level's look: `--fill none|tint|<CSS colour>` (`none` has no fill, so the page or the outer section shows through; `tint` is the ground's faint tint), `--border none|line|<CSS colour>` (`#000` a black line; `line` the thin grey hairline; `none` no line) and `--border-width N` (px, default 1, at most 16), on `section add` and `section set`, `"fill"`, `"border"`, `"borderWidth"` on a section in a plan (`null` goes back to the level's look). Corners stay 2 px. An unknown value is refused by name; only a section takes a look. `outline` shows it (`fill none  border #000`). The user's "a big group with small groups inside, no background, black border" is the default: nest the small sections inside the big one (`section add --in`) and set no look. A selected group (Ctrl/Cmd+G) is framed on the same ladder (8 outside its cards, 8 more per level of groups it holds, 2 px corners, nested groups lighter, only the outermost named), in the selection blue. A right-click anywhere on the board opens no browser menu; a field being typed in, selected text and a live card's iframe keep their own.
- Nested sections: a section whose box lies wholly inside another section is nested in it (its parent is the smallest section holding it); nothing else marks it. Make one with `canvae section add <id> --title T --in <outer> [--x --y --w --h]` (`"in": "<outer>"` on the card in a plan; without a box it takes the outer's width below what the outer already holds; a box that would not lie wholly inside is refused with the `section set <outer> --h N` that makes room), or simply give it a box inside the outer. Nested sections number within their parent (`2.1 Zr`, `2.2 Ti` inside `2. Unit cell`, `2.1.1` a level deeper) and `outline` indents every card and section under its innermost section. Moving the outer (drag, `section set`, `space`) moves the inner sections and all their cards. A card that grows pushes only the cards of its innermost section; that section grows and pushes the cards below it in its parent, and so on up; a top-level section grows only into free space. `check` never reports a section nested wholly inside another, and reports one that lies partly inside another as `crosses-section`. A section's width is any whole number of columns, so it can frame a row of cards wider than one screen: `--span N` (`"span": N` in a plan; 22 columns is 2616 wide) or a `--w` that snaps to the nearest whole span; `check`'s `span` line is for other cards only.
- Arrows: `canvae arrow add <from> <to> [--title label]`, `canvae arrow rm <id>` (ids in `outline`).
- Threads: `canvae thread add <id> --title T [--after THREAD | --first] [--page P]` makes a column (a topic or subtopic) with its title as a header; `thread set <id> --title T`, `thread rm <id>` (its items go to the thread before it), `thread move <id> --after THREAD | --first`. Along y a thread holds an ordered list of items: a group, or a card in no group (a group of one); put one there with `canvae group add ... --thread T [--after ITEM]`, `group move <id> --thread T [--after ITEM]` or `card set <id> --thread T [--after ITEM]`. The server places everything (x from the thread order and each thread's widest item; y from the item order; a group's frame fits around its cards, which keep their places relative to each other): a card that grows pushes only its group, only the items below it in the same thread move, and a thread that widens moves the threads to its right. A card in a thread refuses `--x`/`--y`. A page without threads keeps free placement; on a threaded page every card in no group is adopted into the last thread. A plan takes `"threads": [{"id": "t1", "title": "...", "groups": ["g1", "card-id"]}]` per page, in order, and `--prune` removes the threads the plan no longer lists. `outline` shows thread > group > card; `check` reports no overlap between items laid out by threads. Browser: a card or group the user drags stays where it is dropped, and the drag ends the page's threads (the page becomes free placement on the grid, groups kept); a thread header drag reorders the threads; the settings (gear) button "Auto align" tidies the page once on request (`POST /api/pages/<page>/align`): every item (a section with its cards, a group, a stack or a lone card) keeps its grid column and rises in order of its top until it meets the item above it, a gutter apart, after iOS widgets (https://developer.apple.com/design/human-interface-guidelines/widgets) and react-grid-layout's vertical compaction; Alt+Left/Right moves the selected group between threads, Alt+Up/Down within its thread. Use threads to keep a large board tidy: one thread per topic, one group per figure-with-its-note. References: Figma auto layout (https://help.figma.com/hc/en-us/articles/360040451373), react-grid-layout (https://github.com/react-grid-layout/react-grid-layout).
- Stacks keep their stored order (`stack set`, `arrange` and a drag within the column write it), so moving the head card moves the column and never puts a member above its heading. `canvae settle` measures every card, also those far outside the viewport.
- Groups: `canvae group add <id> <a,b,c> [--title T]` makes cards select and move together, as grouped objects in a slide
  editor (a card or group is a member of at most one group; a group holds two or more members; removing a card takes it out of its group).
  Groups nest: a member that names a group puts that group inside the new one (`canvae group add figure pair,caption`), and a
  plan lists `"groups": [{"id": "figure", "cards": ["caption"], "groups": ["pair"]}, {"id": "pair", "cards": ["a", "b"]}]`
  (any order; a group that would hold a group around it is refused). `canvae group rm <id>` takes one level apart (its cards
  and inner groups go to the group that held it); `canvae group move <id> --x X --y Y` moves every card of it, nested ones
  included, by the same offset so the group's top-left lands there. `outline` shows each card's chain (`group pair in figure`)
  and each group with the groups it holds, indented; `--prune` dissolves the groups the plan no longer lists. On a threaded
  page an item is a top-level group with everything in it; move the outermost group, never an inner one, between threads.
  References: Figma's groups (https://help.figma.com/hc/en-us/articles/360039832054-The-difference-between-frames-and-groups),
  Excalidraw's `groupIds`, innermost to outermost (https://github.com/excalidraw/excalidraw).
- Steps: `--step N` on cards gives the page a reading order; the user walks it with the arrow keys.

## cards: Card kinds

| Kind | Command | Shows |
|---|---|---|
| script | `card add <id> --script s.py` | its output: chart, table, image or HTML (`canvae skill scripts`) |
| static page | `card add <id> --html page.html` | an HTML file, followed: the card reloads when the file changes |
| text | `text add <id> --text "<markdown>"` or `--file notes.md` | Markdown with citations (`canvae skill citations`); `--file` follows the file, and a double-click edit on the board writes into it |
| code | `code add <id> --file script.py` or `--text "<code>" --lang python` | the code highlighted under its file's name (highlight.js); `--file` follows the file; the language comes from the extension or `--lang` |
| embed | `embed add <id> --file x.pdf` or `--url <address>` | a PDF, image, video, YouTube video, or a link preview of any page; a model file (`.onnx`, `.pt`, `.pth`, `.pt2`, `.tflite`, `.keras`, `.h5`, `.safetensors`, `.gguf` and the other formats netron reads) is drawn layer by layer in netron: every operation (convolution, ReLU, linear, ...) as a box with its weights' shapes, connections as arrows, a click on a box shows its attributes; the server needs `"netron": "<netron checkout>"` in canvae.json (a lone board: its board.json) or `CANVAE_NETRON`, and refuses a model file by name without it |
| paper | `paper add <id> --cite <any citation form>` | the full reference, its DOI and the library PDF |
| button | `button add <id> --label "..." --link <target>` | one click goes to the target |
| control | `var add` / `control add` | a variable's slider, segmented control (a choice whose options fit, up to five), toggles (a multi whose options fit) or select (a longer list; a multi's menu has a checkbox per option) |
| section | `section add <id> --title "..."` | a titled region behind cards |

On any card: `--link <target>` puts a link icon by the title (a target is `https://...`, `<page>`, `<page>/<card>`,
`<board token>`, `<board token>/<page>` or `<board token>/<page>/<card>`; `canvae boards` lists the tokens);
`--trigger` and `--cover IMAGE` (script cards and HTML embeds) keep a smart card its picture until it is clicked (see "Cover and trigger" in `canvae skill scripts`);
`--clear` / `--no-clear` (script cards and HTML embeds) give the card no fill of its own or the paper fill (see "Clear cards" in `canvae skill look`);
`--collapsed` (script cards, embeds, papers) shows the title alone and opens the content over the cards around it on a
click; `--title` takes `$math$`. `canvae card copy <id>[,<id>...] [--to-page Q] [--to-board TOKEN] [--as <new id>] [placing]` makes full copies of any cards (a section with every card inside it): each card's folder is copied whole and every field kept (timeout, depends, bind, fixed, trigger, collapsed, clear, cover, link, ...), under `<id>_copy` (`_copy2`, ...) or `--as` for the first card, with `"copyOf"` naming the original in card.json; the arrows between copied cards, the groups wholly copied and the strokes drawn inside a copied card come along, a variable the target page lacks is declared as on the original's page, and a link to a page of the original's board gains that board's token when the copy goes to another board. Placing moves the copy's top-left corner (`--x --y`, `--below`, `--right-of`; without any, below every card) and the cards keep their places inside it; an agent's copy is refused where it would overlap, as `card add` is. Never copy a card by hand with `card add --script <orig>/card.py`: that drops the files beside the script and resets fields such as `--timeout`. `canvae card rm` moves a card to the trash; `canvae card restore <id>` or `canvae
trash` and `canvae trash restore <name>` bring it back. Prefer a static `--html` card or a text block over a script that
only prints a fixed page.

## citations: Citations

Text blocks read citations in any form and resolve them (Citation.js, and the user's paperbank library when the
workspace names one): `[@doi:10.1126/sciadv.ade1473]`, `[@a; @b, p. 5]`, a bare DOI or doi.org address,
`arXiv:2401.12345`, `pmid:123`, `PMC123`, `isbn:...`, `[@pb:<paperbank id>]`, a key from the board's `references.bib`,
or `[@Evans2022]` when exactly one library paper matches. Each shows as "(Evans et al., 2022, p. 5)", opens its full
reference on a click and is listed at the end of the block. Cite by DOI when you can; `canvae check` names any citation
that does not resolve. `canvae refs [--format ris]` prints every citation of the board as BibTeX or RIS.

## variables: A board command by command

```bash
canvae new boards/neb --title "NEB bands"            # then edit board.json: "python": "<interpreter>" if not python3 (on Windows python, or py)
cd boards/neb && canvae serve --open                 # start the server, open the board in the user's browser
canvae page add bands --title "Four bands"
canvae var add image --number 0,20,1 --value 0       # the variable and its slider card
canvae var add bands --multi H1,H2,H3 --value H1,H3  # any number of its options chosen: toggles, or a select with checkboxes
canvae card add energy --title "Energy along each band" --script energy.py --w 640
canvae text add note --text "Barrier from the CI-NEB image [@doi:10.1063/1.1329672]" --right-of energy --w 400
```

Positions and sizes are page units (pixels at 100%); the user can drag and resize any card. A variable's control is a
card like the others: `var add` puts one below the page's cards unless given a box or `--no-control`; `canvae control
add <id> --var <name>` places another. A control card has no frame of its own: its name (the handle it is dragged by) and one control. A number is a bare slider with its value in tabular figures; a choice of at most five options that fit side by side in the card is a segmented control (a tinted track, the chosen option raised on it, every option one tap away); a longer choice is a select whose glass menu opens below it. A multi variable (`var add <name> --multi A,B,C --value A,C`, `--value ""` for none; `var set <name> A,C` or `var set <name> ""`; in a plan `{"type": "multi", "options": [...], "value": [...]}`) holds any number of its options, stored as a list in the options' order, and an option it does not have is refused by name: its control shows every option as a toggle on the same tinted track, each chosen one raised, when all of them fit the card's width (no limit on their number), else a select whose trigger lists the chosen options and whose menu has a checkbox per option and stays open while they are toggled. The control is as tall as the card allows up to 36 (a 48-high card gives 36, 44-high menu rows on touch). Keyboard: Tab reaches the control; arrows move the segmented control and the slider (Home and End take the slider to its ends), arrows move between a multi's toggles and Space or Enter toggles one; Enter, Space or Down open the select, arrows and Home/End move in its menu, Enter chooses (in a multi's menu Enter or Space toggles the option and the menu stays open), Escape closes; while a control has focus the board's own keys (tools, Delete, step arrows) stay off. Screen readers hear a radio group, a slider, a group of toggle buttons (aria-pressed) or a select (a multi's a listbox that allows several, each option aria-selected) named by the variable (no title attributes). Width is the only thing that decides segmented or select, so widen a card to show all options or narrow it to get a select; the plan format and card sizes are unchanged. Parts: Base UI's Slider, RadioGroup, ToggleGroup and Select (https://base-ui.com/react/components/slider, https://base-ui.com/react/components/radio-group, https://base-ui.com/react/components/toggle-group, https://base-ui.com/react/components/select), styled after Apple's segmented control (https://developer.apple.com/design/human-interface-guidelines/segmented-controls) and WAI-ARIA's radio group (https://www.w3.org/WAI/ARIA/apg/patterns/radio/).

`var add` on a name the page already has declares it anew, another type, options or range, keeping its control cards where they are (each draws the new control) and rerunning the cards that depend on it: `canvae var add bands --multi H1,H2,H3 --value H1,H3 --page P` turns the choice `bands` into a multi. A plan does the same for a variable whose declaration (type, options or range) differs from the page's; one that differs only in its value keeps the page's value.

## scripts: The card script

stdin is one JSON object: `{"variables", "page", "card", "out_dir", "board_dir"}`. `variables` holds only the variables
in the card's `--depends`; a multi's value is the list of its chosen options, in the options' order. A copied card (`canvae card copy`, or the user's Cmd/Ctrl+C and Cmd/Ctrl+V) is told its original's id as `card` and its own as `copy` (absent for an original), so a script that reads its card's id runs in the copy as it does in the original. Write any file you show into `out_dir`; the last stdout line is the output:

| Output | Last line | Draw with it |
|---|---|---|
| chart | `{"chart": {...}}` | every plot |
| table | `{"table": {"columns": [...], "rows": [[...], ...], "widths": [...], "style": {...}}}` (`widths` and `style` optional; `canvae skill tables`) | numbers to read |
| image | `{"image": "file.png"}` | pictures that are not charts |
| HTML | `{"html": "index.html"}` | a viewer or page of your own |

Two optional keys go beside the output on the same line:

- `"inputs": ["/abs/path/data.csv", ...]`: the files the script read. The runner keeps the sha256 of the script and of
  each input, `canvae trace` lists them, and `canvae check` names a card whose input changed after it ran (`stale`).
  `canvae refresh --stale` reruns exactly those cards, so after changing a data file never rerun cards one by one.
  List every file a number on the card comes from: a board must be traceable to stored scripts and hashed inputs.
- `"values": {"zr_gain": 217, "unit": "meV/fu"}`: numbers and words that text cards and titles of the same page show
  as `{{card.zr_gain}}` (`{{page/card.zr_gain}}` for a card of another page). Never type a computed number into a text card; print it as a value and reference it, so the
  text follows the data. `canvae check` names a reference that does not resolve (`unresolved`).

- `--depends a,b` reruns the script when a or b changes; keep such scripts fast (no plotting, read files once into a
  cache under `board_dir` if they are large). Outputs are cached by script and values, so a value seen before shows at
  once.
- `--bind a` posts `{"board": "variables", "values": {"a": ...}}` into an HTML card's frame on load and on every change,
  with no rerun; listen with `addEventListener("message", ...)`.
- **Cover and trigger (every smart card has both).** An HTML card's cover is the picture it shows while it is not live: the card's own image (`canvae card set <id> --cover file.png|.svg`, `"cover"` in a plan, `--cover none` takes it off), else the image its script names beside the HTML (`{"html": "view/index.html", "cover": "trace.svg"}`, a PNG, JPEG, WebP, GIF or SVG written into out_dir), else the server's poster PNG below. A card with a cover of its own costs the server no poster render. `--trigger` (`"trigger": true` in a plan; `--no-trigger` undoes it) keeps the card its cover until it is clicked: no frame, no WebGL context and no warm-up until then; the click loads the live card in place, at the cover's size, and the Close pill, in the Open pill's place at the bottom right and at its size (or the card leaving the screen) brings the cover back and frees the frame. The cover wears cavitas's floating glass: an Open pill with a play glyph at the bottom right. Use a trigger for pages of many viewers (one per NEB band or MD run) and give each a cover that says what it shows, such as the guest's trace; this is the facade pattern of lazy third-party embeds (https://developer.chrome.com/docs/lighthouse/performance/third-party-facades, https://github.com/paulirish/lite-youtube-embed).
- An HTML card is a live iframe only while it is on screen, big enough and touched (pointer over it, or clicked into), and stays live untouched while the warm-up keeps its place (at most six live frames in all, four on a touch or small screen, the ones in use first and the rest nearest the pointer; none below zoom 0.3 unless the page warms every card); otherwise a picture of its last live view (its WebGL canvases copied, every second while live) or the server's poster PNG of it shows (`.canvae/cache/<key>/poster-clear-<w>x<h>@2x.png`, two device pixels per CSS pixel, rendered in headless Chromium whenever the output or the card's size changes). Many viewer cards on one page therefore do not run into the browser's limit of about 16 live WebGL contexts. To let a card keep its last view, answer the message `{"board": "snapshot"}` with `parent.postMessage({board: "snapshot", png: canvas.toDataURL()}, "*")` (use `preserveDrawingBuffer`); it is shown as the poster until the output changes. Post `{board: "snapshots"}` to the parent once ready to say the page answers, and its canvases are no longer copied every second (cavitas exports do both). `settle` and `shot` keep frames live. **Zoomed in, a live frame stays sharp** (user, 2026-12-02): once the camera rests past zoom 1, each live frame on screen gets the density it is shown at (screen density times zoom, at most 6, with 8 million backing pixels shared by the frames on screen): its `devicePixelRatio` reads it, a `resize` is sent, and `{"board": "density", "density": d, "zoom": z}` is posted (`density` null at zoom 1 or below, and off screen, to give the page its own choice back). A canvas page of your own redraws at `devicePixelRatio` on `resize`; cavitas exports refit at once.
- A failing script keeps the last good output and shows its stderr on the card. Check with `canvae show`: each card's
  `state.error`, `state.running` and `state.seconds`.
- Each run is a fresh process with the board's Python (`"python"` in `board.json`, else `$CANVAE_PYTHON`, else
  `python3`, on Windows `python`, or `py`) in the card's folder, stopped after `--timeout` seconds (300).

## tables: Tables

A table card's script may give column widths (px, `null` for automatic) and a style; every style key is optional and the defaults are the quiet look (rules between rows, monospace, muted header):

```python
print(json.dumps({"table": {
    "columns": ["band", "barrier (eV)"],
    "rows": [["CO2", 0.41], ["N2", 0.37]],
    "widths": [160, None],
    "style": {"border": "grid", "stripes": True, "density": "compact", "align": ["left", "right"]},
}}))
```

| Key | Values (default first) |
|---|---|
| `border` | `rows` (a rule under each row), `grid` (every cell boxed), `outer` (a box round the table, rules between rows), `header` (one rule under the header), `none` |
| `stripes` | `false`, `true` (every other row softly shaded) |
| `density` | `normal`, `compact`, `roomy` |
| `align` | per column: `left`, `right` (numbers), `center` |
| `font` | `mono` (tabular figures), `sans` |
| `header` | `muted`, `bold`, `hidden` |

An unknown key or value is refused by name on the card (`table.style: Unrecognized key: "colour"`).

- The user drags the right edge of a header cell (mouse or finger) to set that column's width; the column follows the pointer and the width is saved to the card as `"columnWidths"` in card.json, so it survives reloads and reruns. A double-click or double-tap on the edge makes the column automatic again. Once a column has a width the table is laid out fixed and may grow wider than the card; it scrolls inside the card once clicked into.
- Saved widths win over the script's `widths`. Leave the user's widths alone; set them only when asked: `canvae card set <id> --column-widths 120,auto,80` (`--no-column-widths` clears them).
- `canvae card set <id> --table-style '{"border": "outer", "header": "bold"}'` lays a style over the script's without editing it (stored as `"tableStyle"`); `--table-style '{}'` or `--no-table-style` clears it.

After TanStack Table's column sizing (https://tanstack.com/table/latest/docs/guide/column-sizing), AG Grid's resizable columns with double-click reset (https://www.ag-grid.com/javascript-data-grid/column-sizing/), and the row density and zebra stripes of Material's data tables (https://m2.material.io/components/data-tables) and Carbon's data table (https://carbondesignsystem.com/components/data-table/usage/).

## comments: The user's comments

`canvae watch` first prints the comments that already wait for you, then one JSON line per comment or reply the user writes, once its pictures are in,
and per comment they move back to Queue or to Held. The pictures are taken in the user's own browser at
the moment of sending, so they show what the user saw: their camera and zoom, every live frame in the state they left it
(groups folded, nodes dragged, a structure turned), canvases and WebGL included. The line holds:

- `comment`, `status` (`held`: leave it), `at`, `page`, `cards` (the cards the box covers), `region` (the box in board units), `text`, `reply` (the command to answer);
- `shot`: the region cut from the user's view (the whole view for a comment on the whole page); `view`: the user's whole window, the region outlined in red. Read the view to see the context and the shot to see the detail;
- `capture`: `browser` (the user's own view) or `server` (the browser's capture failed, `captureNote` says why, and the server rendered the region and the view afresh: same camera and window, but frames reloaded, so a state the user reached by clicking is missing from it);
- `camera` {x, y, z}: a board point (x, y) shows at ((x + camera.x) * z + canvas[0], (y + camera.y) * z + canvas[1]) in window CSS pixels; `viewport` {width, height} and `devicePixelRatio` of the window; `canvas` (the board's canvas in the window); `shownPage` (the page the window showed); `regionPx` (the box in window CSS pixels, null for the whole page);
- `inCards`, one entry per card the box touches: `card`, `box` (board units), `part` (the box's part of the card, from the card's top-left corner, board units), `partPx` (window pixels), `shows` (`live` frame, `picture` of a sleeping card, or `board` for tables, charts, text and controls). A live HTML card adds `frame`: `src`, `part` (the box in the frame document's CSS pixels, scroll included), `centre` (the elements under the box's centre, topmost first) and `inside` (up to 20 elements the box overlaps, the most covered first), each `{tag, id, class, text, box, path}`. Other cards give `centre` and `inside` with boxes in card units. To find what the user pointed at inside an HTML card, search your page's source for the `id`, `class` or `path` of `centre[0]` and the first `inside` entries; a frame from another site says `unreadable`.

The capture is made with SnapDOM (https://github.com/zumerlab/snapdom, MIT): it copies the rendered page and readable canvases into a picture, and each same-site frame on screen is pictured from its own document at its own size and laid in where it stands; card pages are served with WebGL's `preserveDrawingBuffer` on, so a viewer's canvas reads back. A frame from another site, a PDF in the browser's viewer and a WebGPU canvas are not in the picture.

## invitations: Inviting the user to look

When something on the board matters and the user should see it now, invite them to it instead of describing where it is. Every open view of the board shows a dialog in canvae's glass: who invites, your message (Markdown with `$math$`, as a text card renders it), the target named in words (the page title, then the card's title or "a marked area"), and two buttons. **Follow** switches to the page, flies the camera so the target fills the part of the screen the panels leave clear, and rings the target for a moment (the address follows, so Back returns); **Not now**, Escape or a click outside declines.

```bash
canvae invite --page results --card energy --text 'The barrier that matters: $E_\mathrm{a}$ = 0.41 eV, lower than the other band'   # single quotes keep $...$ from the shell
canvae invite --page results --region 0,0,936,400 --text "These three charts disagree" --from "exp73 session"
canvae invite --to 1a2b3c4d/results/energy --text "..."   # the target as a link: another board by its token
canvae invite --page results --card energy --text "..." --wait --timeout 600   # blocks; prints {"invitation": id, "answer": "followed" | "declined" | "timeout"}
canvae invitations [--pending]                            # every invitation with its answer, or only those still waiting
```

- The target is a page (no `--card`, no `--region`), a card on it, or a region `x,y,w,h` in page coordinates; a card and a region together are refused. `--from` names who invites (default "Claude"; give your session name when several agents work on one board). `--board` also takes a board token.
- Several pending invitations queue, oldest first and the newest last, with a count ("1 of 3"); each answer shows the next. Send one invitation per thing that matters; a stream of them is noise.
- An invitation sent while no browser is open waits and shows when the board is next opened; pending ones survive a server restart (`.canvae/invitations/<id>.json`). The first answer from any view settles it.
- `--wait` returns `timeout` after `--timeout` seconds and leaves the invitation pending (exit 2 without an answer when the server stops); the user may still answer it later, and `canvae watch` then prints the answer: one line `{"invitation", "answer", "page", "card", "region", "text", "from", "at"}` beside the comment lines.
- On the read-only address the dialog shows too; Follow only moves that view, and the answer stays in that browser (the server keeps it pending).
- Through the server API, for scripts: `POST /<token>/api/invitations` with `{"page", "card"?, "region"?, "text", "from"?}`, `GET /<token>/api/invitations[/<id>]`, `POST /<token>/api/invitations/<id>/answer` with `{"answer": "followed" | "declined"}`; the event stream sends `{"type": "invitation", "invitation"}` on each change.

After WAI-ARIA's alert dialog pattern (https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/) for focus and Escape, Apple's alerts (https://developer.apple.com/design/human-interface-guidelines/alerts) for one clear default action beside a cancel, Figma's spotlight, where a presenter asks collaborators to follow their view (https://help.figma.com/hc/en-us/articles/360040322673-Present-to-collaborators-using-spotlight), and tldraw's `zoomToBounds` (https://tldraw.dev/reference/editor/Editor) for flying to the target.

## browser: In the browser

**Every HTML card gets the board's gestures by default; a card page claims only what it uses.** Over an HTML card the wheel and two-finger scroll pan the board, Ctrl/Cmd + scroll and a pinch (trackpad, Safari's pinch, two fingers on a phone or iPad) zoom it, a right-button drag pans it and its release always ends the pan (released over a frame, outside the window or when the window loses focus), and the browser never zooms the page or shows its own context menu. Clicking into a card keeps a plain scroll in it only where its content can still scroll that way. A card page keeps a gesture only where it uses it: over a `<canvas>` (a cavitas viewer, a WebGL plot), inside an element marked `data-canvae-gestures="wheel right"` (one or both names; for a page that turns or zooms an SVG or HTML drawing itself), or a wheel the page prevents itself (`event.preventDefault()` in a non-passive listener). A right click with no drag still reaches the page (`contextmenu`, which Linux and macOS fire at the press, so a page with its own menu opens it on a still release). Do not add wheel, pinch or right-button handling of your own to a card page that does not need it. A card page that draws after it loads (a layout computed in the browser) names a CSS selector that appears once it is drawn, `<meta name="canvae-ready" content=".ready">` in its first 16 KB; its poster, `canvae shot` and `settle` wait for it (at most 20 s).

The user selects and drags (V), pans (H, two-finger scroll over anything, cards included), zooms (pinch, Cmd/Ctrl +/-,
Shift 1 to fit), clicks into a card to scroll inside it, writes text blocks (T, double-click to edit), comments (C),
deletes (Delete) and undoes (Cmd/Ctrl+Z), copies the selected cards (Cmd/Ctrl+C) and pastes full copies of them (Cmd/Ctrl+V) where the pointer is, on any page of any board of the workspace (a paste is the user's placing: it may overlap and is user-placed; Cmd/Ctrl+Z takes it off; the copy also pastes into other programs, a chart as a picture, and their words, tables and pictures paste into a board), searches (Cmd/Ctrl+K), drops or pastes files, addresses, DOIs and words onto
the board, follows links and buttons (Back returns), and stacks, arranges, connects or copies the link of selected cards. Select two or more cards or groups and press Ctrl/Cmd+G (or the Group button in the selection bar) to group them (a selection holding groups makes a parent group; inside an entered group the new group stays in it), Ctrl/Cmd+Shift+G (or Ungroup) to take the selected group apart one level; a click on any card selects its outermost group, a drag moves all its cards, a double-click enters one level and selects the member under the pointer (an inner group whole, or the card), Escape leaves one level and a click outside leaves them all, as in Figma; a selected group is outlined with the groups nested in it, the entered ones dashed; undo and redo cover grouping. Double-click the board title in the left panel (or its pencil) to rename the board, double-click a page row (or its pencil, or F2 for the current page) to rename a page; Enter or leaving the field saves, Escape cancels, an empty name is refused by the server.
The left panel lists the pages only (no variables), each page row's Copy page reference (copy icon, on hover or focus) puts one short line on the clipboard to paste into a prompt: `canvae page <board id>/<page id>: "<page title>" on the board "<board title>" (board id ..., page id ...). Read it: canvae outline --page <page id>`, the House button at its top returns to the workspace home and the Copy board id button beside it puts the board token on the clipboard; the board title stays on one line, cut with an ellipsis when the rail is narrow, and the page list has no "Pages" heading; the right panel holds the page's comments and the Board (Queue, Answered, Held, Done), with a Copy page reference button beside its toggle for the current page, shown open or shut, and a Read only switch (lock icon in the top row, remembered per board in that browser) that locks the canvas and the page list and hides the tool row. Each panel's toggle stays in its window corner, open or shut.

Drawing: Pen (P) on the top row, with freehand, box, ellipse, line, arrow, the eraser (whole strokes), colour, thickness, undo and redo in a second row; the user draws over the cards with a mouse, a finger or an Apple Pencil (with its pressure) while two fingers still pan and pinch. A drawing is the user's own mark on the board and no message to you: don't answer or change something because of one. The user writes to you with Region (R), with words or without: a comment whose text is empty asks you to look at what is marked in its picture, drawings included. Strokes are in page coordinates, so they pan and zoom with the board, are kept per page in `pages/<page>/drawings.json`, show on the read-only address and in screenshots (a comment's too), and never count as cards (no overlap refusal, nothing in `check`). `canvae drawing --page P` prints a page's strokes, to read them when a comment points at them; `canvae drawing clear --page P` takes them all off. Freehand strokes are drawn by perfect-freehand (https://github.com/steveruizok/perfect-freehand, MIT), after tldraw's draw tool and Excalidraw's pen mode (https://tldraw.dev, https://excalidraw.com).

## read-only: The read-only address

`canvae link` prints a board's read-only address, after cavitas's: `/<secret>/<token>/`, one secret per server start.
It shows the board and changes nothing: the server answers only GET there, and the page offers only Select, Hand and
zoom (no text, comments, delete, page edits, drawing; controls show their values, disabled, and do not move; the page's drawings show). Inside an ssh session it is
also served on the address the ssh came in on, so it can be clicked as it stands; the address is the secret. The
`ssh -L` line it prints is the fallback. `canvae open --read-only` opens it on the user's device through VS Code. It
stops working when the server restarts; run `canvae link` again for the new one.

## science: Building a science board with the user

A science board discusses one question the way a mood board does: pictures and charts first, each with a short claim,
spread over one-screen pages the user walks with the buttons. These rules come from the user's own boards:

- Every page opens with a claim headline (what the page shows, stated as a fact), at 12,0, 8 columns (936) wide, and a
  black `Next: ...` button card at 972,0, 4 columns (456) wide, linking to the next page. The user prefers the button to
  a text link.
- The page grid on every page: three columns of span 4 (x 12, 492, 972, 456 wide) or two of span 6 (x 12, 732); content
  starts at y 64. Text cards are at most 560 wide (65-75 characters a line). A page stays inside 1440 x 810; more content
  is another page.
- Cards that sit side by side are one gutter apart: 24 on the page grid, 8 on a dense page (`canvae skill dense`); `check` reports the 24 gutter, so its gap lines are expected on a dense page.
- The first page holds the question (one sentence, one unknown), the structures it is about, the premise and the answer
  found, and a term card for each key term (what it means in plain words, its numbers).
- Published measurements, published calculations, our results and our estimates are separate blocks; an estimate never
  sits under a heading of known facts.
- A method page shows the steps as text cards in columns, numbered 1, 2, 3 in the text, grouped under what each group
  does. A flowchart (Mermaid in an HTML card, `flowchart TD`, transparent background) earns its place only when it shows
  what the cards cannot, such as a branch. Mermaid 11 reads a label starting "1. " as a Markdown list ("Unsupported
  markdown: list"): write "1 · ...".
- No big tables: a table that repeats a chart's numbers is removed. One chart per comparison, on a common zero.
- Structures are cavitas viewers, one per card, never a Split (`canvae skill structures`), looking along the axis that shows the change.
- The last page lists what is still open, and a sources page lists every card's script and inputs with their hashes.
- Every number in a text card comes from a card's `"values"`; every script lists its `"inputs"`.
- Keep the plan file and the card scripts in the experiment folder (`experiments/NN_topic/board-src/`), not in the board
  folder, so they sit beside the data they read.
- One writer per board: before changing a board another session is working on, agree who writes, and say when you are
  done.
- When the user comments, work the Queue top first, change the plan, re-apply, settle, check and look at the shot, then
  reply in the thread with what changed.
