// The "surprise me" button (task 28): asks first, spins like a slot machine, then saves through the server.
import { blocked, diffOps, pickDesign } from "./surprise.js";
import { announce, LABELS, modal, money, toast } from "./ui.js";
import { HE } from "./strings.he.js";

const SPIN = [90, 90, 100, 110, 120, 140, 160, 190, 230, 280, 350];  // slower and slower, about two seconds
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-calm");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function summary(data, names) {
  const drawers = data.walls.flatMap((w) => w.cells).reduce((n, cell) => n + cell.drawers, 0);
  const doors = data.doors === "none" ? HE.surpriseUi1 : LABELS.doors[data.doors];
  return [names[data.material] ?? data.material, doors, `${drawers} ${HE.designer65}`, ...(data.mirror ? [HE.surpriseUi2] : [])].join(" · ");
}

function sparkle(stage) {
  const box = document.createElement("div");
  box.className = "sparks";
  box.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 24; i++) {
    const s = box.appendChild(document.createElement("span"));
    s.textContent = "✦";
    s.style.cssText = `left:${5 + Math.random() * 90}%;top:${15 + Math.random() * 70}%;animation-delay:${Math.random() * 1.6}s;font-size:${14 + Math.random() * 20}px`;
  }
  stage.append(box);
  return box;
}

/** hooks: state(), settle(), hasDesign(), lock(on), prepare(), preview(data), apply(ops) -> "saved" | "failed" | "conflict", peek(on) */
export function setupSurprise(button, stage, hooks) {
  const card = document.createElement("div");
  card.className = "surprise-card";
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", HE.surpriseUi3);
  card.innerHTML = `<p><strong>${HE.surpriseUi4}</strong> <span></span></p><p class="small" data-peek>${HE.surpriseUi5}</p>
    <button class="btn sm primary" type="button" data-again>${HE.surpriseUi6}</button>
    <button class="btn sm" type="button" data-back>${HE.surpriseUi7}</button>
    <button class="btn sm" type="button" data-keep>${HE.surpriseUi8}</button>`;
  let busy = false, mine = null, before = null;  // mine: the version the last spin produced

  // Sliding doors always cover part of the inside, and the inside is the surprise.
  function peek() {
    const on = card.isConnected && hooks.state().view.data.doors === "sliding";
    card.querySelector("[data-peek]").hidden = !on;
    hooks.peek(on);
  }
  function hide() {
    if (!card.isConnected) return;
    card.remove();
    hooks.peek(false);
  }

  async function spin() {
    if (busy || !hooks.state().view) return;
    busy = true;
    let focus = null;
    try {
      await hooks.settle();  // an edit still on its way counts as part of the design
      const { view, options } = hooks.state();
      if (view.locked) return;
      if (blocked(view.issues)) return toast(HE.surpriseUi9);
      const fresh = view.version !== mine;
      if (fresh && hooks.hasDesign()) {
        const ok = await modal(`<h2>${HE.surpriseUi10}</h2><p>${HE.surpriseUi11}</p>
          <div style="display:flex;gap:10px"><button class="btn primary" type="button" data-ok>${HE.surpriseUi12}</button><button class="btn" type="button" data-cancel>${HE.designer13}</button></div>`,
        (el, close) => { el.querySelector("[data-ok]").onclick = () => close(true); el.querySelector("[data-cancel]").onclick = () => close(false); });
        if (!ok) return;
        await hooks.settle();
      }
      hide();
      hooks.lock(true);  // nothing else edits the design while it spins
      focus = button;
      hooks.prepare();
      const start = hooks.state().view.data;
      if (fresh) before = start;  // "back" returns to what was there before the first spin
      const target = pickDesign(start, options.constraints, options.materials);
      if (!calm()) {
        const sparks = sparkle(stage);
        announce(HE.surpriseUi13);
        for (const ms of SPIN) {
          // Only the inside moves: a colour changing many times a second would flash.
          hooks.preview({ ...start, walls: pickDesign(start, options.constraints, options.materials).walls });
          await wait(ms);
        }
        setTimeout(() => sparks.remove(), 900);
      }
      const result = await hooks.apply(diffOps(hooks.state().view.data, target));
      if (result === "conflict") { mine = before = null; return; }  // someone else changed the design: leave it as it is
      const { view: now, materials } = hooks.state();
      mine = now.version;
      const saved = result === "saved";
      const text = saved ? summary(now.data, materials) : HE.surpriseUi14;
      card.querySelector("span").textContent = text;
      stage.querySelector(".stage-foot").insertBefore(card, stage.querySelector("#stage-hint"));
      peek();
      focus = card.querySelector("[data-again]");
      // one message, so the price announcement of the redraw is not lost
      announce(saved ? `${HE.surpriseUi4} ${text}. ${HE.surpriseUi15} ${now.quote.available ? money(now.quote.total, now.quote.currency) : HE.catalog13}` : text);
    } finally {
      hooks.lock(false);
      busy = false;
      focus?.focus();
    }
  }

  async function back() {
    if (busy || !before || hooks.state().view.locked) return;
    busy = true;
    try {
      hooks.lock(true);
      const result = await hooks.apply(diffOps(hooks.state().view.data, before));
      if (result === "failed") return;
      mine = null;
      hide();
      if (result === "saved") announce(HE.surpriseUi16);
    } finally {
      hooks.lock(false);
      busy = false;
      if (!card.isConnected) button.focus();
    }
  }

  button.addEventListener("click", spin);
  card.querySelector("[data-again]").addEventListener("click", spin);
  card.querySelector("[data-back]").addEventListener("click", back);
  card.querySelector("[data-keep]").addEventListener("click", () => { hide(); button.focus(); });

  return {
    close: hide,
    /** Called on every redraw: a card about an older or a locked design goes away. */
    sync() {
      if (busy || !card.isConnected) return;
      const { view } = hooks.state();
      if (view.locked || view.version !== mine) hide(); else peek();
    },
  };
}
