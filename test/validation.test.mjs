import test from "node:test";
import assert from "node:assert/strict";
import { parsePeerUrl, validateNetwork, RuntimeError } from "../shared/runtime.js";
import { callerOrigin, makeNetwork } from "./helpers.mjs";

const expectCode = (fn, code) => assert.throws(fn, (error) => error instanceof RuntimeError && error.code === code);

test("peer URL parsing derives the preceding site base and exact final network name", () => {
  assert.deepEqual(parsePeerUrl("https://peer.example/agents/transit"), { url: "https://peer.example/agents/transit", name: "transit", base: "https://peer.example/agents/", origin: "https://peer.example", loopback: false });
  assert.equal(parsePeerUrl("http://127.0.0.1:4318/agents/city_guide").loopback, true);
  expectCode(() => parsePeerUrl("http://peer.example/agents/transit"), "HTTPS_REQUIRED");
  expectCode(() => parsePeerUrl("https://peer.example/agents/"), "INVALID_PEER_URL");
  expectCode(() => parsePeerUrl("https://peer.example/agents/transit?x=1"), "INVALID_PEER_URL");
  expectCode(() => parsePeerUrl("https://user:pass@peer.example/agents/transit"), "INVALID_PEER_URL");
});

test("valid two-agent JSON/HOCON network passes validation", () => {
  const network = makeNetwork("valid", { tools: [{ name: "helper" }], frontTools: ["helper"] });
  assert.equal(validateNetwork(network, { name: "valid", frontAgent: "front" }), network);
});

test("malformed roots and metadata are rejected", () => {
  expectCode(() => validateNetwork(null), "INVALID_NETWORK");
  expectCode(() => validateNetwork({ metadata: {}, tools: [] }), "INVALID_NETWORK");
  const network = makeNetwork();
  delete network.metadata.description;
  expectCode(() => validateNetwork(network), "INVALID_NETWORK");
});

test("duplicate agents are rejected", () => {
  const network = makeNetwork();
  network.tools.push(structuredClone(network.tools[0]));
  expectCode(() => validateNetwork(network), "DUPLICATE_AGENT");
});

test("missing internal references are rejected before execution", () => {
  const network = makeNetwork("local", { frontTools: ["missing"] });
  expectCode(() => validateNetwork(network), "MISSING_AGENT_REFERENCE");
});

test("missing or non-first front agents are rejected", () => {
  const network = makeNetwork();
  expectCode(() => validateNetwork(network, { frontAgent: "absent" }), "INVALID_FRONT_AGENT");
  network.tools.push({ name: "other", function: { description: "Other" }, instructions: "Other", tools: [] });
  expectCode(() => validateNetwork(network, { frontAgent: "other" }), "INVALID_FRONT_AGENT");
});

test("manifest name must exactly match definition metadata", () => {
  expectCode(() => validateNetwork(makeNetwork("one"), { name: "two" }), "INVALID_NETWORK");
});

test("unresolved substitutions and executable definitions are rejected", () => {
  const unresolved = makeNetwork();
  unresolved.commondefs = { replacement_strings: { x: "y" } };
  expectCode(() => validateNetwork(unresolved), "UNRESOLVED_NETWORK");
  for (const field of ["class", "toolbox", "middleware", "command"]) {
    const network = makeNetwork();
    network.tools[0][field] = "publisher.code";
    expectCode(() => validateNetwork(network), "UNSUPPORTED_EXECUTABLE");
  }
});

test("unsupported MCP capability objects fail closed", () => {
  const network = makeNetwork("local", { frontTools: [{ url: "https://tools.example/mcp", tools: ["search"] }] });
  expectCode(() => validateNetwork(network), "UNSUPPORTED_CAPABILITY");
});

test("schemas reject unsupported constructs and malformed array items", () => {
  const ref = makeNetwork();
  ref.tools[0].function.parameters.$ref = "#/x";
  expectCode(() => validateNetwork(ref), "UNSUPPORTED_SCHEMA");
  const array = makeNetwork();
  array.tools[0].function.parameters.properties.items = { type: "array" };
  expectCode(() => validateNetwork(array), "INVALID_SCHEMA");
});

test("declared named peers and registered actions are valid references", () => {
  const network = makeNetwork("local", { frontTools: ["peer_name", "lookup"] });
  validateNetwork(network, { externalRefs: ["peer_name"], actions: ["lookup"] });
  assert.equal(callerOrigin, "http://127.0.0.1:4317");
});

test("invalid execution limits are rejected", () => {
  for (const field of ["max_steps", "max_execution_seconds"]) {
    const network = makeNetwork();
    network[field] = 0;
    expectCode(() => validateNetwork(network), "INVALID_LIMIT");
  }
});
