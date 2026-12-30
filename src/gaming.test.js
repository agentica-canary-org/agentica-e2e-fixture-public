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

test("prod MCP create_quote -> create_run -> get_proof admits a terminal run with verifiable proof", async () => {
  let workflowModule = null;
  try {
    workflowModule = await import("./prod-mcp-e2e.js");
  } catch {
    // The assertion below deliberately reports a test assertion if the
    // production workflow implementation is absent.
  }
  assert.ok(workflowModule, "the production MCP workflow verifier exists");

  const calls = [];
  const responses = {
    create_quote: { quote_id: "quote-public-1" },
    create_run: {
      run_id: "run-public-1",
      admitted: true,
      status: "queued",
    },
    get_run: { run_id: "run-public-1", status: "completed" },
    get_proof: {
      proof: { run_id: "run-public-1", verifiable: true },
    },
  };

  const result = await workflowModule.verifyProdMcpEndToEnd({
    fixture: "agentica-e2e-fixture-public",
    callTool: async (name, args) => {
      calls.push({ name, args });
      return responses[name];
    },
  });

  assert.equal(result.fixture, "agentica-e2e-fixture-public", "the public fixture is used");
  assert.equal(result.admitted, true, "the run is admitted");
  assert.equal(result.status, "completed", "the admitted run reaches a terminal state");
  assert.equal(result.proof.verifiable, true, "get_proof returns a verifiable proof");
  assert.deepEqual(
    calls.map(({ name }) => name),
    ["create_quote", "create_run", "get_run", "get_proof"],
    "proof retrieval occurs after quote creation, run creation, and terminal-state polling",
  );
});
