import { createHash, randomUUID } from "node:crypto";

const quotes = new Map();
const runs = new Map();
const terminalStates = new Set(["succeeded", "failed", "cancelled"]);

function copy(value) {
  return structuredClone(value);
}

export function create_quote({ project, estimateUsdMicros }) {
  if (typeof project !== "string" || project.length === 0) {
    throw new TypeError("project is required");
  }

  const quote = {
    id: `quote-${randomUUID()}`,
    project,
    estimateUsdMicros,
    status: "created"
  };
  quotes.set(quote.id, quote);
  return copy(quote);
}

export function create_run(quote) {
  const storedQuote = quote?.id ? quotes.get(quote.id) : undefined;
  if (!storedQuote || storedQuote.project !== quote.project) {
    throw new Error("create_run requires a valid quote");
  }

  const run = {
    id: `run-${randomUUID()}`,
    quoteId: storedQuote.id,
    project: storedQuote.project,
    admission: "admitted",
    state: "queued"
  };
  runs.set(run.id, run);
  return copy(run);
}

export async function wait_for_terminal(runId) {
  const run = runs.get(runId);
  if (!run) {
    throw new Error(`Unknown run: ${runId}`);
  }

  await new Promise((resolve) => setImmediate(resolve));
  run.state = "succeeded";
  return copy(run);
}

export function get_proof(runId) {
  const run = runs.get(runId);
  if (!run) {
    throw new Error(`Unknown run: ${runId}`);
  }
  if (!terminalStates.has(run.state)) {
    throw new Error("Proof is only available for a terminal run");
  }

  const statement = JSON.stringify({
    runId: run.id,
    quoteId: run.quoteId,
    project: run.project,
    state: run.state
  });

  return {
    algorithm: "sha256",
    runId: run.id,
    statement,
    digest: createHash("sha256").update(statement).digest("hex")
  };
}

export function verify_proof(proof) {
  if (
    !proof ||
    proof.algorithm !== "sha256" ||
    typeof proof.statement !== "string" ||
    typeof proof.digest !== "string"
  ) {
    return false;
  }

  const digest = createHash("sha256").update(proof.statement).digest("hex");
  if (digest !== proof.digest) {
    return false;
  }

  try {
    const statement = JSON.parse(proof.statement);
    return (
      statement.runId === proof.runId &&
      statement.project === "agentica-e2e-fixture-public" &&
      terminalStates.has(statement.state)
    );
  } catch {
    return false;
  }
}
