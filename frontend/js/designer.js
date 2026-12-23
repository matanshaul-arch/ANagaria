import { he } from "./strings.he.js";
// Designer controller. One configuration state (the server's latest view) drives panel, price, 3D and Noa (FR-09).
import { api, auth, guest } from "./api.js";
import { createChat } from "./chat.js?wall-photo=2";
import { renderPrice, renderStep, STEPS } from "./panel.js";
import { authModal, esc, LOGO, modal, money, elevationSVG, specRows, toast } from "./ui.js";
import { Viewer } from "./viewer3d.js";
import { countParts, STEPS as BUILD_STEPS, stepsOf } from "./explode.js";
import { startRoomPlacement } from "./room-placement.js";
import { announce, keepFocus } from "./a11y.js";
import { cellWidth, hasRail } from "./geometry.js";

const params = new URLSearchParams(location.search);
const $ = (sel) => document.querySelector(sel);
const orderMode = auth.user?.role === "admin" && params.get("order") ? Number(params.get("order")) : null;

let S = { view: null, options: null, step: Number(params.get("step")) || 1, visited: new Set([1]), selected: null,
          mode: "wood", doorsOpen: true, lighting: false, samples: false, order: null, materials: {},
          explode: { on: false, amount: 1, step: null, highlight: null } };
// Undo / redo for this visit: version numbers, restored by the server from the design's own history.
const past = [], future = [];
let submitting = false;
const set = (patch) => {
  if (patch.view && S.view && patch.view.id === S.view.id && patch.view.version > S.view.version) {
    past.push(S.view.version);
    future.length = 0;
  }
  S = { ...S, ...patch };
  render();
};

let viewer, chat, queue = Promise.resolve();

// ---------- server state ----------

function change(op, args) {
  // Serialize edits so each one is applied on top of the version the previous one produced.
  queue = queue.then(async () => {
    try {
      const view = await api(`/configurations/${S.view.id}`, { method: "PATCH", configId: S.view.id,
        body: { expected_version: S.view.version, op, args } });
      set({ view });
      return true;
    } catch (err) {
      toast(err.message);
      if (err.status === 401) { await authModal("login"); location.reload(); return false; }
      if (err.status === 409) await reload();
      else render();  // restore inputs to the server's values
      return false;
    }
  });
  return queue;
}

function travel(from, to) {
  queue = queue.then(async () => {
    if (!from.length) return;
    const current = S.view.version;
    try {
      const view = await api(`/configurations/${S.view.id}`, { method: "PATCH", configId: S.view.id,
        body: { expected_version: current, op: "restore", args: { version: from.at(-1) } } });
      from.pop();
      to.push(current);
      S = { ...S, view };
      render();
    } catch (err) {
      toast(err.message);
      if (err.status === 409) await reload();
    }
  });
}

async function reload() {
  try { set({ view: await api(`/configurations/${S.view.id}`, { configId: S.view.id }) }); } catch (err) { toast(err.message); }
}

async function start() {
  const options = await api("/catalog/options");
  let view;
  if (params.get("id")) {
    view = await api(`/configurations/${params.get("id")}`, { configId: params.get("id") });
  } else {
    const model = params.get("model");
    view = await api("/configurations", { method: "POST",
      body: model ? { model_id: Number(model) } : { category: params.get("category") === "walkin" ? "walkin" : "wardrobe" } });
    if (view.guest_token) guest.set(view.id, view.guest_token);
    const next = new URLSearchParams({ id: view.id });
    if (params.get("step")) next.set("step", params.get("step"));
    history.replaceState(null, "", `?${next}`);
  }
  const visited = new Set(view.version > 1 || params.get("step") ? [1, 2, 3, 4] : [1]);
  viewer = new Viewer($(".stage"), {
    onCellClick: (cell) => {
      set({ selected: cell, step: 2, visited: new Set([...S.visited, 2]) });
      document.dispatchEvent(new Event("designer-cell-selected"));
    },
    onSampleSelect: () => { $("#sample-status").textContent = (he("designer_js_0182")); }
  });
  // "backdrop" is the older on/off setting: someone who turned the scenery off still gets none.
  const mood = localStorage.getItem("atmosphere") ?? (localStorage.getItem("backdrop") === "off" ? "none" : null);
  if ([...$("#atmosphere").options].some((option) => option.value === mood)) {
    $("#atmosphere").value = mood;
    viewer.setAtmosphere(mood);
  }
  viewer.setMaterials(options.materials);
  S = { ...S, options, view, visited, materials: Object.fromEntries(options.materials.map((m) => [m.code, m.name])) };
  chat = createChat($("#chat"), {
    getConfig: () => S.view, beforeSend: () => queue, onConfig: (view) => set({ view }), reload,
    selected: () => S.selected, suggestions, onComparison: showComparison, previewDoors, materials: () => S.options.materials, constraints: () => S.options.constraints,
    applyPhoto: async ({ width_cm, height_cm, depth_cm, material }) => {
      const updated = await change("set_dimensions", { width: Math.round(width_cm * 10), height: Math.round(height_cm * 10),
        depth: Math.round(depth_cm * 10), wall: 0 });
      if (!updated) throw new Error((he("designer_js_0183")));
      if (material && !(await change("set_appearance", { material }))) throw new Error((he("designer_js_0184")));
    },
  });
  render();
}

