import { test } from "node:test";
import assert from "node:assert/strict";
import { strings } from "../js/strings.he.js";
import { CONTACT_KINDS, EVENT_KINDS, STAGES, parseTags, stageNote, tagsText, taskClass } from "../js/crm-model.mjs";

test("every CRM stage and timeline event has a Hebrew name", () => {
  for (const stage of STAGES) assert.ok(strings[`crm_stage_${stage}`], stage);
  for (const kind of EVENT_KINDS) assert.ok(strings[`crm_event_${kind}`], kind);
});

test("tags are split on commas and new lines, and trimmed", () => {
  assert.deepEqual(parseTags(" vip , \u05e9\u05e0\u05d9 \u05de\u05d9\u05dc\u05d9\u05dd,,\nx"), ["vip", "\u05e9\u05e0\u05d9 \u05de\u05d9\u05dc\u05d9\u05dd", "x"]);
  assert.deepEqual(parseTags(""), []);
  assert.equal(tagsText(["a", "b"]), "a, b");
});

test("task rows are marked done or overdue", () => {
  assert.equal(taskClass({ done: true, overdue: false }), "crm-done");
  assert.equal(taskClass({ done: false, overdue: true }), "crm-overdue");
  assert.equal(taskClass({ done: false, overdue: false }), "");
});

test("a manual stage shows what the orders say, and flags a live order under lost", () => {
  assert.equal(stageNote({ stage_override: null, derived_stage: "review" }), null);
  assert.deepEqual(stageNote({ stage_override: "lost", derived_stage: "review" }), { derived: "review", attention: true });
  assert.deepEqual(stageNote({ stage_override: "lost", derived_stage: "customer" }), { derived: "customer", attention: false });
});

test("contact kinds, directions and navigation labels all have Hebrew names", () => {
  for (const kind of CONTACT_KINDS) assert.ok(strings[`crm_contact_${kind}`], kind);
  for (const direction of ["in", "out"]) assert.ok(strings[`crm_contact_${direction}`], direction);
  for (const screen of ["board", "list", "reports"]) assert.ok(strings[`crm_nav_${screen}`], screen);
});
