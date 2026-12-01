import assert from "node:assert/strict";
import test from "node:test";
import { formatName } from "./format.js";

test("trims surrounding space", () => {
  assert.equal(formatName("  Ada  "), "Ada");
});

test("title-cases each lowercase word in a name", () => {
  assert.equal(formatName("ada lovelace"), "Ada Lovelace");
});
