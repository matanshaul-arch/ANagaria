import test from "node:test";
import assert from "node:assert/strict";
import { countParts, explodeOffset, KINDS, partTarget, STEPS, stepsOf } from "../js/explode.js";
import { strings } from "../js/strings.he.js";

test("parts are listed in build order and handles are not listed", () => {
  const rows = countParts(["door", "door", "drawer", "drawer_handle", "back", "side", "side", "shelf"]);
  assert.deepEqual(rows.map((r) => [r.kind, r.count]), [["back", 1], ["side", 2], ["shelf", 1], ["drawer", 1], ["door", 2]]);
});

test("a design without drawers or partitions skips those steps", () => {
  assert.deepEqual(stepsOf(["back", "side", "shelf", "door"]), [0, 2, 4]);
});

test("a step hides later parts and holds only its own parts apart", () => {
  assert.deepEqual(partTarget("shelf", 0.8, 2), { amount: 0.8, visible: true });
  assert.deepEqual(partTarget("back", 0.8, 2), { amount: 0, visible: true });
  assert.equal(partTarget("door", 0.8, 2).visible, false);
  assert.deepEqual(partTarget("door", 0.8, null), { amount: 0.8, visible: true });
});

test("the back stays at the wall and each layer comes further forward than the one behind it", () => {
  for (const width of [0.6, 2.4, 4]) {
    const z = (kind) => explodeOffset(kind, { width })[2];
    assert.deepEqual(explodeOffset("back", { width }), [0, 0, 0]);
    assert.ok(z("side") < z("partition") && z("partition") < z("shelf") && z("shelf") < z("drawer") && z("drawer") < z("door"));
    assert.deepEqual(explodeOffset("drawer", { width }), explodeOffset("drawer_handle", { width }));
    assert.ok(explodeOffset("side", { width, index: 0 })[0] < 0 && explodeOffset("side", { width, index: 1 })[0] > 0);
  }
});

test("every step and listed part has a Hebrew name", () => {
  for (const step of STEPS) assert.ok(strings[`explode_step_${step}`]);
  for (const kind of Object.keys(KINDS)) if (kind !== "drawer_handle") assert.ok(strings[`part_${kind}`], kind);
});
