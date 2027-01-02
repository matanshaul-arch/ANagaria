// Guided tour of the designer: a spotlight on one region at a time, with a card that explains it.
// It never edits the design: it only reads element positions and moves focus inside its own card.
import { announce } from "./ui.js";
import { markSeen, move, progressLabel, shouldAutoOpen, TOUR_STEPS } from "./tour-steps.js";
import { HE } from "./strings.he.js";

let active = null;

/** Opens the tour on the first visit only. */
export function maybeStartTour() {
  if (shouldAutoOpen(localStorage)) startTour();
}

export function startTour() {
  if (active) return;
  const opener = document.activeElement;
  const calm = document.documentElement.classList.contains("a11y-calm") || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const back = document.createElement("div");
  back.className = "tour-back";
  back.innerHTML = `<div class="tour-spot" aria-hidden="true"></div>
    <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text">
      <div class="tour-art"></div>
      <p class="tour-count small" id="tour-count"></p>
      <h2 id="tour-title"></h2>
      <p id="tour-text"></p>
      <div class="tour-dots" aria-hidden="true"></div>
      <div class="tour-actions">
        <button type="button" class="btn ghost" data-tour="skip">${HE.designer68}</button>
        <span class="tour-nav"><button type="button" class="btn" data-tour="prev">${HE.panel52}</button>
        <button type="button" class="btn primary" data-tour="next">${HE.panel53}</button></span>
      </div>
    </div>`;
  const card = back.querySelector(".tour-card"), spot = back.querySelector(".tour-spot");
  const $ = (sel) => card.querySelector(sel);
  announce("");  // creates the live region, which must stay readable while the rest of the page is inert
  const behind = [...document.body.children].filter((el) => !el.inert && el.id !== "sr-live");
  let index = 0;

  const targetOf = (step) => {
    const el = step.target ? document.querySelector(step.target) : null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width && r.height ? { el, r } : null;
  };

  function place() {
    const step = TOUR_STEPS[index], hit = targetOf(step);
    const vw = innerWidth, vh = innerHeight, pad = 6, gap = 14;
    if (!hit) {
      back.classList.add("no-spot");
      spot.style.cssText = "display:none";
      card.style.cssText = "";
      card.classList.add("center");
      return;
    }
    const { r } = hit;
    back.classList.remove("no-spot");
    spot.style.cssText = `display:block;top:${r.top - pad}px;left:${r.left - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
    card.classList.remove("center");
    if (vw < 640) { card.style.cssText = ""; card.classList.add("sheet"); return; }
    card.classList.remove("sheet");
    const cw = card.offsetWidth, ch = card.offsetHeight;
    const below = r.bottom + pad + gap + ch <= vh, above = r.top - pad - gap - ch >= 0;
    let top;
    if (below) top = r.bottom + pad + gap;
    else if (above) top = r.top - pad - gap - ch;
    else top = Math.max(gap, Math.min(vh - ch - gap, r.top));       // tall target: beside it, not over it
    let left = r.left + r.width / 2 - cw / 2;
    if (!below && !above) left = r.left > vw / 2 ? r.left - pad - gap - cw : r.right + pad + gap;
    left = Math.max(gap, Math.min(vw - cw - gap, left));
    card.style.cssText = `top:${top}px;left:${left}px`;
  }

  function show() {
    const step = TOUR_STEPS[index], last = index === TOUR_STEPS.length - 1;
    $(".tour-art").innerHTML = step.art;
    $("#tour-count").textContent = progressLabel(index, TOUR_STEPS.length);
    $("#tour-title").textContent = step.title;
    $("#tour-text").textContent = step.text;
    $(".tour-dots").innerHTML = TOUR_STEPS.map((_, i) => `<i class="${i === index ? "on" : ""}"></i>`).join("");
    $('[data-tour="prev"]').disabled = index === 0;
    $('[data-tour="next"]').textContent = last ? HE.tour1 : HE.panel53;
    $('[data-tour="skip"]').hidden = last;
    // On a phone the panel and Noa are closed sheets (task 12): let the target's sheet open before measuring it.
    document.dispatchEvent(new CustomEvent("tour-target", { detail: step.target && document.querySelector(step.target) }));
    const hit = targetOf(step);
    hit?.el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: calm ? "auto" : "smooth" });
    place();
    if (!calm && hit) setTimeout(place, 350);                      // after a smooth scroll settles
    announce(`${progressLabel(index, TOUR_STEPS.length)}: ${step.title}`);
  }

  function close() {
    markSeen(localStorage);
    removeEventListener("resize", place);
    removeEventListener("scroll", place, true);
    document.removeEventListener("keydown", onKey);
    back.remove();
    behind.forEach((el) => { el.inert = false; });
    active = null;
    document.dispatchEvent(new CustomEvent("tour-target", { detail: null }));
    opener?.focus?.();
  }

  function go(dir) {
    const next = move(index, dir, TOUR_STEPS.length);
    if (next === null) return close();
    index = next;
    show();
    $(`[data-tour="next"]`).focus();
  }

  back.addEventListener("click", (e) => {
    const act = e.target.closest("[data-tour]")?.dataset.tour;
    if (act === "next") go(1);
    else if (act === "prev") go(-1);
    else if (act === "skip") close();
  });
  // On document: a click on the dimmed area moves focus out of the card, and Escape and Tab must still work.
  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault(); return close(); }
    if (e.key !== "Tab") return;
    const items = [...card.querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden);
    const [first, lastBtn] = [items[0], items.at(-1)];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastBtn.focus(); }
    else if (!e.shiftKey && document.activeElement === lastBtn) { e.preventDefault(); first.focus(); }
    else if (!card.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener("keydown", onKey);
  addEventListener("resize", place);
  addEventListener("scroll", place, true);

  document.body.append(back);
  behind.forEach((el) => { el.inert = true; });
  active = { close };
  show();
  $('[data-tour="next"]').focus();
}
