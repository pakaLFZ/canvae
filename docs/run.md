# Run canvae from a checkout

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

Then, inside the workspace:

```bash
cd ~/canvae-boards
canvae new --title "NEB bands"     # a board in the workspace
canvae stop                        # stop the server
```

Tell your agent: use canvae, run `canvae skill` first. The guide comes with the command, so there is no skill to install (`canvae skill install` still writes it as one).

`canvae --help` lists every command. Boards made under the earlier name, tabula, keep working.

Details: [docs/reference.md](reference.md).
