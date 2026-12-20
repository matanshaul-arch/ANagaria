import { he } from "./strings.he.js";
// Shared UI: escaping, formatting, header/footer, modal, auth modal, front-elevation drawing and spec rows.
import { api, auth } from "./api.js";
import { announce, mountA11y } from "./a11y.js";

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Keeps "W × H × D" in reading order inside RTL text.
export const ltr = (text) => `\u2066${text}\u2069`;
export const cm = (mm) => `${+(mm / 10).toFixed(1)}`;
export const money = (n, cur = "ILS") => (n == null ? "—" : `${cur === "ILS" ? "₪" : cur + " "}${Number(n).toLocaleString("he-IL")}`);

export const LABELS = {
  category: { wardrobe: (he("panel_js_0293")), walkin: (he("panel_js_0294")) },
  doors: { hinged: (he("ui_js_0348")), sliding: (he("designer_js_0185")), none: (he("ui_js_0349")) },
  handle: { bar: (he("ui_js_0350")), knob: (he("ui_js_0351")), push: (he("ui_js_0352")) },
  kind: { hang: (he("ui_js_0353")), shelves: (he("admin_js_0056")), drawers: (he("panel_js_0307")), combo: (he("ui_js_0354")) },
  template: { mixed: (he("ui_js_0355")), hang: (he("ui_js_0356")), shelves: (he("admin_js_0056")), drawers: (he("panel_js_0307")) },
  status: {
    SUBMITTED: (he("account_js_0002")), REVISION_PENDING_CUSTOMER: (he("account_js_0003")), PAYMENT_PENDING: (he("ui_js_0357")), PAID: (he("ui_js_0358")),
  },
};

