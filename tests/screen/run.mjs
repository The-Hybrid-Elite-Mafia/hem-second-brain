// Drives the built app in a real browser at phone and PC sizes. Needs `npx wrangler dev --port 8788` running (or set URL).
// The phone keyboard is simulated through Chrome's own text-input commands. It is NOT a Samsung keyboard.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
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
  const { classic, ...rest } = opts;
  const ctx = await browser.newContext(rest);
  if (classic) await ctx.addInitScript(() => delete window.EditContext);
  const problems = [];
  ctx.on("page", (p) => {
    p.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
    p.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text().slice(0, 300)}`));
    p.on("request", (r) => !r.url().startsWith(URL_) && !/^(data|blob):/.test(r.url()) && problems.push(`outside request: ${r.url()}`));
  });
  const page = await ctx.newPage();
  await page.goto(URL_);
  await page.locator(".cm-content").waitFor();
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
const INTRO = "\n# Keyboard test\n\nType under this line. The **Test** button has the list.\n\n";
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
  await page.goto(URL_);
  await page.locator(".cm-content").waitFor();
  const h = helpers(page, null);
  assert.equal(await h.body(), `${INTRO}keep this`);
  assert.match(await h.screenText(), /keep this/);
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
  await s.page.getByRole("button", { name: "Back" }).tap();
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
  assert.match(await s.stored("Inbox/Made Up Note.md"), /^---\nid: nte_\w{16}\ntype: note\n[\s\S]*\n# Made Up Note\n/);
});

test("test list: mark, note, copy, back button", { ...PHONE, permissions: ["clipboard-read", "clipboard-write"] }, async (s) => {
  await s.page.getByRole("button", { name: "Test" }).tap();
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
  await s.page.getByRole("button", { name: "Test" }).tap();
  await s.page.getByText("2 of 9 marked").waitFor();
  await s.page.getByRole("button", { name: "Good" }).first().tap();
  await s.page.getByText("1 of 9 marked").waitFor();
  await s.page.getByRole("button", { name: "Close test list" }).tap();
  await s.page.getByRole("toolbar").waitFor();
});

test("copying blocked shows the text instead", PHONE, async (s) => {
  await s.page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("no"))));
  await s.page.getByRole("button", { name: "Test" }).tap();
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
  await s.page.getByRole("button", { name: "Test" }).click();
  await s.page.screenshot({ path: `${OUT}pc.png` });
  await s.page.getByRole("button", { name: "Close test list" }).click();
  // Tab leaves the note, so nobody gets stuck in it.
  await s.page.locator(".cm-line").first().click();
  await s.page.keyboard.press("Tab");
  assert.equal(await s.page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Link to a note");
});

test("200% text, tap sizes, contrast", PHONE, async (s) => {
  await s.page.screenshot({ path: `${OUT}phone.png` });
  for (const b of await s.page.getByRole("button").all()) {
    const r = await b.boundingBox();
    assert.ok(r.height >= 48 && r.width >= 44, `${await b.getAttribute("aria-label")} ${r.width}x${r.height}`);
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
      if (!n.data.trim()) continue;
      let bg = n.parentElement;
      while (bg && rgb(getComputedStyle(bg).backgroundColor)[3] === 0) bg = bg.parentElement;
      const [a, b] = [lum(getComputedStyle(n.parentElement).color), lum(getComputedStyle(bg ?? document.body).backgroundColor)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) out.push(`${n.data.slice(0, 20)} ${ratio.toFixed(2)}`);
    }
    return out;
  });
  assert.deepEqual(bad, []);
  await s.page.addStyleTag({ content: "html{font-size:200%}" });
  await s.page.waitForTimeout(200);
  await s.page.screenshot({ path: `${OUT}phone-200.png` });
  const wide = await s.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `sideways overflow ${wide}`);
  const [name, button] = await Promise.all([s.page.locator("h1"), s.page.getByRole("button", { name: "Test" })].map((l) => l.evaluate((e) => {
    const r = document.createRange();
    r.selectNodeContents(e);
    return { left: e.getBoundingClientRect().left, right: r.getBoundingClientRect().right };
  })));
  assert.ok(name.right <= button.left, "name and Test button don't overlap");
});

const only = process.argv[2];
const queue = tests.filter((t) => !only || t.name.includes(only));
const total = queue.length;
let failed = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let t; (t = queue.shift()); ) {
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
}));
await browser.close();
console.log(`${total - failed} of ${total} passed`);
process.exit(failed ? 1 : 0);
