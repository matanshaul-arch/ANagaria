// Carpenter / admin: order inbox and professional review, customers, catalog, materials, price list, dimension limits.
import { api, auth } from "./api.js";
import { setupNesting } from "./nesting.js";
import { inRange, orderDate } from "./order-dates.js";
import { codeForm, partView, stickersView } from "./parts-view.js";
import { authModal, elevationSVG, esc, footer, header, LABELS, materialNames, money, priceLines, specRows, specTable, toast } from "./ui.js";
import { HE } from "./strings.he.js";

header("admin");
footer();
const params = new URLSearchParams(location.search);
const view = document.getElementById("view");
const TABS = { orders: HE.account34, customers: HE.admin1, catalog: HE.admin2, materials: HE.admin3, pricing: HE.admin4, constraints: HE.admin5, accessibility: HE.admin6 };
let tab = params.get("tab") || "orders", names = {};

function tabs() {
  document.getElementById("tabs").innerHTML = Object.entries(TABS).map(([k, l]) =>
    `<a class="chip soft" style="display:inline-flex;align-items:center;text-decoration:none" href="admin.html?tab=${k}" ${k === tab ? 'aria-current="page"' : ""}>${l}</a>`).join("");
}

// ---------- orders ----------

async function orders() {
  const from = params.get("from") || "", to = params.get("to") || "";
  const all = await api("/admin/orders");
  const list = all.filter((o) => inRange(o.created_at, from, to));
  const dateForm = `<form method="get" action="admin.html" style="display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin-bottom:16px">
    <input type="hidden" name="tab" value="orders">
    <div class="field"><label for="from">${HE.admin7}</label><input id="from" type="date" name="from" value="${esc(from)}"></div>
    <div class="field"><label for="to">${HE.admin8}</label><input id="to" type="date" name="to" value="${esc(to)}"></div>
    <button class="btn primary" type="submit">${HE.admin9}</button><a class="btn" href="admin.html?tab=orders">${HE.admin10}</a></form>`;
  const columns = Object.entries(LABELS.status).map(([k, l]) => {
    const inCol = list.filter((o) => o.status === k);
    const cards = inCol.map((o) => `<a class="card" style="display:block;padding:12px;text-decoration:none;color:inherit" href="admin.html?order=${o.id}">
      <strong>${HE.account27} ${o.id}</strong><div>${esc(o.customer?.name)}</div>
      <div class="price">${money(o.current.quote?.total, o.current.quote?.currency)}</div>
      <div class="muted">${orderDate(o.created_at).toLocaleDateString("he-IL")}</div></a>`).join("");
    return `<div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:10px"><h3>${l} (${inCol.length})</h3>${cards || `<p class="muted">${HE.admin11}</p>`}</div>`;
  }).join("");
  view.innerHTML = `${dateForm}<div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">${columns}</div>`;
}

async function orderDetail(id) {
  const o = await api(`/admin/orders/${id}`);
  const editLink = `designer.html?id=${encodeURIComponent(o.config_id)}&order=${o.id}&step=4`;
  let actions = "";
  if (o.status === "SUBMITTED") {
    actions = `<div class="card"><h2>${HE.admin12}</h2>
      <div class="field"><label for="notes">${HE.admin13}</label><textarea id="notes" rows="3" maxlength="2000"></textarea></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" data-approve>${HE.admin14}</button>
      <a class="btn" href="${editLink}">${HE.admin15}</a></div></div>`;
  } else if (o.status !== "PAID") {
    actions = `<p><a class="btn" href="${editLink}">${HE.admin16}</a></p>`;
  } else {
    actions = `<p class="ok-note"><strong>${HE.admin17}</strong> ${HE.admin18} <button class="btn sm" onclick="print()">${HE.admin19}</button></p>`;
  }
  if (o.status === "PAYMENT_PENDING" || o.status === "PAID") {
    actions += `<p><a class="btn" href="admin.html?order=${o.id}&cutlist=1">${HE.admin20}</a></p>`;
  }
  view.innerHTML = `<a class="small" href="admin.html">→ ${HE.admin24}</a>
    <h2 style="font-size:28px;margin-top:8px">${HE.account27} ${o.id} · <span class="badge on">${LABELS.status[o.status] || esc(o.status)}</span></h2>
    <p>${esc(o.customer?.name)} · <span dir="ltr">${esc(o.customer?.email)}</span> · <span dir="ltr">${esc(o.customer?.phone)}</span></p>
    ${o.carpenter_note ? `<p class="small">${HE.admin21} ${esc(o.carpenter_note)}</p>` : ""}
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start;margin:16px 0">
      <div class="card" style="flex:1;min-width:320px"><h3>${HE.account7} ${o.current.version}${o.current.version !== o.submitted.version ? ` (${HE.admin22} ${o.submitted.version})` : ""}</h3>
        <div class="thumb">${elevationSVG(o.current.data, { width: 340 })}</div>${specTable(specRows(o.current.data, names))}</div>
      <div class="card" style="flex:1;min-width:280px"><h3>${HE.admin25}</h3>${priceLines(o.current.quote)}
        ${o.payment ? `<p class="small" style="margin-top:10px">${HE.admin23} ${esc(o.payment.status)} · ${money(o.payment.amount, o.payment.currency)} · ${HE.account7} ${o.payment.version}</p>` : ""}</div>
    </div>${actions}`;
  view.querySelector("[data-approve]")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      await api(`/admin/orders/${o.id}/review`, { method: "POST", body: { notes: view.querySelector("#notes").value } });
      toast(HE.admin26);
      orderDetail(id);
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
}

