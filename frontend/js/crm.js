// CRM tab of the carpenter's admin area: customer list, customer card, notes, follow-up tasks, CSV export.
// Every piece of customer-written text is escaped (esc) before it is placed in the page.
import { he } from "./strings.he.js";
import { api, download } from "./api.js";
import { LABELS, esc, money, toast } from "./ui.js";
import { CONTACT_KINDS, EVENT_KINDS, STAGES, parseTags, stageNote, tagsText, taskClass } from "./crm-model.mjs";

const PAGE = 25;
const stageName = (stage) => he(`crm_stage_${stage}`);
const stageCell = (c) => {
  const note = stageNote(c);
  return esc(stageName(c.stage)) + (note ? `<br><span class="small ${note.attention ? "crm-overdue" : ""}">${he("crm_by_orders")} ${esc(stageName(note.derived))}${note.attention ? ` · ${he("crm_live_order")}` : ""}</span>` : "");
};
const day = (iso) => (iso ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00` : iso).toLocaleDateString("he-IL") : "");
const stageOptions = (selected, first) => `<option value="">${first}</option>` +
  STAGES.map((s) => `<option value="${s}" ${s === selected ? "selected" : ""}>${esc(stageName(s))}</option>`).join("");

export async function crmView(view) {
  const state = { q: "", stage: "", tag: "", due: "", offset: 0 };
  const SCREENS = ["board", "list", "reports"];
  const NAV = { board: he("crm_nav_board"), list: he("crm_nav_list"), reports: he("crm_nav_reports") };
  const nav = (active) => `<nav class="crm-nav" aria-label="${he("crm_nav")}">${SCREENS.map((s) =>
    `<button class="btn" data-screen="${s}" ${s === active ? 'aria-current="page"' : ""}>${NAV[s]}</button>`).join("")}
    <button class="btn primary" data-new-lead>${he("crm_new_lead")}</button></nav>`;
  const wireNav = () => {
    view.querySelectorAll("[data-screen]").forEach((b) => b.addEventListener("click", () => run({ board, list, reports }[b.dataset.screen])));
    view.querySelector("[data-new-lead]").onclick = () => run(newLead);
  };

  async function newLead() {
    view.innerHTML = `<h2>${he("crm_title")}</h2>${nav("")}<h3>${he("crm_lead_title")}</h3><p class="small">${he("crm_lead_help")}</p>
      <form id="crm-lead-form">
        <div class="field"><label for="lead-name">${he("crm_lead_name")}</label><input id="lead-name" name="name" maxlength="120" required></div>
        <div class="field"><label for="lead-phone">${he("crm_lead_phone")}</label><input id="lead-phone" name="phone" type="tel" maxlength="40" dir="ltr"></div>
        <div class="field"><label for="lead-email">${he("crm_lead_email")}</label><input id="lead-email" name="email" type="email" maxlength="200" dir="ltr"></div>
        <div class="field"><label for="lead-source">${he("crm_source")}</label><input id="lead-source" name="source" maxlength="40"></div>
        <div class="field"><label for="lead-tags">${he("crm_tags")}</label><input id="lead-tags" name="tags" aria-describedby="lead-tags-help">
          <span class="help" id="lead-tags-help">${he("crm_tags_help")}</span></div>
        <div class="field"><label for="lead-note">${he("crm_lead_note")}</label><textarea id="lead-note" name="note" rows="3" maxlength="2000"></textarea></div>
        <button class="btn primary">${he("crm_lead_save")}</button>
      </form>`;
    wireNav();
    view.querySelector("#crm-lead-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        const made = await api("/admin/crm/customers", { method: "POST", body: {
          name: f.name.value, phone: f.phone.value, email: f.email.value || null, source: f.source.value,
          tags: parseTags(f.tags.value), note: f.note.value } });
        await card(made.id);
        toast(he("crm_lead_created"));
      } catch (err) {
        toast(err.message);
        if (err.status === 409 && err.body.customer_id) { toast(he("crm_lead_exists")); await card(err.body.customer_id); }
      }
    });
  }

  async function board() {
    const { columns } = await api("/admin/crm/board?per_stage=20");
    view.innerHTML = `<h2>${he("crm_title")}</h2>${nav("board")}<h3>${he("crm_board_title")}</h3>
      <p class="small">${he("crm_board_hint")}</p><div class="crm-board">${columns.map((col) => `<section class="crm-col" aria-labelledby="col-${col.stage}">
        <h3 id="col-${col.stage}">${esc(stageName(col.stage))} <span class="small">(${col.total})</span></h3>
        ${col.items.length ? col.items.map((c) => `<div class="crm-card">
          <button class="btn sm" data-open="${c.id}">${esc(c.name || he("crm_no_name"))}</button>
          <span class="small" dir="ltr">${esc(c.phone)}</span>
          <label class="small">${he("crm_move_to")}<select data-move="${c.id}">${STAGES.map((s) =>
            `<option value="${s}" ${s === col.stage ? "selected" : ""}>${esc(stageName(s))}</option>`).join("")}</select></label>
          </div>`).join("") : `<p class="muted small">${he("crm_board_empty")}</p>`}
        ${col.total > col.items.length ? `<p class="small">${he("crm_board_more")} ${col.total - col.items.length}</p>` : ""}</section>`).join("")}</div>`;
    wireNav();
    view.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => run(() => card(b.dataset.open))));
    view.querySelectorAll("[data-move]").forEach((select) => select.addEventListener("change", async () => {
      // The server clears the choice when it equals the stage the orders give, so a stale board cannot store a wrong one.
      try {
        await api(`/admin/crm/customers/${select.dataset.move}`, { method: "PATCH", body: { stage_override: select.value } });
        await board();
        toast(he("crm_moved"));
      } catch (err) {
        await board(); // show where the customer really is
        toast(err.message);
      }
    }));
  }

  async function reports() {
    const o = await api("/admin/crm/overview");
    const kpi = (label, value, help = "") => `<li><span class="small">${label}</span><strong>${value}</strong>${help ? `<span class="small">${help}</span>` : ""}</li>`;
    view.innerHTML = `<h2>${he("crm_title")}</h2>${nav("reports")}<h3>${he("crm_reports_title")}</h3>
      <ul class="crm-kpis">${kpi(he("crm_kpi_customers"), o.customers)}${kpi(he("crm_kpi_open"), o.open_offers)}
        ${kpi(he("crm_kpi_paid"), o.paid_orders)}${kpi(he("crm_kpi_revenue"), money(o.revenue))}
        ${kpi(he("crm_kpi_conversion"), o.conversion == null ? "—" : `${Math.round(o.conversion * 100)}%`, he("crm_kpi_conversion_help"))}
        ${kpi(he("crm_kpi_overdue"), o.overdue_tasks)}${kpi(he("crm_kpi_today"), o.due_today_tasks)}</ul>
      <h3>${he("crm_by_stage")}</h3>
      <table class="spec"><tr>${STAGES.map((s) => `<th scope="col">${esc(stageName(s))}</th>`).join("")}</tr>
        <tr>${STAGES.map((s) => `<td>${o.by_stage[s]}</td>`).join("")}</tr></table>
      <h3>${he("crm_weeks")}</h3>
      <table class="spec"><tr><th scope="col">${he("crm_week_of")}</th><th scope="col">${he("crm_new_customers")}</th><th scope="col">${he("crm_new_orders")}</th></tr>
        ${o.weeks.map((w) => `<tr><th scope="row">${day(w.week_start)}</th><td>${w.customers}</td><td>${w.orders}</td></tr>`).join("")}</table>`;
    wireNav();
  }

  async function list() {
    const query = new URLSearchParams({ limit: PAGE, offset: state.offset });
    for (const key of ["q", "stage", "tag", "due"]) if (state[key]) query.set(key, state[key]);
    const [page, today, late] = await Promise.all([
      api(`/admin/crm/customers?${query}`), api("/admin/crm/tasks?due=today"), api("/admin/crm/tasks?due=overdue")]);
    const follow = [...late.items, ...today.items], more = late.total + today.total - follow.length;
    view.innerHTML = `<h2>${he("crm_title")}</h2>${nav("list")}
      <section aria-labelledby="crm-follow"><h3 id="crm-follow">${he("crm_follow_up")}</h3>
        ${follow.length ? `<ul class="crm-tasks">${follow.map((t) => `<li class="${taskClass(t)}">
          <button class="btn sm" data-open="${t.customer_id}">${esc(t.customer || he("crm_no_name"))}</button> ${esc(t.title)}
          <span class="small">${day(t.due_on)}</span></li>`).join("")}</ul>${more > 0 ? `<p class="small">${he("crm_more_tasks")} ${more}</p>` : ""}` : `<p class="muted">${he("crm_follow_up_none")}</p>`}
      </section>
      <form class="board-filter" id="crm-filter">
        <label>${he("crm_search")}<input name="q" value="${esc(state.q)}" maxlength="100"></label>
        <label>${he("crm_stage")}<select name="stage">${stageOptions(state.stage, he("crm_all"))}</select></label>
        <label>${he("crm_tag")}<input name="tag" value="${esc(state.tag)}" maxlength="30"></label>
        <label>${he("crm_due")}<select name="due"><option value="">${he("crm_all")}</option>
          <option value="today" ${state.due === "today" ? "selected" : ""}>${he("crm_due_today")}</option>
          <option value="overdue" ${state.due === "overdue" ? "selected" : ""}>${he("crm_due_overdue")}</option></select></label>
        <button class="btn primary">${he("crm_filter")}</button><button class="btn" type="button" data-reset>${he("crm_clear")}</button>
        <button class="btn" type="button" data-export>${he("crm_export")}</button>
      </form>
      <p class="small" role="status">${he("crm_total")}${page.total}</p>
      ${page.items.length ? `<table class="spec"><tr><th scope="col">${he("crm_name")}</th><th scope="col">${he("crm_email")}</th>
        <th scope="col">${he("crm_phone")}</th><th scope="col">${he("crm_stage")}</th><th scope="col">${he("crm_tags")}</th>
        <th scope="col">${he("crm_open_tasks")}</th><th scope="col">${he("crm_last_contact")}</th><th scope="col">${he("crm_orders")}</th></tr>
        ${page.items.map((c) => `<tr><td><button class="btn sm" data-open="${c.id}">${esc(c.name || he("crm_no_name"))}</button></td>
          <td dir="ltr">${esc(c.email)}</td><td dir="ltr">${esc(c.phone)}</td><td>${stageCell(c)}</td>
          <td>${esc(tagsText(c.tags))}</td>
          <td class="${c.overdue_tasks ? "crm-overdue" : ""}">${c.open_tasks}${c.next_due ? ` · ${day(c.next_due)}` : ""}</td>
          <td>${day(c.last_contact) || "—"}</td><td>${c.orders}</td></tr>`).join("")}</table>
        <p><button class="btn sm" data-page="-1" ${state.offset ? "" : "disabled"}>${he("crm_prev")}</button>
        <button class="btn sm" data-page="1" ${state.offset + PAGE < page.total ? "" : "disabled"}>${he("crm_next")}</button></p>`
        : `<p class="muted">${he("crm_empty")}</p>`}`;

    wireNav();
    const form = view.querySelector("#crm-filter");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      Object.assign(state, { q: form.q.value.trim(), stage: form.stage.value, tag: form.tag.value.trim(), due: form.due.value, offset: 0 });
      run(list);
    });
    form.querySelector("[data-reset]").onclick = () => { Object.assign(state, { q: "", stage: "", tag: "", due: "", offset: 0 }); run(list); };
    form.querySelector("[data-export]").onclick = exportCsv;
    view.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => run(() => card(b.dataset.open))));
    view.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => {
      state.offset = Math.max(0, state.offset + Number(b.dataset.page) * PAGE);
      run(list);
    }));
  }

  async function exportCsv() {
    try {
      const query = new URLSearchParams();
      for (const key of ["q", "stage", "tag", "due"]) if (state[key]) query.set(key, state[key]);
      const url = URL.createObjectURL(await download(`/admin/crm/export.csv?${query}`));
      const link = Object.assign(document.createElement("a"), { href: url, download: "customers.csv" });
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast(he("crm_exported"));
    } catch (err) { toast(err.message); }
  }

  async function card(id) {
    const c = await api(`/admin/crm/customers/${id}`);
    view.innerHTML = `<p><button class="btn" data-back>${he("crm_back")}</button></p>
      <h2>${esc(c.name || he("crm_no_name"))}</h2>
      <p class="small"><span dir="ltr">${esc(c.email)}</span> · <span dir="ltr">${esc(c.phone)}</span> · ${stageCell(c)}</p>
      <div role="status" class="sr-only" id="crm-live"></div>

      <section aria-labelledby="crm-profile"><h3 id="crm-profile">${he("crm_profile")}</h3>
        <form id="crm-profile-form">
          <div class="field"><label for="crm-source">${he("crm_source")}</label><input id="crm-source" name="source" maxlength="40" value="${esc(c.source)}"></div>
          <div class="field"><label for="crm-tags">${he("crm_tags")}</label><input id="crm-tags" name="tags" value="${esc(tagsText(c.tags))}" aria-describedby="crm-tags-help">
            <span class="help" id="crm-tags-help">${he("crm_tags_help")}</span></div>
          <div class="field"><label for="crm-stage">${he("crm_stage_override")}</label>
            <select id="crm-stage" name="stage">${stageOptions(c.stage_override, he("crm_stage_auto"))}</select></div>
          <button class="btn primary">${he("crm_save")}</button>
        </form></section>

      <section aria-labelledby="crm-orders"><h3 id="crm-orders">${he("crm_orders_title")}</h3>
        ${c.orders_list.length ? `<ul>${c.orders_list.map((o) => `<li><a href="admin.html?order=${o.id}">${he("crm_order")} ${o.id}</a>
          · ${esc(LABELS.status[o.status] || o.status)} · ${day(o.created_at)}</li>`).join("")}</ul>` : `<p class="muted">${he("crm_no_orders")}</p>`}</section>

      <section aria-labelledby="crm-tasks-h"><h3 id="crm-tasks-h">${he("crm_tasks")}</h3>
        <form id="crm-task-form" class="board-filter">
          <label>${he("crm_task_title")}<input name="title" maxlength="200" required></label>
          <label>${he("crm_task_due")}<input name="due_on" type="date" required></label>
          <button class="btn primary">${he("crm_task_add")}</button>
        </form>
        ${c.tasks.length ? `<ul class="crm-tasks">${c.tasks.map((t) => `<li class="${taskClass(t)}">
          <label><input type="checkbox" data-task="${t.id}" ${t.done ? "checked" : ""}> ${esc(t.title)}</label>
          <span class="small">${day(t.due_on)}${t.overdue ? ` · ${he("crm_task_overdue")}` : ""}</span></li>`).join("")}</ul>`
          : `<p class="muted">${he("crm_task_none")}</p>`}</section>

      <section aria-labelledby="crm-contacts-h"><h3 id="crm-contacts-h">${he("crm_contacts")}</h3>
        <form id="crm-contact-form">
          <div class="field"><label for="ct-kind">${he("crm_contact_kind")}</label><select id="ct-kind" name="kind">${CONTACT_KINDS.map((k) =>
            `<option value="${k}">${he(`crm_contact_${k}`)}</option>`).join("")}</select></div>
          <div class="field"><label for="ct-dir">${he("crm_contact_direction")}</label><select id="ct-dir" name="direction">
            <option value="out">${he("crm_contact_out")}</option><option value="in">${he("crm_contact_in")}</option></select></div>
          <div class="field"><label for="ct-summary">${he("crm_contact_summary")}</label><textarea id="ct-summary" name="summary" rows="3" maxlength="2000" required></textarea></div>
          <div class="field"><label for="ct-when">${he("crm_contact_when")}</label><input id="ct-when" name="when" type="datetime-local"></div>
          <div class="field"><label for="ct-follow">${he("crm_contact_follow")}</label><input id="ct-follow" name="follow" type="date"></div>
          <button class="btn primary">${he("crm_contact_add")}</button>
        </form>
        ${c.interactions.length ? `<ul class="crm-notes">${c.interactions.map((i) => `<li><p>${esc(i.summary)}</p>
          <p class="small">${he(`crm_contact_${i.kind}`)} · ${he(`crm_contact_${i.direction}`)} · ${day(i.occurred_at)}
          <button class="btn sm" data-delete-contact="${i.id}">${he("crm_contact_delete")}</button></p></li>`).join("")}</ul>`
          : `<p class="muted">${he("crm_contact_none")}</p>`}</section>

      <section aria-labelledby="crm-notes-h"><h3 id="crm-notes-h">${he("crm_notes")}</h3>
        <form id="crm-note-form">
          <div class="field"><label for="crm-note">${he("crm_note_body")}</label><textarea id="crm-note" name="body" rows="3" maxlength="2000" required></textarea></div>
          <div class="field"><label for="crm-note-order">${he("crm_note_order")}</label><select id="crm-note-order" name="order_id">
            <option value="">${he("crm_note_general")}</option>${c.orders_list.map((o) => `<option value="${o.id}">${he("crm_order")} ${o.id}</option>`).join("")}</select></div>
          <button class="btn primary">${he("crm_note_add")}</button>
        </form>
        ${c.notes.length ? `<ul class="crm-notes">${c.notes.map((n) => `<li><p>${esc(n.body)}</p>
          <p class="small">${esc(n.author)} · ${day(n.created_at)}${n.order_id ? ` · ${he("crm_order")} ${n.order_id}` : ""}
          <button class="btn sm" data-delete-note="${n.id}">${he("crm_note_delete")}</button></p></li>`).join("")}</ul>`
          : `<p class="muted">${he("crm_note_none")}</p>`}</section>

      <section aria-labelledby="crm-timeline-h"><h3 id="crm-timeline-h">${he("crm_timeline")}</h3>
        ${c.timeline.length ? `<ul>${c.timeline.map((e) => `<li>${day(e.at)} · ${esc(EVENT_KINDS.includes(e.kind) ? he(`crm_event_${e.kind}`) : e.kind)}
          · ${he("crm_order")} ${e.order_id}</li>`).join("")}</ul>` : `<p class="muted">${he("crm_timeline_none")}</p>`}</section>`;

    const again = (message) => async () => { await card(id); if (message) toast(message); };
    view.querySelector("[data-back]").onclick = () => run(list);
    view.querySelector("#crm-profile-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      act(() => api(`/admin/crm/customers/${id}`, { method: "PATCH",
        body: { source: f.source.value.trim(), tags: parseTags(f.tags.value), stage_override: f.stage.value || null } }), again(he("crm_saved")));
    });
    view.querySelector("#crm-task-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      act(() => api(`/admin/crm/customers/${id}/tasks`, { method: "POST", body: { title: f.title.value, due_on: f.due_on.value } }), again());
    });
    view.querySelector("#crm-contact-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      act(() => api(`/admin/crm/customers/${id}/interactions`, { method: "POST", body: {
        kind: f.kind.value, direction: f.direction.value, summary: f.summary.value,
        occurred_at: f.when.value || null, follow_up_on: f.follow.value || null } }), again());
    });
    view.querySelectorAll("[data-delete-contact]").forEach((b) => b.addEventListener("click", () => {
      if (confirm(he("crm_contact_confirm"))) act(() => api(`/admin/crm/interactions/${b.dataset.deleteContact}`, { method: "DELETE" }), again(he("crm_contact_deleted")));
    }));
    view.querySelector("#crm-note-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      act(() => api(`/admin/crm/customers/${id}/notes`, { method: "POST",
        body: { body: f.body.value, order_id: f.order_id.value ? Number(f.order_id.value) : null } }), again());
    });
    view.querySelectorAll("[data-task]").forEach((box) => box.addEventListener("change", () =>
      act(() => api(`/admin/crm/tasks/${box.dataset.task}`, { method: "PATCH", body: { done: box.checked } }), again())));
    view.querySelectorAll("[data-delete-note]").forEach((b) => b.addEventListener("click", () => {
      if (confirm(he("crm_note_confirm"))) act(() => api(`/admin/crm/notes/${b.dataset.deleteNote}`, { method: "DELETE" }), again(he("crm_note_deleted")));
    }));
  }

  async function act(call, after) {
    try { await call(); await after(); } catch (err) { toast(err.message); }
  }
  async function run(screen) {
    try { await screen(); } catch (err) { view.innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div>`; }
  }

  await board();
}
