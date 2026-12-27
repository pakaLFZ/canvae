// The desktop shell's controls, added to whatever canvae page the window shows (this computer's server or a host's, of any version): a device picker and a Settings button on the home page, a Settings dialog of devices, a list to change the device from, and a strip with Reconnect and Change device when the shown device drops. The app's own screen (loading/index.html) is drawn from the same states.
(() => {
  if (window.top !== window || window.__canvaeDesktop) return;
  const invoke = (cmd, args) => (window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core.invoke(cmd, args) : window.__TAURI_INTERNALS__.invoke(cmd, args));
  const WORDS = { connected: "Connected", connecting: "Connecting…", asks: "Not set up", failed: "Not connected", idle: "Not connected yet" };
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
  const CSS = window.__canvaeDesktopCss || "";

  let states = null;
  let config = null;
  let found = [];
  let menuOpen = false;
  let changing = null;
  let follower = null;
  let drawn = "";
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

  /** Reads the states; draws when they changed, or when `anyway`, so a button is not swapped out under the pointer. */
  async function refresh(anyway) {
    clearTimeout(timer);
    try {
      [states, config] = await Promise.all([invoke("device_states"), invoke("devices_get")]);
      failure = "";
    } catch (e) {
      states = null;
      failure = `This page cannot reach the canvae app: ${e && e.message ? e.message : e}`;
    }
    const now = JSON.stringify([states, config, failure]);
    if (anyway || now !== drawn) render();
    drawn = now;
    const busy = follower || (states && states.devices.some((d) => d.state === "connecting" || (d.id === states.chosen && d.state !== "connected")));
    timer = setTimeout(refresh, busy ? 700 : 3000);
  }
  /** Reads the hosts of the user's ssh settings anew; the app reads files for it and contacts none of them. */
  async function findHosts() {
    found = await invoke("hosts_found").catch(() => []);
    render();
  }
  async function act(promise) {
    try {
      await promise;
    } catch (e) {
      alert(String(e));
    }
    refresh(true);
  }
  const open = (id) => { menuOpen = false; act(invoke("device_open", { id })); };
  const openHost = (alias) => { menuOpen = false; act(invoke("host_open", { alias })); };
  const reconnect = (id) => act(invoke("device_retry", { id }));
  const answer = (id, yes) => act(invoke("device_setup", { id, yes }));

  function deviceIcon(device) {
    return h("span", { html: icon(device.kind === "ssh" ? "server" : "laptop") });
  }

  /** The devices and the hosts found in the ssh settings, as rows of a menu; a click opens one, and the one in use only calls `stay`. */
  function deviceItems(stay) {
    const items = [];
    for (const device of states.devices) {
      const chosen = device.id === states.chosen;
      const pick = () => (chosen ? stay() : open(device.id));
      items.push(h("div", { class: "cvd-item", role: "menuitem", tabindex: "0", onclick: pick, onkeydown: (e) => { if (e.key === "Enter") pick(); } },
        deviceIcon(device),
        h("span", { class: "cvd-title" }, h("span", { class: `cvd-dot ${device.state}` }), device.name),
        h("span", { class: "cvd-tick" }, chosen ? h("span", { html: icon("check") }) : device.state === "failed" ? h("button", { class: "cvd-pill outline", onclick: (e) => { e.stopPropagation(); reconnect(device.id); } }, h("span", { html: icon("reconnect") }), "Reconnect") : ""),
        h("span", { class: "cvd-sub" }, `${WORDS[device.state] || device.state} · ${device.place}`)));
    }
    if (found.length) items.push(h("p", { class: "cvd-label" }, "Found in your ssh settings"));
    for (const alias of found) items.push(h("button", { class: "cvd-plain", role: "menuitem", onclick: () => openHost(alias) }, h("span", { html: icon("server") }), alias));
    return items;
  }

  function placeChange() {
    if (!changing) return;
    const body = h("div", { class: "cvd-body" });
    if (states) body.append(...deviceItems(closeChange));
    body.append(h("div", { class: "cvd-sep" }), h("button", { class: "cvd-plain", onclick: () => { closeChange(); openSettings(); } }, h("span", { html: icon("settings") }), "Device settings…"));
    const box = h("div", { class: "cvd-dialog", role: "dialog", "aria-modal": "true", "aria-label": "Change device", onclick: (e) => e.stopPropagation() },
      h("div", { class: "cvd-head" }, h("h2", null, "Change device"), h("button", { class: "cvd-icon", "aria-label": "Close", onclick: closeChange, html: icon("close") })),
      body);
    const was = changing.querySelector(".cvd-body");
    const top = was ? was.scrollTop : 0;
    changing.replaceChildren(box);
    body.scrollTop = top;
  }
  function changeDevice() {
    if (changing) return;
    changing = h("div", { class: "cvd cvd-veil", onclick: closeChange });
    document.body.append(changing);
    render();
    findHosts();
  }
  function closeChange() {
    if (changing) changing.remove();
    changing = null;
  }

  function picker() {
    const current = shown();
    const wrap = h("span", { class: "cvd-picker" });
    wrap.append(h("button", { class: "cvd-pill outline", "aria-haspopup": "menu", "aria-expanded": menuOpen ? "true" : "false", "aria-label": "Device", onclick: (e) => { e.stopPropagation(); menuOpen = !menuOpen; render(); if (menuOpen) findHosts(); } },
      current && current.state === "connected" ? null : h("span", { class: `cvd-dot ${current ? current.state : ""}` }),
      h("span", { class: "cvd-name" }, current ? current.name : "Device"),
      h("span", { html: icon("chevron") })));
    if (menuOpen && states) {
      const menu = h("div", { class: "cvd-menu", role: "menu", onclick: (e) => e.stopPropagation() });
      menu.append(...deviceItems(() => { menuOpen = false; render(); }));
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

  /** The strip over a board whose device can't be reached: the board stays as it is behind it. */
  function placeToast() {
    const old = document.getElementById("cvd-toast");
    const current = shown();
    const away = !follower && current && current.state !== "connected" && location.protocol.startsWith("http");
    document.documentElement.classList.toggle("cvd-away", !!away);
    if (!away) {
      if (old) old.remove();
      return;
    }
    const key = `${current.id} ${current.state}`;
    if (old && old.dataset.key === key) return;
    const trying = current.state === "connecting";
    const toast = h("div", { id: "cvd-toast", class: "cvd cvd-toast", role: "status", "data-key": key },
      h("span", { class: `cvd-dot ${current.state}` }),
      h("span", null, trying ? `Reconnecting to ${current.name}…` : `Can't reach ${current.name}`),
      trying ? null : h("button", { class: "cvd-pill solid", onclick: () => (current.state === "asks" ? location.reload() : reconnect(current.id)) }, "Reconnect"),
      h("button", { class: "cvd-pill outline", onclick: changeDevice }, "Change device"));
    if (old) old.replaceWith(toast);
    else document.body.append(toast);
  }

  function hostKeyPanel(device, error) {
    if (/HOST IDENTIFICATION HAS CHANGED/.test(error)) return h("p", { class: "cvd-note" }, `The host key of ${device.name} changed since it was trusted. canvae never replaces a known key: if the change is expected, take the old one out with "ssh-keygen -R" and the host's address in a terminal, then reconnect.`);
    if (!/Host key verification failed|host key is known/i.test(error)) return null;
    const keys = hostKeys[device.id];
    const panel = h("div", { class: "cvd-more", style: "margin-top:0" });
    if (!keys || keys.error) {
      if (keys) panel.append(h("pre", { class: "cvd-error" }, keys.error));
      panel.append(h("p", { class: "cvd-note" }, `This computer has not met ${device.name} yet. Fetch its key and compare the fingerprint with the host's before trusting it.`));
      panel.append(h("div", null, h("button", { class: "cvd-pill outline", onclick: async () => {
        hostKeys[device.id] = { loading: true };
        render();
        try { hostKeys[device.id] = { list: await invoke("host_key_scan", { id: device.id }) }; } catch (e) { hostKeys[device.id] = { error: String(e) }; }
        render();
      } }, "Fetch host key")));
    } else if (keys.loading) panel.append(h("p", { class: "cvd-note" }, "Fetching host key…"));
    else {
      panel.append(h("pre", { class: "cvd-keys" }, keys.list.map((k) => `${k.host}  ${k.kind}\n${k.fingerprint}`).join("\n")));
      panel.append(h("div", null, h("button", { class: "cvd-pill solid", onclick: async () => {
        try {
          await invoke("host_key_trust");
          delete hostKeys[device.id];
          await invoke("device_retry", { id: device.id });
        } catch (e) { hostKeys[device.id] = { error: String(e) }; }
        refresh(true);
      } }, "Trust this host")));
    }
    return panel;
  }

  function form() {
    const ssh = editing.kind === "ssh";
    const field = (key, label, placeholder, wide) => h("label", { class: wide ? "wide" : null }, label, h("input", { value: editing[key] || "", placeholder, spellcheck: "false", autocapitalize: "off", autocomplete: "off", "data-key": key, oninput: (e) => { editing[key] = e.target.value; } }));
    const node = h("form", { class: "cvd-form", onsubmit: (e) => { e.preventDefault(); save(true); } },
      h("h3", null, editing.id ? `Edit ${editing.name || editing.alias || editing.host || "This computer"}` : "Add a device"));
    if (editing.alias) node.append(field("name", "Name", editing.alias, true), h("p", { class: "cvd-note wide" }, `User, address and keys come from ${editing.alias} in your ssh settings.`), field("root", "Workspace folder on the host", "~/canvae-boards", true));
    else if (ssh) {
      node.append(field("name", "Name", "Lab server"), field("host", "Host", "server.example.org"), field("user", "User", "name"), field("key", "Key file", "~/.ssh/id_ed25519"));
      node.append(field("root", "Workspace folder on the host", "~/canvae-boards", true));
    } else node.append(field("root", "Workspace folder on this computer", "~/canvae-boards", true));
    if (formError) node.append(h("pre", { class: "cvd-error wide" }, formError));
    node.append(h("div", { class: "cvd-foot wide", style: "margin-top:0" },
      h("button", { class: "cvd-pill solid", type: "submit" }, "Save and open"),
      h("button", { class: "cvd-pill", type: "button", onclick: () => save(false) }, "Save"),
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
    refresh(true);
  }
  async function remove(device) {
    if (!confirm(`Remove ${device.name || device.alias || device.host}? Its boards stay on the host.`)) return;
    act(invoke("devices_set", { devices: config.devices.filter((d) => d.id !== device.id) }));
  }

  function settings() {
    const list = h("div", { class: "cvd-list" });
    for (const device of config.devices) {
      const state = states.devices.find((d) => d.id === device.id) || { state: "idle", error: "", name: device.name, place: "" };
      const chosen = states.chosen === device.id;
      const acts = h("div", { class: "cvd-acts" });
      if (state.state === "failed") acts.append(h("button", { class: "cvd-pill", onclick: () => reconnect(device.id) }, "Reconnect"));
      if (!chosen) acts.append(h("button", { class: "cvd-pill", onclick: () => open(device.id) }, "Open"));
      acts.append(h("button", { class: "cvd-icon small", "aria-label": `Edit ${state.name}`, onclick: () => { editing = { ...device }; formError = ""; render(); }, html: icon("pencil") }));
      if (device.kind === "ssh") acts.append(h("button", { class: "cvd-icon small danger", "aria-label": `Remove ${state.name}`, onclick: () => remove(device), html: icon("trash") }));
      const row = h("div", { class: "cvd-row" },
        h("span", { class: "cvd-title" }, state.name, chosen ? h("span", { class: "cvd-check", html: icon("check") }) : null, state.state === "connected" ? null : h("span", { class: "cvd-tag" }, WORDS[state.state] || state.state)),
        acts,
        h("span", { class: "cvd-sub" }, state.place));
      if (state.state === "failed" && state.error) row.append(h("div", { class: "cvd-more" }, state.advice ? h("p", { class: "cvd-note" }, state.advice) : null, h("pre", { class: "cvd-error" }, state.error), device.kind === "ssh" ? hostKeyPanel(device, state.error) : null));
      list.append(row);
    }
    const body = h("div", { class: "cvd-body" }, h("p", { class: "cvd-label" }, "Devices"), list);
    const box = h("div", { class: "cvd-dialog", role: "dialog", "aria-modal": "true", "aria-label": "Settings", onclick: (e) => e.stopPropagation() },
      h("div", { class: "cvd-head" }, h("h2", null, "Settings"), h("button", { class: "cvd-icon", "aria-label": "Close", onclick: closeSettings, html: icon("close") })),
      body);
    if (!editing && found.length) {
      const hosts = h("div", { class: "cvd-list" });
      for (const alias of found) hosts.append(h("div", { class: "cvd-row" }, h("span", { class: "cvd-title" }, alias), h("div", { class: "cvd-acts" }, h("button", { class: "cvd-pill", onclick: () => openHost(alias) }, "Open"))));
      body.append(h("div", { class: "cvd-section" }, h("p", { class: "cvd-label" }, "Found in your ssh settings"), hosts));
    }
    if (editing) body.append(form());
    else body.append(h("div", { class: "cvd-foot" }, h("button", { class: "cvd-pill", onclick: () => { editing = { id: null, kind: "ssh", name: "", host: "", user: "", key: "~/.ssh/id_ed25519", root: "~/canvae-boards" }; formError = ""; render(); } }, h("span", { html: icon("plus") }), "Add device")));
    if (navigator.userAgent.includes("Windows")) body.append(h("div", { class: "cvd-foot" }, h("button", { class: "cvd-pill", onclick: async (e) => { const button = e.currentTarget, line = await invoke("agent_line"); if (line) await navigator.clipboard.writeText(line); button.textContent = line ? "Copied" : "Not ready yet"; } }, "Copy a line for your agent")));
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
            h("button", { class: "cvd-pill", onclick: () => unarchive(board) }, "Unarchive"),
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
    placeChange();
    if (follower && states) follower(states);
    const typing = dialog && document.activeElement && dialog.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
    if (!typing) placeDialog();
  }

  function openSettings() {
    if (dialog) return;
    dialog = h("div", { class: "cvd cvd-veil", onclick: closeSettings });
    document.body.append(dialog);
    archived = null;
    if (location.protocol.startsWith("http")) loadArchived();
    refresh(true);
    findHosts();
  }
  function closeSettings() {
    if (!dialog) return;
    dialog.remove();
    dialog = null;
    editing = null;
    formError = "";
  }

  /** The app's own screen: `draw` gets the states at once and at every change. */
  const follow = (draw) => { follower = draw; refresh(true); };
  window.__canvaeDesktop = { openSettings, refresh, reconnect, open, answer, changeDevice, follow, hostKey: (device) => (device.kind === "ssh" ? hostKeyPanel(device, device.error) : null) };
  function start() {
    const style = h("style", { id: "cvd-style" });
    style.textContent = CSS;
    document.head.append(style);
    document.addEventListener("click", () => { if (menuOpen) { menuOpen = false; render(); } });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && dialog) { e.stopPropagation(); if (editing) { editing = null; render(); } else closeSettings(); }
      if (e.key === "Escape" && changing) { e.stopPropagation(); closeChange(); }
      if (e.key === "Escape" && menuOpen) { menuOpen = false; render(); }
    }, true);
    new MutationObserver(() => {
      const actions = document.querySelector(".home-actions");
      const bar = document.querySelector('[data-cvd="bar"]');
      const cog = document.querySelector('[data-cvd="gear"]');
      if (actions && (!bar || bar.parentElement !== actions || !cog || actions.lastElementChild !== cog)) placeBar();
    }).observe(document.body, { childList: true, subtree: true });
    refresh(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
