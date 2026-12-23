// Exploded view: which parts the wardrobe is made of, in what order they are built, and where each one
// moves when the wardrobe is taken apart. Numbers only (metres, in the wall's own axes), so it is testable without WebGL.

export const STEPS = ["body", "partitions", "shelves", "drawers", "doors"];

// kind -> build step. Handles travel with their front and are not listed on their own.
export const KINDS = {
  back: "body", side: "body", bottom: "body", top: "body",
  partition: "partitions",
  shelf: "shelves", rail: "shelves",
  drawer: "drawers", drawer_handle: "drawers",
  door: "doors",
};
const HIDDEN = new Set(["drawer_handle"]);

// index/count place doors and side panels: side 0 is the left panel, side 1 the right one.
export function explodeOffset(kind, { width, index = 0, count = 1 }) {
  const reach = Math.max(0.7, Math.min(1.3, width / 2));
  switch (kind) {
    case "side": return [index ? 0.35 : -0.35, 0, 0.25 * reach];
    case "bottom": return [0, 0, 0.25 * reach];
    case "top": return [0, 0.4, 0.25 * reach];
    case "partition": return [0, 0, 0.5 * reach];
    case "shelf": case "rail": return [0, 0, 1.0 * reach];
    case "drawer": case "drawer_handle": return [0, 0, 1.45 * reach];
    // Doors also slide aside, so the parts behind them stay in view.
    case "door": return [-0.3 * width + (index - (count - 1) / 2) * 0.08, 0, 1.95 * reach];
    default: return [0, 0, 0];  // the back stays against the wall
  }
}

// step === null: every part comes apart. Otherwise build up to this step, with only its own parts held apart.
export function partTarget(kind, amount, step) {
  const phase = STEPS.indexOf(KINDS[kind]);
  if (step === null) return { amount, visible: true };
  return { amount: phase === step ? amount : 0, visible: phase <= step };
}

// Rows for the parts list, in build order: [{ kind, step, count }].
export function countParts(kinds) {
  return Object.keys(KINDS).filter((kind) => !HIDDEN.has(kind))
    .map((kind) => ({ kind, step: STEPS.indexOf(KINDS[kind]), count: kinds.filter((k) => k === kind).length }))
    .filter((row) => row.count > 0);
}

// Steps this design really has: a wardrobe without drawers skips the drawers step.
export function stepsOf(kinds) {
  return [...new Set(countParts(kinds).map((row) => row.step))].sort();
}
