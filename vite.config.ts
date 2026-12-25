import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Writes dist/sw.js with the exact list of built files, so the app opens with no internet. */
function offline(): Plugin {
  return {
    name: "hem-offline",
    apply: "build",
    closeBundle() {
      const dist = join(import.meta.dirname, "dist");
      const files = readdirSync(dist, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && !["_headers", "sw.js"].includes(f.name))
        .map((f) => relative(dist, join(f.parentPath, f.name)).replaceAll("\\", "/"))
        .sort();
      const hash = createHash("sha256");
      for (const f of files) hash.update(f).update(readFileSync(join(dist, f)));
      const urls = files.map((f) => (f === "index.html" ? "/" : `/${f}`));
      const code = readFileSync(join(import.meta.dirname, "src/device/sw.js"), "utf8")
        .replace('"__VERSION__"', JSON.stringify(hash.digest("hex").slice(0, 12)))
        .replace('"__FILES__"', JSON.stringify(urls));
      writeFileSync(join(dist, "sw.js"), code);
    },
  };
}

const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")) as { version: string };
// Cloudflare gives the commit it is building, so Settings can say exactly which one is live.
const commit = process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7);

export default defineConfig({
  define: { __VERSION__: JSON.stringify(commit ? `${version} (${commit})` : version) },
  plugins: [react(), tailwind(), offline()],
  // Every file stays a file of its own. The security rules don't allow fonts packed inside the CSS.
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 1200 },
});
