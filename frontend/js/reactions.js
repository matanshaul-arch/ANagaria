// Friends vote (task 31): picking an emoji on the shared page, and showing the counts to the owner.
import { announce, toast } from "./ui.js";
import { HE } from "./strings.he.js";

export const EMOJI = { heart: ["❤️", HE.reactions1], fire: ["🔥", HE.reactions2], think: ["🤔", HE.reactions3] };
const POLL_MS = 15_000;

const cellName = (wall, cell, walls) => (walls > 1 ? `${HE.chat26} ${wall + 1}, ` : "") + `${HE.designer76} ${cell + 1}`;

// A random id for this browser, so one cell takes one reaction from it. Nothing about the person.
// Storage can be blocked by the browser; voting still works, it is just not remembered.
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* not remembered */ } };

let voter = null;
function voterId() {
  voter ??= stored("voter") ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  store("voter", voter);
  return voter;
}

export function createVoting({ base, token, data }) {
  const cells = document.querySelector("#vote-cells"), emoji = document.querySelector("#vote-emoji");
  const status = document.querySelector("#vote-status");
  const key = `votes:${token.split(".").slice(1, 3).join(":")}`;  // design and version, not the credential
  let mine = {}, selected = { wall: 0, cell: 0 }, viewer = null, draw = null;
  try { mine = JSON.parse(stored(key) || "{}"); } catch { /* start clean */ }
  const at = (s) => mine[`${s.wall}:${s.cell}`];

  function badges(popped) {
    viewer?.setBadges(Object.entries(mine).map(([where, code]) => {
      const [wall, cell] = where.split(":").map(Number);
      return { wall, cell, text: EMOJI[code][0], pop: where === popped };
    }));
  }

  function render() {
    cells.querySelectorAll("button").forEach((b) => {
      const s = { wall: Number(b.dataset.wall), cell: Number(b.dataset.cell) };
      b.setAttribute("aria-pressed", String(s.wall === selected.wall && s.cell === selected.cell));
      b.textContent = cellName(s.wall, s.cell, data.walls.length) + (at(s) ? ` ${EMOJI[at(s)][0]}` : "");
    });
    emoji.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.code === at(selected))));
  }

  function select(next) {
    selected = { wall: next.wall, cell: next.cell };
    draw?.(selected);
    badges();
    render();
  }

  async function vote(code) {
    const where = `${selected.wall}:${selected.cell}`, next = mine[where] === code ? null : code;
    let response;
    try {
      response = await fetch(`${base}/api/v1/shared-designs/reactions`, { method: "POST", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, voter: voterId(), ...selected, emoji: next }) });
    } catch { status.textContent = HE.reactions4; return; }
    if (!response.ok) {
      status.textContent = (await response.json().catch(() => ({}))).message || HE.reactions5;
      return;
    }
    if (next) mine[where] = next; else delete mine[where];
    store(key, JSON.stringify(mine));
    status.textContent = next ? `${HE.reactions6} ${EMOJI[next][1]}` : HE.reactions7;
    badges(next ? where : null);
    render();
  }

  data.walls.forEach((wall, wi) => wall.cells.forEach((_, ci) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "btn sm" });
    Object.assign(b.dataset, { wall: wi, cell: ci });
    b.onclick = () => select({ wall: wi, cell: ci });
    cells.append(b);
  }));
  Object.entries(EMOJI).forEach(([code, [icon, name]]) => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "btn sm", textContent: `${icon} ${name}` });
    b.dataset.code = code;
    b.onclick = () => vote(code);
    emoji.append(b);
  });
  render();

  return { select, selected: () => selected, attach: (v, redraw) => { viewer = v; draw = redraw; badges(); } };
}

/** Owner side: counts on the wardrobe and as a text list, refreshed while the page is visible. */
export function watchReactions({ viewer, walls, load, clear }) {
  const box = document.querySelector("#friends"), title = document.querySelector("#friends-title"), list = document.querySelector("#friends-list");
  let seen = "[]", total = 0;

  async function refresh() {
    if (document.hidden) return;
    let rows;
    try { rows = await load(); } catch { return; }  // not the owner, or offline: try again later
    if (JSON.stringify(rows) === seen) return;
    seen = JSON.stringify(rows);
    const byCell = new Map();
    rows.forEach((r) => {
      const where = `${r.wall}:${r.cell}:${r.moved}`;
      byCell.set(where, [...(byCell.get(where) || []), r]);
    });
    const lines = [...byCell.values()].map((group) => ({
      wall: group[0].wall, cell: group[0].cell, moved: group[0].moved,
      old: group.every((r) => r.earlier === r.count),
      text: group.map((r) => `${EMOJI[r.emoji][0]} ${r.count}`).join("  "),
      words: group.map((r) => `${EMOJI[r.emoji][1]}: ${r.count}` + (r.earlier ? ` (${r.earlier} ${HE.reactions8}` : "")).join(", "),
    }));
    viewer.setBadges(lines.filter((l) => !l.moved));  // a re-divided wardrobe: the number points elsewhere now
    list.replaceChildren(...lines.map((l) => Object.assign(document.createElement("li"), { textContent:
      `${l.moved ? HE.reactions9 : ""}${cellName(l.wall, l.cell, l.moved ? 2 : walls())}: ${l.words}` })));
    const now = rows.reduce((sum, r) => sum + r.count, 0);
    box.hidden = !now;
    title.textContent = `${HE.reactions10}${now})`;
    if (now > total) announce(`${HE.reactions11} ${now} ${HE.reactions12}`);
    total = now;
  }

  document.querySelector("#friends-clear").onclick = async () => {
    if (!confirm(HE.reactions13)) return;
    try { await clear(); } catch { toast(HE.reactions14); return; }
    await refresh();
    announce(HE.reactions15);
  };

  const timer = setInterval(refresh, POLL_MS);
  document.addEventListener("visibilitychange", refresh);
  refresh();
}
