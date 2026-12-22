// The two side panels in the Windows app, styled as folio's (folio-desktop/inject/look.js): flush with the window's edges,
// square, one hairline on the inner edge, no lift; tabs as plain words; soft fills for chosen and hovered rows. CSS only.
(() => {
  if (window.top !== window || window.__canvaePanels || !/Windows/.test(navigator.userAgent)) return;
  window.__canvaePanels = true;
  const PANES = ":is(.rail, .side-panel)";
  const CSS = `
:root { --inset: 0px !important; --cvp-hover: rgb(0 0 0 / .055); --cvp-on: rgb(0 0 0 / .08); --cvp-field: rgb(0 0 0 / .04); }
${PANES} { border: 0 solid var(--color-line-soft) !important; border-radius: 0 !important; box-shadow: none !important; background: #fcfcfb !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
.rail { border-right-width: 1px !important; }
.side-panel { border-left-width: 1px !important; }
.rail-resizer { top: 0 !important; bottom: 0 !important; }
@media (max-width: 720px) { .rail { top: 0 !important; right: auto !important; bottom: 0 !important; width: var(--rail-w) !important; height: auto !important; max-height: none !important; } .side-panel { inset: 0 !important; height: auto !important; } }

/* The panels' buttons for home, their toggles and Copy page reference are in the top row, so the heads give that room back. */
.rail-head { min-height: 40px; padding: 4px 8px; }
.rail-head [aria-label="Back to the workspace home"] { display: none; }
.panel-head { min-height: 40px; padding: 4px 8px; }
${PANES} .icon-button { border-radius: 6px !important; color: rgb(77 77 77); }
:is(.rail-head, .panel-head) .icon-button { width: 32px !important; height: 32px !important; }
${PANES} .icon-button:not(:disabled, .danger-solid):hover { background: var(--cvp-hover); color: rgb(17 17 17); }
${PANES} .icon-button[aria-pressed="true"] { background: var(--cvp-on); color: rgb(17 17 17); }
${PANES} .icon-button:active { transform: none; }

.rail-title { padding: 6px 16px 10px; font-size: 13px; }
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
.settings-popover { top: 42px !important; border: 1px solid var(--color-line-soft); border-radius: 10px !important; background: #fff !important; box-shadow: rgb(0 0 0 / .1) 0 12px 32px -14px !important; -webkit-backdrop-filter: none; backdrop-filter: none; }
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
