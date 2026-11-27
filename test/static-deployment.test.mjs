import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildStaticBundles } from "../scripts/build-static.mjs";
import { createStaticActions, TRIP_STORAGE_KEY } from "../shared/static-actions.js";
import { StaticScriptedRouter } from "../shared/static-router.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value))
  };
}

const catalogPayload = {
  data_status: "demonstration-only",
  notice: "Static sample data; hours and availability are not verified.",
  cities: {
    Seattle: [{ name: "MoPOP" }, { name: "Seattle Public Library Central Branch" }]
  }
};

test("static router preserves scripted tool-call and final-content behavior", async () => {
  const router = new StaticScriptedRouter();
  const first = await router.complete({
    agent: { name: "trip_concierge" },
    instructions: "Plan a trip.",
    inquiry: { inquiry: "Rainy-day Seattle" },
    tools: [{ name: "trip_planner", description: "Plan", parameters: { type: "object" } }],
    history: []
  });
  assert.equal(first.toolCalls[0].name, "trip_planner");
  assert.deepEqual(JSON.parse(first.toolCalls[0].arguments), { inquiry: "Rainy-day Seattle" });

  const catalogCall = await router.complete({
    agent: { name: "city_guide" },
    instructions: "Use the catalog.",
    inquiry: { inquiry: "Rainy-day Seattle" },
    tools: [{ name: "city_catalog", description: "Read", parameters: { type: "object" } }],
    history: []
  });
  assert.equal(catalogCall.toolCalls[0].name, "city_catalog");

  const writerCall = await router.complete({
    agent: { name: "city_guide" },
    instructions: "Use the catalog.",
    inquiry: { inquiry: "Rainy-day Seattle" },
    tools: [
      { name: "city_catalog", description: "Read", parameters: { type: "object" } },
      { name: "brief_writer", description: "Write", parameters: { type: "object" } }
    ],
    history: [{ role: "tool", name: "city_catalog", content: JSON.stringify({ data: { city: "Seattle", venues: catalogPayload.cities.Seattle, data_status: catalogPayload.data_status, notice: catalogPayload.notice } }) }]
  });
  assert.equal(writerCall.toolCalls[0].name, "brief_writer");

  const final = await router.complete({
    agent: { name: "brief_writer" },
    instructions: "Write a grounded brief.",
    inquiry: { inquiry: JSON.stringify({ data: { city: "Seattle", venues: catalogPayload.cities.Seattle, data_status: catalogPayload.data_status, notice: catalogPayload.notice } }) },
    tools: [],
    history: []
  });
  const parsed = JSON.parse(final.content);
  assert.match(parsed.summary, /MoPOP/);
  assert.equal(parsed.business_outcome, "not-verified");
});

test("static catalog action is same-origin, credential-free, and labeled", async () => {
  const requests = [];
  const actions = createStaticActions({
    catalogUrl: "https://caller.example/catalog.json",
    callerOrigin: "https://caller.example",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, url, json: async () => catalogPayload };
    },
    storage: memoryStorage()
  });
  const result = await actions.city_catalog({ city: "Seattle" }, { requestId: "req_12345678" });
  assert.equal(result.data.venues.length, 2);
  assert.equal(result.verified_business_outcome, false);
  assert.equal(requests[0].options.credentials, "omit");
  assert.equal(requests[0].options.redirect, "error");
});

test("static trip writes are idempotent and reject conflicting reuse", () => {
  const storage = memoryStorage();
  const actions = createStaticActions({
    catalogUrl: "https://caller.example/catalog.json",
    callerOrigin: "https://caller.example",
    storage
  });
  const args = { title: "Seattle plan", summary: "MoPOP and library." };
  const first = actions.save_trip(args, { requestId: "req_12345678" });
  const second = actions.save_trip(args, { requestId: "req_12345678" });
  assert.deepEqual(first, second);
  assert.equal(JSON.parse(storage.getItem(TRIP_STORAGE_KEY))["req_12345678"].receipt.status, "stored-locally");
  assert.throws(() => actions.save_trip({ ...args, title: "Different" }, { requestId: "req_12345678" }), /different arguments/);
});

test("static bundles contain deployable assets and public peer policy", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "agentic-static-test-"));
  try {
    const result = await buildStaticBundles({ outputRoot: temporary, peerOrigin: "https://peer.example" });
    assert.equal(result.peerOrigin, "https://peer.example");
    for (const site of ["caller", "peer"]) {
      for (const asset of ["index.html", "styles.css", "ui.js", "runtime.js", "scripted-router.js", "static-router.js", "static-actions.js", "catalog.json", "LICENSE", ".nojekyll", "agents/agent-manifest.json", "agents/links.json"]) {
        await readFile(path.join(temporary, site, asset), "utf8");
      }
    }
    const callerHtml = await readFile(path.join(temporary, "caller", "index.html"), "utf8");
    const peerHtml = await readFile(path.join(temporary, "peer", "index.html"), "utf8");
    assert.match(callerHtml, /href="\.\/styles\.css"/);
    assert.match(callerHtml, /https:\/\/peer\.example\/agents\/city_guide/);
    assert.match(callerHtml, /connect-src 'self' https:\/\/peer\.example;/);
    assert.match(peerHtml, /connect-src 'self';/);
    assert.doesNotMatch(peerHtml, /connect-src 'self;/);
    const callerManifest = JSON.parse(await readFile(path.join(temporary, "caller", "agents", "agent-manifest.json"), "utf8"));
    assert.equal(callerManifest.llm_router.mode, "static");
    assert.deepEqual(callerManifest.peer_policy.allowed_origins, ["https://peer.example"]);
    const callerLinks = JSON.parse(await readFile(path.join(temporary, "caller", "agents", "links.json"), "utf8"));
    assert.equal(callerLinks.networks.trip_concierge.city_guide, "https://peer.example/agents/city_guide");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
