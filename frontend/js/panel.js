// Designer control panel: one HTML renderer per step. Events are delegated in designer.js via data-act.
import { cellWidth } from "./geometry.js";
import { BLOCKED, drawerName } from "./openings.js";
import { packButton } from "./packing.js";
import { cm, elevationSVG, esc, LABELS, money, specRows, specTable } from "./ui.js";
import { HE } from "./strings.he.js";

export const STEPS = [HE.panel1, HE.packing13, HE.panel2, HE.panel3];

const pressed = (on) => `aria-pressed="${on}"`;
const chip = (act, value, label, on, extra = "") => `<button type="button" class="chip" data-act="${act}" data-v="${esc(value)}" ${pressed(on)} ${extra}>${esc(label)}</button>`;

function dimField(id, label, valueMm, [lo, hi], dim, wall = 0, disabled = false) {
  return `<div class="field" data-field="${id}">
    <label for="${id}">${esc(label)}</label>
    <div class="box"><input id="${id}" type="number" inputmode="decimal" step="0.5" min="${lo / 10}" max="${hi / 10}" value="${valueMm / 10}"
      data-dim="${dim}" data-wall="${wall}" aria-describedby="${id}-help" ${disabled ? "disabled" : ""}><span class="unit">${HE.apprentice2}</span></div>
    <span class="help" id="${id}-help">${HE.panel4} ${cm(lo)}–${cm(hi)} ${HE.apprentice2}</span></div>`;
}

function stepDimensions({ data, c, locked }) {
  const walkin = data.category === "walkin";
  const shapes = { 1: HE.panel5, 2: HE.panel6, 3: HE.panel7 };
  return `<h1>${HE.panel1}</h1>
    <div class="section"><h2>${HE.panel15}</h2><div class="chips">
      ${chip("category", "wardrobe", HE.panel8, !walkin)}${chip("category", "walkin", HE.panel9, walkin)}</div>
      ${walkin ? `<div class="chips" style="margin-top:10px">${[1, 2, 3].map((n) => chip("walls", n, shapes[n], data.walls.length === n)).join("")}</div>` : ""}</div>
    <div class="section"><h2>${HE.panel16}</h2>
      ${data.walls.map((w, i) => dimField(`w${i}`, walkin ? `${HE.panel10} ${i + 1}` : HE.admin41, w.width, c.width, "width", i, locked)).join("")}
      ${dimField("h", HE.panel11, data.height, c.height, "height", 0, locked)}
      ${dimField("d", HE.panel12, data.depth, c.depth, "depth", 0, locked)}
      ${data.walls.map((w, i) => `<p class="small">${walkin ? `${HE.chat26} ${i + 1}: ` : ""}${HE.panel13}${w.cells.length} ${HE.panel14} ${cm(cellWidth(w))} ${HE.designer93}</p>`).join("")}
      <p class="ok-note small">${HE.panel17}</p></div>`;
}

const SAMPLE = {
  mixed: [{ kind: "hang", shelves: 1, drawers: 0 }, { kind: "shelves", shelves: 4, drawers: 2 }, { kind: "combo", shelves: 1, drawers: 2 }],
  hang: [{ kind: "hang", shelves: 1, drawers: 0 }, { kind: "hang", shelves: 1, drawers: 0 }, { kind: "hang", shelves: 1, drawers: 0 }],
  shelves: [{ kind: "shelves", shelves: 6, drawers: 0 }, { kind: "shelves", shelves: 6, drawers: 0 }, { kind: "shelves", shelves: 6, drawers: 0 }],
  drawers: [{ kind: "drawers", shelves: 3, drawers: 4 }, { kind: "drawers", shelves: 3, drawers: 4 }, { kind: "drawers", shelves: 3, drawers: 4 }],
};

/** Looking inside: opens parts of the picture only, the design does not change. */
function peekButtons(peek) {
  if (!peek || !(peek.door || peek.drawers.length)) return "";
  const button = (v, open, label) => `<button type="button" class="chip" data-act="peek" data-v="${v}">${open ? HE.panel18 : HE.panel19} ${label}</button>`;
  const drawers = peek.block ? `<p class="small">${BLOCKED[peek.block]}</p>`
    : peek.drawers.map((open, i) => button(`drawer:${i}`, open, drawerName(peek.drawers.length, i))).reverse().join("");
  return `<div class="peek" role="group" aria-labelledby="peek-title"><strong id="peek-title">${HE.panel21}</strong>
    <div class="chips">${peek.door ? button(`door:${peek.door.index}`, peek.door.open, HE.panel20) : ""}${drawers}</div></div>`;
}

