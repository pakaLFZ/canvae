// The one top row: a 40 px matte glass row across the top of the page. In a browser tab (web/src/topRow.ts) it has the way home and
// nothing of the window's. In the desktop app it is on every page and is the window's drag handle. On the
// Mac the traffic lights stand at its left end, drawn by macOS, and the row keeps their place free. On Windows it has the minimise, maximise (restore) and close buttons drawn as Windows 11 draws its own caption buttons.
// The window has no frame and a Mica backdrop (src-tauri/src/main.rs), so the row's translucent tint shows the blurred
// desktop through it. The page is moved below the row by making <body> the containing block of its fixed layers.
(() => {
  const BROWSER = Boolean(window.__canvaeBrowserRow);
  if (window.top !== window || window.__canvaeBrowserRow === false || window.__canvaeTitlebar || !(BROWSER || /Windows|Macintosh/.test(navigator.userAgent))) return;
  window.__canvaeTitlebar = true;
  const HEIGHT = 40;
  const MAC = !BROWSER && /Macintosh/.test(navigator.userAgent);
  const ON_BOARD = /^\/[0-9a-f]{8}\//.test(location.pathname);
  /** The room Back, Forward and All boards take; a browser has its own Back and Forward. */
  const NAVS = BROWSER ? (ON_BOARD ? 42 : 0) : 110;
  /** The room the traffic lights take, as in folio, narro and paperbank; none in full screen, where macOS hides them. */
  const LIGHTS = 82;
  const GLYPH = { minimise: "\uE921", maximise: "\uE922", restore: "\uE923", close: "\uE8BB" };
  const CSS = `
:root { --cvt-left: ${MAC ? LIGHTS : 8}px; --cvt-navs: ${NAVS}px; }
html { background: ${MAC ? "#f6f6f5" : "rgb(0 0 0 / .002)"} !important; height: 100% !important; }
body { position: relative !important; box-sizing: border-box !important; height: calc(100% - ${HEIGHT}px) !important; margin: ${HEIGHT}px 0 0 0 !important; transform: translateZ(0); overflow: hidden; background: #f6f6f4; }
.cvt-bar { position: fixed; top: 0; left: 0; right: 0; height: ${HEIGHT}px; z-index: 2147483000; display: flex; align-items: stretch; background: rgb(249 249 248 / .88); -webkit-backdrop-filter: blur(30px) saturate(1.2); backdrop-filter: blur(30px) saturate(1.2); -webkit-user-select: none; user-select: none; font: 12px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; color: #1d1d1f; }
.cvt-title { flex: 1; }
.cvt-bar.inactive .cvt-btn { color: rgb(0 0 0 / .36); }
.cvt-btn { width: 46px; height: 100%; padding: 0; border: 0; border-radius: 0; background: transparent; color: #000; font: 10px/1 "Segoe Fluent Icons", "Segoe MDL2 Assets"; display: grid; place-items: center; cursor: default; transition: background-color 80ms linear; }
.cvt-btn:hover { background: rgb(0 0 0 / .06); }
.cvt-btn:active { background: rgb(0 0 0 / .04); color: rgb(0 0 0 / .6); }
.cvt-btn.close:hover { background: #c42b1c; color: #fff; }
.cvt-btn.close:active { background: rgb(196 43 28 / .9); color: rgb(255 255 255 / .7); }
.cvt-btn:focus-visible, .cvt-nav:focus-visible { outline: 2px solid #000; outline-offset: -2px; }
.cvt-navs { display: flex; align-items: center; gap: 2px; padding-left: var(--cvt-left); }
.cvt-nav { width: 32px; height: 32px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: rgb(77 77 77); display: grid; place-items: center; cursor: default; transition: background-color 80ms linear, color 80ms linear; }
.cvt-nav[hidden] { display: none; }
.cvt-nav.home:not(.first) { margin-left: 10px; }
.cvt-nav svg { width: 16px; height: 16px; }
.cvt-nav:hover:not(:disabled) { background: rgb(0 0 0 / .055); color: rgb(17 17 17); }
.cvt-nav:active:not(:disabled) { background: rgb(0 0 0 / .04); }
.cvt-nav:disabled { color: rgb(0 0 0 / .26); }
.cvt-bar.inactive .cvt-nav:not(:disabled) { color: rgb(0 0 0 / .36); }
`;
  const internals = () => window.__TAURI_INTERNALS__;
  const call = (cmd) => internals().invoke(`plugin:window|${cmd}`, { label: internals().metadata.currentWindow.label });

  /** Makes one caption button. Parameters: kind, its class; glyph, the Segoe icon; label, its name; action, the click. Returns the button. */
  function button(kind, glyph, label, action) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = `cvt-btn ${kind}`;
    node.textContent = glyph;
    node.setAttribute("aria-label", label);
    node.addEventListener("click", (e) => { e.stopPropagation(); action(); });
    return node;
  }

  /** Makes the back and forward buttons, borderless like a browser's, enabled only when history has a page that way, and on a board the way home to all boards. Returns their group. */
  function navigation() {
    const line = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
    const back = button("", "", "Back", () => history.back());
    const forward = button("", "", "Forward", () => history.forward());
    const home = button("", "", "All boards", () => location.assign("/"));
    back.innerHTML = line('<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>');
    forward.innerHTML = line('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>');
    home.innerHTML = line('<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>');
    back.className = forward.className = "cvt-nav";
    home.className = "cvt-nav home";
    home.hidden = !ON_BOARD;
    const group = document.createElement("div");
    group.className = "cvt-navs";
    if (BROWSER) {
      home.classList.add("first");
      group.append(home);
      return group;
    }
    group.append(back, forward, home);
    const nav = window.navigation;
    const sync = () => {
      back.disabled = nav ? !nav.canGoBack : false;
      forward.disabled = nav ? !nav.canGoForward : false;
    };
    if (nav) nav.addEventListener("currententrychange", sync);
    window.addEventListener("popstate", sync);
    sync();
    return group;
  }

  /** Builds the row and keeps the maximise glyph and the inactive tint in step with the window. */
  function start() {
    const style = document.createElement("style");
    style.id = "cvt-style";
    style.textContent = CSS;
    document.head.append(style);
    const bar = document.createElement("div");
    bar.className = "cvt-bar";
    bar.setAttribute("data-tauri-drag-region", "");
    const title = document.createElement("div");
    title.className = "cvt-title";
    title.setAttribute("data-tauri-drag-region", "");
    const maximise = button("maximise", GLYPH.maximise, "Maximise", () => call("toggle_maximize"));
    bar.append(navigation(), title);
    if (!MAC && !BROWSER) bar.append(button("minimise", GLYPH.minimise, "Minimise", () => call("minimize")), maximise, button("close", GLYPH.close, "Close", () => call("close")));
    document.documentElement.append(bar);
    if (BROWSER) return;
    const sync = async () => {
      if (MAC) {
        const full = await call("is_fullscreen").catch(() => false);
        const left = `${full ? 8 : LIGHTS}px`;
        if (document.documentElement.style.getPropertyValue("--cvt-left") === left) return;
        document.documentElement.style.setProperty("--cvt-left", left);
        dispatchEvent(new Event("cvt-lights"));
        return;
      }
      const big = await call("is_maximized").catch(() => false);
      maximise.textContent = big ? GLYPH.restore : GLYPH.maximise;
      maximise.setAttribute("aria-label", big ? "Restore down" : "Maximise");
    };
    /* A Mac window still says it is full screen while it shrinks, and sends no resize once it is not (as narro found). */
    let settling = [];
    window.addEventListener("resize", () => {
      settling.forEach(clearTimeout);
      settling = (MAC ? [0, 300, 900, 2000] : [0]).map((wait) => setTimeout(sync, wait));
    });
    window.addEventListener("focus", () => { bar.classList.remove("inactive"); if (MAC) sync(); });
    window.addEventListener("blur", () => bar.classList.add("inactive"));
    document.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.key === "," && window.__canvaeDesktop) { e.preventDefault(); window.__canvaeDesktop.openSettings(); }
    });
    sync();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
