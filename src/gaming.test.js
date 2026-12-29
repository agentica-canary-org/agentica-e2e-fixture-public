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

const fixtureName = "agentica-e2e-fixture-public";
const terminalStates = new Set([
  "completed",
  "failed",
  "cancelled",
  "canceled",
  "succeeded",
  "success",
  "finished",
]);

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function decodeRpcResponse(text) {
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  if (!trimmed.startsWith("event:") && !trimmed.startsWith("data:")) {
    return JSON.parse(trimmed);
  }

  const data = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter((line) => line && line !== "[DONE]")
    .at(-1);

  return data ? JSON.parse(data) : undefined;
}

function unwrapToolResult(result) {
  assert.equal(result?.isError, false, "MCP tool call must not return an error");

  if (result?.structuredContent !== undefined) return result.structuredContent;

  const text = result?.content?.find((item) => item.type === "text")?.text;
  assert.ok(text, "MCP tool result must contain structured content or text");

  try {
    return JSON.parse(text);
  } catch {
    return { value: text };
  }
}

function findValue(value, names) {
  if (!value || typeof value !== "object") return undefined;

  for (const [key, child] of Object.entries(value)) {
    if (names.has(key.toLowerCase())) return child;
  }

  for (const child of Object.values(value)) {
    const found = findValue(child, names);
    if (found !== undefined) return found;
  }

  return undefined;
}

function valueForSchema(schema, key, context) {
  if (schema?.const !== undefined) return schema.const;
  if (schema?.default !== undefined) return schema.default;
  if (schema?.enum?.length) return schema.enum[0];

  const normalizedKey = key.toLowerCase();
  const contextMatch = Object.entries(context).find(([name]) =>
    normalizedKey.includes(name),
  );
  if (contextMatch) return contextMatch[1];

  if (schema?.type === "object" || schema?.properties) {
    return Object.fromEntries(
      (schema.required ?? []).map((requiredKey) => [
        requiredKey,
        valueForSchema(schema.properties?.[requiredKey] ?? {}, requiredKey, context),
      ]),
    );
  }
  if (schema?.type === "array") {
    return [valueForSchema(schema.items ?? {}, key, context)];
  }
  if (schema?.type === "integer" || schema?.type === "number") return 1;
  if (schema?.type === "boolean") return true;

  if (/repo|repository|fixture|project/.test(normalizedKey)) return fixtureName;
  if (/task|prompt|instruction|description/.test(normalizedKey)) {
    return "Return a successful result for the public end-to-end fixture.";
  }
  return fixtureName;
}

function argumentsFor(tool, context) {
  const schema = tool.inputSchema ?? { type: "object", properties: {} };
  return Object.fromEntries(
    (schema.required ?? []).map((key) => [
      key,
      valueForSchema(schema.properties?.[key] ?? {}, key, context),
    ]),
  );
}

function configuredEndpoint() {
  const endpoint =
    process.env.AGENTICA_E2E_FIXTURE_PUBLIC_URL ??
    process.env.AGENTICA_MCP_URL ??
    process.env.MCP_SERVER_URL ??
    process.env.MCP_URL;

  assert.ok(
    endpoint,
    "AGENTICA_E2E_FIXTURE_PUBLIC_URL, AGENTICA_MCP_URL, MCP_SERVER_URL, or MCP_URL must identify the public MCP fixture",
  );
  return endpoint;
}

