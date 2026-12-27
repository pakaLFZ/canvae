# canvae

Every plot and table on a canvae board is traced: the script that drew it is kept in the card's folder with the sha256 of that script and of every data file it lists as an input, so the code behind each figure keeps its context. `canvae trace` lists them, and `canvae check` names any card whose data changed after it ran.

A canvas of live cards for research. Scripts draw charts, tables, images and HTML pages as cards on titled pages; sliders and choices rerun the cards that depend on them; comments drawn over the cards are answered by agents from the command line.

![A canvae board: a cavitas player of one carbon dioxide molecule crossing an ALF cell (Fig. 1) above the band's energy chart (Fig. 2); the Comment tool boxes the chart, asks for a red, thicker curve, and the chart is restyled](docs/shots/board-alf-co2-band.gif)

Pages are listed on the left. The bar at the bottom selects, pans, writes text, comments, draws, searches and zooms. The right panel holds the comments.

## Set up with an agent

Copy this line into a coding agent (Claude Code, Codex or another):

```text
Install canvae: install bun from https://bun.sh if it is missing, clone https://github.com/pakaLFZ/canvae, run `bun install && (cd web && bun install && bunx vite build)` inside it, link its bin/canvae into ~/.local/bin (on PATH), run `canvae skill` and follow it, then tell me to run `canvae home`.
```

## Set up by hand

With [bun](https://bun.sh):

```bash
git clone https://github.com/pakaLFZ/canvae && cd canvae
bun install && (cd web && bun install && bunx vite build)
ln -s "$PWD/bin/canvae" ~/.local/bin/canvae
```

## Launch

`canvae home` starts the server of the default workspace (`~/canvae-boards`) on port 4321 (another port when 4321 is taken) and opens it where you are:

| Where canvae runs | What to do |
|---|---|
| Your own computer | Run `canvae home` and open the `http://localhost:4321/` address it prints. |
| A remote machine, through VS Code (Remote-SSH) | Run `canvae home` in VS Code's terminal on that machine. VS Code forwards the port and opens the board in your browser; `canvae open`, run in `~/canvae-boards`, opens it again later. |
| A remote machine, over plain ssh | Connect with `ssh -L 4321:127.0.0.1:4321 <host>` (or put `LocalForward 4321 127.0.0.1:4321` in that host's block of `~/.ssh/config`), run `canvae home`, and open `http://localhost:4321/`. |

The desktop app does this by itself: pick a host from your ssh settings in its device list, and it sets canvae up there after one question, connects, and connects again when the network was away.

The desktop app also puts the `canvae` command in place for your agent when it opens, as `~/.local/bin/canvae` on a Mac and in `%LOCALAPPDATA%\Microsoft\WindowsApps` on Windows, and leaves a `canvae` of your own alone; "Copy a line for your agent" (the canvae menu on a Mac, Settings on Windows) gives the line with the path your agent needs.

Then, inside the workspace:

```bash
cd ~/canvae-boards
canvae new --title "NEB bands"     # a board in the workspace
canvae stop                        # stop the server
```

Tell your agent: use canvae, run `canvae skill` first. The guide comes with the command, so there is no skill to install (`canvae skill install` still writes it as one).

`canvae --help` lists every command. Boards made under the earlier name, tabula, keep working.

Details: [docs/reference.md](docs/reference.md).
