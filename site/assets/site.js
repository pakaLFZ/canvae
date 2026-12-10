const SVG = "http://www.w3.org/2000/svg";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const IMAGES = 21;

const energies = [];
for (let i = 0; i < IMAGES; i++) {
  const s = i / (IMAGES - 1);
  energies.push(0.412 * Math.exp(-((((i - 11) / 4.1)) ** 2)) - 0.06 * s + 0.004 * Math.sin(i * 1.7));
}
const BARRIER = 0.412;
const e0 = energies[0];
let peak = 0;
for (let i = 0; i < IMAGES; i++) peak = Math.max(peak, energies[i] - e0);
for (let i = 0; i < IMAGES; i++) energies[i] = +(((energies[i] - e0) * BARRIER) / peak).toFixed(3);
let topImage = 0;
for (let i = 1; i < IMAGES; i++) if (energies[i] > energies[topImage]) topImage = i;
for (const node of document.querySelectorAll("[data-top-image]")) node.textContent = String(topImage);
for (const node of document.querySelectorAll("[data-top-mev]")) node.textContent = String(Math.round(energies[topImage] * 1000));

function el(name, attrs, parent) {
  const node = document.createElementNS(SVG, name);
  for (const key in attrs) node.setAttribute(key, attrs[key]);
  if (parent) parent.appendChild(node);
  return node;
}

function text(parent, x, y, value, cls, anchor) {
  const node = el("text", { x, y, class: cls, "text-anchor": anchor || "middle" }, parent);
  node.textContent = value;
  return node;
}

/* SVG text keeps its CSS size at any panel width: --k is viewBox units per CSS pixel, and a chart's margins grow with it */
function unitsPerPixel(svg) {
  const view = svg.viewBox.baseVal;
  const shown = svg.getBoundingClientRect();
  if (!shown.width || !view.width) return 1;
  const scale = Math.min(shown.width / view.width, shown.height ? shown.height / view.height : Infinity);
  return 1 / scale;
}

const redraws = new Map();
const fitText = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const svg = entry.target;
    const k = unitsPerPixel(svg);
    const before = +svg.dataset.k || 0;
    if (Math.abs(k - before) < 0.03) continue;
    svg.dataset.k = k.toFixed(3);
    svg.style.setProperty("--k", k.toFixed(3));
    if (redraws.has(svg)) redraws.get(svg)();
  }
});

function keepTextSize(svg, redraw) {
  const k = unitsPerPixel(svg);
  svg.dataset.k = k.toFixed(3);
  svg.style.setProperty("--k", k.toFixed(3));
  if (redraw) redraws.set(svg, redraw);
  fitText.observe(svg);
}

function energyChart(svg, width, height) {
  svg.replaceChildren();
  const k = +svg.dataset.k || 1;
  const box = { left: 56 * k, right: width - 14, top: 16 * k, bottom: height - 46 * k };
  const ymin = -0.1, ymax = 0.45;
  const x = (i) => box.left + (i / (IMAGES - 1)) * (box.right - box.left);
  const y = (v) => box.bottom - ((v - ymin) / (ymax - ymin)) * (box.bottom - box.top);
  el("path", { class: "axis", d: `M${box.left} ${box.top}V${box.bottom}H${box.right}` }, svg);
  for (const tick of [0, 5, 10, 15, 20]) {
    el("line", { class: "tick", x1: x(tick), x2: x(tick), y1: box.bottom, y2: box.bottom + 5 * k }, svg);
    text(svg, x(tick), box.bottom + 19 * k, String(tick), "tl");
  }
  for (const tick of [-0.1, 0, 0.1, 0.2, 0.3, 0.4]) {
    el("line", { class: "tick", x1: box.left - 5 * k, x2: box.left, y1: y(tick), y2: y(tick) }, svg);
    text(svg, box.left - 9 * k, y(tick) + 4 * k, tick.toFixed(1).replace("-", "−"), "tl", "end");
  }
  text(svg, (box.left + box.right) / 2, height - 6 * k, "NEB image", "al");
  const yLabel = text(svg, 0, 0, "", "al");
  yLabel.setAttribute("transform", `translate(${14 * k} ${(box.top + box.bottom) / 2}) rotate(-90)`);
  yLabel.innerHTML = 'E − E<tspan baseline-shift="sub" font-size="0.72em">0</tspan> (eV)';
  let d = "";
  for (let i = 0; i < IMAGES; i++) d += `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(energies[i]).toFixed(1)}`;
  el("path", { class: "series", d }, svg);
  const points = [];
  for (let i = 0; i < IMAGES; i++) points.push(el("circle", { class: "pt", cx: x(i), cy: y(energies[i]), r: 2.6 * k }, svg));
  return { box, x, y, points, k };
}

