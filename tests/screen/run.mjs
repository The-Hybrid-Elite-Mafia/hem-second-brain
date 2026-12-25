// Drives the built app in a real browser at phone and PC sizes. Needs `npx wrangler dev --port 8788` running (or set URL).
// The phone keyboard is simulated through Chrome's own text-input commands. It is NOT a Samsung keyboard.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const URL_ = process.env.URL ?? "http://localhost:8788/";
const OUT = new URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const PHONE = {
  viewport: { width: 384, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
};
const PC = { viewport: { width: 1440, height: 860 } };
const browser = await chromium.launch();
const tests = [];
const test = (name, opts, run) => tests.push({ name, opts, run });

async function session(opts) {
  const { classic, raw, at = "#/Inbox/Keyboard%20test.md", ...rest } = opts;
  const ctx = await browser.newContext(rest);
  if (classic) await ctx.addInitScript(() => delete window.EditContext);
  const problems = [];
  ctx.on("page", (p) => {
    p.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text().slice(0, 300)}`));
    p.on("request", (r) => !r.url().startsWith(URL_) && !/^(data|blob):/.test(r.url()) && problems.push(`outside request: ${r.url()}`));
  });
  const page = await ctx.newPage();
  await page.goto(URL_ + at);
  if (!raw) await page.locator("[data-save]").waitFor({ state: "attached" });
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, problems, ...helpers(page, cdp) };
}

function helpers(page, cdp) {
  const h = {
    /** What is really stored on the device, not what the screen shows. */
    stored: (path = "Inbox/Keyboard test.md") =>
      page.evaluate((p) => new Promise((ok, no) => {
        const r = indexedDB.open("hem-second-brain");
        r.onerror = () => no(r.error);
        r.onsuccess = () => {
          const g = r.result.transaction("files").objectStore("files").get(p);
          g.onsuccess = () => (r.result.close(), ok(g.result?.text ?? null));
        };
      }), path),
    body: async (path) => (await h.stored(path)).replace(/^---\n[\s\S]*?\n---\n/, ""),
    saved: () => page.locator('[data-save="saved"]').waitFor({ state: "attached" }),
    tapEnd: async () => {
      await page.locator(".cm-line").last().tap();
      await page.waitForFunction(() => document.querySelector(".cm-editor").classList.contains("cm-focused"));
    },
    /** One word built letter by letter as an underlined word, then finished: how phone keyboards type. */
    compose: async (word, finish = word) => {
      for (let i = 1; i <= word.length; i++) {
        await cdp.send("Input.imeSetComposition", { text: word.slice(0, i), selectionStart: i, selectionEnd: i });
        await page.waitForTimeout(4);
      }
      await cdp.send("Input.insertText", { text: finish });
      await page.waitForTimeout(4);
    },
    phrase: async (text) => {
      for (const w of text.split(/(?<= )/)) {
        await h.compose(w.trimEnd());
        if (w.endsWith(" ")) await cdp.send("Input.insertText", { text: " " });
      }
    },
    /** A key press at a human speed. */
    key: async (name) => {
      await page.keyboard.press(name);
      await page.waitForTimeout(60);
    },
    tool: (name) => page.getByRole("toolbar").getByRole("button", { name, exact: true }).tap(),
    screenText: () => page.locator(".cm-content").innerText(),
  };
  return h;
}
const INTRO = "\n# Keyboard test\n\nType under this line. The list of things to try is in Settings, under Help.\n\n";
const near = (page) => page.evaluate(() => {
  const s = getSelection();
  const box = document.querySelector("[data-scroller]").getBoundingClientRect();
  const r = s.rangeCount && s.getRangeAt(0).getClientRects()[0];
  const line = r || (s.focusNode?.nodeType === 1 ? s.focusNode : s.focusNode?.parentElement)?.getBoundingClientRect();
  return { top: line.top, bottom: line.bottom, boxTop: box.top, boxBottom: box.bottom };
});

for (const classic of [false, true]) {
  const how = classic ? "older typing system" : "Android typing system";
  test(`words, autocorrect, swipe, backspace (${how})`, { ...PHONE, classic }, async (s) => {
    await s.tapEnd();
    await s.phrase("The snare hits hard");
    await s.key("Enter");
    await s.compose("teh", "the"); // autocorrect swaps the word as it finishes
    await s.cdp.send("Input.insertText", { text: " " });
    for (const w of ["bass ", "sits ", "under ", "it"]) await s.cdp.send("Input.insertText", { text: w }); // swipe: whole words at once
    for (let i = 0; i < 6; i++) await s.key("Backspace");
    await s.saved();
    assert.equal(await s.body(), `${INTRO}The snare hits hard\nthe bass sits un`);
    // middle of a word
    for (let i = 0; i < 6; i++) await s.page.keyboard.press("ArrowLeft");
    await s.key("Backspace");
    await s.compose("zz");
    await s.saved();
    assert.equal(await s.body(), `${INTRO}The snare hits hard\nthe bass zzits un`);
    assert.match(await s.screenText(), /the bass zzits un/);
  });
  test(`[[ and pick a note (${how})`, { ...PHONE, classic }, async (s) => {
    await s.tapEnd();
    await s.phrase("See ");
    await s.cdp.send("Input.insertText", { text: "[" });
    await s.cdp.send("Input.insertText", { text: "[" });
    const list = s.page.locator(".cm-tooltip-autocomplete li");
    await list.first().waitFor();
    assert.equal(await list.count(), 7);
    await s.page.waitForTimeout(150);
    if (!classic) await s.page.screenshot({ path: `${OUT}phone-suggest.png` });
    // still building the word when the note is tapped
    await s.cdp.send("Input.imeSetComposition", { text: "crack", selectionStart: 5, selectionEnd: 5 });
    await s.page.waitForFunction(() => document.querySelectorAll(".cm-tooltip-autocomplete li").length === 1);
    await list.first().tap();
    await s.cdp.send("Input.insertText", { text: " " });
    await s.phrase("first");
    await s.saved();
    assert.equal(await s.body(), `${INTRO}See [[Crackles or dropouts]] first`);
  });
  test(`bold and list, then type in the middle (${how})`, { ...PHONE, classic }, async (s) => {
    await s.tapEnd();
    await s.phrase("make it ");
    await s.tool("Bold");
    await s.phrase("very loud");
    await s.tool("Bold");
    await s.phrase(" now");
    await s.key("Enter");
    await s.tool("List");
    await s.phrase("kick");
    await s.key("Enter");
    await s.phrase("snare");
    await s.key("Enter");
    await s.key("Enter");
    await s.phrase("done");
    await s.saved();
    assert.equal(await s.body(), `${INTRO}make it **very loud** now\n- kick\n- snare\ndone`);
    assert.ok(!(await s.screenText()).includes("**very"), "marks hidden away from the cursor");
    for (const [sel, word] of [[".cm-strong", "very loud"], [".cm-line", "kick"]]) {
      const box = await s.page.locator(sel, { hasText: word }).evaluate((el, word) => {
        const w = document.createTreeWalker(el, 4);
        for (let n; (n = w.nextNode()); ) {
          const i = n.data.indexOf(word);
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i + 2);
          r.setEnd(n, i + 3);
          const b = r.getBoundingClientRect();
          return { x: b.left + 0.5, y: b.top + b.height / 2 };
        }
      }, word);
      await s.page.touchscreen.tap(box.x, box.y);
      await s.page.waitForTimeout(80);
      await s.compose("XY");
    }
    await s.saved();
    const text = await s.body();
    const seen = text.replace(INTRO, "");
    assert.equal(text.match(/XY/g).length, 2);
    assert.equal(seen.replaceAll("XY", ""), "make it **very loud** now\n- kick\n- snare\ndone");
    assert.match(seen, /\*\*v\w*XY\w* loud\*\*/);
    assert.match(seen, /- k\w*XY\w*/);
  });
}

test("a toolbar button and Enter while a word is still being built", PHONE, async (s) => {
  const building = (t) => s.cdp.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length });
  await s.tapEnd();
  await building("kick");
  await s.tool("List");
  await s.cdp.send("Input.insertText", { text: " drum" });
  await building(" loud");
  // Phone keyboards finish the word and send Enter back to back.
  await s.cdp.send("Input.insertText", { text: " loud" });
  await s.key("Enter");
  await s.phrase("snare");
  await s.saved();
  assert.equal(await s.body(), `${INTRO}- kick drum loud\n- snare`);
});

test("fast typing in a 5,000-word note", PHONE, async (s) => {
  await s.tapEnd();
  const para = "Made up words about **levels** and `buses` with a #tag here. ".repeat(10);
  await s.cdp.send("Input.insertText", { text: Array(46).fill(para).join("\n\n") });
  await s.page.waitForTimeout(500);
  const times = [];
  for (const c of "typing quickly at the end of a long note") {
    const t = await s.page.evaluate(() => (window.__t = new Promise((r) => {
      let start;
      const el = document.querySelector(".cm-content");
      const ctx = el.editContext ?? el;
      ctx.addEventListener(el.editContext ? "textupdate" : "beforeinput", () => (start = performance.now(), requestAnimationFrame(() => setTimeout(() => r(performance.now() - start)))), { once: true, capture: true });
    }), 0));
    void t;
    await s.cdp.send("Input.insertText", { text: c });
    times.push(await s.page.evaluate(() => window.__t));
  }
  times.sort((a, b) => a - b);
  const worst = times.at(-1);
  console.log(`   key to screen, this computer: middle ${times[20].toFixed(1)} ms, worst ${worst.toFixed(1)} ms`);
  assert.ok(times[20] < 50);
  await s.saved();
  assert.ok((await s.body()).endsWith("typing quickly at the end of a long note"));
});

test("turning the phone, and the keyboard taking half the screen", PHONE, async (s) => {
  await s.tapEnd();
  for (let i = 0; i < 16; i++) await s.cdp.send("Input.insertText", { text: `line ${i}\n` });
  await s.phrase("last words");
  await s.saved();
  const before = await s.body();
  for (const [name, w, h] of [["keyboard", 384, 390], ["sideways", 780, 330], ["sideways-keyboard", 780, 170], ["back", 384, 390]]) {
    await s.page.setViewportSize({ width: w, height: h });
    await s.page.waitForTimeout(250);
    const p = await near(s.page);
    assert.ok(p.bottom <= p.boxBottom + 1 && p.top >= p.boxTop - 1, `${name}: cursor line on screen ${JSON.stringify(p)}`);
    const bar = await s.page.getByRole("toolbar").boundingBox();
    assert.ok(Math.abs(bar.y + bar.height - h) < 1, `${name}: toolbar at the bottom`);
    await s.page.screenshot({ path: `${OUT}phone-${name}.png` });
  }
  await s.phrase(" more");
  await s.saved();
  assert.equal(await s.body(), `${before} more`);
});

test("closing right after typing, then opening again", PHONE, async (s) => {
  await s.tapEnd();
  await s.phrase("keep this");
  await s.page.close({ runBeforeUnload: false }); // no waiting for "Saved"
  const page = await s.ctx.newPage();
  await page.goto(URL_ + "#/Inbox/Keyboard%20test.md");
  await page.locator(".cm-content").waitFor();
  const h = helpers(page, null);
  assert.equal(await h.body(), `${INTRO}keep this`);
  assert.match(await h.screenText(), /keep this/);
});

for (const [how, leave] of [
  ["reload", (p) => p.reload()],
  ["going to the app's address", (p) => p.goto(URL_)],
])
  test(`words typed right before ${how} are kept`, PC, async (s) => {
    let want = INTRO;
    for (let i = 0; i < 5; i++) {
      await s.page.locator(".cm-line").last().click({ position: { x: 2, y: 8 } }); // not on the link, which would open it
      await s.page.keyboard.press("Control+End");
      const words = `made up ${i} `;
      if (i === 2) {
        await s.page.keyboard.type("[[time");
        await s.page.locator(".cm-tooltip-autocomplete li").first().waitFor();
        await s.page.waitForTimeout(120);
        await s.page.keyboard.press("Enter");
        want += "[[Timing is off or playing feels late]]";
      }
      await s.page.keyboard.insertText(words);
      want += words;
      await leave(s.page); // no waiting for "Saved"
      await s.page.locator("[data-save]").waitFor({ state: "attached" });
      await s.page.locator(".cm-content").waitFor();
      assert.equal(await s.body(), want, `round ${i + 1}`);
      assert.match(await s.screenText(), new RegExp(`made up ${i}`));
      assert.match(await s.page.title(), /^Keyboard test/);
    }
    assert.equal(await s.page.evaluate(() => Object.keys(localStorage).length), 0, "the backup copy is gone once it's saved");
  });

test("a quick note and a property typed right before a reload are kept", PC, async (s) => {
  await s.page.getByRole("button", { name: "Properties", exact: true }).click();
  await click(s, "Add a property");
  await field(s, "Property name").fill("made up");
  await click(s, "Add", dialog(s));
  await dialog(s).waitFor({ state: "detached" });
  await field(s, "Made up").fill("last value");
  await s.page.reload();
  await s.page.locator("[data-save]").waitFor({ state: "attached" });
  assert.match(await s.stored(), /\nmade_up: last value\n/);
  await command(s, "Quick note");
  await s.page.getByRole("textbox", { name: "Quick note" }).waitFor();
  await s.page.keyboard.insertText("made up idea");
  await s.page.reload();
  await s.page.locator("[data-save]").waitFor({ state: "attached" });
  assert.equal((await allStored(s.page)).filter((f) => f.text.endsWith("\nmade up idea\n")).length, 1);
});

test("the Update button can't lose words", { ...PC, raw: true, at: "licenses.txt" }, async (s) => {
  // A small server of its own, so a newer version can appear while the app is open.
  const dist = new URL("../../dist/", import.meta.url).pathname;
  const types = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", webmanifest: "application/manifest+json" };
  let version = "";
  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0].slice(1);
    try {
      const file = await readFile(dist + path);
      res.writeHead(200, { "content-type": types[path.split(".").pop()] ?? "application/octet-stream", "cache-control": "no-cache" });
      res.end(path === "sw.js" ? `${file}\n// ${version}` : file);
    } catch {
      res.writeHead(404).end();
    }
  }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const ctx = await browser.newContext(PC);
  try {
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${server.address().port}/#/Inbox/Keyboard%20test.md`);
    await page.locator(".cm-content").waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    for (version of ["two", "three"]) {
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
      const button = page.getByRole("button", { name: "Update" });
      await button.waitFor();
      await page.locator(".cm-line").last().click();
      await page.keyboard.press("Control+End");
      await page.keyboard.insertText(`before ${version} `);
      // Keeps typing after the tap, until the page goes away. Remembers what reached the note.
      await page.evaluate(() => {
        [...document.querySelectorAll("button")].find((b) => b.textContent === "Update").click();
        document.querySelector(".cm-content").focus();
        let n = 0;
        const type = () => {
          document.execCommand("insertText", false, `w${n++} `);
          queueMicrotask(() => sessionStorage.setItem("typed", document.querySelector(".cm-content").innerText.match(/w\d+/g)?.join(" ") ?? ""));
        };
        setInterval(type, 5);
      });
      await page.waitForEvent("load");
      await page.locator(".cm-content").waitFor();
      const typed = await page.evaluate(() => sessionStorage.getItem("typed"));
      const text = await helpers(page, null).body();
      console.log(`   Update: ${typed.split(" ").length} words went in after the tap`);
      assert.ok(text.includes(`before ${version} `), text);
      assert.equal(text.match(/w\d+/g).join(" "), typed);
      assert.equal(await button.count(), 0);
    }
  } finally {
    await ctx.close();
    server.close();
  }
});

test("opens and saves with no internet", PHONE, async (s) => {
  await s.page.evaluate(() => navigator.serviceWorker.ready);
  await s.page.waitForFunction(() => navigator.serviceWorker.controller);
  await s.ctx.setOffline(true);
  await s.page.reload();
  await s.page.locator(".cm-content").waitFor();
  await s.tapEnd();
  await s.phrase("offline words");
  await s.saved();
  await s.page.reload();
  await s.page.locator(".cm-content").waitFor();
  assert.equal(await s.body(), `${INTRO}offline words`);
  const fonts = await s.page.evaluate(() => document.fonts.ready.then(() => [...document.fonts].map((f) => `${f.family} ${f.style} ${f.status}`)));
  assert.ok(fonts.some((f) => /Source Sans 3.* normal loaded/.test(f)) && !fonts.some((f) => f.endsWith("error")), fonts.join("; "));
});

test("links, back, checkboxes, new note", PHONE, async (s) => {
  const files = ["Inbox/Keyboard test.md", "Home.md", "Workflows/Checklists/Crackles or dropouts.md"];
  const before = await Promise.all(files.map((f) => s.stored(f)));
  await s.page.goto(`${URL_}#/Home.md`);
  await s.page.reload();
  await s.page.locator(".cm-wikilink", { hasText: "Crackles" }).tap();
  await s.page.getByText("Raise the buffer").waitFor();
  await s.page.screenshot({ path: `${OUT}phone-checklist.png` });
  await s.page.goBack();
  await s.page.locator(".cm-wikilink", { hasText: "Keyboard test" }).tap();
  await s.page.getByText("Type under this line").waitFor();
  await s.page.goBack();
  await s.page.locator(".cm-wikilink", { hasText: "Crackles" }).waitFor();
  await s.page.waitForTimeout(600);
  assert.deepEqual(await Promise.all(files.map((f) => s.stored(f))), before, "opening notes changed nothing");
  await s.page.locator(".cm-wikilink", { hasText: "Crackles" }).tap();
  await s.page.getByRole("checkbox").nth(1).tap();
  await s.saved();
  const after = await s.stored(files[2]);
  assert.ok(after.includes("- [ ] Raise") && after.includes("- [x] Turn off"));
  assert.ok(!(await s.page.evaluate(() => document.querySelector(".cm-editor").classList.contains("cm-focused"))), "ticking a box leaves the keyboard closed");
  await s.page.goto(`${URL_}#/Inbox/Keyboard%20test.md`);
  await s.page.getByText("Type under this line").waitFor();
  await s.tapEnd();
  await s.cdp.send("Input.insertText", { text: "[[Made Up Note]]\n[[bad/name?]]\n" });
  await s.page.locator(".cm-wikilink", { hasText: "bad" }).tap();
  await s.page.getByText("can't be a note name").waitFor();
  await s.page.locator(".cm-wikilink", { hasText: "Made Up" }).tap();
  await s.page.waitForFunction(() => document.title.startsWith("Made Up Note"));
  await s.saved();
  assert.match(await s.stored("Inbox/Made Up Note.md"), /^---\nid: nte_\w{16}\ntype: note\n[\s\S]*\n# Made Up Note\n/);
});

test("test list: mark, note, copy, back button", { ...PHONE, permissions: ["clipboard-read", "clipboard-write"] }, async (s) => {
  const openTest = async () => {
    await s.page.goto(`${URL_}#settings`);
    await s.page.getByRole("button", { name: "Keyboard test" }).tap();
  };
  await openTest();
  await s.page.getByRole("button", { name: "Good" }).first().tap();
  await s.page.getByRole("button", { name: "Bad" }).nth(1).tap();
  await s.page.getByLabel("What went wrong in 2").fill("made up problem");
  await s.page.screenshot({ path: `${OUT}phone-test.png` });
  await s.page.getByRole("button", { name: "Copy results" }).tap();
  await s.page.getByText("Copied. Paste it").waitFor();
  const text = await s.page.evaluate(() => navigator.clipboard.readText());
  assert.match(text, /1\. GOOD/);
  assert.match(text, /2\. BAD[^\n]*\n   Problem: made up problem/);
  assert.match(text, /3\. NOT MARKED/);
  await s.page.goBack();
  assert.equal(await s.page.getByText("Copy results").count(), 0);
  await s.page.reload();
  await openTest();
  await s.page.getByText("2 of 9 marked").waitFor();
  await s.page.getByRole("button", { name: "Good" }).first().tap();
  await s.page.getByText("1 of 9 marked").waitFor();
  await s.page.getByRole("button", { name: "Close" }).tap();
  await s.page.getByRole("dialog").waitFor({ state: "detached" });
});

test("copying blocked shows the text instead", PHONE, async (s) => {
  await s.page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("no"))));
  await s.page.goto(`${URL_}#settings`);
  await s.page.getByRole("button", { name: "Keyboard test" }).tap();
  await s.page.getByRole("button", { name: "Copy results" }).tap();
  assert.match(await s.page.locator("textarea").inputValue(), /NOT MARKED/);
});

