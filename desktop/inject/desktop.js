// The desktop shell's controls, added to whatever canvae page the window shows (this computer's server or a host's, of any version): a device picker and a Settings button on the home page, a Settings dialog of devices, and a Reconnect strip when the shown device drops.
(() => {
  if (window.top !== window || window.__canvaeDesktop) return;
  const invoke = (cmd, args) => (window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core.invoke(cmd, args) : window.__TAURI_INTERNALS__.invoke(cmd, args));
  const WORDS = { connected: "Connected", connecting: "Connecting…", failed: "Not connected", idle: "Not connected yet" };
  const ICONS = {
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
    server: '<rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01M6 18h.01"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    reconnect: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  };
  const CSS = `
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
.cvd-board { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0 12px; padding: 8px 8px 8px 14px; }
.cvd-board + .cvd-board { border-top: 1px solid var(--cvd-line-soft); }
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
.cvd-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 900; width: 300px; padding: 4px; border: 1px solid var(--cvd-line); border-radius: 12px; background: var(--cvd-paper); box-shadow: rgb(0 0 0 / .05) 0 0 2px, rgb(0 0 0 / .08) 0 16px 40px -12px; animation: cvd-in 160ms var(--cvd-ease); }
@keyframes cvd-in { from { opacity: 0; transform: translateY(-4px); } }
.cvd-item { display: grid; grid-template-columns: 16px 1fr auto; align-items: center; gap: 2px 10px; width: 100%; min-height: 44px; padding: 6px 10px; border: 0; border-radius: 8px; background: transparent; text-align: left; color: var(--cvd-ink); cursor: pointer; }
.cvd-item:hover { background: var(--cvd-whisper); }
.cvd-item .cvd-title { display: flex; align-items: center; gap: 6px; font-weight: 500; min-width: 0; }
.cvd-item .cvd-sub { grid-column: 2; font-size: 11px; color: var(--cvd-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cvd-item .cvd-tick { grid-row: 1 / span 2; grid-column: 3; color: var(--cvd-ink); }
.cvd-sep { height: 1px; margin: 4px 6px; background: var(--cvd-line-soft); }
.cvd-plain { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; color: var(--cvd-ink); cursor: pointer; }
.cvd-plain:hover { background: var(--cvd-whisper); }
.cvd-veil { position: fixed; inset: 0; z-index: 2000; display: grid; place-items: center; padding: 24px; background: rgb(0 0 0 / .16); -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px); animation: cvd-fade 160ms var(--cvd-ease); }
@keyframes cvd-fade { from { opacity: 0; } }
.cvd-dialog { width: min(560px, 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; padding: 0; border: 1px solid var(--cvd-line); border-radius: 16px; background: var(--cvd-paper); box-shadow: rgb(0 0 0 / .05) 0 0 2px, rgb(0 0 0 / .12) 0 24px 64px -16px; animation: cvd-in 200ms var(--cvd-ease); }
.cvd-head { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 12px 20px; }
.cvd-body { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 20px 20px; scrollbar-gutter: stable; }
.cvd ::-webkit-scrollbar { width: 10px; height: 10px; }
.cvd ::-webkit-scrollbar-thumb { background: rgb(0 0 0 / .14); border: 3px solid transparent; background-clip: content-box; border-radius: 9999px; }
.cvd ::-webkit-scrollbar-thumb:hover { background: rgb(0 0 0 / .26); background-clip: content-box; }
.cvd ::-webkit-scrollbar-track, .cvd ::-webkit-scrollbar-corner { background: transparent; }
.cvd-head h2 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -.015em; }
.cvd-label { margin: 0 0 8px; font-size: 11px; font-weight: 500; color: var(--cvd-faint); }
.cvd-list { border: 1px solid var(--cvd-line); border-radius: 12px; overflow: hidden; }
.cvd-row { display: grid; grid-template-columns: 7px 1fr auto; align-items: center; gap: 2px 12px; padding: 10px 8px 10px 14px; }
.cvd-row + .cvd-row { border-top: 1px solid var(--cvd-line-soft); }
.cvd-row .cvd-title { display: flex; align-items: center; gap: 8px; font-weight: 500; }
.cvd-row .cvd-sub { grid-column: 2; font-size: 11px; color: var(--cvd-faint); font-family: "SF Mono", ui-monospace, monospace; letter-spacing: 0; word-break: break-all; }
.cvd-row .cvd-acts { grid-row: 1 / span 2; grid-column: 3; display: flex; align-items: center; gap: 2px; }
.cvd-row .cvd-more { grid-column: 2 / span 2; display: grid; gap: 8px; margin-top: 8px; }
.cvd-tag { font-size: 11px; font-weight: 500; color: var(--cvd-muted); }
.cvd-error { margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--cvd-danger-wash); color: var(--cvd-danger); font: 11px/1.5 "SF Mono", ui-monospace, monospace; white-space: pre-wrap; word-break: break-word; max-height: 160px; overflow: auto; }
.cvd-note { margin: 0; font-size: 12px; color: var(--cvd-muted); }
.cvd-keys { margin: 0; font: 11px/1.6 "SF Mono", ui-monospace, monospace; color: var(--cvd-muted); }
.cvd-foot { display: flex; align-items: center; gap: 6px; margin-top: 12px; }
.cvd-form { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--cvd-line-soft); }
.cvd-form h3 { grid-column: 1 / -1; margin: 0; font-size: 13px; font-weight: 600; }
.cvd-form label { display: grid; gap: 4px; font-size: 11px; font-weight: 500; color: var(--cvd-muted); }
.cvd-form label.wide, .cvd-form .wide { grid-column: 1 / -1; }
.cvd-form input { width: 100%; height: 30px; padding: 0 10px; border: 1px solid var(--cvd-line); border-radius: 8px; background: var(--cvd-paper); color: var(--cvd-ink); font: 13px "OpenAI Sans", "SF Pro Text", system-ui, sans-serif; letter-spacing: -.01em; outline: 0; transition: border-color 120ms var(--cvd-ease); }
.cvd-form input:focus { border-color: var(--cvd-input); }
.cvd-form input::placeholder { color: #b0b0b0; }
.cvd-toast { position: fixed; left: 50%; bottom: 20px; z-index: 1900; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 14px; border: 1px solid var(--cvd-line); border-radius: 9999px; background: var(--cvd-paper); box-shadow: rgb(0 0 0 / .05) 0 0 2px, rgb(0 0 0 / .1) 0 12px 32px -12px; animation: cvd-in 200ms var(--cvd-ease); }
[hidden].cvd, .cvd [hidden] { display: none !important; }
`;

  let states = null;
  let config = null;
  let menuOpen = false;
  let dialog = null;
  let editing = null;
  let formError = "";
  const hostKeys = {};
  let archived = null;
  let timer = null;
  let failure = "";

  function icon(name) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  }
  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "html") node.innerHTML = value;
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }
  function shown() {
    return states && states.devices.find((d) => d.id === states.chosen);
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      [states, config] = await Promise.all([invoke("device_states"), invoke("devices_get")]);
      failure = "";
    } catch (e) {
      states = null;
      failure = `This page cannot reach the canvae app: ${e && e.message ? e.message : e}`;
    }
    render();
    const busy = states && states.devices.some((d) => d.state === "connecting");
    timer = setTimeout(refresh, busy ? 700 : 3000);
  }
  async function act(promise) {
    try {
      await promise;
    } catch (e) {
      alert(String(e));
    }
    refresh();
  }
  const open = (id) => { menuOpen = false; act(invoke("device_open", { id })); };
  const reconnect = (id) => act(invoke("device_retry", { id }));

  function deviceIcon(device) {
    return h("span", { html: icon(device.kind === "ssh" ? "server" : "laptop") });
  }

  function picker() {
    const current = shown();
    const wrap = h("span", { class: "cvd-picker" });
    wrap.append(h("button", { class: "cvd-pill outline", "aria-haspopup": "menu", "aria-expanded": menuOpen ? "true" : "false", "aria-label": "Device", onclick: (e) => { e.stopPropagation(); menuOpen = !menuOpen; render(); } },
      h("span", { class: `cvd-dot ${current ? current.state : ""}` }),
      h("span", { class: "cvd-name" }, current ? current.name : "Device"),
      h("span", { html: icon("chevron") })));
    if (menuOpen && states) {
      const menu = h("div", { class: "cvd-menu", role: "menu", onclick: (e) => e.stopPropagation() });
      for (const device of states.devices) {
        const chosen = device.id === states.chosen;
        const item = h("div", { class: "cvd-item", role: "menuitem", tabindex: "0", onclick: () => (chosen ? (menuOpen = false, render()) : open(device.id)) },
          deviceIcon(device),
          h("span", { class: "cvd-title" }, h("span", { class: `cvd-dot ${device.state}` }), device.name),
          h("span", { class: "cvd-tick" }, chosen ? h("span", { html: icon("check") }) : device.state === "failed" ? h("button", { class: "cvd-pill outline", onclick: (e) => { e.stopPropagation(); reconnect(device.id); } }, h("span", { html: icon("reconnect") }), "Reconnect") : ""),
          h("span", { class: "cvd-sub" }, `${WORDS[device.state] || device.state} · ${device.place}`));
        menu.append(item);
      }
      menu.append(h("div", { class: "cvd-sep" }));
      menu.append(h("button", { class: "cvd-plain", onclick: () => { menuOpen = false; openSettings(); } }, h("span", { html: icon("settings") }), "Device settings…"));
      wrap.append(menu);
    }
    return wrap;
  }

  function gear() {
    return h("button", { class: "cvd cvd-icon", "data-cvd": "gear", "aria-label": "Settings", onclick: () => { menuOpen = false; openSettings(); }, html: icon("settings") });
  }

  function placeBar() {
    const actions = document.querySelector(".home-actions");
    const oldPicker = document.querySelector('[data-cvd="bar"]');
    const oldGear = document.querySelector('[data-cvd="gear"]');
    if (!actions) {
      if (oldPicker) oldPicker.remove();
      if (oldGear) oldGear.remove();
      return;
    }
    const freshPicker = h("span", { class: "cvd cvd-bar", "data-cvd": "bar" }, picker());
    if (oldPicker && oldPicker.parentElement === actions) oldPicker.replaceWith(freshPicker);
    else {
      if (oldPicker) oldPicker.remove();
      actions.prepend(freshPicker);
    }
    if (!oldGear || oldGear.parentElement !== actions || actions.lastElementChild !== oldGear) {
      if (oldGear) oldGear.remove();
      actions.append(gear());
    }
  }

  function placeToast() {
    const old = document.getElementById("cvd-toast");
    const current = shown();
    const onBoard = current && current.state === "failed" && location.protocol.startsWith("http");
    if (!onBoard) {
      if (old) old.remove();
      return;
    }
    const toast = h("div", { id: "cvd-toast", class: "cvd cvd-toast", role: "status" },
      h("span", { class: "cvd-dot failed" }),
      h("span", null, `${current.name} is not connected`),
      h("button", { class: "cvd-pill solid", onclick: () => reconnect(current.id) }, h("span", { html: icon("reconnect") }), "Reconnect"));
    if (old) old.replaceWith(toast);
    else document.body.append(toast);
  }

  function hostKeyPanel(device, error) {
    if (/HOST IDENTIFICATION HAS CHANGED/.test(error)) return h("p", { class: "cvd-note" }, `The host key of ${device.host} changed since it was trusted. canvae never replaces a known key: if the change is expected, run "ssh-keygen -R ${device.host}" in a terminal, then fetch the key here.`);
    if (!/Host key verification failed|host key is known/i.test(error)) return null;
    const keys = hostKeys[device.id];
    const panel = h("div", { class: "cvd-more", style: "margin-top:0" });
    if (!keys) {
      panel.append(h("p", { class: "cvd-note" }, `~/.ssh/known_hosts does not know ${device.host}. Fetch its key and compare the fingerprint with the host's before trusting it.`));
      panel.append(h("div", null, h("button", { class: "cvd-pill outline", onclick: async () => {
        hostKeys[device.id] = { loading: true };
        render();
        try { hostKeys[device.id] = { list: await invoke("host_key_scan", { host: device.host }) }; } catch (e) { hostKeys[device.id] = { error: String(e) }; }
        render();
      } }, "Fetch host key")));
    } else if (keys.loading) panel.append(h("p", { class: "cvd-note" }, "Fetching host key…"));
    else if (keys.error) panel.append(h("pre", { class: "cvd-error" }, keys.error));
    else {
      panel.append(h("pre", { class: "cvd-keys" }, keys.list.map((k) => `${k.kind}  ${k.fingerprint}`).join("\n")));
      panel.append(h("div", null, h("button", { class: "cvd-pill solid", onclick: async () => {
        try {
          await invoke("host_key_trust", { host: device.host, lines: keys.list.map((k) => k.line) });
          delete hostKeys[device.id];
          await invoke("device_retry", { id: device.id });
        } catch (e) { hostKeys[device.id] = { error: String(e) }; }
        refresh();
      } }, "Trust this host")));
    }
    return panel;
  }

  function form() {
    const ssh = editing.kind === "ssh";
    const field = (key, label, placeholder, wide) => h("label", { class: wide ? "wide" : null }, label, h("input", { value: editing[key] || "", placeholder, spellcheck: "false", autocapitalize: "off", autocomplete: "off", "data-key": key, oninput: (e) => { editing[key] = e.target.value; } }));
    const node = h("form", { class: "cvd-form", onsubmit: (e) => { e.preventDefault(); save(true); } },
      h("h3", null, editing.id ? `Edit ${editing.name || editing.host || "This device"}` : "Add a device"));
    if (ssh) {
      node.append(field("name", "Name", "Fornax"), field("host", "Host", "172.20.6.26"), field("user", "User", "li.fuzhi"), field("key", "Key file", "~/.ssh/id_ed25519"));
      node.append(field("root", "Workspace folder on the host", "~/canvae-boards", true));
    } else node.append(field("root", "Workspace folder on this computer", "~/canvae-boards", true));
    if (formError) node.append(h("pre", { class: "cvd-error wide" }, formError));
    node.append(h("div", { class: "cvd-foot wide", style: "margin-top:0" },
      h("button", { class: "cvd-pill solid", type: "submit" }, "Save and open"),
      h("button", { class: "cvd-pill outline", type: "button", onclick: () => save(false) }, "Save"),
      h("button", { class: "cvd-pill", type: "button", onclick: () => { editing = null; formError = ""; render(); } }, "Cancel")));
    return node;
  }

  function newId(name) {
    const base = (name || "device").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "device";
    let id = base;
    for (let i = 2; config.devices.some((d) => d.id === id) || id === "local"; i++) id = `${base}-${i}`;
    return id;
  }
  async function save(andOpen) {
    const device = { ...editing };
    for (const key of ["name", "host", "user", "key", "root"]) device[key] = (device[key] || "").trim();
    if (!device.id) device.id = newId(device.name || device.host);
    const devices = config.devices.filter((d) => d.id !== device.id);
    const at = config.devices.findIndex((d) => d.id === device.id);
    devices.splice(at < 0 ? devices.length : at, 0, device);
    try {
      await invoke("devices_set", { devices });
      if (andOpen) await invoke("device_open", { id: device.id });
      editing = null;
      formError = "";
    } catch (e) {
      formError = String(e);
    }
    refresh();
  }
  async function remove(device) {
    if (!confirm(`Remove ${device.name || device.host}? Its boards stay on the host.`)) return;
    act(invoke("devices_set", { devices: config.devices.filter((d) => d.id !== device.id) }));
  }

  function settings() {
    const list = h("div", { class: "cvd-list" });
    for (const device of config.devices) {
      const state = states.devices.find((d) => d.id === device.id) || { state: "idle", error: "", name: device.name, place: "" };
      const chosen = states.chosen === device.id;
      const acts = h("div", { class: "cvd-acts" });
      if (state.state === "failed") acts.append(h("button", { class: "cvd-pill solid", onclick: () => reconnect(device.id) }, h("span", { html: icon("reconnect") }), "Reconnect"));
      if (!chosen) acts.append(h("button", { class: "cvd-pill outline", onclick: () => open(device.id) }, "Open"));
      acts.append(h("button", { class: "cvd-icon small", "aria-label": `Edit ${state.name}`, onclick: () => { editing = { ...device }; formError = ""; render(); }, html: icon("pencil") }));
      if (device.kind === "ssh") acts.append(h("button", { class: "cvd-icon small danger", "aria-label": `Remove ${state.name}`, onclick: () => remove(device), html: icon("trash") }));
      const row = h("div", { class: "cvd-row" },
        h("span", { class: `cvd-dot ${state.state}` }),
        h("span", { class: "cvd-title" }, state.name, h("span", { class: "cvd-tag" }, chosen ? "Shown" : ""), h("span", { class: "cvd-tag" }, `· ${WORDS[state.state] || state.state}`)),
        acts,
        h("span", { class: "cvd-sub" }, state.place));
      if (state.state === "failed" && state.error) row.append(h("div", { class: "cvd-more" }, h("pre", { class: "cvd-error" }, state.error), device.kind === "ssh" ? hostKeyPanel(device, state.error) : null));
      list.append(row);
    }
    const body = h("div", { class: "cvd-body" }, h("p", { class: "cvd-label" }, "Devices"), list);
    const box = h("div", { class: "cvd-dialog", role: "dialog", "aria-modal": "true", "aria-label": "Settings", onclick: (e) => e.stopPropagation() },
      h("div", { class: "cvd-head" }, h("h2", null, "Settings"), h("button", { class: "cvd-icon", "aria-label": "Close", onclick: closeSettings, html: icon("close") })),
      body);
    if (editing) body.append(form());
    else body.append(h("div", { class: "cvd-foot" }, h("button", { class: "cvd-pill outline", onclick: () => { editing = { id: null, kind: "ssh", name: "", host: "", user: "", key: "~/.ssh/id_ed25519", root: "~/canvae-boards" }; formError = ""; render(); } }, h("span", { html: icon("plus") }), "Add device")));
    if (location.protocol.startsWith("http")) body.append(archivedSection());
    return box;
  }

  async function loadArchived() {
    try {
      const res = await fetch("/api/boards");
      const boards = await res.json();
      archived = Array.isArray(boards) ? boards.filter((b) => b.archived) : [];
    } catch (e) {
      archived = [];
    }
    render();
  }
  async function unarchive(board) {
    await fetch(`/api/boards/${board.token}/unarchive`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
    await loadArchived();
    if (document.querySelector(".home")) location.reload();
  }
  function archivedSection() {
    const section = h("div", { class: "cvd-section" }, h("p", { class: "cvd-label" }, `Archived boards${archived ? ` (${archived.length})` : ""}`));
    if (!archived) section.append(h("p", { class: "cvd-note" }, "Loading…"));
    else if (!archived.length) section.append(h("p", { class: "cvd-note" }, "No archived boards."));
    else {
      const list = h("div", { class: "cvd-list" });
      for (const board of archived) {
        const when = new Date(board.editedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
        list.append(h("div", { class: "cvd-board" },
          h("span", { class: "cvd-title" }, board.title),
          h("div", { class: "cvd-acts" },
            h("button", { class: "cvd-pill outline", onclick: () => unarchive(board) }, "Unarchive"),
            h("button", { class: "cvd-pill", onclick: () => location.assign(`/${board.token}/`) }, "Open")),
          h("span", { class: "cvd-sub" }, `${board.project ? `${board.project} · ` : ""}${board.pages} pages · ${when}`)));
      }
      section.append(list);
    }
    return section;
  }

  function placeDialog() {
    if (!dialog) return;
    if (!config || !states) {
      dialog.replaceChildren(h("div", { class: "cvd-dialog", role: "dialog", "aria-label": "Settings", onclick: (e) => e.stopPropagation() },
        h("div", { class: "cvd-head" }, h("h2", null, "Settings"), h("button", { class: "cvd-icon", "aria-label": "Close", onclick: closeSettings, html: icon("close") })),
        h("div", { class: "cvd-body" }, failure ? h("pre", { class: "cvd-error" }, failure) : h("p", { class: "cvd-note" }, "Loading…"))));
      return;
    }
    const focused = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    const was = dialog.querySelector(".cvd-body");
    const top = was ? was.scrollTop : 0;
    const fresh = settings();
    dialog.replaceChildren(fresh);
    const now = dialog.querySelector(".cvd-body");
    if (now) now.scrollTop = top;
    if (focused) {
      const input = dialog.querySelector(`input[data-key="${focused}"]`);
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
  }

  function render() {
    if (!document.body) return;
    placeBar();
    placeToast();
    const typing = dialog && document.activeElement && dialog.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
    if (!typing) placeDialog();
  }

  function openSettings() {
    if (dialog) return;
    dialog = h("div", { class: "cvd cvd-veil", onclick: closeSettings });
    document.body.append(dialog);
    archived = null;
    if (location.protocol.startsWith("http")) loadArchived();
    refresh();
  }
  function closeSettings() {
    if (!dialog) return;
    dialog.remove();
    dialog = null;
    editing = null;
    formError = "";
  }

  window.__canvaeDesktop = { openSettings, refresh, reconnect, open };
  function start() {
    const style = h("style", { id: "cvd-style" });
    style.textContent = CSS;
    document.head.append(style);
    document.addEventListener("click", () => { if (menuOpen) { menuOpen = false; render(); } });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && dialog) { e.stopPropagation(); if (editing) { editing = null; render(); } else closeSettings(); }
      if (e.key === "Escape" && menuOpen) { menuOpen = false; render(); }
    }, true);
    new MutationObserver(() => {
      const actions = document.querySelector(".home-actions");
      const bar = document.querySelector('[data-cvd="bar"]');
      const cog = document.querySelector('[data-cvd="gear"]');
      if (actions && (!bar || bar.parentElement !== actions || !cog || actions.lastElementChild !== cog)) placeBar();
    }).observe(document.body, { childList: true, subtree: true });
    refresh();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
