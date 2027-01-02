// Carpenter / admin: order inbox and professional review, customers, catalog, materials, price list, dimension limits.
import { api, auth } from "./api.js";
import { setupNesting } from "./nesting.js";
import { inRange, orderDate } from "./order-dates.js";
import { codeForm, partView, stickersView } from "./parts-view.js";
import { authModal, elevationSVG, esc, footer, header, LABELS, materialNames, money, priceLines, specRows, specTable, toast } from "./ui.js";

header("admin");
footer();
const params = new URLSearchParams(location.search);
const view = document.getElementById("view");
const TABS = { orders: "הזמנות", customers: "לקוחות", catalog: "קטלוג", materials: "חומרים", pricing: "מחירון", constraints: "מגבלות מידות", accessibility: "פניות נגישות" };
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
    <div class="field"><label for="from">מתאריך</label><input id="from" type="date" name="from" value="${esc(from)}"></div>
    <div class="field"><label for="to">עד תאריך</label><input id="to" type="date" name="to" value="${esc(to)}"></div>
    <button class="btn primary" type="submit">סינון</button><a class="btn" href="admin.html?tab=orders">ניקוי</a></form>`;
  const columns = Object.entries(LABELS.status).map(([k, l]) => {
    const inCol = list.filter((o) => o.status === k);
    const cards = inCol.map((o) => `<a class="card" style="display:block;padding:12px;text-decoration:none;color:inherit" href="admin.html?order=${o.id}">
      <strong>הזמנה ${o.id}</strong><div>${esc(o.customer?.name)}</div>
      <div class="price">${money(o.current.quote?.total, o.current.quote?.currency)}</div>
      <div class="muted">${orderDate(o.created_at).toLocaleDateString("he-IL")}</div></a>`).join("");
    return `<div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:10px"><h3>${l} (${inCol.length})</h3>${cards || `<p class="muted">אין הזמנות.</p>`}</div>`;
  }).join("");
  view.innerHTML = `${dateForm}<div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">${columns}</div>`;
}

async function orderDetail(id) {
  const o = await api(`/admin/orders/${id}`);
  const editLink = `designer.html?id=${encodeURIComponent(o.config_id)}&order=${o.id}&step=4`;
  let actions = "";
  if (o.status === "SUBMITTED") {
    actions = `<div class="card"><h2>בדיקה מקצועית</h2>
      <div class="field"><label for="notes">הערות (יוצגו ללקוח)</label><textarea id="notes" rows="3" maxlength="2000"></textarea></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" data-approve>אישור ושליחת קישור לתשלום</button>
      <a class="btn" href="${editLink}">תיקון העיצוב ושליחת גרסה מתוקנת</a></div></div>`;
  } else if (o.status !== "PAID") {
    actions = `<p><a class="btn" href="${editLink}">תיקון נוסף של העיצוב</a></p>`;
  } else {
    actions = `<p class="ok-note"><strong>שולם.</strong> זה המפרט הסופי לייצור (אסמכתת תשלום נשמרה). <button class="btn sm" onclick="print()">הדפסה</button></p>`;
  }
  if (o.status === "PAYMENT_PENDING" || o.status === "PAID") {
    actions += `<p><a class="btn" href="admin.html?order=${o.id}&cutlist=1">רשימת חיתוך</a></p>`;
  }
  view.innerHTML = `<a class="small" href="admin.html">→ לכל ההזמנות</a>
    <h2 style="font-size:28px;margin-top:8px">הזמנה ${o.id} · <span class="badge on">${LABELS.status[o.status] || esc(o.status)}</span></h2>
    <p>${esc(o.customer?.name)} · <span dir="ltr">${esc(o.customer?.email)}</span> · <span dir="ltr">${esc(o.customer?.phone)}</span></p>
    ${o.carpenter_note ? `<p class="small">הערה אחרונה: ${esc(o.carpenter_note)}</p>` : ""}
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start;margin:16px 0">
      <div class="card" style="flex:1;min-width:320px"><h3>גרסה ${o.current.version}${o.current.version !== o.submitted.version ? ` (הלקוח שלח גרסה ${o.submitted.version})` : ""}</h3>
        <div class="thumb">${elevationSVG(o.current.data, { width: 340 })}</div>${specTable(specRows(o.current.data, names))}</div>
      <div class="card" style="flex:1;min-width:280px"><h3>הצעת מחיר</h3>${priceLines(o.current.quote)}
        ${o.payment ? `<p class="small" style="margin-top:10px">תשלום: ${esc(o.payment.status)} · ${money(o.payment.amount, o.payment.currency)} · גרסה ${o.payment.version}</p>` : ""}</div>
    </div>${actions}`;
  view.querySelector("[data-approve]")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      await api(`/admin/orders/${o.id}/review`, { method: "POST", body: { notes: view.querySelector("#notes").value } });
      toast("ההזמנה אושרה. קישור לתשלום נשלח ללקוח.");
      orderDetail(id);
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
}

// ---------- cut list (task 13) ----------

