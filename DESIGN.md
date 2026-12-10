---
name: tabula
description: A research board of live cards, presented as a journal figure plate whose panels move.
colors:
  desk: "#e7eaed"
  plate: "#ffffff"
  ink: "#101317"
  ink-2: "#3b424b"
  ink-3: "#5c6570"
  ink-hover: "#2a3038"
  rule: "#dde1e6"
  wash: "#f3f5f7"
  blue: "#0072b2"
  blue-ink: "#005c91"
  sky: "#56b4e9"
  sky-wash: "#d8ecf8"
  verm: "#d55e00"
  verm-ink: "#a8470a"
  green: "#009e73"
  green-ink: "#00684c"
  green-wash: "#dcf2ea"
  orange: "#e69f00"
  orange-ink: "#7d5400"
  term: "#15181c"
  term-ink: "#dfe3e8"
  term-dim: "#9099a4"
  term-keyword: "#94b2ff"
  term-string: "#e3c18e"
  term-error: "#f2a36b"
  term-fix: "#7fdcbc"
typography:
  display:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(2.25rem, 1.2rem + 2.6vw, 3.3rem)"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.75rem, 1.1rem + 1.6vw, 2.6rem)"
    fontWeight: 800
    lineHeight: 1.06
    letterSpacing: "-0.03em"
  variable:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "6rem"
    fontWeight: 800
    lineHeight: 0.86
    letterSpacing: "-0.04em"
    fontFeature: "tnum"
  letter:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "22px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "calt, liga"
  legend:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.01em"
    fontFeature: "tnum"
  button:
    fontFamily: "Schibsted Grotesk, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.005em"
  mono-prompt:
    fontFamily: "JetBrains Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "14.5px"
    fontWeight: 500
    lineHeight: 1.55
    letterSpacing: "-0.01em"
  mono-code:
    fontFamily: "JetBrains Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  mark: "4px"
  note: "6px"
  tile: "8px"
  well: "10px"
  inset: "12px"
  plate: "14px"
  pill: "999px"
spacing:
  margin: "12px"
  gutter: "24px"
  plate-pad: "28px"
  plate-pad-tablet: "22px"
  plate-pad-phone: "16px"
  panel-head: "12px"
  legend-top: "22px"
  figure: "88px"
  target: "44px"
components:
  plate:
    backgroundColor: "{colors.plate}"
    rounded: "{rounded.plate}"
    padding: "28px"
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.plate}"
    typography: "{typography.button}"
    rounded: "{rounded.pill}"
    padding: "0 18px"
    height: "44px"
  button-ink-hover:
    backgroundColor: "{colors.ink-hover}"
  button-ink-done:
    backgroundColor: "{colors.green-ink}"
  button-line:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.pill}"
    padding: "0 18px"
    height: "44px"
  button-line-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.plate}"
  button-icon:
    backgroundColor: "transparent"
    textColor: "{colors.term-dim}"
    rounded: "{rounded.well}"
    size: "44px"
  button-icon-done:
    textColor: "{colors.term-fix}"
  nav-link:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.well}"
    padding: "10px 12px"
  nav-link-hover:
    textColor: "{colors.ink}"
  prompt:
    backgroundColor: "{colors.wash}"
    textColor: "{colors.ink}"
    typography: "{typography.mono-prompt}"
    rounded: "{rounded.inset}"
    padding: "14px 18px 16px"
  terminal:
    backgroundColor: "{colors.term}"
    textColor: "{colors.term-ink}"
    typography: "{typography.mono-code}"
    rounded: "{rounded.well}"
    padding: "18px 20px"
  segmented:
    backgroundColor: "{colors.wash}"
    rounded: "{rounded.well}"
    padding: "3px"
  segmented-option:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.tile}"
    height: "38px"
  segmented-option-selected:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
  ticket:
    backgroundColor: "{colors.wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.tile}"
    padding: "10px 12px"
  ticket-answered:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.green-ink}"
  agent-reply:
    backgroundColor: "{colors.green-wash}"
    textColor: "{colors.green-ink}"
    rounded: "{rounded.well}"
    padding: "8px 12px"
  comment-note:
    backgroundColor: "{colors.verm-ink}"
    textColor: "{colors.plate}"
    rounded: "{rounded.note}"
    padding: "5px 9px"
  citation:
    backgroundColor: "{colors.sky-wash}"
    textColor: "{colors.blue-ink}"
    rounded: "{rounded.mark}"
    padding: "0 4px"
  run-state-cached:
    textColor: "{colors.ink-3}"
    typography: "{typography.label}"
  run-state-running:
    textColor: "{colors.orange-ink}"
    typography: "{typography.label}"
  run-state-ran:
    textColor: "{colors.green-ink}"
    typography: "{typography.label}"
  close-band:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.plate}"
    rounded: "{rounded.plate}"
    padding: "64px 28px 56px"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.plate}"
    rounded: "{rounded.pill}"
    padding: "10px 16px"