test("every toolbar button does its job", PHONE, async (s) => {
  const base = async (want) => (await s.saved(), assert.equal(await s.body(), INTRO + want));
  await s.tapEnd();
  await s.phrase("words");
  await s.tool("Heading"); await base("# words");
  await s.tool("Heading"); await base("## words");
  await s.tool("Heading"); await s.tool("Heading"); await base("words");
  await s.tool("Checkbox"); await base("- [ ] words");
  await s.tool("List"); await base("- words");
  await s.tool("List"); await base("words");
  await s.tool("Undo"); await base("- words");
  await s.tool("Redo"); await base("words");
  await s.tool("Tag"); await base("words #");
  await s.phrase("idea "); await base("words #idea ");
  await s.tool("Link to a note"); await s.page.locator(".cm-tooltip-autocomplete li").first().waitFor(); await base("words #idea [[");
});

test("a second tab waits its turn", PC, async (s) => {
  const two = await s.ctx.newPage();
  await two.goto(URL_);
  await two.getByText("open in another tab").waitFor();
  await two.screenshot({ path: `${OUT}pc-second-tab.png` });
  await s.page.close();
  await two.locator(".cm-content").waitFor();
});

test("PC: mouse, hotkeys, keyboard only", PC, async (s) => {
  await s.page.locator(".cm-line").last().click();
  await s.page.keyboard.type("plain ");
  await s.page.keyboard.press("Control+b");
  await s.page.keyboard.type("bold");
  await s.page.keyboard.press("Control+b");
  await s.page.keyboard.press("Enter");
  await s.page.keyboard.type("[[time");
  await s.page.locator(".cm-tooltip-autocomplete li").first().waitFor();
  await s.page.waitForTimeout(120);
  await s.page.keyboard.press("Enter");
  await s.page.keyboard.press("Control+s");
  await s.saved();
  assert.equal(await s.body(), `${INTRO}plain **bold**\n[[Timing is off or playing feels late]]`);
  // Clicking hidden-mark text places the cursor and selects nothing.
  await s.page.locator(".cm-strong").first().click();
  assert.equal(await s.page.evaluate(() => getSelection().toString()), "");
  await s.page.screenshot({ path: `${OUT}pc.png` });
  // Tab leaves the note, so nobody gets stuck in it.
  await s.page.locator(".cm-line").first().click();
  await s.page.keyboard.press("Tab");
  assert.equal(await s.page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Link to a note");
});


const click = (s, name, scope = s.page) => scope.getByRole("button", { name, exact: true }).first().click();
const field = (s, name) => s.page.getByLabel(name, { exact: true });
const dialog = (s) => s.page.getByRole("dialog");
/** Runs a command by typing its name, as Steven would. */
async function command(s, name) {
  await s.page.keyboard.press("Control+p");
  await dialog(s).getByRole("combobox").fill(name);
  await dialog(s).getByRole("option", { name }).first().getByRole("button").first().click();
}
const titled = (s, t) => s.page.waitForFunction((t) => document.title.startsWith(t), t);
const allStored = (page) => page.evaluate(() => new Promise((ok) => {
  const r = indexedDB.open("hem-second-brain");
  r.onsuccess = () => {
    const g = r.result.transaction("files").objectStore("files").getAll();
    g.onsuccess = () => (r.result.close(), ok(g.result));
  };
}));

test("PC: log a problem, try things, solve it", { ...PC, at: "#home" }, async (s) => {
  await click(s, "Log a problem");
  await field(s, "What's wrong, in one short line").fill("Made up crackle");
  await click(s, "Make note");
  const day = await s.page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  const path = `Problems/${day.slice(0, 4)}/${day} Made up crackle.md`;
  await titled(s, `${day} Made up crackle`);
  await field(s, "Problem kind").selectOption("crackle");
  await field(s, "Buffer samples").fill("64 samples");
  await s.page.getByText("Numbers only").waitFor();
  await field(s, "Buffer samples").fill("64");
  await field(s, "Status").selectOption("solved");
  await dialog(s).getByText("What fixed it?").waitFor();
  await s.page.keyboard.press("Escape");
  await dialog(s).waitFor({ state: "detached" });
  await s.saved();
  assert.match(await s.stored(path), /\nstatus: open\n/, "can't be solved without a fix");
  await click(s, "Log a try");
  await field(s, "What did you change? One thing at a time.").fill("Buffer 64 to 128");
  await click(s, "No change");
  await dialog(s).waitFor({ state: "detached" });
  await click(s, "Log a try");
  await field(s, "What did you change? One thing at a time.").fill("Turned oversampling off");
  await click(s, "Worked");
  await dialog(s).getByRole("heading", { name: "Mark as solved" }).waitFor();
  await click(s, "Yes, I tested it and it's solved");
  await dialog(s).waitFor({ state: "detached" });
  await s.saved();
  const text = await s.stored(path);
  for (const want of ["status: solved", "proof: tested", "fix: Turned oversampling off", "buffer_samples: 64", "  - problem/crackle", `date_solved: ${day}`, "symptom: Made up crackle"]) assert.ok(text.includes(`\n${want}\n`), want + "\n" + text);
  assert.match(text, /\| \d\d:\d\d \| Buffer 64 to 128 \| No change \|\n\| \d\d:\d\d \| Turned oversampling off \| Worked \|\n\n## Cause/);
  await s.page.screenshot({ path: `${OUT}pc-problem.png` });
});

test("PC: plugin form, links, tags, add and remove properties", { ...PC, at: "#home" }, async (s) => {
  await click(s, "Add a plugin");
  await field(s, "Plugin name").fill("Made Up EQ");
  await field(s, "Maker, if you know it").fill("Made Up Audio");
  await click(s, "Make note");
  await titled(s, "Made Up EQ");
  const path = "Plugins/Made Up Audio/Made Up EQ.md";
  await field(s, "Category").selectOption("eq");
  await field(s, "Formats").fill("vst3");
  await s.page.keyboard.press("Enter");
  await field(s, "Formats").fill("wrong");
  await s.page.keyboard.press("Enter");
  await s.page.getByText("Pick one of:").waitFor();
  await field(s, "Formats").fill("");
  await field(s, "Category").selectOption("compressor");
  await field(s, "Owned").selectOption("yes");
  await field(s, "Latency samples").fill("64");
  await s.page.getByText("means little without").waitFor();
  await field(s, "Latency sample rate Hz").fill("48000");
  await s.page.getByText("1.33 ms").waitFor();
  await s.page.getByRole("combobox", { name: "Tags" }).fill("my idea");
  await s.page.keyboard.press("Enter");
  await s.page.keyboard.press("Control+;");
  await field(s, "Property name").fill("My Color");
  await click(s, "Add");
  await dialog(s).waitFor({ state: "detached" });
  await field(s, "My color").fill("gold: warm");
  await s.saved();
  let text = await s.stored(path);
  for (const want of ["maker: Made Up Audio", "category: compressor", "formats:\n  - vst3", "owned: true", "latency_samples: 64", "tags:\n  - plugin/compressor\n  - my-idea", 'my_color: "gold: warm"']) assert.ok(text.includes(`\n${want}\n`), want + "\n" + text);
  await s.page.screenshot({ path: `${OUT}pc-plugin.png` });
  await click(s, "Remove My color");
  await s.saved();
  assert.ok(!(await s.stored(path)).includes("my_color"));
});

test("PC: palette, switcher, search, tabs, hotkeys", { ...PC, at: "#home" }, async (s) => {
  await s.page.keyboard.press("Control+o");
  await dialog(s).getByRole("combobox").fill("crkl");
  await s.page.keyboard.press("Enter");
  await titled(s, "Crackles or dropouts");
  await s.page.keyboard.press("Control+p");
  await s.page.waitForTimeout(100);
  await s.page.screenshot({ path: `${OUT}pc-palette.png` });
  await dialog(s).getByRole("combobox").fill("home");
  await s.page.keyboard.press("Control+Enter");
  await titled(s, "Home");
  assert.equal(await s.page.getByRole("tab").count(), 2);
  await s.page.getByRole("tab", { name: "Crackles" }).click();
  await titled(s, "Crackles");
  await click(s, "Back");
  await titled(s, "Home");
  await click(s, "Forward");
  await titled(s, "Crackles");
  await click(s, "Close Crackles or dropouts");
  await titled(s, "Home");
  await s.page.keyboard.press("Control+Shift+f");
  await field(s, "Search all notes").pressSequentially("tag:problem/crackle freeze", { delay: 15 });
  await s.page.getByText("1 note", { exact: true }).waitFor();
  assert.equal(await field(s, "Search all notes").inputValue(), "tag:problem/crackle freeze");
  await s.page.screenshot({ path: `${OUT}pc-search.png` });
  await s.page.getByRole("button", { name: /Freeze or bounce/ }).click();
  await titled(s, "Crackles");
  await click(s, "Settings");
  await s.page.getByRole("button", { name: /^Open a note: / }).click();
  await s.page.keyboard.press("Control+t");
  await s.page.getByText("Chrome keeps Ctrl+T").waitFor();
  await s.page.keyboard.press("Alt+j");
  await s.page.getByRole("button", { name: "Open a note: Alt+J. Change" }).waitFor();
  await s.page.screenshot({ path: `${OUT}pc-settings.png` });
  await s.page.reload();
  await s.page.locator("[data-save]").waitFor({ state: "attached" });
  await s.page.keyboard.press("Alt+j");
  await dialog(s).getByLabel("Find a note").waitFor();
  await s.page.keyboard.press("Escape");
  await dialog(s).waitFor({ state: "detached" });
  await s.page.keyboard.press("Control+p");
  await dialog(s).getByRole("button", { name: "Pin Export Vault as .zip" }).click();
  await s.page.keyboard.press("Escape");
  await dialog(s).waitFor({ state: "detached" });
  await s.page.keyboard.press("Control+p");
  await dialog(s).getByRole("button", { name: "Unpin Export Vault as .zip" }).waitFor();
  assert.match(await dialog(s).getByRole("option", { name: /Export Vault|Search and commands/ }).first().innerText(), /Export/);
});

test("PC: rename, move, delete, undo, bin, folders", { ...PC, at: "#/Workflows/Checklists/Crackles%20or%20dropouts.md" }, async (s) => {
  await command(s, "Rename this note");
  await field(s, "New name").fill("Home");
  await s.page.getByText("already a note called").waitFor();
  await field(s, "New name").fill("Crackle list");
  await click(s, "Rename", dialog(s));
  await titled(s, "Crackle list");
  await s.page.getByText("Links updated in 1 note").waitFor();
  assert.match(await s.stored("Home.md"), /\[\[Crackle list\]\]/);
  assert.match(await s.stored("Workflows/Checklists/Crackle list.md"), /\n# Crackle list\n/);
  assert.equal(await s.stored("Workflows/Checklists/Crackles or dropouts.md"), null);
  // typing right after the rename lands in the renamed note
  await s.page.locator(".cm-line").last().click();
  await s.page.keyboard.type("typed after");
  await s.saved();
  assert.match(await s.stored("Workflows/Checklists/Crackle list.md"), /typed after/);
  await command(s, "Move this note");
  await dialog(s).getByRole("button", { name: "DAWs", exact: true }).click();
  await s.page.getByText("Moved to DAWs").waitFor();
  assert.match(await s.stored("DAWs/Crackle list.md"), /typed after/);
  await command(s, "Delete this note");
  await click(s, "Undo");
  await s.page.getByText("Back in DAWs").waitFor();
  assert.match(await s.stored("DAWs/Crackle list.md"), /typed after/);
  // drag a note into another folder
  await s.page.getByRole("button", { name: "DAWs", exact: true }).click();
  await s.page.getByRole("button", { name: "Crackle list", exact: true }).dragTo(s.page.getByRole("button", { name: "Research", exact: true }));
  await s.page.getByText("Moved to Research").waitFor();
  assert.match(await s.stored("Research/Crackle list.md"), /typed after/);
  await s.page.getByRole("button", { name: "Research", exact: true }).click({ button: "right" });
  await dialog(s).getByRole("button", { name: "Rename" }).click();
  await field(s, "New name").fill("Lab");
  await click(s, "Rename", dialog(s));
  await s.page.getByRole("button", { name: "Lab", exact: true }).waitFor();
  assert.match(await s.stored("Lab/Crackle list.md"), /typed after/);
  await click(s, "Menu for Lab");
  await dialog(s).getByRole("button", { name: "Delete" }).click();
  await click(s, "Delete", dialog(s));
  await s.page.getByText("in the Bin").first().waitFor();
  await click(s, "Bin");
  await s.page.screenshot({ path: `${OUT}pc-bin.png` });
  await click(s, "Empty the Bin");
  await click(s, "Delete for good");
  await s.page.getByText("The Bin is empty").waitFor();
  assert.equal(await s.stored("Lab/Crackle list.md"), null);
});

test("PC: reading and source views", { ...PC, at: "#/Home.md" }, async (s) => {
  await s.page.locator(".cm-line").last().click();
  await s.page.keyboard.press("Control+End");
  await s.page.evaluate(() => 0);
  await s.cdp.send("Input.insertText", { text: "\n## Extra\n\n| A | B |\n|---|---|\n| one | [[Keyboard test\\|two]] |\n\nFact.[^1] **bold** ~~gone~~ #my/tag <img src=x onerror=alert(1)>\n\n- [ ] do it\n\n![pic](https://example.com/a.png)\n\n[bad](javascript:alert(1))\n\n[^1]: The source. https://example.com\n" });
  await click(s, "Read");
  const art = s.page.getByRole("article");
  await art.waitFor();
  await s.page.screenshot({ path: `${OUT}pc-read.png` });
  assert.equal(await art.locator("img").count(), 0);
  assert.equal(await art.locator("a[href^=javascript]").count(), 0);
  assert.match(await art.innerText(), /<img src=x/);
  assert.equal(await art.locator("table .cm-wikilink").innerText(), "[[two]]");
  assert.match(await art.locator(".sources").innerText(), /The source/);
  await art.getByRole("checkbox").click();
  await s.saved();
  assert.match(await s.stored("Home.md"), /- \[x\] do it/);
  await art.getByRole("button", { name: "#my/tag" }).click();
  await s.page.getByText("1 note", { exact: true }).waitFor();
  await click(s, "Back");
  await click(s, "Source");
  await s.page.locator(".cm-source").waitFor();
  await s.page.locator(".cm-line", { hasText: "type: note" }).click();
  await s.page.keyboard.press("End");
  await s.page.keyboard.press("Enter");
  await s.page.keyboard.type("extra: yes it is");
  await s.saved();
  assert.match(await s.stored("Home.md"), /\ntype: note\nextra: yes it is\nschema: 1\n/);
  await s.page.keyboard.press("Control+e");
  await art.waitFor();
  await s.page.keyboard.press("Control+e");
  await s.page.getByRole("button", { name: "Properties", exact: true }).click();
  assert.equal(await field(s, "Extra").inputValue(), "yes it is");
  await click(s, "Outline");
  await s.page.getByRole("navigation", { name: "Outline" }).getByRole("button", { name: "Extra" }).click();
});

test("notes from the Step 0 version are kept", { ...PHONE, at: "licenses.txt", raw: true }, async (s) => {
  const mine = "---\nid: nte_old\ntype: note\n---\n\n# Keyboard test\n\nold words typed on the phone\n";
  await s.page.evaluate((mine) => new Promise((ok) => {
    const r = indexedDB.open("hem-second-brain", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("files", { keyPath: "path" }).put({ path: "Inbox/Keyboard test.md", text: mine, changed: true, savedAt: 1 });
      const set = r.result.createObjectStore("settings");
      set.put(true, "starters-1");
      set.put("Inbox/Keyboard test.md", "last-note");
    };
    r.onsuccess = () => (r.result.close(), ok());
  }), mine);
  await s.page.goto(`${URL_}#/Inbox/Keyboard%20test.md`);
  await s.page.getByText("old words typed").waitFor();
  assert.equal(await s.stored(), mine);
  assert.equal((await allStored(s.page)).length, 8); // the old note and the 7 new templates
});

test("export, wipe, import: every byte is back", { ...PC, at: "#settings", acceptDownloads: true }, async (s) => {
  const before = (await allStored(s.page)).map((f) => [f.path, f.text]);
  const [dl] = await Promise.all([s.page.waitForEvent("download"), click(s, "Export Vault as .zip")]);
  assert.match(dl.suggestedFilename(), /^HEM Vault \d{4}-\d\d-\d\d\.zip$/);
  const zip = `${OUT}export.zip`;
  await dl.saveAs(zip);
  const ctx = await browser.newContext(PC);
  try {
    const page = await ctx.newPage();
    await page.goto(`${URL_}#settings`);
    await page.locator("[data-save]").waitFor({ state: "attached" });
    await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("hem-second-brain"); r.onsuccess = () => { const t = r.result.transaction("files", "readwrite"); t.objectStore("files").clear(); t.oncomplete = () => (r.result.close(), ok()); }; }));
    await page.reload();
    await page.locator("[data-save]").waitFor({ state: "attached" });
    assert.equal((await allStored(page)).length, 0);
    const [pick] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Import notes (.zip or .md)" }).click()]);
    await pick.setFiles(zip);
    await page.getByRole("button", { name: "Add them" }).click();
    await page.getByText(`${before.length} added`).waitFor();
    assert.deepEqual((await allStored(page)).map((f) => [f.path, f.text]), before);
  } finally {
    await ctx.close();
  }
});

