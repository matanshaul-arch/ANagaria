import { he } from "./strings.he.js";
// Carpenter / admin: order inbox and professional review, customers, catalog, materials, price list, dimension limits.
import { api, auth } from "./api.js";
import { orderColumns, orderDate } from "./order-board.mjs";
import { setupNesting } from "./nesting.js";
import { crmView } from "./crm.js";
import { authModal, elevationSVG, esc, footer, header, LABELS, materialNames, money, priceLines, specRows, specTable, toast } from "./ui.js";

header("admin");
footer();
const params = new URLSearchParams(location.search);
const view = document.getElementById("view");
const TABS = { orders: (he("account_js_0034")), customers: (he("admin_js_0038")), crm: he("crm_tab"), catalog: (he("admin_js_0039")), materials: (he("admin_js_0040")), pricing: (he("admin_js_0041")), constraints: (he("admin_js_0042")) };
let tab = params.get("tab") || "orders", names = {};

function tabs() {
  document.getElementById("tabs").innerHTML = Object.entries(TABS).map(([k, l]) =>
    `<a class="chip soft" style="display:inline-flex;align-items:center;text-decoration:none" href="admin.html?tab=${k}" aria-pressed="${k === tab}" ${k === tab ? 'aria-current="page"' : ""}>${l}</a>`).join("");
}

// ---------- orders ----------

async function orders() {
  const list = await api("/admin/orders");
  const from = params.get("from") || "", to = params.get("to") || "";
  view.innerHTML = `<h2>${he("admin_js_0043")}</h2>
    <form class="board-filter" id="board-filter">
      <label>${he("admin_js_0044")}<input type="date" name="from" value="${esc(from)}"></label>
      <label>${he("admin_js_0045")}<input type="date" name="to" value="${esc(to)}"></label>
      <button class="btn primary">${he("admin_js_0046")}</button><button class="btn" type="button" data-reset>${he("admin_js_0047")}</button>
    </form><p class="small" data-board-summary role="status"></p><div class="order-board"></div>`;
  const form = view.querySelector("#board-filter"), board = view.querySelector(".order-board");
  function render() {
    const start = form.elements.from.value, end = form.elements.to.value;
    form.elements.to.setCustomValidity(start && end && start > end ? (he("admin_js_0048")) : "");
    if (!form.reportValidity()) return;
    const columns = orderColumns(list, start, end);
    const count = columns.reduce((n, c) => n + c.items.length, 0);
    view.querySelector("[data-board-summary]").textContent = `${he("admin_js_0049")}${count} ${he("account_js_0034")}`;
    board.innerHTML = columns.map(({ status, items }) => `<section class="board-column">
      <h3>${esc(LABELS.status[status] || status)} <span class="board-count">${items.length}</span></h3>
      ${items.length ? items.map(o => `<article class="board-card">
        <a href="admin.html?order=${encodeURIComponent(o.id)}">${he("account_js_0027")}${esc(o.id)}</a>
        <p>${esc(o.customer?.name || (he("admin_js_0050")))}</p>
        <p class="price">${money(o.current.quote?.total, o.current.quote?.currency)}</p>
        <p class="small">${orderDate(o.created_at)?.toLocaleDateString("he-IL") || "—"}</p>
      </article>`).join("") : ("<p class=\"muted\">"+he("admin_js_0051")+"</p>")}</section>`).join("");
    const url = new URL(location.href);
    for (const [key, value] of [["from", start], ["to", end]]) {
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    }
    history.replaceState(null, "", url);
  }
  form.onsubmit = e => { e.preventDefault(); render(); };
  form.oninput = () => form.elements.to.setCustomValidity("");
  view.querySelector("[data-reset]").onclick = () => { form.reset(); form.elements.from.value = ""; form.elements.to.value = ""; render(); };
  render();
}

const CUT_PARTS = { side: (he("admin_js_0052")), top_bottom: (he("admin_js_0053")), back: (he("admin_js_0054")),
  partition: (he("admin_js_0055")), shelf: (he("admin_js_0056")), drawer_front: (he("admin_js_0057")), door: (he("admin_js_0058")), mirror_door: (he("admin_js_0059")) };
const squareMetres = mm2 => (mm2 / 1_000_000).toFixed(3);

