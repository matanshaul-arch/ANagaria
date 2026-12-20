import { he } from "./strings.he.js";
// Designer control panel: one HTML renderer per step. Events are delegated in designer.js via data-act.
import { cellWidth } from "./geometry.js";
import { cm, elevationSVG, esc, LABELS, money, specRows, specTable } from "./ui.js";

export const STEPS = [(he("panel_js_0285")), (he("panel_js_0286")), (he("panel_js_0287")), (he("panel_js_0288"))];

const pressed = (on) => `aria-pressed="${on}"`;
const chip = (act, value, label, on, extra = "") => `<button type="button" class="chip" data-act="${act}" data-v="${esc(value)}" ${pressed(on)} ${extra}>${esc(label)}</button>`;

function dimField(id, label, valueMm, [lo, hi], dim, wall = 0, disabled = false) {
  return `<div class="field" data-field="${id}">
    <label for="${id}">${esc(label)}</label>
    <div class="box"><input id="${id}" type="number" inputmode="decimal" step="0.5" min="${lo / 10}" max="${hi / 10}" value="${valueMm / 10}"
      data-dim="${dim}" data-wall="${wall}" aria-describedby="${id}-help" ${disabled ? "disabled" : ""}><span class="unit">${he("designer_js_0256")}</span></div>
    <span class="help" id="${id}-help">${he("panel_js_0289")}${cm(lo)}–${cm(hi)} ${he("designer_js_0256")}</span></div>`;
}

function stepDimensions({ data, c, locked }) {
  const walkin = data.category === "walkin";
  const shapes = { 1: (he("panel_js_0290")), 2: (he("panel_js_0291")), 3: (he("panel_js_0292")) };
  return `<h1>${he("panel_js_0285")}</h1>
    <div class="section"><h2>${he("panel_js_0301")}</h2><div class="chips">
      ${chip("category", "wardrobe", (he("panel_js_0293")), !walkin)}${chip("category", "walkin", (he("panel_js_0294")), walkin)}</div>
      ${walkin ? `<div class="chips" style="margin-top:10px">${[1, 2, 3].map((n) => chip("walls", n, shapes[n], data.walls.length === n)).join("")}</div>` : ""}</div>
    <div class="section"><h2>${he("panel_js_0302")}</h2>
      ${data.walls.map((w, i) => dimField(`w${i}`, walkin ? `${he("panel_js_0295")}${i + 1}` : (he("admin_js_0072")), w.width, c.width, "width", i, locked)).join("")}
      ${dimField("h", (he("panel_js_0296")), data.height, c.height, "height", 0, locked)}
      ${dimField("d", (he("panel_js_0297")), data.depth, c.depth, "depth", 0, locked)}
      ${data.walls.map((w, i) => `<p class="small">${walkin ? `${he("designer_js_0240")}${i + 1}: ` : ""}${he("panel_js_0298")}${w.cells.length} ${he("panel_js_0299")}${cm(cellWidth(w))} ${he("panel_js_0300")}</p>`).join("")}
      <details class="measure-guide"><summary id="measure-guide">${he("measure_title")}</summary><ul>
        ${["measure_width", "measure_height", "measure_depth", "measure_obstacles"].map((k) => `<li>${he(k)}</li>`).join("")}</ul></details>
      <p class="ok-note small">${he("panel_js_0303")}</p></div>`;
}

const SAMPLE = {
  mixed: [{ kind: "hang", shelves: 1, drawers: 0 }, { kind: "shelves", shelves: 4, drawers: 2 }, { kind: "combo", shelves: 1, drawers: 2 }],
  hang: [{ kind: "hang", shelves: 1, drawers: 0 }, { kind: "hang", shelves: 1, drawers: 0 }, { kind: "hang", shelves: 1, drawers: 0 }],
  shelves: [{ kind: "shelves", shelves: 6, drawers: 0 }, { kind: "shelves", shelves: 6, drawers: 0 }, { kind: "shelves", shelves: 6, drawers: 0 }],
  drawers: [{ kind: "drawers", shelves: 3, drawers: 4 }, { kind: "drawers", shelves: 3, drawers: 4 }, { kind: "drawers", shelves: 3, drawers: 4 }],
};

