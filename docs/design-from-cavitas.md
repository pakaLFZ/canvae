# The cavitas tokens tabula adopted

This file records the exact values tabula's board chrome (`web/src/styles.css`) takes from cavitas, and where each
came from. The authority is cavitas's own stylesheet and spec, never this file: a value changed there and not here is
wrong.

- `~/cavitas/web/src/styles.css` — the single source of truth for the panel (the `@theme` block and the `:root` glass
  block, plus the component rules below).
- `~/cavitas/spec/design/design.md` — the prose that names each token and its role (the "Tokens" tables).
- `~/cavitas/web/src/ui/controls-actions.tsx`, `controls-rows.tsx` — the button/row component skins.
- `~/cavitas/web/src/settings-rows.css` — the settings row and the search-field transition.
- `~/cavitas/web/src/panels/Panel.tsx` — the panel header and the tab-switch keyframe.

## Colours

All ink is a translucent black of the *active* ink, not a fixed grey, so it sits on frosted glass over whatever the
canvas happens to be. Values copied from `~/cavitas/web/src/styles.css` `@theme` (lines 13–40):

| Token | Value | Taken as tabula's |
|-------|-------|-------------------|
| `--color-ink` | `#000000` | `--ink` |
| `--color-ink-muted` | `#666666` | `--ink-muted` |
| `--color-ink-faint` | `#8f8f8f` | `--ink-faint` |
| `--color-icon` | `#1d1d1f` | icon glyphs |
| `--color-surface` | `#ffffff` | `--paper` |
| `--color-raised` | `#ffffff` | `--raised` |
| `--color-ash` | `#f1f1f1` | `--ash` (selected icon button, current row) |
| `--color-whisper` | `rgb(0 0 0 / 0.04)` | `--whisper` (hover fill) |
| `--color-line` | `rgb(0 0 0 / 0.12)` | `--line` (borders, dividers) |
| `--color-line-soft` | `rgb(0 0 0 / 0.07)` | `--line-soft` (quiet divider) |
| `--color-line-strong` | `rgb(0 0 0 / 0.24)` | `--line-strong` (interactive edge) |
| `--color-focus` | `#000000` | focus ring |
| `--color-danger` | `#a12b26` | `--danger` |

