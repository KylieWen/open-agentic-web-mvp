import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createSiteServer } from "../shared/server.mjs";
import { AgentRuntime, StreamingOpenAIRouter } from "../shared/runtime.js";

let peer;
let caller;
before(async () => {
  peer = await createSiteServer("peer");
  caller = await createSiteServer("caller", { peerOrigin: peer.origin });
});
after(async () => {
  await caller.close();
  await peer.close();
});

const getJson = async (url) => {
  const response = await fetch(url, { credentials: "omit" });
  assert.equal(response.status, 200);
  return response.json();
};

function actionHandler(path) {
  return async (args, { requestId, signal }) => {
    const response = await fetch(`${caller.origin}${path}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "Idempotency-Key": requestId }, body: JSON.stringify(args), signal });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error);
    return payload;
  };
}

async function buildRuntime(options = {}) {
  const manifest = await getJson(`${caller.origin}/agents/agent-manifest.json`);
  const entry = manifest.networks[0];
  const network = await getJson(new URL(entry.hocon, `${caller.origin}/agents/`).href);
  const links = await getJson(new URL(manifest.links, `${caller.origin}/agents/`).href);
  const events = [];
  const runtime = new AgentRuntime({
    callerOrigin: caller.origin,
    links,
    peerPolicy: manifest.peer_policy,
    router: new StreamingOpenAIRouter({ baseUrl: manifest.llm_router.base_url, model: manifest.llm_router.model, callerOrigin: caller.origin }),
    consent: options.consent || (async () => ({ approved: true, remember: false })),
    confirmWrite: options.confirmWrite || (async () => true),
    logger: (event) => events.push(event),
    actions: {
      city_catalog: { effect: "read", description: "Read local catalog", parameters: { type: "object", properties: { city: { type: "string" }, interests: { type: "array", items: { type: "string" } } }, required: ["city"] }, handler: actionHandler("/api/catalog") },
      save_trip: { effect: "write", description: "Save local trip", parameters: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"] }, handler: actionHandler("/api/trips") }
    }
  });
  runtime.addNetwork({ url: `${caller.origin}/agents/${entry.name}`, name: entry.name, frontAgent: entry.front_man, network, local: true, links });
  return { runtime, events, entry };
}

test("real two-origin HTTP flow runs caller agent, peer agent, local action, and streaming router", async () => {
  const { runtime, events, entry } = await buildRuntime();
  const result = await runtime.run(`local:${entry.name}`, { inquiry: "Plan a rainy-day Seattle afternoon with indoor stops.", slyData: { trip_id: "trip-integration", secret_token: "INTEGRATION_PRIVATE_SENTINEL" } });
  assert.match(result.text, /MoPOP/);
  assert.equal(result.structured.city, "Seattle");
  assert.equal(result.structured.data_status, "demonstration-only");
  assert.equal(result.structured.business_outcome, "not-verified");
  assert.deepEqual(result.slyData, { trip_id: "trip-integration" });
  assert.deepEqual(events.find((event) => event.type === "peer:invoke").private_fields, ["trip_id"]);
  assert.ok(!JSON.stringify(events).includes("INTEGRATION_PRIVATE_SENTINEL"));
  assert.ok(events.some((event) => event.type === "peer:loaded" && event.router === "caller-inherited"));
  assert.ok(events.some((event) => event.type === "action:call" && event.action === "city_catalog"));
  assert.ok(events.some((event) => event.type === "model:complete" && event.streamed));
});

test("published named link resolves the exact peer and peer receives only public artifact GETs", async () => {
  const before = peer.requests.length;
  const decisions = [];
  const { runtime, entry } = await buildRuntime({ consent: async (details) => { decisions.push(details); return { approved: true, remember: false }; } });
  await runtime.run(`local:${entry.name}`, { inquiry: "Seattle indoor plan" });
  const requests = peer.requests.slice(before);
  assert.equal(decisions.length, 3);
  assert.equal(requests.length, 3);
  assert.ok(requests.every((request) => request.method === "GET" && request.path.startsWith("/agents/") && !request.has_authorization));
  assert.ok(requests.every((request) => !request.path.startsWith("/api/")));
});

test("peer cannot redirect inference or receive caller credentials", async () => {
  const beforeCaller = caller.requests.length;
  const beforePeer = peer.requests.length;
  const { runtime, entry } = await buildRuntime();
  await runtime.run(`local:${entry.name}`, { inquiry: "Seattle indoor plan" });
  const callerRequests = caller.requests.slice(beforeCaller);
  const peerRequests = peer.requests.slice(beforePeer);
  assert.ok(callerRequests.some((request) => request.path === "/api/router"));
  assert.ok(callerRequests.every((request) => !request.has_authorization));
  assert.ok(peerRequests.every((request) => !request.path.startsWith("/api/") && !request.has_authorization));
});

test("confirmed cross-site task can complete a same-origin idempotent write", async () => {
  let confirmations = 0;
  const { runtime, entry } = await buildRuntime({ confirmWrite: async (proposal) => { confirmations += 1; assert.equal(proposal.origin, caller.origin); assert.match(proposal.arguments.summary, /MoPOP/); return true; } });
  const result = await runtime.run(`local:${entry.name}`, { inquiry: "Seattle indoor plan", save: true });
  assert.equal(confirmations, 1);
  assert.match(result.text, /Saved locally with receipt/);
});

test("a denied write is visible and no trip API request is made", async () => {
  const before = caller.requests.filter((request) => request.path === "/api/trips").length;
  const { runtime, entry } = await buildRuntime({ confirmWrite: async () => false });
  await assert.rejects(runtime.run(`local:${entry.name}`, { inquiry: "Seattle indoor plan", save: true }), (error) => error.code === "ACTION_DENIED");
  assert.equal(caller.requests.filter((request) => request.path === "/api/trips").length, before);
});