export const LOGO = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
  <rect x="4" y="3" width="20" height="22" rx="1.5"/><line x1="14" y1="3" x2="14" y2="25"/>
  <line x1="11" y1="12" x2="11" y2="16" stroke="var(--oak)"/><line x1="17" y1="12" x2="17" y2="16" stroke="var(--oak)"/></svg>`;

export function toast(message, ms = 10000) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast";
  const text = document.createElement("span");
  text.textContent = message;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", he("a11y_close_toast"));
  close.onclick = () => el.remove();
  el.append(text, close);
  // The message stays while the pointer or the keyboard is on it.
  let timer;
  const stop = () => clearTimeout(timer);
  const start = () => {
    stop();
    // Checked after the pointer or focus has finished moving.
    timer = setTimeout(() => { if (!el.matches(":hover, :focus-within")) el.remove(); }, ms);
  };
  el.addEventListener("mouseenter", stop);
  el.addEventListener("mouseleave", start);
  el.addEventListener("focusin", stop);
  el.addEventListener("focusout", start);
  document.body.append(el);
  announce(message);
  start();
}

export function header(active) {
  const user = auth.user;
  const link = (href, key, text) => `<a href="${href}" ${active === key ? 'aria-current="page"' : ""}>${text}</a>`;
  const el = document.createElement("header");
  el.className = "site-head";
  el.innerHTML = `<div class="wrap">
    <a class="logo" href="index.html">${LOGO}<span>${he("ui_js_0363")}</span></a>
    <nav aria-label="${he("ui_js_0364")}">${link("catalog.html", "catalog", (he("admin_js_0039")))}${link("designer.html?category=wardrobe", "design", (he("ui_js_0359")))}
      ${link("index.html#how", "how", (he("ui_js_0360")))}${link("account.html", "account", (he("account_js_0033")))}
      ${user?.role === "admin" ? link("admin.html", "admin", (he("ui_js_0361"))) : ""}</nav>
    ${user ? `<span class="small">${esc(user.name)}</span><button class="btn sm" data-logout>${he("ui_js_0362")}</button>`
           : `<button class="btn sm" data-login>${he("account_js_0037")}</button>`}</div>`;
  el.querySelector("[data-logout]")?.addEventListener("click", () => { auth.clear(); location.reload(); });
  el.querySelector("[data-login]")?.addEventListener("click", async () => { if (await authModal("login")) location.reload(); });
  document.body.prepend(el);
  mountA11y();
}

export function footer() {
  const el = document.createElement("footer");
  el.className = "site-foot";
  el.innerHTML = `<div class="wrap">${he("ui_js_0365")}· [${he("ui_js_0366")}] · ${he("ui_js_0367")}<br><a href="accessibility.html">${he("a11y_statement")}</a> · <a href="sitemap.html">${he("a11y_sitemap")}</a></div>`;
  document.body.append(el);
}

/** Opens a dialog. build(el, close) wires it; resolves with the value passed to close(). */
export function modal(html, build) {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "modal-back";
    back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    const opener = document.activeElement;
    // Everything behind the dialog leaves the tab order and the accessibility tree.
    const behind = [...document.body.children].filter((node) => !node.inert && node.id !== "a11y-live");
    const close = (value) => { back.remove(); behind.forEach((node) => { node.inert = false; }); opener?.focus?.(); resolve(value); };
    back.addEventListener("click", (e) => { if (e.target === back) close(null); });
    back.addEventListener("keydown", (e) => { if (e.key === "Escape") close(null); });
    document.body.append(back);
    behind.forEach((node) => { node.inert = true; });
    const heading = back.querySelector("h2");
    if (heading) {
      heading.id ||= "modal-title";
      back.querySelector(".modal").setAttribute("aria-labelledby", heading.id);
    }
    build?.(back.querySelector(".modal"), close);
    back.querySelector("input, textarea, button")?.focus();
  });
}

/** Registration or login. reason: "save" | "submit" | "login". Resolves with the user or null. */
export function authModal(reason) {
  const title = { save: (he("ui_js_0368")), submit: (he("ui_js_0369")), login: (he("account_js_0037")) }[reason];
  return modal(`<h2 id="auth-title">${title}</h2>
    <p class="small">${reason === "login" ? (he("ui_js_0370")) : (he("ui_js_0371"))}</p>
    <div class="seg" style="margin-bottom:16px"><button type="button" data-mode="register" aria-pressed="${reason !== "login"}">${he("ui_js_0372")}</button>
      <button type="button" data-mode="login" aria-pressed="${reason === "login"}">${he("ui_js_0373")}</button></div>
    <form novalidate>
      <div class="field" data-reg><label for="a-name">${he("admin_js_0097")}</label><input id="a-name" name="name" autocomplete="name" required minlength="2"></div>
      <div class="field"><label for="a-email">${he("admin_js_0098")}</label><input id="a-email" name="email" type="email" dir="ltr" autocomplete="email" required></div>
      <div class="field" data-reg><label for="a-phone">${he("admin_js_0099")}</label><input id="a-phone" name="phone" type="tel" dir="ltr" autocomplete="tel" required></div>
      <div class="field"><label for="a-pass">${he("ui_js_0374")}</label><input id="a-pass" name="password" type="password" dir="ltr" autocomplete="current-password" required minlength="8">
        <span class="help" data-reg>${he("ui_js_0375")}</span></div>
      <p class="alert" role="alert" hidden></p>
      <div style="display:flex;gap:10px"><button class="btn primary" type="submit">${title}</button><button class="btn" type="button" data-cancel>${he("designer_js_0192")}</button></div>
    </form>`, (el, close) => {
    let mode = reason === "login" ? "login" : "register";
    const sync = () => {
      el.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
      el.querySelectorAll("[data-reg]").forEach((n) => { n.hidden = mode === "login"; });
    };
    el.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => { mode = b.dataset.mode; sync(); }));
    el.querySelector("[data-cancel]").addEventListener("click", () => close(null));
    el.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const errBox = el.querySelector(".alert");
      try {
        const body = mode === "login" ? { email: f.email, password: f.password } : f;
        const res = await api(`/auth/${mode}`, { method: "POST", body });
        auth.set(res.token, res.user);
        close(res.user);
      } catch (err) {
        errBox.hidden = false;
        errBox.textContent = err.body?.fields?.length ? (he("ui_js_0376")) : err.message;
      }
    });
    sync();
  });
}

/** Front elevation of a configuration as SVG. Walk-in walls are drawn unfolded side by side. */
export function elevationSVG(data, { width = 260, mark = [] } = {}) {
  const gap = 120, H = data.height;
  const total = data.walls.reduce((s, w) => s + w.width, 0) + gap * (data.walls.length - 1);
  const pad = 40;
  let x = 0, body = "";
  data.walls.forEach((w, wi) => {
    const cw = w.width / w.cells.length;
    body += `<rect x="${x}" y="0" width="${w.width}" height="${H}" fill="var(--sf)" stroke="var(--ink)" stroke-width="18"/>`;
    w.cells.forEach((c, ci) => {
      const cx = x + ci * cw, changed = mark.some((m) => m[0] === wi && m[1] === ci);
      if (changed) body += `<rect x="${cx + 18}" y="18" width="${cw - 36}" height="${H - 36}" fill="var(--grs)"/>`;
      if (ci) body += `<line x1="${cx}" y1="0" x2="${cx}" y2="${H}" stroke="var(--ink)" stroke-width="14"/>`;
      let y = H - 18;
      for (let d = 0; d < c.drawers; d++) {
        y -= 200;
        body += `<rect x="${cx + 30}" y="${y + 12}" width="${cw - 60}" height="176" fill="none" stroke="var(--mut)" stroke-width="10"/>`;
      }
      const rail = c.kind === "hang" || c.kind === "combo";
      const top = rail ? 1000 : 18;
      if (rail) body += `<line x1="${cx + 40}" y1="90" x2="${cx + cw - 40}" y2="90" stroke="var(--oak)" stroke-width="22"/>`;
      for (let s = 1; s <= c.shelves; s++) {
        const sy = top + ((y - top) * s) / (c.shelves + 1);
        body += `<line x1="${cx}" y1="${sy}" x2="${cx + cw}" y2="${sy}" stroke="var(--ink)" stroke-width="12"/>`;
      }
      if (changed) body += `<text x="${cx + cw / 2}" y="${H / 2}" font-size="120" text-anchor="middle" fill="var(--grt)">${he("catalog_js_0156")}</text>`;
    });
    x += w.width + gap;
  });
  const vb = `${-pad} ${-pad} ${total + 2 * pad} ${H + 2 * pad}`;
  const label = `${LABELS.category[data.category]} ${data.walls.map((w) => cm(w.width)).join("+")}×${cm(H)} ${he("designer_js_0256")}`;
  return `<svg viewBox="${vb}" width="${width}" role="img" aria-label="${esc(label)}">${body}</svg>`;
}

/** Specification rows [label, value] for tables and diffs. materials: code → name. */
export function specRows(data, materials = {}) {
  const rows = [
    [(he("catalog_js_0128")), LABELS.category[data.category]],
    [(he("ui_js_0377")), `${ltr(`${data.walls.map((w) => cm(w.width)).join(" + ")} × ${cm(data.height)} × ${cm(data.depth)}`)} ${he("designer_js_0256")}`],
    [(he("admin_js_0075")), materials[data.material] || data.material],
    [(he("admin_js_0058")), LABELS.doors[data.doors] + (data.mirror && data.doors !== "none" ? (he("ui_js_0378")) : "")],
  ];
  if (data.doors !== "none") rows.push([(he("panel_js_0315")), LABELS.handle[data.handle]]);
  data.walls.forEach((w, wi) => w.cells.forEach((c, ci) => {
    const where = data.walls.length > 1 ? `${he("designer_js_0240")}${wi + 1}, ${he("designer_js_0200")}${ci + 1}` : `${he("designer_js_0200")}${ci + 1}`;
    rows.push([where, `${LABELS.kind[c.kind]} · ${c.shelves} ${he("ui_js_0379")}· ${c.drawers} ${he("panel_js_0307")}`]);
  }));
  return rows;
}

export function specTable(rows, changed = new Set()) {
  return `<table class="spec">${rows.map(([k, v]) => `<tr class="${changed.has(k) ? "changed" : ""}"><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
}

export function priceLines(quote) {
  if (!quote) return "";
  return `<table class="spec">${quote.lines.map((l) => `<tr><th scope="row">${esc(l.label)}</th><td class="price">${money(l.amount, quote.currency)}</td></tr>`).join("")}
    <tr><th scope="row">${he("ui_js_0380")}</th><td class="price"><strong>${money(quote.total, quote.currency)}</strong></td></tr></table>`;
}

export async function materialNames() {
  try {
    const opts = await api("/catalog/options");
    return Object.fromEntries(opts.materials.map((m) => [m.code, m.name]));
  } catch { return {}; }
}