function stepInterior({ data, c, selected, issues, locked }) {
  const bad = new Set(issues.filter((i) => i.cell != null).map((i) => `${i.wall}:${i.cell}`));
  const sample = (cells) => ({ category: "wardrobe", height: 2400, depth: 600, walls: [{ width: 1800, cells }] });
  let editor = `<p class="small">${he("panel_js_0304")}</p>`;
  const cell = selected && data.walls[selected.wall]?.cells[selected.cell];
  if (cell) {
    const where = data.walls.length > 1 ? `${he("designer_js_0240")}${selected.wall + 1}, ${he("designer_js_0200")}${selected.cell + 1}` : `${he("designer_js_0200")}${selected.cell + 1}`;
    const counter = (field, label) => `<div class="row"><span>${label}</span><div class="counter">
        <button type="button" data-act="count" data-field="${field}" data-delta="-1" aria-label="${he("panel_js_0305")}${label}" ${cell[field] <= 0 || locked ? "disabled" : ""}>−</button>
        <output aria-live="polite">${cell[field]}</output>
        <button type="button" data-act="count" data-field="${field}" data-delta="1" aria-label="${he("panel_js_0306")}${label}" ${cell[field] >= c.max_count || locked ? "disabled" : ""}>+</button></div></div>`;
    editor = `<div class="editor" aria-label="${he("panel_js_0308")}${where}"><strong>${where}</strong>
      <div class="chips">${Object.entries(LABELS.kind).map(([k, l]) => chip("kind", k, l, cell.kind === k)).join("")}</div>
      ${counter("shelves", (he("admin_js_0056")))}${counter("drawers", (he("panel_js_0307")))}</div>`;
  }
  return `<h1>${he("panel_js_0286")}</h1>
    <div class="section"><h2>${he("panel_js_0311")}</h2><div class="tiles">
      ${Object.entries(LABELS.template).map(([k, l]) => `<button type="button" class="tile" data-act="template" data-v="${k}" ${pressed(false)}>
        <div class="mini">${elevationSVG(sample(SAMPLE[k]), { width: 110 })}</div><div class="cap"><span>${l}</span></div></button>`).join("")}</div>
      <p class="small">${he("panel_js_0312")}</p></div>
    <div class="section"><h2>${he("panel_js_0313")}</h2><div class="cells">
      ${data.walls.map((w, wi) => w.cells.map((cl, ci) => {
        const on = selected && selected.wall === wi && selected.cell === ci;
        const name = `${data.walls.length > 1 ? `${he("designer_js_0240")}${wi + 1} · ` : ""}${he("designer_js_0200")}${ci + 1}`;
        return `<button type="button" data-act="cell" data-wall="${wi}" data-cell="${ci}" ${pressed(!!on)} class="${bad.has(`${wi}:${ci}`) ? "bad" : ""}"
          aria-label="${name}: ${LABELS.kind[cl.kind]}, ${cl.shelves} ${he("panel_js_0310")}${cl.drawers} ${he("panel_js_0307")}">
          <strong>${name}</strong><br>${LABELS.kind[cl.kind]}${cl.drawers ? ` + ${cl.drawers} ${he("panel_js_0309")}` : ""}</button>`;
      }).join("")).join("")}</div>${editor}</div>`;
}

function stepExterior({ data, options }) {
  const tex = (m) => `background: repeating-linear-gradient(170deg, ${m.color} 0 9px, ${m.edge}33 9px 11px, ${m.color} 11px 20px)`;
  const pct = (m) => (m.price_pct == null ? (he("catalog_js_0141")) : m.price_pct === 100 ? (he("panel_js_0314")) : `${m.price_pct > 100 ? "+" : ""}${m.price_pct - 100}%`);
  const hasDoors = data.doors !== "none";
  return `<h1>${he("panel_js_0287")}</h1>
    <div class="section"><h2>${he("admin_js_0075")}</h2><div class="tiles">
      ${options.materials.map((m) => `<button type="button" class="tile" data-act="material" data-v="${esc(m.code)}" ${pressed(data.material === m.code)}>
        <div class="tex" style="${tex(m)}"></div><div class="cap"><span>${esc(m.name)}</span><span class="small">${pct(m)}</span></div></button>`).join("")}</div></div>
    <div class="section"><h2>${he("admin_js_0058")}</h2><div class="chips">
      ${Object.entries(LABELS.doors).map(([k, l]) => chip("doors", k, l, data.doors === k)).join("")}</div>
      <label class="switch"><input type="checkbox" data-act="mirror" ${data.mirror ? "checked" : ""} ${hasDoors ? "" : "disabled"}> ${he("panel_js_0316")}</label></div>
    ${hasDoors ? `<div class="section"><h2>${he("panel_js_0315")}</h2><div class="chips">
      ${Object.entries(LABELS.handle).map(([k, l]) => chip("handle", k, l, data.handle === k)).join("")}</div></div>` : ""}`;
}