// ---------- cut list (task 13) ----------

async function cutlistView(id) {
  const back = `<a class="small no-print" href="admin.html?order=${encodeURIComponent(id)}">→ ${HE.admin27}</a>`;
  let r;
  try { r = await api(`/admin/orders/${encodeURIComponent(id)}/cutlist`); }
  catch (err) { view.innerHTML = `${back}<div class="alert" role="alert" style="margin-top:12px">${esc(err.message)}</div>`; return; }
  const title = `<h2 style="font-size:28px;margin-top:8px">${HE.admin28} ${r.order_id} · ${HE.account7} ${r.version}</h2>`;
  if (!r.available) {
    view.innerHTML = `${back}${title}<div class="alert" role="alert">${HE.admin29}
      (<span dir="ltr">${r.missing.map(esc).join(", ")}</span>). ${HE.admin30} <a href="admin.html?tab=constraints">${HE.admin5}</a>.</div>`;
    return;
  }
  const mat = (b) => esc(b.material_label || names[b.material] || b.material);
  const mm = (v) => `<span class="num">${v ?? "—"}</span>`;
  view.innerHTML = `${back}${title}
    <p class="small">${HE.admin31} ${r.constraints_version} · ${r.board_count} ${HE.admin32} ${(r.back_area_mm2 / 1e6).toFixed(2)} ${HE.admin33}</p>
    <p class="no-print"><button class="btn primary" data-print>${HE.admin34}</button>
      <a class="btn" href="admin.html?order=${encodeURIComponent(id)}&cutlist=1&stickers=1">${HE.admin35}</a></p>
    <table class="spec cut"><caption class="sr-only">${HE.admin36}</caption>
      <tr><th>${HE.admin37}</th><th>${HE.admin38}</th><th>${HE.admin39}</th><th>${HE.admin40}</th><th>${HE.admin41}</th><th>${HE.admin42}</th></tr>
      ${r.boards.map((b) => `<tr><td>${esc(b.label)}</td><td>${mat(b)}</td><td>${mm(b.thickness)}</td><td>${mm(b.length)}</td>
        <td>${mm(b.width)}</td><td><strong>${b.qty}</strong></td></tr>`).join("")}
    </table>
    <h3 style="margin-top:24px">${HE.admin43}</h3>
    <table class="spec cut"><caption class="sr-only">${HE.admin43}</caption>
      <tr><th>${HE.admin44}</th><th>${HE.admin40}</th><th>${HE.admin42}</th></tr>
      ${r.hardware.map((h) => `<tr><td>${esc(h.label)}</td><td>${mm(h.length)}</td><td><strong>${h.qty}</strong></td></tr>`).join("")}
    </table>
    <ul class="small" style="margin-top:16px">${r.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
    <div id="nesting"></div>
    <div id="by-code" class="no-print"></div>`;
  setupNesting(view.querySelector("#nesting"), r.order_id,
    { ...names, ...Object.fromEntries(r.boards.map((b) => [b.material, b.material_label || names[b.material]])) });
  view.querySelector("[data-print]").addEventListener("click", () => print());
  codeForm(view.querySelector("#by-code"), r);
}

// ---------- customers / catalog / materials ----------

async function customers() {
  const list = await api("/admin/customers");
  view.innerHTML = list.length ? `<table class="spec"><tr><th>${HE.admin45}</th><th>${HE.admin46}</th><th>${HE.admin47}</th><th>${HE.account34}</th><th>${HE.admin48}</th></tr>
    ${list.map((c) => `<tr><td>${esc(c.name)}</td><td dir="ltr">${esc(c.email)}</td><td dir="ltr">${esc(c.phone)}</td><td>${c.orders}</td>
      <td>${new Date(c.created_at).toLocaleDateString("he-IL")}</td></tr>`).join("")}</table>` : `<p class="muted">${HE.admin49}</p>`;
}

