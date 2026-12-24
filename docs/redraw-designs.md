# Redrawing less: three designs not yet built

**These three ideas come from a report on building a board of 440 cards, where 34 of 54 minutes went on waiting for redraws.** The first three steps are built: more scripts at once, `canvae wait` and `canvae refresh --stale`. The designs below are this project's own and wait for a decision. No time below has been measured unless it says so.

## Try a script on a few cards first

**`canvae card try <id>[,<id>...] --script new.py` would run a new script for the named cards and leave the board as it is.** The server already gives a script its request on stdin and reads its last line. A trial would use the same path with a folder under `.canvae/try/` in place of the cache, would not touch `card.json`, and would print each card's output, time and error. With `--shot` it would also render the output to a PNG. The cost is small, since `Runner.run` only has to be split into "run a script" and "keep its result". The point to decide is whether a good trial should be kept: if it is stored under the key the card would get, the later apply finds it and does not run it again.

## Apply several edits, redraw once

**`canvae apply --no-run` would change the board and leave the old outputs on show, marked as old, until `canvae refresh` runs them.** Today every edit to a shared script changes the cache key of every card that uses it, so three edits in a row start three redraws. The runner drops a queued run when a newer one replaces it, but runs already started finish first. The runner would keep a set of held cards, `canvae check` would report them as stale, and `canvae refresh --stale` would include them. The set must be written to disk, or a server restart would run them all. Cards on screen could go first, but the server does not know what a browser shows, so that needs a message from the page and is best left for later.

## One browser for all covers

**Card scripts that draw a cover with cavitas each start a headless Chromium, and one shared browser could replace them.** The report gives 9.8 s for such a card and suspects the browser start, but did not measure it. The server already keeps one Chromium for posters. It could pass its address to scripts as an environment variable, and `cavitas.save_frames` could connect to it instead of starting its own. This needs a change in cavitas as well as here. The first step is to time one site card with and without the browser start, because the design is only worth building if that start is most of the 9.8 s.

## Suggested order

**Build `apply --no-run` first, then `card try`, and measure before touching the browser.** Seven large redraws were counted in the report, most of them after small edits, so running once after several edits should save the most.
