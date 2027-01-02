// Task 18: the interface's Hebrew lives in one file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { HE } from "../js/strings.he.js";

const dir = new URL("../js/", import.meta.url);
const files = readdirSync(dir).filter((f) => /\.m?js$/.test(f) && f !== "strings.he.js");
const code = (f) => readFileSync(new URL(f, dir), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");

test("no Hebrew outside strings.he.js (comments aside)", () => {
  assert.deepEqual(files.filter((f) => /[א-ת]/.test(code(f))), []);
});

test("every referenced string exists", () => {
  const missing = files.flatMap((f) => [...code(f).matchAll(/\bHE\.(\w+)/g)].filter(([, key]) => !(key in HE)).map(([ref]) => `${f}: ${ref}`));
  assert.deepEqual(missing, []);
});
