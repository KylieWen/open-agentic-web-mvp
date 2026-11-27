import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sites = {
  caller: { directory: path.join(projectRoot, "sites", "caller"), title: "Harbor Trip Desk", peerOrigin: "http://127.0.0.1:4318" },
  peer: { directory: path.join(projectRoot, "sites", "peer"), title: "Atlas City Guide", peerOrigin: null }
};
const sharedFiles = new Map([
  ["/runtime.js", path.join(projectRoot, "shared", "runtime.js")],
  ["/ui.js", path.join(projectRoot, "shared", "ui.js")],
  ["/styles.css", path.join(projectRoot, "shared", "styles.css")]
]);
const publicJsonCache = new Map();

async function readJson(file) {
  if (!publicJsonCache.has(file)) {
    publicJsonCache.set(file, JSON.parse(await readFile(file, "utf8")));
  }
  return publicJsonCache.get(file);
}

function sendJson(response, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extraHeaders });
  response.end(body);
}

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65_536) throw new Error("Request body too large.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Invalid JSON body."); }
}

function toolCall(name, args) {
  return {
    id: `call_${name}_${Date.now()}`,
    type: "function",
    function: { name, arguments: JSON.stringify(args) }
  };
}

function extractCatalog(inquiry) {
  let value = inquiry;
  for (let index = 0; index < 3 && typeof value === "string"; index += 1) {
    try { value = JSON.parse(value); } catch { break; }
  }
  return value?.response?.data || value?.data || null;
}

function lastToolText(messages, name) {
  const message = [...messages].reverse().find((item) => item.role === "tool" && (!name || item.name === name));
  if (!message) return "";
  try { return JSON.parse(message.content)?.text || ""; } catch { return ""; }
}

function scriptedRouter(body) {
  if (!Array.isArray(body.messages) || !Array.isArray(body.tools) || typeof body.model !== "string") {
    return { status: 400, error: "messages, tools, and model are required." };
  }
  if (body.model !== "local-scripted-1") return { status: 400, error: "Only the local demonstration model is available." };
  const system = body.messages.find((message) => message.role === "system")?.content || "";
  const agent = system.match(/^\[agent:([^\]]+)\]/)?.[1];
  const available = new Set(body.tools.map((tool) => tool.function?.name));
  const called = new Set(body.messages.filter((message) => message.role === "tool").map((message) => message.name));
  const user = body.messages.find((message) => message.role === "user");
  let inquiry = {};
  try { inquiry = JSON.parse(user?.content || "{}"); } catch { inquiry = {}; }
  const request = typeof inquiry.inquiry === "string" ? inquiry.inquiry : JSON.stringify(inquiry);

  const callIf = (name, args) => available.has(name) && !called.has(name)
    ? { content: null, tool_calls: [toolCall(name, args)], finish_reason: "tool_calls" }
    : null;

  if (agent === "trip_concierge") {
    const planning = callIf("trip_planner", { inquiry: request });
    if (planning) return { status: 200, ...planning };
    if (inquiry.save === true) {
      const prior = lastToolText(body.messages, "trip_planner");
      let summary = prior;
      try { summary = JSON.parse(prior)?.summary || prior; } catch { /* use text */ }
      const saving = callIf("save_trip", { title: "Seattle rainy-day sample plan", summary: summary || "Local sample itinerary" });
      if (saving) return { status: 200, ...saving };
      const receipt = [...body.messages].reverse().find((message) => message.name === "save_trip");
      let receiptText = "";
      try { receiptText = JSON.parse(receipt?.content || "{}")?.response?.receipt?.request_id || ""; } catch { /* no receipt */ }
      return { status: 200, content: `Plan ready. ${summary || "See the itinerary below."}${receiptText ? ` Saved locally with receipt ${receiptText}.` : ""}`, finish_reason: "stop" };
    }
    const prior = lastToolText(body.messages);
    let summary = prior;
    try { summary = JSON.parse(prior)?.summary || prior; } catch { /* use text */ }
    return { status: 200, content: `Plan ready. ${summary || prior || "The peer returned no plan."}`, finish_reason: "stop" };
  }

  if (agent === "trip_planner") {
    const delegation = callIf("city_guide", { inquiry: request });
    if (delegation) return { status: 200, ...delegation };
    return { status: 200, content: lastToolText(body.messages), finish_reason: "stop" };
  }

  if (agent === "city_guide") {
    const catalog = callIf("city_catalog", { city: "Seattle", interests: ["indoor", "rainy-day"] });
    if (catalog) return { status: 200, ...catalog };
    const records = [...body.messages].reverse().find((message) => message.name === "city_catalog");
    const writer = callIf("brief_writer", { inquiry: records?.content || request });
    if (writer) return { status: 200, ...writer };
    return { status: 200, content: lastToolText(body.messages), finish_reason: "stop" };
  }

  if (agent === "brief_writer") {
    const catalog = extractCatalog(inquiry.inquiry);
    const venues = catalog?.venues || [];
    if (venues.length === 0) return { status: 200, content: JSON.stringify({ city: "Seattle", summary: "No grounded catalog records were returned.", venues: [], data_status: "demonstration-only", business_outcome: "not-verified" }), finish_reason: "stop" };
    const summary = `Rainy-day sample: ${venues.map((venue) => venue.name).join(" and ")}. Static catalog data only; hours and availability are not verified.`;
    return { status: 200, content: JSON.stringify({ city: "Seattle", summary, venues, data_status: "demonstration-only", business_outcome: "not-verified" }), finish_reason: "stop" };
  }

  return { status: 400, error: "Unknown scripted agent." };
}

