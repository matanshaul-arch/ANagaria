// Designer controller. One configuration state (the server's latest view) drives panel, price, 3D and Noa (FR-09).
import { api, auth, guest } from "./api.js";
import { createChat } from "./chat.js";
import { clampHour, DAY_END, DAY_START, hourLabel, hourName, isNight, MOMENTS, NOON, PLAY_MS, playHour } from "./daylight.js";
import { appliedHTML, askItems, offerHTML } from "./packing.js";
import { listItems, verdict } from "./packing-text.js";
import { renderPrice, renderStep, STEPS } from "./panel.js";
import { MAX_CM, MIN_CM, parseHeight, reachList, reachOf, reachText, tooHigh } from "./reach.js";
import { suggestionsFor } from "./suggestions.js";
import { announce, authModal, elevationSVG, esc, LOGO, modal, money, mountA11y, specRows, specTable, toast } from "./ui.js";
import { maybeStartTour, startTour } from "./tour.js";
import { cellParts, touchText } from "./openings.js";
import { saveImage } from "./share-image.js";
import { setupRoomExport } from "./room-export.js";
import { createSounds, soundsOf } from "./sounds.js";
import { setupSurprise } from "./surprise-ui.js";
import { createTogether, takeInvite } from "./together.js";
import { setupToolsMenu } from "./tools-menu.js";
import { createTimeMachine } from "./timemachine.js";
import { watchReactions } from "./reactions.js";
import { Viewer } from "./viewer3d.js";
import { MagicShow } from "./magic-show.js";
import { parseCommand } from "./voice-commands.js";
import { setupHandPanel } from "./hand-panel.js";

const params = new URLSearchParams(location.search);
const $ = (sel) => document.querySelector(sel);
const orderMode = auth.user?.role === "admin" && params.get("order") ? Number(params.get("order")) : null;

let S = { view: null, options: null, step: Number(params.get("step")) || 1, visited: new Set([1]), selected: null,
          mode: "wood", doorsOpen: true, clothes: true, hour: NOON, dayHour: NOON, sky: false, order: null, materials: {} };
const set = (patch) => { S = { ...S, ...patch }; render(); };

const sounds = createSounds();  // off on every visit, until the user turns it on
let catFound = false;
let spark = true;  // sparks and the whispering drawer (task 22); the hall around a walking visitor is `magic`
try { spark = localStorage.getItem("magic") !== "off"; } catch { /* private mode: the default */ }
// Task 24: { plan, version, state: "offer" | "applied", undo }. It belongs to one version, so any other edit ends it.
// packBusy: a suggestion is being computed or applied, so its buttons rest.
let pack = null, packBusy = false, packItems = {};
let viewer, chat, show, timeMachine, queue = Promise.resolve();
// Designing together: `remoteRev` counts changes that arrived from someone else, `partner` is an invited visitor.
let together, peers = [], partner = false, remoteRev = 0, refreshing = false;

// ---------- server state ----------

function change(op, args) {
  if (timeMachine?.busy()) return queue;  // an older version is on screen
  show?.stop();
  // Serialize edits so each one is applied on top of the version the previous one produced.
  const seen = remoteRev;
  queue = queue.then(async () => {
    // The args were computed from what was on screen. If someone else's change arrived since, sending them
    // with the new version number would overwrite it without a conflict.
    if (seen !== remoteRev) { toast("העיצוב השתנה בינתיים, נסו שוב"); return render(); }
    try {
      const view = await api(`/configurations/${S.view.id}`, { method: "PATCH", configId: S.view.id,
        body: { expected_version: S.view.version, op, args } });
      set({ view });
    } catch (err) {
      toast(err.message);
      if (err.status === 409) await reload();
      else render();  // restore inputs to the server's values
      return false;
    }
    return true;
  });
  return queue;
}

// Before the time machine shows the past: nothing else stays open on top of it (task 30).
function leaveForPast() {
  show?.stop();
  viewer.exitWalk();
  viewer.clearSpotlight();
  viewer.handWand?.clear();
  surprise.close();
  dropOffer();
  $("#reach").hidden = true;
  $("#reach-btn").setAttribute("aria-expanded", "false");
  showReach();
}

// Several operations as one step (task 28): the screen is redrawn once, after the last one.
function changeMany(ops) {
  const seen = remoteRev;
  const done = queue.then(async () => {
    if (seen !== remoteRev) { toast("העיצוב השתנה בינתיים, נסו שוב"); render(); return "conflict"; }
    try {
      for (const [op, args] of ops) {
        const view = await api(`/configurations/${S.view.id}`, { method: "PATCH", configId: S.view.id,
          body: { expected_version: S.view.version, op, args } });
        S = { ...S, view };
      }
      return "saved";
    } catch (err) {
      toast(err.message);
      if (err.status !== 409) return "failed";
      await reload();
      return "conflict";
    } finally {
      render();
    }
  });
  queue = done;
  return done;
}

async function reload() {
  try {
    const view = await api(`/configurations/${S.view.id}`, { configId: S.view.id });
    if (view.version !== S.view.version) remoteRev++;
    const selected = view.data.walls[S.selected?.wall]?.cells[S.selected.cell] ? S.selected : null;  // the cell may be gone
    // Replacing a half-typed field makes the browser fire "change", which would send the old value over theirs.
    const field = document.activeElement;
    if (view.version !== S.view.version && field?.matches("[data-dim]") && field.value !== field.defaultValue) {
      toast("העיצוב השתנה בינתיים, הקלידו שוב");
    }
    refreshing = true;
    try { set({ view, selected }); } finally { refreshing = false; }
  } catch (err) { toast(err.message); }
}

// Queued behind local edits, so our own change is already in S.view and is not fetched again.
function onRemote({ version, locked }) {
  queue = queue.then(() => (version > S.view.version || locked !== S.view.locked ? reload() : null));
}