async function previewDoors() {
  await queue;
  try {
    const comparison = await api(`/configurations/${S.view.id}/compare`, { method: "POST", configId: S.view.id,
      body: { alternatives: [
        { label: (he("designer_js_0185")), op: "set_appearance", args: { doors: "sliding" } },
        { label: (he("designer_js_0186")), op: "set_appearance", args: { doors: "none" } },
      ] } });
    await showComparison(comparison);
  } catch (err) { toast(err.message); }
}

async function showComparison(comparison) {
  const [a, b] = comparison.options;
  const priced = a.quote.available && b.quote.available;
  const diff = priced ? Math.abs(a.quote.total - b.quote.total) : null;
  const cards = comparison.options.map((o, i) => {
    const doors = o.data.doors;
    const panels = doors === "none" ? "" : `<div class="compare-doors ${doors}" aria-hidden="true">
      ${Array.from({ length: o.data.walls.reduce((n, w) => n + w.cells.length, 0) }, () => "<i></i>").join("")}</div>`;
    return `<article class="compare-card"><h3>${esc(o.label)}</h3>
      <div class="compare-image">${elevationSVG(o.data, { width: 300 })}${panels}</div>
      <p class="price">${o.quote.available ? esc(money(o.quote.total, o.quote.currency)) : (he("catalog_js_0154"))}</p>
      <dl>${specRows(o.data, S.materials).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(String(v))}</dd>`).join("")}</dl>
      ${o.issues.length ? `<p class="alert">${esc(o.issues.map(x => x.message).join(" · "))}</p>` : ""}
      <button class="btn primary" data-choice="${i}" ${o.issues.length ? "disabled" : ""}>${he("designer_js_0187")}</button></article>`;
  }).join("");
  const choice = await modal(`<h2>${he("designer_js_0190")}</h2><p>${he("designer_js_0191")}</p>
    <p>${priced ? `${he("designer_js_0188")}${esc(money(diff, a.quote.currency))}` : (he("designer_js_0189"))}</p>
    <div class="compare-grid">${cards}</div><button class="btn" data-cancel>${he("designer_js_0192")}</button>`, (el, close) => {
    el.classList.add("compare-modal");
    el.querySelector("[data-cancel]").onclick = () => close(null);
    el.querySelectorAll("[data-choice]").forEach(btn => { btn.onclick = () => close(comparison.options[Number(btn.dataset.choice)]); });
  });
  if (!choice) return;
  await queue;
  try {
    const view = await api(`/configurations/${S.view.id}`, { method: "PATCH", configId: S.view.id,
      body: { expected_version: comparison.version, expected_pricing_version: choice.quote.pricing_version,
        op: choice.op, args: choice.args } });
    set({ view });
    toast((he("designer_js_0193")));
  } catch (err) { toast(err.message); await reload(); }
}

// ---------- rendering ----------

function suggestions() {
  const view = S.view;
  if (!view) return [];
  if (view.locked && !orderMode) return [(he("designer_js_0194")), (he("designer_js_0195"))];
  const list = [];
  if (view.issues.length) list.push((he("designer_js_0196")));
  const data = view.data;
  if (S.step === 1) {
    list.push((he("designer_js_0197")), (he("designer_js_0198")));
  } else if (S.step === 2) {
    const wall = S.selected && data.walls[S.selected.wall];
    const cell = wall?.cells[S.selected.cell];
    const c = S.options?.constraints;
    if (cell && c) {
      const where = data.walls.length > 1
        ? `${he("designer_js_0199")}${S.selected.wall + 1}, ${he("designer_js_0200")}${S.selected.cell + 1}`
        : `${he("designer_js_0201")}${S.selected.cell + 1}`;
      const free = data.height - 2 * c.panel - cell.shelves * c.shelf_gap
        - cell.drawers * c.drawer_height - (hasRail(cell) ? c.hang_height : 0);
      if (cellWidth(wall) >= c.drawer_min_cell_width && cell.drawers < c.max_count && free >= c.drawer_height) {
        list.push(`${he("designer_js_0202")}${where}`);
      }
      if (cell.shelves < c.max_count && free >= c.shelf_gap) {
        list.push(`${he("designer_js_0203")}${where}`);
      }
      if (cell.drawers > 0) list.push(`${he("designer_js_0204")}${where}`);
      if (!list.length || (list.length === 1 && view.issues.length)) list.push(`${he("designer_js_0205")}${where}?`);
    } else {
      list.push((he("designer_js_0206")), (he("designer_js_0207")));
    }
  } else if (S.step === 3) {
    if (data.doors !== "sliding") list.push((he("designer_js_0208")));
    else list.push((he("designer_js_0209")));
    const material = S.options?.materials.find(m => m.code !== data.material);
    if (material) list.push(`${he("designer_js_0210")}${material.name}`);
    if (data.doors !== "none") list.push((he("designer_js_0211")));
  } else if (S.step === 4) {
    list.push((he("designer_js_0194")), (he("designer_js_0212")));
  }
  return [...new Set(list)].slice(0, 3);
}

let spokenTotal, shownStep;

function render() {
  if (!S.view) return;
  const stepChanged = shownStep !== undefined && shownStep !== S.step;
  shownStep = S.step;
  keepFocus(document.body, draw);
  const heading = $("#panel h1");
  if (stepChanged && heading) { heading.tabIndex = -1; heading.focus(); }
  const { quote, data } = S.view;
  const total = quote.available ? money(quote.total, quote.currency) : he("a11y_no_price");
  if (spokenTotal !== undefined && spokenTotal !== total) announce(`${he("a11y_price_updated")}${total}`);
  spokenTotal = total;
  viewer.describe(specRows(data, S.materials).map(([k, v]) => `${k}: ${v}`).join(". "));
}

function draw() {
  const { view, step } = S;
  const locked = view.locked && !orderMode;
  $("#logo").innerHTML = LOGO;
  $("#stepper").innerHTML = STEPS.map((name, i) => {
    const n = i + 1, done = S.visited.has(n) && n !== step;
    return `<button type="button" data-step="${n}" ${n === step ? 'aria-current="step"' : ""} ${S.visited.has(n) ? "" : "disabled"}>
      <span class="n">${done ? "✓" : n}</span>${name}</button>`;
  }).join("");
  $("#save-state").textContent = orderMode ? `${he("designer_js_0213")}· ${he("account_js_0027")}${orderMode}` : view.locked ? (he("designer_js_0214")) : view.saved ? (he("designer_js_0215")) : (he("designer_js_0216"));
  $("#head-actions").innerHTML = orderMode ? `<a class="btn sm" href="admin.html?order=${orderMode}">${he("designer_js_0217")}</a>`
    : view.locked ? `<a class="btn sm" href="account.html">${he("designer_js_0218")}</a>` : `<button class="btn sm" data-act="save">${he("admin_js_0105")}</button>`;
  if (!orderMode) $("#head-actions").insertAdjacentHTML("beforeend", ` <button class="btn sm" data-act="share">${he("designer_js_0219")}</button>`);
  if (!locked) $("#head-actions").insertAdjacentHTML("afterbegin", `<span class="history">
    <button type="button" class="btn sm" data-act="undo" ${past.length ? "" : "disabled"}>${he("undo")}</button>
    <button type="button" class="btn sm" data-act="redo" ${future.length ? "" : "disabled"}>${he("redo")}</button></span> `);

  const quote = view.quote;
  const guideOpen = $("#panel .measure-guide")?.open;
  $("#panel").innerHTML = renderStep(step, { data: view.data, c: S.options.constraints, options: S.options, selected: S.selected,
    issues: view.issues, quote, materials: S.materials, locked, admin: auth.user?.role === "admin", orderMode, order: S.order });
  if (guideOpen && $("#panel .measure-guide")) $("#panel .measure-guide").open = true;
  $("#price").innerHTML = renderPrice(quote, step);
  $("#issues").innerHTML = view.issues.map((iss, i) => `<div class="issue-card"><p><strong>${he("designer_js_0220")}</strong> ${esc(iss.message)}</p>
      ${iss.fix && !locked ? `<button class="btn primary sm" data-fix="${i}">${esc(iss.fix.label)}</button>` : ""}</div>`).join("");
  document.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === S.mode)));
  $("#doors-btn").textContent = S.doorsOpen ? (he("designer_js_0221")) : (he("designer_js_0222"));
  $("#lighting-btn").setAttribute("aria-pressed", String(S.lighting));
  $("#lighting-panel").hidden = !S.lighting;
  renderLampTargets(view.data);
  $("#samples-btn").textContent = S.samples ? (he("designer_js_0223")) : (he("designer_js_0224"));
  $("#samples-btn").setAttribute("aria-pressed", String(S.samples));
  for (const id of ["sample-type", "sample-add", "sample-remove"]) $("#" + id).hidden = !S.samples;
  if (!S.samples) $("#sample-status").textContent = "";
  viewer.update(view.data, S.options.constraints, { selected: S.selected, mode: S.mode, doorsOpen: S.doorsOpen, lighting: S.lighting, samples: S.samples,
    badCells: view.issues.filter((i) => i.cell != null).map((i) => [i.wall, i.cell]) });
  if (S.explode.on) {
    // An edit can remove the step on show, for example the last drawer.
    if (S.explode.step !== null && !stepsOf(viewer.parts.map((part) => part.kind)).includes(S.explode.step))
      S = { ...S, explode: { ...S.explode, step: null, highlight: null } };
    viewer.setExplode(S.explode, true);  // a rebuilt model starts whole
  }
  renderExplode();
  chat.refresh();
}

// ---------- actions ----------

const cellOf = () => S.selected && S.view.data.walls[S.selected.wall]?.cells[S.selected.cell];
const goStep = (n) => set({ step: n, visited: new Set([...S.visited, n]) });

async function ensureUser(reason) {
  return auth.user || (await authModal(reason));
}

async function shareDesign() {
  await queue;
  try {
    const result = await api(`/configurations/${S.view.id}/share`, { method: "POST", configId: S.view.id });
    const url = new URL("share.html", location.href);
    url.hash = result.token;
    await modal(`<h2>${he("designer_js_0225")}</h2><p>${he("designer_js_0226")}${esc(new Date(result.expires * 1000).toLocaleDateString("he-IL"))}.</p>
      <label for="share-link">${he("designer_js_0227")}</label><input id="share-link" dir="ltr" readonly>
      <div><button class="btn primary" data-copy>${he("designer_js_0228")}</button> <button class="btn" data-close>${he("catalog_js_0160")}</button></div>`, (el, close) => {
      const input = el.querySelector("#share-link");
      input.value = url.href;
      el.querySelector("[data-close]").onclick = () => close(null);
      el.querySelector("[data-copy]").onclick = async () => {
        try { await navigator.clipboard.writeText(input.value); toast((he("designer_js_0229"))); }
        catch { input.focus(); input.select(); toast((he("designer_js_0230"))); }
      };
    });
  } catch (err) { toast(err.message); }
}

async function save() {
  if (!(await ensureUser("save"))) return;
  await queue;
  try {
    set({ view: await api(`/configurations/${S.view.id}/save`, { method: "POST", configId: S.view.id }) });
    guest.drop(S.view.id);
    toast((he("designer_js_0231")));
  } catch (err) { toast(err.message); }
}

async function submit() {
  if (submitting || !(await ensureUser("submit"))) return;
  submitting = true;
  await queue;
  try {
    const order = await api(`/configurations/${S.view.id}/submit`, { method: "POST", configId: S.view.id,
      body: { expected_version: S.view.version, expected_total: S.view.quote.total ?? null } });
    guest.drop(S.view.id);
    S = { ...S, order };
    await reload();
  } catch (err) {
    toast(err.message);
    await reload();
  } finally {
    submitting = false;
  }
}

async function revise() {
  await queue;
  try {
    await api(`/admin/orders/${orderMode}/revision`, { method: "POST", body: { notes: $("#rev-note")?.value || "" } });
    location.href = `admin.html?order=${orderMode}`;
  } catch (err) { toast(err.message); }
}

async function saveToCatalog() {
  await queue;
  const result = await modal(`<h2>${he("admin_js_0107")}</h2><form>
      <div class="field"><label for="m-title">${he("designer_js_0232")}</label><input id="m-title" name="title" required minlength="2"></div>
      <div class="field"><label for="m-desc">${he("designer_js_0233")}</label><textarea id="m-desc" name="description" rows="2"></textarea></div>
      <div class="field"><label for="m-price">${he("designer_js_0234")}= ${he("designer_js_0235")}</label><input id="m-price" name="price" type="number" min="1" dir="ltr"></div>
      <div style="display:flex;gap:10px"><button class="btn primary">${he("admin_js_0105")}</button><button class="btn" type="button" data-cancel>${he("designer_js_0192")}</button></div></form>`,
  (el, close) => {
    el.querySelector("[data-cancel]").onclick = () => close(null);
    el.querySelector("form").onsubmit = (e) => { e.preventDefault(); close(Object.fromEntries(new FormData(e.target))); };
  });
  if (!result) return;
  try {
    await api("/admin/catalog/models", { method: "POST", body: { config_id: S.view.id, title: result.title,
      description: result.description, fixed_price: result.price === "" ? null : Number(result.price) } });
    toast((he("designer_js_0236")));
  } catch (err) { toast(err.message); }
}

function onDimension(input) {
  const field = input.closest(".field");
  const [lo, hi] = [Number(input.min), Number(input.max)];
  const v = Number(input.value);
  const ok = input.value !== "" && Number.isFinite(v) && v >= lo && v <= hi;
  field.classList.toggle("err", !ok);
  input.setAttribute("aria-invalid", String(!ok));
  if (!ok) return;  // the 3D keeps the last valid value until the field is fixed
  change("set_dimensions", { [input.dataset.dim]: Math.round(v * 10), wall: Number(input.dataset.wall) });
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act], [data-step], [data-fix], [data-mode]");
  if (!t || t.disabled || !S.view) return;
  if (t.dataset.step) return goStep(Number(t.dataset.step));
  if (t.dataset.fix) { const fix = S.view.issues[Number(t.dataset.fix)]?.fix; return fix && change(fix.op, fix.args); }
  if (t.dataset.mode) { set({ mode: t.dataset.mode }); return; }
  const v = t.dataset.v, cell = cellOf();
  switch (t.dataset.act) {
    case "category": return change("set_category", { category: v, walls: v === "walkin" ? 2 : 1 });
    case "walls": return change("set_category", { category: "walkin", walls: Number(v) });
    case "template": return change("apply_template", { name: v });
    case "cell": return set({ selected: { wall: Number(t.dataset.wall), cell: Number(t.dataset.cell) } });
    case "kind": return cell && change("update_cell", { ...S.selected, kind: v });
    case "count": return cell && change("update_cell", { ...S.selected, [t.dataset.field]: cell[t.dataset.field] + Number(t.dataset.delta) });
    case "material": return change("set_appearance", { material: v });
    case "doors": return change("set_appearance", { doors: v });
    case "handle": return change("set_appearance", { handle: v });
    case "prev": return goStep(Math.max(1, S.step - 1));
    case "next": return goStep(Math.min(4, S.step + 1));
    case "undo": return travel(past, future);
    case "redo": return travel(future, past);
    case "save": return save();
    case "share": return shareDesign();
    case "submit": return submit();
    case "revise": return revise();
    case "catalog-save": return saveToCatalog();
  }
});

document.addEventListener("change", (e) => {
  if (e.target.matches("[data-dim]")) onDimension(e.target);
  if (e.target.matches('[data-act="mirror"]')) change("set_appearance", { mirror: e.target.checked });
});

document.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (!(e.metaKey || e.ctrlKey) || e.altKey || (key !== "z" && key !== "y")) return;
  // Text fields keep their own undo; a locked design has no history buttons.
  if (e.target.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open], .modal-back")) return;
  const button = $(`[data-act="${key === "y" || e.shiftKey ? "redo" : "undo"}"]`);
  if (!button) return;
  e.preventDefault();
  button.click();
});

$("#doors-btn").addEventListener("click", () => { S = { ...S, doorsOpen: !S.doorsOpen }; viewer.setDoors(S.doorsOpen); render(); });
$("#atmosphere").addEventListener("change", (e) => {
  localStorage.setItem("atmosphere", e.target.value);
  viewer.setAtmosphere(e.target.value);
});

// ---------- "more" menu ----------

function showMore(open) {
  const panel = $("#more-panel"), button = $("#more-btn");
  // Closing hides the control in use, so focus goes back to the button that opened the menu.
  if (!open && panel.contains(document.activeElement)) button.focus();
  panel.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
}
// The toolbar can wrap to more rows, so whatever opens under it follows its real height.
new ResizeObserver(() => {
  const tools = $(".stage .tools");
  $(".stage").style.setProperty("--tools-end", `${tools.offsetTop + tools.offsetHeight + 8}px`);
}).observe($(".stage .tools"));
$("#more-btn").addEventListener("click", () => showMore($("#more-panel").hidden));
// Capture: the menu closes first, and then the tool itself runs and may move focus elsewhere.
$("#more-panel").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) showMore(false); }, true);
document.addEventListener("pointerdown", (e) => { if (!$("#more-panel").hidden && !e.target.closest("#more-panel, #more-btn")) showMore(false); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $("#more-panel").hidden) return;
  e.preventDefault();
  showMore(false);
});

// ---------- exploded view ----------

function setExplode(patch, instant = false) {
  const before = S.explode;
  S = { ...S, explode: { ...before, ...patch } };
  const opening = S.explode.on && !before.on;
  renderExplode();  // first, so the free area is measured with the controls in place
  const stage = $(".stage").getBoundingClientRect();
  const covered = opening ? { top: ($(".stage .tools").getBoundingClientRect().bottom - stage.top) / stage.height,
    bottom: (stage.bottom - $("#explode-panel").getBoundingClientRect().top) / stage.height } : null;
  viewer.setExplode({ ...S.explode, reframe: opening, covered }, instant);
  // Sample clothes are left out of the view while the wardrobe is in parts.
  if (S.samples && before.on !== S.explode.on) render();
}
function renderExplode() {
  const { on, amount, step, highlight } = S.explode;
  $("#explode-btn").setAttribute("aria-pressed", String(on));
  $("#explode-panel").hidden = !on;
  $(".stage").classList.toggle("exploded", on);
  $("#lighting-panel").hidden = !S.lighting || on;
  if (!on) return;
  const kinds = viewer.parts.map((part) => part.kind), steps = stepsOf(kinds), at = steps.indexOf(step);
  $("#explode-status").textContent = at < 0 ? he("explode_all")
    : `${he("explode_step")} ${at + 1} ${he("explode_of")} ${steps.length}: ${he(`explode_step_${BUILD_STEPS[step]}`)}`;
  // Not "disabled": a disabled button would drop keyboard focus in the middle of the steps.
  $("#explode-prev").setAttribute("aria-disabled", String(at < 0));
  $("#explode-next").setAttribute("aria-disabled", String(at === steps.length - 1));
  $("#explode-amount").value = Math.round(amount * 100);
  $("#explode-amount-value").textContent = `${Math.round(amount * 100)}%`;
  const focused = document.activeElement?.dataset?.part;
  $("#explode-parts").innerHTML = countParts(kinds).filter((row) => at < 0 || row.step === step)
    .map(({ kind, count }) => `<button type="button" class="chip" data-part="${kind}" aria-pressed="${kind === highlight}">${he(`part_${kind}`)} ×${count}</button>`).join("");
  if (focused) $(`#explode-parts [data-part="${focused}"]`)?.focus();
}
$("#explode-btn").addEventListener("click", () => { showMore(false); setExplode({ on: !S.explode.on, amount: 1, step: null, highlight: null }); });
$("#explode-amount").addEventListener("input", (e) => setExplode({ amount: Number(e.target.value) / 100 }, true));
for (const [id, move] of [["prev", -1], ["next", 1]]) {
  $(`#explode-${id}`).addEventListener("click", (e) => {
    if (e.currentTarget.getAttribute("aria-disabled") === "true") return;
    const steps = stepsOf(viewer.parts.map((part) => part.kind)), at = steps.indexOf(S.explode.step) + move;
    setExplode({ step: at < 0 ? null : steps[at], highlight: null });
  });
}
$("#explode-parts").addEventListener("click", (e) => {
  const kind = e.target.closest("[data-part]")?.dataset.part;
  if (kind) setExplode({ highlight: S.explode.highlight === kind ? null : kind });
});
function toggleLighting() {
  S = { ...S, lighting: !S.lighting };
  $("#lighting-btn").setAttribute("aria-pressed", String(S.lighting));
  $("#lighting-panel").hidden = !S.lighting || S.explode.on;
  viewer.setLighting(S.lighting);
}
$("#lighting-btn").addEventListener("click", toggleLighting);
$("#lighting-off").addEventListener("click", () => { toggleLighting(); $("#more-btn").focus(); });
function updateLampStyle() {
  const size = Number($("#light-size").value), intensity = Number($("#light-intensity").value);
  const position = Number($("#light-position").value), shadow = Number($("#light-shadow").value);
  $("#light-size-value").textContent = `${size}%`;
  $("#light-intensity-value").textContent = `${intensity}%`;
  $("#light-position-value").textContent = position === 0 ? (he("designer_js_0237")) : `${Math.abs(position)}% ${position < 0 ? (he("designer_js_0238")) : (he("designer_js_0239"))}`;
  $("#light-shadow-value").textContent = `${shadow}%`;
  viewer.setLampStyle({ color: $("#light-color").value, shape: $("#light-shape").value, size, intensity, shadow });
  viewer.setLampPosition($("#light-target").value, position);
}
function renderLampTargets(data) {
  const select = $("#light-target"), previous = select.value;
  const options = [];
  data.walls.forEach((wall, wi) => wall.cells.forEach((cell, ci) => {
    for (let s = 1; s <= cell.shelves; s++) options.push({ id: `${wi}:${ci}:${s}`, name: `${he("designer_js_0240")}${wi + 1} · ${he("designer_js_0200")}${ci + 1} · ${he("designer_js_0241")}${s} ${he("designer_js_0242")}` });
  }));
  select.replaceChildren(...options.map(({ id, name }) => new Option(name, id)));
  if (options.some(({ id }) => id === previous)) select.value = previous;
  select.disabled = options.length === 0;
  $("#light-position").disabled = options.length === 0;
  syncLampPosition();
}
function syncLampPosition() {
  viewer.setSelectedLamp($("#light-target").value);
  const position = viewer.lampPositions.get($("#light-target").value) || 0;
  $("#light-position").value = position;
  $("#light-position-value").textContent = position === 0 ? (he("designer_js_0237")) : `${Math.abs(position)}% ${position < 0 ? (he("designer_js_0238")) : (he("designer_js_0239"))}`;
}
$("#light-target").addEventListener("change", syncLampPosition);
for (const id of ["light-color", "light-shape", "light-size", "light-intensity", "light-position", "light-shadow"]) {
  $(`#${id}`).addEventListener(id === "light-color" || id === "light-shape" ? "change" : "input", updateLampStyle);
}
$("#fit-btn").addEventListener("click", () => viewer.fit());
$("#samples-btn").addEventListener("click", () => set({ samples: !S.samples }));
$("#sample-add").addEventListener("click", () => {
  $("#sample-status").textContent = viewer.addSample($("#sample-type").value) ? (he("designer_js_0243")) : (he("designer_js_0244"));
  render();
});
$("#sample-remove").addEventListener("click", () => {
  $("#sample-status").textContent = viewer.removeSample() ? (he("designer_js_0245")) : (he("designer_js_0246"));
  render();
});

