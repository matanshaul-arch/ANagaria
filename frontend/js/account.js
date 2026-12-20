import { he } from "./strings.he.js";
// Customer portal: saved designs, orders, carpenter revisions side by side, payment.
import { api, auth } from "./api.js";
import { authModal, elevationSVG, esc, footer, header, LABELS, materialNames, money, specRows, specTable, toast } from "./ui.js";

header("account");
footer();
const main = document.getElementById("main");
const orderId = new URLSearchParams(location.search).get("order");
let names = {};

const FLOW = [(he("account_js_0001")), (he("account_js_0002")), (he("account_js_0003")), (he("account_js_0004")), (he("account_js_0005"))];
const STAGE = { SUBMITTED: 1, REVISION_PENDING_CUSTOMER: 2, PAYMENT_PENDING: 3, PAID: 4 };

function statusBar(status) {
  const at = STAGE[status] ?? 0;
  return `<ol class="statusbar" style="list-style:none;padding:0" aria-label="${he("account_js_0006")}">${FLOW.map((s, i) =>
    `<li class="badge ${i < at ? "done" : i === at ? "on" : ""}" ${i === at ? 'aria-current="step"' : ""}>${s}</li>`).join('<li aria-hidden="true">←</li>')}</ol>`;
}

function changedCells(a, b) {
  const out = [];
  b.walls.forEach((w, wi) => w.cells.forEach((c, ci) => {
    if (JSON.stringify(c) !== JSON.stringify(a.walls[wi]?.cells[ci])) out.push([wi, ci]);
  }));
  return out;
}

function versionCard(title, part, { highlight = false, compareTo = null } = {}) {
  const rows = specRows(part.data, names);
  const before = compareTo ? new Map(specRows(compareTo, names)) : null;
  const changed = new Set(before ? rows.filter(([k, v]) => before.get(k) !== v).map(([k]) => k) : []);
  return `<article class="card ${highlight ? "feature" : ""}" style="flex:1;min-width:300px">
    <h2>${title} <span class="small">(${he("account_js_0007")}${part.version})</span></h2>
    <div class="thumb" style="margin-bottom:12px">${elevationSVG(part.data, { width: 300, mark: compareTo ? changedCells(compareTo, part.data) : [] })}</div>
    ${specTable(rows, changed)}
    <p style="margin-top:12px">${he("account_js_0008")}<strong class="price">${money(part.quote?.total, part.quote?.currency)}</strong></p></article>`;
}

function orderDetail(o) {
  const revised = o.current.version !== o.submitted.version;
  const diff = (o.current.quote?.total ?? 0) - (o.submitted.quote?.total ?? 0);
  let action = "";
  if (o.status === "SUBMITTED") action = `<p class="ok-note">${he("account_js_0009")}</p>`;
  if (o.status === "REVISION_PENDING_CUSTOMER") {
    action = `<div class="card"><p>${he("account_js_0010")}<strong class="price">${diff >= 0 ? "+" : "−"}${money(Math.abs(diff), o.current.quote.currency)}</strong></p>
      <button class="btn primary" data-accept>${he("account_js_0011")}</button>
      <p class="small" style="margin-top:8px">${he("account_js_0012")}</p></div>`;
  }
  if (o.status === "PAYMENT_PENDING" && o.payment) {
    action = o.payment.online === false
      ? `<div class="card"><h2>${he("account_js_0004")}</h2><p>${he("account_js_0013")}<strong class="price">${money(o.payment.amount, o.payment.currency)}</strong></p>
          <p>${he("payment_unavailable")}</p></div>`
      : o.payment.url
      ? `<div class="card"><h2>${he("account_js_0004")}</h2><p>${he("account_js_0013")}<strong class="price">${money(o.payment.amount, o.payment.currency)}</strong></p>
          <a class="btn primary" href="${esc(o.payment.url)}">${he("account_js_0014")}</a>
          <p class="small" style="margin-top:8px">${he("account_js_0015")}${o.payment.version} ${he("account_js_0016")}</p></div>`
      : `<div class="alert">${he("account_js_0017")}<button class="btn sm" data-retry>${he("account_js_0018")}</button></div>`;
  }
  if (o.status === "PAID") action = `<p class="ok-note"><strong>${he("account_js_0019")}</strong> ${he("account_js_0020")}</p>`;

  main.innerHTML = `<a class="small" href="account.html">→ ${he("account_js_0026")}</a>
    <h1>${he("account_js_0027")}${o.id}</h1>
    ${o.status === "REVISION_PENDING_CUSTOMER" ? `<p style="font-size:18px">${he("account_js_0021")}</p>` : ""}
    ${statusBar(o.status)}
    ${o.carpenter_note ? `<div class="card" style="margin:16px 0"><strong>${he("account_js_0022")}</strong><p style="margin:4px 0 0">${esc(o.carpenter_note)}</p></div>` : ""}
    <div style="display:flex;gap:20px;flex-wrap:wrap;margin:20px 0">
      ${revised ? versionCard((he("account_js_0023")), o.submitted) + versionCard((he("account_js_0024")), o.current, { highlight: true, compareTo: o.submitted.data })
                : versionCard((he("account_js_0025")), o.current)}</div>
    ${action}`;

  main.querySelector("[data-accept]")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const res = await api(`/orders/${o.id}/accept`, { method: "POST", body: { version: o.current.version, quote_id: o.current.quote.id } });
      toast((he("account_js_0028")));
      orderDetail(res);
    } catch (err) { toast(err.message); load(); }
  });
  main.querySelector("[data-retry]")?.addEventListener("click", async () => {
    try { const r = await api(`/orders/${o.id}/payment-link`, { method: "POST" }); location.href = r.url; } catch (err) { toast(err.message); }
  });
}

