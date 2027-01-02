import { api, guest } from "./api.js";
import { QUESTIONS, RESULTS, score } from "./quiz-data.js";
import { announce, esc, footer, header, toast } from "./ui.js";
import { HE } from "./strings.he.js";

header("");
footer();

const box = document.querySelector("#quiz");
const picks = [];

// Original drawings: a wardrobe whose doors swing open on the character's belonging.
const ICONS = {
  minimal: '<path d="M60 58v-6a8 8 0 1 0-8-8M60 58 34 78h52z"/>',
  shoes: '<path d="M32 62c10 2 16-6 20-12l14 14 22 8c4 2 4 10-2 10H32z"/>',
  hang: '<path d="M30 46h60M44 46l-10 16h8v28h16V62h8zM74 46l-10 16h8v28h16V62h8z"/>',
  later: '<path d="M32 50h56v40H32zM32 63h56M32 76h56M55 56h10M55 69h10M55 83h10M44 50l8-12 10 8 12-10 6 14"/>',
};
const wardrobe = (key) => `<svg class="reveal" viewBox="0 0 120 130" aria-hidden="true">
  <rect class="body" x="18" y="14" width="84" height="104" rx="4"/><g class="thing">${ICONS[key]}</g>
  <rect class="door left" x="18" y="14" width="42" height="104"/><rect class="door right" x="60" y="14" width="42" height="104"/>
  <path class="spark" d="M12 22v10M7 27h10M108 40v8M104 44h8M100 6v10M95 11h10"/></svg>`;

const magic = () => { try { return localStorage.getItem("quiz-magic") !== "off"; } catch { return true; } };

function show(html) {
  box.innerHTML = html;
  box.querySelector("h2").focus();
}

function question(i) {
  const { q, answers } = QUESTIONS[i];
  show(`<p class="muted" id="quiz-step">${HE.quiz2} ${i + 1} ${HE.catalog34} ${QUESTIONS.length}</p>
    <progress max="${QUESTIONS.length}" value="${i}" aria-label="${HE.quiz3}"></progress>
    <h2 tabindex="-1" aria-describedby="quiz-step">${esc(q)}</h2>
    <div class="answers">${answers.map(([text], n) => `<button class="btn" type="button" data-n="${n}" aria-pressed="${picks[i] === answers[n][1]}">${esc(text)}</button>`).join("")}</div>
    ${i ? `<button class="btn ghost" type="button" data-back>${HE.quiz1}</button>` : ""}`);
  box.querySelectorAll("[data-n]").forEach((b) => {
    b.onclick = (e) => {
      if (e.detail > 1) return;  // a double click must not answer the next question unseen
      picks[i] = answers[b.dataset.n][1];
      if (i + 1 < QUESTIONS.length) question(i + 1); else result();
    };
  });
  box.querySelector("[data-back]")?.addEventListener("click", () => question(i - 1));
}

function result() {
  const key = score(picks), { name, line, design } = RESULTS[key];
  show(`<p class="muted" id="quiz-step">${HE.quiz4}</p><h2 tabindex="-1" aria-describedby="quiz-step" data-result="${key}">${esc(name)}</h2>
    ${magic() ? wardrobe(key) : ""}
    <p>${esc(line)}</p>
    <div class="actions"><button class="btn primary" type="button" data-open>${HE.quiz5}</button>
      <button class="btn" type="button" data-again>${HE.quiz6}</button></div>
    <label class="switch"><input type="checkbox" data-magic ${magic() ? "checked" : ""}> ${HE.quiz7}</label>`);
  box.querySelector("[data-again]").onclick = () => { picks.length = 0; question(0); };
  box.querySelector("[data-magic]").onchange = (e) => {
    try { localStorage.setItem("quiz-magic", e.target.checked ? "on" : "off"); } catch { /* not remembered */ }
    box.querySelector(".reveal")?.remove();
    if (e.target.checked) box.querySelector("h2").insertAdjacentHTML("afterend", wardrobe(key));
  };
  box.querySelector("[data-open]").onclick = () => open(key, design);
}

// The design is created only now, through the designer's own operations. A failed try is resumed
// rather than repeated, and coming back from the designer opens the same design without redoing it.
const drafts = {};
const busy = (on) => box.querySelectorAll("[data-open], [data-again]").forEach((b) => { b.disabled = on; });

async function open(key, { width, template, ...appearance }) {
  const draft = (drafts[key] ??= {});
  busy(true);
  announce(HE.quiz8);
  try {
    if (!draft.ready) {
      let view = draft.id ? await api(`/configurations/${draft.id}`, { configId: draft.id })
        : await api("/configurations", { method: "POST", body: { category: "wardrobe" } });
      draft.id = view.id;
      if (view.guest_token) guest.set(view.id, view.guest_token);
      for (const [op, args] of [["set_dimensions", { width }], ["apply_template", { name: template }], ["set_appearance", appearance]]) {
        view = await api(`/configurations/${view.id}`, { method: "PATCH", configId: view.id,
          body: { expected_version: view.version, op, args } });
      }
      draft.ready = true;
    }
    location.href = `designer.html?${new URLSearchParams({ id: draft.id })}`;
  } catch (err) {
    toast(err.message);
    busy(false);
    box.querySelector("[data-open]").focus();
  }
}

// The browser may restore this page exactly as it was left, with the buttons still disabled.
addEventListener("pageshow", (e) => { if (e.persisted) busy(false); });

box.querySelector("[data-start]").onclick = () => question(0);
