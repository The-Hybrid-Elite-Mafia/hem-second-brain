// HEM Research on a phone and a PC, in a real browser, with stand-ins for Claude, the web search and the maker's site.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { KEY, startGitHub, startServer } from "../sync/server.mjs";
import { startWeb, webVars } from "../sync/web.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const PORT = Number(process.env.PORT ?? 8871);
const OUT = new URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const web = await startWeb(PORT + 40);
await startGitHub(PORT + 41);
const gh = { GITHUB_API: `http://127.0.0.1:${PORT + 41}` };
const [s, off] = await Promise.all([startServer(PORT, { ...gh, ...webVars(PORT + 40) }), startServer(PORT + 1, gh)]);
const browser = await chromium.launch();
let n = 0;
const check = (name) => (n++, console.log(`PASS ${name}`));
const problems = [];
const open = async (server, opts, at = "#home") => {
  const ctx = await browser.newContext(opts);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.url.slice(0, -1) });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => !r.url().startsWith(server.url) && !/^(data|blob):/.test(r.url()) && problems.push(`outside request: ${r.url()}`));
  await page.goto(server.url + at);
  await page.locator("[data-save]").waitFor({ state: "attached" });
  return page;
};
const login = (page) => page.evaluate((key) => fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) }).then((r) => r.status), KEY);
const small = (page) =>
  page.evaluate(() => [...document.querySelectorAll("main button, main a, nav button")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest("article") && !e.classList.contains("cm-link") && (r.height < 47.5 || r.width < 40); }).map((e) => e.textContent || e.getAttribute("aria-label")));
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll("main div")].some((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollWidth > e.clientWidth + 1));
const PHONE = { viewport: { width: 384, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const btn = (page, name) => page.getByRole("button", { name });

try {
  const a = await open(off, PHONE);
  await btn(a, "Ask HEM Research").tap();
  await a.getByText("Log in under Settings first.").waitFor();
  await login(a);
  await a.reload();
  await a.getByText("It needs its two keys in Cloudflare").waitFor();
  await a.getByRole("textbox", { name: "Plugin name" }).fill("Squish 7");
  assert.ok(await btn(a, "Research this plugin").isDisabled());
  await a.context().close();
  check("phone: without a login or the keys it says so, and nothing can be sent");

  const p = await open(s, PHONE);
  await login(p);
  await btn(p, "Ask HEM Research").tap();
  const box = p.getByRole("textbox", { name: "Plugin name" });
  await box.waitFor();
  assert.ok(await box.evaluate((e) => e === document.activeElement), "the box isn't ready to type in");
  await p.getByText("$0.00 of $50.00 used this month").waitFor();
  await p.getByText("Uses Claude Sonnet 5.6.").waitFor();
  assert.deepEqual(await small(p), []);
  await p.screenshot({ path: `${OUT}research-ask-phone.png` });
  await box.fill("Squish 7");
  await btn(p, "Research this plugin").tap();
  await p.locator('[data-job="done"]').waitFor({ timeout: 30_000 });
  await p.getByRole("heading", { name: "Every control (4)" }).waitFor();
  await p.screenshot({ path: `${OUT}research-report-phone.png` });
  assert.equal(await sideways(p), false);
  assert.deepEqual(await small(p), []);
  check("phone: a plugin name goes in and a report comes out");

  await btn(p, "Copy the whole report").tap();
  await btn(p, "Copied").waitFor();
  const report = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(report, /^# Squish 7\n/);
  assert.match(report, /\*\*Threshold\*\* \(knob\)\. Sets the level where compression starts\. Range: -40 dB to 0 dB\. Default: 0 dB\. \*From the maker\* \[\^\d+\]/);
  assert.match(report, /squish-7-manual\.pdf#page=2/);
  check("phone: one tap copies the whole report, with a link to the manual's page");

  await btn(p, "Save as plugin note").tap();
  await p.getByRole("checkbox", { name: /Category/ }).waitFor();
  await p.screenshot({ path: `${OUT}research-save-phone.png` });
  await btn(p, "Save note").tap();
  await p.waitForFunction(() => decodeURIComponent(location.hash) === "#/Plugins/Example Audio/Squish 7.md");
  await p.goBack();
  check("phone: the report is checked, then saved as a plugin note");

  await btn(p, "MAKE MY BUILD SHEET").tap();
  await btn(p, "Make it anyway").tap();
  await btn(p, "Copy the whole sheet").waitFor({ timeout: 30_000 });
  await p.screenshot({ path: `${OUT}research-sheet-phone.png` });
  await btn(p, "Copy the whole sheet").tap();
  await btn(p, "Copied").waitFor();
  const sheet = await p.evaluate(() => navigator.clipboard.readText());
  assert.equal(sheet.match(/^- \[ \] \*\*C\d+\*\*/gm).length, 4);
  assert.match(sheet, /## ASSUMED: every guess in one list/);
  assert.match(sheet, /No presets\./);
  assert.doesNotMatch(sheet, /NOT READY TO BUILD/);
  assert.match(sheet, /Place: step 1 of the signal path/);
  assert.match(sheet, /## SET BY TESTING/);
  await btn(p, "Save with the plugin note").tap();
  await p.waitForFunction(() => decodeURIComponent(location.hash).endsWith("Squish 7 - HEM build sheet.md"));
  await p.goto(`${s.url}#/Plugins/Example Audio/Squish 7.md`);
  await p.getByText("Squish 7 - HEM build sheet").first().waitFor();
  check("phone: MAKE MY BUILD SHEET gives a sheet with every control, copies whole, and saves beside the plugin note");

  await p.goto(`${s.url}#research`);
  await btn(p, "A problem").tap();
  const wrong = p.getByRole("textbox", { name: "What's wrong" });
  await wrong.fill("Squish 7 crackles");
  await btn(p, "Show what will be sent").tap();
  await p.getByRole("heading", { name: "My Rig, to Claude only" }).waitFor();
  await btn(p, "Close").tap();
  const sw = p.getByRole("switch");
  await sw.tap();
  assert.equal(await sw.getAttribute("aria-checked"), "false");
  await btn(p, "Find a fix").tap();
  await p.getByText("1 fix below worked for someone who said so.").waitFor({ timeout: 30_000 });
  await p.screenshot({ path: `${OUT}research-problem-phone.png` });
  await btn(p, "Save as problem note").tap();
  await p.waitForFunction(() => /^#\/Problems\//.test(decodeURIComponent(location.hash)));
  check("phone: a problem finds a fix, says who it worked for, and saves");

  await p.goto(`${s.url}#research`);
  await btn(p, "A plugin").tap();
  await p.getByRole("textbox", { name: "Plugin name" }).fill("Twins");
  await btn(p, "Research this plugin").tap();
  await p.getByRole("heading", { name: "Which one do you mean?" }).waitFor({ timeout: 30_000 });
  await btn(p, /Squish 7, Example Audio/).tap();
  await p.locator('[data-job="done"]').waitFor({ timeout: 30_000 });
  check("phone: an unclear name asks which one");

  await p.goto(`${s.url}#research`);
  await btn(p, "A question").tap();
  await p.getByRole("textbox", { name: "Your question" }).fill("How much latency does Squish 7 have?");
  await p.screenshot({ path: `${OUT}research-question-phone.png` });
  assert.deepEqual(await small(p), []);
  await btn(p, "Get an answer").tap();
  await p.getByText("About 70 samples at 48 kHz.").first().waitFor({ timeout: 30_000 });
  assert.equal(await p.getByText(/^Fixes$/).count(), 0);
  await p.screenshot({ path: `${OUT}research-answer-phone.png` });
  await btn(p, "Save as a note").tap();
  await p.waitForFunction(() => /^#\/Research\/How much latency/.test(decodeURIComponent(location.hash)));
  check("phone: a question gets a plain answer and saves as a note");

  await p.goto(`${s.url}#research`);
  await btn(p, "A plugin").tap();
  await p.getByRole("textbox", { name: "Plugin name" }).fill("Suite 3");
  await btn(p, "Research this plugin").tap();
  await p.getByRole("heading", { name: "This is a bundle with 2 modules" }).waitFor({ timeout: 8_000 });
  const bundle = p.url();
  assert.ok(await btn(p, "Tick a module first").isDisabled());
  await btn(p, "Tick all 2").tap();
  await p.screenshot({ path: `${OUT}research-modules-phone.png` });
  assert.deepEqual(await small(p), []);
  assert.equal(await sideways(p), false);
  await btn(p, "Research these 2 modules").tap();
  await btn(p, /Echo.*Ready/).waitFor({ timeout: 40_000 });
  await btn(p, /Echo.*Ready/).tap();
  await p.getByText(/Too thin to build from yet/).waitFor();
  await btn(p, "MAKE MY BUILD SHEET").tap();
  await p.getByText(/has to be set by testing/).waitFor();
  await p.screenshot({ path: `${OUT}research-thin-phone.png` });
  await btn(p, "Cancel").tap();
  await p.goto(bundle);
  await btn(p, /Gate.*Ready/).tap();
  await p.getByRole("heading", { name: "Every control (3)" }).waitFor();
  await btn(p, "MAKE MY BUILD SHEET").tap();
  await btn(p, "Copy the whole sheet").waitFor({ timeout: 30_000 });
  check("phone: a bundle shows its modules to tick, each has its own report and sheet, and a thin one warns first");

  const FOLDER = "Hybrid's Private Folder";
  await p.goto(`${s.url}#home`);
  await btn(p, "CLONE").tap();
  assert.ok(await btn(p, "Pick what it is first").isDisabled());
  await btn(p, "App").tap();
  await p.getByRole("textbox", { name: "What to copy the job of" }).fill("Jotter");
  await p.getByText(/One should cost about \$0\.20 to \$0\.80/).waitFor();
  assert.deepEqual(await small(p), []);
  assert.equal(await sideways(p), false);
  await p.screenshot({ path: `${OUT}clone-ask-phone.png` });
  await btn(p, "Clone this app").tap();
  await btn(p, "Open my private note").waitFor({ timeout: 30_000 });
  await p.getByRole("heading", { name: "Every feature (2)" }).waitFor();
  assert.equal(await sideways(p), false);
  await p.screenshot({ path: `${OUT}clone-sheet-phone.png` });
  await btn(p, "Open my private note").tap();
  await p.waitForFunction((f) => decodeURIComponent(location.hash) === `#/${f}/Jotter - HEM build sheet.md`, FOLDER);
  await p.reload();
  await p.getByText("not built yet").waitFor();
  await btn(p, "Notes and folders").tap();
  await btn(p, `Menu for ${FOLDER}`).waitFor();
  await p.screenshot({ path: `${OUT}clone-folder-phone.png` });
  await btn(p, `Menu for ${FOLDER}`).tap();
  await btn(p, "New note here").waitFor();
  assert.equal(await btn(p, "Rename").count() + (await btn(p, "Delete").count()), 0);
  await btn(p, "Close").tap();
  check("phone: CLONE studies an app, writes the sheet and puts it in the private folder by itself, and that folder can't be renamed or deleted");

  // The app is closed while the module and its sheet are made. The next time it opens, both are put away.
  await p.goto(`${s.url}#research`);
  await p.getByRole("group", { name: "What to research" }).getByRole("button", { name: "Clone" }).tap();
  await p.getByRole("group", { name: "What to clone" }).getByRole("button", { name: "Plugin" }).tap();
  await p.getByRole("textbox", { name: "What to copy the job of" }).fill("Suite 3 Gate");
  await btn(p, "Clone this plugin").tap();
  await p.waitForFunction(() => /^#research\/./.test(location.hash));
  await p.goto("about:blank");
  await new Promise((r) => setTimeout(r, 9000));
  await p.goto(`${s.url}#home`);
  await btn(p, /Suite 3 Gate - HEM build sheet.*Private Folder/).waitFor({ timeout: 20_000 });
  await btn(p, /Suite 3 Gate - study.*Private Folder/).waitFor();
  assert.equal(await btn(p, /Suite 3 Gate - (study|HEM)/).count(), 2);
  check("phone: a plugin clone finishes with the app closed, and its study and sheet are both in the private folder, once");

  // An old sheet that fails the check is already in the folder. CLONE says so, and a new one takes its place.
  const send = (path, body) => p.evaluate(([u, b]) => fetch(`/api/research${u}`, b ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}).then((r) => r.json()), [path, body]);
  const run = async (ask) => {
    const { id } = await send("/start", ask);
    for (let i = 0; i < 100; i++) {
      if ((await send(`/job/${id}`)).state === "done") return id;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("the job never ended");
  };
  const study = await run({ type: "plugin", text: "Squish 7" });
  web.messy = true;
  const bad = await run({ type: "sheet", text: "Squish 7", from: study, clone: true });
  web.messy = false;
  const cloneIt = async () => {
    await p.goto(`${s.url}#home`);
    await btn(p, "CLONE").tap();
    await p.getByRole("group", { name: "What to clone" }).getByRole("button", { name: "Plugin" }).tap();
    await p.getByRole("textbox", { name: "What to copy the job of" }).fill("Squish 7");
    await btn(p, "Clone this plugin").tap();
  };
  await cloneIt();
  await p.waitForFunction((id) => location.hash === `#research/${id}`, study);
  await p.getByRole("alert").filter({ hasText: "fails the check, so it's not ready to build from" }).waitFor();
  assert.equal(await btn(p, "OPEN MY BUILD SHEET").count(), 0);
  await btn(p, "MAKE A NEW BUILD SHEET").waitFor();
  await p.getByText(/Cost: about \$\d\.\d\d, your average so far\..*research you already paid for, and stops at \$2\.00/).waitFor();
  assert.deepEqual(await small(p), []);
  assert.equal(await sideways(p), false);
  await p.screenshot({ path: `${OUT}clone-bad-phone.png` });
  await btn(p, "OPEN THE OLD BUILD SHEET").tap();
  await p.waitForFunction((id) => location.hash === `#research/${id}`, bad);
  await p.getByRole("alert").filter({ hasText: /Not ready to build\. This sheet fails the check in \d+ places?\./ }).waitFor();
  assert.equal(await sideways(p), false);
  await p.screenshot({ path: `${OUT}clone-bad-sheet-phone.png` });
  // The plain one from before is beside the plugin note, so this one gets a number.
  const NOTE = `#/${FOLDER}/Squish 7 - HEM build sheet 2.md`;
  await btn(p, "Save in my private folder").tap();
  await p.waitForFunction((h) => decodeURIComponent(location.hash) === h, NOTE);
  await p.getByText("NOT READY TO BUILD").first().waitFor();
  await p.goto(`${s.url}#research/${bad}`);
  await btn(p, "MAKE A NEW BUILD SHEET").tap();
  await btn(p, "Make it anyway").tap();
  await p.waitForFunction((id) => location.hash !== `#research/${id}`, bad);
  await btn(p, "Open my private note").waitFor({ timeout: 30_000 });
  assert.equal(await p.getByText("Not ready to build.").count(), 0);
  await btn(p, "Open my private note").tap();
  await p.waitForFunction((h) => decodeURIComponent(location.hash) === h, NOTE);
  assert.equal(await p.getByText("NOT READY TO BUILD").count(), 0);
  await p.goto(`${s.url}#home`);
  await btn(p, /Squish 7 - HEM build sheet.*Private Folder/).waitFor();
  assert.equal(await btn(p, /Squish 7 - HEM build sheet.*Private Folder/).count(), 1);
  const copies = await p.evaluate(() => new Promise((yes) => { indexedDB.databases().then(async (l) => { const all = []; for (const { name } of l) await new Promise((k) => { const o = indexedDB.open(name); o.onsuccess = () => { const d = o.result; if (!d.objectStoreNames.contains("snapshots")) return k(d.close()); const g = d.transaction("snapshots").objectStore("snapshots").getAll(); g.onsuccess = () => { all.push(...g.result); d.close(); k(); }; }; }); yes(all); }); }));
  assert.ok(copies.some((x) => x.path === NOTE.slice(2) && x.text.includes("NOT READY TO BUILD")), "the old sheet isn't among the older versions");
  await p.goto(`${s.url}#research/${bad}`);
  await btn(p, "OPEN THE NEW BUILD SHEET").waitFor();
  assert.equal(await btn(p, /private/).count(), 0);
  await cloneIt();
  await btn(p, "Open my private note").waitFor();
  await btn(p, "MAKE A NEW BUILD SHEET").waitFor();
  check("phone: CLONE says when the old sheet fails, shows the cost of a new one, and the new one takes its place in the private folder");

  web.claudeFails = ["slow"];
  await p.goto(`${s.url}#research`);
  await btn(p, "A plugin").tap();
  await p.getByRole("textbox", { name: "Plugin name" }).fill("Squish 7 slow");
  await btn(p, "Research this plugin").tap();
  await btn(p, "Stop").waitFor();
  // The app goes away while it works.
  const at = p.url();
  await p.goto("about:blank");
  await new Promise((r) => setTimeout(r, 5000));
  await p.goto(at);
  await p.locator('[data-job="done"]').waitFor({ timeout: 30_000 });
  check("phone: the work goes on with the app closed, and the report waits");

  web.claudeFails = [{ status: 400, message: "Your credit balance is too low to access the Anthropic API." }];
  await p.goto(`${s.url}#research`);
  await p.getByRole("textbox", { name: "Plugin name" }).fill("Squish 7 broke");
  await btn(p, "Research this plugin").tap();
  await p.getByRole("alert").filter({ hasText: "Your Claude credits are used up until your plan renews. Nothing was bought." }).waitFor({ timeout: 30_000 });
  await btn(p, "Try again from this step").tap();
  await p.locator('[data-job="done"]').waitFor({ timeout: 30_000 });
  check("phone: out of credits says so, and it can go on later");

  // 200% text.
  for (const h of ["#research", at.slice(at.indexOf("#"))]) {
    await p.goto(s.url + h);
    await p.locator("main h1").first().waitFor();
    await p.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await p.waitForTimeout(300);
    assert.equal(await sideways(p), false, h);
  }
  await p.screenshot({ path: `${OUT}research-200-phone.png` });
  await p.context().close();
  check("phone: at 200% text nothing runs off the side");

  const c = await open(s, { viewport: { width: 1440, height: 860 } });
  await login(c);
  await c.reload();
  const side = c.getByRole("complementary", { name: "Links and outline" });
  await side.getByRole("button", { name: "Ask", exact: true }).click();
  await side.getByRole("textbox", { name: "Plugin name" }).waitFor();
  await side.getByRole("button", { name: /Squish 7 slow/ }).click();
  await btn(c, "Copy the whole report").waitFor();
  await c.screenshot({ path: `${OUT}research-pc.png` });
  await side.getByRole("textbox", { name: "Plugin name" }).fill("Squish 7");
  const was = c.url();
  await c.keyboard.press("Enter");
  await c.waitForFunction((u) => location.href !== u, was);
  await btn(c, "Copy the whole report").waitFor({ timeout: 30_000 });
  await c.goto(`${s.url}#settings`);
  const part = c.getByRole("region", { name: "HEM Research" });
  await part.getByRole("button", { name: "$10" }).click();
  await part.getByText(/of \$10\.00/).waitFor();
  const month = part.getByRole("group", { name: "Stop for the month at" });
  assert.deepEqual(await month.getByRole("button").allInnerTexts(), ["$25", "$50", "$75"]);
  assert.equal(await month.getByRole("button", { name: "$50" }).getAttribute("aria-pressed"), "true");
  await month.getByRole("button", { name: "$75" }).click();
  await part.getByText(/of \$75\.00 used this month/).waitFor();
  await c.reload();
  await part.getByText(/of \$75\.00 used this month/).waitFor();
  assert.equal(await month.getByRole("button", { name: "$75" }).getAttribute("aria-pressed"), "true");
  await part.scrollIntoViewIfNeeded();
  await part.screenshot({ path: `${OUT}research-settings-pc.png` });
  check("PC: the right panel asks, lists and opens, by mouse and by keyboard, and Settings changes the monthly and daily stops");

  await c.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise((r) => (navigator.serviceWorker.controller ? r() : navigator.serviceWorker.addEventListener("controllerchange", r)))));
  const [list] = await Promise.all([c.context().waitForEvent("page"), c.getByRole("link", { name: /Licences/ }).click()]);
  await list.waitForLoadState();
  assert.match(await list.locator("body").innerText(), /MIT/);
  assert.equal(await list.locator("#root").count(), 0);
  check("PC: the Licences link opens the list");

  assert.deepEqual(problems, []);
  check("no page errors, and the app itself talks to nobody but its own server");
  console.log(`${n}/${n} passed`);
} catch (e) {
  console.error("FAIL", e, problems);
  const pages = browser.contexts().flatMap((x) => x.pages());
  if (pages[0]) await pages.at(-1).screenshot({ path: `${OUT}research-fail.png` });
  process.exitCode = 1;
} finally {
  await browser.close();
  s.stop();
  off.stop();
  process.exit();
}
