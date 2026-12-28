// The two side panels under the one top row, in the desktop app and in a browser tab, styled as folio's (folio-desktop/inject/look.js): flush with the window's edges,
// square, one hairline on the inner edge, no lift; tabs as plain words; soft fills for chosen and hovered rows. CSS only.
(() => {
  if (window.top !== window || window.__canvaeBrowserRow === false || window.__canvaePanels || !(window.__canvaeBrowserRow || /Windows|Macintosh/.test(navigator.userAgent))) return;
  window.__canvaePanels = true;
  const PANES = ":is(.rail, .side-panel)";
  const CSS = `
:root { --inset: 0px !important; --cvp-hover: rgb(0 0 0 / .055); --cvp-on: rgb(0 0 0 / .08); --cvp-field: rgb(0 0 0 / .04); }
${PANES} { border: 0 solid var(--color-line-soft) !important; border-radius: 0 !important; box-shadow: none !important; background: #fcfcfb !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
.rail { border-right-width: 1px !important; }
.side-panel { border-left-width: 1px !important; }
.rail-resizer { display: block !important; top: 0 !important; bottom: 0 !important; }
@media (max-width: 720px) { .rail { top: 0 !important; right: auto !important; bottom: 0 !important; width: var(--rail-w) !important; height: auto !important; max-height: none !important; } .side-panel { inset: 0 !important; height: auto !important; } }

/* The panels' own corner buttons are in the top row. New page and New folder stand at the right of the board's title, one line. */
.rail-title-row { order: -1; min-height: 40px; padding-right: 78px; }
.rail-title-edit { right: 80px; top: 7px; }
.rail-title-input { order: -1; margin: 4px 78px 4px 8px; }
.rail-head { position: absolute; z-index: 1; top: 4px; right: 8px; min-height: 0; padding: 0; }
.rail-head :is([aria-label="Back to the workspace home"], [aria-label="Copy board id"]) { display: none; }
.panel-head { min-height: 40px; padding: 4px 8px; }
${PANES} .icon-button { border-radius: 6px !important; color: rgb(77 77 77); }
.rail-head .icon-button { width: 32px !important; height: 32px !important; }
${PANES} .icon-button:not(:disabled, .danger-solid):hover { background: var(--cvp-hover); color: rgb(17 17 17); }
${PANES} .icon-button[aria-pressed="true"] { background: var(--cvp-on); color: rgb(17 17 17); }
${PANES} .icon-button:active { transform: none; }

.rail-title { padding: 0 4px 0 16px; font-size: 13px; }
.rail-row { border-radius: 6px; }
.rail-row:hover { background: var(--cvp-hover); }
.rail-row[aria-current="page"] { background: var(--cvp-on); }

.panel-tabs { gap: 2px; padding: 0; background: none; }
.panel-tabs .pill { flex: none; height: 28px; padding: 0 8px; border-radius: 6px; background: none !important; box-shadow: none !important; font-size: 13px; color: var(--color-ink-faint); }
.panel-tabs .pill:hover { background: var(--cvp-hover) !important; color: var(--color-ink); }
.panel-tabs .pill[aria-selected="true"] { color: var(--color-ink); }
.panel-tabs .pill svg { display: none; }
.side-panel .comment-input { border-color: transparent; border-radius: 8px; background: var(--cvp-field); }
.side-panel .comment-input:focus-within { border-color: transparent; background: var(--cvp-on); }
.side-panel .thread.open .comment-input { background: var(--an-sheet, #fff); }
`;
  function start() {
    const style = document.createElement("style");
    style.id = "cvp-style";
    style.textContent = CSS;
    document.head.append(style);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
