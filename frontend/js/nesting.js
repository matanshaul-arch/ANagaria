import { api } from "./api.js";
import { esc } from "./ui.js";
import { HE } from "./strings.he.js";

const metres = area => (area / 1_000_000).toFixed(3);
const materialName = (code, names) => names[code] || code;

function diagram(sheet, length, width) {
  const colors = ["#b9d5c8", "#e4c596", "#afc9e1", "#d9bce0", "#c9d59d"];
  const font = Math.max(length, width) / 45;
  const pieces = sheet.parts.map((p, i) => {
    const label = Math.min(font, p.length_mm / 3, p.width_mm / 2);
    return `<g><rect x="${p.x}" y="${p.y}" width="${p.length_mm}" height="${p.width_mm}"
      fill="${colors[i % colors.length]}" stroke="#46544d" stroke-width="2"/>
      <text x="${p.x + p.length_mm / 2}" y="${p.y + p.width_mm / 2}" font-size="${label}"
        text-anchor="middle" dominant-baseline="middle" fill="#17251e">${p.id}</text></g>`;
  }).join("");
  const cuts = sheet.cuts.map(c => c.axis === "x"
    ? `<line x1="${c.at}" x2="${c.at}" y1="${c.start}" y2="${c.start + c.length}"/>`
    : `<line x1="${c.start}" x2="${c.start + c.length}" y1="${c.at}" y2="${c.at}"/>`).join("");
  return `<svg class="nest-diagram" viewBox="0 0 ${length} ${width}" role="img"
    aria-label="${HE.nesting1} ${sheet.number}">
    <rect width="${length}" height="${width}" fill="#e6e5df" stroke="#46544d" stroke-width="3"/>
    ${pieces}<g stroke="#9d442e" stroke-width="3" stroke-dasharray="12 8" fill="none">${cuts}</g></svg>`;
}

export function setupNesting(container, orderId, names) {
  container.insertAdjacentHTML("beforeend", `<section class="nest-panel">
    <h2>${HE.nesting2}</h2><form class="nest-form no-print">
      <label>${HE.nesting3} <input name="length" type="number" min="100" max="10000" value="2440" required></label>
      <label>${HE.nesting4} <input name="width" type="number" min="100" max="10000" value="1220" required></label>
      <label>${HE.nesting5} <input name="kerf" type="number" min="0" max="20" value="3" required></label>
      <label class="nest-check"><input name="rotate" type="checkbox"> ${HE.nesting6}</label>
      <button class="btn primary" type="submit">${HE.nesting7}</button>
    </form><div class="nest-result" aria-live="polite"></div></section>`);
  const form = container.querySelector(".nest-form");
  const output = container.querySelector(".nest-result");
  form.onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(form);
    const query = new URLSearchParams({ length: data.get("length"), width: data.get("width"),
      kerf: data.get("kerf"), allow_rotation: String(data.has("rotate")) });
    const button = form.querySelector("button");
    button.disabled = true;
    output.textContent = HE.nesting8;
    try {
      const result = await api(`/admin/orders/${orderId}/nesting?${query}`);
      output.innerHTML = `<p><strong>${result.sheet_count} ${HE.nesting22} ${result.waste_percent}%</strong></p>
        <p class="small">${HE.nesting23}</p>
        ${result.complete ? "" : `<div class="alert" role="alert"><strong>${HE.nesting11}</strong>
          <ul>${result.unplaced.map(p => `<li>#${p.id} · ${esc(p.part)} ·
            ${p.length_mm} × ${p.width_mm} ${HE.nesting9} ${esc(materialName(p.material, names))} · ${p.thickness_mm} ${HE.nesting10}</li>`).join("")}</ul>
          ${HE.nesting12}</div>`}
        ${result.sheets.map(s => `<article class="nest-sheet"><h3>${HE.game1} ${s.number} · ${esc(materialName(s.material, names))} · ${s.thickness_mm} ${HE.nesting10}</h3>
          <p>${HE.nesting15} ${s.waste_percent}% · ${HE.nesting16} ${metres(s.kerf_area_mm2)} ${HE.nesting17} ${metres(s.offcut_area_mm2)} ${HE.nesting18}</p>
          ${diagram(s, result.sheet_length_mm, result.sheet_width_mm)}
          <table class="spec"><thead><tr><th>${HE.nesting19}</th><th>${HE.admin37}</th><th>${HE.nesting20}</th><th>${HE.nesting21}</th></tr></thead>
          <tbody>${s.parts.map(p => `<tr><td>${p.id}</td><td>${esc(p.part)}</td>
            <td dir="ltr">${p.original_length_mm} × ${p.original_width_mm}</td><td>${p.rotated ? HE.nesting13 : HE.nesting14}</td></tr>`).join("")}</tbody></table></article>`).join("")}`;
    } catch (err) {
      output.textContent = err.message || HE.nesting24;
    } finally {
      button.disabled = false;
    }
  };
}
