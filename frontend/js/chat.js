import { he } from "./strings.he.js";
// Noa: text chat + voice (browser speech recognition feeds the same agent endpoint; realtime voice provider is TBD, T01).
import { api } from "./api.js";
import { esc, toast } from "./ui.js";
import { announce, keepFocus } from "./a11y.js";
import { createWallPhoto } from "./wall-photo.js?wall-photo=2";

const MIC = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
const SEND = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 12H4M10 6l-6 6 6 6"/></svg>`;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

/**
 * hooks: getConfig() → current view, beforeSend() → Promise (flush pending manual edits),
 * onConfig(view) → apply agent result, reload() → refetch after a failure, suggestions() → [text]
 */
export function createChat(root, hooks) {
  const wallPhoto = createWallPhoto(hooks);
  let collapsed = false, conversationId = null, busy = false, listening = false, recog = null, spokenTurn = false;
  const history = [{ who: "noa", text: (he("chat_js_0161")) }];

  let spoken = 1;  // the greeting is on the page from the start and is not announced
  function render() {
    keepFocus(root, draw);
    const fresh = history.slice(spoken).filter((m) => m.who !== "me");
    spoken = history.length;
    if (fresh.length) announce(`${he("a11y_noa_says")}${fresh.map((m) => m.text).join(" ")}`);
  }

  function draw() {
    if (collapsed) {
      root.className = "chat collapsed";
      root.innerHTML = `<button class="icon-btn" data-expand aria-label="${he("chat_js_0162")}'${he("chat_js_0163")}"><span class="avatar" aria-hidden="true">${he("chat_js_0164")}</span></button>
        <button class="icon-btn mic" data-mic aria-label="${he("chat_js_0165")}">${MIC}</button>`;
      root.querySelector("[data-expand]").onclick = () => { collapsed = false; render(); root.querySelector("[data-collapse]")?.focus(); };
      root.querySelector("[data-mic]").onclick = () => { collapsed = false; render(); startVoice(); };
      return;
    }
    root.className = "chat";
    root.innerHTML = `<div class="chat-head"><span class="avatar" aria-hidden="true">${he("chat_js_0164")}</span>
        <div class="who"><strong>${he("chat_js_0170")}</strong><small>${he("chat_js_0171")}· AI</small></div>
        <button class="icon-btn" data-collapse aria-label="${he("chat_js_0172")}'${he("chat_js_0173")}">‹</button></div>
      <div class="msgs" tabindex="0" role="group" aria-label="${he("a11y_chat_history")}">${history.map((m) => `<div class="msg ${m.who}">${esc(m.text)}</div>`).join("")}
        ${busy ? `<div class="msg noa muted">${he("chat_js_0166")}…</div>` : ""}</div>
      <div class="suggest"></div>
      <div class="wall-photo"></div>
      <button class="chip compare-trigger" type="button" data-compare ${busy ? "disabled" : ""}>${he("chat_js_0174")}</button>
      ${listening ? `<div class="listening" role="status"><i></i><i></i><i></i> ${he("chat_js_0167")}… ${he("chat_js_0168")}</div>` : ""}
      <form class="composer"><label class="sr-only" for="chat-in">${he("chat_js_0175")}</label>
        <input id="chat-in" autocomplete="off" placeholder="${he("chat_js_0176")}…" maxlength="2000" ${busy ? "disabled" : ""}>
        <button class="icon-btn mic ${listening ? "on" : ""}" type="button" data-mic aria-pressed="${listening}" aria-label="${listening ? (he("chat_js_0169")) : (he("chat_js_0165"))}">${MIC}</button>
        <button class="icon-btn" type="submit" aria-label="${he("chat_js_0177")}" ${busy ? "disabled" : ""}>${SEND}</button></form>`;
    const msgs = root.querySelector(".msgs");
    msgs.scrollTop = msgs.scrollHeight;
    root.querySelector("[data-collapse]").onclick = () => { collapsed = true; stopVoice(); render(); root.querySelector("[data-expand]")?.focus(); };
    root.querySelector("[data-mic]").onclick = () => (listening ? stopVoice() : startVoice());
    root.querySelector("[data-compare]").onclick = () => hooks.previewDoors();
    renderSuggest();
    wallPhoto.mount(root.querySelector(".wall-photo"));
    root.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      const input = root.querySelector("#chat-in");
      if (input.value.trim()) send(input.value.trim());
    };
  }

  function renderSuggest() {
    const box = root.querySelector(".suggest");
    if (!box) return;
    box.innerHTML = hooks.suggestions().map((t) => `<button class="chip" type="button" ${busy ? "disabled" : ""}>${esc(t)}</button>`).join("");
    box.querySelectorAll(".chip").forEach((b) => { b.onclick = () => send(b.textContent); });
  }

  async function send(text, viaVoice = false) {
    if (busy) return;
    spokenTurn = viaVoice;
    history.push({ who: "me", text });
    busy = true;
    render();
    try {
      await hooks.beforeSend();
      const conf = hooks.getConfig();
      const res = await api("/agent/chat", { method: "POST", configId: conf.id,
        body: { config_id: conf.id, message: text, conversation_id: conversationId, selected: hooks.selected() } });
      conversationId = res.conversation_id;
      history.push({ who: "noa", text: res.reply });
      hooks.onConfig(res.config);
      if (res.comparison) await hooks.onComparison(res.comparison);
      if (spokenTurn) speak(res.reply);
    } catch (err) {
      history.push({ who: "err", text: err.message || (he("chat_js_0178")) });
      hooks.reload();  // never assume a change happened (or didn't): show the server's state
    } finally {
      busy = false;
      render();
      root.querySelector("#chat-in")?.focus();
    }
  }

  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "he-IL";
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  function startVoice() {
    if (!Recognition) { toast((he("chat_js_0179"))); return; }
    if (busy) return;
    speechSynthesis?.cancel();
    recog = new Recognition();
    recog.lang = "he-IL";
    recog.interimResults = false;
    let finalText = "";
    recog.onresult = (e) => { finalText = Array.from(e.results).map((r) => r[0].transcript).join(" "); };
    recog.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") toast((he("chat_js_0180")));
      else if (e.error !== "aborted" && e.error !== "no-speech") toast((he("chat_js_0181")));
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
  return { refresh: renderSuggest };
}