test("open and close 100 notes in every view: zero file changes", { ...PC, at: "#home" }, async (s) => {
  const [pick] = await Promise.all([s.page.waitForEvent("filechooser"), command(s, "Import notes")]);
  await pick.setFiles(Array.from({ length: 100 }, (_, i) => ({ name: `Made up ${i}.md`, mimeType: "text/markdown", buffer: Buffer.from(`---\r\ntitle:   'odd ${i}'   # comment\r\ntags: [a,  b]\r\n---\r\n\r\n# Made up ${i}\r\n\r\ntrailing  \r\n* star\r\n+ plus\r\n1) one\t\r\n\r\n\r\n`) })));
  await click(s, "Add them");
  await s.page.getByText("100 added").waitFor();
  const before = await allStored(s.page);
  for (const mode of ["Edit", "Read", "Source"]) {
    for (let i = 0; i < 100; i += 1) {
      await s.page.evaluate((i) => (location.hash = `#/Inbox/Made%20up%20${i}.md`), i);
      await titled(s, `Made up ${i} `);
      if (i === 0) await click(s, mode);
    }
  }
  await s.page.goto(`${URL_}#home`);
  await s.page.waitForTimeout(1200);
  assert.deepEqual(await allStored(s.page), before);
});

test("2,000 notes: speed", { ...PC, at: "#home" }, async (s) => {
  await s.page.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open("hem-second-brain");
    r.onsuccess = () => {
      const t = r.result.transaction("files", "readwrite");
      for (let i = 0; i < 2000; i++)
        t.objectStore("files").put({ path: `Plugins/Maker ${i % 40}/Made up ${i}.md`, changed: true, savedAt: i, text: `---\nid: plg_${i}\ntype: plugin\ntags:\n  - plugin/eq\n---\n\n# Made up ${i}\n\n${`Made up words about **levels** and [[Made up ${(i * 7) % 2000}]] here. `.repeat(20)}\n` });
      t.oncomplete = () => (r.result.close(), ok());
    };
  }));
  const t = Date.now();
  await s.page.reload();
  await s.page.locator("[data-save]").waitFor({ state: "attached" });
  const open = Date.now() - t;
  await s.page.goto(`${URL_}#search/`);
  await s.page.locator("main h1", { hasText: "Search" }).waitFor();
  const ms = await s.page.evaluate(async () => {
    const box = document.querySelector("input[type=search]");
    const times = [];
    for (const q of ["levels", "levels words", '"made up 1999"', "tag:plugin/eq up -zebra"]) {
      const start = performance.now();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, q);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => { const see = () => (/\d+ notes?/.test(document.querySelector("main [role=status]")?.textContent) && !document.querySelector("main").dataset.x ? requestAnimationFrame(() => setTimeout(r)) : requestAnimationFrame(see)); requestAnimationFrame(() => requestAnimationFrame(see)); });
      times.push(performance.now() - start);
    }
    return Math.max(...times);
  });
  const rename = Date.now();
  await s.page.goto(`${URL_}#/Plugins/Maker%200/Made%20up%200.md`);
  await titled(s, "Made up 0");
  await s.page.locator(".cm-line").last().click();
  await s.page.keyboard.type("quick words in a big vault", { delay: 5 });
  await s.saved();
  console.log(`   2,000 notes, this computer: opens in ${open} ms (1,000 is the logo), slowest search ${ms.toFixed(0)} ms, open+type+save ${Date.now() - rename} ms`);
  assert.ok(open < 2000 && ms < 150, `${open} ${ms}`);
});

