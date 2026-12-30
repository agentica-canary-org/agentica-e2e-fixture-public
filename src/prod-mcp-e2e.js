const TERMINAL_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "canceled",
  "rejected",
]);

function unwrapToolResult(result) {
  return result?.structuredContent ?? result?.result ?? result;
}

function requiredId(value, names, toolName) {
  for (const name of names) {
    if (typeof value?.[name] === "string" && value[name].length > 0) {
      return value[name];
    }
  }
  throw new Error(`${toolName} did not return an id`);
}

function proofIsVerifiable(proofResponse) {
  return (
    proofResponse?.verifiable === true ||
    proofResponse?.verified === true ||
    proofResponse?.proof?.verifiable === true ||
    proofResponse?.proof?.verified === true
  );
}

/**
 * Executes the production MCP tool sequence against the supplied MCP client.
 * The client must expose callTool(name, arguments), as the MCP SDK does.
 */
export async function verifyProdMcpEndToEnd({
  callTool,
  fixture = "agentica-e2e-fixture-public",
  maxPolls = 20,
  pollIntervalMs = 0,
} = {}) {
  if (typeof callTool !== "function") {
    throw new TypeError("callTool must be a function");
  }

  const quote = unwrapToolResult(
    await callTool("create_quote", { fixture }),
  );
  const quoteId = requiredId(quote, ["quote_id", "quoteId", "id"], "create_quote");

  let run = unwrapToolResult(
    await callTool("create_run", { quote_id: quoteId }),
  );
  const runId = requiredId(run, ["run_id", "runId", "id"], "create_run");
  const initialStatus = run.status ?? run.state;
  const admitted =
    run.admitted === true ||
    ["admitted", "queued", "running", "completed"].includes(initialStatus);

  if (!admitted) {
    throw new Error(`run ${runId} was not admitted`);
  }

  let status = initialStatus;
  for (let poll = 0; !TERMINAL_STATUSES.has(status) && poll < maxPolls; poll += 1) {
    if (pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
    run = unwrapToolResult(await callTool("get_run", { run_id: runId }));
    status = run.status ?? run.state;
  }

  if (!TERMINAL_STATUSES.has(status)) {
    throw new Error(`run ${runId} did not reach a terminal state`);
  }

  const proofResponse = unwrapToolResult(
    await callTool("get_proof", { run_id: runId }),
  );
  if (!proofIsVerifiable(proofResponse)) {
    throw new Error(`run ${runId} did not return a verifiable proof`);
  }

  return {
    fixture,
    quoteId,
    runId,
    admitted,
    status,
    proof: proofResponse.proof ?? proofResponse,
  };
}