---

# Design System: tabula

## Overview

**Creative North Star: "The Live Figure Plate"**

tabula presents itself as a page from a journal: white figure plates laid on a cool grey desk, each plate a 12-column grid of lettered panels, each plate followed by its legend. The difference from print is that the panels are live tabula cards. A variable panel drives the others; a chart's reference line follows it, a table reruns and reports whether it ran or came from the cache, an HTML card receives the value. The page is read the way a scientist reads a figure: look at the panels, then read the legend for the explanation.

The chrome is black ink on white on grey and nothing else. Colour belongs to data and to state, drawn from the Okabe–Ito colour-blind-safe set, each hue with one fixed meaning across every figure. One grotesk carries every word; a monospace appears only where text is meant to be typed or pasted. Depth is a single soft lift under each plate. Density is that of a figure page: generous margins around the plates, compact and precise inside them, with hairlines only where a figure would draw an axis or a table rule.

Motion is a record, not decoration: the first plate prints in panel by panel with its legend last, and the comment figure replays the round trip from a drawn box to the agent's reply. Everything else moves only in answer to the reader's hand.

**Key Characteristics:**
- White plates (14 px corners, one lift shadow) on a cool grey desk.
- Colour only in data and state, with fixed Okabe–Ito roles.
- Bold lower-case panel letters; legends set "Fig. N | Title." bold, then regular.
- Schibsted Grotesk for everything; JetBrains Mono only for code, commands and text copied verbatim.
- One 12-column grid with a 24 px gutter governs every plate.
- States drawn as carefully lit or unlit: running, ran, cached, an empty queue column.

## Colors

A neutral print palette of ink, paper and desk, with the Okabe–Ito set reserved for what the data and the board's state say.

### Primary
- **Variable Blue** (blue): the variable. The monumental value of a slider, the slider thumb, data series and points in charts, the focus ring. Text in this role uses **Deep Variable Blue** (blue-ink): links, citation text, folder names in a tree, the live origin inside the prompt.
- **Sky** (sky) and **Sky Wash** (sky-wash): the lighter blue of a path trail, the terminal prompt sign, the selection colour and the citation chip ground.

### Secondary
- **Vermillion** (verm): the reference line that follows a variable, and the reviewer's marks (the drawn comment box, the circle on the barrier top, the red pen). Text uses **Deep Vermillion** (verm-ink): the reference-line label, the mark label, the comment note ground.

### Tertiary
- **Bluish Green** (green): the agent's answer and a finished run. The "ran" dot. Text and fills use **Deep Green** (green-ink) and **Green Wash** (green-wash): the agent's reply bubble, an answered ticket, freshly computed table values, a copy button that has copied.
- **Orange** (orange): a rerun in progress, the pulsing "running" dot. Text uses **Deep Orange** (orange-ink). Orange also marks the second population of points in a chart.

### Neutral
- **Desk** (desk): the page ground under every plate, and the masthead's translucent bar.
- **Plate** (plate): the white of every figure plate, and text on ink.
- **Ink** (ink): headings, panel letters, chart axes and ticks, table heads' underline, the primary button, the closing band. **Ink Hover** (ink-hover) is the primary button's hover.
- **Ink 2** (ink-2): panel titles, legend body, secondary copy, nav links at rest.
- **Ink 3** (ink-3): quiet labels: the variable's caption, column heads, the "cached" state, tree annotations, footer.
- **Rule** (rule): table row rules, the slider's unfilled track, a tree's spine, the dashed top of an empty queue column.
- **Wash** (wash): inset grounds inside or beside a plate: the prompt box, tickets, the segmented control's track.
- **Terminal** (term, term-ink, term-dim): the dark ground and text of terminals and code blocks. Syntax roles inside them: **keyword** (term-keyword), **string** (term-string), **error** (term-error), **fix** (term-fix), which also marks a copied icon button.

