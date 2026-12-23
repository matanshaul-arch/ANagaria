import test from "node:test";
import assert from "node:assert/strict";
import { grainAxis, grainUV, isPlain, tilingNoise } from "../js/finish.js";

test("only near-neutral colours are treated as paint", () => {
  assert.deepEqual(["#d8ab75", "#7d5236", "#f0e5d2"].map(isPlain), [false, false, false]);
  assert.deepEqual(["#f8f7f4", "#000000", "#808080"].map(isPlain), [true, true, true]);
  assert.deepEqual(["#2b2d2f", "#121010", "#7f8a80"].map(isPlain), [true, true, true], "dark and greyish lacquers");
  assert.equal(isPlain("#3b322c"), false, "wenge is dark but still wood");
});

test("grain noise repeats without a seam and stays in range", () => {
  const noise = tilingNoise(5, 9, 17);
  for (const t of [0, 0.13, 0.5, 0.97]) {
    assert.ok(Math.abs(noise(0, t) - noise(1, t)) < 1e-9);
    assert.ok(Math.abs(noise(t, 0) - noise(t, 1)) < 1e-9);
    assert.ok(Math.abs(noise(0.99999, t) - noise(0, t)) < 1e-3);
    assert.ok(noise(t, t) >= 0 && noise(t, t) <= 1);
  }
});

test("grain is upright on doors and sides, sideways on shelves and drawers", () => {
  assert.deepEqual(["door", "side", "partition", "back"].map(grainAxis), [1, 1, 1, 1]);
  assert.deepEqual(["shelf", "drawer", null].map(grainAxis), [0, 0, 0]);
});

test("texture follows the grain on every face, in metres", () => {
  const point = [0.1, 0.7, 0.3];
  assert.deepEqual(grainUV(point, 1, 2), [0.7, 0.1]);  // front of a door
  assert.deepEqual(grainUV(point, 1, 0), [0.7, 0.3]);  // its narrow edge
  assert.deepEqual(grainUV(point, 1, 1), [0.1, 0.3]);  // its top, where the board was cut
});