async function showCutList(orderId, container) {
  container.innerHTML = ("<p>"+he("admin_js_0060")+"…</p>");
  try {
    const list = await api(`/admin/orders/${orderId}/cut-list`);
    container.innerHTML = `<section class="card cut-list" id="cut-list-print">
      <h2>${he("admin_js_0067")}· ${he("account_js_0027")}${list.order_id} · ${he("account_js_0007")}${list.version}</h2>
      <p>${he("admin_js_0068")}${list.panel_mm} ${he("admin_js_0069")}</p>
      <div class="cut-table-wrap"><table class="spec"><thead><tr><th scope="col">${he("admin_js_0070")}</th><th scope="col">${he("admin_js_0071")}</th><th scope="col">${he("admin_js_0072")}</th><th scope="col">${he("admin_js_0073")}</th><th scope="col">${he("admin_js_0074")}</th><th scope="col">${he("admin_js_0075")}</th><th scope="col">${he("admin_js_0076")}</th></tr></thead>
      <tbody>${list.rows.map(r => `<tr><td>${esc(CUT_PARTS[r.part] || r.part)}</td><td>${r.length_mm}</td>
        <td>${r.width_mm}</td><td>${r.thickness_mm}</td><td>${r.quantity}</td>
        <td>${esc(r.material === "backing" ? (he("admin_js_0061")) : names[r.material] || r.material)}</td>
        <td>${squareMetres(r.area_mm2)}</td></tr>`).join("")}</tbody></table></div>
      <p><strong>${he("admin_js_0077")}${squareMetres(list.total_area_mm2)} ${he("admin_js_0078")}</strong></p>
      <p>${list.pricing_mode === "fixed" ? (he("admin_js_0062")) : (he("admin_js_0063"))} ${squareMetres(list.pricing_front_area_mm2)} ${he("admin_js_0078")}</p>
      <p class="cut-warning">${list.areas_match ? (he("admin_js_0064")) :
        `${he("admin_js_0065")}${squareMetres(list.difference_mm2)} ${he("admin_js_0066")}`}</p>
      <p class="small">${he("admin_js_0079")}${list.constraints_version} ${he("admin_js_0080")}</p>
      <button class="btn primary" type="button" data-print-cut>${he("admin_js_0081")}PDF</button></section>`;
    setupNesting(container, orderId, names, CUT_PARTS);
    container.querySelector("[data-print-cut]").onclick = () => {
      document.body.classList.add("printing-cut-list");
      try { window.print(); } finally { document.body.classList.remove("printing-cut-list"); }
    };
  } catch (err) {
    container.innerHTML = `<p class="alert" role="alert">${esc(err.message)}</p>`;
  }
}

async function orderDetail(id) {
  const o = await api(`/admin/orders/${id}`);
  const editLink = `designer.html?id=${encodeURIComponent(o.config_id)}&order=${o.id}&step=4`;
  let actions = "";
  if (o.status === "SUBMITTED") {
    actions = `<div class="card"><h2>${he("admin_js_0082")}</h2>
      <div class="field"><label for="notes">${he("admin_js_0083")}</label><textarea id="notes" rows="3" maxlength="2000"></textarea></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" data-approve>${he("admin_js_0084")}</button>
      <a class="btn" href="${editLink}">${he("admin_js_0085")}</a></div></div>`;
  } else if (o.status !== "PAID") {
    actions = `<p><a class="btn" href="${editLink}">${he("admin_js_0086")}</a></p>`;
  } else {
    actions = `<p class="ok-note"><strong>${he("admin_js_0087")}</strong> ${he("admin_js_0088")}<button class="btn sm" onclick="print()">${he("admin_js_0089")}</button></p>`;
  }
  view.innerHTML = `<a class="small" href="admin.html">→ ${he("admin_js_0094")}</a>
    <h2 style="font-size:28px;margin-top:8px">${he("account_js_0027")}${o.id} · <span class="badge on">${LABELS.status[o.status] || esc(o.status)}</span></h2>
    <p>${esc(o.customer?.name)} · <span dir="ltr">${esc(o.customer?.email)}</span> · <span dir="ltr">${esc(o.customer?.phone)}</span></p>
    ${o.carpenter_note ? `<p class="small">${he("admin_js_0090")}${esc(o.carpenter_note)}</p>` : ""}
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start;margin:16px 0">
      <div class="card" style="flex:1;min-width:320px"><h3>${he("account_js_0007")}${o.current.version}${o.current.version !== o.submitted.version ? ` (${he("admin_js_0091")}${o.submitted.version})` : ""}</h3>
        <div class="thumb">${elevationSVG(o.current.data, { width: 340 })}</div>${specTable(specRows(o.current.data, names))}</div>
      <div class="card" style="flex:1;min-width:280px"><h3>${he("admin_js_0095")}</h3>${priceLines(o.current.quote)}
        ${o.payment ? `<p class="small" style="margin-top:10px">${he("admin_js_0092")}${esc(o.payment.status)} · ${money(o.payment.amount, o.payment.currency)} · ${he("account_js_0007")}${o.payment.version}</p>` : ""}</div>
    </div>${actions}
    ${["PAYMENT_PENDING", "PAID"].includes(o.status) ? `<div style="margin-top:16px"><button class="btn" type="button" data-cut-list>${he("admin_js_0093")}</button><div id="cut-list-result"></div></div>` : ""}`;
  view.querySelector("[data-cut-list]")?.addEventListener("click", () => showCutList(o.id, view.querySelector("#cut-list-result")));
  view.querySelector("[data-approve]")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      await api(`/admin/orders/${o.id}/review`, { method: "POST", body: { notes: view.querySelector("#notes").value } });
      toast((he("admin_js_0096")));
      orderDetail(id);
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
}