### Named Rules
**The Colour-Is-Data Rule.** Chrome is ink, plate and desk. A hue appears only when it says something about the data or the board's state.

**The Fixed Roles Rule.** Blue is the variable, vermillion is the reference line and the reviewer's mark, green is the agent's answer and a finished run, orange is a run in progress. A hue never changes meaning between figures.

**The Ink Variant Rule.** A bright Okabe–Ito hue draws marks, lines, dots and fills; any text in that role uses its -ink variant (blue-ink, verm-ink, green-ink, orange-ink), which holds contrast on white.

## Typography

**Display Font:** Schibsted Grotesk (with Helvetica Neue, Arial)
**Body Font:** Schibsted Grotesk (with Helvetica Neue, Arial)
**Label/Mono Font:** JetBrains Mono (with ui-monospace, SF Mono, Menlo), for code, commands and the agent prompt only

**Character:** One sturdy news grotesk does every job, from the 6rem variable numeral to 12 px axis ticks, as a journal sets its figures; the monospace is the voice of the terminal and appears only where the reader would type or paste.

### Hierarchy
- **Display** (800, clamp 2.25 to 3.3rem, 1.02, max width 25em; 2rem on phones): the page headline above Fig. 1. The closing band's single line uses the same style.
- **Headline** (800, clamp 1.75 to 2.6rem, 1.06): the one-sentence claim above each figure plate, at most about 26ch.
- **Variable** (800, 6rem, 0.86, tabular figures, Variable Blue): the current value of the hero variable; 5rem on phones.
- **Letter** (800, 22 px): the bold lower-case panel letter at a panel's top left.
- **Title** (600, 15 px, Ink 2): the panel's name beside its letter.
- **Body** (400, 17 px, 1.55; 16 px on phones): running copy and Methods text.
- **Legend** (400, 15 px, 1.55, max 75ch): figure legends.
- **Label** (600, 12 px, tabular): run state, column heads; chart tick labels use 12 px at 400 and axis labels 13 px at 500, held at that CSS size inside every SVG (see the Chart Text Rule).
- **Mono prompt** (500, 14.5 px, 1.55) and **Mono code** (400, 13 px, 1.6): the agent prompt; terminals, code blocks and folder trees.

### Named Rules
**The One Grotesk Rule.** Every word is Schibsted Grotesk. JetBrains Mono is for code, commands, file names and text the reader copies verbatim; never a third face.

**The Legend Rule.** A legend opens with "Fig. N | Title." in bold, then regular text in which each panel is named by its bold letter followed by a comma ("**a**, A variable is a card of its own").

**The Typeset Symbol Rule.** Every symbol, subscript, superscript and unit is typeset: E<sub>ads</sub>, CO<sub>2</sub>, eV Å<sup>−1</sup>, E − E<sub>0</sub>, with a true minus sign (−) and en dash bonds (C–O). Never plain text such as E_ads, CO2 or eV/A. In SVG charts, subscripts and superscripts are tspans with a baseline shift.

**The Chart Text Rule.** Chart and drawing text never shrinks with its panel. Text inside an SVG is sized as calc(12px or 13px * var(--k)), where --k is the SVG's viewBox units per CSS pixel, measured per SVG and kept current by a ResizeObserver; a chart's margins (axis offsets, tick lengths, label gaps) scale by the same k and the chart redraws when k changes, so labels keep their CSS size at every width.

## Layout

Every plate, legend row and the closing band is a 12-column grid with a 24 px gutter inside a 1440 px page with 12 px margins; plates pad 28 px, except the hero plate, which pads 22 px top and bottom so Fig. 1 and its prompt fit the first viewport. The hero chart is drawn in a 520 x 270 viewBox and the panel d drawing is capped at 150 px tall. The card-kinds plate (Fig. 3) packs its panels densely, so a short panel fills the gap beside a tall one. Panels take spans of the grid (Fig. 1 at desktop: variable 3, chart 5, table and HTML card 4 each, stacked). The legend row repeats the grid under its plate, the legend taking 7 columns and the call to action the right 4 or 5. Figures are separated by 88 px (96 px before Methods, 112 px before the closing band); the masthead is sticky and translucent over the desk.