function overview(orders, designs) {
  const lockedIds = new Set(orders.map((o) => o.config_id));
  main.innerHTML = `<h1>${he("account_js_0033")}</h1>
    <section class="section"><h2>${he("account_js_0034")}</h2>${orders.length ? `<div class="grid3">${orders.map((o) => `
      <a class="card" href="account.html?order=${o.id}" style="color:inherit;text-decoration:none">
        <div class="thumb">${elevationSVG(o.current.data, { width: 200 })}</div>
        <h3 style="margin-top:10px">${he("account_js_0027")}${o.id}</h3><span class="badge ${o.status === "PAID" ? "done" : "on"}">${LABELS.status[o.status] || o.status}</span>
        <p class="price" style="margin-top:8px">${money(o.current.quote?.total, o.current.quote?.currency)}</p></a>`).join("")}</div>`
      : `<p class="muted">${he("account_js_0029")}</p>`}</section>
    <section class="section" style="margin-top:32px"><h2>${he("account_js_0035")}</h2>${designs.filter((d) => !lockedIds.has(d.id)).length ? `<div class="grid3">${designs.filter((d) => !lockedIds.has(d.id)).map((d) => `
      <a class="card" href="designer.html?id=${encodeURIComponent(d.id)}" style="color:inherit;text-decoration:none">
        <div class="thumb">${elevationSVG(d.data, { width: 200 })}</div>
        <h3 style="margin-top:10px">${LABELS.category[d.data.category]}</h3><span class="small">${he("account_js_0030")}${new Date(d.updated_at).toLocaleDateString("he-IL")}</span></a>`).join("")}</div>`
      : `<p class="muted">${he("account_js_0031")}<a href="designer.html?category=wardrobe">${he("account_js_0032")}</a></p>`}</section>`;
}

async function load() {
  if (!auth.token) {
    main.innerHTML = `<h1>${he("account_js_0033")}</h1><p>${he("account_js_0036")}</p><button class="btn primary" data-login>${he("account_js_0037")}</button>`;
    main.querySelector("[data-login]").onclick = async () => { if (await authModal("login")) location.reload(); };
    return;
  }
  try {
    names = await materialNames();
    if (orderId) orderDetail(await api(`/orders/${orderId}`));
    else overview(...(await Promise.all([api("/orders"), api("/configurations")])));
  } catch (err) {
    if (err.status === 401) return load();  // session expired: api() cleared it, show the login prompt
    main.innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div>`;
  }
}

load();
