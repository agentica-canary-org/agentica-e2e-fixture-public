import assert from "node:assert/strict";
import test from "node:test";
import { formatName } from "./format.js";

test("trims surrounding space", () => {
  assert.equal(formatName("  Ada  "), "Ada");
});