function stepSummary({ data, issues, quote, materials, locked, admin, orderMode, order }) {
  let status;
  if (orderMode) {
    status = `<div class="ok-note"><strong>${he("designer_js_0213")}· ${he("account_js_0027")}${orderMode}</strong><p class="small">${he("panel_js_0317")}</p>
      <div class="field"><label for="rev-note">${he("panel_js_0318")}</label><textarea id="rev-note" rows="3" maxlength="2000" placeholder="${he("panel_js_0319")}…"></textarea></div>
      <button class="btn primary" data-act="revise" ${issues.length || !quote.available ? "disabled" : ""}>${he("panel_js_0320")}</button></div>`;
  } else if (order) {
    status = `<div class="ok-note"><strong>${he("panel_js_0321")}· ${he("panel_js_0322")}${order.id}</strong>
      <p class="small">${he("panel_js_0323")}</p><a class="link-arrow" href="account.html?order=${order.id}">${he("panel_js_0324")}</a></div>`;
  } else if (locked) {
    status = `<div class="ok-note">${he("panel_js_0325")}<a href="account.html">${he("designer_js_0218")}</a></div>`;
  } else if (issues.length) {
    status = `<div class="alert" role="alert"><strong>${he("panel_js_0326")}${issues.length} ${he("panel_js_0327")}</strong><p class="small">${he("panel_js_0328")}</p></div>`;
  } else if (!quote.available) {
    status = `<div class="alert">${he("panel_js_0329")}</div>`;
  } else {
    status = `<div class="ok-note"><strong>${he("panel_js_0330")}</strong><p class="small">${he("panel_js_0331")}</p>
      <button class="btn primary" data-act="submit">${he("panel_js_0332")}</button></div>`;
  }
  const catalog = admin && !orderMode ? `<div class="section"><button class="btn" data-act="catalog-save">${he("admin_js_0107")}</button></div>` : "";
  return `<h1>${he("panel_js_0288")}</h1><div class="section">${status}</div>
    <div class="section"><h2>${he("panel_js_0333")}</h2>${specTable(specRows(data, materials))}</div>${catalog}
    <p class="small">${he("panel_js_0334")}<span class="price">${money(quote.total, quote.currency)}</span></p>`;
}

export function renderStep(step, ctx) {
  return [stepDimensions, stepInterior, stepExterior, stepSummary][step - 1](ctx);
}

export function renderPrice(quote, step) {
  const total = quote.available
    ? `<strong class="price">${money(quote.total, quote.currency)}</strong>`
    : `<span class="small" style="color:var(--bad)">${he("panel_js_0335")}</span>`;
  return `<div class="lines">${quote.lines.map((l) => `<div class="row"><span>${esc(l.label)}</span><span class="price">${money(l.amount, quote.currency)}</span></div>`).join("")}
      ${quote.notes.map((n) => `<div class="row"><span>${esc(n.label)}</span><span>${esc(n.text)}</span></div>`).join("")}</div>
    <div class="total"><span>${he("admin_js_0049")}${quote.example ? `<span class="badge example">${he("panel_js_0336")}</span>` : ""}</span>${total}</div>
    <div class="nav"><button class="btn" data-act="prev" ${step === 1 ? "disabled" : ""}>${he("panel_js_0337")}</button>
      <button class="btn primary" data-act="next" ${step === 4 ? "disabled" : ""}>${he("panel_js_0338")}</button></div>`;
}