/* Figure 1: a variable, a chart whose line follows it, a table that reruns, an HTML card bound to it */
const slider = document.getElementById("var-image");
if (slider) {
  const out = document.getElementById("var-out");
  const chartSvg = document.getElementById("chart");
  let chart, ref, refLabel;

  function drawChart() {
    chart = energyChart(chartSvg, 520, 270);
    ref = el("line", { class: "ref", x1: 0, x2: 0, y1: chart.box.top, y2: chart.box.bottom }, chartSvg);
    refLabel = text(chartSvg, 0, chart.box.top - 4 * chart.k, "", "ref-label", "start");
    paintChart(+slider.value);
  }

  function paintChart(i) {
    const px = chart.x(i);
    ref.style.transform = `translateX(${px}px)`;
    refLabel.textContent = `image = ${i}`;
    const flip = i > 14;
    refLabel.setAttribute("text-anchor", flip ? "end" : "start");
    refLabel.style.transform = `translateX(${px + (flip ? -6 : 6) * chart.k}px)`;
    chart.points.forEach((point, n) => point.classList.toggle("on", n === i));
  }

  const panelC = document.querySelector(".p-c");
  const runLabel = document.querySelector("#run-state span");
  const tblImage = document.getElementById("tbl-image");
  const cells = {};
  for (const cell of document.querySelectorAll("#tbl td")) cells[cell.dataset.k] = cell;
  const cache = new Map();
  let pending = 0;

  function rowsFor(i) {
    const e = energies[i];
    const slope = i === 0 || i === IMAGES - 1 ? 0 : (energies[i + 1] - energies[i - 1]) / 2;
    const force = Math.abs(slope) * 0.55 + 0.011 + 0.006 * Math.abs(Math.sin(i * 2.3));
    const s = i / (IMAGES - 1);
    const stretch = 1.162 + 0.011 * Math.exp(-((((i - 11) / 3.2)) ** 2));
    const tilt = 90 * Math.exp(-((((i - 11) / 2.6)) ** 2)) * (1 - 0.2 * s);
    return {
      e: e.toFixed(3).replace("-", "−"),
      f: force.toFixed(3),
      d: stretch.toFixed(3),
      t: tilt.toFixed(1),
    };
  }

  function showRows(rows) {
    for (const key in rows) cells[key].textContent = rows[key];
  }

  function setState(state, label) {
    panelC.dataset.state = state;
    runLabel.textContent = label;
  }

  const hop = document.getElementById("hop");
  const hopParts = {};
  {
    const left = 92, right = 268, cy = 70, r = 66;
    el("circle", { class: "cav", cx: left, cy, r }, hop);
    el("circle", { class: "cav", cx: right, cy, r }, hop);
    el("line", { class: "win", x1: 180, x2: 180, y1: cy - 40, y2: cy - 24 }, hop);
    el("line", { class: "win", x1: 180, x2: 180, y1: cy + 24, y2: cy + 40 }, hop);
    text(hop, left, 148, "small cavity", "cav-l");
    text(hop, right, 148, "large cavity", "cav-l");
    const trail = el("g", {}, hop);
    for (let i = 0; i < IMAGES; i++) {
      const p = hopPosition(i);
      el("circle", { class: "trail", cx: p.x, cy: p.y, r: 2 }, trail);
    }
    const molecule = el("g", {}, hop);
    hopParts.bond = el("line", { class: "bond" }, molecule);
    hopParts.o1 = el("circle", { class: "o", r: 7 }, molecule);
    hopParts.o2 = el("circle", { class: "o", r: 7 }, molecule);
    hopParts.c = el("circle", { class: "c", r: 5.5 }, molecule);
  }

  function hopPosition(i) {
    const s = i / (IMAGES - 1);
    const eased = s < 0.5 ? 2 * s * s : 1 - (-2 * s + 2) ** 2 / 2;
    return { x: 92 + eased * 176, y: 70 - 6 * Math.sin(Math.PI * s) };
  }

  function moveHop(i) {
    const p = hopPosition(i);
    const tilt = (90 * Math.exp(-((((i - 10) / 2.6)) ** 2)) * Math.PI) / 180;
    const dx = Math.cos(tilt) * 15, dy = Math.sin(tilt) * 15;
    const attrs = [
      [hopParts.o1, { cx: p.x - dx, cy: p.y - dy }],
      [hopParts.o2, { cx: p.x + dx, cy: p.y + dy }],
      [hopParts.c, { cx: p.x, cy: p.y }],
      [hopParts.bond, { x1: p.x - dx, y1: p.y - dy, x2: p.x + dx, y2: p.y + dy }],
    ];
    for (const [node, values] of attrs) for (const key in values) node.setAttribute(key, values[key].toFixed(1));
  }

  function update(i, fresh) {
    out.value = String(i);
    out.textContent = String(i);
    slider.style.setProperty("--fill", `${(i / (IMAGES - 1)) * 100}%`);
    paintChart(i);
    moveHop(i);
    tblImage.textContent = String(i);

    const ticket = ++pending;
    if (cache.has(i)) {
      showRows(cache.get(i));
      setState("cached", "cached");
      return;
    }
    if (!fresh) {
      cache.set(i, rowsFor(i));
      showRows(cache.get(i));
      setState("cached", "cached");
      return;
    }
    setState("running", "running");
    const started = performance.now();
    setTimeout(() => {
      if (ticket !== pending) return;
      cache.set(i, rowsFor(i));
      showRows(cache.get(i));
      setState("ran", `ran in ${((performance.now() - started) / 1000).toFixed(2)} s`);
    }, 380 + Math.random() * 220);
  }

  keepTextSize(chartSvg, drawChart);
  keepTextSize(hop);
  drawChart();
  slider.addEventListener("input", () => update(+slider.value, true));
  update(+slider.value, false);
}