async function catalog() {
  const list = await api("/admin/catalog/models");
  view.innerHTML = `<p><a class="btn primary" href="designer.html?category=wardrobe&step=4">${HE.admin54} "${HE.admin55}"</a></p>
    <table class="spec"><tr><th>${HE.admin56}</th><th>${HE.admin45}</th><th>${HE.admin50}</th><th>${HE.admin52}</th><th></th></tr>
    ${list.map((m) => `<tr data-id="${m.id}"><td><div class="thumb" style="width:110px">${elevationSVG(m.template, { width: 90 })}</div></td>
      <td><div class="field" style="margin:0"><label class="sr-only" for="t${m.id}">${HE.admin45}</label><input id="t${m.id}" name="title" value="${esc(m.title)}"></div></td>
      <td><div class="field" style="margin:0"><label class="sr-only" for="p${m.id}">${HE.admin50}</label><input id="p${m.id}" name="price" type="number" min="0" dir="ltr"
        value="${m.fixed_price ?? ""}" placeholder="${HE.admin51}"></div></td>
      <td><label class="switch"><input type="checkbox" name="active" ${m.active ? "checked" : ""}><span class="sr-only">${HE.admin52}</span></label></td>
      <td><button class="btn sm" data-save>${HE.admin53}</button></td></tr>`).join("")}</table>`;
  view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), price = tr.querySelector('[name="price"]').value;
    try {
      await api(`/admin/catalog/models/${tr.dataset.id}`, { method: "PATCH", body: { title: tr.querySelector('[name="title"]').value,
        active: tr.querySelector('[name="active"]').checked, ...(price === "" ? { clear_fixed_price: true } : { fixed_price: Number(price) }) } });
      toast(HE.admin57);
    } catch (err) { toast(err.message); }
  }));
}

async function materials() {
  const list = await api("/admin/materials");
  const row = (m, isNew = false) => `<tr><td><input aria-label="${HE.admin59}" name="code" dir="ltr" value="${esc(m.code)}" ${isNew ? "" : "readonly"} style="width:100px"></td>
    <td><input aria-label="${HE.admin45}" name="name" value="${esc(m.name)}"></td>
    <td><input aria-label="${HE.admin60}" type="color" name="color" value="${esc(m.color)}"></td><td><input aria-label="${HE.admin61}" type="color" name="edge" value="${esc(m.edge)}"></td>
    <td><input aria-label="${HE.admin62}" type="number" name="sort" value="${m.sort}" style="width:70px"></td>
    <td><input aria-label="${HE.admin52}" type="checkbox" name="active" ${m.active ? "checked" : ""}></td><td><button class="btn sm" data-save>${isNew ? HE.admin58 : HE.admin53}</button></td></tr>`;
  view.innerHTML = `<p class="small">${HE.admin63}</p>
    <table class="spec"><tr><th>${HE.admin59}</th><th>${HE.admin45}</th><th>${HE.admin60}</th><th>${HE.admin64}</th><th>${HE.admin62}</th><th>${HE.admin52}</th><th></th></tr>
    ${list.map((m) => row(m)).join("")}${row({ code: "", name: "", color: "#cccccc", edge: "#999999", sort: 10, active: true }, true)}</table>`;
  view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), v = (n) => tr.querySelector(`[name="${n}"]`);
    const body = { code: v("code").value.trim(), name: v("name").value, color: v("color").value, edge: v("edge").value,
                   sort: Number(v("sort").value), active: v("active").checked };
    try { await api(`/admin/materials/${encodeURIComponent(body.code)}`, { method: "PUT", body }); toast(HE.admin57); materials(); }
    catch (err) { toast(err.message); }
  }));
}

// ---------- versioned rules (generic form over the JSON document) ----------

function fields(obj, path = []) {
  return Object.entries(obj).map(([k, v]) => {
    const p = [...path, k], id = p.join(".");
    if (Array.isArray(v)) {
      return `<div class="field"><span style="font-weight:500">${esc(id)}</span><div style="display:flex;gap:8px">
        ${v.map((x, i) => `<input aria-label="${esc(id)} ${i ? HE.admin65 : HE.admin66}" type="number" data-path="${esc(id)}" data-index="${i}" value="${x}" dir="ltr">`).join("")}</div></div>`;
    }
    if (v && typeof v === "object") return `<fieldset class="card" style="margin-bottom:14px"><legend>${esc(id)}</legend>${fields(v, p)}</fieldset>`;
    if (typeof v === "boolean") return `<label class="switch"><input type="checkbox" data-path="${esc(id)}" ${v ? "checked" : ""}> ${esc(id)}</label>`;
    return `<div class="field"><label for="f-${esc(id)}">${esc(id)}</label><input id="f-${esc(id)}" data-path="${esc(id)}" dir="ltr"
      ${typeof v === "number" ? 'type="number"' : ""} value="${esc(v)}"></div>`;
  }).join("");
}

