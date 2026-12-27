// The "..." that takes the tools a narrow window has no room for: the least used go first, one at a time, and each works from
// the menu as it does in the row. The first five tools never go. One mechanism for the desktop app's top row (top-row.js) and
// the tools at the foot of the browser window (web/src/toolsFit.ts), which bundles this file.
(() => {
  if (window.top !== window || window.__canvaeFold) return;
  const tool = (label) => `:is(.shared-tools, .toolbar) > [aria-label="${label}"]`;
  /** What goes, in its order: each step is what leaves the row together. */
  const STEPS = [
    [tool("Eraser")],
    [tool("Shapes")],
    [tool("Highlighter")],
    [tool("Arrow")],
    [tool("Hand"), ".shared-tools > .rule"],
    [".toolbar .zoom", ".toolbar > .rule:has(+ .zoom)"],
    [tool("Search"), ".toolbar > .rule"],
    [".toolbar .story"],
  ];
  const CSS = `
html body [data-cvr-folded][data-cvr-folded], html body .cvr-more[hidden] { display: none !important; }
html body .cvr-more[data-chosen]:not(#cvr) { background: var(--an-chosen, #e7eefb) !important; color: var(--an-chosen-ink, #2b56a6) !important; }
.cvr-menu { position: fixed; z-index: 2147483001; min-width: 200px; overflow-y: auto; padding: 4px; border: 1px solid rgb(0 0 0 / .07); border-radius: 8px; background: #fff; box-shadow: 0 12px 32px -12px rgb(0 0 0 / .18); font: 13px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
.cvr-menu button { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: rgb(17 17 17); text-align: left; font: inherit; cursor: default; outline: 0; }
.cvr-menu button::before { content: ""; width: 16px; margin-right: -8px; }
.cvr-menu button:has(svg)::before { display: none; }
.cvr-menu svg { flex: none; width: 16px; height: 16px; stroke-width: 1.7; }
.cvr-menu button:is(:hover, :focus):not(:disabled) { background: rgb(0 0 0 / .055); }
.cvr-menu button:disabled { color: rgb(0 0 0 / .36); }
.cvr-menu button[aria-checked="true"] { background: var(--an-chosen, #e7eefb); color: var(--an-chosen-ink, #2b56a6); }
@media (pointer: coarse) { .cvr-menu button { height: 44px; } }
`;

  /** The buttons a folded piece holds. */
  const buttons = (node) => (node.matches("button") ? [node] : [...node.querySelectorAll("button")]);
  const folded = () => [...document.querySelectorAll("[data-cvr-folded]")].flatMap(buttons);

  function item(target, close) {
    const node = document.createElement("button");
    node.type = "button";
    node.disabled = target.disabled;
    const pressed = target.getAttribute("aria-pressed");
    node.setAttribute("role", pressed ? "menuitemcheckbox" : "menuitem");
    if (pressed) node.setAttribute("aria-checked", pressed);
    const icon = target.querySelector("svg");
    if (icon) node.append(icon.cloneNode(true));
    node.append(target.getAttribute("aria-label"));
    /* Zooming and walking the steps go on by more than one click. */
    node.addEventListener("click", () => { if (!target.closest(".zoom, .story")) close(); target.click(); });
    return node;
  }

  /** Opens or closes the menu at its button, on the side with room. */
  function toggle(more) {
    const close = () => {
      document.querySelector(".cvr-menu")?.remove();
      more.setAttribute("aria-expanded", "false");
      removeEventListener("pointerdown", outside, true);
      removeEventListener("resize", close);
    };
    const outside = (e) => { if (!e.target.closest?.(".cvr-menu, .cvr-more")) close(); };
    if (document.querySelector(".cvr-menu")) return close();
    const menu = document.createElement("div");
    menu.className = "cvr-menu";
    menu.setAttribute("role", "menu");
    menu.append(...folded().map((target) => item(target, close)));
    const at = more.getBoundingClientRect();
    const below = at.top < innerHeight / 2;
    menu.style.right = `${Math.max(8, Math.min(innerWidth - 208, innerWidth - at.right))}px`;
    menu.style[below ? "top" : "bottom"] = `${(below ? at.bottom : innerHeight - at.top) + 6}px`;
    menu.style.maxHeight = `${(below ? innerHeight - at.bottom : at.top) - 14}px`;
    menu.addEventListener("keydown", (e) => {
      e.stopPropagation();
      const items = [...menu.querySelectorAll("button:not(:disabled)")];
      const now = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(now + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
      if (e.key === "Escape") { e.preventDefault(); close(); more.focus(); }
    });
    document.documentElement.append(menu);
    more.setAttribute("aria-expanded", "true");
    menu.querySelector("button:not(:disabled)")?.focus();
    addEventListener("pointerdown", outside, true);
    addEventListener("resize", close);
  }

  /**
   * The "..." for a row that folds in these steps, for the caller to put in its place. `fit` folds as few steps as `fits` allows
   * (asked again after each, with the row as it then stands) and says whether it came to fit at all.
   */
  function create(steps) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "cvr-more";
    more.hidden = true;
    more.setAttribute("aria-label", "More");
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>';
    more.addEventListener("click", () => toggle(more));
    /** A folded tool in hand shows on the "...". */
    const mark = () => more.toggleAttribute("data-chosen", folded().some((node) => node.closest(".shared-tools") && node.getAttribute("aria-pressed") === "true"));
    const fold = (count) => {
      document.querySelectorAll("[data-cvr-folded]").forEach((node) => node.removeAttribute("data-cvr-folded"));
      const gone = steps.slice(0, count).flat().join();
      if (gone) document.querySelectorAll(gone).forEach((node) => node.setAttribute("data-cvr-folded", ""));
      /* A step can hold nothing (a page without steps to walk), and then there is nothing to show for it. */
      more.hidden = !folded().length;
    };
    const fit = (fits) => {
      let count = 0;
      fold(count);
      while (!fits() && count < steps.length) fold(++count);
      mark();
      return count < steps.length || fits();
    };
    return { more, fit, mark };
  }

  window.__canvaeFold = { STEPS, tool, create };
  const start = () => {
    const style = document.createElement("style");
    style.id = "cvf-style";
    style.textContent = CSS;
    document.head.append(style);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
