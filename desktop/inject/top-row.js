// A board's controls in the desktop app's top row (inject/titlebar.js draws the row), arranged as folio's: Back, Forward and
// All boards, then the left panel's toggle and Read only; the tools centred when there is room; Copy page reference, Settings,
// "..." and the right panel's toggle beside the window buttons. When the row is short of room, controls fold into "..." a step at
// a time, by measured width. canvae's own elements stay where React put them; only their place and look change.
(() => {
  if (window.top !== window || window.__canvaeRow || !/Windows|Macintosh/.test(navigator.userAgent)) return;
  window.__canvaeRow = true;
  const ROW = 40;
  const MAC = /Macintosh/.test(navigator.userAgent);
  /** The window buttons at the right end: Windows has them there, the Mac at the left. */
  const CAPTION = MAC ? 0 : 138;
  const GROUP = 10;
  const SLOT = 34;
  /** Where the board's own buttons begin: after Back, Forward and All boards. */
  const LEFT_EDGE = "(var(--cvt-left, 8px) + 110px)";
  /** What folds into "...", one step at a time as room runs out. */
  const STEPS = [[".toolbar .zoom"], ['.toolbar > [aria-label="Search"]', ".toolbar > .rule"], [".toolbar .story"]];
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
html body [data-cvr-folded][data-cvr-folded], .cvr-more[hidden], .toolbar > .icon-button[aria-label="Delete"] { display: none !important; }
.toolbar [data-tip]:hover::after { bottom: auto !important; top: calc(100% + 6px) !important; }
.toolbar .selection-bar { bottom: auto; top: calc(100% + 12px); }

/* The drawing tools' options: the second row under the top one, between the open panels, so nothing moves when it comes. */
.toolbar > adnotae-options:not([hidden]) { position: fixed; top: 0; bottom: auto; left: var(--rail-w, 0px); right: var(--panel-w, 0px); width: auto; padding: 0; container-type: inline-size; transform: none; border-radius: 0; box-shadow: 0 1px 0 var(--color-line-soft); }
.page-dock { top: 12px; left: 12px; }

.cvr-menu { position: fixed; z-index: 2147483001; top: ${ROW + 2}px; min-width: 200px; padding: 4px; border: 1px solid rgb(0 0 0 / .07); border-radius: 8px; background: #fff; box-shadow: 0 12px 32px -12px rgb(0 0 0 / .18); font: 13px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
.cvr-menu button { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: var(--cvr-strong); text-align: left; font: inherit; cursor: default; outline: 0; }
.cvr-menu button:is(:hover, :focus) { background: var(--cvr-hover); }
`;

  /** The first element matching a selector's box on the screen, or null. */
  const box = (selector) => { const node = document.querySelector(selector); return node ? node.getBoundingClientRect() : null; };

  /** Folds the first `steps` steps of STEPS, shows "..." when any control is folded, and places Settings and Copy beside it. */
  function fold(steps, more) {
    let folded = false;
    STEPS.forEach((step, i) => step.forEach((selector) => document.querySelectorAll(selector).forEach((node) => {
      node.toggleAttribute("data-cvr-folded", i < steps);
      folded = folded || i < steps;
    })));
    more.hidden = !folded;
    document.documentElement.style.setProperty("--cvr-settings", `${CAPTION + 8 + SLOT * (folded ? 2 : 1)}px`);
  }

  /** Lays the row out with the fewest folds that fit: the tools in the middle when they can be, else as near it as the groups at the ends allow. */
  function fit(more) {
    for (let steps = 0; steps <= STEPS.length; steps++) {
      fold(steps, more);
      const tools = box(".toolbar");
      if (!tools) return;
      const lowest = Math.max(...[".rail-toggle", ".panel-copy", ".panel-lock"].map(box).filter((b) => b && b.width).map((b) => b.right)) + GROUP;
      const ends = [".panel-toggle", ".panel-settings", ".cvr-more"].map(box).filter((b) => b && b.width).map((b) => b.left);
      const highest = Math.min(innerWidth - CAPTION, ...ends) - GROUP - tools.width;
      const left = Math.max(lowest, Math.min(innerWidth / 2 - tools.width / 2, highest));
      document.documentElement.style.setProperty("--cvr-left", `${Math.round(left)}px`);
      if (lowest <= highest) return;
    }
  }

  /** Opens or closes the "..." menu: each folded control by its name, a click on it clicks the control. */
  function toggleMenu(more) {
    const close = () => {
      document.querySelector(".cvr-menu")?.remove();
      more.setAttribute("aria-expanded", "false");
      removeEventListener("pointerdown", outside, true);
    };
    const outside = (e) => { if (!e.target.closest?.(".cvr-menu, .cvr-more")) close(); };
    if (document.querySelector(".cvr-menu")) return close();
    const menu = document.createElement("div");
    menu.className = "cvr-menu";
    menu.setAttribute("role", "menu");
    for (const node of document.querySelectorAll("[data-cvr-folded]")) {
      for (const target of node.matches("button") ? [node] : node.querySelectorAll("button")) {
        const item = document.createElement("button");
        item.type = "button";
        item.setAttribute("role", "menuitem");
        item.textContent = target.getAttribute("aria-label");
        item.addEventListener("click", () => { close(); target.click(); });
        menu.append(item);
      }
    }
    menu.style.right = `${innerWidth - more.getBoundingClientRect().right}px`;
    menu.addEventListener("keydown", (e) => {
      const items = [...menu.children];
      const at = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); more.focus(); }
    });
    document.documentElement.append(menu);
    more.setAttribute("aria-expanded", "true");
    menu.firstElementChild?.focus();
    addEventListener("pointerdown", outside, true);
  }

  /** Dresses a board once React has put it on the page, and fits the row again when its controls or the window change. */
  function dress(app) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "cvr-more";
    more.setAttribute("aria-label", "More");
    more.setAttribute("aria-haspopup", "menu");
    more.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>';
    more.addEventListener("click", () => toggleMenu(more));
    document.body.append(more);
    let frame = 0;
    const refit = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => fit(more)); };
    const sizes = new ResizeObserver(refit);
    let watched = null;
    const watch = () => {
      const tools = app.querySelector(":scope > .toolbar");
      if (tools !== watched) {
        if (watched) sizes.unobserve(watched);
        if (tools) sizes.observe(tools);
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
    addEventListener("focus", tint);
    addEventListener("blur", tint);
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