function collect(original) {
  const out = structuredClone(original);
  view.querySelectorAll("[data-path]").forEach((el) => {
    const keys = el.dataset.path.split("."), last = keys.pop();
    const parent = keys.reduce((o, k) => o[k], out);
    if (el.dataset.index != null) parent[last][Number(el.dataset.index)] = Number(el.value);
    else if (el.type === "checkbox") parent[last] = el.checked;
    else parent[last] = el.type === "number" ? Number(el.value) : el.value;
  });
  return out;
}

async function rules(kind) {
  const r = await api(`/admin/rules/${kind}`);
  const added = Object.keys(r.missing_defaults || {});
  const data = { ...r.data, ...r.missing_defaults };
  const note = kind === "pricing" ? HE.admin67
                                   : HE.admin68;
  view.innerHTML = `<p>${HE.admin71} <strong>${r.version}</strong> · ${new Date(r.created_at).toLocaleString("he-IL")}</p>
    <p class="small">${note} ${HE.admin72}</p>
    ${added.length ? `<div class="alert" role="status" style="margin-bottom:14px">${HE.admin69}
      <span dir="ltr">${added.map(esc).join(", ")}</span>. ${HE.admin70}</div>` : ""}
    <form>${fields(data)}<button class="btn primary">${HE.admin73}</button></form>`;
  view.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const res = await api(`/admin/rules/${kind}`, { method: "PUT", body: collect(data) }); toast(`${HE.admin74} ${res.version}`); rules(kind); }
    catch (err) { toast(err.message); }
  });
}

// ---------- accessibility requests (statement contact form) ----------

async function accessibility() {
  const list = await api("/admin/accessibility");
  const today = new Date();
  const row = (r) => {
    const due = new Date(r.due_at), late = r.status === "open" && due < today;
    return `<tr><td>${new Date(r.created_at).toLocaleDateString("he-IL")}</td>
      <td>${esc(r.name)}<br><span dir="ltr" class="small">${esc(r.email || r.phone)}</span></td>
      <td>${r.page ? `<span class="small">${esc(r.page)}</span><br>` : ""}${esc(r.message)}</td>
      <td>${late ? `<strong style="color:var(--bad)">${HE.admin75} ${due.toLocaleDateString("he-IL")}</strong>` : due.toLocaleDateString("he-IL")}</td>
      <td><span class="badge ${r.status === "handled" ? "done" : "on"}">${r.status === "handled" ? HE.admin76 : HE.admin77}</span></td>
      <td><button class="btn sm" data-req="${r.id}" data-to="${r.status === "handled" ? "open" : "handled"}">${r.status === "handled" ? HE.admin78 : HE.admin79}</button></td></tr>`;
  };
  view.innerHTML = `<p class="small">${HE.admin87}</p>
    ${list.length ? `<table class="spec"><caption class="sr-only">${HE.admin6}</caption>
      <tr><th scope="col">${HE.admin80}</th><th scope="col">${HE.admin81}</th><th scope="col">${HE.admin82}</th><th scope="col">${HE.admin83}</th><th scope="col">${HE.admin84}</th><th scope="col"><span class="sr-only">${HE.admin85}</span></th></tr>
      ${list.map(row).join("")}</table>` : `<p class="muted">${HE.admin86}</p>`}`;
  view.querySelectorAll("[data-req]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api(`/admin/accessibility/${b.dataset.req}`, { method: "PATCH", body: { status: b.dataset.to } });
      toast(b.dataset.to === "handled" ? HE.admin88 : HE.admin89);
      await accessibility();
      view.querySelector(`[data-req="${b.dataset.req}"]`)?.focus();
    } catch (err) { toast(err.message); }
  }));
}

// ---------- boot ----------

async function boot() {
  if (auth.user?.role !== "admin") {
    view.innerHTML = `<p>${HE.admin90}</p><button class="btn primary" data-login>${HE.account37}</button>`;
    view.querySelector("[data-login]").onclick = async () => { if (await authModal("login")) location.reload(); };
    return;
  }
  tabs();
  names = await materialNames();
  try {
    if (params.get("order") && params.get("part")) return await partView(view, params);
    if (params.get("order") && params.get("stickers")) return await stickersView(view, params.get("order"));
    if (params.get("order") && params.get("cutlist")) return await cutlistView(params.get("order"));
    if (params.get("order")) return await orderDetail(params.get("order"));
    await { orders, customers, catalog, materials, pricing: () => rules("pricing"), constraints: () => rules("constraints"), accessibility }[tab]?.();
  } catch (err) {
    view.innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div>`;
  }
}

boot();
