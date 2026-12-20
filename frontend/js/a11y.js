// Shared accessibility layer: skip link, display preferences, announcements and focus keeping.
import { he } from "./strings.he.js";

const PREFS = "nagaria-a11y";
const SIZES = [["1", he("a11y_size_normal")], ["1.25", he("a11y_size_large")], ["1.5", he("a11y_size_xlarge")]];
const COLORS = [["auto", he("a11y_colors_auto")], ["light", he("a11y_colors_light")], ["dark", he("a11y_colors_dark")]];

function read() {
  try { return { size: "1", colors: "auto", ...JSON.parse(localStorage.getItem(PREFS) || "{}") }; }
  catch { return { size: "1", colors: "auto" }; }
}

function apply(prefs) {
  const root = document.documentElement;
  root.style.setProperty("--a11y-zoom", prefs.size);
  root.toggleAttribute("data-text-large", prefs.size !== "1");
  if (prefs.colors === "auto") delete root.dataset.contrast;
  else root.dataset.contrast = prefs.colors;
}

function save(patch) {
  const prefs = { ...read(), ...patch };
  try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* private mode: applies to this page only */ }
  apply(prefs);
  return prefs;
}

function group(menu, title, key, options) {
  const set = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = title;
  set.append(legend);
  for (const [value, label] of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(read()[key] === value));
    button.addEventListener("click", () => {
      save({ [key]: value });
      set.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      announce(`${title}: ${label}`);
    });
    set.append(button);
  }
  menu.append(set);
}

function buildMenu() {
  const menu = document.createElement("details");
  menu.className = "a11y-menu";
  const summary = document.createElement("summary");
  summary.innerHTML = `<span aria-hidden="true">♿</span> ${he("a11y_menu")}`;
  const panel = document.createElement("div");
  panel.className = "a11y-panel";
  group(panel, he("a11y_text_size"), "size", SIZES);
  group(panel, he("a11y_colors"), "colors", COLORS);
  for (const [href, label] of [["accessibility.html", he("a11y_statement")], ["sitemap.html", he("a11y_sitemap")]]) {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = label;
    panel.append(link);
  }
  menu.append(summary, panel);
  // Keep the open panel on screen wherever the header wrapped the button to.
  menu.addEventListener("toggle", () => {
    panel.style.translate = "";
    if (!menu.open) return;
    const box = panel.getBoundingClientRect(), width = window.innerWidth;
    const shift = box.right > width - 8 ? width - 8 - box.right : box.left < 8 ? 8 - box.left : 0;
    panel.style.translate = `${shift / Number(read().size)}px 0`;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) { menu.open = false; summary.focus(); event.stopPropagation(); }
  });
  return menu;
}

/** Idempotent: pages that build their header later call it again to move the skip link and menu into place. */
export function mountA11y() {
  const main = document.querySelector("main");
  let skip = document.querySelector(".skip-link");
  if (main && !skip) {
    main.id ||= "main";
    main.tabIndex = -1;
    skip = document.createElement("a");
    skip.className = "skip-link";
    skip.href = `#${main.id}`;
    skip.textContent = he("a11y_skip");
    // share.html keeps its token in the hash, so move focus without changing the address.
    skip.addEventListener("click", (event) => { event.preventDefault(); main.focus(); });
  }
  if (skip && document.body.firstElementChild !== skip) document.body.prepend(skip);
  const menu = document.querySelector(".a11y-menu") || buildMenu();
  const host = document.querySelector(".d-head, .site-head .wrap");
  if (host) host.append(menu);
  else if (!menu.isConnected && main) main.before(menu);
}

let queue = [];
/** Reads messages to screen readers through one region that stays in the page. */
export function announce(message) {
  let region = document.getElementById("a11y-live");
  if (!region) {
    region = document.createElement("div");
    region.id = "a11y-live";
    region.className = "sr-only";
    region.setAttribute("role", "status");
    document.body.append(region);
  }
  queue.push(message);
  if (queue.length > 1) return;  // a write is already scheduled and will include this one
  region.textContent = "";
  setTimeout(() => { region.textContent = queue.join(". "); queue = []; }, 50);
}

export function focusSelector(element) {
  if (!element || element === document.body) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const data = [...element.attributes].filter((a) => a.name.startsWith("data-"))
    .map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join("");
  return data ? element.tagName.toLowerCase() + data : null;
}

const pending = new WeakMap();
/** Runs a redraw of `root` and puts keyboard focus back on the matching control. */
export function keepFocus(root, redraw) {
  const active = document.activeElement;
  const selector = root.contains(active) ? focusSelector(active)
    : active === document.body ? pending.get(root) : null;
  redraw();
  if (!selector) return pending.delete(root);
  const next = root.querySelector(selector);
  // A stepper that reached its limit hands focus to its other button.
  const target = next?.disabled ? next.closest(".stepper, .counter, .history")?.querySelector("button:not(:disabled)") : next;
  if (target && !target.disabled) {
    target.focus({ preventScroll: true });
    pending.delete(root);
  } else pending.set(root, selector);  // disabled while busy: try again after the next redraw
}

apply(read());
mountA11y();