function stepInterior({ data, c, selected, issues, locked, peek, cat, packed = "", packing = false }) {
  const bad = new Set(issues.filter((i) => i.cell != null).map((i) => `${i.wall}:${i.cell}`));
  const sample = (cells) => ({ category: "wardrobe", height: 2400, depth: 600, walls: [{ width: 1800, cells }] });
  let editor = `<p class="small">${HE.panel22}</p>`;
  const cell = selected && data.walls[selected.wall]?.cells[selected.cell];
  if (cell) {
    const where = data.walls.length > 1 ? `${HE.chat26} ${selected.wall + 1}, ${HE.designer76} ${selected.cell + 1}` : `${HE.designer76} ${selected.cell + 1}`;
    const counter = (field, label) => `<div class="row"><span>${label}</span><div class="counter">
        <button type="button" data-act="count" data-field="${field}" data-delta="-1" aria-label="${HE.packing21} ${label}" ${cell[field] <= 0 || locked ? "disabled" : ""}>−</button>
        <output aria-live="polite">${cell[field]}</output>
        <button type="button" data-act="count" data-field="${field}" data-delta="1" aria-label="${HE.packing22} ${label}" ${cell[field] >= c.max_count || locked ? "disabled" : ""}>+</button></div></div>`;
    editor = `<div class="editor" aria-label="${HE.panel24} ${where}"><strong>${where}</strong>
      <div class="chips">${Object.entries(LABELS.kind).map(([k, l]) => chip("kind", k, l, cell.kind === k)).join("")}</div>
      ${counter("shelves", HE.designer64)}${counter("drawers", HE.designer65)}${peekButtons(peek)}
      ${cat ? `<div class="chips"><button type="button" class="chip" data-act="pet-cat">${HE.panel23}</button></div>` : ""}</div>`;
  }
  return `<h1>${HE.packing13}</h1>${packed}${packButton(locked || packing)}
    <div class="section"><h2>${HE.panel25}</h2><div class="tiles">
      ${Object.entries(LABELS.template).map(([k, l]) => `<button type="button" class="tile" data-act="template" data-v="${k}" ${pressed(false)}>
        <div class="mini">${elevationSVG(sample(SAMPLE[k]), { width: 110 })}</div><div class="cap"><span>${l}</span></div></button>`).join("")}</div>
      <p class="small">${HE.panel26}</p></div>
    <div class="section"><h2>${HE.panel27}</h2><div class="cells">
      ${data.walls.map((w, wi) => w.cells.map((cl, ci) => {
        const on = selected && selected.wall === wi && selected.cell === ci;
        const name = `${data.walls.length > 1 ? `${HE.chat26} ${wi + 1} · ` : ""}${HE.designer76} ${ci + 1}`;
        // The accessible name is the visible text plus the shelf count, so voice control ("click cell 2") matches.
        return `<button type="button" data-act="cell" data-wall="${wi}" data-cell="${ci}" ${pressed(!!on)} class="${bad.has(`${wi}:${ci}`) ? "bad" : ""}">
          <strong>${name}</strong><br>${LABELS.kind[cl.kind]}${cl.drawers ? ` + ${cl.drawers} ${HE.designer65}` : ""}<span class="sr-only">, ${cl.shelves} ${HE.designer64}</span></button>`;
      }).join("")).join("")}</div>${editor}</div>`;
}

