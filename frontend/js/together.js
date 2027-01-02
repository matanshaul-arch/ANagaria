// Designing together (task 29): the invite, the live channel and the bar that says what the others selected.
// The socket only announces. Edits keep going through PATCH, with expected_version.
import { api } from "./api.js";
import { announce, modal, toast } from "./ui.js";
import { HE } from "./strings.he.js";

// One colour and name per participant, so a highlight is never told apart by colour alone.
export const WANDS = [{ name: HE.together1, color: 0x0f9d8c }, { name: HE.together2, color: 0x8b5cf6 }, { name: HE.together3, color: 0xd9641e },
  { name: HE.together4, color: 0xd63384 }];
const key = (id) => `invite:${id}`;
const stored = (id) => { try { return JSON.parse(sessionStorage.getItem(key(id)) || "null"); } catch { return null; } };

/** A partner arrives with the invite after "#", which is never sent to a server. Keep it for this tab only. */
export function takeInvite(id) {
  const token = new URLSearchParams(location.hash.slice(1)).get("together");
  if (token) {
    sessionStorage.setItem(key(id), JSON.stringify({ token, role: "partner" }));
    history.replaceState(null, "", location.pathname + location.search);
  }
  return stored(id)?.role === "partner";
}

const cellName = (cell, walls) => (walls > 1 ? `${HE.chat26} ${cell.wall + 1}, ` : "") + `${HE.designer76} ${cell.cell + 1}`;

export function createTogether({ bar, id, getWalls, onVersion, onPeers }) {
  let socket = null, peers = [], role = null, mine = null, sent, retry, sparkles = true, spoken = "", ended = "";

  const url = () => {
    const base = (window.APP_CONFIG && window.APP_CONFIG.apiUrl) || location.origin;
    return `${base.replace(/^http/, "ws")}/api/v1/configurations/${id}/live`;
  };

  function draw() {
    const invite = stored(id);
    bar.hidden = !invite && !ended;
    bar.querySelectorAll("button").forEach((b) => { b.hidden = !invite; });
    if (ended) { bar.querySelector("[data-status]").textContent = ended; return; }
    if (!invite) return;
    const lines = peers.map((p) => `${p.role === "owner" ? HE.together5 : HE.together6} (${HE.handPanel4} ${WANDS[p.id % WANDS.length].name}): ` +
      (p.selected ? cellName(p.selected, getWalls()) : HE.together7));
    const text = role ? (lines.join(" · ") || HE.together8) : HE.together9;
    const status = bar.querySelector("[data-status]");
    if (status.textContent !== text) status.textContent = text;
    if (role && text !== spoken) { spoken = text; announce(text); }
    bar.querySelector("[data-end]").hidden = invite.role !== "owner";
    bar.querySelector("[data-sparkles]").setAttribute("aria-pressed", String(sparkles));
  }

  const highlights = () => peers.filter((p) => p.selected)
    .map((p) => ({ ...p.selected, color: WANDS[p.id % WANDS.length].color, sparkles }));

  function changed() { draw(); onPeers(highlights()); }

  function end(message) {
    clearTimeout(retry);
    // An invited visitor has nothing left to edit with, so the controls stop responding instead of failing one by one.
    if (stored(id)?.role === "partner") {
      ended = `${message}. ${HE.together10}`;
      document.querySelector(".panel").inert = true;
      document.querySelector("#surprise-btn").style.display = "none";  // it edits too, and sits in the view
    }
    sessionStorage.removeItem(key(id));
    socket = null; role = null; peers = [];
    changed();
    if (message) toast(message);
  }

  function connect() {
    const invite = stored(id);
    if (!invite || socket) return draw();
    const ws = socket = new WebSocket(url());
    ws.onopen = () => ws.send(JSON.stringify({ invite: invite.role === "partner" ? invite.token : "",
      token: localStorage.getItem("token") || "", guest: localStorage.getItem(`guest:${id}`) || "" }));
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "welcome") { role = msg.role; sent = undefined; select(mine); draw(); }
      if (msg.type === "version") onVersion(msg);
      if (msg.type === "peers") { peers = msg.peers; changed(); }
    };
    ws.onclose = (e) => {
      if (socket !== ws) return;  // closed on purpose
      socket = null; role = null; peers = [];
      if (e.code === 4404) return end(HE.together11);
      changed();
      // Full is often temporary (a slot of a dropped connection), so the invite is kept and tried again.
      if (e.code === 4429) toast(HE.together12);
      if (e.code !== 4403) retry = setTimeout(connect, e.code === 4429 ? 10_000 : 2000);
    };
    draw();
  }

  function select(cell) {
    mine = cell;
    const message = JSON.stringify({ type: "select", wall: cell?.wall ?? null, cell: cell?.cell ?? null });
    if (socket?.readyState !== WebSocket.OPEN || !role || message === sent) return;
    sent = message;
    socket.send(message);
  }

  /** The owner's button: open an invite (or show the one that is already open) with its link. */
  async function invite() {
    let open = stored(id);
    if (!open) {
      const result = await api(`/configurations/${id}/invite`, { method: "POST", configId: id });
      open = { token: result.token, role: "owner" };
      sessionStorage.setItem(key(id), JSON.stringify(open));
      connect();
    }
    const link = new URL("designer.html", location.href);
    link.search = new URLSearchParams({ id }).toString();
    link.hash = new URLSearchParams({ together: open.token }).toString();
    await modal(`<h2>${HE.designer26}</h2><p>${HE.together13} <strong>${HE.together14}</strong> ${HE.together15}</p>
      <label for="invite-link">${HE.together16}</label><input id="invite-link" dir="ltr" readonly>
      <div><button class="btn primary" data-copy>${HE.designer45}</button> <button class="btn" data-close>${HE.together17}</button></div>`, (el, close) => {
      const input = el.querySelector("#invite-link");
      input.value = link.href;
      el.querySelector("[data-close]").onclick = () => close(null);
      el.querySelector("[data-copy]").onclick = async () => {
        try { await navigator.clipboard.writeText(input.value); toast(HE.designer47); }
        catch { input.focus(); input.select(); toast(HE.designer48); }
      };
    });
  }

  bar.querySelector("[data-end]").addEventListener("click", async () => {
    try { await api(`/configurations/${id}/invite/close`, { method: "POST", configId: id }); }
    catch (err) { return toast(err.message); }
    const ws = socket;
    socket = null;
    ws?.close();
    end(HE.together18);
  });
  bar.querySelector("[data-sparkles]").addEventListener("click", () => { sparkles = !sparkles; changed(); });

  return { connect, invite, select };
}
