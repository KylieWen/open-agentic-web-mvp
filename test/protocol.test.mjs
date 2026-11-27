import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createSiteServer } from "../shared/server.mjs";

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

test("caller and peer publish required manifests, two-agent resolved definitions, and link maps", async () => {
  for (const site of [caller, peer]) {
    const manifestResponse = await fetch(`${site.origin}/agents/agent-manifest.json`);
    assert.equal(manifestResponse.status, 200);
    assert.equal(manifestResponse.headers.get("access-control-allow-origin"), "*");
    assert.equal(manifestResponse.headers.get("access-control-allow-credentials"), null);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.networks.length, 1);
    const entry = manifest.networks[0];
    assert.equal(typeof entry.name, "string");
    assert.equal(typeof entry.front_man, "string");
    assert.equal(typeof entry.hocon, "string");
    assert.ok(manifest.llm_router);
    assert.ok(manifest.peer_policy);
    const definition = await fetch(new URL(entry.hocon, `${site.origin}/agents/`)).then((response) => response.json());
    assert.equal(definition.metadata.name, entry.name);
    assert.equal(definition.tools.length, 2);
    assert.equal(definition.tools[0].name, entry.front_man);
    assert.equal(definition.commondefs, undefined);
    assert.ok(definition.tools.every((agent) => !agent.class && !agent.toolbox && !agent.middleware));
    const links = await fetch(new URL(manifest.links, `${site.origin}/agents/`)).then((response) => response.json());
    assert.equal(links.version, 1);
    assert.ok(links.networks[entry.name]);
  }
});

test("public network definitions and runtime files are cross-origin readable without credentials", async () => {
  for (const path of ["/agents/trip_concierge.network.json", "/agents/links.json", "/runtime.js"]) {
    const response = await fetch(`${caller.origin}${path}`, { headers: { Origin: peer.origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("access-control-allow-credentials"), null);
  }
  assert.ok(caller.requests.every((request) => !request.has_authorization));
});

test("CORS preflight allows public GET and blocks nothing by publishing credentials", async () => {
  const response = await fetch(`${peer.origin}/agents/city_guide.network.json`, { method: "OPTIONS", headers: { Origin: caller.origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "Accept" } });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-methods"), /GET/);
  assert.match(response.headers.get("access-control-allow-headers"), /Accept/);
  assert.equal(response.headers.get("access-control-allow-credentials"), null);
});

test("business APIs remain same-origin and are not CORS-enabled", async () => {
  const response = await fetch(`${caller.origin}/api/catalog`, { method: "OPTIONS", headers: { Origin: peer.origin, "Access-Control-Request-Method": "POST" } });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("default router speaks OpenAI-compatible SSE with a tool call and final content", async () => {
  const network = await fetch(`${caller.origin}/agents/trip_concierge.network.json`).then((response) => response.json());
  const response = await fetch(`${caller.origin}/api/router`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "local-scripted-1", messages: [{ role: "system", content: "[agent:trip_concierge]\nplan" }, { role: "user", content: JSON.stringify({ inquiry: "Seattle", save: false }) }], tools: [{ type: "function", function: { name: "trip_planner", description: "plan", parameters: { type: "object", properties: {} } } }] }) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const text = await response.text();
  assert.match(text, /"tool_calls"/);
  assert.match(text, /data: \[DONE\]/);
  assert.equal(network.tools.length, 2);
});

test("local write API binds idempotency keys and rejects conflicting reuse", async () => {
  const body = JSON.stringify({ title: "Sample", summary: "Local only" });
  const headers = { "Content-Type": "application/json", "Idempotency-Key": "request_test_123" };
  const first = await fetch(`${caller.origin}/api/trips`, { method: "POST", headers, body });
  const second = await fetch(`${caller.origin}/api/trips`, { method: "POST", headers, body });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.deepEqual(await first.json(), await second.json());
  const conflict = await fetch(`${caller.origin}/api/trips`, { method: "POST", headers, body: JSON.stringify({ title: "Different", summary: "Conflict" }) });
  assert.equal(conflict.status, 409);
});

test("catalog labels static data and does not claim a verified business outcome", async () => {
  const response = await fetch(`${caller.origin}/api/catalog`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "request_catalog_1" }, body: JSON.stringify({ city: "Seattle", interests: ["indoor"] }) });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.verified_business_outcome, false);
  assert.equal(payload.data.data_status, "demonstration-only");
  assert.ok(payload.data.venues.length >= 1);
});

test("unknown routes and malformed API input fail closed", async () => {
  assert.equal((await fetch(`${caller.origin}/agents/../secret.json`)).status, 404);
  const malformed = await fetch(`${caller.origin}/api/router`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(malformed.status, 400);
});
