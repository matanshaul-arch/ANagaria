// Task 35: the order's status as a small enchanted workshop instead of a status line.
// One drawing per status the server really has; no invented production steps or dates. Original artwork drawn in code.

const SCENES = {
  SUBMITTED: { caption: "בבדיקת הנגר", alt: "שרטוט ארון על שולחן העבודה, והנגר בוחן אותו בזכוכית מגדלת." },
  REVISION_PENDING_CUSTOMER: { caption: "ממתין לאישורכם", alt: "שרטוט ארון עם תיקונים מוזהבים, ולידו עט נוצה. התיקונים מחכים לאישורכם." },
  PAYMENT_PENDING: { caption: "מחכה לתשלום", alt: "שרטוט ארון מאושר עם חותם שעווה אדום, ולידו שקיק מטבעות." },
  PAID: { caption: "שולם, עבר לייצור", alt: "שרטוט ארון עם חותמת זהב שעליה כתוב שולם." },
};

const candle = (x, y, i) => `<g class="ws-candle" style="animation-delay:${-i * 0.7}s">
  <circle cx="${x}" cy="${y - 6}" r="11" fill="#ffc460" opacity=".18"/>
  <rect x="${x - 2.5}" y="${y}" width="5" height="18" rx="1.5" fill="#f1e6c8"/>
  <ellipse cx="${x}" cy="${y - 5}" rx="2.6" ry="5" fill="#ffc15a"/></g>`;

const spark = (x, y, i) => `<path class="ws-spark" style="animation-delay:${i * 0.25}s" fill="#ffe2a0"
  d="M${x} ${y - 6}l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z"/>`;

const HALL = `<rect width="360" height="220" fill="#1c1a2b"/>
  <path d="M146 112V52q0-30 34-42q34 12 34 42v60z" fill="#25335f" stroke="#8d7a5e" stroke-width="4"/>
  <path d="M180 14v98M148 70h64" stroke="#1b1612" stroke-width="2"/>
  <g fill="#fff3cf"><circle cx="162" cy="48" r="1.4"/><circle cx="196" cy="38" r="1"/><circle cx="170" cy="90" r="1"/><circle cx="200" cy="86" r="1.4"/></g>
  <path d="M0 158h360v62H0z" fill="#4a2f1d"/><path d="M0 158h360v7H0z" fill="#6b452a"/>`;

const PARCHMENT = `<rect x="112" y="92" width="136" height="98" rx="3" fill="#f3e6c4" stroke="#b39a66" stroke-width="2"/>
  <g fill="none" stroke="#5a4a32" stroke-width="2"><rect x="138" y="106" width="84" height="70"/>
  <path d="M166 106v70M194 106v70M138 124h28M194 154h28M194 165h28M166 120h28"/><path d="M143 176v5M217 176v5"/></g>`;

// What each status adds around the drawing.
const PROPS = {
  SUBMITTED: `<g><path d="M46 158q-4-50 30-52q34 2 30 52z" fill="#5d6d52"/><path d="M62 116h28l4 42H58z" fill="#8a5a34"/>
      <circle cx="76" cy="90" r="17" fill="#d9a87c"/><path d="M58 87q2-22 20-21q17 1 17 19q-18-7-37 2z" fill="#6b452a"/>
      <circle cx="83" cy="92" r="1.8" fill="#2a2018"/><path d="M63 98q12 17 27 2q-13 6-27-2z" fill="#c9c2b4"/></g>
    <g class="ws-lens"><path d="M106 128l24 6" stroke="#8a5a34" stroke-width="6" stroke-linecap="round"/>
      <circle cx="108" cy="129" r="7" fill="#d9a87c"/>
      <circle cx="146" cy="136" r="18" fill="#bfe3ff" fill-opacity=".28" stroke="#c9a24b" stroke-width="5"/></g>`,
  REVISION_PENDING_CUSTOMER: `<g class="ws-glow" fill="none" stroke="#d99a16" stroke-width="3" stroke-linecap="round">
      <path d="M166 142h28M166 158h28"/><ellipse cx="180" cy="150" rx="24" ry="18" stroke-dasharray="5 4"/></g>
    <g class="ws-quill"><path d="M268 178q6-50 46-76q4 34-36 68z" fill="#e9eef5"/><path d="M264 188l44-78" stroke="#8d7a5e" stroke-width="2.5"/></g>
    <path d="M280 190h30l-4-14h-22z" fill="#2b2740"/>`,
  PAYMENT_PENDING: `<g><circle cx="229" cy="170" r="13" fill="#9d2b23"/><path d="M223 170l4 4 8-8" fill="none" stroke="#f3e6c4" stroke-width="2.5"/></g>
    <path d="M276 188q-22-2-16-22q4-12 16-18q-6-6-2-10h20q4 4-2 10q14 6 18 18q6 20-18 22z" fill="#8a5a34"/><path d="M274 148h20" stroke="#c9a24b" stroke-width="3"/>
    <g fill="#e2b84a" stroke="#8a6a1c" stroke-width="1.5"><ellipse cx="318" cy="187" rx="11" ry="5"/><ellipse cx="318" cy="180" rx="11" ry="5"/><ellipse cx="338" cy="188" rx="11" ry="5"/></g>`,
  PAID: `<g class="ws-stamp"><g transform="rotate(-12 180 146)"><circle cx="180" cy="146" r="33" fill="#f6d980" fill-opacity=".92" stroke="#9a6f14" stroke-width="3"/>
      <circle cx="180" cy="146" r="26" fill="none" stroke="#9a6f14" stroke-width="1.5" stroke-dasharray="3 3"/>
      <text x="180" y="153" text-anchor="middle" direction="rtl" font-size="21" font-weight="700" fill="#5c3f07">שולם</text></g></g>
    <g><path d="M284 188h44v-9h-44zM294 179h24l-6-14v-16q10-6 6-16h-24q-4 10 6 16v16z" fill="#8a5a34" stroke="#5d3a1f"/></g>`,
};

const magicOn = () => { try { return localStorage.getItem("workshop-magic") !== "off"; } catch { return true; } };

/** The figure for an order status, or "" for a status that has no drawing. */
export function workshop(status) {
  const scene = SCENES[status];
  if (!scene) return "";
  const on = magicOn();
  return `<figure class="workshop${on ? "" : " quiet"}" data-status="${status}">
    <svg viewBox="0 0 360 220" role="img" aria-label="${scene.alt}">${HALL}
      <g class="ws-magic">${[[34, 40], [96, 24], [262, 30], [326, 50], [120, 56]].map(([x, y], i) => candle(x, y, i)).join("")}</g>
      ${PARCHMENT}${PROPS[status]}
      <g class="ws-magic">${[[104, 82], [258, 98], [236, 78], [96, 180]].map(([x, y], i) => spark(x, y, i)).join("")}</g></svg>
    <figcaption><strong>${scene.caption}</strong>
      <button type="button" class="chip soft" data-magic aria-pressed="${on}"><span aria-hidden="true">✦</span> קסם</button></figcaption>
  </figure>`;
}

/** The switch that leaves the drawing and drops the candles, sparks and movement. */
export function bindWorkshop(root) {
  const button = root.querySelector(".workshop [data-magic]");
  button?.addEventListener("click", () => {
    const on = button.getAttribute("aria-pressed") !== "true";
    try { localStorage.setItem("workshop-magic", on ? "on" : "off"); } catch { /* private mode: this visit only */ }
    button.setAttribute("aria-pressed", String(on));
    button.closest(".workshop").classList.toggle("quiet", !on);
  });
}