function stepExterior({ data, options }) {
  const tex = (m) => `background: repeating-linear-gradient(170deg, ${m.color} 0 9px, ${m.edge}33 9px 11px, ${m.color} 11px 20px)`;
  const pct = (m) => (m.price_pct == null ? HE.catalog13 : m.price_pct === 100 ? HE.panel28 : `${m.price_pct > 100 ? "+" : ""}${m.price_pct - 100}%`);
  const hasDoors = data.doors !== "none";
  return `<h1>${HE.panel2}</h1>
    <div class="section"><h2>${HE.admin38}</h2><div class="tiles">
      ${options.materials.map((m) => `<button type="button" class="tile" data-act="material" data-v="${esc(m.code)}" ${pressed(data.material === m.code)}>
        <div class="tex" style="${tex(m)}"></div><div class="cap"><span>${esc(m.name)}</span><span class="small">${pct(m)}</span></div></button>`).join("")}</div></div>
    <div class="section"><h2>${HE.catalog5}</h2><div class="chips">
      ${Object.entries(LABELS.doors).map(([k, l]) => chip("doors", k, l, data.doors === k)).join("")}</div>
      <label class="switch"><input type="checkbox" data-act="mirror" ${data.mirror ? "checked" : ""} ${hasDoors ? "" : "disabled"}> ${HE.panel30}</label></div>
    ${hasDoors ? `<div class="section"><h2>${HE.panel29}</h2><div class="chips">
      ${Object.entries(LABELS.handle).map(([k, l]) => chip("handle", k, l, data.handle === k)).join("")}</div></div>` : ""}`;
}

function stepSummary({ data, issues, quote, materials, locked, admin, orderMode, order }) {
  let status;
  if (orderMode) {
    status = `<div class="ok-note"><strong>${HE.designer19} ${orderMode}</strong><p class="small">${HE.panel31}</p>
      <div class="field"><label for="rev-note">${HE.panel32}</label><textarea id="rev-note" rows="3" maxlength="2000" placeholder="${HE.panel33}"></textarea></div>
      <button class="btn primary" data-act="revise" ${issues.length || !quote.available ? "disabled" : ""}>${HE.panel34}</button></div>`;
  } else if (order) {
    status = `<div class="ok-note"><strong>${HE.panel35} ${order.id}</strong>
      <p class="small">${HE.panel36}</p><a class="link-arrow" href="account.html?order=${order.id}">${HE.panel37}</a></div>`;
  } else if (locked) {
    status = `<div class="ok-note">${HE.panel38} <a href="account.html">${HE.designer24}</a></div>`;
  } else if (issues.length) {
    status = `<div class="alert" role="alert"><strong>${HE.panel39} ${issues.length} ${HE.panel40}</strong><p class="small">${HE.panel41}</p></div>`;
  } else if (!quote.available) {
    status = `<div class="alert">${HE.panel42}</div>`;
  } else {
    status = `<div class="ok-note"><strong>${HE.panel43}</strong><p class="small">${HE.panel44}</p>
      <button class="btn primary" data-act="submit">${HE.panel45}</button></div>`;
  }
  const catalog = admin && !orderMode ? `<div class="section"><button class="btn" data-act="catalog-save">${HE.admin55}</button></div>` : "";
  return `<h1>${HE.panel3}</h1><div class="section">${status}</div>
    <div class="section"><h2>${HE.panel46}</h2>${specTable(specRows(data, materials))}</div>${catalog}
    <p class="small">${HE.panel47} <span class="price">${money(quote.total, quote.currency)}</span></p>`;
}

export function renderStep(step, ctx) {
  return [stepDimensions, stepInterior, stepExterior, stepSummary][step - 1](ctx);
}

export function renderPrice(quote, step) {
  const total = quote.available
    ? `<strong class="price">${money(quote.total, quote.currency)}</strong>`
    : `<span class="small" style="color:var(--bad)">${HE.panel48}</span>`;
  return `<div class="lines" tabindex="0" role="group" aria-label="${HE.panel50}">${quote.lines.map((l) => `<div class="row"><span>${esc(l.label)}</span><span class="price">${money(l.amount, quote.currency)}</span></div>`).join("")}
      ${quote.notes.map((n) => `<div class="row"><span>${esc(n.label)}</span><span>${esc(n.text)}</span></div>`).join("")}</div>
    <div class="total"><span>${HE.panel51} ${quote.example ? `<span class="badge example">${HE.panel49}</span>` : ""}</span>${total}</div>
    <div class="nav"><button class="btn" data-act="prev" ${step === 1 ? "disabled" : ""}>${HE.panel52}</button>
      <button class="btn primary" data-act="next" ${step === 4 ? "disabled" : ""}>${HE.panel53}</button></div>`;
}
