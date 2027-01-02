import { BOARD, clamp, fits, percent, snap, stars, waste } from "./game-logic.js";
import { expand, LEVELS } from "./game-data.js";
import { announce, footer, header, ltr } from "./ui.js";
import { HE } from "./strings.he.js";

header("");
footer();

const $ = (s) => document.querySelector(s);
const boards = $("#boards"), tray = $("#tray"), actions = $("#held-actions"), result = $("#result");
const narrow = matchMedia("(max-width: 700px)");  // on a phone the boards stand upright

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* not remembered */ } };

let level, parts, placed, held, lastBoard = 0;

const cm = (mm) => +(mm / 10).toFixed(1);
const size = (p) => ltr(`${cm(p.w)}×${cm(p.h)}`);
const shape = (id, rot) => (rot ? { w: parts[id].h, h: parts[id].w } : { w: parts[id].w, h: parts[id].h });
const others = () => [...placed.values()];
const where = (p) => `${HE.game1} ${p.board + 1}, ${cm(p.x)} ${HE.game2} ${cm(p.y)} ${HE.game3}`;

function start(next) {
  drag?.end();
  level = next;
  parts = expand(level);
  placed = new Map();
  held = null;
  lastBoard = 0;
  render();
}

// A pointer must not scroll the page: the finger would end up on something else. The keyboard should.
function hold(id, byPointer = false) {
  if (held) cancel(false);
  const from = placed.get(id) || null;
  placed.delete(id);
  const p = from || { board: lastBoard, x: 0, y: 0, rot: false, ...shape(id, false) };
  held = { ...p, id, from };
  announce(`${parts[id].name} ${size(held)} ${HE.game4} ${where(held)}`);
  render(byPointer ? "stay" : true);
}

// An on-screen button keeps the focus, so it can be pressed again; the keyboard stays on the part.
function move(next, focusPart = true) {
  held = { ...held, ...clamp(next) };
  announce(`${where(held)}${fits(held, others()) ? "" : HE.game5}`);
  render(focusPart);
}

function rotate(focusPart) {
  move({ ...held, rot: !held.rot, w: held.h, h: held.w }, focusPart);
}

/** One step in a direction as seen on screen. */
function nudge(sx, sy, step, focusPart) {
  move(narrow.matches ? { ...held, x: held.x + sy * step, y: held.y + sx * step }
    : { ...held, x: held.x + sx * step, y: held.y + sy * step }, focusPart);
}

const nextBoard = (by, focusPart) => move({ ...held, board: (held.board + by + level.boards) % level.boards }, focusPart);

function cancel(redraw = true) {
  if (held.from) placed.set(held.id, held.from);
  held = null;
  if (redraw) { render(); focusTray(); }
}

function giveBack() {
  held = null;
  announce(HE.game6);
  render();
  focusTray();
}

const focusTray = () => (tray.querySelector("button") || result.querySelector("button"))?.focus();

function place() {
  const p = snap(held, others());
  if (!fits(p, others())) {
    announce(HE.game7);
    boards.classList.add("refused");
    setTimeout(() => boards.classList.remove("refused"), 400);
    return;
  }
  const { id, from, ...spot } = p;
  placed.set(id, spot);
  lastBoard = spot.board;
  held = null;
  announce(`${parts[id].name} ${HE.game8} ${where(spot)}`);
  render();
  if ($("#magic").checked) sparkle(spot);
  if (placed.size === parts.length) finish(); else focusTray();
}

function finish() {
  const share = waste(others()), n = stars(share), key = `tetris-best:${level.id}`;
  const before = read(key), record = before === null || percent(share) < Number(before);
  if (record) write(key, String(percent(share)));
  result.hidden = false;
  result.innerHTML = `<h2 tabindex="-1">${HE.game11}</h2>
    <p class="stars" role="img" aria-label="${n} ${HE.game12}">${"★".repeat(n)}${"☆".repeat(3 - n)}</p>
    <p>${HE.game13} <strong data-waste>${percent(share)}%</strong></p>
    <p>${record ? HE.game9 : `${HE.game10} ${Number(before)}%`}</p>
    <button class="btn primary" type="button" data-again>${HE.game14}</button>`;
  result.querySelector("[data-again]").onclick = () => start(level);
  result.querySelector("h2").focus();
  announce(`${HE.game15} ${percent(share)} ${HE.game16} ${n} ${HE.game17}`);
}