/* Figure 2: a comment drawn on the board reaches the agent's terminal, and the reply comes back */
const loop = document.getElementById("loop");
if (loop) {
  const chartSvg = document.getElementById("chart2");
  const top = topImage;

  function drawChart() {
    const chart = energyChart(chartSvg, 520, 280);
    el("circle", { class: "mark", cx: chart.x(top), cy: chart.y(energies[top]), r: 9 * chart.k }, chartSvg);
    text(chartSvg, chart.x(top) + 15 * chart.k, chart.y(energies[top]) + 5 * chart.k, `${Math.round(energies[top] * 1000)} meV`, "mark-label", "start");
  }

  keepTextSize(chartSvg, drawChart);
  drawChart();

  const ticket = loop.querySelector(".ticket");
  const queueSlot = loop.querySelector('[data-col="queue"] .slot');
  const answeredSlot = loop.querySelector('[data-col="answered"] .slot');
  let timers = [];

  function moveTicket(slot) {
    if (ticket.parentElement === slot) return;
    const before = ticket.getBoundingClientRect();
    slot.appendChild(ticket);
    const after = ticket.getBoundingClientRect();
    if (reducedMotion) return;
    ticket.animate(
      [{ transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` }, { transform: "none" }],
      { duration: 620, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
  }

  function step(n) {
    loop.dataset.step = String(n);
    chartSvg.classList.toggle("marked", n >= 4);
    moveTicket(n >= 4 ? answeredSlot : queueSlot);
  }

  function play() {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    step(0);
    const delays = reducedMotion ? [0, 0, 0, 0] : [500, 1900, 3200, 4500];
    delays.forEach((delay, n) => timers.push(setTimeout(() => step(n + 1), delay)));
  }

  step(4);
  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      seen.disconnect();
      play();
    }
  }, { threshold: 0.45 });
  seen.observe(loop);
  document.getElementById("replay").addEventListener("click", play);
}

/* Figure 3: a parity chart and a small lattice */
const parity = document.getElementById("parity");
if (parity) {
  keepTextSize(parity);
  const box = { left: 46, right: 290, top: 8, bottom: 150 };
  el("path", { class: "axis", d: `M${box.left} ${box.top}V${box.bottom}H${box.right}` }, parity);
  const low = -8, high = -2;
  for (const tick of [-8, -6, -4, -2]) {
    const along = (tick - low) / (high - low);
    const tx = box.left + along * (box.right - box.left);
    const ty = box.bottom - along * (box.bottom - box.top);
    el("line", { class: "axis", x1: tx, x2: tx, y1: box.bottom, y2: box.bottom + 4 }, parity);
    el("line", { class: "axis", x1: box.left - 4, x2: box.left, y1: ty, y2: ty }, parity);
    text(parity, tx, box.bottom + 16, String(tick).replace("-", "−"), "tl");
    text(parity, box.left - 7, ty + 4, String(tick).replace("-", "−"), "tl", "end");
  }
  el("line", { class: "diag", x1: box.left, y1: box.bottom, x2: box.right, y2: box.top }, parity);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 46; n++) {
    const t = random();
    const off = (random() - 0.5) * 0.09;
    const px = box.left + t * (box.right - box.left);
    const py = box.bottom - Math.min(1, Math.max(0, t + off)) * (box.bottom - box.top);
    el("circle", { class: n % 5 === 0 ? "dot b" : "dot", cx: px, cy: py, r: 3 }, parity);
  }
  const xl = text(parity, (box.left + box.right) / 2, 192, "", "al");
  xl.innerHTML = 'E<tspan baseline-shift="sub" font-size="0.72em">DFT</tspan><tspan baseline-shift="0"> (eV atom</tspan><tspan baseline-shift="super" font-size="0.72em">−1</tspan><tspan baseline-shift="0">)</tspan>';
  const yl = text(parity, 0, 0, "", "al");
  yl.setAttribute("transform", `translate(11 ${(box.top + box.bottom) / 2}) rotate(-90)`);
  yl.innerHTML = 'E<tspan baseline-shift="sub" font-size="0.72em">MLIP</tspan><tspan baseline-shift="0"> (eV atom</tspan><tspan baseline-shift="super" font-size="0.72em">−1</tspan><tspan baseline-shift="0">)</tspan>';
}

const lattice = document.getElementById("lattice");
if (lattice) {
  const nodes = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      const x = 46 + col * 52 + (row % 2) * 26;
      const y = 34 + row * 42;
      if (x < 280) nodes.push([x, y]);
    }
  }
  for (const [ax, ay] of nodes) {
    for (const [bx, by] of nodes) {
      const length = Math.hypot(bx - ax, by - ay);
      if (length > 1 && length < 54 && (bx > ax || (bx === ax && by > ay))) el("line", { class: "bondl", x1: ax, y1: ay, x2: bx, y2: by }, lattice);
    }
  }
  nodes.forEach(([x, y], n) => el("circle", { class: n % 3 === 0 ? "atom atom-a" : "atom", cx: x, cy: y, r: n % 3 === 0 ? 8 : 6 }, lattice));
  el("circle", { class: "probe", cx: 150, cy: 97, r: 22 }, lattice);
}

for (const group of document.querySelectorAll(".seg")) {
  group.addEventListener("click", (event) => {
    const choice = event.target.closest("button");
    if (!choice) return;
    for (const button of group.querySelectorAll("button")) button.setAttribute("aria-checked", String(button === choice));
  });
}

/* the prompt names this page's own address, and every copy button says when it copied */
const origin = location.protocol.startsWith("http") ? location.origin : location.href.replace(/\/[^/]*$/, "");
for (const node of document.querySelectorAll("[data-origin]")) node.textContent = origin;

const toast = document.getElementById("toast");
let toastTimer;
function say(message) {
  toast.textContent = message;
  toast.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("on"), 1800);
}

function copyText(kind, button) {
  if (kind === "prompt") return document.getElementById("prompt-text").textContent.trim();
  const lines = button.parentElement.querySelector("code").textContent.split("\n");
  const commands = [];
  for (const line of lines) if (line.trim() && !line.trim().startsWith("#")) commands.push(line);
  return commands.join("\n");
}

function copyBySelection(value) {
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  field.remove();
  return copied;
}

async function writeClipboard(value) {
  if (navigator.clipboard && window.isSecureContext) {
    const settled = await Promise.race([
      navigator.clipboard.writeText(value).then(() => true, () => false),
      new Promise((resolve) => setTimeout(() => resolve(false), 600)),
    ]);
    if (settled) return true;
  }
  return copyBySelection(value);
}

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const value = copyText(button.dataset.copy, button);
    if (!(await writeClipboard(value))) {
      say("Copying was blocked; select the text instead");
      return;
    }
    const label = button.querySelector("[data-copy-label]");
    button.classList.add("is-done");
    if (label) label.textContent = "Copied";
    say(button.dataset.copy === "prompt" ? "Prompt copied; paste it to your agent" : "Copied");
    setTimeout(() => {
      button.classList.remove("is-done");
      if (label) label.textContent = "Copy prompt";
    }, 1800);
  });
}
