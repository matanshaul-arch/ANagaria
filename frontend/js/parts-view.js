// Task 34, carpenter only: the A4 sheet of stickers, and the page a scanned sticker opens.
// The QR holds the order number, the two version numbers and the board's code. Nothing about the customer.
import { api } from "./api.js";
import { allPieces, describe, findPiece, partBox } from "./parts.js";
import { esc, materialNames } from "./ui.js";
import qrcode from "./vendor/qrcode.js";
import { HE } from "./strings.he.js";

const PER_SHEET = 24;  // 3 × 8 labels of 70 × 37 mm
const link = (cut, code) => new URL(`admin.html?order=${cut.order_id}&v=${cut.version}&r=${cut.constraints_version}&part=${code}`, location.href).href;
const cutlistHref = (id) => `admin.html?order=${encodeURIComponent(id)}&cutlist=1`;

const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* the page works without it */ } };

function qrSvg(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), quiet = 2;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 2 * quiet} ${n + 2 * quiet}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#000" d="${d}"/></svg>`;
}

async function cutlist(view, id) {
  try {
    const cut = await api(`/admin/orders/${encodeURIComponent(id)}/cutlist`);
    if (cut.available) return cut;
    view.innerHTML = `<div class="alert" role="alert">${HE.partsView1}</div>`;
  } catch (err) {
    if (err.status === 401) { location.reload(); return null; }  // signed out meanwhile: show the login, same address
    view.innerHTML = `<a class="small" href="admin.html">→ ${HE.admin24}</a><div class="alert" role="alert">${esc(err.message)}</div>`;
  }
  return null;
}

/** "Type the code" for a sticker that will not scan. */
export function codeForm(box, cut) {
  box.innerHTML = `<form class="code-form"><div class="field"><label for="code">${HE.partsView2}</label>
    <input id="code" dir="ltr" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="W1-C1-SH1"></div>
    <button class="btn" type="submit">${HE.partsView3}</button><p class="err" role="alert"></p></form>`;
  box.querySelector("form").addEventListener("submit", (e) => {
    e.preventDefault();
    const found = findPiece(allPieces(cut), box.querySelector("input").value);
    if (found) location.href = link(cut, found.code);
    else box.querySelector(".err").textContent = HE.partsView4;
  });
}

// ---------- stickers ----------

export async function stickersView(view, id) {
  const cut = await cutlist(view, id);
  if (!cut) return;
  const names = await materialNames();
  const pieces = allPieces(cut);
  const label = (p, i) => {
    const b = p.board, mat = b.material_label || names[b.material] || b.material;
    return `<div class="sticker" data-code="${p.code}">${qrSvg(link(cut, p.code))}<div>
      <strong>${esc(b.label)}</strong>
      <div dir="ltr" class="size">${b.length} × ${b.width}</div>
      <div>${esc(mat)} · ${b.thickness} ${HE.nesting10}</div>
      <div>${esc(describe(cut.design, p))}</div>
      <div dir="ltr" class="code">${p.code}</div>
      <div>${HE.account27} ${cut.order_id} · ${i + 1} ${HE.catalog34} ${pieces.length}</div></div></div>`;
  };
  view.removeAttribute("aria-live");  // or every sheet would be read out on each redraw
  document.body.classList.add("stickers");
  const page = document.createElement("style");  // only this view prints to the edges of the paper
  page.textContent = "@page { size: A4; margin: 0; }";
  document.head.append(page);
  view.innerHTML = `<div class="no-print"><a class="small" href="${cutlistHref(id)}">→ ${HE.partsView6}</a>
      <h2 class="view-title">${HE.partsView7} ${cut.order_id} · ${HE.account7} ${cut.version}</h2>
      <p class="small">${pieces.length} ${HE.partsView8}</p>
      ${["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
        ? `<div class="alert" role="alert">${HE.partsView5}</div>` : ""}
      <div class="stickers-bar"><div class="field"><label for="first">${HE.partsView9}</label>
        <input id="first" type="number" min="1" max="${PER_SHEET}" value="1" inputmode="numeric" dir="ltr"></div>
        <button class="btn primary" data-print>${HE.admin19}</button></div></div>
    <div class="sheets"></div>`;
  const first = view.querySelector("#first"), sheets = view.querySelector(".sheets");
  const draw = () => {
    const skip = Math.min(PER_SHEET, Math.max(1, Math.round(Number(first.value)) || 1)) - 1;
    const cells = [...Array(skip).fill(`<div class="sticker blank"></div>`), ...pieces.map(label)];
    const count = Math.ceil(cells.length / PER_SHEET);
    sheets.innerHTML = Array.from({ length: count }, (_, i) =>
      `<section class="sheet" aria-label="${HE.partsView10} ${i + 1} ${HE.catalog34} ${count}">${cells.slice(i * PER_SHEET, (i + 1) * PER_SHEET).join("")}</section>`).join("");
  };
  draw();
  first.addEventListener("input", draw);
  view.querySelector("[data-print]").addEventListener("click", () => print());
}

