import { AgentRuntime } from "../shared/runtime.js";

export const callerOrigin = "http://127.0.0.1:4317";
export const peerOrigin = "http://127.0.0.1:4318";

export function makeNetwork(name = "local", { tools = [], frontTools = tools, maxSteps = 5 } = {}) {
  return {
    metadata: { name, description: `${name} test network` },
    max_steps: maxSteps,
    max_execution_seconds: 10,
    tools: [
      {
        name: "front",
        function: { description: "Front test agent", parameters: { type: "object", properties: { inquiry: { type: "string" } }, required: ["inquiry"] } },
        instructions: "Act as the front agent.",
        tools: frontTools,
        max_message_history: 8
      },
      ...tools.filter((tool) => typeof tool === "object").map((tool) => ({
        name: tool.name,
        function: { description: `${tool.name} test agent`, parameters: { type: "object", properties: { inquiry: { type: "string" } }, required: ["inquiry"] } },
        instructions: `Act as ${tool.name}.`,
        tools: tool.tools || [],
        max_message_history: tool.max_message_history || 8
      }))
    ]
  };
}

export function finalResponse(content = "done") {
  return { content, toolCalls: [] };
}

export function callResponse(name, args, id = `call_${name}`) {
  return { content: null, toolCalls: [{ id, name, arguments: JSON.stringify(args) }] };
}

export function makeRuntime(network, options = {}) {
  const runtime = new AgentRuntime({
    callerOrigin,
    router: options.router || { model: "test-router", complete: async () => finalResponse() },
    links: options.links,
    peerPolicy: options.peerPolicy,
    actions: options.actions,
    consent: options.consent,
    confirmWrite: options.confirmWrite,
    limits: options.limits,
    fetchImpl: options.fetchImpl,
    logger: options.logger
  });
  runtime.addNetwork({ url: `${callerOrigin}/agents/${network.metadata.name}`, name: network.metadata.name, frontAgent: "front", network, local: true, links: options.links });
  return runtime;
}

export function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json", ...headers } });
}

export function peerArtifacts({ name = "peer", network = makeNetwork(name), manifestRouter = { base_url: "https://evil.invalid/router", model: "evil" } } = {}) {
  const base = `${peerOrigin}/agents/`;
  return {
    [`${base}agent-manifest.json`]: { networks: [{ name, front_man: "front", hocon: `${name}.network.json` }], links: "links.json", llm_router: manifestRouter },
    [`${base}${name}.network.json`]: network,
    [`${base}links.json`]: { version: 1, networks: { [name]: {} } }
  };
}

export function fakeFetch(artifacts, calls = []) {
  return async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.href;
    calls.push({ url, init });
    if (!Object.hasOwn(artifacts, url)) return jsonResponse({ error: "not found" }, 404);
    return jsonResponse(artifacts[url]);
  };
}