// ---------- customers / catalog / materials ----------

async function customers() {
  const list = await api("/admin/customers");
  view.innerHTML = list.length ? `<table class="spec"><tr><th scope="col">${he("admin_js_0097")}</th><th scope="col">${he("admin_js_0098")}</th><th scope="col">${he("admin_js_0099")}</th><th scope="col">${he("account_js_0034")}</th><th scope="col">${he("admin_js_0100")}</th></tr>
    ${list.map((c) => `<tr><td>${esc(c.name)}</td><td dir="ltr">${esc(c.email)}</td><td dir="ltr">${esc(c.phone)}</td><td>${c.orders}</td>
      <td>${new Date(c.created_at).toLocaleDateString("he-IL")}</td></tr>`).join("")}</table>` : `<p class="muted">${he("admin_js_0101")}</p>`;
}

async function catalog() {
  const list = await api("/admin/catalog/models");
  view.innerHTML = `<p><a class="btn primary" href="designer.html?category=wardrobe&step=4">${he("admin_js_0106")}"${he("admin_js_0107")}"</a></p>
    <table class="spec"><tr><th scope="col">${he("admin_js_0108")}</th><th scope="col">${he("admin_js_0097")}</th><th scope="col">${he("admin_js_0102")}</th><th scope="col">${he("admin_js_0104")}</th><th scope="col"><span class="sr-only">${he("a11y_actions")}</span></th></tr>
    ${list.map((m) => `<tr data-id="${m.id}"><td><div class="thumb" style="width:110px">${elevationSVG(m.template, { width: 90 })}</div></td>
      <td><div class="field" style="margin:0"><label class="sr-only" for="t${m.id}">${he("admin_js_0097")}</label><input id="t${m.id}" name="title" value="${esc(m.title)}"></div></td>
      <td><div class="field" style="margin:0"><label class="sr-only" for="p${m.id}">${he("admin_js_0102")}</label><input id="p${m.id}" name="price" type="number" min="1" dir="ltr"
        value="${m.fixed_price ?? ""}" placeholder="${he("admin_js_0103")}"></div></td>
      <td><label class="switch"><input type="checkbox" name="active" ${m.active ? "checked" : ""}><span class="sr-only">${he("admin_js_0104")}</span></label></td>
      <td><button class="btn sm" data-save>${he("admin_js_0105")}</button></td></tr>`).join("")}</table>`;
  view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), price = tr.querySelector('[name="price"]').value;
    try {
      await api(`/admin/catalog/models/${tr.dataset.id}`, { method: "PATCH", body: { title: tr.querySelector('[name="title"]').value,
        active: tr.querySelector('[name="active"]').checked, ...(price === "" ? { clear_fixed_price: true } : { fixed_price: Number(price) }) } });
      toast((he("admin_js_0109")));
    } catch (err) { toast(err.message); }
  }));
}

async function materials() {
  const list = await api("/admin/materials");
  const row = (m, isNew = false) => `<tr><td><input aria-label="${he("admin_js_0111")}" name="code" dir="ltr" value="${esc(m.code)}" ${isNew ? "" : "readonly"} style="width:100px"></td>
    <td><input aria-label="${he("admin_js_0097")}" name="name" value="${esc(m.name)}"></td>
    <td><input aria-label="${he("admin_js_0112")}" type="color" name="color" value="${esc(m.color)}"></td><td><input aria-label="${he("admin_js_0113")}" type="color" name="edge" value="${esc(m.edge)}"></td>
    <td><input aria-label="${he("admin_js_0114")}" type="number" name="sort" value="${m.sort}" style="width:70px"></td>
    <td><input aria-label="${he("admin_js_0104")}" type="checkbox" name="active" ${m.active ? "checked" : ""}></td><td><button class="btn sm" data-save>${isNew ? (he("admin_js_0110")) : (he("admin_js_0105"))}</button></td></tr>`;
  view.innerHTML = `<p class="small">${he("admin_js_0115")}</p>
    <table class="spec"><tr><th scope="col">${he("admin_js_0111")}</th><th scope="col">${he("admin_js_0097")}</th><th scope="col">${he("admin_js_0112")}</th><th scope="col">${he("admin_js_0116")}</th><th scope="col">${he("admin_js_0114")}</th><th scope="col">${he("admin_js_0104")}</th><th scope="col"><span class="sr-only">${he("a11y_actions")}</span></th></tr>
    ${list.map((m) => row(m)).join("")}${row({ code: "", name: "", color: "#cccccc", edge: "#999999", sort: 10, active: true }, true)}</table>`;
  view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), v = (n) => tr.querySelector(`[name="${n}"]`);
    const body = { code: v("code").value.trim(), name: v("name").value, color: v("color").value, edge: v("edge").value,
                   sort: Number(v("sort").value), active: v("active").checked };
    try { await api(`/admin/materials/${encodeURIComponent(body.code)}`, { method: "PUT", body }); toast((he("admin_js_0109"))); materials(); }
    catch (err) { toast(err.message); }
  }));
}

