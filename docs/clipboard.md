# Copying between canvae and other programs

A copied card is offered to any program that reads the system clipboard, and what another program copied becomes a card. canvae needs no other program for this and calls none. The board's own copy and paste of cards is in [reference.md](reference.md).

## The formats

A copy is written in the clipboard's ordinary formats ([Clipboard API](https://www.w3.org/TR/clipboard-apis/)): `image/png` for one picture, `text/html` for words, tables and pictures, and `text/plain`, which stays the line that names the card for a prompt (`canvae card <board>/<page>/<card>`).

In the HTML each item is one element with a `data-clip` attribute, whose JSON adds what HTML cannot say. A program that does not know the attribute ignores it; canvae reads it from any program that writes it.

| Field | Meaning |
|---|---|
| `clip` | `1`, the version of this form |
| `from` | the program's name |
| `place` | where the item stands in that program; canvae writes `<board>/<page>/<card>` (optional) |
| `kind` | `text`, `table`, `picture` or `paper` |
| `id` | which copy this is (optional) |
| `title`, `w`, `h` | the item's title, and its size in CSS pixels |
| `cite` | for a paper, `doi:...`, `arxiv:...` or another key canvae reads |
| `source` | what drew a picture: `{"script", "sha256", "inputs": [{"file", "sha256"}]}`, file names only, never a path |
| `chart` | a chart's data, in the form a card script prints |

Mathematics stays `$...$` or `$$...$$` inside `<span data-math>`; a dollar sign outside one is a dollar sign.

Why no private clipboard type: Safari's engine shows one only to pages of the same address ([WebKit](https://webkit.org/blog/8170/clipboard-api-improvements/)), while it keeps an attribute in the HTML. tldraw carries its shapes the same way ([tldraw](https://tldraw.dev/sdk-features/clipboard)).

## What a copy offers

| Card | Offered to other programs |
|---|---|
| Text block | its words as HTML, with values filled in and citations as author and year linked to the paper |
| Code block | the code |
| Table | an HTML table |
| Chart | a PNG at 450 dots an inch, with its data; a reference line that follows a variable is fixed where it stands |
| Image | its picture |
| HTML card | a picture of it as it shows now (a turned structure stays turned), else its cover or poster |
| Paper | its full reference |
| Web address | a link |
| Control, button, section | nothing |

Words and tables go on the clipboard at once; a picture joins it when it is drawn. On a page opened over plain http from another machine the browser allows no pictures on the clipboard, and only words and tables are offered.

## What a paste makes

In this order: cards copied in this browser, as full copies; items with `data-clip`; a file; HTML that holds one table and no other words; then an address, a DOI or words, as before.

| Item | Becomes |
|---|---|
| Words | a text block in Markdown |
| Table | a table card: `data.json` beside a script that prints it |
| Picture | an image card, or a chart card (`data.json` beside its script) when the chart's data came with it |
| Paper | a paper card |

Cards land at the pointer, else in the middle of the view, one below the other. A pasted card is a copy: nothing in it follows the original. Undo takes it off.

Code: `web/src/clipFormat.ts` (the HTML, both ways), `clipOffer.ts` and `cardPictures.tsx` (what a copy offers), `clipPaste.ts` (what a paste makes), `clipboard.ts` (which paste wins), `POST /api/pages/<page>/data` in `src/server/boardapp.ts`. Checked by `bun test/clipboard.ts`; copying to and from folio was run by script in Chromium and in Safari's engine on macOS (2026-12-26). Not tried in PowerPoint, Word or Excel.
