import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, parseSSEStream, StreamingOpenAIRouter } from "../shared/runtime.js";
import { callerOrigin, peerOrigin, makeNetwork, makeRuntime, peerArtifacts, fakeFetch, finalResponse, callResponse, jsonResponse } from "./helpers.mjs";

const hasTool = (history, name) => history.some((message) => message.role === "tool" && message.name === name);

test("runtime runs internal delegation and a grounded registered local action", async () => {
  let actionCalls = 0;
  const network = makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper", "lookup"] });
  const runtime = makeRuntime(network, {
    actions: { lookup: { effect: "read", description: "Lookup", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, handler: async (args) => { actionCalls += 1; return { data: { answer: args.query } }; } } },
    router: { model: "test", complete: async ({ agent, history }) => {
      if (agent.name === "helper") return finalResponse("helper answer");
      if (!hasTool(history, "helper")) return callResponse("helper", { inquiry: "help" });
      if (!hasTool(history, "lookup")) return callResponse("lookup", { query: "grounded" });
      return finalResponse("combined");
    } }
  });
  const result = await runtime.run("local:local", { inquiry: "go" });
  assert.equal(result.text, "combined");
  assert.equal(actionCalls, 1);
  assert.equal(result.metrics.agentInvocations, 2);
  assert.equal(result.metrics.maxConcurrency, 1);
});

test("tool arguments are schema-validated before an action handler runs", async () => {
  let calls = 0;
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["lookup"] }), {
    actions: { lookup: { effect: "read", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, handler: async () => { calls += 1; } } },
    router: { complete: async () => callResponse("lookup", { unknown: true }) }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "INVALID_ARGUMENTS");
  assert.equal(calls, 0);
});

test("write confirmation shows destination, arguments, and request ID before dispatch", async () => {
  let proposal;
  let handlerArgs;
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["write"] }), {
    confirmWrite: async (value) => { proposal = value; return true; },
    actions: { write: { effect: "write", parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] }, handler: async (args, { requestId }) => { handlerArgs = args; assert.equal(requestId, proposal.requestId); return { receipt: { request_id: requestId } }; } } },
    router: { complete: async ({ history }) => hasTool(history, "write") ? finalResponse("saved") : callResponse("write", { title: "Bound title" }) }
  });
  const result = await runtime.run("local:local", { inquiry: "go" });
  assert.equal(result.text, "saved");
  assert.equal(proposal.origin, callerOrigin);
  assert.deepEqual(proposal.arguments, { title: "Bound title" });
  assert.ok(Object.isFrozen(handlerArgs));
});

test("denying a write prevents handler execution", async () => {
  let calls = 0;
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["write"] }), {
    confirmWrite: async () => false,
    actions: { write: { effect: "write", parameters: { type: "object", properties: {} }, handler: async () => { calls += 1; } } },
    router: { complete: async () => callResponse("write", {}) }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "ACTION_DENIED");
  assert.equal(calls, 0);
});

test("unknown write outcomes are reported and never retried", async () => {
  let calls = 0;
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["write"] }), {
    confirmWrite: async () => true,
    actions: { write: { effect: "write", parameters: { type: "object", properties: {} }, handler: async () => { calls += 1; throw new Error("disconnect after send"); } } },
    router: { complete: async () => callResponse("write", {}) }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "ACTION_OUTCOME_UNKNOWN");
  assert.equal(calls, 1);
});

