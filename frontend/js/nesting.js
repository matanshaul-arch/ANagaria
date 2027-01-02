import { api } from "./api.js";
import { esc } from "./ui.js";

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
    aria-label="פריסת לוח ${sheet.number}">
    <rect width="${length}" height="${width}" fill="#e6e5df" stroke="#46544d" stroke-width="3"/>
    ${pieces}<g stroke="#9d442e" stroke-width="3" stroke-dasharray="12 8" fill="none">${cuts}</g></svg>`;
}

export function setupNesting(container, orderId, names) {
  container.insertAdjacentHTML("beforeend", `<section class="nest-panel">
    <h2>פריסת לוחות</h2><form class="nest-form no-print">
      <label>אורך לוח במ״מ <input name="length" type="number" min="100" max="10000" value="2440" required></label>
      <label>רוחב לוח במ״מ <input name="width" type="number" min="100" max="10000" value="1220" required></label>
      <label>עובי להב במ״מ <input name="kerf" type="number" min="0" max="20" value="3" required></label>
      <label class="nest-check"><input name="rotate" type="checkbox"> מותר לסובב חלקים ב־90° לאחר בדיקת כיוון הסיבים</label>
      <button class="btn primary" type="submit">חשב פריסה</button>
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
    output.textContent = "מחשב פריסה…";
    try {
      const result = await api(`/admin/orders/${orderId}/nesting?${query}`);
      output.innerHTML = `<p><strong>${result.sheet_count} לוחות בפריסה · פחת ${result.waste_percent}%</strong></p>
        <p class="small">הפחת כולל להב ושאריות בלוחות שנפרסו. אפור מציין שארית וקווים מקווקווים מציינים חיתוך.</p>
        ${result.complete ? "" : `<div class="alert" role="alert"><strong>הפריסה חלקית. חלקים שלא נכנסו ללוח</strong>
          <ul>${result.unplaced.map(p => `<li>#${p.id} · ${esc(p.part)} ·
            ${p.length_mm} × ${p.width_mm} מ״מ · ${esc(materialName(p.material, names))} · ${p.thickness_mm} מ״מ</li>`).join("")}</ul>
          בחרו מידת לוח מתאימה או עדכנו את תכנון החלק עם הנגר.</div>`}
        ${result.sheets.map(s => `<article class="nest-sheet"><h3>לוח ${s.number} · ${esc(materialName(s.material, names))} · ${s.thickness_mm} מ״מ</h3>
          <p>פחת ${s.waste_percent}% · להב ${metres(s.kerf_area_mm2)} מ״ר · שאריות ${metres(s.offcut_area_mm2)} מ״ר</p>
          ${diagram(s, result.sheet_length_mm, result.sheet_width_mm)}
          <table class="spec"><thead><tr><th>מספר</th><th>חלק</th><th>מידות במ״מ</th><th>סיבוב</th></tr></thead>
          <tbody>${s.parts.map(p => `<tr><td>${p.id}</td><td>${esc(p.part)}</td>
            <td dir="ltr">${p.original_length_mm} × ${p.original_width_mm}</td><td>${p.rotated ? "כן" : "לא"}</td></tr>`).join("")}</tbody></table></article>`).join("")}`;
    } catch (err) {
      output.textContent = err.message || "לא ניתן לחשב פריסה.";
    } finally {
      button.disabled = false;
    }
  };
}