// Board millimetres to the drawing, which is turned a quarter on a narrow screen.
const view = (p) => (narrow.matches ? { x: p.y, y: p.x, width: p.h, height: p.w } : { x: p.x, y: p.y, width: p.w, height: p.h });

function piece(id, p, isHeld) {
  const v = view(p), cx = v.x + v.width / 2, cy = v.y + v.height / 2;
  const roomy = v.height >= 260;
  const label = `${parts[id].name} ${size(p)}, ${isHeld ? HE.game18 : HE.game19}, ${where(p)}`;
  return `<g class="piece${isHeld ? " held" : ""}${isHeld && !fits(p, others()) ? " bad" : ""}" data-part="${id}" role="button" tabindex="0" aria-label="${label}">
    <rect x="${v.x}" y="${v.y}" width="${v.width}" height="${v.height}"/>
    <text x="${cx}" y="${cy + (roomy ? -20 : 20)}" direction="rtl">${parts[id].name}</text>
    ${roomy ? `<text x="${cx}" y="${cy + 60}">${size(p)}</text>` : ""}</g>`;
}

function render(focusHeld = false) {
  const shown = view({ x: 0, y: 0, w: BOARD.w, h: BOARD.h });
  boards.innerHTML = Array.from({ length: level.boards }, (_, b) => {
    const here = [...placed].filter(([, p]) => p.board === b).map(([id, p]) => piece(id, p, false)).join("");
    return `<figure><figcaption>${HE.game1} ${b + 1}</figcaption>
      <svg data-board="${b}" viewBox="0 0 ${shown.width} ${shown.height}" role="group" aria-label="${HE.game1} ${b + 1}">
        <rect class="wood" width="${shown.width}" height="${shown.height}"/>${here}${held?.board === b ? piece(held.id, held, true) : ""}
      </svg></figure>`;
  }).join("");

  const groups = new Map();
  parts.filter((p) => !placed.has(p.id) && p.id !== held?.id).forEach((p) => {
    const k = `${p.name}|${p.w}|${p.h}`;
    groups.set(k, [...(groups.get(k) || []), p]);
  });
  tray.innerHTML = [...groups.values()].map((g) =>
    `<button class="chip" type="button" data-take="${g[0].id}">${g[0].name} ${size(g[0])}${g.length > 1 ? ` <small>(${g.length})</small>` : ""}</button>`).join("");

  actions.hidden = !held;
  result.hidden = placed.size < parts.length;  // the score stays through redraws, and returns if a pick-up is cancelled
  $("#progress").textContent = `${HE.game20} ${placed.size} ${HE.catalog34} ${parts.length} · ${HE.game21} ${percent(waste(others()))}%`;
  document.querySelectorAll("#levels button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.level === level.id)));
  const best = read(`tetris-best:${level.id}`);
  $("#best").textContent = best === null ? "" : `${HE.game22} ${Number(best)}%`;
  if (focusHeld) boards.querySelector(".piece.held")?.focus({ preventScroll: focusHeld === "stay" });
}

function sparkle(p) {
  const svg = boards.querySelector(`[data-board="${p.board}"]`), v = view(p);
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  g.setAttribute("class", "dust");
  g.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 12; i++) {
    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("cx", v.x + Math.random() * v.width);
    dot.setAttribute("cy", v.y + v.height);
    dot.setAttribute("r", 10 + Math.random() * 14);
    g.append(dot);
  }
  svg.append(g);
  setTimeout(() => g.remove(), 900);
}

// ---------- pointer: drag a part, or tap it and then tap the board ----------

/** The held part centred under the pointer, or null when the pointer is not over a board. */
function under(e) {
  if (!held) return null;
  for (const svg of boards.querySelectorAll("svg")) {
    const r = svg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    const along = narrow.matches ? fy : fx, across = narrow.matches ? fx : fy;
    const step = (mm) => Math.round(mm / 10) * 10;
    return clamp({ ...held, board: Number(svg.dataset.board),
      x: step(along * BOARD.w - held.w / 2), y: step(across * BOARD.h - held.h / 2) });
  }
  return null;
}

// One pointer at a time. Nothing is redrawn until it moves or lifts: a finger's target that is removed
// while it is still down can no longer stop the page from scrolling.
let drag = null, dragged = false;