test("phone: quick note, drawers, swipes, back button", { ...PHONE, at: "#home" }, async (s) => {
  const nav = s.page.getByRole("navigation", { name: "Main" });
  await s.page.screenshot({ path: `${OUT}phone-home.png` });
  await nav.getByRole("button", { name: "New" }).tap();
  const box = s.page.getByRole("textbox", { name: "Quick note" });
  assert.ok(await box.evaluate((e) => e === document.activeElement), "keyboard target is ready at once");
  await s.phrase("Buy a made up cable: 3m");
  await s.page.screenshot({ path: `${OUT}phone-capture.png` });
  await s.saved();
  const early = (await allStored(s.page)).find((f) => f.path.startsWith("Inbox/Quick note"));
  assert.match(early.text, /\nBuy a made up cable: 3m\n$/);
  await s.page.goBack();
  await s.page.getByText("Saved in Inbox").waitFor();
  const saved = (await allStored(s.page)).filter((f) => f.text.includes("made up cable"));
  assert.equal(saved.length, 1);
  assert.match(saved[0].path, /^Inbox\/\d{4}-\d\d-\d\d Buy a made up cable 3m\.md$/);
  // empty quick note leaves nothing behind
  const count = (await allStored(s.page)).length;
  await nav.getByRole("button", { name: "New" }).tap();
  await dialog(s).getByRole("button", { name: "Close" }).tap();
  await dialog(s).waitFor({ state: "detached" });
  assert.equal((await allStored(s.page)).length, count);
  await nav.getByRole("button", { name: "Notes" }).tap();
  await dialog(s).getByRole("button", { name: /Buy a made up/ }).waitFor();
  await s.page.screenshot({ path: `${OUT}phone-drawer.png` });
  await dialog(s).getByRole("button", { name: /Buy a made up/ }).tap();
  await s.page.waitForFunction(() => document.title.includes("Buy a made up"));
  const swipe = async (x1, y1, x2, y2) => {
    await s.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x1, y: y1 }] });
    for (let i = 1; i <= 5; i++) await s.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x1 + ((x2 - x1) * i) / 5, y: y1 + ((y2 - y1) * i) / 5 }] });
    await s.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await swipe(60, 400, 250, 405);
  await dialog(s).getByRole("heading", { name: "Notes" }).waitFor();
  await s.page.goBack();
  await dialog(s).waitFor({ state: "detached" });
  await swipe(320, 400, 120, 405);
  await dialog(s).getByRole("heading", { name: "Links and outline" }).waitFor();
  await s.page.goBack();
  await dialog(s).waitFor({ state: "detached" });
  await swipe(200, 300, 205, 480);
  await dialog(s).getByRole("combobox").waitFor();
  await s.page.screenshot({ path: `${OUT}phone-palette.png` });
  await s.page.goBack();
  await dialog(s).waitFor({ state: "detached" });
  await s.page.goBack();
  await titled(s, "Home");
});

