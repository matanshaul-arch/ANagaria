// Task 24, "pack my wardrobe": the suitcase form and the texts of the suggestion. The arrangement itself is computed
// by the server (backend/app/packing.py). What the customer types stays in this page and is not stored.
import { cm, esc, LABELS, modal, money } from "./ui.js";
import { ITEMS, listItems, MAX_ITEMS, verdict } from "./packing-text.js";
import { HE } from "./strings.he.js";

const cellName = (data, { wall, cell }) => `${data.walls.length > 1 ? `${HE.chat26} ${wall + 1}, ` : ""}${HE.designer76} ${cell + 1}`;
const priceText = (quote) => (quote.available ? money(quote.total, quote.currency) : HE.packing1);

function contentsList(plan) {
  const wanted = new Set(plan.ops.map(({ args }) => `${args.wall}:${args.cell}`));
  return `<ul class="pack-list">${plan.cells.map((c) => {
    const cell = plan.data.walls[c.wall].cells[c.cell];
    const inside = [LABELS.kind[cell.kind], cell.shelves ? `${cell.shelves} ${HE.designer64}` : "", cell.drawers ? `${cell.drawers} ${HE.designer65}` : ""].filter(Boolean).join(", ");
    return `<li><strong>${cellName(plan.data, c)}</strong> <span class="small">${esc(inside)}${wanted.has(`${c.wall}:${c.cell}`) ? "" : HE.packing2}</span><br>
      ${esc(listItems(c.items)) || HE.packing3}</li>`;
  }).join("")}</ul>`;
}

function sizesNote({ rail, shelf }) {
  const rows = [...Object.entries(rail).map(([k, s]) => `${ITEMS[k][0]}: ${cm(s.width)} ${HE.packing4} ${cm(s.length)} ${HE.apprentice2}`),
    ...Object.entries(shelf).map(([k, s]) => `${ITEMS[k][0]}: ${HE.admin41} ${cm(s.width)} ${HE.packing5} ${cm(s.height)} ${HE.apprentice2}`)];
  return `<details class="small"><summary>${HE.packing6}</summary><p>${HE.packing7}</p>
    <ul>${rows.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details>`;
}

export const packButton = (disabled) => `<div class="section"><button type="button" class="btn primary pack-open" data-act="pack-open" ${disabled ? "disabled" : ""}>${HE.packing8}</button>
  <p class="small">${HE.packing9}</p></div>`;

/** The panel while a suggestion waits for an answer. */
export function offerHTML(plan, now, busy) {
  const partial = plan.fit === "partial", off = busy ? "disabled" : "";
  return `<h1>${HE.packing13}</h1><div class="section pack-offer" aria-busy="${Boolean(busy)}"><h2 id="pack-title" tabindex="-1">${HE.packing14}</h2>
    <p class="pack-verdict ${partial ? "warn" : ""}">${esc(verdict(plan))}</p>
    <p class="pack-price">${HE.packing15} <strong>${esc(priceText(now))}</strong><br>${HE.packing16} <strong>${esc(priceText(plan.quote))}</strong></p>
    <p class="small">${HE.packing17}</p>
    <div class="pack-actions">${plan.ops.length ? `<button type="button" class="btn primary" data-act="pack-apply" ${off}>${partial ? HE.packing10 : HE.packing11}</button>` : ""}
      <button type="button" class="btn" data-act="pack-open" ${off}>${HE.packing18}</button>
      <button type="button" class="btn" data-act="pack-cancel" ${off}>${plan.ops.length ? HE.packing12 : HE.designer46}</button></div>
    ${contentsList(plan)}
    ${sizesNote(plan.sizes)}</div>`;
}

/** Above the usual controls, after the customer accepted: what is where, and a way back. */
export function appliedHTML(plan, locked, busy) {
  return `<div class="section pack-offer"><h2 id="pack-title" tabindex="-1">${HE.packing20}</h2>
    ${plan.fit === "partial" ? `<p class="pack-verdict warn">${esc(verdict(plan))}</p>` : ""}
    <div class="pack-actions">${locked ? "" : `<button type="button" class="btn" data-act="pack-undo" ${busy ? "disabled" : ""}>${HE.packing19}</button>`}</div>${contentsList(plan)}</div>`;
}

/** The suitcase. Resolves with { dress: 3, … } or null. */
export function askItems(values = {}) {
  const row = ([kind, [label]]) => `<div class="case-row"><label for="pack-${kind}">${label}</label><div class="counter">
      <button type="button" data-step="-1" data-for="${kind}" aria-label="${HE.packing21} ${label}">−</button>
      <input id="pack-${kind}" name="${kind}" type="number" inputmode="numeric" min="0" max="${MAX_ITEMS}" step="1" value="${Number(values[kind]) || 0}" dir="ltr">
      <button type="button" data-step="1" data-for="${kind}" aria-label="${HE.packing22} ${label}">+</button></div></div>`;
  return modal(`<div class="case-lid" aria-hidden="true"><span class="case-handle"></span></div>
    <form class="case" novalidate><h2>${HE.packing23}</h2><p>${HE.packing24}</p>
      ${Object.entries(ITEMS).map(row).join("")}
      <p class="case-err" role="alert"></p>
      <div class="pack-actions"><button class="btn case-go">${HE.packing25}</button><button type="button" class="btn case-close">${HE.designer13}</button></div>
      <p class="case-note">${HE.packing26}</p></form>`, (el, close) => {
    el.classList.add("suitcase");
    const form = el.querySelector("form"), err = el.querySelector(".case-err");
    // Typing replaces the number, also after a click: the browser's own click would clear the selection.
    form.addEventListener("focusin", (e) => { if (e.target.matches("input")) e.target.select(); });
    form.addEventListener("mousedown", (e) => {
      if (!e.target.matches("input")) return;
      e.preventDefault();
      e.target.focus();
      e.target.select();
    });
    queueMicrotask(() => form.querySelector("input").focus());  // modal() starts at the first button, which is the minus
    el.querySelector(".case-close").onclick = () => close(null);
    form.addEventListener("click", (e) => {
      const b = e.target.closest("[data-step]");
      if (!b) return;
      e.stopPropagation();  // the page behind uses data-step for its own steps
      const input = form.elements[b.dataset.for];
      input.value = Math.max(0, Math.min(MAX_ITEMS, (Math.round(Number(input.value)) || 0) + Number(b.dataset.step)));
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      const kinds = Object.keys(ITEMS), n = Object.fromEntries(kinds.map((k) => [k, Number(form.elements[k].value)]));
      const bad = kinds.filter((k) => form.elements[k].validity.badInput || !Number.isInteger(n[k]) || n[k] < 0 || n[k] > MAX_ITEMS);
      kinds.forEach((k) => form.elements[k].setAttribute("aria-invalid", String(bad.includes(k))));
      const message = bad.length ? `${HE.packing27}${MAX_ITEMS}` : kinds.every((k) => !n[k]) ? HE.packing28 : "";
      err.textContent = message;
      if (message) return form.elements[bad[0] ?? kinds[0]].focus();
      close(n);
    };
  });
}