function sendSSE(response, payload) {
  if (payload.content) {
    for (let index = 0; index < payload.content.length; index += 32) {
      const delta = { content: payload.content.slice(index, index + 32) };
      response.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
    }
  } else if (payload.tool_calls) {
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: payload.tool_calls } }] })}\n\n`);
  }
  response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: payload.finish_reason }] })}\n\n`);
  response.write("data: [DONE]\n\n");
}

function baseHeaders(site, origin) {
  const connect = site.peerOrigin ? `'self' ${site.peerOrigin}` : "'self'";
  return {
    "Content-Security-Policy": `default-src 'self'; script-src 'self'; style-src 'self'; connect-src ${connect}; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...(origin ? { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Accept, Content-Type", Vary: "Origin" } : {})
  };
}

export async function createSiteServer(siteName, { port = 0, host = "127.0.0.1", peerOrigin = null } = {}) {
  const baseSite = sites[siteName];
  if (!baseSite) throw new Error(`Unknown site ${siteName}.`);
  const site = { ...baseSite, peerOrigin: peerOrigin || baseSite.peerOrigin };
  const requests = [];
  const trips = new Map();
  const catalog = await readJson(path.join(projectRoot, "shared", "catalog.json"));
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    requests.push({ method: request.method, path: url.pathname, origin: request.headers.origin || null, has_authorization: Boolean(request.headers.authorization), timestamp: new Date().toISOString() });
    try {
      if (request.method === "OPTIONS") {
        const isPublic = url.pathname === "/agents/agent-manifest.json" || url.pathname === "/agents/links.json" || /^\/agents\/[A-Za-z0-9_-]+\.network\.json$/.test(url.pathname) || sharedFiles.has(url.pathname);
        response.writeHead(204, baseHeaders(site, isPublic ? "*" : null));
        response.end();
        return;
      }
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        const html = await readFile(path.join(site.directory, "index.html"));
        response.writeHead(200, { ...baseHeaders(site), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(html);
        return;
      }
      if (request.method === "GET" && sharedFiles.has(url.pathname)) {
        const file = sharedFiles.get(url.pathname);
        const body = await readFile(file);
        const type = url.pathname.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8";
        response.writeHead(200, { ...baseHeaders(site, "*"), "Content-Type": type, "Cache-Control": "no-store" });
        response.end(body);
        return;
      }
      if (request.method === "GET" && (url.pathname === "/agents/agent-manifest.json" || url.pathname === "/agents/links.json" || /^\/agents\/[A-Za-z0-9_-]+\.network\.json$/.test(url.pathname))) {
        const file = path.resolve(site.directory, `.${url.pathname}`);
        if (!file.startsWith(`${site.directory}${path.sep}`)) throw new Error("Invalid artifact path.");
        let body = await readFile(file);
        if (siteName === "caller" && peerOrigin && (url.pathname.endsWith("agent-manifest.json") || url.pathname.endsWith("links.json"))) {
          const payload = JSON.parse(body.toString("utf8"));
          if (payload.peer_policy) payload.peer_policy.allowed_origins = [peerOrigin];
          if (payload.networks?.trip_concierge) payload.networks.trip_concierge.city_guide = `${peerOrigin}/agents/city_guide`;
          body = Buffer.from(JSON.stringify(payload));
        }
        response.writeHead(200, { ...baseHeaders(site, "*"), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(body);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/router") {
        const result = scriptedRouter(await readBody(request));
        if (result.status !== 200) {
          sendJson(response, result.status, { error: result.error });
          return;
        }
        response.writeHead(200, { ...baseHeaders(site), "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" });
        sendSSE(response, result);
        response.end();
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/catalog") {
        const args = await readBody(request);
        if (typeof args.city !== "string" || (args.interests !== undefined && !Array.isArray(args.interests))) {
          sendJson(response, 400, { error: "city must be a string and interests must be an array." });
          return;
        }
        const venues = catalog.cities[args.city];
        if (!venues) {
          sendJson(response, 404, { error: "No demonstration catalog for that city." });
          return;
        }
        sendJson(response, 200, { request_id: request.headers["idempotency-key"] || null, data: { city: args.city, venues, data_status: catalog.data_status, notice: catalog.notice }, verified_business_outcome: false });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/trips") {
        const key = request.headers["idempotency-key"];
        const args = await readBody(request);
        if (typeof key !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(key) || typeof args.title !== "string" || typeof args.summary !== "string" || args.title.length > 120 || args.summary.length > 2000) {
          sendJson(response, 400, { error: "A valid Idempotency-Key, title, and summary are required." });
          return;
        }
        const fingerprint = JSON.stringify(args);
        const existing = trips.get(key);
        if (existing && existing.fingerprint !== fingerprint) {
          sendJson(response, 409, { error: "Idempotency key was already used with different arguments." });
          return;
        }
        if (!existing) trips.set(key, { fingerprint, receipt: { request_id: key, status: "stored-locally", title: args.title, verified_business_outcome: false } });
        sendJson(response, existing ? 200 : 201, { receipt: trips.get(key).receipt, verified_business_outcome: false });
        return;
      }
      sendJson(response, 404, { error: "Not found." }, baseHeaders(site));
    } catch (error) {
      sendJson(response, error.message === "Request body too large." ? 413 : 400, { error: error.message }, baseHeaders(site));
    }
  });
  server.on("clientError", (_error, socket) => socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  const origin = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${address.port}`;
  return {
    site: siteName,
    server,
    origin,
    requests,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  };
}

export const defaultPorts = Object.freeze({ caller: 4317, peer: 4318 });