Tabula keeps its own board-canvas colour `--canvas: #f6f6f4` (the canvas ground is tabula's, not the panel's), and its
own `--ok` green for the "answered" state, which cavitas has no equivalent for (cavitas spends colour on chemistry
only; tabula's Board tab needs one state colour and keeps its existing `--ok`).

## Typography

From `~/cavitas/web/src/styles.css` `@theme` (lines 41–43) and `design.md` "Tokens — Typography":

- Sans: `--font-sans: "OpenAI Sans", "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", Inter, system-ui, sans-serif`.
- Mono: `--font-mono: "SF Mono", "Cascadia Code", "JetBrains Mono", ui-monospace, monospace`.
- Body: `13px / 1.5 / -0.01em`, weight 400. Nothing in the panel above 13px; no weight above 500 in the panel
  (`design.md` "Do not use weight 600 or heavier anywhere in the panel"). `font-feature-settings: "calt" on, "liga" on`.
- Numbers: 12px mono, `tabular-nums`.
- Captions (section titles, column heads): 10px uppercase, 0.06em, weight 500, faint ink.
- Notes: 11px, faint ink.

## Shape, depth

From `~/cavitas/web/src/styles.css` `@theme` (lines 45–50) and the `:root` glass block (lines 55–82):

| Token | Value | Used for |
|-------|-------|----------|
| `--radius-xs` | `4px` | focus ring |
| `--radius-sm` | `6px` | a card inside the panel (threads, tasks, messages, columns) |
| `--radius-lg` | `12px` | an opaque popover card |
| `--radius-xl` | `24px` | the pane itself, the floating toggles |
| controls | `9999px` | every pill button, the comment input |
| `--glass-fill` | `rgb(255 255 255 / 0.74)` | floating glass (toolbar, toggles, the confirmation pill) |
| `--glass-edge` | `rgb(0 0 0 / 0.09)` | the hairline a floating surface wears |
| `--glass-blur` | `28px` | floating glass blur |
| `--glass-lift` | `rgb(0 0 0 / 0.02) 0 4px 6px 0, rgb(0 0 0 / 0.05) 0 0 2px 0, rgb(0 0 0 / 0.06) 0 16px 48px -12px, inset 0 0.5px 0 0 rgb(255 255 255 / 0.35)` | the one shadow, on floating glass only |
| `--panel-fill` | `rgb(255 255 255 / 0.62)` | the two panes |
| `--panel-blur` | `64px` | the two panes |

The pane is frosted with `saturate(220%)`; floating glass with `saturate(180%)`. `-webkit-backdrop-filter` is written
before the unprefixed property, and an `@supports` fallback sets an opaque surface where backdrop-filter is missing
(`styles.css` `.glass`, `.panel-pane`, lines 205–225, 684–712).

## Motion

From `~/cavitas/web/src/styles.css` `:root` (lines 77–81) and `design.md` "Tokens — Shape, motion and depth":

- `--ease: cubic-bezier(0.16, 1, 0.3, 1)` — the panel's exponential ease-out (quick to leave, slow to land, no overshoot).
- `--dur-fast: 120ms` — a control answering (hover, pressed).
- `--dur: 200ms` — a section opening.
- `--dur-slow: 300ms` — reserved; not used by the panels.

What moves and what fades:

- **Panel open/close.** Cavitas's own pane is *not* transitioned — `Panel.tsx` says "Nothing here is transitioned: the
  panel is a control surface", and `.panel-pane` carries no `transition` (styles.css line 684). The pane flips its
  `transform` and `visibility` at once. Tabula's panels keep a slide so the canvas never jumps: `transform` and
  `visibility` over `--dur` with `--ease` — the panel's own ease and the section-opening duration, both taken from
  cavitas. Nothing is laid out again; the canvas and its camera stay put.
- **Tab switch.** Cavitas swaps the panel body per keypress, without animating it — `Panel.tsx` says "Nothing is animated: the panel appears and disappears with the keypress". Its `@keyframes tab-in` (opacity 0 → 1 and `translate3d(0, 5px, 0) → none`, `--dur` with `--ease`) is spent on small appearing surfaces (the `Notice`, the save dialog, an export row), never on the tab body. Tabula does the same: the Comments/Board body swaps at once.
- **Rows appearing / a control on hover.** A control held back until its row is hovered or focused is transparent, not
  removed, and fades in over `--dur-fast` with `--ease` (`settings-rows.css` `.setting-pin`; `controls-on-hover.md`).
  The row reserves the column, so nothing moves under the pointer.
- **Hover / focus.** Background `--color-whisper`, text `--color-ink`, over `--dur-fast` with `--ease`. A pressed icon
  button scales to `0.94`; a pressed pill to `0.97`.
- **Reduced motion.** `@media (prefers-reduced-motion: reduce)` sets `animation: none !important` and
  `transition: none !important` — exactly what cavitas's `styles.css` (lines 2303–2310) does, for the reason it gives:
  a 0.01ms duration still transitions, so `none` is the honest reading.

## Buttons, rows, focus, scrollbars

- **Icon button** (`styles.css` `.icon-btn`, lines 233–263): pill, no border, glyph in `--color-icon`, hover
  `--color-whisper`/`--color-ink`, `:active` scale 0.94, `[data-active]` `--color-ash`, disabled opacity 0.35. Size 16
  glyph, stroke 1.75.
- **Pill button** (`controls-actions.tsx` `Button`): `rounded-full px-3 py-1.5 text-xs font-medium`, `quiet` =
  `text-ink-muted hover:bg-whisper hover:text-ink`, `outline` = `border-line text-ink`, `solid` = filled ink (the one
  CTA). Transition `background-color, color, transform` at 150ms with the ease; `active:scale-0.97`.
- **Row** (`controls-rows.tsx` `Row` / `settings-rows.css` `.setting-row`): label left in ink, control right, nothing
  between, `min-h-8`; sections separated by air, never a rule; a 11px faint title above.
- **Focus** (`styles.css` `:focus-visible`, line 113): `outline: 2px solid var(--color-focus); outline-offset: 2px;
  border-radius: var(--radius-xs)`.
- **Scrollbar** (`styles.css` lines 140–165): 10px, thumb `color-mix(in srgb, ink 14%, transparent)` with a 3px
  transparent border, radius 9999px; hover 26%; track transparent. Panels hold the gutter open (`scrollbar-gutter:
  stable`), so a list crossing its pane never narrows the rows.
- **Selection** (`styles.css` line 116): `background: var(--color-ink); color: var(--color-surface)`.
- **No native tooltips** (`tooltips.md`): no DOM `title` anywhere; a control's name is its `aria-label`, and a longer
  word is `aria-description`. Tabula keeps its drawn `data-tip` tooltip for hints.

## Round 2: the redesign made visible

### What round 1 missed (critique of `after.png` against `cavitas-panel.png`)

Round 1 swapped tabula's tokens for cavitas's and added the controls, but it did not change the panel's *structure*,
so the before/after shots read as the same layout. Assessment A (design review; single-context — this session exposes
no sub-agent tool and cannot display the shots, so the critique ran on the two source trees and the measured
filmstrip) found, in priority order:

1. **The panel motion was wrong.** Cavitas's own filmstrip (`cavitas-open-1..4.png`, captured from its built
   `scene.html`) shows the pane opening in one frame — frames 2, 3 and 4 are byte-identical. `Panel.tsx` says it out
   loud: "Nothing here is transitioned: the panel is a control surface". Round 1 gave tabula a 200ms slide; that is
   *not* what cavitas does. The pane floats over the full-bleed canvas, so an instant `transform` + `visibility` flip
   cannot make the canvas jump. **Fixed: the rail and side panel now open and close instantly, like cavitas.**
