import assert from "node:assert/strict";
import { it } from "node:test";
import { hanamikoji_action } from "../build/release.js";

it("hanamikoji_action returns a non-empty string", () => {
  const history = "";
  const cards = "AABCDDG";
  const board = new Int8Array([0, 0, 0, 0, 0, 0, 0]);
  const out = hanamikoji_action(history, cards, board);
  assert.equal(typeof out, "string");
  assert.ok(out.length >= 2);
});
