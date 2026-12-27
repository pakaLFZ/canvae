// Styles of the desktop shell's controls (inject/desktop.js): the device picker, the Settings dialog and the Reconnect strip.
// Loaded first, as its own initialization script, so desktop.js reads them from window.__canvaeDesktopCss.
window.__canvaeDesktopCss = `
.cvd, .cvd * { box-sizing: border-box; }
.cvd { --cvd-ink: #000; --cvd-muted: #666; --cvd-faint: #767676; --cvd-icon: #1d1d1f; --cvd-paper: #fff; --cvd-canvas: #f6f6f4; --cvd-whisper: rgb(0 0 0 / .04); --cvd-line: rgb(0 0 0 / .12); --cvd-line-soft: rgb(0 0 0 / .07); --cvd-line-strong: rgb(0 0 0 / .24); --cvd-input: rgb(0 0 0 / .45); --cvd-danger: #a12b26; --cvd-danger-wash: #fdf1ef; --cvd-ok: #1f7a4a; --cvd-wait: #b7791f; --cvd-ease: cubic-bezier(.16, 1, .3, 1);
  font: 13px/1.5 "OpenAI Sans", "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", Inter, system-ui, sans-serif; letter-spacing: -.01em; color: var(--cvd-ink); }
.cvd button { font: inherit; letter-spacing: inherit; }
.cvd svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.cvd-pill { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 0; border-radius: 9999px; background: transparent; color: var(--cvd-muted); font-size: 12px !important; font-weight: 500; white-space: nowrap; cursor: pointer; transition: background-color 120ms var(--cvd-ease), color 120ms var(--cvd-ease), transform 120ms var(--cvd-ease); }
.cvd-pill:hover { background: var(--cvd-whisper); color: var(--cvd-ink); }
.cvd-pill:active, .cvd-icon:active { transform: scale(.94); }
.cvd-pill.outline { border: 1px solid var(--cvd-line); background: var(--cvd-paper); color: var(--cvd-ink); }
.cvd-pill.outline:hover { border-color: var(--cvd-line-strong); }
.cvd-pill.solid { background: var(--cvd-ink); color: var(--cvd-paper); }
.cvd-pill.solid:hover { background: #1d1d1f; color: var(--cvd-paper); }
.cvd-pill svg { width: 14px; height: 14px; display: block; }
.cvd-pill > span { display: inline-flex; align-items: center; line-height: 1; }
.home-actions { align-items: center; }
.home-tools .search { flex: 1; flex-direction: row; align-items: center; width: auto; max-width: none; overflow: visible; }
.home-tools .search input { height: 100%; margin: 0; padding: 0; -webkit-appearance: none; appearance: none; }
.home-tools .search input::-webkit-search-decoration { -webkit-appearance: none; }
.home-tools > .pill { display: none !important; }
.home-inner { padding: 8px 16px 24px !important; }
.home-head { margin-bottom: 12px !important; }
::-webkit-scrollbar { width: 10px !important; height: 10px !important; }
::-webkit-scrollbar-thumb { background: transparent !important; border: 3px solid transparent !important; background-clip: content-box !important; border-radius: 9999px !important; }
:hover::-webkit-scrollbar-thumb { background: rgb(0 0 0 / .16) !important; background-clip: content-box !important; }
::-webkit-scrollbar-thumb:hover { background: rgb(0 0 0 / .3) !important; background-clip: content-box !important; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent !important; }
.side-panel .panel-body { border-top: 0 !important; }
.side-panel .panel-tabs .pill svg { display: none !important; }
.cvd-board { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0 12px; padding: 8px; border-radius: 8px; }
.cvd-board:hover { background: var(--cvd-whisper); }
.cvd-board .cvd-sub { font-size: 11px; color: var(--cvd-faint); }
.cvd-board .cvd-acts { grid-row: 1 / span 2; grid-column: 2; display: flex; gap: 2px; }
.cvd-section { margin-top: 20px; }
.cvd-icon { display: inline-grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 9999px; background: transparent; color: var(--cvd-icon); cursor: pointer; transition: background-color 120ms var(--cvd-ease), transform 120ms var(--cvd-ease); }
.cvd-icon:hover { background: var(--cvd-whisper); }
.cvd-icon.small { width: 26px; height: 26px; }
.cvd-icon.small svg { width: 14px; height: 14px; }
.cvd-icon.danger:hover { color: var(--cvd-danger); background: var(--cvd-danger-wash); }
.cvd :focus-visible { outline: 2px solid #000; outline-offset: 2px; }
.cvd-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--cvd-line-strong); flex: none; }
.cvd-dot.connected { background: var(--cvd-ok); }
.cvd-dot.connecting { background: var(--cvd-wait); animation: cvd-pulse 1s ease-in-out infinite; }
.cvd-dot.failed { background: var(--cvd-danger); }
@keyframes cvd-pulse { 50% { opacity: .3; } }
.cvd-bar { display: inline-flex; align-items: center; gap: 2px; }
.cvd-picker { position: relative; }
.cvd-picker > .cvd-pill { max-width: 220px; }
.cvd-picker > .cvd-pill span.cvd-name { overflow: hidden; text-overflow: ellipsis; }
.cvd-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 900; width: 300px; max-height: calc(100vh - 80px); overflow-y: auto; padding: 4px; border: 1px solid var(--cvd-line); border-radius: 12px; background: var(--cvd-paper); box-shadow: rgb(0 0 0 / .05) 0 0 2px, rgb(0 0 0 / .08) 0 16px 40px -12px; animation: cvd-in 160ms var(--cvd-ease); }
@keyframes cvd-in { from { opacity: 0; transform: translateY(-4px); } }
.cvd-item { display: grid; grid-template-columns: 16px 1fr auto; align-items: center; gap: 2px 10px; width: 100%; min-height: 44px; padding: 6px 10px; border: 0; border-radius: 8px; background: transparent; text-align: left; color: var(--cvd-ink); cursor: pointer; }
.cvd-item:hover { background: var(--cvd-whisper); }
.cvd-item .cvd-title { display: flex; align-items: center; gap: 6px; font-weight: 500; min-width: 0; }
.cvd-item .cvd-sub { grid-column: 2; font-size: 11px; color: var(--cvd-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cvd-item .cvd-tick { grid-row: 1 / span 2; grid-column: 3; color: var(--cvd-ink); }
.cvd-sep { height: 1px; margin: 4px 6px; background: var(--cvd-line-soft); }
.cvd-plain { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; color: var(--cvd-ink); cursor: pointer; }
.cvd-plain:hover { background: var(--cvd-whisper); }
.cvd-veil { position: fixed; inset: 0; z-index: 2000; display: grid; place-items: center; padding: 24px; background: rgb(0 0 0 / .06); animation: cvd-fade 140ms var(--cvd-ease); }
@keyframes cvd-fade { from { opacity: 0; } }
.cvd-dialog { width: min(440px, 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; padding: 0; border: 1px solid var(--cvd-line-soft); border-radius: 12px; background: var(--cvd-paper); box-shadow: rgb(0 0 0 / .08) 0 12px 40px -12px; animation: cvd-in 160ms var(--cvd-ease); }
.cvd-head { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 10px 8px 4px 18px; }
.cvd-body { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 10px 14px; scrollbar-gutter: stable; }
.cvd ::-webkit-scrollbar { width: 10px; height: 10px; }
.cvd ::-webkit-scrollbar-thumb { background: rgb(0 0 0 / .14); border: 3px solid transparent; background-clip: content-box; border-radius: 9999px; }
.cvd ::-webkit-scrollbar-thumb:hover { background: rgb(0 0 0 / .26); background-clip: content-box; }
.cvd ::-webkit-scrollbar-track, .cvd ::-webkit-scrollbar-corner { background: transparent; }
.cvd-head h2 { margin: 0; font-size: 13px; font-weight: 600; letter-spacing: -.01em; }
.cvd-label { margin: 8px 8px 4px; font-size: 11px; font-weight: 500; color: var(--cvd-faint); }
.cvd-list { display: grid; gap: 1px; }
.cvd-row { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0 12px; padding: 8px; border-radius: 8px; transition: background-color 120ms var(--cvd-ease); }
.cvd-row:hover { background: var(--cvd-whisper); }
.cvd-row .cvd-acts .cvd-icon { opacity: 0; transition: opacity 120ms var(--cvd-ease); }
.cvd-row:hover .cvd-acts .cvd-icon, .cvd-row:focus-within .cvd-acts .cvd-icon { opacity: 1; }
.cvd-check { display: inline-flex; color: var(--cvd-ink); }
.cvd-check svg { width: 13px; height: 13px; }
.cvd-row .cvd-title { display: flex; align-items: center; gap: 6px; font-weight: 500; }
.cvd-row .cvd-sub { grid-column: 1; font-size: 11px; color: var(--cvd-faint); word-break: break-all; }
.cvd-row .cvd-acts { grid-row: 1 / span 2; grid-column: 2; display: flex; align-items: center; gap: 0; }
.cvd-row .cvd-more { grid-column: 1 / -1; display: grid; gap: 6px; margin-top: 6px; }
.cvd-tag { font-size: 11px; font-weight: 400; color: var(--cvd-faint); }
.cvd-error { margin: 0; padding: 0; background: none; color: var(--cvd-danger); font: 11px/1.5 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; white-space: pre-wrap; word-break: break-word; max-height: 96px; overflow: auto; -webkit-user-select: text; user-select: text; }
.cvd-note { margin: 0; font-size: 12px; color: var(--cvd-muted); }
.cvd-keys { margin: 0; font: 11px/1.6 "SF Mono", ui-monospace, monospace; color: var(--cvd-muted); }
.cvd-foot { display: flex; align-items: center; gap: 4px; margin-top: 6px; padding: 0 2px; }
.cvd-form { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 10px 8px 0; padding-top: 12px; border-top: 1px solid var(--cvd-line-soft); }
.cvd-form h3 { grid-column: 1 / -1; margin: 0; font-size: 13px; font-weight: 600; }
.cvd-form label { display: grid; gap: 4px; font-size: 11px; font-weight: 500; color: var(--cvd-muted); }
.cvd-form label.wide, .cvd-form .wide { grid-column: 1 / -1; }
.cvd-form input { width: 100%; height: 28px; padding: 0 8px; border: 1px solid var(--cvd-line-soft); border-radius: 6px; background: var(--cvd-paper); color: var(--cvd-ink); font: 12px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; outline: 0; transition: border-color 120ms var(--cvd-ease); }
.cvd-form input:focus { border-color: var(--cvd-input); }
.cvd-form input::placeholder { color: #b0b0b0; }
.cvd-away .problem { display: none; }
.cvd-toast { position: fixed; left: 50%; bottom: 72px; z-index: 1900; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 14px; white-space: nowrap; border: 1px solid var(--cvd-line-soft); border-radius: 9999px; background: var(--cvd-paper); box-shadow: rgb(0 0 0 / .06) 0 8px 24px -10px; animation: cvd-in 160ms var(--cvd-ease); }
[hidden].cvd, .cvd [hidden] { display: none !important; }
`;
