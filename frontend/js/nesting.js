import { he } from "./strings.he.js";
import { api } from "./api.js";
import { esc } from "./ui.js";

const metres = area => (area / 1_000_000).toFixed(3);
const materialName = (code, names) => code === "backing" ? (he("admin_js_0061")) : names[code] || code;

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
    aria-label="${he("nesting_js_0260")}${sheet.number}">
    <rect width="${length}" height="${width}" fill="#e6e5df" stroke="#46544d" stroke-width="3"/>
    ${pieces}<g stroke="#9d442e" stroke-width="3" stroke-dasharray="12 8" fill="none">${cuts}</g></svg>`;
}

export function setupNesting(container, orderId, names, partNames) {
  container.insertAdjacentHTML("beforeend", `<section class="card nest-panel">
    <h2>${he("nesting_js_0261")}</h2><form class="nest-form">
      <label>${he("nesting_js_0262")}<input name="length" type="number" min="100" max="10000" value="2440" required></label>
      <label>${he("nesting_js_0263")}<input name="width" type="number" min="100" max="10000" value="1220" required></label>
      <label>${he("nesting_js_0264")}<input name="kerf" type="number" min="0" max="20" value="3" required></label>
      <label class="nest-check"><input name="rotate" type="checkbox"> ${he("nesting_js_0265")}</label>
      <button class="btn primary" type="submit">${he("nesting_js_0266")}</button>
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
    output.textContent = (he("nesting_js_0267"));
    try {
      const result = await api(`/admin/orders/${orderId}/nesting?${query}`);
      output.innerHTML = `<p><strong>${result.sheet_count} ${he("nesting_js_0282")}· ${he("nesting_js_0275")}${result.waste_percent}%</strong></p>
        <p class="small">${he("nesting_js_0283")}</p>
        ${result.complete ? "" : `<div class="alert" role="alert"><strong>${he("nesting_js_0270")}</strong>
          <ul>${result.unplaced.map(p => `<li>#${p.id} · ${esc(partNames[p.part] || p.part)} ·
            ${p.length_mm} × ${p.width_mm} ${he("nesting_js_0268")}· ${esc(materialName(p.material, names))} · ${p.thickness_mm} ${he("nesting_js_0269")}</li>`).join("")}</ul>
          ${he("nesting_js_0271")}</div>`}
        ${result.sheets.map(s => `<article class="nest-sheet"><h3>${he("nesting_js_0274")}${s.number} · ${esc(materialName(s.material, names))} · ${s.thickness_mm} ${he("nesting_js_0269")}</h3>
          <p>${he("nesting_js_0275")}${s.waste_percent}% · ${he("nesting_js_0276")}${metres(s.kerf_area_mm2)} ${he("nesting_js_0277")}· ${he("nesting_js_0278")}${metres(s.offcut_area_mm2)} ${he("admin_js_0078")}</p>
          ${diagram(s, result.sheet_length_mm, result.sheet_width_mm)}
          <table class="spec"><thead><tr><th scope="col">${he("nesting_js_0279")}</th><th scope="col">${he("admin_js_0070")}</th><th scope="col">${he("nesting_js_0280")}</th><th scope="col">${he("nesting_js_0281")}</th></tr></thead>
          <tbody>${s.parts.map(p => `<tr><td>${p.id}</td><td>${esc(partNames[p.part] || p.part)}</td>
            <td dir="ltr">${p.original_length_mm} × ${p.original_width_mm}</td><td>${p.rotated ? (he("nesting_js_0272")) : (he("nesting_js_0273"))}</td></tr>`).join("")}</tbody></table></article>`).join("")}`;
    } catch (err) {
      output.textContent = err.message || (he("nesting_js_0284"));
    } finally {
      button.disabled = false;
    }
  };
}