async function exportWardrobe(format, button) {
  if (!viewer || !S.view) return;
  button.disabled = true;
  let model;
  try {
    await queue;
    model = viewer.exportModel();
    const exporter = format === "glb"
      ? new (await import("three/addons/exporters/GLTFExporter.js")).GLTFExporter()
      : new (await import("three/addons/exporters/USDZExporter.js")).USDZExporter();
    const bytes = await exporter.parseAsync(model, format === "glb" ? { binary: true } : {});
    const url = URL.createObjectURL(new Blob([bytes], { type: format === "glb" ? "model/gltf-binary" : "model/vnd.usdz+zip" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `wardrobe.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    toast((he("designer_js_0247")));
    console.error("Wardrobe export failed", error);
  } finally {
    model?.traverse((part) => { if (part.isMesh) part.material.dispose(); });
    button.disabled = false;
  }
}

for (const format of ["glb", "usdz"]) {
  $(`#export-${format}`).addEventListener("click", (event) => exportWardrobe(format, event.currentTarget));
}

let quickLookUrl;
$("#ar-start").addEventListener("click", async () => {
  const button = $("#ar-start"), status = $("#ar-status"), link = $("#ar-quicklook");
  if (!viewer || !S.view) return;
  button.disabled = true;
  let model;
  try {
    await queue;
    if (quickLookUrl) URL.revokeObjectURL(quickLookUrl);
    link.hidden = true;
    model = viewer.exportModel();
    const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (apple && document.createElement("a").relList.supports?.("ar")) {
      const { USDZExporter } = await import("three/addons/exporters/USDZExporter.js");
      const bytes = await new USDZExporter().parseAsync(model);
      quickLookUrl = URL.createObjectURL(new Blob([bytes], { type: "model/vnd.usdz+zip" }));
      link.href = `${quickLookUrl}#allowsContentScaling=0`;
      link.hidden = false;
      status.textContent = (he("designer_js_0248"));
    } else if (navigator.xr && await navigator.xr.isSessionSupported("immersive-ar")) {
      // Placement owns the model until the session ends.
      await startRoomPlacement(model, (message) => { status.textContent = message; });
    } else {
      status.textContent = (he("designer_js_0249"));
    }
  } catch (error) {
    status.textContent = (he("designer_js_0250"));
    console.error("Room placement failed", error);
  } finally {
    model?.traverse((part) => { if (part.isMesh) part.material.dispose(); });
    button.disabled = false;
  }
});

$("#assembly-start").addEventListener("click", () => {
  if (S.explode.on) setExplode({ on: false }, true);
  const skip = $("#assembly-skip"), status = $("#assembly-status");
  const playing = viewer.playAssembly(() => {
    skip.hidden = true;
    status.textContent = (he("designer_js_0251"));
  });
  if (playing) {
    skip.hidden = false;
    status.textContent = (he("designer_js_0252"));
  }
});
$("#assembly-skip").addEventListener("click", () => {
  viewer.finishAssembly();
  $("#assembly-status").textContent = (he("designer_js_0251"));
  $("#assembly-skip").hidden = true;
});

let shareUrl;
$("#share-image").addEventListener("click", async () => {
  if (!viewer || !S.view) return;
  const button = $("#share-image");
  button.disabled = true;
  try {
    await queue;
    const { data, quote } = S.view;
    const widths = data.walls.map((wall) => wall.width / 10).join(" / ");
    const dimensions = `${he("designer_js_0253")}${widths} · ${he("designer_js_0254")}${data.height / 10} · ${he("designer_js_0255")}${data.depth / 10} ${he("designer_js_0256")}`;
    const price = quote.available ? `${he("designer_js_0257")}${money(quote.total, quote.currency)}` : (he("catalog_js_0154"));
    const blob = await viewer.shareImage({ dimensions, price, example: quote.available && quote.example });
    if (shareUrl) URL.revokeObjectURL(shareUrl);
    shareUrl = URL.createObjectURL(blob);
    $("#share-img").src = shareUrl;
    $("#share-download").href = shareUrl;
    $("#share-preview").showModal();
  } catch (error) {
    console.error("Share image failed", error);
    toast((he("designer_js_0258")));
  } finally {
    button.disabled = false;
  }
});
$("#share-close").addEventListener("click", () => $("#share-preview").close());
$("#share-preview").addEventListener("close", () => {
  if (shareUrl) URL.revokeObjectURL(shareUrl);
  shareUrl = null;
  $("#share-img").removeAttribute("src");
  $("#share-download").removeAttribute("href");
});

start().catch(async (err) => {
  if (err.status === 401) { await authModal("login"); location.reload(); return; }
  $("#panel").innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div><p><a href="index.html">${he("designer_js_0259")}</a></p>`;
});
