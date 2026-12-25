// Blocks a commit (--staged) or a build (--all) that contains something shaped like a key.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const PATTERNS = [
  ["Claude key", /sk-ant-[A-Za-z0-9_-]{8,}/],
  ["Tavily key", /tvly-[A-Za-z0-9_-]{8,}/],
  ["GitHub key", /(github_pat_|gh[pousr]_)[A-Za-z0-9_]{16,}/],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Key or password value", /\b[A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD)\s*[=:]\s*["']?[A-Za-z0-9_\-+/]{20,}/],
];
const BAD_FILES = /(^|\/)(\.env(\.(?!example$).+)?|\.dev\.vars.*|.+\.pem)$/;

export function findKeys(path, text) {
  const hits = PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (BAD_FILES.test(path)) hits.push("Key file");
  return hits;
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const staged = process.argv.includes("--staged");
  const list = staged
    ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")
    : git("ls-files", "-z");
  let bad = 0;
  for (const path of list.split("\0").filter(Boolean)) {
    // Read the committed version, so an unsaved cleanup can't hide a staged key.
    const hits = findKeys(path, git("show", `:${path}`));
    for (const hit of hits) {
      bad++;
      console.error(`BLOCKED: ${path} looks like it holds a ${hit}.`);
    }
  }
  if (bad) process.exit(1);
  console.log("Key check: nothing found.");
}
