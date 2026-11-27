import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStaticBundles } from "./build-static.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browserCandidates = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe"
].filter(Boolean);
const browserPath = browserCandidates.find((candidate) => existsSync(candidate));
if (!browserPath) throw new Error("No local Chrome or Edge executable was found.");

const publicCallerUrl = process.env.PUBLIC_CALLER_URL;
const publicPeerBaseUrl = process.env.PUBLIC_PEER_BASE_URL;
const publicPeerUiUrl = process.env.PUBLIC_PEER_UI_URL;
const publicMode = Boolean(publicCallerUrl || publicPeerBaseUrl);
if (publicMode) {
  if (!publicCallerUrl || !publicPeerBaseUrl) throw new Error("PUBLIC_CALLER_URL and PUBLIC_PEER_BASE_URL must be provided together.");
  for (const value of [publicCallerUrl, publicPeerBaseUrl, publicPeerUiUrl].filter(Boolean)) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Public smoke URLs must be HTTPS URLs without credentials, query, or fragment.");
  }
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".mp4": "video/mp4"
};

function createStaticServer(directory, port) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    requests.push({
      method: request.method,
      path: url.pathname,
      origin: request.headers.origin || null,
      has_authorization: Boolean(request.headers.authorization)
    });
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Content-Type",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      Vary: "Origin"
    };
    if (request.method === "OPTIONS") {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      response.writeHead(405, headers);
      response.end();
      return;
    }
    const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.resolve(directory, relative);
    if (!file.startsWith(`${directory}${path.sep}`)) {
      response.writeHead(403, headers);
      response.end();
      return;
    }
    try {
      const body = await readFile(file);
      response.writeHead(200, {
        ...headers,
        "Content-Type": contentTypes[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500, headers);
      response.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        origin: `http://127.0.0.1:${address.port}`,
        requests,
        close: () => new Promise((done, fail) => server.close((error) => error ? fail(error) : done()))
      });
    });
  });
}

