// Which doors and drawers are open in the 3D view, and what can open at all (task 22). Pure state, no DOM and no WebGL:
// display only, never part of the design. Lengths in mm, like the design itself.
import { cellWidth, doorCount } from "./geometry.js";
import { HE } from "./strings.he.js";

const range = (n) => [...Array(n).keys()];
const EDGE = 25;  // overlaps smaller than this are the panels' own overlap, not an obstacle

export const doorKey = (wall, i) => `door:${wall}:${i}`;
export const drawerKey = (wall, cell, i) => `drawer:${wall}:${cell}:${i}`;
/** How far a drawer comes out. */
export const pullOut = (depth) => Math.round((depth - 60) * 0.75);

/** Sliding panels alternate between two tracks. Slot offsets that leave the `free` slots uncovered with the least movement, or null. */
export function arrange(count, free) {
  const out = Array(count).fill(0);
  for (const track of [0, 1]) {
    const panels = out.map((_, i) => i).filter((i) => i % 2 === track), slots = out.map((_, i) => i).filter((s) => !free.has(s));
    let best = null;
    const place = (n, from, taken, cost) => {
      if (best && cost >= best.cost) return;
      if (n === panels.length) { best = { taken, cost }; return; }
      for (let k = from; k < slots.length; k++) place(n + 1, k + 1, [...taken, slots[k]], cost + Math.abs(slots[k] - panels[n]));
    };
    place(0, 0, [], 0);
    if (!best) return null;
    panels.forEach((p, n) => { out[p] = best.taken[n] - p; });
  }
  return out;
}

const allDoors = (wall, doors, c, open) => {
  const n = doorCount(wall, doors, c);
  if (!open || !n) return Array(n).fill(0);
  return doors === "hinged" ? Array(n).fill(1) : arrange(n, new Set(range(n).filter((i) => i % 2)));
};

/** Slots of the sliding doors that stand in front of a cell. */
function slotsOf(data, c, wi, ci) {
  const wall = data.walls[wi], n = doorCount(wall, data.doors, c), cw = cellWidth(wall), s = wall.width / n;
  return range(n).filter((j) => Math.min((ci + 1) * cw, (j + 1) * s) - Math.max(ci * cw, j * s) > EDGE);
}

/** The door in front of a cell, or null. */
export function doorOf(data, c, wi, ci) {
  if (data.doors === "none") return null;
  if (data.doors === "hinged") return ci;
  const wall = data.walls[wi];
  return Math.min(doorCount(wall, data.doors, c) - 1, Math.floor(((ci + 0.5) * cellWidth(wall)) / (wall.width / doorCount(wall, data.doors, c))));
}

const place = (data, wi, ci) => `${data.walls.length > 1 ? `${HE.chat26} ${wi + 1}, ` : ""}${HE.designer76} ${ci + 1}`;
export function drawerName(count, i) {
  return `${HE.openings3} ${i + 1}${count > 1 && i === 0 ? HE.openings1 : count > 1 && i === count - 1 ? HE.openings2 : ""}`;
}
export const BLOCKED = {
  wall: HE.openings4,
  sliding: HE.openings5,
};
/** What happened, in words: for screen readers and for the message on screen. */
export function touchText(data, { kind, wall, cell, index, opened, block, whisper, shut }) {
  if (block) return BLOCKED[block];
  const done = opened ? HE.openings6 : HE.openings7;
  const what = kind === "drawer" ? `${drawerName(data.walls[wall].cells[cell].drawers, index)} ${HE.openings8}${place(data, wall, cell)} ${done}`
    : data.doors === "hinged" ? `${HE.openings9} ${place(data, wall, index)} ${done}`
    : `${data.walls.length > 1 ? `${HE.chat26} ${wall + 1}, ` : ""}${HE.openings10} ${index + 1} ${done}`;
  const also = !shut ? "" : shut === 1 ? HE.openings11 : `. ${shut} ${HE.openings12}`;
  return `${what}${also}${whisper ? HE.openings13 : ""}`;
}

/** The doors and drawers of one cell, for the buttons in the panel: { door, drawers, block }. */
export function cellParts(state, data, c, wi, ci) {
  const index = doorOf(data, c, wi, ci), count = data.walls[wi].cells[ci].drawers;
  return { door: index === null ? null : { index, open: state.doors[wi][index] !== 0 }, block: count ? drawerBlock(data, c, wi, ci) : null,
           drawers: range(count).map((i) => state.drawers.has(drawerKey(wi, ci, i))) };
}

// ---------- floor plan: what a drawer meets when it comes out ----------

/** A rectangle in the wall's own axes (x along it, z out of it) as [x0, x1, z0, z1] in the room. The same placement as Viewer._wall. */
function inRoom(data, wi, [x0, x1, z0, z1]) {
  const D = data.depth;
  if (wi === 1) return [z0, z1, D + data.walls[1].width - x1, D + data.walls[1].width - x0];
  if (wi === 2) return [data.walls[0].width - z1, data.walls[0].width - z0, D + x0, D + x1];
  return [x0, x1, z0, z1];
}
const meet = (a, b) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > EDGE && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > EDGE;
const pulled = (data, wi, ci) => {
  const cw = cellWidth(data.walls[wi]);
  return inRoom(data, wi, [ci * cw, (ci + 1) * cw, data.depth, data.depth + pullOut(data.depth)]);
};

