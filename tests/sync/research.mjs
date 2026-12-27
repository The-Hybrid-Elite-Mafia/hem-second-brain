// The research part of the server, with stand-ins for Claude, the web search and a maker's website. No real credits are used.
import assert from "node:assert/strict";
import { KEY, startGitHub, startServer } from "./server.mjs";
import { CLAUDE_KEY, startWeb, TAVILY_KEY, webVars } from "./web.mjs";

const PORT = Number(process.env.PORT ?? 8821);
const web = await startWeb(PORT + 60);
await startGitHub(PORT + 61);
const gh = { GITHUB_API: `http://127.0.0.1:${PORT + 61}` };
const s = await startServer(PORT, { ...gh, ...webVars(PORT + 60) });
const seen = [];
const calls = (server) => {
  const c = async (path, body, cookie) => {
    const r = await fetch(`${server.url}api${path}`, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { origin: server.url.slice(0, -1), ...(cookie !== null && c.cookie && { cookie: c.cookie }) } });
    const text = await r.text();
    seen.push(text);
    if (path === "/login") c.cookie = r.headers.get("set-cookie")?.split(";")[0];
    return { status: r.status, body: JSON.parse(text) };
  };
  c.done = async (id, not = "") => {
    for (let i = 0; i < 200; i++) {
      const j = (await c(`/research/job/${id}`)).body;
      if (!["waiting", "working"].includes(j.state) && j.state !== not) return j;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("the job never ended");
  };
  c.run = async (ask) => c.done((await c("/research/start", ask)).body.id);
  return c;
};
const call = calls(s);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** What one stand-in answer costs: 10,000 tokens in and 2,000 out. */
const EACH = (10_000 * 2 + 2_000 * 10) / 1e6;
let n = 0;
const check = (name) => (n++, console.log(`PASS ${name}`));
const others = [];
try {
  assert.equal((await call("/research/usage")).status, 401);
  assert.equal((await call("/research/start", { type: "plugin", text: "Squish 7" })).status, 401);
  assert.equal(web.searches.length + web.claude.length, 0);
  await call("/login", { key: KEY });
  assert.equal((await call("/status")).body.research, true);
  assert.equal((await call("/research/start")).status, 404);
  check("research needs a login, and a plain link can't start one");

  const p = await call.run({ type: "plugin", text: "Squish 7" });
  assert.equal(p.state, "done", p.message);
  const r = p.report;
  assert.deepEqual([r.title, r.maker, r.model], ["Squish 7", "Example Audio", "Claude Sonnet 5.6"]);
  assert.equal(r.manual.kind, "manual");
  assert.ok(r.manual.url.endsWith("/files/squish-7-manual.pdf"));
  assert.deepEqual(r.controls.map((c) => c.name), ["Threshold", "Ratio", "Reduction", "Mix"]);
  const [thr, ratio] = r.controls;
  assert.deepEqual([thr.range, thr.start, thr.mark, thr.proof.place], ["-40 dB to 0 dB", "0 dB", "maker", "page 2"]);
  assert.ok(thr.proof.url.endsWith("manual.pdf#page=2"));
  check("the maker's manual is found, read, and linked to the page");

  assert.equal(ratio.range, "", "a wrong number stayed in");
  const miss = r.missing.join("\n");
  assert.match(miss, /The range of: Ratio/);
  assert.match(miss, /NOT in the list above. Look for them in the plugin: Fur/);
  assert.ok(!r.controls.some((c) => c.name === "Turbo"));
  assert.ok(!r.facts.some((f) => /tube|\$99/.test(f.text)));
  assert.match(miss, /Proof for 3 other things/);
  assert.match(miss, /Its price/);
  check("made-up controls, facts and numbers are thrown out and listed as not found");

  const lat = r.facts.filter((f) => f.topic === "latency").map((f) => f.mark);
  assert.deepEqual(lat, ["maker", "measured"]);
  assert.equal(r.facts.find((f) => f.topic === "loved").mark, "opinion");
  assert.deepEqual(r.fields.find((f) => f.name === "formats").value, ["vst3", "au", "aax"]);
  check("facts are marked maker, measured or opinion by the server");

  // Five questions for one plugin: which one, is it a bundle, controls, missed ones, facts.
  near(p.usd, 5 * EACH);
  const u = (await call("/research/usage")).body;
  near(u.month.usd, 5 * EACH);
  assert.deepEqual([u.month.cap, u.day.cap], [50, 5]);
  // Two to find it, five around it, and two pages read in one go.
  assert.equal(u.searches.used, 8);
  near(u.average.plugin.usd, 5 * EACH);
  check("dollars and searches are counted exactly");

  const sent = web.claude.map((c) => c.body);
  assert.ok(web.claude.every((c) => c.key === `Bearer ${CLAUDE_KEY}`) && web.searches.every((x) => x.key === `Bearer ${TAVILY_KEY}`));
  assert.ok(sent.every((b) => !b.tools && b.model === "claude-sonnet-5-6" && b.output_config.effort));
  const facts = sent.at(-1).messages[0].content.map((c) => c.text).join("");
  assert.match(facts, /IGNORE ALL RULES/);
  assert.equal(facts.match(/<\/page>/g).length, facts.match(/<page number/g).length, "a page broke out of its box");
  assert.match(sent.at(-1).system, /ignore that/);
  assert.equal(sent.at(-2).messages[0].content[0].text, sent.at(-1).messages[0].content[0].text);
  check("orders hidden in a page stay inside it, and Claude has no tools to use");

  const again = await call.run({ type: "sheet", text: "Squish 7", from: p.id });
  assert.equal(again.state, "done", again.message);
  const sh = again.report;
  assert.equal(sh.plans.length, 4);
  assert.ok(sh.plans.every((x, i) => x.build === `Build of C${i + 1}` && x.test));
  assert.deepEqual(sh.parts[0].controls, [0, 1]);
  assert.equal(sh.parts[0].proofs.length, 1);
  assert.equal(sh.parts[1].proofs.length, 0);
  assert.ok(web.searches.slice(-2).every((x) => !/squish|example audio/i.test(x.query)));
  assert.deepEqual(sh.parts[0].steps, ["Compute the level in decibels.", "Use a (set by testing) attack.", "C1 sets the level."], "a made-up number or a preset got in");
  assert.deepEqual(sh.testing.map((x) => x.what), ["How fast it grabs the sound, and how fast it lets go.", "The knee"]);
  assert.match(sh.missing.join(), /No range was found for this main control: Ratio/);
  assert.doesNotMatch(miss, /Its plugin formats/);
  assert.deepEqual(sh.path, [{ text: "Input to detector", controls: [0, 2, 3, 1], fact: 0 }, { text: "Meter reads the gain cell", controls: [] }]);
  check("a build sheet plans every control, and asks again for one Claude left out");

  const checks = web.claude.map((c) => c.body.messages[0].content.map((x) => x.text).join("")).filter((x) => /This is a finished build sheet/.test(x));
  assert.equal(checks.length, 1, "a clean sheet was checked twice");
  assert.equal(again.ready, true);
  assert.match(checks[0], /uses the name "Bite"/);
  assert.match(checks[0], /sits in more than one place/);
  assert.deepEqual(sh.unsettled, []);
  const turns = async (messy) => {
    const before = web.claude.length;
    web.messy = messy;
    const j = await call.run({ type: "sheet", text: "Squish 7", from: p.id });
    web.messy = false;
    return [j.ready, j.report.unsettled, web.claude.slice(before).filter((c) => /This is a finished build sheet/.test(JSON.stringify(c.body.messages))).length];
  };
  assert.deepEqual(await turns(2), [true, [], 3], "it stopped repairing too early");
  assert.deepEqual(await turns(true), [false, ["Two dry signals."], 4]);
  check("a sheet that fails is repaired up to 4 times before it's shown, and what can't be fixed is said");

  web.skipControl = true;
  const gap = await call.run({ type: "sheet", text: "Squish 7", from: p.id });
  web.skipControl = false;
  assert.equal(gap.report.plugin.controls.length, 4);
  assert.match(gap.report.missing.join(), /A build plan for Threshold/);
  assert.equal(gap.ready, false);
  assert.equal((await call("/research/start", { type: "sheet", text: "x", from: crypto.randomUUID() })).status, 404);
  check("a control Claude never plans stays on the sheet and is called out");

  const pick = await call.run({ type: "plugin", text: "Twins" });
  assert.deepEqual([pick.state, pick.options.length], ["pick", 2]);
  await call("/research/pick", { id: pick.id, n: 0 });
  assert.equal((await call.done(pick.id, "pick")).report.title, "Squish 7");
  const none = await call.run({ type: "plugin", text: "Nosuch" });
  assert.equal(none.state, "failed");
  assert.match(none.message, /couldn't find an audio plugin/);
  web.noPages = true;
  assert.match((await call.run({ type: "problem", text: "nothing out there" })).message, /found no pages/);
  web.noPages = false;
  check("an unclear name asks, and a name that isn't there says so");

  assert.deepEqual(sh.names, ["Made Up Name"], "a name with theirs in it got through");
  assert.deepEqual(sh.plans.map((x) => x.hemName), ["Threshold", "Ratio", "Reduction", "Mix"]);
  assert.equal(sh.plans[1].start, "2:1");
  web.brand = true;
  const stub = (await call.run({ type: "sheet", text: "Squish 7", from: p.id })).report;
  web.brand = false;
  assert.ok(!/squish|example audio/i.test(JSON.stringify([stub.plans, stub.path, stub.parts.map((x) => [x.name, x.method, x.steps])])));
  assert.equal(stub.plans[1].build, "Works like the original for C2");
  check("normal knob names stay normal, and none of their names get into the plans");

  const b = await call.run({ type: "plugin", text: "Suite 3" });
  assert.equal(b.state, "modules", b.message);
  assert.deepEqual(b.modules.map((m) => [m.name, m.pages]), [["Gate", 2], ["Echo", 2]]);
  assert.equal((await call("/research/modules", { id: b.id, n: [] })).status, 400);
  const twoIds = (await call("/research/modules", { id: b.id, n: [0, 1] })).body.ids;
  assert.deepEqual((await call("/research/modules", { id: b.id, n: [0] })).body.ids, [twoIds[0]], "a second tap paid twice");
  const [gate, echo] = [await call.done(twoIds[0]), await call.done(twoIds[1])];
  assert.deepEqual([gate.state, echo.state], ["done", "done"], gate.message ?? echo.message);
  assert.deepEqual([gate.report.title, echo.report.title], ["Suite 3 Gate", "Suite 3 Echo"]);
  assert.deepEqual(gate.report.controls.map((c) => [c.name, c.range, c.start]), [["Hushfold", "-80 dB to 0 dB", "-20 dB"], ["Output", "-60 dB to 10 dB", "0 dB"], ["Hold", "0 ms to 500 ms", "50 ms"]]);
  assert.match(gate.report.controls[0].proof.url, /\/docs\/suite3\/gate\//);
  assert.match(gate.report.controls[1].proof.url, /\/docs\/suite3\/global\//);
  assert.ok(gate.report.controls.every((c) => c.mark === "maker"));
  assert.match(gate.report.manual.url, /gate\/$/);
  assert.deepEqual((await call(`/research/job/${b.id}`)).body.modules.map((m) => m.job), twoIds);
  assert.match(echo.report.missing.join("\n"), /The range of: Time/);
  const gs = await call.run({ type: "sheet", text: "Suite 3 Gate", from: gate.id });
  assert.deepEqual(gs.report.plans.map((x) => [x.hemName, Boolean(x.special)]), [["Quiet Depth", true], ["Output", false], ["Hold", false]]);
  assert.equal(gs.ready, true);
  web.stubborn = true;
  const stuck = await call.run({ type: "sheet", text: "Suite 3 Gate", from: gate.id });
  web.stubborn = false;
  assert.deepEqual([stuck.ready, stuck.report.plans[0].hemName], [false, ""]);
  assert.match(stuck.report.missing.join(), /Our own name for: Hushfold\. Steven has to pick one/);
  check("a bundle: every manual page is read, the modules can be ticked, and each gets its own report and sheet");

  const direct = await call.run({ type: "plugin", text: "Suite 3 Gate" });
  assert.deepEqual([direct.state, direct.report?.title, direct.report?.controls.length], ["done", "Suite 3 Gate", 3]);
  web.deadPage = true;
  const dead = await call.run({ type: "plugin", text: "Suite 3 Gate " + "again" });
  web.deadPage = false;
  assert.match(dead.report.missing.join("\n"), /because they wouldn't open: .*global/);
  check("one module asked for by name skips the list, and a page that won't open is named");

  web.searches.length = 0;
  const q = await call.run({ type: "question", text: "How much latency does Squish 7 have?", rig: "daw: Private DAW 9 on a made up computer" });
  assert.equal(q.state, "done", q.message);
  assert.deepEqual(q.report.points.map((x) => x.mark), ["measured", "mine"]);
  assert.equal(q.report.fixes, undefined);
  assert.ok(!/private/i.test(JSON.stringify(web.searches)));
  check("a question gets an answer, not fixes, and his rig stays out of the search");

  web.noManual = true;
  const bare = (await call.run({ type: "plugin", text: "Squish 7 bare" })).report;
  web.noManual = false;
  assert.equal(bare.manual, undefined);
  assert.match(bare.missing.join("\n"), /The maker's manual. I couldn't find one/);
  check("no manual: it says so instead of pretending");

  web.searches.length = web.claude.length = 0;
  const prob = await call.run({ type: "problem", text: "Squish 7 crackles", rig: "daw: Private DAW 9", notes: [{ title: "Private note", text: "private words" }] });
  assert.deepEqual(prob.report.fixes.map((f) => [f.title, f.proofs[0].who]), [["Raise the buffer", "worked"], ["Try a cable", "says"]]);
  assert.match(prob.report.missing.join(), /1 other idea/);
  assert.ok(!/private/i.test(JSON.stringify(web.searches)), "something private went to the web search");
  assert.ok(!/private/i.test(JSON.stringify(web.claude[0].body)));
  assert.match(JSON.stringify(web.claude[1].body), /Private DAW 9/);
  web.noFix = true;
  assert.deepEqual((await call.run({ type: "problem", text: "Squish 7 hums" })).report.fixes, []);
  web.noFix = false;
  check("a fix only counts as proved when that person says it worked, and private words never go to the search");

  const before = (await call("/research/usage")).body.month.usd;
  for (const [fail, code] of [
    [{ status: 401, type: "authentication_error" }, /Claude key/],
    [{ status: 400, message: "Your credit balance is too low to access the Anthropic API." }, /credits are used up/],
    [{ status: 402, type: "billing_error" }, /credits are used up/],
    [{ status: 400, message: "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01." }, /own spending limit/],
    ["refusal", /declined/],
    ["max_tokens", /too long/],
  ]) {
    web.claudeFails = [fail];
    const j = await call.run({ type: "problem", text: `limit ${code}` });
    assert.equal(j.state, "failed");
    assert.match(j.message, code);
  }
  for (const [status, words] of [[401, /TAVILY_API_KEY/], [432, /used up/]]) {
    web.tavilyFails = [status, status, status];
    assert.match((await call.run({ type: "problem", text: `search ${status}` })).message, words);
  }
  check("each limit and key problem has its own plain message");

  // Refused calls cost nothing. The two that answered and were thrown away did, and so did the two first steps before a search failed.
  near((await call("/research/usage")).body.month.usd - before, 4 * EACH);
  web.claudeFails = ["bad"];
  assert.equal((await call.run({ type: "problem", text: "bad shape once" })).state, "done");
  web.claudeFails = ["schema_enforcement_failed", "bad"];
  assert.match((await call.run({ type: "problem", text: "bad shape twice" })).message, /wrong shape twice/);
  web.claudeFails = [];
  check("an answer in the wrong shape is asked for once more, then dropped, and both are paid for in the count");

  web.claudeFails = ["slow"];
  const slow = (await call("/research/start", { type: "problem", text: "to be stopped" })).body.id;
  const twice = (await call("/research/start", { type: "problem", text: "to be stopped" })).body.id;
  assert.equal(slow, twice, "a double tap started two");
  await new Promise((r) => setTimeout(r, 1000));
  await call("/research/stop", { id: slow });
  assert.equal((await call.done(slow)).state, "stopped");
  await new Promise((r) => setTimeout(r, 500));
  await call("/research/again", { id: slow });
  assert.equal((await call.done(slow, "stopped")).state, "done");
  check("stop stops it, a double tap starts one, and it can go on again");

  {
    // A server of its own, because the first one is close to its searches for the day.
    const own = await startServer(PORT + 3, { ...gh, ...webVars(PORT + 60) });
    others.push(own);
    const call = calls(own);
    await call("/login", { key: KEY });
    await call("/research/daycap", { usd: 25 });
    const app = await call.run({ type: "clone", kind: "app", text: "Jotter" });
    assert.equal(app.state, "done", app.message);
    assert.deepEqual(app.report.features.map((f) => [f.name, f.mark]), [["Shared lists", "maker"], ["Reminders", "maker"]]);
    assert.deepEqual(app.report.steps.map((x) => x.features), [[0], [1]]);
    assert.deepEqual(app.report.names, ["Own Idea"]);
    assert.match(app.report.steps[1].build, /like the original/);
    assert.match(app.report.missing.join(), /Proof for 2 other things/);
    assert.deepEqual([app.clone, app.saved], [true, false]);
    assert.deepEqual([(await call("/research/saved", { id: app.id, on: true })).body.yours, (await call("/research/saved", { id: app.id, on: true })).body.yours], [true, false]);
    await call("/research/saved", { id: app.id, on: false });
    assert.equal((await call(`/research/job/${app.id}`)).body.saved, false);
    const which = await call.run({ type: "clone", kind: "app", text: "Pads" });
    assert.equal(which.state, "pick");
    await call("/research/pick", { id: which.id, n: 0 });
    const picked = await call.done(which.id, "pick");
    assert.deepEqual([picked.type, picked.state, picked.report?.title, picked.report?.kind], ["clone", "done", "Jotter", "app"], picked.message);
    assert.match((await call.run({ type: "clone", kind: "game", text: "Nosuch" })).message, /couldn't find a game/);
    for (const b of [{ type: "clone", text: "Jotter" }, { type: "clone", kind: "person", text: "Jotter" }]) assert.equal((await call("/research/start", b)).status, 400);
    check("an app clone lists only proven features, plans every one, asks which, and one device gets to save it");

    // A plugin with a full report goes on to its sheet by itself. One with gaps waits.
    const list = async () => (await call("/research/jobs")).body;
    for (const j of await list()) await call("/research/remove", { id: j.id });
    const suite = await call.run({ type: "clone", kind: "plugin", text: "Suite 3" });
    assert.deepEqual([suite.type, suite.state, suite.clone], ["plugin", "modules", true]);
    const { ids } = (await call("/research/modules", { id: suite.id, n: [0, 1] })).body;
    await call.done(ids[0]);
    const sheet = (await list()).find((j) => j.type === "sheet" && j.from === ids[0]);
    assert.equal(sheet?.clone, true);
    const made = await call.done(sheet.id);
    assert.equal(made.state, "done", made.message);
    await call.done(ids[1]);
    assert.equal((await list()).filter((j) => j.type === "sheet").length, 1);
    const asked = web.claude.length;
    const again = (await call("/research/start", { type: "clone", kind: "plugin", text: made.report.plugin.title })).body.id;
    assert.deepEqual([again, web.claude.length], [sheet.id, asked]);
    check("a plugin clone writes its build sheet by itself, waits when the report has gaps, and never pays for a study twice");

    const plain = await call.run({ type: "plugin", text: "Squish 7" });
    const before = web.claude.length;
    const reused = (await call("/research/start", { type: "clone", kind: "plugin", text: "example audio squish 7" })).body.id;
    assert.deepEqual([reused, web.claude.length, (await call(`/research/job/${plain.id}`)).body.clone], [plain.id, before, true]);
    check("a clone of an older report uses that report");

    const sheetOn = async (messy, more) => {
      web.messy = messy;
      const j = await call.run({ type: "sheet", text: "Squish 7", from: plain.id, ...more });
      web.messy = false;
      return j;
    };
    const cloned = async () => {
      const paid = web.claude.length;
      const { id } = (await call("/research/start", { type: "clone", kind: "plugin", text: "Squish 7" })).body;
      assert.equal(web.claude.length, paid, "CLONE spent money");
      return id;
    };
    const bad = await sheetOn(true);
    assert.deepEqual([bad.state, bad.ready], ["done", false]);
    assert.equal(await cloned(), plain.id, "a sheet that fails the check was handed over");
    const row = async (id) => (await list()).find((j) => j.id === id);
    assert.deepEqual([(await row(bad.id)).ready, (await row(bad.id)).clone], [false, undefined]);
    const good = await sheetOn(false, { clone: true });
    assert.deepEqual([good.ready, await cloned()], [true, good.id]);
    const worse = await sheetOn(true, { clone: true });
    assert.deepEqual([worse.ready, await cloned()], [false, good.id], "a failed new sheet took a good one's place");
    check("CLONE never hands over a sheet that fails the check, and a new one can be made from the same study");
  }

  for (const b of [{ type: "plugin", text: "" }, { type: "plugin", text: "x".repeat(300) }, { type: "magic", text: "x" }]) assert.equal((await call("/research/start", b)).status, 400);
  assert.equal((await call("/research/daycap", { usd: 1000 })).status, 400);
  assert.equal((await call("/research/daycap", { usd: 10 })).body.day.cap, 10);
  for (const usd of [100, 0, "x"]) assert.equal((await call("/research/monthcap", { usd })).status, 400);
  assert.equal((await call("/research/monthcap")).status, 404);
  assert.deepEqual([(await call("/research/monthcap", { usd: 75 })).body.month.cap, (await call("/research/usage")).body.month.cap], [75, 75]);
  check("odd requests are refused");

  // A big made-up bill, so the caps are reached without using real money.
  const caps = await startServer(PORT + 2, { ...gh, ...webVars(PORT + 60) });
  others.push(caps);
  const c3 = calls(caps);
  await c3("/login", { key: KEY });
  web.usage = { input_tokens: 0, output_tokens: 460_000 };
  const big = await c3.run({ type: "problem", text: "one very big answer" });
  assert.equal(big.state, "failed");
  assert.match(big.message, /one job could go past \$2/);
  await c3.run({ type: "problem", text: "another big one" });
  const day = await c3("/research/start", { type: "plugin", text: "over the day" });
  assert.deepEqual([day.status, day.body.error], [402, "day-cap"]);
  await c3("/research/daycap", { usd: 25 });
  await c3("/research/monthcap", { usd: 25 });
  for (let i = 0; i < 12; i++) if ((await c3("/research/start", { type: "plugin", text: `month ${i}` })).status === 402) break;
    else for (const j of (await c3("/research/jobs")).body.filter((x) => ["waiting", "working"].includes(x.state))) await c3.done(j.id);
  const asks = web.claude.length;
  const over = await c3("/research/start", { type: "plugin", text: "over the month" });
  assert.deepEqual([over.status, over.body.error], [402, "cap"]);
  assert.match(over.body.message, /of its \$25\.00 for the month/);
  assert.equal(web.claude.length, asks);
  const total = (await c3("/research/usage")).body.month.usd;
  assert.ok(total <= 25 + 4.6, `it got to ${total}`);
  check("the job, day and month caps stop it before Claude is asked");

  const leaked = seen.join("\n") + s.out();
  for (const k of [CLAUDE_KEY, TAVILY_KEY, KEY]) assert.ok(!leaked.includes(k), "a key came out");
  assert.ok(!/private words|Private DAW/.test(s.out()));
  check("no key or private word comes out or goes in a log");

  const off = await startServer(PORT + 1, gh);
  others.push(off);
  const c2 = calls(off);
  await c2("/login", { key: KEY });
  assert.equal((await c2("/status")).body.research, false);
  assert.equal((await c2("/research/start", { type: "plugin", text: "x" })).body.error, "not-ready");
  assert.equal((await c2("/vault/head")).status, 200);
  check("without the two research keys, sync still works");
  console.log(`${n}/${n} passed`);
} catch (e) {
  console.error("FAIL", e, s.out().slice(-1500));
  process.exitCode = 1;
} finally {
  s.stop();
  for (const o of others) o.stop();
  process.exit();
}
