// The server part on its own: who gets in, what is refused, and that nothing secret comes out.
import assert from "node:assert/strict";
import { fakeGitHubKey } from "./github.mjs";
import { KEY, startGitHub, startServer, TOKEN } from "./server.mjs";

const hub = await startGitHub(8901);
const gh = { GITHUB_API: "http://127.0.0.1:8901" };
const [main, bare, short, classic] = await Promise.all([startServer(8801, gh), startServer(8802, { ...gh, ACCESS_KEY: "", GITHUB_TOKEN: "" }), startServer(8803, { ...gh, ACCESS_KEY: "too-short" }), startServer(8804, { ...gh, GITHUB_TOKEN: "ghp_madeup" })]);
const seen = [];
const call = async (s, path, { method = "GET", body, cookie, origin = s.url.slice(0, -1), ip } = {}) => {
  const r = await fetch(`${s.url}api${path}`, { method, body: body && JSON.stringify(body), headers: { ...(cookie && { cookie }), ...(origin && { origin }), ...(ip && { "cf-connecting-ip": ip }) } });
  const text = await r.text();
  seen.push(text, JSON.stringify([...r.headers]));
  return { status: r.status, headers: r.headers, body: (() => { try { return JSON.parse(text); } catch { return text; } })() };
};
const login = async (s, key = KEY, more = {}) => {
  const r = await call(s, "/login", { method: "POST", body: { key }, ...more });
  return { ...r, cookie: r.headers.get("set-cookie")?.split(";")[0] };
};
let n = 0;
let wide;
const check = (name) => (n++, console.log(`PASS ${name}`));
try {
  assert.deepEqual((await call(bare, "/status")).body, { ready: false, loggedIn: false, research: false, missing: ["ACCESS_KEY", "GITHUB_TOKEN"] });
  assert.equal((await login(bare, "")).status, 503);
  assert.equal((await call(short, "/status")).body.ready, false);
  check("no keys, or a short one: nobody gets in");

  for (const [m, p] of [["GET", "/vault/head"], ["GET", `/vault/tree/${hub.first}`], ["GET", "/vault/history?path=a.md"], ["POST", "/vault/commit"], ["POST", "/vault/blob"], ["POST", "/vault/selftest"], ["POST", "/logout-all"]]) assert.equal((await call(main, p, { method: m, body: m === "POST" ? {} : undefined })).status, 401, p);
  assert.equal(hub.log.length, 0);
  check("without a login nothing reaches GitHub");

  assert.equal((await login(main, KEY, { origin: "https://evil.example" })).status, 403);
  assert.equal((await login(main, KEY, { origin: "" })).status, 403);
  const a = await login(main);
  assert.equal(a.status, 200);
  assert.match(a.headers.get("set-cookie"), /^__Host-hem=[0-9a-f]{64}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Strict$/);
  assert.equal((await call(main, "/status", { cookie: a.cookie })).body.loggedIn, true);
  check("login works, only from the app's own page");

  const { cookie } = a;
  const head = (await call(main, "/vault/head", { cookie })).body;
  assert.equal(head.head, hub.first);
  const made = await call(main, "/vault/commit", { method: "POST", cookie, body: { base: head.head, files: [{ path: "Inbox/a.md", content: "hi é" }] } });
  assert.equal(made.status, 200);
  assert.equal(hub.files()["Inbox/a.md"], "hi é");
  const late = await call(main, "/vault/commit", { method: "POST", cookie, body: { base: head.head, files: [{ path: "Inbox/a.md", content: "older" }] } });
  assert.deepEqual([late.status, late.body.error], [409, "moved"]);
  assert.equal(hub.files()["Inbox/a.md"], "hi é");
  check("a save on top of something old is refused");

  for (const path of ["../x.md", "a/../b.md", ".git/config", ".git/x.md", ".github/workflows/x.yml", "README", "Attachments/a/b.png", "/a.md", "a\\b.md", ""]) assert.equal((await call(main, "/vault/commit", { method: "POST", cookie, body: { base: made.body.head, files: [{ path, content: "x" }] } })).status, 400, path);
  check("only notes and attachments can be written");

  const before = hub.files();
  assert.equal((await call(main, "/vault/selftest", { method: "POST", cookie, body: {} })).status, 200);
  assert.deepEqual([hub.files(), [...hub.refs.keys()]], [before, ["main"]]);
  check("the made-up-note test leaves nothing behind");

  hub.private = false;
  const files = JSON.stringify(hub.files());
  for (const [m, p, body] of [["GET", "/vault/head"], ["POST", "/vault/commit", { base: made.body.head, files: [{ path: "b.md", content: "x" }] }], ["POST", "/vault/selftest", {}], ["POST", "/vault/blob", { content: "aGk=", encoding: "base64" }]]) assert.equal((await call(main, p, { method: m, cookie, body })).body.error, "not-private", p);
  assert.equal((await call(main, `/vault/tree/${made.body.head}`, { cookie })).body.error, "not-private");
  assert.equal(JSON.stringify(hub.files()), files);
  hub.private = true;
  check("a repo that isn't private: nothing in, nothing out");

  const c = await login(classic);
  assert.equal((await call(classic, "/vault/head", { cookie: c.cookie })).body.error, "key-too-wide");
  hub.others = ["The-Hybrid-Elite-Mafia/some-other-private-repo"];
  wide = await startServer(8805, { ...gh, GITHUB_TOKEN: fakeGitHubKey("other") });
  const w = await login(wide);
  assert.equal((await call(wide, "/vault/head", { cookie: w.cookie })).body.error, "key-too-wide");
  check("a GitHub key that opens more than the notes repo is refused");

  hub.down = true;
  assert.equal((await call(main, "/vault/head", { cookie })).status, 502);
  hub.down = false;

  const b = await login(main);
  await call(main, "/logout", { method: "POST", cookie: b.cookie });
  assert.equal((await call(main, "/vault/head", { cookie: b.cookie })).status, 401);
  assert.equal((await call(main, "/vault/head", { cookie })).status, 200);
  await call(main, "/logout-all", { method: "POST", cookie });
  assert.equal((await call(main, "/vault/head", { cookie })).status, 401);
  check("log out this device, log out all");

  const left = [];
  for (let i = 0; i < 5; i++) left.push((await login(main, `wrong ${i}`)).status);
  assert.deepEqual(left, [401, 401, 401, 401, 401]);
  const locked = await login(main);
  assert.equal(locked.status, 429);
  assert.match(locked.body.message, /Wait 15 minutes/);
  const burst = await Promise.all(Array.from({ length: 20 }, (_, i) => login(classic, `at once ${i}`)));
  assert.equal(burst.filter((r) => r.status === 401).length, 5);
  check("5 wrong guesses, then a wait, also when 20 come at once and even for the right key");

  const everything = seen.join("\n") + main.out() + classic.out();
  for (const secret of [TOKEN, "ghp_madeup"]) assert.ok(!everything.replace(/--var \S+/g, "").includes(secret), "a key came out");
  assert.ok(!seen.join("\n").includes(KEY));
  check("no key in any answer or log");
  console.log(`${n} of ${n} passed`);
} catch (e) {
  console.log(`FAIL after ${n}\n${e.stack}`);
  process.exitCode = 1;
} finally {
  for (const s of [main, bare, short, classic, wide]) s?.stop();
  hub.close();
}
setTimeout(() => process.exit(), 500);
