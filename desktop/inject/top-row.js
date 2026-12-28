// A board's controls in the one top row of the desktop app and of a browser tab (inject/titlebar.js draws the row), arranged as folio's: Back, Forward and
// All boards, then the left panel's toggle and Read only; the tools centred when there is room; Copy page reference, Settings,
// "..." and the right panel's toggle beside the window buttons. When the row is short of room, controls fold into "..." one at
// a time, by measured width (inject/fold.js), Read only after all the tools. canvae's own elements stay where React put them; only their place and look change.
(() => {
  const BROWSER = Boolean(window.__canvaeBrowserRow);
  if (window.top !== window || window.__canvaeBrowserRow === false || window.__canvaeRow || !window.__canvaeFold || !(BROWSER || /Windows|Macintosh/.test(navigator.userAgent))) return;
  window.__canvaeRow = true;
  const ROW = 40;
  const MAC = /Macintosh/.test(navigator.userAgent);
  /** The window buttons at the right end: Windows has them there, the Mac at the left, a browser tab nowhere. */
  const CAPTION = MAC || BROWSER ? 0 : 138;
  const GROUP = 10;
  const SLOT = 34;
  /** Where the board's own buttons begin: after Back, Forward and All boards. */
  const LEFT_EDGE = "(var(--cvt-left, 8px) + var(--cvt-navs, 110px))";
  const { more, fit: foldUntil, mark } = window.__canvaeFold.create([...window.__canvaeFold.STEPS, [".panel-lock"]]);
  const CORNERS = ".rail-toggle, .panel-toggle, .panel-copy, .panel-lock, .panel-settings";
  const BTN = `:is(.rail-toggle, .panel-toggle, .panel-copy, .panel-lock, .panel-settings > .icon-button, .cvr-more, .toolbar .icon-button, .toolbar .zoom-level)`;
  const TOP = (ROW - 32) / 2 - ROW;
  const CSS = `
:root { --cvr-ink: rgb(77 77 77); --cvr-strong: rgb(17 17 17); --cvr-hover: rgb(0 0 0 / .055); --cvr-on: rgb(0 0 0 / .08); }
html { overflow: hidden !important; }
body { overflow: visible !important; z-index: 1 !important; }
.cvt-bar { z-index: 0 !important; }
:is(${CORNERS}, .toolbar) { top: ${TOP}px !important; bottom: auto !important; }
.rail-toggle { left: calc${LEFT_EDGE} !important; }
.panel-copy { left: calc(${LEFT_EDGE} + ${SLOT}px) !important; right: auto !important; }
.panel-lock { left: calc(${LEFT_EDGE} + ${2 * SLOT}px) !important; right: auto !important; }
.panel-toggle { right: ${CAPTION + 8}px !important; }
.panel-toggle .news { top: 5px; right: 5px; }
.panel-settings { display: block !important; right: var(--cvr-settings, ${CAPTION + 8 + SLOT}px) !important; }
.settings-popover { top: 4px !important; right: 8px !important; width: 340px !important; max-width: calc(100vw - 16px); max-height: calc(100vh - ${ROW + 8}px); overflow-y: auto; border: 1px solid var(--color-line-soft) !important; border-radius: 10px !important; background: #fff !important; box-shadow: rgb(0 0 0 / .1) 0 12px 32px -14px !important; }
.cvr-more { position: fixed; z-index: 401; top: ${TOP}px; right: ${CAPTION + 8 + SLOT}px; }
.toolbar { left: var(--cvr-left, 200px) !important; transform: none !important; padding: 0 !important; border: 0 !important; background: none !important; box-shadow: none !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
.toolbar > .rule.vertical { height: 16px; margin: 0 4px; }
${BTN} { width: 32px !important; height: 32px !important; padding: 0 !important; border: 0 !important; border-radius: 6px !important; background: transparent !important; box-shadow: none !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; color: var(--cvr-ink) !important; display: inline-grid !important; place-items: center !important; transform: none !important; cursor: default !important; transition: background-color 80ms linear, color 80ms linear !important; }
.toolbar .zoom-level { width: 44px !important; min-width: 44px !important; font-family: inherit !important; }
${BTN} svg { width: 16px !important; height: 16px !important; stroke-width: 1.7 !important; }
.shared-tools .icon-button svg { width: 18px !important; height: 18px !important; stroke-width: 1.6 !important; }
.shared-tools .icon-button[aria-pressed="true"]:not(#cvr) { background: var(--an-chosen, #e7eefb) !important; color: var(--an-chosen-ink, #2b56a6) !important; }
${BTN}:not(:disabled):hover { background: var(--cvr-hover) !important; color: var(--cvr-strong) !important; }
${BTN}:not(.shared-tools *):is([aria-pressed="true"], :is(.cvr-more, .panel-settings > *)[aria-expanded="true"]) { background: var(--cvr-on) !important; color: var(--cvr-strong) !important; }
${BTN}:not(:disabled):active { background: rgb(0 0 0 / .1) !important; }
${BTN}:focus-visible { outline: 2px solid var(--cvr-strong) !important; outline-offset: -2px !important; }
html.cvr-blur ${BTN} { color: rgb(0 0 0 / .36) !important; }
.toolbar [data-tip]:hover::after { bottom: auto !important; top: calc(100% + 6px) !important; }
.toolbar .selection-bar { bottom: auto; top: calc(100% + 12px); }

/* The drawing tools' options: the second row under the top one, between the open panels, so nothing moves when it comes. */
.toolbar > adnotae-options:not([hidden]) { position: fixed; top: 0; bottom: auto; left: var(--rail-w, 0px); right: var(--panel-w, 0px); width: auto; padding: 0; container-type: inline-size; transform: none; border-radius: 0; box-shadow: 0 1px 0 var(--color-line-soft); }
.page-dock { top: 12px; left: 12px; }
`;

  /** The first element matching a selector's box on the screen, or null. */
  const box = (selector) => { const node = document.querySelector(selector); return node ? node.getBoundingClientRect() : null; };

  /** Lays the row out with the fewest folds that fit: the tools in the middle when they can be, else as near it as the groups at the ends allow. */
  function fit() {
    foldUntil(() => {
      const page = document.documentElement.style;
      page.setProperty("--cvr-settings", `${CAPTION + 8 + SLOT * (more.hidden ? 1 : 2)}px`);
      const tools = box(".toolbar");
      if (!tools) return true;
      const lowest = Math.max(...[".rail-toggle", ".panel-copy", ".panel-lock"].map(box).filter((b) => b && b.width).map((b) => b.right)) + GROUP;
      const ends = [".panel-toggle", ".panel-settings", ".cvr-more"].map(box).filter((b) => b && b.width).map((b) => b.left);
      const highest = Math.min(innerWidth - CAPTION, ...ends) - GROUP - tools.width;
      page.setProperty("--cvr-left", `${Math.round(Math.max(lowest, Math.min(innerWidth / 2 - tools.width / 2, highest)))}px`);
      return lowest <= highest;
    });
  }

  /** Dresses a board once React has put it on the page, and fits the row again when its controls or the window change. */
  function dress(app) {
    document.body.append(more);
    let frame = 0;
    const refit = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
    const sizes = new ResizeObserver(refit);
    const marks = new MutationObserver(mark);
    let watched = null;
    const watch = () => {
      const tools = app.querySelector(":scope > .toolbar");
      if (tools !== watched) {
        if (watched) sizes.unobserve(watched);
        if (tools) sizes.observe(tools);
        marks.disconnect();
        if (tools) marks.observe(tools, { subtree: true, attributeFilter: ["aria-pressed"] });
        watched = tools;
      }
      refit();
    };
    new MutationObserver(watch).observe(app, { childList: true });
    addEventListener("resize", refit);
    addEventListener("cvt-lights", refit);
    watch();
  }

  function start() {
    const style = document.createElement("style");
    style.id = "cvr-style";
    style.textContent = CSS;
    document.head.append(style);
    const tint = () => document.documentElement.classList.toggle("cvr-blur", !document.hasFocus());
    if (!BROWSER) {
      addEventListener("focus", tint);
      addEventListener("blur", tint);
    }
    const look = () => document.querySelector(".app");
    if (look()) return dress(look());
    const arrival = new MutationObserver(() => {
      if (!look()) return;
      arrival.disconnect();
      dress(look());
    });
    arrival.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