2. **No hierarchy.** Section labels were 11px faint but not the 10px uppercase opened-up captions cavitas uses
   (`.ws-recent-title`: `10px / 500 / 0.06em / uppercase / --color-ink-faint`); the board title had lost its weight.
3. **Active row did not read.** The current page row used the ash fill but the row itself stayed visually a plain row.
4. **Variables read as text, not values.** The value was a bare mono string; cavitas sets a reading right-aligned in
   mono tabular at 12px (`ROW_FIELD`) beside its name.
5. **The tabs were inverted pills, not a segmented control.** Cavitas's `Segmented` is a whisper track with the chosen
   option lifted on `--color-raised` with a control shadow (`controls-inputs.tsx`), and that is the one control whose
   look the Board/Comments switch must borrow.
6. **The comments empty state and composer were plain text**, not a designed empty state.
7. **The collapse button floated outside the header.** Cavitas groups its header buttons: Home leading, the level's
   name, then the close at the trailing edge, and the floating toggle stands on the same box when shut.

### ui-sdk.dev evaluated (2026-11-24, https://ui-sdk.dev/)

Not used. It is an agent-behaviour SDK (a Next.js site teaching agents to write behaviours — `createResize`,
`createViewport`, `createVirtualizer` — with poster-style demos), not a drop-in component set. Adopting it would add a
worktree-local dependency and still require restyling everything to cavitas's tokens, and its visual language (giant
`text-[15cqi]` headlines, decorative grid backdrops, coloured posters) is the opposite of cavitas's quiet 13px
achromatic panel. The three controls tabula actually needs — a list row with hover actions, a segmented
Comments/Board switch, and a badge for a variable value — are already specified in cavitas's own `controls-*.tsx` and
are hand-written below, so there is nothing for ui-sdk.dev to provide.

### What this round changes (the visible part)

