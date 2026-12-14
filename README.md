# canvae

A canvas of live cards for research. Scripts draw charts, tables, images and HTML pages as cards on titled pages; sliders and choices rerun the cards that depend on them; comments drawn over the cards are answered by agents from the command line.

![A canvae board: the Comment tool boxes the energy chart of an ALF NEB band, shown below its cavitas player, asks for a red, thicker curve, and the chart is restyled](docs/shots/board.gif)

Pages are listed on the left. The bar at the bottom selects, pans, writes text, comments, draws, searches and zooms. The right panel holds the comments.

## Set up with an agent

Copy this line into a coding agent (Claude Code, Codex or another):

```text
Install canvae: install bun from https://bun.sh if it is missing, clone https://github.com/pakaLFZ/canvae, run `bun install && (cd web && bun install && bunx vite build)` inside it, link its bin/canvae into ~/.local/bin (on PATH), run `canvae skill install`, check that `canvae --help` works, then tell me to run `canvae home`.
```

## Set up by hand

With [bun](https://bun.sh):

```bash
git clone https://github.com/pakaLFZ/canvae && cd canvae
bun install && (cd web && bun install && bunx vite build)
ln -s "$PWD/bin/canvae" ~/.local/bin/canvae
```

`canvae home` opens the default workspace (`~/canvae-boards`) in the browser, `canvae --help` lists every command, and `canvae manual` is the full guide for agents. Boards made under the earlier name, tabula, keep working.

Details: [docs/reference.md](docs/reference.md).
