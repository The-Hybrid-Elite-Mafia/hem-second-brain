// Starts the stand-in GitHub and Cloudflare's local server with made-up keys.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGitHub, TOKEN } from "./github.mjs";

export const KEY = ["made", "up", "access", "key", "for", "tests"].join("-");
const ROOT = new URL("../../", import.meta.url).pathname;
export async function startServer(port, vars = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hem-"));
  const all = { ACCESS_KEY: KEY, GITHUB_TOKEN: TOKEN, ...vars };
  const p = spawn("npx", ["wrangler", "dev", "--port", String(port), "--inspector-port", String(port + 1000), "--persist-to", dir, ...Object.entries(all).filter(([, v]) => v).flatMap(([k, v]) => ["--var", `${k}:${v}`])], { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  const url = `http://localhost:${port}/`;
  for (let i = 0; ; i++) {
    if (await fetch(`${url}api/status`).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error(`no server: ${out}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  return { url, out: () => out, stop: () => (process.kill(-p.pid), rmSync(dir, { recursive: true, force: true })) };
}
export { startGitHub, TOKEN };
