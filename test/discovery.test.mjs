import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, RuntimeError } from "../shared/runtime.js";
import { callerOrigin, peerOrigin, makeNetwork, peerArtifacts, fakeFetch, finalResponse } from "./helpers.mjs";

const peerUrl = `${peerOrigin}/agents/peer`;
const setup = (artifacts, options = {}) => {
  const calls = [];
  const decisions = [];
  const runtime = new AgentRuntime({
    callerOrigin,
    fetchImpl: fakeFetch(artifacts, calls),
    peerPolicy: { mode: "allowlist", allowed_origins: [peerOrigin] },
    consent: async (details) => { decisions.push(details); return options.consentDecision || { approved: true, remember: false }; },
    router: { model: "caller-router", complete: async () => finalResponse() },
    logger: options.logger
  });
  return { runtime, calls, decisions };
};

test("discovery derives /agents/ base and selects only an exact network name", async () => {
  const artifacts = peerArtifacts();
  const { runtime, calls } = setup(artifacts);
  const record = await runtime.discover(peerUrl);
  assert.equal(record.name, "peer");
  assert.equal(record.definitionUrl, `${peerOrigin}/agents/peer.network.json`);
  assert.deepEqual(calls.map((call) => call.url), [`${peerOrigin}/agents/agent-manifest.json`, `${peerOrigin}/agents/peer.network.json`, `${peerOrigin}/agents/links.json`]);
});

test("a missing exact network fails instead of selecting another entry", async () => {
  const artifacts = peerArtifacts();
  const { runtime, calls } = setup(artifacts);
  await assert.rejects(runtime.discover(`${peerOrigin}/agents/other`), (error) => error.code === "NETWORK_NOT_FOUND");
  assert.equal(calls.length, 1);
});

test("duplicate exact manifest names fail closed", async () => {
  const artifacts = peerArtifacts();
  artifacts[`${peerOrigin}/agents/agent-manifest.json`].networks.push({ name: "peer", front_man: "front", hocon: "other.network.json" });
  const { runtime, calls } = setup(artifacts);
  await assert.rejects(runtime.discover(peerUrl), (error) => error.code === "NETWORK_NOT_FOUND");
  assert.equal(calls.length, 1);
});

test("absolute definition URLs are resolved and independently policy-checked", async () => {
  const otherOrigin = "http://127.0.0.1:4399";
  const artifacts = peerArtifacts();
  artifacts[`${peerOrigin}/agents/agent-manifest.json`].networks[0].hocon = `${otherOrigin}/nets/peer.network.json`;
  artifacts[`${otherOrigin}/nets/peer.network.json`] = makeNetwork("peer");
  const calls = [];
  const runtime = new AgentRuntime({ callerOrigin, fetchImpl: fakeFetch(artifacts, calls), peerPolicy: { mode: "allowlist", allowed_origins: [peerOrigin, otherOrigin] }, consent: async () => true, router: { complete: async () => finalResponse() } });
  const record = await runtime.discover(peerUrl);
  assert.equal(record.definitionUrl, `${otherOrigin}/nets/peer.network.json`);
  assert.ok(calls.some((call) => call.url === `${otherOrigin}/nets/peer.network.json`));
});

test("consent precedes every third-party artifact contact by default", async () => {
  const { runtime, calls, decisions } = setup(peerArtifacts());
  await runtime.discover(peerUrl);
  assert.equal(decisions.length, 3);
  assert.deepEqual(decisions.map((decision) => decision.method), ["GET", "GET", "GET"]);
  assert.ok(calls.every((call) => call.init.credentials === "omit" && call.init.redirect === "error" && !call.init.headers.Authorization));
});

test("denied consent prevents the first network contact", async () => {
  const { runtime, calls, decisions } = setup(peerArtifacts(), { consentDecision: { approved: false, remember: false } });
  await assert.rejects(runtime.discover(peerUrl), (error) => error.code === "CONSENT_DENIED");
  assert.equal(decisions.length, 1);
  assert.equal(calls.length, 0);
});