test("phone: add plugins from a list, serial warning", { ...PHONE, at: "#settings" }, async (s) => {
  await click(s, "Add plugins from a list");
  await field(s, "Plugin names, one on each line").fill("Made Up Audio | Fake Comp\nFake Verb\n\nHome\nfake verb\n");
  await dialog(s).getByText("Skipping Home: already there").waitFor();
  await s.page.screenshot({ path: `${OUT}phone-plugins.png` });
  await click(s, "Make 2 notes");
  await s.page.getByText("2 plugin notes made").waitFor();
  assert.match(await s.stored("Plugins/Made Up Audio/Fake Comp.md"), /\nmaker: Made Up Audio\n/);
  assert.match(await s.stored("Plugins/Fake Verb.md"), /\nversion_installed:\n/);
  await s.page.goto(`${URL_}#/Plugins/Fake%20Verb.md`);
  await titled(s, "Fake Verb");
  await s.page.locator(".cm-line").last().tap();
  await s.cdp.send("Input.insertText", { text: "serial: AAAA-1111-BBBB-2222" });
  await s.page.getByText("looks like a serial number").waitFor();
  await s.page.screenshot({ path: `${OUT}phone-serial.png` });
});

test("tag and heading suggestions, links to a part", { ...PC }, async (s) => {
  await s.page.locator(".cm-line").last().click();
  await s.page.keyboard.type("#crac", { delay: 20 });
  await s.page.locator(".cm-tooltip-autocomplete li", { hasText: "problem/crackle" }).click();
  await s.page.keyboard.type(" #newtag", { delay: 20 });
  await s.page.waitForTimeout(150);
  await s.page.keyboard.press("Enter");
  await s.page.keyboard.type(" [[Home#Inb", { delay: 20 });
  await s.page.locator(".cm-tooltip-autocomplete li", { hasText: "Inbox" }).waitFor();
  await s.page.waitForTimeout(120);
  await s.page.keyboard.press("Enter");
  await s.saved();
  assert.equal(await s.body(), `${INTRO}#problem/crackle #newtag [[Home#Inbox]]`);
  await s.page.locator(".cm-wikilink").click({ modifiers: ["Control"] });
  await titled(s, "Home");
  assert.equal(await s.page.getByRole("tab").count(), 2);
});