async function cutlistView(id) {
  const back = `<a class="small no-print" href="admin.html?order=${encodeURIComponent(id)}">→ חזרה להזמנה</a>`;
  let r;
  try { r = await api(`/admin/orders/${encodeURIComponent(id)}/cutlist`); }
  catch (err) { view.innerHTML = `${back}<div class="alert" role="alert" style="margin-top:12px">${esc(err.message)}</div>`; return; }
  const title = `<h2 style="font-size:28px;margin-top:8px">רשימת חיתוך · הזמנה ${r.order_id} · גרסה ${r.version}</h2>`;
  if (!r.available) {
    view.innerHTML = `${back}${title}<div class="alert" role="alert">רשימת החיתוך לא זמינה: חסרים כללים במגבלות המידות
      (<span dir="ltr">${r.missing.map(esc).join(", ")}</span>). אפשר להוסיף אותם בלשונית <a href="admin.html?tab=constraints">מגבלות מידות</a>.</div>`;
    return;
  }
  const mat = (b) => esc(b.material_label || names[b.material] || b.material);
  const mm = (v) => `<span class="num">${v ?? "—"}</span>`;
  view.innerHTML = `${back}${title}
    <p class="small">כללי מידות: גרסה ${r.constraints_version} · ${r.board_count} לוחות · שטח הגב ${(r.back_area_mm2 / 1e6).toFixed(2)} מ״ר (השטח שעליו חושב מחיר הגוף)</p>
    <p class="no-print"><button class="btn primary" data-print>הדפסה / שמירה כ-PDF</button>
      <a class="btn" href="admin.html?order=${encodeURIComponent(id)}&cutlist=1&stickers=1">מדבקות QR</a></p>
    <table class="spec cut"><caption class="sr-only">לוחות</caption>
      <tr><th>חלק</th><th>חומר</th><th>עובי</th><th>אורך</th><th>רוחב</th><th>כמות</th></tr>
      ${r.boards.map((b) => `<tr><td>${esc(b.label)}</td><td>${mat(b)}</td><td>${mm(b.thickness)}</td><td>${mm(b.length)}</td>
        <td>${mm(b.width)}</td><td><strong>${b.qty}</strong></td></tr>`).join("")}
    </table>
    <h3 style="margin-top:24px">פרזול</h3>
    <table class="spec cut"><caption class="sr-only">פרזול</caption>
      <tr><th>פריט</th><th>אורך</th><th>כמות</th></tr>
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
  view.innerHTML = list.length ? `<table class="spec"><tr><th>שם</th><th>אימייל</th><th>טלפון</th><th>הזמנות</th><th>הצטרפות</th></tr>
    ${list.map((c) => `<tr><td>${esc(c.name)}</td><td dir="ltr">${esc(c.email)}</td><td dir="ltr">${esc(c.phone)}</td><td>${c.orders}</td>
      <td>${new Date(c.created_at).toLocaleDateString("he-IL")}</td></tr>`).join("")}</table>` : `<p class="muted">אין לקוחות עדיין.</p>`;
}

async function catalog() {
  const list = await api("/admin/catalog/models");
  view.innerHTML = `<p><a class="btn primary" href="designer.html?category=wardrobe&step=4">דגם חדש: לעצב ואז "שמירה כדגם בקטלוג"</a></p>
    <table class="spec"><tr><th>תצוגה</th><th>שם</th><th>מחיר קבוע</th><th>פעיל</th><th></th></tr>
    ${list.map((m) => `<tr data-id="${m.id}"><td><div class="thumb" style="width:110px">${elevationSVG(m.template, { width: 90 })}</div></td>
      <td><div class="field" style="margin:0"><label class="sr-only" for="t${m.id}">שם</label><input id="t${m.id}" name="title" value="${esc(m.title)}"></div></td>
      <td><div class="field" style="margin:0"><label class="sr-only" for="p${m.id}">מחיר קבוע</label><input id="p${m.id}" name="price" type="number" min="0" dir="ltr"
        value="${m.fixed_price ?? ""}" placeholder="מחושב"></div></td>
      <td><label class="switch"><input type="checkbox" name="active" ${m.active ? "checked" : ""}><span class="sr-only">פעיל</span></label></td>
      <td><button class="btn sm" data-save>שמירה</button></td></tr>`).join("")}</table>`;
  view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), price = tr.querySelector('[name="price"]').value;
    try {
      await api(`/admin/catalog/models/${tr.dataset.id}`, { method: "PATCH", body: { title: tr.querySelector('[name="title"]').value,
        active: tr.querySelector('[name="active"]').checked, ...(price === "" ? { clear_fixed_price: true } : { fixed_price: Number(price) }) } });
      toast("נשמר");
    } catch (err) { toast(err.message); }
  }));
}

async function materials() {
  const list = await api("/admin/materials");
  const row = (m, isNew = false) => `<tr><td><input aria-label="קוד" name="code" dir="ltr" value="${esc(m.code)}" ${isNew ? "" : "readonly"} style="width:100px"></td>
    <td><input aria-label="שם" name="name" value="${esc(m.name)}"></td>
    <td><input aria-label="צבע" type="color" name="color" value="${esc(m.color)}"></td><td><input aria-label="צבע קנט" type="color" name="edge" value="${esc(m.edge)}"></td>
    <td><input aria-label="מיקום" type="number" name="sort" value="${m.sort}" style="width:70px"></td>
    <td><input aria-label="פעיל" type="checkbox" name="active" ${m.active ? "checked" : ""}></td><td><button class="btn sm" data-save>${isNew ? "הוספה" : "שמירה"}</button></td></tr>`;
  view.innerHTML = `<p class="small">חומר חדש צריך גם אחוז מחיר במחירון. בלי זה המחיר שלו לא יוצג.</p>
    <table class="spec"><tr><th>קוד</th><th>שם</th><th>צבע</th><th>קנט</th><th>מיקום</th><th>פעיל</th><th></th></tr>
    ${list.map((m) => row(m)).join("")}${row({ code: "", name: "", color: "#cccccc", edge: "#999999", sort: 10, active: true }, true)}</table>`;
  view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
    const tr = b.closest("tr"), v = (n) => tr.querySelector(`[name="${n}"]`);
    const body = { code: v("code").value.trim(), name: v("name").value, color: v("color").value, edge: v("edge").value,
                   sort: Number(v("sort").value), active: v("active").checked };
    try { await api(`/admin/materials/${encodeURIComponent(body.code)}`, { method: "PUT", body }); toast("נשמר"); materials(); }
    catch (err) { toast(err.message); }
  }));
}

// ---------- versioned rules (generic form over the JSON document) ----------

function fields(obj, path = []) {
  return Object.entries(obj).map(([k, v]) => {
    const p = [...path, k], id = p.join(".");
    if (Array.isArray(v)) {
      return `<div class="field"><span style="font-weight:500">${esc(id)}</span><div style="display:flex;gap:8px">
        ${v.map((x, i) => `<input aria-label="${esc(id)} ${i ? "מקסימום" : "מינימום"}" type="number" data-path="${esc(id)}" data-index="${i}" value="${x}" dir="ltr">`).join("")}</div></div>`;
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
  const note = kind === "pricing" ? "סכומים בשקלים שלמים. material_pct הוא אחוז מהמחיר הבסיסי (100 = בסיס)."
                                   : "כל המידות במילימטרים.";
  view.innerHTML = `<p>גרסה פעילה: <strong>${r.version}</strong> · ${new Date(r.created_at).toLocaleString("he-IL")}</p>
    <p class="small">${note} פרסום יוצר גרסה חדשה. הצעות מחיר שכבר נשמרו לא משתנות. הערכים כאן לדוגמה עד שהנגר יאשר אותם.</p>
    ${added.length ? `<div class="alert" role="status" style="margin-bottom:14px">שדות חדשים שעוד לא פעילים:
      <span dir="ltr">${added.map(esc).join(", ")}</span>. הם מוצגים עם ערכי ברירת מחדל ויופעלו רק אחרי פרסום גרסה חדשה.</div>` : ""}
    <form>${fields(data)}<button class="btn primary">פרסום גרסה חדשה</button></form>`;
  view.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const res = await api(`/admin/rules/${kind}`, { method: "PUT", body: collect(data) }); toast(`פורסמה גרסה ${res.version}`); rules(kind); }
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
      <td>${late ? `<strong style="color:var(--bad)">באיחור · ${due.toLocaleDateString("he-IL")}</strong>` : due.toLocaleDateString("he-IL")}</td>
      <td><span class="badge ${r.status === "handled" ? "done" : "on"}">${r.status === "handled" ? "טופל" : "פתוח"}</span></td>
      <td><button class="btn sm" data-req="${r.id}" data-to="${r.status === "handled" ? "open" : "handled"}">${r.status === "handled" ? "פתיחה מחדש" : "סימון כטופל"}</button></td></tr>`;
  };
  view.innerHTML = `<p class="small">פניות מטופס הצהרת הנגישות. לפי החוק יש 60 יום לתקן בעיה שדווחה.</p>
    ${list.length ? `<table class="spec"><caption class="sr-only">פניות נגישות</caption>
      <tr><th scope="col">התקבלה</th><th scope="col">פונה</th><th scope="col">הפנייה</th><th scope="col">לטפל עד</th><th scope="col">מצב</th><th scope="col"><span class="sr-only">פעולה</span></th></tr>
      ${list.map(row).join("")}</table>` : `<p class="muted">אין פניות.</p>`}`;
  view.querySelectorAll("[data-req]").forEach((b) => b.addEventListener("click", async () => {
    try {
      await api(`/admin/accessibility/${b.dataset.req}`, { method: "PATCH", body: { status: b.dataset.to } });
      toast(b.dataset.to === "handled" ? "הפנייה סומנה כטופלה" : "הפנייה נפתחה מחדש");
      await accessibility();
      view.querySelector(`[data-req="${b.dataset.req}"]`)?.focus();
    } catch (err) { toast(err.message); }
  }));
}

// ---------- boot ----------

async function boot() {
  if (auth.user?.role !== "admin") {
    view.innerHTML = `<p>האזור הזה לנגר בלבד.</p><button class="btn primary" data-login>כניסה</button>`;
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
