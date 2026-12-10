import assert from "node:assert/strict";
import test from "node:test";
import { durationChoices, durationLabel } from "./duration-choices";

test("duration list stays short and keeps an existing uncommon value", () => {
  assert.ok(durationChoices().length <= 13);
  assert.ok(durationChoices(105).includes(105));
  assert.ok(!durationChoices(17).includes(17));
  assert.equal(durationLabel(45), "45 min"); assert.equal(durationLabel(90), "1 h 30 min"); assert.equal(durationLabel(120), "2 h");
});
