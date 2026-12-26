// Collects the licence of every package that ships in the app into public/licenses.txt, and stops on one that isn't free to use.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const OK = new Set(["Unlicense", "MIT", "ISC", "OFL-1.1", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD"]);
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
const dirs = Object.keys(packages).filter((d) => d && !["dev", "optional", "devOptional", "peer", "extraneous"].some((k) => packages[d][k])).sort();
let out = "HEM Second Brain uses these free packages.\n";
for (const dir of dirs) {
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, "utf8"));
  if (!OK.has(pkg.license)) throw new Error(`Check the licence of ${pkg.name}: ${pkg.license}`);
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  out += `\n${"=".repeat(70)}\n${pkg.name} ${pkg.version} (${pkg.license})\n\n${file ? readFileSync(`${dir}/${file}`, "utf8").trim() : "No licence file in the package."}\n`;
}
writeFileSync("public/licenses.txt", out);
console.log(`Licences: ${dirs.length} packages, all free to use.`);