function grab(e) {
  if (drag || e.button > 0) return;  // a second finger is ignored
  dragged = false;
  const target = e.target.closest("[data-part], [data-take]");
  if (!target) return;
  const id = Number(target.dataset.part ?? target.dataset.take);
  e.preventDefault();
  target.releasePointerCapture?.(e.pointerId);
  const { pointerId, clientX, clientY } = e;
  const take = () => { if (held?.id !== id) hold(id, true); };
  const follow = (ev) => {
    if (ev.pointerId !== pointerId) return;
    if (!dragged) {
      if (Math.hypot(ev.clientX - clientX, ev.clientY - clientY) <= 6) return;
      dragged = true;
      take();
    }
    const spot = under(ev);
    if (spot) { held = spot; render(); }
  };
  const drop = (ev) => {
    if (ev.pointerId !== pointerId) return;
    end();
    if (ev.type === "pointercancel") { if (dragged && held) cancel(); return; }
    if (!dragged) take();  // a tap picks the part up
    else if (under(ev)) place();
    else if (held) cancel();
  };
  const keys = (ev) => {  // turning or giving up while still dragging
    if (!dragged || !held || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.code === "KeyR") rotate(false); else if (ev.key === "Escape") { end(); cancel(); } else return;
    ev.preventDefault();
    ev.stopPropagation();
  };
  const end = () => {
    drag = null;
    removeEventListener("pointermove", follow);
    removeEventListener("pointerup", drop);
    removeEventListener("pointercancel", drop);
    removeEventListener("keydown", keys, true);
  };
  drag = { end };
  addEventListener("pointermove", follow);
  addEventListener("pointerup", drop);
  addEventListener("pointercancel", drop);
  addEventListener("keydown", keys, true);
}

tray.addEventListener("pointerdown", grab);
boards.addEventListener("pointerdown", grab);
// A finger on a part drags the part; a finger on bare wood still scrolls the page.
boards.addEventListener("touchstart", (e) => { if (e.target.closest("[data-part]")) e.preventDefault(); }, { passive: false });
boards.addEventListener("click", (e) => {
  const part = e.target.closest("[data-part]");
  if (part) {  // screen readers send a click with no pointer behind it
    if (e.detail === 0) { if (held?.id === Number(part.dataset.part)) place(); else hold(Number(part.dataset.part)); }
    return;
  }
  if (!held || dragged) return;
  const spot = under(e);
  if (spot) { held = spot; place(); }
});

// ---------- keyboard ----------

tray.addEventListener("click", (e) => {
  const button = e.target.closest("[data-take]");
  if (button && e.detail === 0) hold(Number(button.dataset.take));
});

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

boards.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;  // the browser's own shortcuts
  const target = e.target.closest("[data-part]");
  if (!target) return;
  const id = Number(target.dataset.part);
  if (held?.id !== id) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hold(id); }
    return;
  }
  const arrow = ARROWS[e.key];
  if (arrow) nudge(...arrow, e.shiftKey ? 100 : 10);
  else if (e.code === "KeyR") rotate();  // the physical key, so a Hebrew layout works too
  else if (e.key === "Enter" || e.key === " ") place();
  else if (e.key === "Escape") cancel();
  else if (e.key === "Delete" || e.key === "Backspace") giveBack();
  else if (e.key === "PageDown" || e.key === "PageUp") nextBoard(e.key === "PageDown" ? 1 : -1);
  else return;
  e.preventDefault();
});

actions.addEventListener("click", (e) => {
  const button = e.target.closest("[data-act]"), act = button?.dataset.act;
  if (act === "rotate") rotate(false);
  else if (act === "move") nudge(...ARROWS[button.dataset.key], 50, false);
  else if (act === "board") nextBoard(1, false);
  else if (act === "place") place();
  else if (act === "back") giveBack();
});

$("#levels").innerHTML = LEVELS.map((l) => `<button class="chip" type="button" data-level="${l.id}">${l.name} <small>${ltr(l.note)} ${HE.apprentice2}</small></button>`).join("");
$("#levels").addEventListener("click", (e) => {
  const id = e.target.closest("[data-level]")?.dataset.level;
  if (id) start(LEVELS.find((l) => l.id === id));
});
$("#restart").onclick = () => start(level);
$("#magic").checked = read("tetris-magic") !== "off";
$("#magic").onchange = (e) => write("tetris-magic", e.target.checked ? "on" : "off");
narrow.addEventListener("change", () => render());

start(LEVELS[0]);
