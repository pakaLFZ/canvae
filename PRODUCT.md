# Product

<!-- impeccable:product-schema 1 -->

Inferred from README.md, skill/SKILL.md and the owner's one-line request ("like cavitas, we make a page for tabula as well") on 2026-12-11; the owner does not answer interview rounds, so every line below is drawn from the repository and labelled where it is a reading rather than a stated fact.

## Platform

web

## Stack

delegated (inferred): plain static HTML, CSS and a little JavaScript in `site/`, served as a static folder, after the cavitas.app site (static output pushed to a Vercel project). No framework.

## Users

Computational researchers (materials science, chemistry, machine-learned potentials) who run scripts on a remote cluster and work beside an AI coding agent (Claude Code, Codex). They look at results on a laptop or an iPad mini through VS Code port forwarding, and they want to see many results side by side, move a parameter, and say "this one, change that" without writing glue code.

## Product Purpose

tabula is a canvas of live cards for research. A board has titled pages; each page has variables (sliders and choices) and cards. A card is a script whose last stdout line is a chart, a table, an image or an HTML page; when a variable changes, the cards that depend on it run again, and HTML cards that bind it get the value at once. The user comments by drawing a box over cards; agents answer from the command line (`tabula watch`, `tabula comment reply`) and can bring the user's view to a card (`tabula invite`).

## Positioning

A research board that an agent builds and maintains: every change goes through the `tabula` command, every refusal names what was wrong and the command that fixes it, and the user's comments are a queue the agent works top first. Unlike notebooks (linear) and mood-board apps (static media), each card is a script that reruns on a variable.

## Operating Context

Boards are folders on disk (`board.json`, one folder per page and per card); one server serves a workspace of boards; charts are drawn in the browser by Observable Plot from data the script prints, never Python plotting; outputs are cached by script bytes and variable values. Comments, invitations and read-only links (`tabula link`) connect the user's browser to the agent's terminal.

## Capabilities and Constraints

Cards: chart, table, image, HTML (live viewers such as cavitas), Markdown text with citations (DOI, arXiv, PubMed, paperbank), code, PDF, video, paper, button, link, section, arrow. Controls: slider, segmented control, select. Page grid of 12 columns. Drawing mode (pen, highlighter, shapes). Search across boards. Trash and undo. Licence: Apache 2.0. Source remote: github.com/pakaLFZ/tabula (visibility not confirmed; do not link it publicly until the owner says so). Install today is from a checkout with bun.

## Brand Commitments

Name written lower-case: "tabula". The command has a second name, `canvas`. Sibling of cavitas (cavitas.app, same group); the board chrome takes cavitas's tokens. The owner bans native hover tooltips, card subtitles and counts beside rows, and borders used as decoration.

## Evidence on Hand

Real boards in `~/tabula-boards` (research content, unpublished: use only with the owner's consent). Demonstration data on the site is synthetic and labelled so. No users, testimonials, benchmarks or download counts exist; none may be invented.

## Product Principles

- Show the card rerunning, not a description of it.
- The agent and the researcher share one board: the terminal and the canvas are two views of the same folder.
- Plain words; the command line is shown exactly as it is typed.

## Accessibility & Inclusion

Readable on an iPad mini (744 x 1133 CSS px portrait) at full text size; touch targets 44 px.
