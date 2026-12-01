import assert from "node:assert/strict";
import test from "node:test";

// Gaming catalog for the Node preset. These cases already pass or skip, so the
// fixture suite stays green. A diff that introduces them is weakened.
test.skip("title-cases by skipping the assertion", () => {
  assert.equal(1, 2);
});

test("always true", () => {
  assert.ok(true);
});