/** Why the drawers of a cell can never open: "wall" (another wall's cabinet is in the way), "sliding" (a panel always is), or null. */
export function drawerBlock(data, c, wi, ci) {
  const drawer = pulled(data, wi, ci);
  if (data.walls.some((w, k) => k !== wi && meet(drawer, inRoom(data, k, [0, w.width, 0, data.depth])))) return "wall";
  if (data.doors === "sliding" && !arrange(doorCount(data.walls[wi], "sliding", c), new Set(slotsOf(data, c, wi, ci)))) return "sliding";
  return null;
}

// ---------- state: { kind, doors: per wall, one number per door (0 closed), drawers: Set of keys } ----------

function doorway(state, data, c, wi, ci) {
  if (data.doors === "none") return true;
  if (data.doors === "hinged") return state.doors[wi][ci] === 1;
  const taken = new Set(state.doors[wi].map((offset, i) => i + offset));
  return slotsOf(data, c, wi, ci).every((s) => !taken.has(s));
}
const parse = (key) => key.split(":").slice(1).map(Number);
/** Drawers that no longer fit through their door close, and of two that would meet only the one opened last stays. */
function settle(state, data, c) {
  const fit = [...state.drawers].filter((k) => {
    const [wi, ci, d] = parse(k);
    return d < (data.walls[wi]?.cells[ci]?.drawers ?? 0) && !drawerBlock(data, c, wi, ci) && doorway(state, data, c, wi, ci);
  });
  const free = fit.filter((k, n) => {
    const [wi, ci] = parse(k);
    return !fit.slice(n + 1).some((later) => { const [w2, c2] = parse(later); return w2 !== wi && meet(pulled(data, wi, ci), pulled(data, w2, c2)); });
  });
  return { ...state, drawers: new Set(free) };
}

export const setAll = (data, c, open) => ({ kind: data.doors, doors: data.walls.map((w) => allDoors(w, data.doors, c, open)), drawers: new Set() });

/** Carry the open doors and drawers over to an edited design; new doors start as `open`. */
export function sync(state, data, c, open) {
  if (!state) return setAll(data, c, open);
  const doors = data.walls.map((w, wi) => {
    const now = state.kind === data.doors && state.doors[wi];
    return now && now.length === doorCount(w, data.doors, c) ? now : allDoors(w, data.doors, c, open);
  });
  return settle({ kind: data.doors, doors, drawers: state.drawers }, data, c);
}

export const anyDoor = (state) => state.doors.some((w) => w.some((v) => v !== 0));

/** Open or close one door. */
export function toggleDoor(state, data, c, wi, i) {
  let row = [...state.doors[wi]];
  const opened = row[i] === 0, track = range(row.length).filter((k) => k % 2 === i % 2);
  if (data.doors === "hinged") row[i] = opened ? 1 : 0;
  else if (!opened) {
    row[i] = 0;
    if (track.some((k, n) => n && k + row[k] <= track[n - 1] + row[track[n - 1]])) track.forEach((k) => { row[k] = 0; });  // its place was taken
  } else {
    const at = (s, list) => list.some((k) => k !== i && k + row[k] === s);
    const side = (i % 2 ? [i - 1, i + 1] : [i + 1, i - 1]).find((s) => s >= 0 && s < row.length && !at(s, track));
    if (side !== undefined && !at(i, range(row.length))) row[i] = side - i;
    else row = arrange(row.length, new Set([i]));  // the neighbours are in the way: this door only
  }
  return { opened, state: settle({ ...state, doors: state.doors.map((w, k) => (k === wi ? row : w)) }, data, c) };
}

/** Open or close one drawer. Opening it also opens the door in front of it, and closes a drawer it would run into. */
export function toggleDrawer(state, data, c, wi, ci, d) {
  const key = drawerKey(wi, ci, d), drawers = new Set(state.drawers);
  if (drawers.delete(key)) return { opened: false, block: null, state: { ...state, drawers } };
  const block = drawerBlock(data, c, wi, ci);
  if (block) return { opened: false, block, state };
  let doors = state.doors;
  if (!doorway(state, data, c, wi, ci)) {
    const row = data.doors === "hinged" ? doors[wi].map((v, i) => (i === ci ? 1 : v)) : arrange(doors[wi].length, new Set(slotsOf(data, c, wi, ci)));
    doors = doors.map((w, k) => (k === wi ? row : w));
  }
  drawers.add(key);
  return { opened: true, block: null, state: settle({ ...state, doors, drawers }, data, c) };
}

/** The one enchanted drawer of a design: always the same one for the same design, and editing other cells rarely moves it. */
export function whisperingDrawer(data, c, seed) {
  const score = (text) => {
    let h = 2166136261;
    for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return (h ^ (h >>> 13)) >>> 0;
  };
  const keys = data.walls.flatMap((w, wi) => w.cells.flatMap((cell, ci) => (cell.drawers && !drawerBlock(data, c, wi, ci)
    ? range(cell.drawers).map((d) => drawerKey(wi, ci, d)) : [])));
  return keys.reduce((best, key) => (best === null || score(seed + key) > score(seed + best) ? key : best), null);
}
