import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSiteServer, defaultPorts } from "../shared/server.mjs";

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

const peer = await createSiteServer("peer", { port: defaultPorts.peer });
let caller;
let browser;
let profile;
let socket;
try {
  caller = await createSiteServer("caller", { port: defaultPorts.caller });
  profile = await mkdtemp(path.join(os.tmpdir(), "agentic-web-browser-"));
  browser = spawn(browserPath, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1440,1100", "about:blank"], { stdio: "ignore" });
  const portFile = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 15_000;
  while (!existsSync(portFile)) {
    if (browser.exitCode !== null) throw new Error("Browser exited before DevTools started.");
    if (Date.now() > deadline) throw new Error("Timed out waiting for browser DevTools.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const [port] = (await readFile(portFile, "utf8")).trim().split(/\r?\n/);
  const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(`${caller.origin}/`)}`, { method: "PUT" }).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let nextId = 0;
  const pending = new Map();
  const exceptions = [];
  const networkFailures = [];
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
    const debug = await evaluate(`({ ready: document.readyState, status: document.getElementById('run-status')?.textContent, result: document.getElementById('result')?.textContent, discovery: document.getElementById('discovery-status')?.textContent, peer: window.__agenticWeb?.getState().peer, consentOpen: document.getElementById('consent-dialog')?.open, consentValue: document.getElementById('consent-dialog')?.returnValue, hasRuntime: Boolean(window.__agenticWeb) })`);
    const probe = await evaluate(`fetch('http://127.0.0.1:4318/agents/agent-manifest.json', { credentials: 'omit', redirect: 'error' }).then(async r => ({ status: r.status, type: r.type, url: r.url, cors: r.headers.get('access-control-allow-origin') })).catch(e => ({ error: e.message, name: e.name }))`);
    throw new Error(`Timed out waiting for ${label}. ${JSON.stringify({ debug, probe, exceptions, networkFailures, logEntries })}`);
  };
  const click = async (id) => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Network.enable");
  await send("Log.enable");
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && !document.getElementById('run-button').disabled`, "Harbor UI initialization");
  assert.match(await evaluate(`document.getElementById('local-network').innerText`), /trip_concierge/);

  await click("discover-button");
  await waitFor(`document.getElementById('consent-dialog').open`, "first consent dialog");
  assert.match(await evaluate(`document.getElementById('consent-origin').textContent`), /127\.0\.0\.1:4318/);
  assert.equal(peer.requests.length, 0, "Peer must not be contacted before approval.");
  await evaluate(`document.getElementById('remember-consent').checked = true; document.getElementById('approve-consent').click()`);
  await waitFor(`window.__agenticWeb.getState().peer?.name === 'city_guide'`, "peer discovery");
  assert.equal(peer.requests.filter((request) => request.path.startsWith("/agents/")).length, 3);

  await evaluate(`document.getElementById('save-trip').checked = true; document.getElementById('run-form').requestSubmit()`);
  await waitFor(`document.getElementById('write-dialog').open`, "write confirmation");
  assert.match(await evaluate(`document.getElementById('write-arguments').textContent`), /Seattle/);
  assert.equal(caller.requests.filter((request) => request.path === "/api/trips").length, 0, "Write must wait for confirmation.");
  await click("approve-write");
  await waitFor(`window.__agenticWeb.getState().result !== null`, "composed task result");
  const callerState = await evaluate(`window.__agenticWeb.getState()`);
  assert.match(callerState.result.text, /MoPOP/);
  assert.equal(callerState.result.structured.business_outcome, "not-verified");
  assert.deepEqual(callerState.result.slyData, { trip_id: "trip-local-42" });
  const peerInvoke = callerState.events.find((event) => event.type === "peer:invoke");
  assert.deepEqual(peerInvoke.private_fields, ["trip_id"]);
  assert.ok(!JSON.stringify(callerState).includes("PRIVATE_DEMO_SENTINEL_DO_NOT_LEAK"));
  assert.ok(peer.requests.every((request) => request.method === "GET" && request.path.startsWith("/agents/") && !request.has_authorization));
  assert.ok(caller.requests.some((request) => request.path === "/api/router"));
  assert.equal(caller.requests.filter((request) => request.path === "/api/trips").length, 1);
  const peerRequestsDuringComposition = [...peer.requests];
  const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  await mkdir(path.join(root, "artifacts"), { recursive: true });
  await writeFile(path.join(root, "artifacts", "caller-local.png"), Buffer.from(screenshot.data, "base64"));

  await send("Page.navigate", { url: `${peer.origin}/` });
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && document.getElementById('run-button') && !document.getElementById('run-button').disabled`, "Atlas UI initialization");
  await click("run-button");
  await waitFor(`window.__agenticWeb.getState().result !== null`, "direct peer result");
  const peerState = await evaluate(`window.__agenticWeb.getState()`);
  assert.match(peerState.result.text, /MoPOP/);
  assert.deepEqual(exceptions, []);
  const summary = {
    status: "PASS",
    browser: path.basename(browserPath),
    caller_ui: "PASS",
    consent_before_contact: "PASS",
    discovery: "PASS",
    cross_site_task: "PASS",
    write_confirmation: "PASS",
    private_context: "PASS",
    peer_artifact_requests_during_composition: peerRequestsDuringComposition.filter((request) => request.path.startsWith("/agents/")).length,
    caller_to_peer_api_requests: peerRequestsDuringComposition.filter((request) => request.path.startsWith("/api/")).length,
    direct_peer_api_requests: peer.requests.slice(peerRequestsDuringComposition.length).filter((request) => request.path.startsWith("/api/")).length,
    peer_requests_total: peer.requests.length,
    direct_peer_ui: "PASS",
    javascript_exceptions: exceptions.length,
    screenshot: "artifacts/caller-local.png"
  };
  await writeFile(path.join(root, "artifacts", "browser-smoke.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (socket) socket.close();
  if (browser) {
    browser.kill();
    await new Promise((resolve) => { browser.once("exit", resolve); setTimeout(resolve, 3000).unref(); });
  }
  if (profile) await rm(profile, { recursive: true, force: true });
  if (caller) await caller.close();
  await peer.close();
}