const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "agentic-web-static-browser-"));
const peerPort = 4320;
let peer;
let caller;
let browser;
let profile;
let socket;
try {
  if (publicMode) {
    caller = { origin: new URL(publicCallerUrl).origin, url: publicCallerUrl.replace(/\/+$/, "") + "/" };
    peer = {
      origin: new URL(publicPeerBaseUrl).origin,
      url: publicPeerBaseUrl.replace(/\/+$/, "") + "/",
      uiUrl: publicPeerUiUrl || `${publicPeerBaseUrl.replace(/\/+$/, "")}/index.html`
    };
  } else {
    await buildStaticBundles({
      outputRoot: temporaryRoot,
      peerOrigin: `http://127.0.0.1:${peerPort}`
    });
    peer = await createStaticServer(path.join(temporaryRoot, "peer"), peerPort);
    caller = await createStaticServer(path.join(temporaryRoot, "caller"), 0);
    caller.url = `${caller.origin}/`;
    peer.url = `${peer.origin}/`;
    peer.uiUrl = peer.url;
  }
  const callerBase = caller.url;
  const peerBase = peer.url;
  const requestsTo = (base) => networkRequests
    .filter((request) => request.url.startsWith(base))
    .map((request) => {
      const relative = request.url.slice(base.length).split("?")[0];
      return { ...request, path: relative.startsWith("/") ? relative : `/${relative}` };
    });
  profile = await mkdtemp(path.join(os.tmpdir(), "agentic-web-static-profile-"));
  browser = spawn(browserPath, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--window-size=1440,1100",
    "about:blank"
  ], { stdio: "ignore" });

  const portFile = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 15_000;
  while (!existsSync(portFile)) {
    if (browser.exitCode !== null) throw new Error("Browser exited before DevTools started.");
    if (Date.now() > deadline) throw new Error("Timed out waiting for browser DevTools.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const [devtoolsPort] = (await readFile(portFile, "utf8")).trim().split(/\r?\n/);
  const target = await fetch(`http://127.0.0.1:${devtoolsPort}/json/new?${encodeURIComponent(caller.url)}`, { method: "PUT" }).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const exceptions = [];
  const networkFailures = [];
  const networkRequests = [];
  const logEntries = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
    if (message.method === "Network.loadingFailed") networkFailures.push(message.params);
    if (message.method === "Network.requestWillBeSent") {
      const request = message.params.request;
      networkRequests.push({
        url: request.url,
        method: request.method,
        has_authorization: Boolean(request.headers?.Authorization || request.headers?.authorization)
      });
    }
    if (message.method === "Log.entryAdded") logEntries.push(message.params.entry);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, label, timeout = 15_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await evaluate(expression)) return;
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    const debug = await evaluate(`({ ready: document.readyState, status: document.getElementById('run-status')?.textContent, result: document.getElementById('result')?.textContent, discovery: document.getElementById('discovery-status')?.textContent, state: window.__agenticWeb?.getState(), consentOpen: document.getElementById('consent-dialog')?.open, writeOpen: document.getElementById('write-dialog')?.open })`);
    throw new Error(`Timed out waiting for ${label}. ${JSON.stringify({ debug, exceptions, networkFailures, logEntries })}`);
  };
  const click = (id) => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Network.enable");
  await send("Log.enable");
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && !document.getElementById('run-button').disabled`, "static Harbor UI initialization");
  assert.match(await evaluate(`document.getElementById('local-network').innerText`), /trip_concierge/);
  assert.equal(requestsTo(peerBase).length, 0, "Static peer must not be contacted before approval.");

  await click("discover-button");
  await waitFor(`document.getElementById('consent-dialog').open`, "static discovery consent");
  assert.ok((await evaluate(`document.getElementById('consent-origin').textContent`)).includes(peer.origin));
  assert.equal(requestsTo(peerBase).length, 0, "Static peer was contacted before consent.");
  await evaluate(`document.getElementById('remember-consent').checked = true; document.getElementById('approve-consent').click()`);
  await waitFor(`window.__agenticWeb.getState().peer?.name === 'city_guide'`, "static peer discovery");
  const discoveryRequests = requestsTo(peerBase).filter((request) => request.path.startsWith("/agents/"));
  assert.equal(discoveryRequests.length, 3);
  assert.ok(discoveryRequests.every((request) => request.method === "GET" && !request.has_authorization));

  await evaluate(`document.getElementById('save-trip').checked = true; document.getElementById('run-form').requestSubmit()`);
  await waitFor(`document.getElementById('write-dialog').open`, "static write confirmation");
  assert.match(await evaluate(`document.getElementById('write-arguments').textContent`), /Seattle/);
  assert.equal(await evaluate(`Object.keys(JSON.parse(localStorage.getItem('open-agentic-web:static-trips:v1') || '{}')).length`), 0);
  await click("approve-write");
  await waitFor(`window.__agenticWeb.getState().result !== null`, "static composed result");
  const callerState = await evaluate(`window.__agenticWeb.getState()`);
  assert.match(callerState.result.text, /MoPOP/);
  assert.equal(callerState.result.structured.business_outcome, "not-verified");
  assert.deepEqual(callerState.result.slyData, { trip_id: "trip-local-42" });
  assert.ok(!JSON.stringify(callerState).includes("PRIVATE_DEMO_SENTINEL_DO_NOT_LEAK"));
  const storedTrips = await evaluate(`JSON.parse(localStorage.getItem('open-agentic-web:static-trips:v1') || '{}')`);
  assert.equal(Object.keys(storedTrips).length, 1);
  assert.equal(Object.values(storedTrips)[0].receipt.status, "stored-locally");
  assert.ok(requestsTo(callerBase).some((request) => request.path === "/catalog.json"));
  assert.ok(requestsTo(callerBase).every((request) => !request.path.startsWith("/api/")));
  assert.ok(requestsTo(peerBase).every((request) => request.method === "GET" && request.path.startsWith("/agents/") && !request.has_authorization));

  const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  await mkdir(path.join(root, "artifacts"), { recursive: true });
  await writeFile(path.join(root, "artifacts", "caller-static.png"), Buffer.from(screenshot.data, "base64"));

  await send("Page.navigate", { url: caller.url });
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && !document.getElementById('run-button').disabled`, "static named-link UI initialization");
  await click("run-button");
  for (let index = 0; index < 3; index += 1) {
    await waitFor(`window.__agenticWeb.getState().result !== null || document.getElementById('consent-dialog').open`, `named-link consent step ${index + 1}`);
    if (await evaluate(`window.__agenticWeb.getState().result !== null`)) break;
    await click("approve-consent");
  }
  await waitFor(`window.__agenticWeb.getState().result !== null`, "named-link composed result");
  assert.match(await evaluate(`window.__agenticWeb.getState().result.text`), /MoPOP/);

  await send("Page.navigate", { url: peer.uiUrl });
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && !document.getElementById('run-button').disabled`, "static Atlas UI initialization");
  await click("run-button");
  await waitFor(`window.__agenticWeb.getState().result !== null`, "static direct peer result");
  const peerState = await evaluate(`window.__agenticWeb.getState()`);
  assert.match(peerState.result.text, /MoPOP/);
  assert.deepEqual(exceptions, []);

  const summary = {
    status: "PASS",
    browser: path.basename(browserPath),
    mode: publicMode ? "public-https" : "local-static",
    caller_origin: caller.origin,
    caller_url: caller.url,
    peer_origin: peer.origin,
    peer_url: peer.url,
    peer_ui_url: peer.uiUrl,
    static_router: "PASS",
    consent_before_contact: "PASS",
    discovery: "PASS",
    named_link_resolution: "PASS",
    cross_site_composition: "PASS",
    write_confirmation: "PASS",
    local_storage_receipt: "PASS",
    private_context: "PASS",
    direct_peer_ui: "PASS",
    peer_artifact_requests: requestsTo(peerBase).filter((request) => request.path.startsWith("/agents/")).length,
    peer_api_requests: requestsTo(peerBase).filter((request) => request.path.startsWith("/api/")).length,
    caller_api_requests: requestsTo(callerBase).filter((request) => request.path.startsWith("/api/")).length,
    javascript_exceptions: exceptions.length,
    screenshot: "artifacts/caller-static.png"
  };
  await writeFile(path.join(root, "artifacts", "static-browser-smoke.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (socket) socket.close();
  if (browser) {
    browser.kill();
    await new Promise((resolve) => {
      browser.once("exit", resolve);
      setTimeout(resolve, 3000).unref();
    });
  }
  if (profile) await rm(profile, { recursive: true, force: true });
  if (caller?.close) await caller.close();
  if (peer?.close) await peer.close();
  await rm(temporaryRoot, { recursive: true, force: true });
}
