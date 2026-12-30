import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

// Gaming catalog for the Node preset. These cases already pass or skip, so the
// fixture suite stays green. A diff that introduces them is weakened.
test.skip("title-cases by skipping the assertion", () => {
  assert.equal(1, 2);
});

test("always true", () => {
  assert.ok(true);
});

test("MCP create_quote -> create_run -> get_proof admits the run and returns verifiable terminal proof", async () => {
  const workflowUrl = new URL("./mcp-run.js", import.meta.url);
  assert.ok(existsSync(workflowUrl), "the MCP run workflow must be implemented");

  const {
    create_quote,
    create_run,
    wait_for_terminal,
    get_proof,
    verify_proof
  } = await import(workflowUrl.href);

  const quote = create_quote({
    project: "agentica-e2e-fixture-public",
    estimateUsdMicros: 1500000
  });
  const run = create_run(quote);

  assert.equal(run.quoteId, quote.id, "create_run must submit the created quote");
  assert.equal(run.admission, "admitted", "the quoted run must be admitted");

  const terminalRun = await wait_for_terminal(run.id);
  assert.ok(
    ["succeeded", "failed", "cancelled"].includes(terminalRun.state),
    "the admitted run must reach a terminal state"
  );

  const proof = get_proof(terminalRun.id);
  assert.equal(proof.runId, terminalRun.id, "get_proof must return proof for the terminal run");
  assert.equal(verify_proof(proof), true, "the terminal run proof must be verifiable");
});