// ---------- versioned rules (generic form over the JSON document) ----------

function fields(obj, path = []) {
  return Object.entries(obj).map(([k, v]) => {
    const p = [...path, k], id = p.join(".");
    if (Array.isArray(v)) {
      return `<div class="field"><span style="font-weight:500">${esc(id)}</span><div style="display:flex;gap:8px">
        ${v.map((x, i) => `<input aria-label="${esc(id)} ${i ? (he("admin_js_0117")) : (he("admin_js_0118"))}" type="number" min="0" required data-path="${esc(id)}" data-index="${i}" value="${x}" dir="ltr">`).join("")}</div></div>`;
    }
    if (v && typeof v === "object") return `<fieldset class="card" style="margin-bottom:14px"><legend>${esc(id)}</legend>${fields(v, p)}</fieldset>`;
    if (typeof v === "boolean") return `<label class="switch"><input type="checkbox" data-path="${esc(id)}" ${v ? "checked" : ""}> ${esc(id)}</label>`;
    return `<div class="field"><label for="f-${esc(id)}">${esc(id)}</label><input id="f-${esc(id)}" data-path="${esc(id)}" dir="ltr"
      ${v === null ? 'type="number" min="0"' : typeof v === "number" ? 'type="number" min="0" required' : ""} value="${esc(v)}"></div>`;
  }).join("");
}

function collect(original) {
  const out = structuredClone(original);
  view.querySelectorAll("[data-path]").forEach((el) => {
    const keys = el.dataset.path.split("."), last = keys.pop();
    const parent = keys.reduce((o, k) => o[k], out);
    if (el.dataset.index != null) parent[last][Number(el.dataset.index)] = Number(el.value);
    else if (el.type === "checkbox") parent[last] = el.checked;
    else if (el.type === "number" && el.value === "") delete parent[last];  // still unpriced, never 0
    else parent[last] = el.type === "number" ? Number(el.value) : el.value;
  });
  return out;
}

async function rules(kind) {
  const r = await api(`/admin/rules/${kind}`);
  const data = structuredClone(r.data);
  if (kind === "pricing") {
    // A material added later has no percentage yet: give it an empty field.
    for (const m of await api("/admin/materials")) if (m.active && !(m.code in data.material_pct)) data.material_pct[m.code] = null;
  }
  const note = kind === "pricing" ? (he("admin_js_0119"))
                                   : (he("admin_js_0120"));
  view.innerHTML = `<p>${he("admin_js_0121")}<strong>${r.version}</strong> · ${new Date(r.created_at).toLocaleString("he-IL")}</p>
    <p class="small">${note} ${he("admin_js_0122")}</p>
    <form>${fields(data)}<button class="btn primary">${he("admin_js_0123")}</button></form>`;
  view.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const res = await api(`/admin/rules/${kind}`, { method: "PUT", body: collect(data) }); toast(`${he("admin_js_0124")}${res.version}`); rules(kind); }
    catch (err) { toast(err.message); }
  });
}

// ---------- boot ----------

async function boot() {
  if (auth.user?.role !== "admin") {
    view.innerHTML = `<p>${he("admin_js_0125")}</p><button class="btn primary" data-login>${he("account_js_0037")}</button>`;
    view.querySelector("[data-login]").onclick = async () => { if (await authModal("login")) location.reload(); };
    return;
  }
  tabs();
  names = await materialNames();
  try {
    if (params.get("order")) return await orderDetail(params.get("order"));
    await { orders, customers, crm: () => crmView(view), catalog, materials, pricing: () => rules("pricing"), constraints: () => rules("constraints") }[tab]?.();
  } catch (err) {
    view.innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div>`;
  }
}

boot();