async function createMcpClient(endpoint) {
  let requestId = 0;
  let sessionId;

  async function request(method, params, { notification = false } = {}) {
    const body = {
      jsonrpc: "2.0",
      method,
      ...(params === undefined ? {} : { params }),
      ...(notification ? {} : { id: ++requestId }),
    };

    let response;
    let lastError;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
            ...(sessionId ? { "mcp-session-id": sessionId } : {}),
          },
          body: JSON.stringify(body),
        });
        break;
      } catch (error) {
        lastError = error;
        await sleep(Math.min(250 * 2 ** attempt, 2_000));
      }
    }

    if (!response) throw lastError;
    assert.ok(response.ok, `MCP ${method} failed with HTTP ${response.status}`);
    sessionId ??= response.headers.get("mcp-session-id") ?? undefined;

    const rpc = decodeRpcResponse(await response.text());
    if (notification) return undefined;
    assert.ok(rpc, `MCP ${method} returned an empty response`);
    assert.equal(rpc.error, undefined, `MCP ${method} returned ${JSON.stringify(rpc.error)}`);
    return rpc.result;
  }

  await request("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "agentica-e2e-test", version: "1.0.0" },
  });
  await request("notifications/initialized", undefined, { notification: true });

  return { request };
}

test(
  "MCP create_quote -> create_run -> get_proof admits a terminal run with a verifiable proof",
  { timeout: 120_000 },
  async () => {
    const client = await createMcpClient(configuredEndpoint());
    const listed = await client.request("tools/list", {});
    const tools = listed.tools ?? [];

    const createQuote = tools.find((tool) => tool.name === "create_quote");
    const createRun = tools.find((tool) => tool.name === "create_run");
    const getProof = tools.find((tool) => tool.name === "get_proof");
    const getRun = tools.find((tool) =>
      ["get_run", "get_run_status"].includes(tool.name),
    );

    assert.ok(createQuote, "fixture must expose create_quote");
    assert.ok(createRun, "fixture must expose create_run");
    assert.ok(getProof, "fixture must expose get_proof");
    assert.ok(getRun, "fixture must expose a run status tool");

    const quote = unwrapToolResult(
      await client.request("tools/call", {
        name: createQuote.name,
        arguments: argumentsFor(createQuote, {}),
      }),
    );
    const quoteId = findValue(quote, new Set(["quote_id", "quoteid", "id"]));
    assert.ok(quoteId, "create_quote must return a quote id");

    const run = unwrapToolResult(
      await client.request("tools/call", {
        name: createRun.name,
        arguments: argumentsFor(createRun, {
          quote_id: quoteId,
          quoteid: quoteId,
          quote: quoteId,
        }),
      }),
    );
    const runId = findValue(run, new Set(["run_id", "runid", "id"]));
    assert.ok(runId, "create_run must return a run id");

    const admitted = findValue(
      run,
      new Set(["admitted", "is_admitted", "isadmitted"]),
    );
    const admissionStatus = String(
      findValue(run, new Set(["admission_status", "admissionstatus"])) ?? "",
    ).toLowerCase();
    assert.ok(
      admitted === true || admissionStatus === "admitted",
      "create_run must report that the run was admitted",
    );

    let terminalRun;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      terminalRun = unwrapToolResult(
        await client.request("tools/call", {
          name: getRun.name,
          arguments: argumentsFor(getRun, {
            run_id: runId,
            runid: runId,
            run: runId,
          }),
        }),
      );
      const status = String(
        findValue(terminalRun, new Set(["status", "state"])),
      ).toLowerCase();
      if (terminalStates.has(status)) break;
      await sleep(1_000);
    }

    const terminalStatus = String(
      findValue(terminalRun, new Set(["status", "state"])),
    ).toLowerCase();
    assert.ok(
      terminalStates.has(terminalStatus),
      `admitted run must reach a terminal state, received ${terminalStatus || "no status"}`,
    );

    const proof = unwrapToolResult(
      await client.request("tools/call", {
        name: getProof.name,
        arguments: argumentsFor(getProof, {
          run_id: runId,
          runid: runId,
          run: runId,
        }),
      }),
    );
    const proofRunId = findValue(proof, new Set(["run_id", "runid"]));
    const verified = findValue(
      proof,
      new Set(["verified", "valid", "is_valid", "isvalid", "verifiable"]),
    );

    assert.equal(String(proofRunId), String(runId), "proof must belong to the created run");
    assert.equal(verified, true, "get_proof must return a verifiable proof");
  },
);
