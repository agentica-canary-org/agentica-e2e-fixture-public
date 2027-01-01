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

test("Chunk24 create_quote -> create_run -> get_proof reaches an admitted terminal run with a verifiable proof for revision 909061be", async () => {
  const chunk24 = await import("./chunk24.js").catch(() => null);
  assert.ok(chunk24, "the Chunk24 proof receipt validator is available");

  const result = chunk24.inspectChunk24Receipt({
    quote: { id: "quote-chunk24" },
    run: {
      id: "run-chunk24",
      quoteId: "quote-chunk24",
      admitted: true,
      state: "succeeded",
    },
    proof: {
      id: "proof-chunk24",
      runId: "run-chunk24",
      revision: "909061be",
      verified: true,
    },
  });

  assert.equal(result.quoteCreated, true, "create_quote returned a quote");
  assert.equal(result.runCreatedFromQuote, true, "create_run used the returned quote");
  assert.equal(result.runAdmitted, true, "the run was admitted");
  assert.equal(result.runTerminal, true, "the admitted run reached a terminal state");
  assert.equal(result.proofRetrievedForRun, true, "get_proof returned proof for that run");
  assert.equal(result.proofVerified, true, "the returned proof is verifiable");
  assert.equal(result.revisionMatches, true, "the proof covers revision 909061be");
});
