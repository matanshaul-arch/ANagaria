// Task 12: on a phone the settings and Noa are bottom sheets over the wardrobe. The desktop layout is unchanged.
const phone = matchMedia("(max-width: 820px)");
const $ = (sel) => document.querySelector(sel);
const buttons = { panel: $("#mobile-panel-toggle"), chat: $("#mobile-chat-toggle") };
const chat = $("#chat");
let active = null;

function show(sheet, moveFocus = true) {
  if (!phone.matches) sheet = null;
  const previous = active;
  active = sheet;
  for (const name of Object.keys(buttons)) {
    document.body.classList.toggle(`mobile-${name}-open`, sheet === name);
    buttons[name].setAttribute("aria-expanded", String(sheet === name));
  }
  if (!moveFocus) return;
  if (sheet === "panel") $("#mobile-panel-close").focus();
  else if (sheet === "chat") chat.querySelector("[data-expand], #chat-in")?.focus();
  else if (previous) buttons[previous].focus();
}

for (const name of Object.keys(buttons)) buttons[name].addEventListener("click", () => show(active === name ? null : name));
$("#mobile-panel-close").addEventListener("click", () => show(null));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !active || document.querySelector("dialog[open], .modal-back, .tour-back")) return;
  e.preventDefault();
  show(null);
});
// A cell picked on the model is edited in the panel; a tour step must show what it talks about.
document.addEventListener("designer-cell-selected", () => { if (!$(".stage.walking")) show("panel", false); });
document.addEventListener("tour-target", ({ detail }) => {
  show(detail?.closest("#designer-panel") ? "panel" : detail?.closest("#chat") ? "chat" : null, false);
});
phone.addEventListener("change", () => show(null, false));

// A design partner has no Noa (task 29), so no button for her either.
const syncChat = () => { buttons.chat.hidden = chat.hidden; };
new MutationObserver(syncChat).observe(chat, { attributeFilter: ["hidden"] });
syncChat();

// Walking takes the whole screen and has no button for closing a sheet, so a sheet closes as the walk starts.
const stage = $(".stage");
new MutationObserver(() => { if (active && stage.classList.contains("walking")) show(null, false); })
  .observe(stage, { attributeFilter: ["class"] });