for (const [name, opts] of [["phone", PHONE], ["PC", PC]])
  test(`200% text, tap sizes, contrast, names (${name})`, opts, async (s) => {
    const check = async (where) => {
      if (name === "phone")
        for (const b of await s.page.getByRole("button").all()) {
          if (!(await b.isVisible())) continue;
          const r = await b.boundingBox();
          assert.ok(r.height >= 44 && r.width >= 40, `${where}: ${(await b.getAttribute("aria-label")) ?? (await b.innerText())} ${r.width}x${r.height}`);
        }
      const bad = await s.page.evaluate(() => {
        const rgb = (c) => {
          const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
          x.fillStyle = c; x.fillRect(0, 0, 1, 1);
          return x.getImageData(0, 0, 1, 1).data;
        };
        const lum = (c) => [...rgb(c)].slice(0, 3).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
        const out = [];
        const w = document.createTreeWalker(document.getElementById("root"), 4);
        for (let n; (n = w.nextNode()); ) {
          if (!n.data.trim() || n.parentElement.closest("option, :disabled")) continue;
          let bg = n.parentElement;
          while (bg && rgb(getComputedStyle(bg).backgroundColor)[3] === 0) bg = bg.parentElement;
          const [a, b] = [lum(getComputedStyle(n.parentElement).color), lum(getComputedStyle(bg ?? document.body).backgroundColor)].sort((x, y) => y - x);
          if ((a + 0.05) / (b + 0.05) < 4.5) out.push(n.data.slice(0, 20));
        }
        for (const e of document.querySelectorAll("button, input, select, textarea, [role=checkbox]"))
          if (!(e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.length)) out.push(`no name: ${e.outerHTML.slice(0, 80)}`);
        const wide = document.documentElement.scrollWidth - innerWidth;
        if (wide > 0) out.push(`sideways overflow ${wide}`);
        const top = document.querySelector("header");
        for (const e of document.querySelectorAll("nav, dialog, [role=group]:not(.overflow-x-auto)")) if (e.checkVisibility() && e.scrollWidth > e.clientWidth + 1) out.push(`cut off: ${e.getAttribute("aria-label") ?? e.tagName}`);
        if (top && top.scrollWidth > top.clientWidth) out.push("top bar too wide");
        return out;
      });
      assert.deepEqual(bad, [], where);
    };
    const walk = async (size) => {
      for (const r of ["#home", "#settings", "#bin", "#graph", "#conflicts", "#search/buffer", "#/Templates/Plugin%20Spec.md"]) {
        await s.page.goto(URL_ + r);
        await s.page.waitForTimeout(150);
        if (r.includes("Spec")) await s.page.getByRole("button", { name: "Properties", exact: true }).click();
        await s.page.screenshot({ path: `${OUT}${name}-${size}-${r.replace(/\W+/g, "")}.png` });
        await check(`${size} ${r}`);
      }
      if (name === "phone")
        for (const b of ["Notes and folders", "More", "Links and outline"]) {
          await click(s, b);
          await s.page.waitForTimeout(80);
          await s.page.screenshot({ path: `${OUT}${name}-${size}-${b.replace(/\W+/g, "")}.png` });
          await check(`${size} ${b}`);
          await s.page.goBack();
          await dialog(s).waitFor({ state: "detached" });
        }
    };
    await walk("100");
    await s.page.addStyleTag({ content: "html{font-size:200%}" });
    await walk("200");
  });