async function start() {
  partner = Boolean(params.get("id")) && takeInvite(params.get("id"));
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
  viewer = new Viewer($(".stage"), { onCellClick: (cell) => {
    if (timeMachine.data()) return;  // the past is not editable
    set({ selected: cell, step: 2, visited: new Set([...S.visited, 2]) });
    document.dispatchEvent(new Event("designer-cell-selected"));
  }, onTouch, onCat,
    onMove: (move) => soundsOf(move).forEach((name) => sounds.play(name, move.size)) });
  timeMachine = createTimeMachine({ viewer, render, load: () => api(`/configurations/${S.view.id}/versions`, { configId: S.view.id }),
    before: async () => { chat.stop(); await chat.idle(); await queue; leaveForPast(); } });
  viewer.setMaterials(options.materials);
  show = new MagicShow(viewer, { run: runView, caption: showCaption, end: endShow });
  S = { ...S, options, view, visited, materials: Object.fromEntries(options.materials.map((m) => [m.code, m.name])) };
  chat = createChat($("#chat"), {
    getConfig: () => S.view, beforeSend: () => queue, onConfig: (view) => set({ view }), reload,
    materials: () => S.options.materials, constraints: () => S.options.constraints,
    applyPhoto: async ({ width_cm, height_cm, depth_cm, material }) => {  // only after the customer confirmed (task 6)
      if (!(await change("set_dimensions", { width: Math.round(width_cm * 10), height: Math.round(height_cm * 10),
        depth: Math.round(depth_cm * 10), wall: 0 }))) throw new Error("עדכון המידות נכשל.");
      if (material && !(await change("set_appearance", { material }))) throw new Error("המידות עודכנו אך עדכון החומר נכשל.");
    },
    selected: () => S.selected, suggestions, command, blocked: () => timeMachine.busy(),
    onFocus: (cell) => {
      if (!cell) return viewer.clearSpotlight();
      viewer.spotlight(cell);
    },
    onComparison: showComparison, previewDoors, canCompare: () => (!!orderMode || !S.view.locked) && !timeMachine.busy(),
  });
  if (partner) $("#chat").hidden = true;  // Noa costs money per message, so she stays with the owner
  if (!orderMode) {
    together = createTogether({ bar: $("#together-bar"), id: view.id, getWalls: () => S.view.data.walls.length,
      onVersion: onRemote, onPeers: (next) => { peers = next; viewer.setPeers(timeMachine.data() || pack?.state === "offer" ? [] : next); } });
    together.connect();
  }
  render();
  if (!orderMode && !partner) watchReactions({ viewer, walls: () => S.view.data.walls.length,
    load: () => api(`/configurations/${S.view.id}/reactions`, { configId: S.view.id }),
    clear: () => api(`/configurations/${S.view.id}/reactions`, { method: "DELETE", configId: S.view.id }) });
  if (!orderMode && !view.locked && !partner) maybeStartTour();  // the tour introduces things a partner does not have
}

let previewing = false;
async function previewDoors() {
  if (previewing) return;  // a double click opens one dialog
  previewing = true;
  try {
    await queue;
    const comparison = await api(`/configurations/${S.view.id}/compare`, { method: "POST", configId: S.view.id,
      body: { alternatives: [
        { label: "דלתות הזזה", op: "set_appearance", args: { doors: "sliding" } },
        { label: "ללא דלתות", op: "set_appearance", args: { doors: "none" } },
      ] } });
    await showComparison(comparison);
  } catch (err) { toast(err.message); } finally { previewing = false; }
}