test("private context is denied by default and explicitly filtered by peer destination", async () => {
  const local = makeNetwork("local", { frontTools: ["peer_name"] });
  local.tools[0].allow = {
    to_downstream: { networks: { peer_name: { sly_data: ["trip_id"] } } },
    from_downstream: { networks: { peer_name: { sly_data: ["trip_id"] } } },
    to_upstream: { sly_data: { trip_id: true, secret_token: false } }
  };
  const peer = makeNetwork("peer");
  peer.tools[0].name = "peer_front";
  peer.tools[0].allow = { to_upstream: { sly_data: { trip_id: true, secret_token: false } } };
  const peerData = peerArtifacts({ network: peer });
  peerData[`${peerOrigin}/agents/agent-manifest.json`].networks[0].front_man = "peer_front";
  const calls = [];
  const events = [];
  const modelRequests = [];
  const runtime = makeRuntime(local, {
    links: { networks: { local: { peer_name: `${peerOrigin}/agents/peer` } } },
    fetchImpl: fakeFetch(peerData, calls),
    consent: async () => true,
    logger: (event) => events.push(event),
    router: { model: "caller-router", complete: async ({ agent, history }) => {
      modelRequests.push({ agent: agent.name, history: structuredClone(history) });
      if (agent.name === "peer_front") return finalResponse("peer answer");
      return hasTool(history, "peer_name") ? finalResponse("done") : callResponse("peer_name", { inquiry: "city" });
    } }
  });
  const result = await runtime.run("local:local", { inquiry: "go", slyData: { trip_id: "trip-1", secret_token: "DO_NOT_LEAK" } });
  assert.deepEqual(result.slyData, { trip_id: "trip-1" });
  assert.deepEqual(events.find((event) => event.type === "peer:invoke").private_fields, ["trip_id"]);
  assert.ok(!JSON.stringify(events).includes("DO_NOT_LEAK"));
  assert.ok(!JSON.stringify(modelRequests).includes("DO_NOT_LEAK"));
  assert.ok(calls.every((call) => call.init.credentials === "omit" && !call.init.body));
});

test("private context does not cross a peer boundary without a named allow rule", async () => {
  const local = makeNetwork("local", { frontTools: ["peer_name"] });
  const peer = makeNetwork("peer");
  peer.tools[0].name = "peer_front";
  const peerData = peerArtifacts({ network: peer });
  peerData[`${peerOrigin}/agents/agent-manifest.json`].networks[0].front_man = "peer_front";
  const events = [];
  const runtime = makeRuntime(local, {
    links: { networks: { local: { peer_name: `${peerOrigin}/agents/peer` } } },
    fetchImpl: fakeFetch(peerData),
    consent: async () => true,
    logger: (event) => events.push(event),
    router: { complete: async ({ agent, history }) => agent.name === "peer_front" ? finalResponse("peer answer") : hasTool(history, "peer_name") ? finalResponse("done") : callResponse("peer_name", { inquiry: "city" }) }
  });
  const result = await runtime.run("local:local", { inquiry: "go", slyData: { trip_id: "trip-1", secret_token: "DO_NOT_LEAK" } });
  assert.deepEqual(events.find((event) => event.type === "peer:invoke").private_fields, []);
  assert.deepEqual(result.slyData, {});
});

test("composition cycles stop before model execution", async () => {
  const aUrl = `${peerOrigin}/agents/a`;
  const bUrl = `${peerOrigin}/agents/b`;
  const a = makeNetwork("a", { frontTools: ["hop"] });
  const artifacts = {
    [`${peerOrigin}/agents/agent-manifest.json`]: { networks: [{ name: "a", front_man: "front", hocon: "a.network.json" }, { name: "b", front_man: "front", hocon: "b.network.json" }], links: "links.json" },
    [`${peerOrigin}/agents/a.network.json`]: a,
    [`${peerOrigin}/agents/b.network.json`]: makeNetwork("b", { frontTools: ["back"] }),
    [`${peerOrigin}/agents/links.json`]: { networks: { a: { hop: bUrl }, b: { back: aUrl } } }
  };
  let modelCalls = 0;
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["a"] }), {
    links: { networks: { local: { a: aUrl } } },
    fetchImpl: fakeFetch(artifacts),
    consent: async () => true,
    router: { complete: async () => { modelCalls += 1; return finalResponse(); } }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "COMPOSITION_CYCLE");
  assert.equal(modelCalls, 0);
});

test("composition depth budget fails closed", async () => {
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["peer"] }), {
    links: { networks: { local: { peer: `${peerOrigin}/agents/peer` } } },
    fetchImpl: fakeFetch(peerArtifacts()),
    consent: async () => true,
    limits: { maxCompositionDepth: 0 }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "COMPOSITION_DEPTH");
});

test("agent invocation budget fails closed", async () => {
  const runtime = makeRuntime(makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper"] }), {
    limits: { maxAgentInvocations: 1 },
    router: { complete: async ({ agent }) => agent.name === "helper" ? finalResponse() : callResponse("helper", { inquiry: "help" }) }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "AGENT_INVOCATION_BUDGET");
});

