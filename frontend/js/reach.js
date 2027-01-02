// "What can I reach?" (task 21). Pure functions: a person's height and the design in, what is too high out.
// An estimate only. The height stays in the page: it is never sent, saved or drawn on the shared image.
import { cellHeights } from "./geometry.js";
import { HE } from "./strings.he.js";

export const MIN_CM = 100, MAX_CM = 210, STOOL_CM = 30;
// Overhead grip reach divided by body height. Medians of US adults give about 1.21-1.22
// (NCSU Ergonomics Center, Anthropometry Summary Tables), rounded down to stay on the careful side.
export const GRIP_RATIO = 1.2;

/** The typed height in cm, or null when it is empty or not a sensible height. */
export function parseHeight(text) {
  const cm = Number(String(text).trim() || NaN);
  return cm >= MIN_CM && cm <= MAX_CM ? cm : null;
}

/** How high the hand gets, in mm. */
export const reachOf = (cm, stool = false) => Math.round(cm * 10 * GRIP_RATIO) + (stool ? STOOL_CM * 10 : 0);

/** Every shelf and hanging rail above the hand: [{ wall, cell, kind: "shelf" | "rail", index, height }], heights in mm. */
export function tooHigh(data, c, reach) {
  // Compared in whole cm, as they are shown: "up to 172" must not come with a shelf that is too high at 172.
  return data.walls.flatMap((wall, wi) => wall.cells.flatMap((cell, ci) => {
    const { shelves, rail } = cellHeights(cell, data.height, c);
    const list = shelves.map((mid, index) => ({ wall: wi, cell: ci, kind: "shelf", index, height: Math.round(mid + c.panel / 2) }));  // the surface things lie on
    if (rail !== null) list.push({ wall: wi, cell: ci, kind: "rail", index: 0, height: Math.round(rail) });
    return list.filter((item) => Math.round(item.height / 10) > Math.round(reach / 10));
  }));
}

const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

/** One sentence for the screen and for screen readers. */
export function reachText(items, reach) {
  const shelves = items.filter((i) => i.kind === "shelf").length, rails = items.length - shelves;
  const parts = [shelves && count(shelves, HE.reach1, HE.designer64), rails && count(rails, HE.reach2, HE.reach3)].filter(Boolean);
  const found = !parts.length ? HE.reach4 : `${parts.join(rails > 1 ? HE.reach5 : HE.reach6)} ${items.length === 1 ? HE.reach7 : HE.reach8} ${HE.reach9}`;
  return `${HE.reach10} ${Math.round(reach / 10)} ${HE.designer93} ${found}`;
}

/** One line per item, shelves counted from the bottom. */
export const reachList = (items, walls) => items.map((i) =>
  `${walls > 1 ? `${HE.chat26} ${i.wall + 1}, ` : ""}${HE.designer76} ${i.cell + 1}: ${i.kind === "rail" ? HE.reach11 : `${HE.gameData4} ${i.index + 1} ${HE.parts9}`}, ${HE.reach12} ${Math.round(i.height / 10)} ${HE.apprentice2}`);
