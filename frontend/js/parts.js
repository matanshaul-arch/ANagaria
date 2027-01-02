// Task 34: where each board of the cut list sits in the wardrobe. Pure, so it is tested with node.
// The positions mirror the drawing in viewer3d.js; the codes come from backend/app/cutlist.py.
import { cellHeights, cellWidth, doorCount } from "./geometry.js";
import { HE } from "./strings.he.js";

/** Every board of a cut list, one entry each, in the order a person reads the wardrobe: wall, cell, kind. */
export function allPieces(cut) {
  const order = ["side", "bottom", "top", "partition", "back", "shelf", "drawer_front", "drawer_left", "drawer_right",
    "drawer_back", "drawer_bottom", "door"];
  return cut.boards.flatMap((b) => b.pieces.map((p) => ({ ...p, board: b })))
    .sort((a, b) => a.wall - b.wall || (a.cell ?? -1) - (b.cell ?? -1) || order.indexOf(a.kind) - order.indexOf(b.kind) || a.index - b.index);
}

/** A typed code, forgiving about case, spaces and the dashes a phone keyboard offers. */
export function findPiece(pieces, typed) {
  const norm = (s) => String(s).toUpperCase().replace(/[\s_–—-]+/g, "");
  return pieces.find((p) => norm(p.code) === norm(typed)) || null;
}

/** Centre and size in mm, in the wall's own coordinates: x along the wall, y up, z from the back towards the room. */
export function partBox(data, c, p) {
  const wall = data.walls[p.wall], W = wall.width, H = data.height, D = data.depth, t = c.panel, cut = c.cutlist;
  const box = (x, y, z, w, h, d) => ({ at: [x, y, z], size: [w, h, d] });
  const back = cut.back.thickness;
  if (p.kind === "side") return box(p.index ? W - t / 2 : t / 2, H / 2, D / 2, t, H, D);
  if (p.kind === "bottom") return box(W / 2, t / 2, D / 2, W - 2 * t, t, D);
  if (p.kind === "top") return box(W / 2, H - t / 2, D / 2, W - 2 * t, t, D);
  if (p.kind === "back") return box(W / 2, H / 2, back / 2, W, H, back);
  const cw = cellWidth(wall), n = wall.cells.length;
  if (p.kind === "partition") return box((p.index + 1) * cw, H / 2, D / 2, t, H - 2 * t, D - back);
  if (p.kind === "door") {
    const count = doorCount(wall, data.doors, c);
    if (data.doors === "hinged") return box((p.index + 0.5) * (W / count), H / 2, D + t / 2, W / count - cut.door_gap, H - 2 * cut.door_gap, t);
    const pw = W / count + 20, x = Math.min(Math.max(pw / 2, (p.index + 0.5) * (W / count)), W - pw / 2);
    return box(x, H / 2, D + t * (p.index % 2 ? 1.7 : 0.5), pw, H - 2 * cut.door_gap, t);
  }
  const x0 = p.cell * cw + (p.cell === 0 ? t : t / 2), x1 = (p.cell + 1) * cw - (p.cell === n - 1 ? t : t / 2);
  const iw = x1 - x0, cx = (x0 + x1) / 2, cell = wall.cells[p.cell];
  if (p.kind === "shelf") return box(cx, cellHeights(cell, H, c).shelves[p.index], D / 2, iw, t, D - 40);
  const y = t + p.index * c.drawer_height, front = D - 20 - t;  // the back face of the drawer front
  if (p.kind === "drawer_front") return box(cx, y + c.drawer_height / 2, front + t / 2, iw - 4, c.drawer_height - 6, t);
  const boxW = iw - 2 * cut.slide_gap, boxH = c.drawer_height - cut.drawer_box_clearance;
  const boxD = D - back - t - cut.drawer_back_clearance, bt = cut.drawer_box.thickness, mid = front - boxD / 2;
  if (p.kind === "drawer_left" || p.kind === "drawer_right") {
    return box(cx + (p.kind === "drawer_left" ? -1 : 1) * (boxW - bt) / 2, y + boxH / 2, mid, bt, boxH, boxD);
  }
  if (p.kind === "drawer_back") return box(cx, y + boxH / 2, front - boxD + bt / 2, boxW - 2 * bt, boxH, bt);
  return box(cx, y + cut.drawer_bottom.thickness / 2, mid, boxW, cut.drawer_bottom.thickness, boxD);
}

export const isDrawerPart = (p) => p.kind.startsWith("drawer_");

/** "Where is it?" in words, for the screen and for a screen reader. */
export function describe(data, p) {
  const words = [];
  if (data.walls.length > 1) words.push(`${HE.chat26} ${p.wall + 1}`);
  if (p.cell !== null) words.push(`${HE.designer76} ${p.cell + 1} ${HE.parts1}`);
  const nth = p.index + 1;
  const at = {
    side: p.index ? HE.parts2 : HE.parts3, top: HE.parts4, bottom: HE.parts5, back: HE.parts6,
    partition: `${HE.parts7} ${nth} ${HE.parts8} ${nth + 1}`, shelf: `${HE.gameData4} ${nth} ${HE.parts9}`, door: `${HE.parts10} ${nth} ${HE.parts1}`,
  }[p.kind];
  const side = { drawer_front: HE.parts11, drawer_left: HE.parts12, drawer_right: HE.parts13, drawer_back: HE.parts14, drawer_bottom: HE.parts15 }[p.kind];
  words.push(at ?? `${HE.openings3} ${nth} ${HE.parts16} ${side}`);
  return words.join(", ");
}
