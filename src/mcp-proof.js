import { verify as verifySignature } from "node:crypto";

const TERMINAL_STATES = new Set([
  "completed",
  "failed",
  "cancelled",
  "rejected",
]);

export function inspectMcpRunProof({ createQuote, createRun, getProof }) {
  if (createRun.quoteId !== createQuote.quoteId) {
    throw new Error("create_run does not reference the created quote");
  }

  if (getProof.runId !== createRun.runId) {
    throw new Error("get_proof does not reference the created run");
  }

  if (getProof.claims.runId !== createRun.runId) {
    throw new Error("proof claims do not reference the created run");
  }

  if (getProof.claims.state !== getProof.state) {
    throw new Error("proof claims do not match the reported run state");
  }

  const payload = Buffer.from(JSON.stringify(getProof.claims));
  const signature = Buffer.from(getProof.signature, "base64");

  return {
    operations: [createQuote.operation, createRun.operation, getProof.operation],
    admitted: createRun.admitted === true,
    terminal: TERMINAL_STATES.has(getProof.state),
    verifiable: verifySignature(
      null,
      payload,
      getProof.publicKey,
      signature,
    ),
  };
}