const importAll = async (s, files) => {
  const [pick] = await Promise.all([s.page.waitForEvent("filechooser"), command(s, "Import notes")]);
  await pick.setFiles(Object.entries(files).map(([name, t]) => ({ name: `${name}.md`, mimeType: "text/markdown", buffer: Buffer.from(t) })));
  await click(s, "Add them");
  await s.page.getByText("added.").first().waitFor();
};
const WEB = {
  "Fake Verb": "---\nid: plg_fv\ntype: plugin\naliases: [FVerb]\nmaker: Made Up Audio\ntags: [plugin/reverb]\n---\n\n# Fake Verb\n\n## Tricks\n\nturn it down\n\n### Deep\n\ninside\n\n## Other\n\nnot shown\n",
  "Fake crackle": "---\nid: prb_1\ntype: problem\nplugin: \"[[Fake Verb]]\"\nstatus: open\n---\n\nIt starts with [[Fake Verb|the reverb]] on.\n\nSee [[Not made yet]].\n",
  "Fake flow": "---\nid: wfl_1\ntype: workflow\n---\n\nPut FVerb last, `FVerb` in code, https://x.example/FVerb too.\n\nThen fake verb again.\n\n![[Fake Verb#Tricks]]\n",
  Alone: "nothing here\n",
};

test("links panel: linked, unlinked, Link it, filter, sort", { ...PC, at: "#home" }, async (s) => {
  await importAll(s, WEB);
  await s.page.evaluate(() => (location.hash = "#/Inbox/Fake%20Verb.md"));
  const linked = s.page.getByRole("region", { name: "Linked mentions", exact: true });
  const plain = s.page.getByRole("region", { name: "Unlinked mentions", exact: true });
  await linked.getByText("Linked mentions (3)").waitFor();
  await linked.getByText("Property: plugin:").waitFor();
  await plain.getByText("Unlinked mentions (2)").waitFor(); // not the ones in code or in the address
  await s.page.screenshot({ path: `${OUT}pc-links.png` });
  await field(s, "Filter the links").fill("last");
  await plain.getByRole("button", { name: "Link it in Fake flow" }).first().click();
  await plain.getByText("Unlinked mentions (1)").waitFor();
  await field(s, "Filter the links").fill("");
  assert.match(await s.stored("Inbox/Fake flow.md"), /Put \[\[Fake Verb\|FVerb\]\] last, `FVerb` in code/);
  await click(s, "Sorted by name. Sort by newest");
  assert.match(await linked.getByRole("listitem").first().innerText(), /Fake flow/);
  await linked.getByRole("button", { name: /It starts with/ }).click();
  await titled(s, "Fake crackle");
});

