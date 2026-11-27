import { readdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = (await readdir(path.join(root, "test"))).filter((file) => file.endsWith(".test.mjs")).sort().map((file) => path.join(root, "test", file));
const child = spawn(process.execPath, ["--test", ...files], { cwd: root, stdio: "inherit", env: process.env });
child.on("error", (error) => { console.error(error); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