- **Panel header, both panes**: Home leading (rail only), the board/section name at 13px medium ink, and the collapse
  button at the trailing edge inside the header; the floating toggle stays parked on the same box when shut.
- **Section captions**: `10px / 500 / 0.06em / uppercase / --color-ink-faint`.
- **Page rows**: 32px density; the current page keeps the ash fill plus a medium-ink name; copy/delete appear on
  hover/focus in the row's own reserved column, like cavitas's `.setting-pin`.
- **Variable rows**: name left, value right as a mono tabular reading (12px), the "put its control on the canvas"
  button in the reserved column.
- **Comments empty state and composer**: a quiet whisper block with a glyph and a hint line; the composer is cavitas's
  pill field with a solid send.
- **Comments/Board segmented control**: cavitas's `Segmented` (whisper track, `--control-shadow` on the chosen pill).
- **Control cards on the canvas** (2026-12-02): the same segmented recipe with the cards' 2 px corners for a choice that fits, a tinted 2 px select strip with a glass menu for a longer one, a bare slider for a number; the card itself has no fill and no border, so the control is the only surface. Parts are Base UI's (Slider, RadioGroup, Select), styled by their data attributes (`web/src/Controls.tsx`, `.control-*` in `styles.css`).
- **Toast**: the "Copied <token>/<page>" notice uses cavitas's `tab-in` (opacity 0 → 1, `translate3d(0, 5px, 0) → none`,
  200ms `--ease`).

## Sections and groups: levels and margins (2026-12-02)

The user, on section 20 of the ALF kinetics board (a section holding a control and four sections, each with a chart and a structure viewer): "the background color (ie, group in group color design), and margin design is pure shit", after asking for "a big group. small group (the current group), no background, black border" and "look at the groups, it have no considerations of margin".

### What the critique found (impeccable critique, two isolated assessments)

| Problem | Evidence (pixel reads at zoom 1, paper look) | Status | What addressed it |
|---|---|---|---|
| Nesting read through one grey laid twice | page 255, outer section 247, inner 239: one 8/255 step per level, and a clear chart's own background merged into the inner fill | addressed | levels in different channels: ground, then frame, then lighter frame |
| No inner margin | inner frame line at x 32, "Fig. 146." caption at x 33; cards on the box edges at left, right and bottom | addressed | frames drawn outset from the box: 8 outside a leaf section, 8 more per level held |
| Frames meeting | inner and outer left lines on the same pixel (184, darker than any other line); right and bottom the same | addressed | the ladder puts each line 8 inside the one holding it |
| Title and cards on two left edges | title words 9 px right of the cards | addressed | title words on the cards' left edge |
| Group frames on their own scale | 6 + 8 per level, square corners, 11 px titles that collide when nested | addressed | the sections' ladder, 2 px corners, the section title's type, only the outermost named |
| Detector | `impeccable detect` on styles.css, CardShape.tsx, Board.tsx: no findings before or after (its rules need a rendered page for spacing) | addressed | pixel reads above stand in for it |

### Decisions, and the guideline text that drove each

