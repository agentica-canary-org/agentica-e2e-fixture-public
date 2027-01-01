const TERMINAL_RUN_STATES = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "timed_out",
]);

export function inspectChunk24Receipt(receipt) {
  const quoteId = receipt?.quote?.id;
  const runId = receipt?.run?.id;
  const proof = receipt?.proof;

  return Object.freeze({
    quoteCreated: typeof quoteId === "string" && quoteId.length > 0,
    runCreatedFromQuote:
      typeof runId === "string" &&
      runId.length > 0 &&
      receipt?.run?.quoteId === quoteId,
    runAdmitted: receipt?.run?.admitted === true,
    runTerminal: TERMINAL_RUN_STATES.has(receipt?.run?.state),
    proofRetrievedForRun:
      proof != null &&
      typeof proof.id === "string" &&
      proof.id.length > 0 &&
      proof.runId === runId,
    proofVerified: proof?.verified === true,
    revisionMatches: proof?.revision === "909061be",
  });
}
