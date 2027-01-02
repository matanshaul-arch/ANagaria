// Noa: text chat + voice (browser speech recognition feeds the same agent endpoint; realtime voice provider is TBD, T01).
import { api } from "./api.js";
import { announce, esc, toast } from "./ui.js";
import { createWallPhoto } from "./wall-photo.js";
import { HE } from "./strings.he.js";

const MIC = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
const SEND = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 12H4M10 6l-6 6 6 6"/></svg>`;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const RATES = [["0.8", HE.chat1], ["1", HE.chat2], ["1.25", HE.chat3], ["1.5", HE.chat4]];
const loadVoice = () => { try { return { auto: false, rate: "1", ...JSON.parse(localStorage.getItem("noa-voice") || "{}") }; } catch { return { auto: false, rate: "1" }; } };

/**
 * hooks: getConfig() → current view, beforeSend() → Promise (flush pending manual edits),
 * command(text) → run a view command and return its reply, or null when the text is for Noa,
 * onConfig(view) → apply agent result, onFocus(cell | null) → light the cell Noa talks about,
 * blocked() → true while an older version is on screen, reload() → refetch after a failure, suggestions() → [text],
 * canCompare() → may the design change, previewDoors() → open the door comparison, onComparison(comparison) → let the customer choose
 */
export function createChat(root, hooks) {
  const wallPhoto = createWallPhoto(hooks);
  let collapsed = false, conversationId = null, busy = false, listening = false, recog = null, spokenTurn = false, voice = loadVoice();
  const saveVoice = (patch) => { voice = { ...voice, ...patch }; try { localStorage.setItem("noa-voice", JSON.stringify(voice)); } catch { /* this visit only */ } };
  const history = [{ who: "noa", text: HE.chat5 }];

  function render() {
    if (collapsed) {
      root.className = "chat collapsed";
      root.innerHTML = `<button class="icon-btn" data-expand aria-label="${HE.chat6}"><span class="avatar" aria-hidden="true">${HE.chat7}</span></button>
        <button class="icon-btn mic" data-mic aria-label="${HE.chat8}">${MIC}</button>`;
      root.querySelector("[data-expand]").onclick = () => { collapsed = false; render(); };
      root.querySelector("[data-mic]").onclick = () => { collapsed = false; render(); startVoice(); };
      return;
    }
    root.className = "chat";
    root.innerHTML = `<div class="chat-head"><span class="avatar" aria-hidden="true">${HE.chat7}</span>
        <div class="who"><strong>${HE.chat12}</strong><small>${HE.chat13}</small></div>
        <button class="icon-btn" data-collapse aria-label="${HE.chat14}">‹</button></div>
      <div class="voice-set">
        <label class="switch"><input type="checkbox" id="noa-auto" ${voice.auto ? "checked" : ""}> ${HE.chat15}</label>
        <label for="noa-rate">${HE.chat16}</label><select id="noa-rate">${RATES.map(([v, l]) => `<option value="${v}" ${v === voice.rate ? "selected" : ""}>${l}</option>`).join("")}</select>
      </div>
      <div class="msgs" tabindex="0" role="log" aria-label="${HE.chat17}">${history.map((m) => `<div class="msg ${m.who}">${esc(m.text)}</div>`).join("")}
        ${busy ? `<div class="msg noa muted">${HE.chat9}</div>` : ""}</div>
      <div class="suggest" role="group" aria-label="${HE.chat18}"></div>
      <div class="wall-photo"></div>
      <button class="chip compare-trigger" type="button" data-compare ${busy ? "disabled" : ""}>${HE.chat19}</button>
      ${listening ? `<div class="listening" role="status"><i></i><i></i><i></i> ${HE.chat10}</div>` : ""}
      <form class="composer"><label class="sr-only" for="chat-in">${HE.chat20}</label>
        <input id="chat-in" autocomplete="off" placeholder="${HE.chat21}" maxlength="2000" ${busy ? "disabled" : ""}>
        <button class="icon-btn mic ${listening ? "on" : ""}" type="button" data-mic aria-pressed="${listening}" aria-label="${listening ? HE.chat11 : HE.chat8}">${MIC}</button>
        <button class="icon-btn" type="submit" aria-label="${HE.chat22}" ${busy ? "disabled" : ""}>${SEND}</button></form>`;
    const msgs = root.querySelector(".msgs");
    msgs.scrollTop = msgs.scrollHeight;
    root.querySelector("[data-collapse]").onclick = () => { collapsed = true; stopVoice(); render(); };
    root.querySelector("[data-mic]").onclick = () => (listening ? stopVoice() : startVoice());
    root.querySelector("[data-compare]").onclick = () => hooks.previewDoors();
    root.querySelector("#noa-auto").onchange = (e) => { saveVoice({ auto: e.target.checked }); if (!e.target.checked) speechSynthesis?.cancel(); };
    root.querySelector("#noa-rate").onchange = (e) => saveVoice({ rate: e.target.value });
    renderSuggest();
    wallPhoto.mount(root.querySelector(".wall-photo"));
    root.querySelector("form.composer").onsubmit = (e) => {
      e.preventDefault();
      const input = root.querySelector("#chat-in");
      if (input.value.trim()) send(input.value.trim());
    };
  }

  function renderSuggest() {
    const box = root.querySelector(".suggest");
    if (!box) return;
    root.querySelector("[data-compare]").hidden = !hooks.canCompare();
    box.innerHTML = hooks.suggestions().map((t) => `<button class="chip" type="button" ${busy ? "disabled" : ""}>${esc(t)}</button>`).join("");
    box.querySelectorAll(".chip").forEach((b) => { b.onclick = () => send(b.textContent); });
  }

  /** A view command runs at once in the browser, without asking Noa. */
  function runCommand(text) {
    const reply = hooks.command(text);
    if (reply === null) return false;
    history.push({ who: "me", text }, { who: "noa", text: reply });
    const input = root.querySelector("#chat-in"), typing = document.activeElement === input;
    const draft = input && input.value.trim() !== text ? input.value : "";  // a spoken or chip command keeps what was typed
    render();
    const next = root.querySelector("#chat-in");
    if (next) next.value = draft;
    if (typing) next?.focus();
    announce(reply);
    if (voice.auto) speak(reply);
    return true;
  }

  let pending = Promise.resolve();
  const blocked = () => hooks.blocked?.() && (toast(HE.chat23), true);
  function send(text, viaVoice = false) {
    if (runCommand(text) || busy || blocked()) return;
    pending = deliver(text, viaVoice);
  }

  async function deliver(text, viaVoice) {
    spokenTurn = viaVoice;
    history.push({ who: "me", text });
    let comparison = null;
    busy = true;
    hooks.onFocus(null);
    render();
    try {
      await hooks.beforeSend();
      const conf = hooks.getConfig();
      const res = await api("/agent/chat", { method: "POST", configId: conf.id,
        body: { config_id: conf.id, message: text, conversation_id: conversationId, selected: hooks.selected() } });
      conversationId = res.conversation_id;
      history.push({ who: "noa", text: res.reply });
      hooks.onConfig(res.config);
      if (res.focus) hooks.onFocus(res.focus);
      comparison = res.comparison;
      announce(res.focus ? `${HE.chat24} ${res.reply} (${HE.chat25} ${res.focus.cell + 1}, ${HE.chat26} ${res.focus.wall + 1})` : `${HE.chat24} ${res.reply}`);
      if (spokenTurn || voice.auto) speak(res.reply);
    } catch (err) {
      const text = err.message || HE.chat27;
      history.push({ who: "err", text });
      announce(text);
      hooks.reload();  // never assume a change happened (or didn't): show the server's state
    } finally {
      busy = false;
      render();
      root.querySelector("#chat-in")?.focus();
    }
    if (comparison) await hooks.onComparison(comparison);  // after the reply is shown and read, not instead of it
  }

  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "he-IL";
    u.rate = Number(voice.rate) || 1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  function startVoice() {
    if (!Recognition) { toast(HE.chat28); return; }
    if (busy || blocked()) return;
    speechSynthesis?.cancel();
    recog = new Recognition();
    recog.lang = "he-IL";
    recog.interimResults = false;
    let finalText = "";
    recog.onresult = (e) => { finalText = Array.from(e.results).map((r) => r[0].transcript).join(" "); };
    recog.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") toast(HE.chat29);
      else if (e.error !== "aborted" && e.error !== "no-speech") toast(HE.chat30);
    };
    recog.onend = () => {
      listening = false;
      render();
      if (finalText.trim()) send(finalText.trim(), true);
    };
    listening = true;
    render();
    recog.start();  // the browser asks for microphone permission on first use
  }

  function stopVoice() { if (recog && listening) recog.stop(); }

  render();
  // The time machine drops a recording in progress and waits for an answer that is already on its way.
  return { refresh: renderSuggest, stop: () => { if (recog && listening) { recog.onresult = null; recog.abort(); } },
           idle: () => pending };
}
