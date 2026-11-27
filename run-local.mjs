import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSiteServer, defaultPorts } from "./shared/server.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));

function run(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, script)], { cwd: root, stdio: "inherit", env: process.env });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`${script} exited with code ${code}.`)));
  });
}

if (process.argv.includes("--check")) {
  try {
    await run("scripts/test.mjs");
    await run("scripts/smoke.mjs");
    await run("scripts/browser-smoke.mjs");
    console.log("All local checks passed. Nothing was registered, deployed, or uploaded.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  const running = [];
  try {
    running.push(await createSiteServer("peer", { port: defaultPorts.peer }));
    running.push(await createSiteServer("caller", { port: defaultPorts.caller }));
    console.log(`Harbor caller: ${running[1].origin}`);
    console.log(`Atlas peer:   ${running[0].origin}`);
    console.log("Open Harbor in a current browser. Press Ctrl+C to stop both loopback sites.");
  } catch (error) {
    for (const site of running) await site.close();
    console.error(`Could not start local sites: ${error.message}`);
    process.exitCode = 1;
  }
  const stop = async () => {
    for (const site of running) await site.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
