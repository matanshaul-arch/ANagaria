// Noa's suggestion chips (task 7). Pure: design state in, chip texts out. Each text is sent to Noa as the customer's message.
import { cellWidth, hasRail } from "./geometry.js";
import { HE } from "./strings.he.js";

const SUMMARY = HE.suggestions1;

/** Would this cell pass the server's cell checks? Mirrors domain.validate(), only to avoid offering a change that cannot be built. */
function fits(cell, wall, height, c) {
  if (cell.shelves > c.max_count || cell.drawers > c.max_count) return false;
  if (cell.drawers && cellWidth(wall) < c.drawer_min_cell_width) return false;
  const used = cell.drawers * c.drawer_height + (hasRail(cell) ? c.hang_height : 0) + cell.shelves * c.shelf_gap;
  return used <= height - 2 * c.panel;
}

function forDimensions({ data, c }) {
  const list = [HE.suggestions2];
  if (data.category === "wardrobe") list.push(HE.suggestions3);
  // Changing the number of walls resets the doors on the server, so offer it only when there are none to lose.
  else if (data.walls.length < c.max_walls_walkin && data.doors === "none") list.push(HE.suggestions4);
  return list;
}

function forCell({ data, c }, { wall: wi, cell: ci }) {
  const wall = data.walls[wi], cell = wall.cells[ci];
  const where = `${HE.designer76} ${ci + 1}${data.walls.length > 1 ? ` ${HE.suggestions5} ${wi + 1}` : ""}`;
  const can = (patch) => fits({ ...cell, ...patch }, wall, data.height, c);
  const list = [];
  if (can({ drawers: cell.drawers + 2 })) list.push(`${HE.suggestions6}${where}`);
  else if (cell.drawers) list.push(`${HE.suggestions7}${where}`);
  if (can({ shelves: cell.shelves + 1 })) list.push(`${HE.suggestions8}${where}`);
  else if (cell.shelves) list.push(`${HE.suggestions9}${where}`);
  if (!hasRail(cell) && data.depth >= c.rail_min_depth && can({ kind: "hang" })) list.push(`${HE.suggestions10} ${where} ${HE.suggestions11}`);
  return list;
}

function forInterior(ctx) {
  const { data, selected, c } = ctx;
  if (selected && data.walls[selected.wall]?.cells[selected.cell]) return forCell(ctx, selected);
  // No cell chosen: ask, do not order a change that Noa would have to guess a cell for.
  return [HE.suggestions12, data.depth >= c.rail_min_depth ? HE.suggestions13 : HE.suggestions14];
}

function forExterior({ data, materials }) {
  const list = [];
  const priced = materials.filter((m) => m.price_pct != null);  // no price rule: the design could not be submitted
  const next = priced[(priced.findIndex((m) => m.code === data.material) + 1) % priced.length];
  if (next && next.code !== data.material) list.push(`${HE.suggestions15}${next.name}`);
  if (data.doors === "none") list.push(HE.suggestions16);
  else list.push(data.doors === "hinged" ? HE.suggestions17 : HE.suggestions18, data.mirror ? HE.suggestions19 : HE.suggestions20);
  return list;
}

const forSummary = () => [SUMMARY, HE.suggestions21];

const BY_STEP = { 1: forDimensions, 2: forInterior, 3: forExterior, 4: forSummary };

/** ctx: { view, step, selected, orderMode, c: constraints, materials: [{ code, name, price_pct }] } → [text], most relevant first. */
export function suggestionsFor({ view, step, selected, orderMode, c, materials }) {
  if (!view) return [];
  const price = view.quote.available ? [HE.suggestions22] : [];  // Noa is not told which price rule is missing
  // Noa cannot edit a submitted design, and in the carpenter's order mode the order is not "mine".
  if (orderMode) return [SUMMARY, ...price];
  if (view.locked) return [HE.suggestions23, SUMMARY, ...price];
  if (view.issues.length) {
    const many = view.issues.length > 1;
    const fixable = view.issues.some((i) => i.fix);
    return [...(fixable ? [many ? HE.suggestions24 : HE.suggestions25] : []), HE.suggestions26, ...price];
  }
  return [...BY_STEP[step]({ data: view.data, selected, c, materials }), ...price];
}