async function showComparison(comparison) {
  // Noa's answer can arrive while another dialog or the tour is open: wait for it to close.
  while (document.querySelector(".modal-back, .tour-back")) await new Promise((r) => setTimeout(r, 200));
  const [a, b] = comparison.options;
  const priced = a.quote.available && b.quote.available;
  const diff = priced ? Math.abs(a.quote.total - b.quote.total) : null;
  const cards = comparison.options.map((o, i) => {
    const doors = o.data.doors, wood = S.options.materials.find((m) => m.code === o.data.material)?.color || "var(--oak)";
    const panels = doors === "none" ? "" : `<div class="compare-doors ${doors}" aria-hidden="true">
      ${Array.from({ length: o.data.walls.reduce((n, w) => n + w.cells.length, 0) }, () => "<i></i>").join("")}</div>`;
    return `<article class="compare-card"><h3>${esc(o.label)}</h3>
      <div class="compare-image" style="--wood:${esc(wood)}">${elevationSVG(o.data, { width: 300 })}${panels}</div>
      <p class="price">${o.quote.available ? esc(money(o.quote.total, o.quote.currency)) : "מחיר לא זמין"}</p>
      <dl>${specRows(o.data, S.materials).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(String(v))}</dd>`).join("")}</dl>
      ${o.issues.length ? `<p class="alert">${esc(o.issues.map(x => x.message).join(" · "))}</p>` : ""}
      <button class="btn primary" data-choice="${i}" aria-label="בחירת חלופה: ${esc(o.label)}" ${o.issues.length ? "disabled" : ""}>בחירת חלופה</button></article>`;
  }).join("");
  const choice = await modal(`<div class="compare-head"><h2>השוואת עיצובים</h2><button class="btn sm" data-cancel>ביטול</button></div><p>העיצוב הנוכחי יישאר כפי שהוא עד לבחירה.</p>
    <p>${priced ? `הפרש מחיר: ${esc(money(diff, a.quote.currency))}` : "לא ניתן לחשב הפרש מחיר כרגע"}</p>
    <div class="compare-grid">${cards}</div>`, (el, close) => {
    el.classList.add("compare-modal");
    el.querySelector("[data-cancel]").onclick = () => close(null);
    el.querySelectorAll("[data-choice]").forEach(btn => { btn.onclick = () => close(comparison.options[Number(btn.dataset.choice)]); });
  });
  if (!choice) return;
  queue = queue.then(async () => {  // in the edit queue, so a panel edit cannot collide with it
    try {
      const view = await api(`/configurations/${S.view.id}`, { method: "PATCH", configId: S.view.id,
        body: { expected_version: comparison.version, expected_total: choice.quote.total, op: choice.op, args: choice.args } });
      set({ view });
      toast("החלופה שנבחרה הוחלה על העיצוב");
    } catch (err) { toast(err.message); await reload(); }
  });
  await queue;
}

// ---------- rendering ----------

const suggestions = () => suggestionsFor({ view: S.view, step: S.step, selected: S.selected, orderMode,
  c: S.options?.constraints, materials: S.options?.materials });

// Re-rendering replaces the panel's buttons, so remember which control had focus and put focus back on its twin.
const FOCUS_ATTRS = ["data-act", "data-v", "data-field", "data-delta", "data-wall", "data-cell", "data-step", "data-fix"];
function focusKey(el) {
  if (!el || el === document.body || !el.closest("#panel, #price, #stepper, #issues")) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const attrs = FOCUS_ATTRS.filter((a) => el.hasAttribute(a));
  return attrs.length ? attrs.map((a) => `[${a}="${CSS.escape(el.getAttribute(a))}"]`).join("") : null;
}
function restoreFocus(key) {
  if (!key || (document.activeElement && document.activeElement !== document.body)) return;
  const target = document.querySelector(key);
  if (target && !target.disabled) return target.focus();
  const heading = $("#panel h1");  // the control is gone or disabled: land on the step heading, not the page top
  if (heading) { heading.tabIndex = -1; heading.focus(); }
}

let lastTotal;
function announcePrice(quote) {
  const total = quote.available ? quote.total : null;
  if (lastTotal !== undefined && total !== lastTotal) announce(total == null ? "אין מחיר לעיצוב הזה" : `המחיר עודכן: ${money(total, quote.currency)}`);
  lastTotal = total;
}

function describe(view) {
  const issues = view.issues.length ? `<p><strong>${view.issues.length} בעיות לתיקון:</strong> ${view.issues.map((i) => esc(i.message)).join(" · ")}</p>` : "";
  $("#describe-body").innerHTML = specTable(specRows(view.data, S.materials)) + issues;
}

function render() {
  if (!S.view) return;
  const focus = focusKey(document.activeElement);
  const { view, step } = S;
  if (pack && pack.version !== view.version) pack = null;
  const past = timeMachine.data();  // an older version on screen: display only, the design stays as it is
  $(".stage").classList.toggle("past", Boolean(past));
  const offer = !past && pack?.state === "offer" ? pack.plan : null;
  const locked = view.locked && !orderMode;
  $("#logo").innerHTML = LOGO;
  $("#stepper").innerHTML = STEPS.map((name, i) => {
    const n = i + 1, done = S.visited.has(n) && n !== step;
    return `<button type="button" data-step="${n}" ${n === step ? 'aria-current="step"' : ""} ${S.visited.has(n) ? "" : "disabled"}>
      <span class="n">${done ? "✓" : n}</span>${name}</button>`;
  }).join("");
  $("#save-state").textContent = orderMode ? `מצב נגר · הזמנה ${orderMode}` : view.locked ? "נשלח לבדיקה" : view.saved ? "נשמר באזור האישי" : "טיוטה, לא שמורה";
  $("#head-actions").innerHTML = orderMode ? `<a class="btn sm" href="admin.html?order=${orderMode}">חזרה להזמנה</a>`
    : partner ? `<span class="badge">מעצבים ביחד, כאורחים</span>`
    : view.locked ? `<a class="btn sm" href="account.html">לאזור האישי</a>` : `<button class="btn sm" data-act="save">שמירה</button>`;
  if (!orderMode && !partner) $("#head-actions").insertAdjacentHTML("beforeend", ` <button class="btn sm" data-act="share">שיתוף</button>` +
    (view.locked ? "" : ` <button class="btn sm" data-act="together">מעצבים ביחד</button>`));

  const quote = view.quote;
  // The picture first: the panel's buttons say what is open in it.
  viewer.update(past || (offer ? offer.data : view.data), S.options.constraints, { contents: past ? null : pack?.plan ?? null, selected: past ? null : S.selected, mode: S.mode, doorsOpen: S.doorsOpen, clothes: S.clothes, hour: S.hour, sky: S.sky,
    magic: spark, seed: String(view.id), cat: view.id, peers: past ? [] : peers, badCells: offer || past ? [] : view.issues.filter((i) => i.cell != null).map((i) => [i.wall, i.cell]) });
  S.doorsOpen = viewer.doorsOpen ?? S.doorsOpen;
  const home = viewer.catCell, cat = !!home && home.wall === S.selected?.wall && home.cell === S.selected?.cell;
  $("#panel").innerHTML = offer ? offerHTML(offer, quote, packBusy) : renderStep(step, { packed: pack ? appliedHTML(pack.plan, locked, packBusy) : "", packing: packBusy, data: view.data, c: S.options.constraints, options: S.options, selected: S.selected,
    issues: view.issues, quote, materials: S.materials, locked, cat,
    peek: cellOf() ? cellParts(viewer.open, view.data, S.options.constraints, S.selected.wall, S.selected.cell) : null, admin: auth.user?.role === "admin", orderMode, order: S.order });
  if (partner) $("#panel").querySelectorAll('[data-act="submit"], [data-act="catalog-save"], [data-act="pack-open"]').forEach((el) => el.remove());  // packing is the owner's
  if (partner) $("#time-btn").hidden = true;  // and so is the history
  $("#price").innerHTML = renderPrice(quote, step);
  $("#issues").innerHTML = view.issues.map((iss, i) => `<div class="issue-card"><p><strong>לא ניתן לייצר כך:</strong> ${esc(iss.message)}</p>
      ${iss.fix && !locked ? `<button class="btn primary sm" data-fix="${i}">${esc(iss.fix.label)}</button>` : ""}</div>`).join("");
  document.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === S.mode)));
  $("#doors-btn").textContent = S.doorsOpen ? "סגירת דלתות" : "פתיחת דלתות";
  $("#walk-btn").hidden = view.data.category !== "walkin";
  $("#clothes-btn").textContent = S.clothes ? "הסתרת בגדים" : "הצגת בגדים";
  const lines = S.mode === "lines";  // the line drawing has no lighting, so the switch rests there
  $("#light-btn").disabled = lines;
  $("#day-bar").hidden = lines;
  if (lines) stopDay();
  showHour();
  showReach();
  if (viewer.walking) showMagic();
  $("#sound-btn").setAttribute("aria-pressed", String(sounds.on));
  $("#spark-btn").setAttribute("aria-pressed", String(spark));
  $("#pack-banner").hidden = !offer;
  $("#surprise-btn").hidden = view.locked || !!orderMode;
  surprise.sync();
  describe(past ? { ...view, data: past } : view);
  announcePrice(quote);
  chat.refresh();
  together?.select(S.selected);
  restoreFocus(focus);
}

// ---------- actions ----------

const cellOf = () => S.selected && S.view.data.walls[S.selected.wall]?.cells[S.selected.cell];

/** One door or drawer was opened or closed, by a click in the picture or by a button in the panel. */
function onTouch(result) {
  const text = touchText(S.view.data, result);
  if (result.block) sounds.play("blocked");
  if (result.block || result.whisper) toast(text, 5000);  // read aloud too
  else announce(text);
  render();
}

/** Somebody found the cat. Only this visit remembers it. */
function onCat(what) {
  if (what === "asleep") return announce("החתול חזר לישון");
  if (catFound) return announce("החתול פקח עין");
  catFound = true;
  toast("מצאתם את החתול! הוא פקח עין", 4000);  // read aloud too
}

const goStep = (n) => { set({ step: n, visited: new Set([...S.visited, n]) }); announce(`שלב ${n} מתוך 4: ${STEPS[n - 1]}`); };

// Task 24: "pack my wardrobe". The server suggests; the design changes only when the customer accepts.
const focusPack = () => ($("#pack-title") || $('[data-act="pack-open"]'))?.focus();

async function openPack() {
  const items = await askItems(packItems);
  if (!items || packBusy) return;
  packItems = items;
  packBusy = true;
  render();
  try {
    await queue;  // suggest for the version the customer sees
    const plan = await api(`/configurations/${S.view.id}/packing`, { method: "POST", configId: S.view.id,
      body: { expected_version: S.view.version, items } });
    packBusy = false;
    if (S.step !== 2) return;  // the customer has moved on
    pack = { plan, version: plan.version, state: "offer" };
    set({ selected: null, clothes: true, doorsOpen: true, mode: "wood" });
    if (!pack) return toast("העיצוב השתנה בינתיים. אפשר לבקש הצעה חדשה");
    if (!$(".modal-back")) focusPack();
    announce(`הצעה, עוד לא הוחלה. ${verdict(plan)}`);
  } catch (err) {
    toast(err.message);
    if (err.status === 409) await reload();
  } finally {
    if (packBusy) {
      packBusy = false;
      render();
      if (S.step === 2 && !$(".modal-back")) focusPack();
    }
  }
}

const dropOffer = () => { if (!packBusy && pack?.state === "offer") { pack = null; render(); } };

/** Cells that change together, in one new version. next: what `pack` becomes. Resolves with whether they really changed. */
function changeCells(mine, cells, next) {
  packBusy = true;
  render();
  const job = queue.then(async () => {
    if (pack !== mine) {  // an edit that was already waiting came first
      toast("העיצוב השתנה בינתיים. אפשר לבקש הצעה חדשה");
      return false;
    }
    const { id, version } = S.view;
    let view;
    try {
      view = await api(`/configurations/${id}/cells`, { method: "PATCH", configId: id, body: { expected_version: version, cells } });
    } catch (err) {
      // The answer may be lost although the change was made, so look at the design itself.
      view = await api(`/configurations/${id}`, { configId: id }).catch(() => null);
      const made = view?.version === version + 1 && cells.every(({ wall, cell, ...want }) =>
        Object.entries(want).every(([k, v]) => view.data.walls[wall]?.cells[cell]?.[k] === v));
      if (!made) {
        toast(err.message);
        packBusy = false;
        if (view) set({ view });  // the same version keeps the offer or the undo, for another try
        else render();
        focusPack();
        return false;
      }
    }
    packBusy = false;
    pack = next && { ...next, version: view.version };
    set({ view });
    return true;
  }).finally(() => { if (packBusy) { packBusy = false; render(); } });
  queue = job;
  return job;
}

async function applyPack() {
  const mine = pack, walls = S.view.data.walls;
  if (mine?.state !== "offer") return;
  const cells = mine.plan.ops.map(({ args }) => args);
  const undo = cells.map(({ wall, cell }) => ({ wall, cell, ...walls[wall].cells[cell] }));
  if (!(await changeCells(mine, cells, { plan: mine.plan, state: "applied", undo }))) return;
  focusPack();
  if (spark) viewer.packIn();
  toast(mine.plan.fit === "partial" ? `הארון סודר. נשארו בחוץ: ${listItems(mine.plan.left)}` : "הארון סודר, ולכל פריט יש מקום");
}

async function undoPack() {
  if (pack?.state !== "applied" || !(await changeCells(pack, pack.undo, null))) return;
  $('[data-act="pack-open"]')?.focus();
  toast("החלוקה הקודמת חזרה");
}

async function ensureUser(reason) {
  return auth.user || (await authModal(reason));
}

async function shareDesign() {
  await queue;
  try {
    const result = await api(`/configurations/${S.view.id}/share`, { method: "POST", configId: S.view.id });
    const url = new URL("share.html", location.href);
    url.hash = result.token;
    await modal(`<h2>שיתוף לצפייה בלבד</h2><p>כל מי שיש לו את הקישור יוכל לצפות בגרסה הזו עד ${esc(new Date(result.expires * 1000).toLocaleDateString("he-IL"))}.</p>
      <label for="share-link">קישור שיתוף</label><input id="share-link" dir="ltr" readonly>
      <div><button class="btn primary" data-copy>העתקת קישור</button> <button class="btn" data-close>סגירה</button></div>`, (el, close) => {
      const input = el.querySelector("#share-link");
      input.value = url.href;
      el.querySelector("[data-close]").onclick = () => close(null);
      el.querySelector("[data-copy]").onclick = async () => {
        try { await navigator.clipboard.writeText(input.value); toast("הקישור הועתק"); }
        catch { input.focus(); input.select(); toast("אפשר להעתיק את הקישור ידנית"); }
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
    toast("העיצוב נשמר באזור האישי");
  } catch (err) { toast(err.message); }
}

async function submit() {
  const seen = remoteRev;
  if (!(await ensureUser("submit"))) return;
  await queue;
  if (seen !== remoteRev) return toast("העיצוב השתנה בינתיים. בדקו אותו ושלחו שוב.");
  try {
    const order = await api(`/configurations/${S.view.id}/submit`, { method: "POST", configId: S.view.id,
      body: { expected_version: S.view.version } });
    guest.drop(S.view.id);
    S = { ...S, order };
    await reload();
  } catch (err) {
    toast(err.message);
    await reload();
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
  const result = await modal(`<h2>שמירה כדגם בקטלוג</h2><form>
      <div class="field"><label for="m-title">שם הדגם</label><input id="m-title" name="title" required minlength="2"></div>
      <div class="field"><label for="m-desc">תיאור</label><textarea id="m-desc" name="description" rows="2"></textarea></div>
      <div class="field"><label for="m-price">מחיר קבוע (ריק = מחיר מחושב)</label><input id="m-price" name="price" type="number" min="0" dir="ltr"></div>
      <div style="display:flex;gap:10px"><button class="btn primary">שמירה</button><button class="btn" type="button" data-cancel>ביטול</button></div></form>`,
  (el, close) => {
    el.querySelector("[data-cancel]").onclick = () => close(null);
    el.querySelector("form").onsubmit = (e) => { e.preventDefault(); close(Object.fromEntries(new FormData(e.target))); };
  });
  if (!result) return;
  try {
    await api("/admin/catalog/models", { method: "POST", body: { config_id: S.view.id, title: result.title,
      description: result.description, fixed_price: result.price === "" ? null : Number(result.price) } });
    toast("הדגם נוסף לקטלוג");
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
  if (packBusy && pack && !["save", "share"].includes(t.dataset.act) && !t.dataset.mode) return;  // the design is changing right now
  if (t.dataset.step) { dropOffer(); return goStep(Number(t.dataset.step)); }
  if (t.dataset.fix) { const fix = S.view.issues[Number(t.dataset.fix)]?.fix; return fix && change(fix.op, fix.args); }
  if (t.dataset.mode) { set({ mode: t.dataset.mode }); return; }
  const v = t.dataset.v, cell = cellOf();
  if (!t.dataset.act.startsWith("pack-")) dropOffer();
  switch (t.dataset.act) {
    case "category": return change("set_category", { category: v, walls: v === "walkin" ? 2 : 1 });
    case "walls": return change("set_category", { category: "walkin", walls: Number(v) });
    case "template": return change("apply_template", { name: v });
    case "cell": return set({ selected: { wall: Number(t.dataset.wall), cell: Number(t.dataset.cell) } });
    case "kind": return cell && change("update_cell", { ...S.selected, kind: v });
    case "count": return cell && change("update_cell", { ...S.selected, [t.dataset.field]: cell[t.dataset.field] + Number(t.dataset.delta) });
    case "peek": {
      if (!cell) return;
      const [kind, index] = v.split(":");
      return viewer.touch({ kind, wall: S.selected.wall, cell: S.selected.cell, index: Number(index) });
    }
    case "pet-cat":
      if (viewer.assembling) viewer.skipAssembly();
      // Open everything, also a door that was closed by itself, so that there is something to see. Not around a walking visitor.
      if (!viewer.walking) { S = { ...S, doorsOpen: true }; viewer.setDoors(true); render(); }
      return viewer.petCat({ show: true });
    case "pack-open": return openPack();
    case "pack-cancel": dropOffer(); return $('[data-act="pack-open"]')?.focus();
    case "pack-apply": return applyPack();
    case "pack-undo": return undoPack();
    case "material": return change("set_appearance", { material: v });
    case "doors": return change("set_appearance", { doors: v });
    case "handle": return change("set_appearance", { handle: v });
    case "prev": return goStep(Math.max(1, S.step - 1));
    case "next": return goStep(Math.min(4, S.step + 1));
    case "save": return save();
    case "share": return shareDesign();
    case "together": return queue.then(() => together.invite()).then(render).catch((err) => toast(err.message));
    case "submit": return submit();
    case "revise": return revise();
    case "catalog-save": return saveToCatalog();
  }
});

document.addEventListener("change", (e) => {
  if (refreshing) return;
  if (e.target.matches("[data-dim]")) onDimension(e.target);
  if (e.target.matches('[data-act="mirror"]')) change("set_appearance", { mirror: e.target.checked });
});

$("#doors-btn").addEventListener("click", () => {
  const open = !S.doorsOpen;  // what the customer asked for, before a running show restores its own state
  show?.stop();
  setDoorsOpen(open);
});

// ---------- view commands (task 26): the same actions by voice, typing or button. Display only. ----------

function setDoorsOpen(open) {
  viewer.clearSpotlight();
  S = { ...S, doorsOpen: open };
  viewer.setDoors(open);
  render();
}

function runView(id) {
  if (id === "open" || id === "close") setDoorsOpen(id === "open");
  else if (id === "night") { set({ mode: "wood" }); pickHour(21, false); }  // the line drawing has no lighting
  else if (id === "day") { if (isNight(S.hour)) pickHour(S.dayHour, false); }
  else if (id === "rotate") viewer.move({ yaw: Math.PI / 6 });
  else if (id === "zoomIn") viewer.move({ zoom: 0.72 });
  else if (id === "zoomOut") viewer.move({ zoom: 1.38 });
  else if (id === "fit") viewer.fit();
}

let beforeShow = null;  // what the show changes and puts back
const showCaption = (text) => { const el = $("#magic-caption"); el.textContent = text; el.hidden = !text; };

function endShow(finished) {
  $("#show-btn").textContent = "✨ מופע קסם";
  if (finished) viewer.fit();  // a stopped show leaves the camera where the customer is steering it
  set({ hour: beforeShow.hour, sky: beforeShow.sky, mode: beforeShow.mode });
  setDoorsOpen(beforeShow.doorsOpen);
  if (beforeShow.version === S.view.version) { viewer.restore(beforeShow.open); render(); }  // also doors and drawers moved one by one
  announce(finished ? "המופע הסתיים" : "המופע נעצר");
}

function startShow() {
  show.stop();
  surprise.close();
  viewer.exitWalk();  // the show is a tour around the closet, from outside
  viewer.clearSpotlight();
  stopDay();
  dropOffer();
  beforeShow = { hour: S.hour, sky: S.sky, mode: S.mode, doorsOpen: S.doorsOpen, open: viewer.open, version: S.view.version };
  if (!show.play()) return false;
  $("#show-btn").textContent = "עצירת המופע";
  return true;
}
const CALM_REPLY = "האנימציות כבויות, אז בלי מופע: הדלתות פתוחות והאור דולק.";

/** Returns the reply for a view command, or null when the text is meant for Noa. */
function command(text) {
  const found = parseCommand(text);
  if (!viewer || !S.view) return null;
  if (!found) { show.stop(); return null; }
  if (found.id === "show") return startShow() ? found.reply : CALM_REPLY;
  else {
    show.stop();
    if (found.id === "stop") { stopDay(); viewer.halt(); }
    else { runView(found.id); show.puff(); }
  }
  return found.reply;
}

$("#show-btn").addEventListener("click", () => {
  if (!viewer) return;
  if (show.playing) return show.stop();
  announce(startShow() ? "המופע מתחיל" : CALM_REPLY);
});
// A screen reader may send only a click, and the panel and header are outside the view: they stop the show too.
document.addEventListener("click", (e) => {
  if (!e.target.closest?.("#chat, #show-btn, #doors-btn, #light-btn")) show?.stop();
}, { capture: true });
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { if (viewer) runView(b.dataset.view); }));
// Any other touch of the view or its buttons takes over from the show.
["pointerdown", "wheel", "keydown"].forEach((type) => $(".stage").addEventListener(type, (e) => {
  if (e.target.closest?.("#show-btn, #doors-btn, #light-btn") || (type === "keydown" && ["Tab", "Shift"].includes(e.key))) return;
  show?.stop();
}, { capture: true, passive: true }));

// "How it is built": display only, the design itself does not change. The stages change too fast to be read aloud,
// so the caption is hidden from screen readers and they get one message at the start and one at the end.
const STAGES = { body: "גוף", dividers: "מחיצות", shelves: "מדפים", drawers: "מגירות", doors: "דלתות" };
const BUILD_END = { done: "ההרכבה הסתיימה", skip: "ההרכבה דולגה, הארון מוצג במלואו" };
$("#build-btn").addEventListener("click", () => {
  if (!viewer) return;
  if (viewer.assembling) return viewer.skipAssembly();
  surprise.close();  // the assembly shows the doors too
  const btn = $("#build-btn"), caption = $("#build-stage"), walls = S.view.data.walls.length;
  S = { ...S, doorsOpen: true };  // the assembly always ends with the doors open
  viewer.setDoors(true);
  render();                       // so the panel's buttons already say what they will do then
  btn.textContent = "דילוג";
  caption.hidden = false;
  const kinds = viewer.assemble({
    onStage: ({ kind, wall }) => { caption.textContent = STAGES[kind] + (walls > 1 ? `, קיר ${wall + 1}` : ""); },
    onEnd: (reason) => {
      btn.textContent = "איך זה נבנה";
      caption.hidden = true;
      caption.textContent = "";
      if (BUILD_END[reason]) announce(BUILD_END[reason]);
    },
  });
  announce(`ההרכבה התחילה: ${kinds.map((k) => STAGES[k]).join(", ")}`);
});
$("#sound-btn").addEventListener("click", () => {
  const on = sounds.toggle();
  $("#sound-btn").setAttribute("aria-pressed", String(on));
  if (on) sounds.play("drawer-close");  // so the user hears what was turned on
});
$("#spark-btn").addEventListener("click", () => {
  spark = !spark;
  try { localStorage.setItem("magic", spark ? "on" : "off"); } catch { /* private mode: until the page closes */ }
  render();
});

// "Walk inside" a walk-in closet: display only, the design itself does not change.
const HINT = $("#stage-hint").textContent;
const WALK_HINT = "גררו כדי להסתכל · לחצו על הרצפה, גללו או השתמשו בחצים כדי ללכת · Escape ליציאה";
const WALK_KEYS = { ArrowUp: "forward", ArrowDown: "back", ArrowLeft: "left", ArrowRight: "right", PageUp: "up", PageDown: "down" };

// The enchanted hall around the visitor. Scenery only; the choice is remembered on this browser.
let magic = true;
try { magic = localStorage.getItem("enchanted") !== "off"; } catch { /* private mode: the default */ }
function showMagic() {
  viewer.setEnchanted(magic);
  $("#magic-btn").setAttribute("aria-pressed", String(magic));
  $("#magic-btn").disabled = S.mode === "lines";  // the line drawing has no scenery
  $(".stage").classList.toggle("enchanted", magic && viewer.walking && S.mode !== "lines");
}
$("#magic-btn").addEventListener("click", () => {
  magic = !magic;
  try { localStorage.setItem("enchanted", magic ? "on" : "off"); } catch { /* private mode: until the page closes */ }
  showMagic();
});

function enterWalk() {
  show?.stop();
  surprise.close();  // its card may be hiding the doors
  if ($("#hands-btn").getAttribute("aria-expanded") === "true") $("#hands-btn").click();  // hands steer the view from outside: the camera goes off
  viewer.skipAssembly();  // it ends with the doors open, so it has to end before they close
  const { data } = S.view, btn = $("#walk-btn"), look = $("#walk-look");
  if (!viewer.canWalk()) return toast("המעבר בין הקירות צר מדי לכניסה. הרחבת הקיר הראשי תפנה מקום.", 5000);
  const reopen = data.doors === "hinged" && S.doorsOpen;  // open leaves would fill the aisle
  const doors = (open) => {
    S = { ...S, doorsOpen: open };
    viewer.setDoors(open);
    $("#doors-btn").textContent = open ? "סגירת דלתות" : "פתיחת דלתות";
  };
  const was = { open: viewer.open, version: S.view.version };
  if (reopen) doors(false);
  const ui = (inside) => {
    $(".stage").classList.toggle("walking", inside);
    $("#walk-pad").hidden = $("#magic-btn").hidden = !inside;
    showMagic();
    btn.textContent = inside ? "יציאה מהחדר" : "כניסה פנימה";
    $("#stage-hint").textContent = inside ? WALK_HINT : HINT;
    look.hidden = true;
  };
  let first = true;
  viewer.enterWalk({
    onLook: (cell) => {
      const text = cell ? `מול ${S.view.data.walls.length > 1 ? `קיר ${cell.wall + 1}, ` : ""}תא ${cell.cell + 1}` : "";
      look.textContent = text;
      look.hidden = !text;
      if (text && !first) announce(text);  // the first one would cut the entry message short
      first = false;
    },
    onExit: (reason) => {
      const inside = $("#walk-pad").contains(document.activeElement) || [$(".stage"), $("#magic-btn")].includes(document.activeElement);  // what is about to be hidden
      ui(false);
      if (reopen) {
        doors(true);
        if (S.view.version === was.version) { viewer.restore(was.open); render(); }  // also the doors that were closed one by one
      }
      if (inside) btn.focus();
      if (reason === "update") toast("יצאתם מהחדר, כי אין בעיצוב החדש מקום לעמוד בו");
      else announce("יצאתם מחדר הארונות");
    },
  });
  ui(true);
  $(".stage").focus();
  announce(`נכנסתם לחדר הארונות. ${reopen ? "הדלתות נסגרו כדי לפנות מעבר. " : ""}חצים להליכה ולפנייה, Escape ליציאה.`);
}
$("#walk-btn").addEventListener("click", () => { if (viewer?.walking) viewer.exitWalk(); else if (S.view) enterWalk(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && viewer?.walking && !e.target.closest(".modal-back, .tour-back")
    && !document.querySelector(".modal-back, .tour-back")) viewer.exitWalk();
});
document.addEventListener("keyup", (e) => {
  if (WALK_KEYS[e.key]) viewer?.walkRelease(WALK_KEYS[e.key]);
  if (e.key === "Meta") viewer?.walkRelease();  // macOS sends no keyup for a key released while Command is down
});
window.addEventListener("blur", () => viewer?.walkRelease());
$(".stage").addEventListener("focusout", (e) => { if (!e.currentTarget.contains(e.relatedTarget)) viewer?.walkRelease(); });
const pressed = new Map();  // pointer id → direction, so lifting one finger does not stop the other
$("#walk-pad").addEventListener("pointerdown", (e) => {
  const dir = e.target.closest("[data-walk]")?.dataset.walk;
  if (!dir || e.button !== 0) return;
  pressed.set(e.pointerId, dir);
  viewer.walkPress(dir, true);
});
["pointerup", "pointercancel", "pointerleave"].forEach((type) => $("#walk-pad").addEventListener(type, (e) => {
  if (pressed.has(e.pointerId)) viewer?.walkRelease(pressed.get(e.pointerId));
  pressed.delete(e.pointerId);
}));
// Enter and Space on a button work like holding it with the mouse. Without this, key repeat would queue a click per repeat.
["keydown", "keyup"].forEach((type) => $("#walk-pad").addEventListener(type, (e) => {
  const dir = e.target.closest("[data-walk]")?.dataset.walk;
  if (!dir || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  if (type === "keyup") viewer.walkRelease(dir); else if (!e.repeat) viewer.walkPress(dir, true);
}));
$("#walk-pad").addEventListener("contextmenu", (e) => e.preventDefault());  // a long press walks, it does not open a menu
$("#walk-pad").addEventListener("click", (e) => {  // assistive technology: a click without a pointer
  const dir = e.target.closest("[data-walk]")?.dataset.walk;
  if (dir && e.detail === 0) viewer.walkPress(dir);
});

// "Surprise me" (task 28). The spinning pictures are display only; the result is saved through the server.
const surprise = setupSurprise($("#surprise-btn"), $(".stage"), {
  state: () => S,
  hasDesign: () => S.view.version > 1 || params.has("model") || S.view.data.model_id != null,
  settle: () => queue,
  lock: (on) => document.querySelectorAll(".stage, #panel, #price, #stepper, #chat, #head-actions").forEach((el) => { el.inert = on; }),
  peek: (on) => viewer.parts.filter((p) => p.kind === "doors").forEach((p) => p.objs.forEach((o) => { o.visible = !on; })),
  prepare: () => {
    if (viewer.assembling) viewer.skipAssembly();
    viewer.exitWalk();  // the spin is watched from outside
    viewer.clearSpotlight();
    viewer.handWand?.clear();
    dropOffer();
    S = { ...S, doorsOpen: true, selected: null };  // the inside is what changes
    viewer.setDoors(true);
  },
  preview: (data) => viewer.update(data, S.options.constraints, { mode: S.mode, doorsOpen: true, clothes: S.clothes,
    hour: S.hour, sky: S.sky, magic: spark, seed: String(S.view.id), cat: S.view.id }),
  apply: changeMany,
});
$("#clothes-btn").addEventListener("click", () => { S = { ...S, clothes: !S.clothes }; viewer.setClothes(S.clothes); render(); });

// "A day in ten seconds": display only, nothing is saved. `sky` stays off until the first use, so the regular view does not change.
const range = $("#day-hour"), CALM = matchMedia("(prefers-reduced-motion: reduce)");
const calm = () => CALM.matches || document.documentElement.classList.contains("a11y-calm");
let dayRun = 0;  // animation frame of the automatic day, 0 when it is not running

function showHour() {
  const hour = clampHour(S.hour), label = hourLabel(hour), night = isNight(S.hour);
  if (Number(range.value) !== hour) range.value = hour;
  // During the automatic day a screen reader hears only a change of name, not every quarter of an hour.
  if (!dayRun || !range.getAttribute("aria-valuetext")?.endsWith(hourName(hour))) range.setAttribute("aria-valuetext", label);
  range.parentElement.style.setProperty("--at", (hour - DAY_START) / (DAY_END - DAY_START));
  $("#day-label").textContent = label;
  $("#light-btn").setAttribute("aria-pressed", String(night));
  $(".stage").classList.toggle("night", night && S.mode !== "lines");
  $(".stage").classList.toggle("sky", S.sky && S.mode !== "lines");
  if (calm() && document.activeElement === $("#day-play")) range.focus();
  $("#day-play").hidden = calm();
}

function setHour(hour, instant = false) {
  if (!S.view) return;
  S = { ...S, hour, sky: true, dayHour: instant || isNight(hour) ? S.dayHour : hour };  // the automatic day is not a choice to return to
  viewer.setSky(true);
  viewer.setHour(hour, { instant });
  showHour();
}

function stopDay() {
  if (!dayRun) return;
  cancelAnimationFrame(dayRun);
  dayRun = 0;
  showHour();
  $("#day-play").textContent = "הפעלת יממה";
  $("#day-bar").classList.remove("playing");
}

/** A choice made by the visitor: it stops the automatic day. */
function pickHour(hour, say = true) {
  stopDay();
  setHour(clampHour(hour));
  if (say) announce(hourLabel(S.hour));
}

$("#day-moments").innerHTML = MOMENTS.map(([name, hour]) => `<button class="btn sm" type="button" data-hour="${hour}">${name}</button>`).join("");
$("#day-moments").addEventListener("click", (e) => { const b = e.target.closest("[data-hour]"); if (b) pickHour(Number(b.dataset.hour)); });
range.addEventListener("input", () => pickHour(Number(range.value), false));  // the slider itself is read aloud through aria-valuetext
range.addEventListener("keydown", (e) => {
  const by = { PageUp: 1, PageDown: -1 }[e.key];
  if (by) { e.preventDefault(); pickHour(Number(range.value) + by, false); }
});
$("#day-play").addEventListener("click", () => {
  if (!S.view) return;
  if (dayRun) { stopDay(); setHour(clampHour(S.hour), true); return announce(`נעצר בשעה ${hourLabel(S.hour)}`); }
  const back = S.dayHour;
  setHour(DAY_START);  // glide to dawn first (0.8 seconds, as any change of hour), then ten seconds of day
  S = { ...S, dayHour: back };
  const start = performance.now() + 800;
  const frame = (now) => {
    if (calm()) return pickHour(S.hour);  // motion was turned off in the middle
    if (now >= start) setHour(playHour(now - start), true);
    if (now - start >= PLAY_MS) { stopDay(); return announce(`היממה הסתיימה. ${hourLabel(S.hour)}`); }
    dayRun = requestAnimationFrame(frame);
  };
  $("#day-play").textContent = "עצירה";
  $("#day-bar").classList.add("playing");
  announce("היממה התחילה, עשר שניות מבוקר עד לילה");
  dayRun = requestAnimationFrame(frame);
});
CALM.addEventListener("change", showHour);
new MutationObserver(showHour).observe(document.documentElement, { attributeFilter: ["class"] });
$("#light-btn").addEventListener("click", () => {
  const night = isNight(S.hour);  // what was asked for, before a running show puts the light back
  show?.stop();
  pickHour(night ? S.dayHour : 21, false);
});

// "What can I reach?": display only. The height lives in the input alone: not in S, the address, storage or any request.
const reachCm = $("#reach-cm"), reachStool = $("#reach-stool");
let reachFramed = false;  // the camera makes room once per opening, not on every correction of the number
let reachKey = "";  // what the 3D view shows now, so a render that changes nothing does not rebuild it

function showReach() {
  if (!S.view) return;
  const open = !$("#reach").hidden, cm = open ? parseHeight(reachCm.value) : null, stool = reachStool.getAttribute("aria-pressed") === "true";
  const data = pack?.state === "offer" ? pack.plan.data : S.view.data, c = S.options.constraints;  // what the picture shows
  const items = cm ? tooHigh(data, c, reachOf(cm, stool)) : [];
  const saved = cm && stool ? tooHigh(data, c, reachOf(cm)).length - items.length : 0;
  const text = cm ? reachText(items, reachOf(cm, stool)) + (saved ? ` השרפרף הוסיף ${saved === 1 ? "פריט אחד" : `${saved} פריטים`} להישג היד.` : "") : `הקלידו גובה בין ${MIN_CM} ל־${MAX_CM} ס״מ.`;
  if ($("#reach-text").textContent !== text) $("#reach-text").textContent = text;  // role="status" reads every change aloud
  $("#reach-more").hidden = !items.length;
  $("#reach-list").innerHTML = reachList(items, data.walls.length).map((line) => `<li>${esc(line)}</li>`).join("");
  reachStool.disabled = !cm;
  const key = cm ? `${cm}:${stool}` : "";
  if (key !== reachKey) viewer.setReach(cm ? { cm, stool } : null);
  reachKey = key;
  if (cm && !reachFramed) { reachFramed = true; viewer.frame(); }
}

$("#reach-btn").addEventListener("click", () => {
  if (!S.view) return;
  const open = $("#reach").hidden;
  $("#reach").hidden = !open;
  $("#reach-btn").setAttribute("aria-expanded", String(open));
  reachFramed = false;
  if (open) { S = { ...S, doorsOpen: true }; viewer.setDoors(true); render(); }  // closed doors would hide the marks
  showReach();
  if (open) reachCm.focus();
});
reachCm.addEventListener("input", () => { reachCm.removeAttribute("aria-invalid"); showReach(); });
reachCm.addEventListener("change", () => { if (reachCm.value !== "" || reachCm.validity.badInput) reachCm.setAttribute("aria-invalid", String(!parseHeight(reachCm.value))); });
reachStool.addEventListener("click", () => { reachStool.setAttribute("aria-pressed", String(reachStool.getAttribute("aria-pressed") !== "true")); showReach(); });
setupRoomExport({ getViewer: () => viewer, ready: () => queue });
$("#fit-btn").addEventListener("click", () => viewer.fit());
$("#photo-btn").addEventListener("click", async (e) => {
  if (!S.view) return;
  dropOffer();  // the picture shows the real design, with its own price
  const btn = e.currentTarget;
  btn.disabled = true;
  surprise.close();  // the picture shows the doors
  try {
    await queue;  // the image shows the latest saved state, with its price
    const result = await saveImage(viewer, S.view, S.materials);
    if (result === "downloaded") toast("התמונה נשמרה");
  } catch (err) { toast(err.message || "לא הצלחנו לשמור את התמונה"); }
  finally { btn.disabled = timeMachine.busy(); }
});
$("#tour-btn").addEventListener("click", () => { viewer?.exitWalk(); startTour(); });  // the tour points at the regular view
setupToolsMenu();

// Hand control (task 27): the same view changes as mouse and keys, never the design.
// It stands still under a dialog, the guided tour or the surprise spin, which make the page behind them inert.
const handsBlocked = () => !viewer || viewer.assembling || viewer.walking || $(".stage").closest("[inert]") || document.querySelector(".modal-back");
setupHandPanel($("#hands-btn"), $("#hands-panel"), $(".stage"), {
  viewer: () => viewer,
  data: () => timeMachine.data() ?? S.view.data,
  fit: () => viewer?.fit(),
  // A hand does not interrupt "how it is built".
  rotate: (yaw) => { if (!handsBlocked()) { show?.stop(); viewer.nudge({ yaw }); } },
  zoom: (zoom) => { if (!handsBlocked()) { show?.stop(); viewer.nudge({ zoom }); } },
  doors: (open) => {
    if (handsBlocked() || !S.view || S.doorsOpen === open) return;
    show?.stop();
    viewer.clearSpotlight();
    S = { ...S, doorsOpen: open };
    viewer.setDoors(open);
    $("#doors-btn").textContent = open ? "סגירת דלתות" : "פתיחת דלתות";  // no full redraw: a half-typed field stays
  },
});

// Keyboard alternative to dragging the 3D view (WCAG 2.5.7). Only when the stage itself has focus.
const KEYS = { ArrowLeft: { yaw: -0.15 }, ArrowRight: { yaw: 0.15 }, ArrowUp: { pitch: -0.1 }, ArrowDown: { pitch: 0.1 },
               "+": { zoom: 0.85 }, "=": { zoom: 0.85 }, "-": { zoom: 1.18 }, _: { zoom: 1.18 } };
$(".stage").addEventListener("keydown", (e) => {
  if (!viewer) return;
  if (viewer.walking && WALK_KEYS[e.key] && !e.metaKey && !e.ctrlKey && !e.altKey && (e.target === e.currentTarget || e.target.closest("#walk-pad"))) {
    e.preventDefault();
    if (!e.repeat) viewer.walkPress(WALK_KEYS[e.key], true);
    return;
  }
  if (e.target !== e.currentTarget) return;
  if (e.key === "0") { e.preventDefault(); return viewer.fit(); }
  if (KEYS[e.key] && !viewer.walking) { e.preventDefault(); viewer.nudge(KEYS[e.key]); }
});
mountA11y();

start().catch((err) => {
  $("#panel").innerHTML = `<div class="alert" role="alert">${esc(err.message)}</div><p><a href="index.html">חזרה לדף הבית</a></p>`;
});
