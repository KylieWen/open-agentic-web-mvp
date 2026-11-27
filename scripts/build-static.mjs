import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_PUBLIC_PEER_ORIGIN = "https://YOUR-PEER-ORIGIN.example";

function normalizePeerOrigin(value) {
  const input = String(value || DEFAULT_PUBLIC_PEER_ORIGIN).trim().replace(/\/+$/, "");
  let url;
  try { url = new URL(input); } catch { throw new Error("PUBLIC_PEER_ORIGIN must be an HTTP(S) origin without a path."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol === "http:" && !loopback)) {
    throw new Error("PUBLIC_PEER_ORIGIN must be an HTTP(S) origin without credentials, query, fragment, or path; public origins must use HTTPS.");
  }
  return url.origin;
}

function normalizeBasePath(value = "") {
  const input = String(value || "").trim();
  if (!input) return "";
  if (!input.startsWith("/") || input.includes("?") || input.includes("#") || input.includes("//") || input.endsWith("/")) {
    throw new Error("PUBLIC_PEER_BASE_PATH must be a path such as /owner-repo, without a query, fragment, duplicate slash, or trailing slash.");
  }
  return input;
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

function deploymentHtml(html, { site, peerOrigin, peerBasePath }) {
  const connectSrc = site === "caller" ? `'self' ${peerOrigin}` : "'self'";
  const csp = `default-src 'self'; script-src 'self'; style-src 'self'; connect-src ${connectSrc}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'`;
  return html
    .replace('<meta name="viewport" content="width=device-width, initial-scale=1">', `<meta name="viewport" content="width=device-width, initial-scale=1">\n  <meta http-equiv="Content-Security-Policy" content="${csp}">\n  <meta name="referrer" content="no-referrer">`)
    .replace('content="Loopback-only Harbor Trip Desk demonstrating Open Agentic Web discovery and cross-site composition."', 'content="Static Harbor Trip Desk demonstrating Open Agentic Web discovery and cross-site composition."')
    .replace('content="Loopback-only Atlas City Guide peer agent website."', 'content="Static Atlas City Guide peer agent website."')
    .replaceAll('href="/styles.css"', 'href="./styles.css"')
    .replaceAll('src="/ui.js"', 'src="./ui.js"')
    .replaceAll('href="/"', 'href="./"')
    .replaceAll("http://127.0.0.1:4318/agents/city_guide", `${peerOrigin}${peerBasePath}/agents/city_guide`)
    .replace("Loopback only · no paid inference", "GitHub Pages · static demo · no paid inference")
    .replace("Peer publisher · loopback only", "Peer publisher · GitHub Pages static")
    .replace("Static public artifacts · CORS enabled · deterministic local router · no registration, deployment, credentials, or video upload.", "Static public artifacts · deterministic client router · browser-local writes · no registration, credentials, or paid inference.")
    .replace("Public artifacts are CORS-enabled. This local sample does not verify hours, availability, bookings, or business outcomes.", "Public static artifacts. This sample does not verify hours, availability, bookings, or business outcomes.");
}

export async function buildStaticBundles({ outputRoot = path.join(projectRoot, "deploy"), peerOrigin = DEFAULT_PUBLIC_PEER_ORIGIN, peerBasePath = "" } = {}) {
  const origin = normalizePeerOrigin(peerOrigin);
  const basePath = normalizeBasePath(peerBasePath);
  await rm(outputRoot, { recursive: true, force: true });
  const sharedAssets = ["runtime.js", "ui.js", "scripted-router.js", "static-router.js", "static-actions.js", "styles.css", "catalog.json"];

  for (const site of ["caller", "peer"]) {
    const source = path.join(projectRoot, "sites", site);
    const target = path.join(outputRoot, site);
    await mkdir(path.join(target, "agents"), { recursive: true });
    const html = deploymentHtml(await readFile(path.join(source, "index.html"), "utf8"), { site, peerOrigin: origin, peerBasePath: basePath });
    await writeFile(path.join(target, "index.html"), html);
    for (const asset of sharedAssets) await copyFile(path.join(projectRoot, "shared", asset), path.join(target, asset));
    await copyFile(path.join(projectRoot, "LICENSE"), path.join(target, "LICENSE"));
    await writeFile(path.join(target, ".nojekyll"), "");

    const manifest = await readJson(path.join(source, "agents", "agent-manifest.json"));
    manifest.llm_router.type = "client-static-scripted";
    manifest.llm_router.base_url = null;
    manifest.llm_router.mode = "static";
    if (site === "caller") manifest.peer_policy.allowed_origins = [origin];
    await writeJson(path.join(target, "agents", "agent-manifest.json"), manifest);

    const links = await readJson(path.join(source, "agents", "links.json"));
    if (site === "caller") links.networks.trip_concierge.city_guide = `${origin}${basePath}/agents/city_guide`;
    await writeJson(path.join(target, "agents", "links.json"), links);

    for (const file of await readJson(path.join(source, "agents", "agent-manifest.json")).then((value) => value.networks.map((entry) => entry.hocon))) {
      await copyFile(path.join(source, "agents", file), path.join(target, "agents", file));
    }
  }
  return { outputRoot, peerOrigin: origin, peerBasePath: basePath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildStaticBundles({
    peerOrigin: process.env.PUBLIC_PEER_ORIGIN,
    peerBasePath: process.env.PUBLIC_PEER_BASE_PATH
  });
  console.log(JSON.stringify({
    status: "BUILT",
    caller: path.join(result.outputRoot, "caller"),
    peer: path.join(result.peerBasePath ? path.join(result.outputRoot, "peer") : path.join(result.outputRoot, "peer")),
    peer_origin: result.peerOrigin,
    peer_base_path: result.peerBasePath || "(origin root)"
  }, null, 2));
}