test("graph: shapes, pick, open, filters, list, near, small card", { ...PC, at: "#home" }, async (s) => {
  await importAll(s, WEB);
  const nav = s.page.getByRole("navigation", { name: "More" });
  await nav.getByRole("button", { name: "Graph" }).click();
  const canvas = s.page.locator("main canvas");
  await canvas.waitFor();
  assert.equal(await canvas.getAttribute("data-graph"), "12"); // 7 starters, 4 new ones, 1 not made yet
  await s.page.waitForTimeout(1500);
  await s.page.screenshot({ path: `${OUT}pc-graph.png` });
  await click(s, "Filters");
  await field(s, "Maker").selectOption("Made Up Audio");
  await s.page.waitForFunction(() => document.querySelector("main canvas").dataset.graph === "1");
  await s.page.waitForTimeout(700);
  // The only dot sits in the middle. First click picks, second opens.
  const at = await canvas.boundingBox();
  const mid = [at.x + at.width / 2, at.y + at.height / 2 - 2];
  await s.page.mouse.click(...mid);
  await s.page.getByRole("status").getByText("Fake Verb").waitFor();
  await s.page.mouse.click(...mid);
  await titled(s, "Fake Verb");
  await s.page.getByRole("complementary", { name: "Small graph" }).waitFor();
  assert.equal(await s.page.locator("aside canvas").getAttribute("data-graph"), "3");
  await click(s, "Hide the small graph");
  await click(s, "Show the small graph");
  await click(s, "Open the graph");
  assert.equal(await canvas.getAttribute("data-graph"), "3");
  await field(s, "Steps").fill("2");
  await s.page.waitForFunction(() => document.querySelector("main canvas").dataset.graph === "4");
  await click(s, "Show as list");
  await s.page.getByText("linked with Fake Verb, Not made yet").waitFor();
  await click(s, "Whole vault");
  await click(s, "Clear filters");
  await s.page.getByLabel("Notes with no links").uncheck();
  assert.equal(await s.page.getByRole("main").getByRole("button", { name: /^Alone/ }).count(), 0);
  await s.page.getByLabel("Not made yet").uncheck();
  assert.equal(await s.page.getByRole("main").getByRole("button", { name: /^Not made yet/ }).count(), 0);
  await click(s, "Clear filters");
  await click(s, "Show as graph");
  const shot = () => canvas.evaluate((c) => c.toDataURL().length + c.toDataURL().slice(3000, 9000));
  await s.page.waitForTimeout(1800);
  for (const b of ["Zoom in", "Zoom out", "Fit everything"]) {
    const before = await shot();
    await click(s, b);
    await s.page.waitForTimeout(120);
    assert.notEqual(await shot(), before, b);
  }
});

test("one note shown inside another, and a note inside itself", { ...PC, at: "#home" }, async (s) => {
  await importAll(s, { ...WEB, Loop: "top\n\n![[Loop]]\n\n![[Nobody]]\n" });
  await s.page.evaluate(() => (location.hash = "#/Inbox/Fake%20flow.md"));
  await titled(s, "Fake flow");
  await click(s, "Read");
  const e = s.page.getByRole("region", { name: "From Fake Verb" });
  await e.getByText("turn it down").waitFor();
  await e.getByText("inside").waitFor();
  assert.equal(await e.getByText("not shown").count(), 0);
  await s.page.evaluate(() => (location.hash = "#/Inbox/Loop.md"));
  await s.page.getByText("isn't shown again inside itself").waitFor();
  await s.page.getByText('no note called "Nobody"').waitFor();
});

test("phone: graph near the note, tap, pinch, links drawer", { ...PHONE, at: "#settings" }, async (s) => {
  const [pick] = await Promise.all([s.page.waitForEvent("filechooser"), click(s, "Import notes (.zip or .md)")]);
  await pick.setFiles(Object.entries(WEB).map(([name, t]) => ({ name: `${name}.md`, mimeType: "text/markdown", buffer: Buffer.from(t) })));
  await click(s, "Add them");
  await s.page.evaluate(() => (location.hash = "#/Inbox/Fake%20Verb.md"));
  await titled(s, "Fake Verb");
  await s.page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Graph" }).tap();
  const canvas = s.page.locator("main canvas");
  await canvas.waitFor();
  assert.equal(await canvas.getAttribute("data-graph"), "3");
  await s.page.waitForTimeout(1500);
  await s.page.screenshot({ path: `${OUT}phone-graph.png` });
  const b = await canvas.boundingBox();
  const pic = () => canvas.evaluate((c) => c.toDataURL());
  const before = await pic();
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  const two = (d) => [{ x: x - d, y, id: 1 }, { x: x + d, y, id: 2 }];
  await s.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: two(30) });
  for (let d = 40; d < 130; d += 10) await s.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: two(d) });
  await s.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await s.page.waitForTimeout(100);
  assert.notEqual(await pic(), before);
  await s.page.goBack();
  await titled(s, "Fake Verb");
  await click(s, "Links and outline");
  await dialog(s).getByText("Linked mentions (3)").waitFor();
  await s.page.screenshot({ path: `${OUT}phone-links.png` });
  await dialog(s).getByRole("button", { name: /It starts with/ }).tap();
  await titled(s, "Fake crackle");
});

test("1,000 notes: graph speed", { ...PHONE, at: "#settings" }, async (s) => {
  const [pick] = await Promise.all([s.page.waitForEvent("filechooser"), click(s, "Import notes (.zip or .md)")]);
  await pick.setFiles(Array.from({ length: 1000 }, (_, i) => ({ name: `Made up ${i}.md`, mimeType: "text/markdown", buffer: Buffer.from(`[[Made up ${(i * 7) % 90}]] [[Made up ${(i * 13 + 5) % 1000}]]\n`) })));
  await click(s, "Add them");
  await s.page.getByText("1000 added").waitFor();
  await s.page.evaluate(() => (location.hash = "#graph"));
  await s.page.locator("main canvas").waitFor();
  await s.page.waitForTimeout(300);
  const fps = await s.page.evaluate(() => new Promise((ok) => {
    let n = 0;
    const t = performance.now();
    const f = () => (n++, performance.now() - t < 3000 ? requestAnimationFrame(f) : ok(Math.round(n / ((performance.now() - t) / 1000))));
    requestAnimationFrame(f);
  }));
  await s.page.waitForTimeout(2000);
  await s.page.screenshot({ path: `${OUT}phone-graph-1000.png` });
  console.log(`   graph with 1,000 notes while it moves, this computer: ${fps} frames a second`);
  assert.ok(fps >= 30, `${fps} frames a second`);
});

const only = process.argv[2];
const queue = tests.filter((t) => !only || t.name.includes(only));
// Timed on its own at the end, so the other tests don't slow it down.
const alone = queue.filter((t) => t.name.includes("speed"));
for (const t of alone) queue.splice(queue.indexOf(t), 1);
const total = queue.length + alone.length;
let failed = 0;
const work = async (list) => {
  for (let t; (t = list.shift()); ) {
    let s;
    const start = Date.now();
    try {
      s = await session(t.opts);
      s.page.setDefaultTimeout(8000);
      await t.run(s);
      assert.deepEqual(s.problems, []);
      console.log(`PASS ${t.name} (${Date.now() - start} ms)`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${t.name}\n   ${String(e.stack).split("\n").slice(0, 14).join("\n   ")}`);
      await s?.page.screenshot({ path: `${OUT}fail-${t.name.replace(/\W+/g, "-")}.png` }).catch(() => {});
    } finally {
      await s?.ctx.close();
    }
  }
};
await Promise.all(Array.from({ length: 6 }, () => work(queue)));
await work(alone);
await browser.close();
console.log(`${total - failed} of ${total} passed`);
process.exit(failed ? 1 : 0);
