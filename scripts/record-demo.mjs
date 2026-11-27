import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSiteServer, defaultPorts } from "../shared/server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "media", "agentic-web-demo.mp4");
const frames = await mkdtemp(path.join(os.tmpdir(), "agentic-web-frames-"));
const browserCandidates = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
].filter(Boolean);
const ffmpegCandidates = [
  process.env.FFMPEG_PATH,
  "C:/Users/12509/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.1-full_build/bin/ffmpeg.exe",
  "ffmpeg"
].filter(Boolean);
async function firstExisting(candidates, label) {
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch { /* next */ }
  }
  throw new Error(`${label} not found`);
}
const browserPath = await firstExisting(browserCandidates, "Chrome or Edge");
const ffmpeg = await firstExisting(ffmpegCandidates, "ffmpeg");
const peer = await createSiteServer("peer", { port: defaultPorts.peer });
let caller;
let browser;
let profile;
let socket;
const pending = new Map();
let frameCount = 0;
let recording = false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  caller = await createSiteServer("caller", { port: defaultPorts.caller });
  profile = await mkdtemp(path.join(os.tmpdir(), "agentic-web-demo-chrome-"));
  browser = spawn(browserPath, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1440,1100", "about:blank"], { stdio: "ignore" });
  const portFile = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 15000;
  while (!existsSync(portFile)) {
    if (browser.exitCode !== null) throw new Error("Browser exited before DevTools started");
    if (Date.now() > deadline) throw new Error("Timed out waiting for DevTools");
    await sleep(100);
  }
  const [port] = (await readFile(portFile, "utf8")).trim().split(/\r?\n/);
  const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(`${caller.origin}/`)}`, { method: "PUT" }).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let nextId = 0;
  const exceptions = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, timer } = pending.get(message.id);
      pending.delete(message.id); clearTimeout(timer);
      message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, label, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await evaluate(expression)) return;
      await sleep(75);
    }
    throw new Error(`Timed out waiting for ${label}`);
  };
  const click = async (id) => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const capture = async () => {
    const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 90, captureBeyondViewport: false });
    await writeFile(path.join(frames, `frame-${String(frameCount).padStart(5, "0")}.jpg`), Buffer.from(shot.data, "base64"));
    frameCount += 1;
  };
  const recorder = async () => {
    while (recording) { await capture(); await sleep(100); }
  };
  await send("Runtime.enable"); await send("Page.enable");
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && !document.getElementById('run-button').disabled`, "caller UI");
  recording = true; let recorderPromise = recorder();
  await sleep(3000);
  await click("discover-button");
  await waitFor(`document.getElementById('consent-dialog').open`, "consent");
  await sleep(2000);
  await evaluate(`document.getElementById('remember-consent').checked = true; document.getElementById('approve-consent').click()`);
  await waitFor(`window.__agenticWeb.getState().peer?.name === 'city_guide'`, "discovery");
  await sleep(2500);
  await evaluate(`document.getElementById('save-trip').checked = true; document.getElementById('run-form').requestSubmit()`);
  await waitFor(`document.getElementById('write-dialog').open`, "write confirmation");
  await sleep(2000);
  await click("approve-write");
  await waitFor(`window.__agenticWeb.getState().result !== null`, "caller result");
  await sleep(4500);
  recording = false; await recorderPromise;

  await send("Page.navigate", { url: `${peer.origin}/` });
  await waitFor(`document.readyState === 'complete' && window.__agenticWeb && !document.getElementById('run-button').disabled`, "peer UI");
  recording = true; recorderPromise = recorder();
  await sleep(2000);
  await click("run-button");
  await waitFor(`window.__agenticWeb.getState().result !== null`, "peer result");
  await sleep(4500);
  recording = false; await recorderPromise;
  if (exceptions.length) throw new Error(`Browser exceptions: ${exceptions.join(" | ")}`);

  await mkdir(path.dirname(output), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-y", "-framerate", "6", "-i", path.join(frames, "frame-%05d.jpg"), "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000", "-t", "35", "-vf", "tpad=stop_mode=clone:stop_duration=8", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "128k", "-shortest", output], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = ""; child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject); child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr.slice(-2000)}`)));
  });
  console.log(JSON.stringify({ status: "PASS", frames: frameCount, output, browser: path.basename(browserPath), exceptions: exceptions.length }, null, 2));
} finally {
  recording = false;
  for (const { timer } of pending.values()) clearTimeout(timer);
  if (socket) socket.close();
  if (browser) { browser.kill(); await sleep(300); }
  if (profile) await rm(profile, { recursive: true, force: true });
  await rm(frames, { recursive: true, force: true });
  if (caller) await caller.close();
  await peer.close();
}
