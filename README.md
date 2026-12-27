<p align="center"><img src="docs/images/icon.png" width="96" alt="The canvae icon"></p>

# canvae

A canvas of live research cards you share with your AI agent.

![A canvae board: charts and a table as cards, a box drawn around one point, and beside it the question and the agent's answer](docs/images/app.png)

A new canvae opens empty, and this is where you start:

![An empty canvae with New board and New project](docs/images/empty.png)

## Install

| Your computer | Do this |
|---|---|
| Mac (Apple silicon, macOS 13 or later) | Open `canvae_<version>_macos_arm64.dmg` from the [latest release](https://github.com/pakaLFZ/canvae/releases/latest) and drag canvae to Applications. It is signed and checked by Apple. |
| Windows 10 and 11 (x64) | Save `canvae-<version>-windows-portable.exe` anywhere and open it: portable, nothing to install. The first start unpacks it, which takes some seconds. It is not signed, so Windows may warn at first: choose More info, then Run anyway. |
| A server, or the command line | From a checkout, with [bun](https://bun.sh): [Run canvae from a checkout](docs/run.md). It has a line you can paste into your agent. |

## Use it with your agent

1. Tell your agent: use canvae, run `canvae skill` first. The guide comes with the command, so there is no skill to install. The app puts the command in place when it opens, as `~/.local/bin/canvae` on a Mac and in `%LOCALAPPDATA%\Microsoft\WindowsApps` on Windows, and leaves a `canvae` of your own alone. "Copy a line for your agent" (the canvae menu on a Mac, Settings on Windows) gives the line with the path your agent needs.
2. Ask it for a board of your results. Scripts draw the cards, and you see them as they come.
3. Choose Region (R), drag a box over the part you mean, and say what should change. The agent answers in the thread and redraws the card.

## What it does

| | |
|---|---|
| Puts everything in view | Charts, tables, images, papers and web pages as cards on one canvas you can zoom. |
| Stays live | Sliders and choices run the cards that depend on them again. |
| Keeps comments in place | A comment stays on the part you boxed, with what was under it. |
| Works with other programs | Copy cards to and from folio, PowerPoint, Word or Excel. |
| Reaches your servers | Pick a host from your ssh settings in the device list. canvae sets itself up there after one question, and connects again by itself when the network was away. |

Every command and card: [reference](docs/reference.md), or `canvae skill`.

## Your files

Boards are plain folders in `~/canvae-boards`. Every plot and table is traced: the script that drew it is kept in the card's folder with the sha256 of that script and of every data file it lists as an input. `canvae trace` lists them, and `canvae check` names any card whose data changed after it ran.

## Build from source

```bash
git clone https://github.com/pakaLFZ/canvae && cd canvae
desktop/build.sh       # the Mac app; needs bun and Rust
```

On Windows, `desktop/build-windows.sh`. Boards made under the earlier name, tabula, keep working.

## Licence

[Apache-2.0](LICENSE).

Part of [adnotae](https://fuzhili.me/adnotae/), apps you share with your agent: [paperbank](https://github.com/pakaLFZ/paperbank) (read papers), [folio](https://github.com/pakaLFZ/folio) (make slides) and [narro](https://github.com/pakaLFZ/narro) (make videos).