// ---------- the scanned board ----------

/** Front view of one wall, for a browser without 3D. */
function flatSvg(data, constraints, pieces, target) {
  const W = data.walls[target.wall].width, H = data.height;
  const rects = pieces.filter((p) => p.wall === target.wall && (p.code === target.code || (p.kind !== "door" && p.kind !== "back")))
    .sort((a, b) => (a.code === target.code) - (b.code === target.code))
    .map((p) => {
      const { at: [x, y], size: [w, h] } = partBox(data, constraints, p);
      return `<rect x="${x - w / 2}" y="${H - y - h / 2}" width="${w}" height="${h}" class="${p.code === target.code ? "lit" : ""}"/>`;
    }).join("");
  return `<svg class="flat" viewBox="-20 -20 ${W + 40} ${H + 40}" role="img" aria-label="${HE.partsView11}">${rects}</svg>`;
}

export async function partView(view, params) {
  view.removeAttribute("aria-live");  // the board's name has its own live region
  document.body.classList.add("part-page");
  const id = params.get("order");
  const cut = await cutlist(view, id);
  if (!cut) return;
  const pieces = allPieces(cut), data = cut.design, rules = cut.constraints;
  const head = `<a class="small" href="${cutlistHref(id)}">→ ${HE.partsView12}</a>`;
  const refuse = (message) => {
    view.innerHTML = `${head}<div class="alert" role="alert">${message}</div><div id="by-code"></div>`;
    codeForm(view.querySelector("#by-code"), cut);
  };
  let piece = findPiece(pieces, params.get("part"));
  const oldDesign = Number(params.get("v")) !== cut.version, oldRules = Number(params.get("r")) !== cut.constraints_version;
  if (oldDesign) return refuse(`${HE.partsView13} ${esc(params.get("v"))} ${HE.partsView14} ${cut.version}. ${HE.partsView15}`);
  // Only the number of sliding doors comes from the rules, so only their old stickers may point at another door.
  if (!piece || (oldRules && piece.kind === "door" && data.doors === "sliding")) return refuse(HE.partsView16);

  const options = await api("/catalog/options");
  const material = options.materials.find((m) => m.code === data.material) || { color: "#c9a26b", edge: "#8a6a42" };
  const names = Object.fromEntries(options.materials.map((m) => [m.code, m.name]));
  const key = `nagaria-assembled-${cut.order_id}-${cut.version}`;
  const marks = () => new Set(load(key, []).filter((code) => pieces.some((p) => p.code === code)));
  let done = marks();

  view.innerHTML = `${head}
    ${oldRules ? `<div class="alert" role="alert">${HE.partsView17}</div>` : ""}
    <div aria-live="polite"><h2 class="view-title" id="part-name"></h2><p id="part-size"></p><p id="part-where"></p></div>
    <div class="part-stage" id="stage"><span class="sparkle" aria-hidden="true" hidden></span></div>
    <div class="part-nav"><button class="btn" type="button" data-step="-1">${HE.panel52}</button>
      <button class="btn primary" type="button" id="mark"></button><button class="btn" type="button" data-step="1">${HE.panel53}</button>
      <button class="btn" type="button" data-turn="-1" aria-label="${HE.partsView18}">⟲</button>
      <button class="btn" type="button" data-turn="1" aria-label="${HE.partsView19}">⟳</button></div>
    <div class="assembly"><progress id="progress" max="${pieces.length}" aria-label="${HE.partsView20}"></progress>
      <p id="progress-text" role="status"></p>
      <label class="switch"><input type="checkbox" id="magic"> ${HE.partsView21}</label>
      <button class="btn sm" type="button" id="reset">${HE.partsView22}</button></div>
    <div id="by-code"></div>`;
  codeForm(view.querySelector("#by-code"), cut);

  const $ = (s) => view.querySelector(s);
  const stage = $("#stage"), sparkle = $(".sparkle"), magic = $("#magic");
  magic.checked = load("nagaria-part-sparks", true);
  let viewer = null;
  try {
    const { PartsViewer } = await import("./viewer3d.js");  // loads three.js only on this page
    viewer = new PartsViewer(stage, data, rules, pieces, material);
    viewer.onFrame = () => {
      sparkle.hidden = !magic.checked || viewer.still;
      if (sparkle.hidden) return;
      const { x, y } = viewer.spot();
      sparkle.style.transform = `translate(${x}px, ${y}px)`;
    };
  } catch (err) { console.warn("3D is not available", err); }

  const show = () => {
    const b = piece.board, assembled = done.has(piece.code), all = done.size === pieces.length;
    stage.dataset.code = piece.code;
    $("#part-name").innerHTML = `${esc(b.label)} · <bdi dir="ltr" class="num">${piece.code}</bdi>`;  // the code never breaks in two
    $("#part-size").textContent = `${b.length} × ${b.width} × ${b.thickness} ${HE.nesting9} ${b.material_label || names[b.material] || b.material}`;
    $("#part-where").textContent = describe(data, piece);
    $("#mark").textContent = assembled ? HE.partsView23 : HE.partsView24;
    $("#mark").setAttribute("aria-pressed", assembled);
    $("#progress").value = done.size;
    $("#progress-text").textContent = all ? `${HE.partsView25} ${pieces.length} ${HE.partsView26}` : `${HE.partsView27} ${done.size} ${HE.catalog34} ${pieces.length}`;
    stage.classList.toggle("alive", all && magic.checked);
    if (viewer) viewer.show(piece.code, done);
    else stage.innerHTML = flatSvg(data, rules, pieces, piece);
    const url = link(cut, piece.code);  // so that a reload, or a login, comes back to this board
    history.replaceState(null, "", url);
  };
  view.querySelectorAll("[data-step]").forEach((btn) => btn.addEventListener("click", () => {
    piece = pieces[(pieces.indexOf(piece) + Number(btn.dataset.step) + pieces.length) % pieces.length];
    show();
  }));
  view.querySelectorAll("[data-turn]").forEach((btn) => {
    btn.hidden = !viewer;
    btn.addEventListener("click", () => viewer.turn(Number(btn.dataset.turn) * Math.PI / 8));
  });
  addEventListener("storage", (e) => { if (e.key === key) { done = marks(); show(); } });  // another scan, another tab
  $("#mark").addEventListener("click", () => {
    done = marks();
    done.has(piece.code) ? done.delete(piece.code) : done.add(piece.code);
    save(key, [...done]);
    show();
  });
  magic.addEventListener("change", () => { save("nagaria-part-sparks", magic.checked); show(); });
  $("#reset").addEventListener("click", () => { done.clear(); save(key, []); show(); });
  show();
}
