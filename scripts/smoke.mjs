import assert from "node:assert/strict";
import { createSiteServer, defaultPorts } from "../shared/server.mjs";
import { AgentRuntime, StreamingOpenAIRouter } from "../shared/runtime.js";

const peer = await createSiteServer("peer", { port: defaultPorts.peer });
let caller;
try {
  caller = await createSiteServer("caller", { port: defaultPorts.caller });
  const getJson = async (url) => {
    const response = await fetch(url, { credentials: "omit" });
    assert.equal(response.status, 200);
    return response.json();
  };
  const manifest = await getJson(`${caller.origin}/agents/agent-manifest.json`);
  const entry = manifest.networks[0];
  const network = await getJson(new URL(entry.hocon, `${caller.origin}/agents/`).href);
  const links = await getJson(new URL(manifest.links, `${caller.origin}/agents/`).href);
  const decisions = [];
  const confirmations = [];
  const action = (url) => async (args, { requestId, signal }) => {
    const response = await fetch(`${caller.origin}${url}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "Idempotency-Key": requestId }, body: JSON.stringify(args), signal });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error);
    return payload;
  };
  const runtime = new AgentRuntime({
    callerOrigin: caller.origin,
    links,
    peerPolicy: manifest.peer_policy,
    router: new StreamingOpenAIRouter({ baseUrl: manifest.llm_router.base_url, model: manifest.llm_router.model, callerOrigin: caller.origin }),
    consent: async (details) => { decisions.push(details); return { approved: true, remember: false }; },
    confirmWrite: async (proposal) => { confirmations.push(proposal); return true; },
    actions: {
      city_catalog: { effect: "read", description: "Read local catalog", parameters: { type: "object", properties: { city: { type: "string" }, interests: { type: "array", items: { type: "string" } } }, required: ["city"] }, handler: action("/api/catalog") },
      save_trip: { effect: "write", description: "Save local trip", parameters: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"] }, handler: action("/api/trips") }
    }
  });
  runtime.addNetwork({ url: `${caller.origin}/agents/trip_concierge`, name: entry.name, frontAgent: entry.front_man, network, local: true, links });
  const result = await runtime.run(`local:${entry.name}`, { inquiry: "Plan a rainy-day Seattle afternoon with indoor stops.", save: true, slyData: { trip_id: "trip-smoke-42", secret_token: "PRIVATE_SMOKE_SENTINEL" } });
  assert.match(result.text, /MoPOP/);
  assert.equal(result.structured.data_status, "demonstration-only");
  assert.deepEqual(result.slyData, { trip_id: "trip-smoke-42" });
  assert.equal(confirmations.length, 1);
  assert.equal(decisions.length, 3);
  const peerRequests = peer.requests.filter((request) => request.path.startsWith("/agents/"));
  assert.equal(peerRequests.length, 3);
  assert.ok(peerRequests.every((request) => request.method === "GET" && !request.has_authorization));
  assert.ok(peer.requests.every((request) => !request.path.startsWith("/api/")));
  assert.ok(caller.requests.some((request) => request.path === "/api/router"));
  assert.ok(caller.requests.some((request) => request.path === "/api/trips"));
  console.log(JSON.stringify({
    status: "PASS",
    caller: caller.origin,
    peer: peer.origin,
    network: entry.name,
    peer_network: "city_guide",
    agent_invocations: result.metrics.agentInvocations,
    remote_calls: result.metrics.remoteCalls,
    consent_decisions: decisions.length,
    write_confirmations: confirmations.length,
    peer_artifact_requests: peerRequests.length,
    peer_api_requests: 0,
    returned_private_fields: Object.keys(result.slyData),
    result_summary: result.structured.summary
  }, null, 2));
} finally {
  if (caller) await caller.close();
  await peer.close();
}
