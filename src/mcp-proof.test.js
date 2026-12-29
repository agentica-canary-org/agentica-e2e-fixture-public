import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import { inspectMcpRunProof } from "./mcp-proof.js";

test("MCP create_quote -> create_run -> get_proof admits a run and returns a verifiable terminal proof", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const claims = {
    repository: "agentica-e2e-fixture-public",
    runId: "run-d40654df",
    state: "completed",
  };
  const signature = sign(
    null,
    Buffer.from(JSON.stringify(claims)),
    privateKey,
  ).toString("base64");

  const result = inspectMcpRunProof({
    createQuote: {
      operation: "create_quote",
      quoteId: "quote-d40654df",
    },
    createRun: {
      operation: "create_run",
      quoteId: "quote-d40654df",
      runId: "run-d40654df",
      admitted: true,
    },
    getProof: {
      operation: "get_proof",
      runId: "run-d40654df",
      state: "completed",
      claims,
      publicKey,
      signature,
    },
  });

  assert.deepEqual(result.operations, [
    "create_quote",
    "create_run",
    "get_proof",
  ]);
  assert.equal(result.admitted, true);
  assert.equal(result.terminal, true);
  assert.equal(result.verifiable, true);
});