Responsive steps, all on the same grid: at 1180 px and below (the iPad mini's 744 to 1133) the plate pad drops to 22 px and the gutter to 20 px, panels re-span to halves and full width, and the legend and prompt take the full row. At 900 px the masthead's section links move to a scrolling second row and the comment queue becomes two columns. At 640 px the pad is 16 px, the gutter 18 px, the margin 8 px, and every panel takes the full width. Text never shrinks to fit: body is 17 px, 16 px on phones, legends 15 px at every width. Every touch target is at least 44 px.

### Named Rules
**The One Grid Rule.** One geometry, the board's 12-column grid with a 24 px gutter, governs every figure; a panel is placed by span, never by a free width.

## Elevation & Depth

Depth is a single soft lift: each white plate rests on the grey desk with one two-layer shadow. Inside a plate everything is flat; insets are distinguished by the Wash tone, not by elevation. Small contact shadows appear only on objects that are physically picked or pressed: the slider thumb, the selected segment of a segmented control, and the miniature paper of a paper card.

### Shadow Vocabulary
- **Lift** (`box-shadow: 0 1px 2px rgb(16 19 23 / 0.06), 0 18px 40px -22px rgb(16 19 23 / 0.28)`): every figure plate. The only surface elevation.
- **Thumb** (`box-shadow: 0 1px 3px rgb(16 19 23 / 0.35)` with a 3 px white ring): the slider thumb.
- **Selected segment** (`box-shadow: 0 1px 2px rgb(16 19 23 / 0.12), 0 2px 6px -2px rgb(16 19 23 / 0.12)`): the chosen option of a segmented control.

### Named Rules
**The One Lift Rule.** Plates lift, nothing else does. No card inside a plate gets its own surface shadow.

## Shapes

Plates have gently rounded corners (14 px), and every inner shape steps down from there: the prompt box 12 px, terminals, code blocks, the segmented track and icon buttons 10 px, tickets and segments 8 px, the comment note 6 px, a citation chip and the focus ring 4 px. Text buttons and the toast are full pills. Lines are never ornament: a 1 px ink line is a chart axis or a table head's rule, a 1 px Rule line separates table rows or draws a folder tree's spine, and a dashed Rule line marks an empty queue column. The outlined button is drawn with a 1.5 px inset ring, the comment box with a 2 px vermillion inset ring. Circles are data: points, atoms, the cavity outlines, the state dot.

### Named Rules
**The Hairline-Is-An-Axis Rule.** A line is an axis, a table rule, a tree spine or a mark a reviewer drew; never a border for decoration.

## Components

### Buttons
Pill-shaped, decisive, 44 px tall.
- **Shape:** full pill (999 px), icon buttons rounded 10 px and 44 px square.
- **Ink (primary):** ink ground, white text, 15 px semibold, 0 18px padding, a 16 px line icon before the label. One ink button per region: the masthead's Copy prompt, the prompt box's Copy prompt.
- **Hover / Focus / Active:** hover lightens to Ink Hover over 160 ms; focus is a 2 px Variable Blue ring offset 2 px; pressing drops it 1 px.
- **Done:** after a copy the ink button turns Deep Green and reads "Copied" for 1.8 s, and a toast confirms; on the closing band the white button turns to the fix green.
- **Line (secondary):** transparent with a 1.5 px ink inset ring; fills with ink on hover. Used for Play again.
- **Icon (on terminals):** transparent, term-dim glyph, a faint white wash on hover, fix green when copied; always carries an aria-label.

### Chips
- **Citation:** Sky Wash ground, Deep Variable Blue text, 4 px corners, inline in a text card.
- **Run state:** a 12 px label with an 8 px dot at the right of a panel head. Cached: hollow Ink 3 ring, "cached". Running: pulsing orange dot, Deep Orange "running", the table's values dimmed to 28 %. Ran: solid green dot, "ran in 0.47 s" in Deep Green, the new values in Deep Green.

### Cards / Containers
- **Corner Style:** plates 14 px.
- **Background:** Plate on Desk; insets in Wash; terminals in Terminal; the closing band inverts to an ink plate with white text.
- **Shadow Strategy:** the Lift only (see Elevation & Depth).
- **Border:** none.
- **Internal Padding:** 28 px (22 px tablet, 16 px phone).
- **Panel:** a grid cell inside a plate, with no ground of its own; its head is the bold letter and the 15 px title on one baseline, 12 px above the content.

### Inputs / Fields
- **Slider:** a 2 px track, ink filled to the value and Rule beyond; a 24 px Variable Blue thumb with a white ring and contact shadow, scaling 1.15 while held; a 44 px hit area; its value set in the Variable style above it and a 0 / 10 / 20 scale below.
- **Segmented control:** Wash track, 3 px inset, 38 px options; the selected option becomes a white tile with the selected-segment shadow and semibold ink text.
- **Focus:** the 2 px Variable Blue ring; on the slider a white then blue double ring around the thumb.

### Navigation
- **Masthead:** sticky, Desk at 88 % with a 14 px blur; the wordmark (the four-tile mark and "tabula" in 800 lower case) at left, section links at right, the ink Copy prompt button last. Links are 15 px medium Ink 2, padding 10px 12px, rounded 10 px, and gain a 6 % ink wash on hover. Below 900 px the links move to a horizontally scrolling second row at 44 px height.

### Figure legend
The plate's caption, in a legend row on the same grid under the plate: "Fig. N | Title." bold, then panel-by-panel regular text naming each panel by its bold letter. A legend ends by saying when data are synthetic or a demonstration is replayed.

### Terminal and code
Dark Terminal ground, 10 px corners, 13 px mono at 1.6. Transcripts and inline code wrap (pre-wrap); copyable command blocks (Methods) never wrap: they keep each command on one line with white-space pre and scroll sideways, and a comment stands on its own line above the command it explains, so the copied text is exactly the commands. The prompt sign is Sky and not selectable, output is term-dim, an error line term-error, its fix term-fix. A code block opens with its file or stream name as a 12 px dim caption. Copyable blocks carry an icon button at top right.

### Comment round trip (signature)
A vermillion inset box drawn over a card, with a Deep Vermillion note above it; the agent's reply appears as a Green Wash bubble labelled "agent"; the comment moves as a ticket from the Queue column to Answered in a four-column board tab (Queue, Answered, Held, Done) whose empty columns show a dashed Rule line.

### Motion
One easing for everything, an expo-like ease-out (cubic-bezier(0.16, 1, 0.3, 1)). Two choreographed sequences only: the hero plate prints in, each panel unclipping from the top over 760 ms at 110 ms steps, the legend settling last at 480 ms; and Fig. 2 replays the comment round trip in four steps (0.5, 1.9, 3.2, 4.5 s) when it scrolls into view or Play again is pressed, the ticket sliding between columns over 620 ms. All other motion answers input: the reference line follows in 220 ms, state labels and values cross-fade in 160 to 300 ms. Under reduced motion every sequence resolves at once to its final frame.

### Named Rules
**The Unlit State Rule.** The quiet states are drawn as deliberately as the active ones: cached, running, ran, an empty queue column and a not-yet-answered comment each have their own mark.

## Do's and Don'ts

### Do:
- **Do** put every figure on a white plate (14 px corners, the Lift) on the Desk, with its panels placed on the 12-column, 24 px gutter grid.
- **Do** head every panel with its bold lower-case letter and a plain title, and caption every plate with a legend that opens "Fig. N | Title." in bold.
- **Do** keep each Okabe–Ito hue to its role: blue the variable, vermillion the reference and the reviewer's mark, green the agent's answer and a finished run, orange a run in progress; set text in the -ink variant.
- **Do** typeset every symbol and unit with real subscripts, superscripts and a true minus sign (E<sub>ads</sub>, CO<sub>2</sub>, eV Å<sup>−1</sup>).
- **Do** keep text at full size on an iPad mini (744 x 1133): body 17 px (16 px on phones), legends 15 px; re-span panels instead of shrinking type.
- **Do** size every text inside an SVG as calc(12px or 13px * var(--k)) with --k measured per SVG, and scale the chart margins by the same k, so chart labels keep their CSS size at every width.
- **Do** make every touch target at least 44 px and give icon-only controls an aria-label.
- **Do** draw the unlit states (cached, running, ran, empty) with their own marks.
- **Do** say in the legend when data are synthetic or a demonstration is replayed.

### Don't:
- **Don't** put a title attribute (or an SVG title) on anything: no native hover tooltips.
- **Don't** add subtitles under item names or counts beside rows and items.
- **Don't** use borders as decoration; a line is an axis, a table rule, a tree spine or a reviewer's mark.
- **Don't** colour chrome: no tinted headers, coloured section grounds or gradient accents.
- **Don't** write symbols as plain text (E_ads, CO2, kJ/mol, eV/A).
- **Don't** add a second surface shadow or lift a card inside a plate.
- **Don't** introduce a third typeface or set prose in the monospace.
- **Don't** use jargon where a plain word will do; show commands exactly as they are typed.