| Decision | Values | Guideline |
|---|---|---|
| A top-level section is a ground: a faint tint, no line | `--section-ground` 4.5 % ink (244 on white) | impeccable layout: "Group by meaning. Use proximity before adding containers or decoration"; NN/g common region (https://www.nngroup.com/articles/common-region/): a shared background groups what it holds. With no line, the ground cannot double up with the frames inside it. |
| A section inside it is a frame: no fill, 1 px ink line | `--section-frame` = `--ink` | The user: "no background, black border". impeccable craft floor: "nested cards are always wrong" (no filled panel in a filled panel); impeccable layout: "Keep distinct content visually distinct without turning every group into an isolated component". A line on a ground is a different cue from the ground, so the level reads at a glance. |
| A section deeper still is a lighter frame | `--section-inner-frame` = `--ink-faint` (#8f8f8f, 3:1 on white) | impeccable layout: "Let hierarchy follow product priority": lines lighten as the level gets narrower, so the eye reads outer to inner. |
| Margin ladder 8 + 8 per level held, title 12 below the line and 8 above the cards | every interval a multiple of the 8-unit row | impeccable layout: "Use a documented spacing scale rather than one-off values"; craft floor: "tight groups, generous separation, more space above a heading than below it"; Material 3 spacing on a 4/8 dp grid (https://m3.material.io/foundations/layout/understanding-layout/spacing). Two sections a 24 gutter apart keep 8 between their frames, the most the grid allows while the cards stay on their columns. |
| Titles 16 px on a ground, 13 px on a frame, ink, number muted | one line, ellipsis | craft floor: "obvious scale and weight steps"; the number is muted so the words lead (5.2:1 on the ground). |
| Nested sections draw over their parents | z-index by depth, cards above all sections | a section's own fill must not sit under its parent's ground |
| Group frames on the same ladder, in the selection blue | 8 + 8 per level held, 2 px corners, nested at 45 %, only the outermost titled | consistency (Nielsen heuristic 4); a group frame shows a selection, so it keeps the selected card's colour (Figma frames and groups: https://help.figma.com/hc/en-us/articles/360039832054-The-difference-between-frames-and-groups) |
| No browser menu on the board | `contextmenu` prevented on the canvas, cards, sections and group frames; fields, selected text and live iframes keep theirs | tldraw's and Figma's canvases; MDN `contextmenu` (https://developer.mozilla.org/en-US/docs/Web/API/Element/contextmenu_event) |
| A selected section is outlined on its frame | outline offset and resize handles moved out by the frame's outset | what is selected is what is seen (Nielsen heuristic 1, visibility of system status) |

### Second pass (2026-12-03): a fresh critique of the built result, then the detector on the rendered page

A second, isolated design review read the screenshots of the built look (section 20 rebuilt on a throwaway board, three levels, own looks, desktop and iPad mini); the detector then ran on the rendered page (the board's DOM with its stylesheet, since a live board never goes network-idle for a URL scan).

| Problem | Evidence | Status | What addressed it |
|---|---|---|---|
| Space inside a frame (8) equals the gap between sibling frames (8) | frames of 20.1 and 20.2 8 apart, cards 8 inside | addressed | kept 8 by decision: the 24 gutter is the whole budget, a 6/12 split puts caption text 6 from a black line, under the detector's floor ("at least 8px (ideally 12–16px)"); the line carries the grouping (common region outweighs proximity) |
| Two top-level sections that hold sections need more than a gutter | their grounds stand 16 out, so a gutter apart they overlap by 8 | addressed | add, set and plans refuse it with the `tabula space` command; `check` reports `section-margin` |
| Ground and inner-section titles one pixel apart in size (14, 13) | the ground's title barely leads the inner titles and the 13 px captions | addressed | ground title 16 px |
| The ground faint on a bright iPad screen | 246 on 255 | addressed | 4.5 % ink, 244 |
| Third-level line nearly invisible on the ground | 24 % ink line, about 1.6:1 on the ground | addressed | `--ink-faint` (#8f8f8f), 3:1 on white |
| A selected section's outline and handles sat on its box, 8 to 16 inside its visible frame, over the title number and the cards' edges | screenshot of a selected inner section | addressed | the node carries `--frame-outset`; the outline offset and the handles' margins follow it |
| Lines heavy at the fitted zoom | at 33 % a 1 px board line draws 0.33 CSS px, measured | addressed | nothing to change: lines scale with the board |
| Bottom space below the last card of a section | the section box is taller than its cards | unaddressed | the box height is the layout's (agent or user), not the frame's |
| On the iPad mini the fitted view leaves blank bands and the rail covers a 696 card's edge at zoom 1 | iPad screenshots | unaddressed | camera fit and the rail, outside this change |
| Detector on the rendered page | no finding on sections or group frames; findings elsewhere: cramped padding in a choice control's segments, a pulsing dot on a running card, a hidden poster image, Arial as the primary face | unaddressed | outside this change |