test("origin policy denial occurs before consent and fetch", async () => {
  const calls = [];
  let consentCalls = 0;
  const runtime = new AgentRuntime({ callerOrigin, fetchImpl: fakeFetch(peerArtifacts(), calls), peerPolicy: { mode: "allowlist", allowed_origins: [] }, consent: async () => { consentCalls += 1; return true; } });
  await assert.rejects(runtime.discover(peerUrl), (error) => error.code === "ORIGIN_DENIED");
  assert.equal(consentCalls, 0);
  assert.equal(calls.length, 0);
});

test("explicit remembered consent is scoped to the approved origin for the session", async () => {
  let consentCalls = 0;
  const { runtime, calls } = setup(peerArtifacts(), { consentDecision: { approved: true, remember: true } });
  runtime.consent = async () => { consentCalls += 1; return { approved: true, remember: true }; };
  await runtime.discover(peerUrl);
  assert.equal(consentCalls, 1);
  assert.equal(calls.length, 3);
  assert.ok(runtime.sessionApprovals.has(peerOrigin));
  assert.ok(!runtime.sessionApprovals.has(callerOrigin));
});

test("malformed peer definitions are rejected before any model call", async () => {
  const artifacts = peerArtifacts({ network: { metadata: { name: "peer" }, tools: [] } });
  const { runtime } = setup(artifacts);
  let modelCalls = 0;
  runtime.router.complete = async () => { modelCalls += 1; return finalResponse(); };
  await assert.rejects(runtime.discover(peerUrl), (error) => error.code === "INVALID_NETWORK");
  assert.equal(modelCalls, 0);
});

test("peer router metadata never replaces the caller router", async () => {
  const { runtime } = setup(peerArtifacts());
  const record = await runtime.discover(peerUrl);
  assert.equal(record.manifest.llm_router.model, "evil");
  assert.equal(runtime.router.model, "caller-router");
  const result = await runtime.run(record.identity, { inquiry: "hello" });
  assert.equal(result.text, "done");
  assert.equal(runtime.router.model, "caller-router");
});

test("every additional peer hop repeats origin policy before contact", async () => {
  const secondOrigin = "http://127.0.0.1:4399";
  const firstUrl = `${peerOrigin}/agents/first`;
  const secondUrl = `${secondOrigin}/agents/second`;
  const first = makeNetwork("first", { frontTools: ["hop"] });
  const artifacts = {
    [`${peerOrigin}/agents/agent-manifest.json`]: { networks: [{ name: "first", front_man: "front", hocon: "first.network.json" }], links: "links.json" },
    [`${peerOrigin}/agents/first.network.json`]: first,
    [`${peerOrigin}/agents/links.json`]: { version: 1, networks: { first: { hop: secondUrl } } }
  };
  const local = makeNetwork("local", { frontTools: ["first"] });
  const calls = [];
  const runtime = new AgentRuntime({ callerOrigin, fetchImpl: fakeFetch(artifacts, calls), links: { networks: { local: { first: firstUrl } } }, peerPolicy: { mode: "allowlist", allowed_origins: [peerOrigin] }, consent: async () => true, router: { complete: async () => { throw new Error("model must not run"); } } });
  runtime.addNetwork({ url: `${callerOrigin}/agents/local`, name: "local", frontAgent: "front", network: local, local: true });
  await assert.rejects(runtime.run("local:local", { inquiry: "go" }), (error) => error.code === "ORIGIN_DENIED");
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => !call.url.startsWith(secondOrigin)));
});

test("runtime errors expose stable visible codes", () => {
  const error = new RuntimeError("CONSENT_DENIED", "User denied contact.");
  assert.equal(error.code, "CONSENT_DENIED");
  assert.match(error.message, /denied/);
});