test("remote-call budget fails closed before model execution", async () => {
  const runtime = makeRuntime(makeNetwork("local", { frontTools: ["peer"] }), {
    links: { networks: { local: { peer: `${peerOrigin}/agents/peer` } } },
    fetchImpl: fakeFetch(peerArtifacts()),
    consent: async () => true,
    limits: { maxRemoteCalls: 1 }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "REMOTE_CALL_BUDGET");
});

test("elapsed execution budget interrupts an over-budget model turn", async () => {
  const runtime = makeRuntime(makeNetwork("local"), { limits: { maxElapsedMs: 10 }, router: { complete: async () => { await new Promise((resolve) => setTimeout(resolve, 30)); return finalResponse(); } } });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "EXECUTION_TIMEOUT");
});

test("per-agent step budget fails closed", async () => {
  const runtime = makeRuntime(makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper"], maxSteps: 1 }), {
    router: { complete: async ({ agent }) => agent.name === "helper" ? finalResponse() : callResponse("helper", { inquiry: "help" }) }
  });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "AGENT_STEP_BUDGET");
});

test("execution is sequential and concurrency remains bounded at one", async () => {
  let active = 0;
  let maximum = 0;
  const runtime = makeRuntime(makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper"] }), {
    router: { complete: async ({ agent, history }) => { active += 1; maximum = Math.max(maximum, active); await new Promise((resolve) => setTimeout(resolve, 5)); active -= 1; return agent.name === "helper" ? finalResponse() : hasTool(history, "helper") ? finalResponse() : callResponse("helper", { inquiry: "help" }); } }
  });
  const result = await runtime.run("local:local", { inquiry: "go" });
  assert.equal(maximum, 1);
  assert.equal(result.metrics.maxConcurrency, 1);
});

test("repeated sequential invocation of one agent is not mistaken for a cycle", async () => {
  let helperCalls = 0;
  const runtime = makeRuntime(makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper"] }), {
    router: { complete: async ({ agent, history }) => {
      if (agent.name === "helper") { helperCalls += 1; return finalResponse("ok"); }
      const count = history.filter((message) => message.name === "helper").length;
      return count < 2 ? callResponse("helper", { inquiry: "again" }, `helper_${count}`) : finalResponse("done");
    } }
  });
  assert.equal((await runtime.run("local:local", { inquiry: "go" })).text, "done");
  assert.equal(helperCalls, 2);
});

test("conversation history is bounded by max_message_history", async () => {
  const lengths = [];
  const network = makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper"] });
  network.tools[0].max_message_history = 1;
  const runtime = makeRuntime(network, { router: { complete: async ({ agent, history }) => { if (agent.name === "front") { lengths.push(history.length); return hasTool(history, "helper") ? finalResponse("done") : callResponse("helper", { inquiry: "help" }); } return finalResponse(); } } });
  await runtime.run("local:local", { inquiry: "go" });
  assert.ok(lengths.every((length) => length <= 1));
});

test("child errors propagate to the invoking network", async () => {
  const runtime = makeRuntime(makeNetwork("local", { tools: [{ name: "helper" }], frontTools: ["helper"] }), { router: { complete: async ({ agent }) => agent.name === "helper" ? (() => { throw new Error("child failed"); })() : callResponse("helper", { inquiry: "help" }) } });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), /child failed/);
});

test("SSE parser assembles fragmented content and tool-call arguments", async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo","tool_calls":[{"index":0,"id":"c1","function":{"name":"look","arguments":"{\\"q\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"up","arguments":"\\"x\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ];
  const stream = new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close(); } });
  const result = await parseSSEStream(new Response(stream));
  assert.equal(result.content, "Hello");
  assert.deepEqual(result.toolCalls, [{ id: "c1", name: "lookup", arguments: '{"q":"x"}' }]);
});

test("OpenAI-compatible JSON fallback normalizes tool calls", async () => {
  const router = new StreamingOpenAIRouter({ baseUrl: "/api/router", model: "test", callerOrigin, fetchImpl: async () => jsonResponse({ choices: [{ message: { content: null, tool_calls: [{ id: "c1", function: { name: "lookup", arguments: "{}" } }] } }] }) });
  const result = await router.complete({ agent: { name: "front" }, instructions: "test", inquiry: {}, tools: [] });
  assert.deepEqual(result.toolCalls, [{ id: "c1", name: "lookup", arguments: "{}" }]);
});
