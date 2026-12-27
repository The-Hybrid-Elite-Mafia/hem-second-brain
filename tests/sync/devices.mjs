// A made-up phone and a made-up PC, both in a real browser, syncing through the real server code with a stand-in GitHub.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { browser, device, note, PC, PHONE, PNG } from "./device.mjs";
import { KEY, startGitHub, startServer } from "./server.mjs";
const { unzipSync } = createRequire(import.meta.url)("fflate");

const OUT = new URL("../screen/out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const tests = [];
const test = (name, run) => tests.push({ name, run });

test("first sync: backup first, made-up note first, then both devices are the same", async (w) => {
  const pc = await w.device(PC);
  await pc.import({ "Made up A.md": note("nte_a", "# Made up A\n\nfrom the PC\n"), ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Many ${i}.md`, note(`nte_m${i}`, `é ${i}\r\n`)])) });
  const dl = await pc.login();
  assert.equal(w.hub.log.filter((l) => l.startsWith("POST")).length, 0, "nothing sent before the backup");
  const zip = unzipSync(readFileSync(await dl.path()));
  assert.ok(zip["HEM Vault/Inbox/Made up A.md"]);
  await pc.page.screenshot({ path: `${OUT}sync-backup.png` });
  await pc.btn("2. The zip is in Downloads. Start sync").click();
  await pc.state("synced");
  const test = w.hub.log.findIndex((l) => l.startsWith("DELETE") && l.endsWith("hem-sync-test"));
  const real = w.hub.log.findIndex((l) => l.startsWith("PATCH") && l.endsWith("/main"));
  assert.ok(test > -1 && test < real, "the made-up note goes first");
  const phone = await w.device(PHONE);
  await phone.start();
  assert.ok(w.hub.log.some((l) => l.includes("/zipball/")), "many notes come as one zip");
  await pc.sync();
  await pc.page.waitForTimeout(600);
  const [a, b] = [await pc.files(), await phone.files()];
  assert.deepEqual(b, a);
  assert.deepEqual(Object.keys(a).filter((p) => / \(\d\)/.test(p)), [], "starter notes are not doubled");
  const { "README.md": _, ...there } = w.hub.files();
  assert.deepEqual(Object.fromEntries(Object.entries(a).filter(([p]) => p !== "README.md")), there);
});

test("the private folder goes to the private repo and the other device, and its notes are closed to AI", async (w) => {
  const FOLDER = "Hybrid's Private Folder";
  const pc = await w.device(PC);
  await pc.start();
  await pc.btn(`Menu for ${FOLDER}`).click();
  await pc.btn("New note here").click();
  await pc.page.getByRole("textbox", { name: `Name, in ${FOLDER}` }).fill("Made up secret");
  await pc.btn("Make note").click();
  await pc.page.locator(".cm-content").waitFor();
  await pc.sync();
  await w.arrives(`${FOLDER}/Made up secret.md`, "ai_access: never");
  const phone = await w.device(PHONE);
  await phone.start();
  await phone.open(`${FOLDER}/Made up secret.md`);
  assert.match((await phone.files())[`${FOLDER}/Made up secret.md`], /ai_access: never/);
});

test("check 1: no internet, edit, force-close, open: nothing lost, and it syncs later", async (w) => {
  const pc = await w.device(PC);
  await pc.import({ "Made up A.md": note("nte_a", "one\n\ntwo\n") });
  await pc.start();
  const phone = await w.device(PHONE);
  await phone.start();
  await phone.page.evaluate(() => navigator.serviceWorker.ready);
  await phone.page.waitForTimeout(500);
  await phone.open("Inbox/Made up A.md");
  await phone.ctx.setOffline(true);
  await phone.type("one", " typed with no internet");
  await phone.page.close({ runBeforeUnload: false });
  phone.page = await phone.ctx.newPage();
  await phone.page.goto(`${w.url}#/Inbox/Made%20up%20A.md`);
  await phone.page.getByText("one typed with no internet").waitFor();
  await phone.page.locator('[data-sync="offline"]').waitFor({ state: "attached" });
  assert.match((await phone.page.evaluate(() => document.querySelector("[data-sync]").textContent)), /Waiting for internet/);
  await pc.open("Inbox/Made up A.md");
  await pc.type("two", " from the PC");
  await pc.sync();
  await w.arrives("Inbox/Made up A.md", "from the PC");
  await phone.ctx.setOffline(false);
  await phone.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await phone.page.locator('[data-sync="synced"]').waitFor({ state: "attached" });
  assert.match(w.hub.files()["Inbox/Made up A.md"], /one typed with no internet\n\ntwo from the PC\n/);
  await phone.page.getByText("two from the PC").waitFor();
});

test("check 2: the same line changed on both: both kept, and he picks", async (w) => {
  const pc = await w.device(PC);
  await pc.import({ "Made up A.md": note("nte_a", "one\n\ntwo\n") });
  await pc.start();
  const phone = await w.device(PHONE);
  await phone.start();
  await phone.open("Inbox/Made up A.md");
  await phone.ctx.setOffline(true);
  await phone.type("two", " by phone");
  await phone.page.locator('[data-save="saved"]').waitFor({ state: "attached" });
  await pc.open("Inbox/Made up A.md");
  await pc.type("two", " by PC");
  await pc.page.waitForTimeout(100);
  await pc.sync();
  await w.arrives("Inbox/Made up A.md", "by PC");
  await phone.ctx.setOffline(false);
  await phone.sync();
  await phone.state("choose");
  assert.match(w.hub.files()["Inbox/Made up A.md"], /two by PC/);
  assert.match((await phone.files())["Inbox/Made up A.md"], /two by phone/);
  await phone.btn("Pick").tap();
  await phone.page.getByText("two by PC").waitFor();
  assert.equal(await phone.btn("Save this note").isDisabled(), true);
  await phone.page.screenshot({ path: `${OUT}sync-conflict-phone.png` });
  // Closing the app keeps the choice waiting.
  await phone.page.reload();
  await phone.state("choose");
  await phone.page.getByLabel("Keep both, one under the other").check();
  await phone.btn("Save this note").tap();
  await phone.page.getByText("No conflicts.").waitFor();
  await phone.state("synced");
  await pc.sync();
  await pc.page.getByText("two by phone").waitFor();
  assert.match(w.hub.files()["Inbox/Made up A.md"], /two by PC\ntwo by phone\n/);
});

test("a change from the other device comes into the open note while typing", async (w) => {
  const pc = await w.device(PC);
  await pc.import({ "Made up A.md": note("nte_a", "one\n\ntwo\n\nthree\n", "maker: Old maker\n") });
  await pc.start();
  await pc.open("Inbox/Made up A.md");
  await pc.type("three", " typing");
  const before = w.hub.files()["Inbox/Made up A.md"];
  w.hub.push({ "Inbox/Made up A.md": before.replace("one", "one, changed elsewhere\nand a new line").replace("Old maker", "New maker") });
  await pc.sync();
  // Keeps typing the whole time.
  for (const c of " while the sync runs") {
    await pc.page.keyboard.type(c);
    await pc.page.waitForTimeout(25);
  }
  await pc.page.getByText("one, changed elsewhere").waitFor();
  await pc.page.keyboard.type(" and after");
  await pc.page.locator('[data-save="saved"]').waitFor({ state: "attached" });
  const now = (await pc.files())["Inbox/Made up A.md"];
  assert.match(now, /one, changed elsewhere\nand a new line\n\ntwo\n\nthree typing while the sync runs and after\n/);
  assert.match(now, /maker: New maker/);
  await pc.page.keyboard.press("Control+z");
  await pc.page.getByText("and a new line").waitFor();
});

test("words that come back after a reload don't write over a newer note", async (w) => {
  const pc = await w.device(PC);
  const start = note("nte_a", "one\n\ntwo\n");
  await pc.import({ "Made up A.md": start });
  // As if the page died mid-save and a newer version came in from the other device since.
  await pc.page.goto(`${w.url}api/status`);
  const newer = start.replace("two", "two, newer from the phone");
  await pc.page.evaluate(([from, newer]) => {
    localStorage.setItem("hem-draft:Inbox/Made up A.md", JSON.stringify({ draft: 2, from, text: from.replace("two", "two, old words") }));
    return new Promise((ok) => { const r = indexedDB.open("hem-second-brain"); r.onsuccess = () => { const t = r.result.transaction("files", "readwrite"); t.objectStore("files").put({ path: "Inbox/Made up A.md", text: newer, changed: true, savedAt: 1 }); t.oncomplete = () => (r.result.close(), ok()); }; });
  }, [start, newer]);
  await pc.page.goto(`${w.url}#home`);
  await pc.page.getByText("Got back the last words you typed").waitFor();
  const f = await pc.files();
  assert.equal(f["Inbox/Made up A.md"], newer);
  assert.match(f["Inbox/Made up A (words that came back).md"], /two, old words/);
});

test("deleted here and edited there comes back; many deletes ask first", async (w) => {
  const pc = await w.device(PC);
  await pc.import(Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`Made up ${i}.md`, note(`nte_${i}`, `text ${i}\n`)])));
  await pc.start();
  const f = w.hub.files();
  w.hub.push({ ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Inbox/Made up ${i}.md`, null])), "Inbox/Made up 12.md": f["Inbox/Made up 12.md"] + "edited\n" });
  await pc.open("Inbox/Made up 12.md");
  await pc.page.getByRole("button", { name: "More" }).last().click();
  await pc.btn("Delete this note").click();
  await pc.state("deletes");
  assert.ok((await pc.files())["Inbox/Made up 3.md"]);
  await pc.btn("Look").click();
  await pc.page.screenshot({ path: `${OUT}sync-deletes.png` });
  await pc.btn("Bring them back").click();
  await pc.state("synced");
  assert.match(w.hub.files()["Inbox/Made up 3.md"], /text 3/);
  assert.match((await pc.files())["Inbox/Made up 12.md"], /edited/);
});

test("pictures: add, see, sync, export, list, delete", async (w) => {
  const pc = await w.device(PC);
  await pc.import({ "Made up A.md": note("nte_a", "one\n\ntwo\n") });
  await pc.start();
  await pc.open("Inbox/Made up A.md");
  await pc.type("one", "");
  await pc.page.keyboard.press("Enter");
  const [pick] = await Promise.all([pc.page.waitForEvent("filechooser"), pc.btn("Add a picture or file").click()]);
  await pick.setFiles([{ name: "made up shot.png", mimeType: "image/png", buffer: PNG }]);
  await pc.page.getByText("made up shot.png").waitFor();
  await pc.page.locator(".cm-line", { hasText: "two" }).click();
  await pc.page.waitForFunction(() => document.querySelector(".cm-picture img")?.naturalWidth === 320);
  // Pasted, and something that only pretends to be a picture.
  await pc.page.evaluate((b) => {
    const d = new DataTransfer();
    d.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], "image.png", { type: "image/png" }));
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
  }, PNG.toString("base64"));
  await pc.page.getByText("picture.png").waitFor();
  const [pick2] = await Promise.all([pc.page.waitForEvent("filechooser"), pc.btn("Add a picture or file").click()]);
  await pick2.setFiles([{ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("<svg onload=alert(1)>") }]);
  await pc.page.getByText("only PNG, JPG, WebP, GIF and PDF").first().waitFor();
  await pc.sync();
  await pc.page.waitForTimeout(300);
  await pc.state("synced");
  const shot = Object.keys(w.hub.files()).filter((p) => p.startsWith("Attachments/"));
  assert.equal(shot.length, 2);
  assert.deepEqual(w.hub.bytes(shot.find((p) => p.includes("shot"))), PNG);
  const phone = await w.device(PHONE);
  await phone.start();
  await phone.open("Inbox/Made up A.md");
  await phone.page.waitForFunction(() => document.querySelector(".cm-picture img")?.naturalWidth === 320);
  await pc.go("#settings");
  const [dl] = await Promise.all([pc.page.waitForEvent("download"), pc.btn("Export Vault as .zip").click()]);
  assert.deepEqual(Buffer.from(unzipSync(readFileSync(await dl.path()))[`HEM Vault/${shot.find((p) => p.includes("shot"))}`]), PNG);
  await pc.page.getByRole("button", { name: /^Delete .*shot/ }).click();
  await pc.page.getByText("A note still shows it.").waitFor();
  await pc.btn("Delete").click();
  await pc.page.getByRole("button", { name: /^Delete .*shot/ }).waitFor({ state: "detached" });
  await pc.sync();
  for (let i = 0; i < 80 && Object.keys(w.hub.files()).filter((p) => p.startsWith("Attachments/")).length > 1; i++) await pc.page.waitForTimeout(100);
  assert.equal(Object.keys(w.hub.files()).filter((p) => p.startsWith("Attachments/")).length, 1);
});

test("older versions: from this device and from GitHub", async (w) => {
  const pc = await w.device(PC);
  await pc.import({ "Made up A.md": note("nte_a", "first words\n") });
  await pc.start();
  await pc.open("Inbox/Made up A.md");
  await pc.type("first words", ", then more");
  await pc.sync();
  await w.arrives("Inbox/Made up A.md", "then more");
  await pc.page.getByRole("button", { name: "More" }).last().click();
  await pc.btn("Older versions of this note").click();
  await pc.page.getByRole("button", { name: /^Before / }).first().waitFor();
  const hub = pc.page.getByRole("button", { name: /Sync from the PC/ });
  await hub.nth(1).click();
  await pc.page.locator("dialog pre", { hasText: "first words" }).waitFor();
  await pc.page.screenshot({ path: `${OUT}sync-versions.png` });
  await pc.btn("Bring this back").click();
  await pc.page.getByText("The older version is back.").waitFor();
  assert.match((await pc.files())["Inbox/Made up A.md"], /first words\n$/);
  await pc.page.locator("[role=status]").getByRole("button", { name: "Undo" }).click();
  await pc.page.getByText("first words, then more").waitFor();
});

test("log out, wrong key, repo not private, GitHub key ending", async (w) => {
  const pc = await w.device(PC);
  await pc.start();
  w.hub.private = false;
  await pc.sync();
  await pc.state("problem");
  await pc.page.getByText("the notes repo is not private").first().waitFor();
  w.hub.private = true;
  w.hub.expires = new Date(Date.now() + 5 * 86400_000).toISOString().replace("T", " ").replace(/\..*/, " UTC");
  await pc.btn("Try again").click();
  await pc.state("synced");
  await pc.page.getByText(/The GitHub key ends in [56] days/).waitFor();
  await pc.btn("What to do").click();
  await pc.btn("OK").click();
  await pc.go("#settings");
  await pc.btn("Log out all devices").click();
  await pc.btn("Log out all").click();
  await pc.state("login");
  await pc.page.getByLabel("Access key").fill("not the key");
  await pc.page.getByRole("region", { name: "Sync" }).getByRole("button", { name: "Log in" }).click();
  await pc.page.getByText("That isn't the access key. 4 tries left.").waitFor();
  assert.ok(Object.keys(await pc.files()).length > 5, "notes stay");
  await pc.page.getByLabel("Access key").fill(KEY);
  await pc.page.getByRole("region", { name: "Sync" }).getByRole("button", { name: "Log in" }).click();
  await pc.state("synced");
});

const only = process.argv[2];
const start = Number(process.env.PORT ?? 8820);
const queue = tests.filter((t) => !only || t.name.includes(only)).map((t, i) => ({ ...t, port: start + i * 2 }));
const total = queue.length;
let failed = 0;
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let t; (t = queue.shift()); ) {
      const hub = await startGitHub(t.port + 1);
      const at = Date.now();
      let server;
      const devices = [];
      try {
        server = await startServer(t.port, { GITHUB_API: `http://127.0.0.1:${t.port + 1}` });
        const w = { hub, url: server.url, arrives: async (p, text) => { for (let i = 0; !hub.files()[p]?.includes(text); i++) { if (i > 80) throw new Error(`"${text}" never got to GitHub`); await new Promise((r) => setTimeout(r, 100)); } }, device: async (o) => (devices.push(await device(server, o)), devices.at(-1)) };
        await t.run(w);
        assert.deepEqual(devices.flatMap((d) => d.problems), []);
        console.log(`PASS ${t.name} (${Date.now() - at} ms)`);
      } catch (e) {
        failed++;
        console.log(`FAIL ${t.name}\n   ${String(e.stack).split("\n").slice(0, 16).join("\n   ")}\n   states: ${await Promise.all(devices.map((d) => d.page.evaluate(() => document.querySelector("[data-sync]")?.dataset.sync + " | " + [...document.querySelectorAll("[role=status],[role=alert]")].map((x) => x.textContent).join(" / ")).catch(() => "?")))}`);
        await Promise.all(devices.map((d, i) => d.page.screenshot({ path: `${OUT}fail-sync-${t.name.slice(0, 20).replace(/\W+/g, "-")}-${i}.png` }).catch(() => {})));
      } finally {
        await Promise.all(devices.map((d) => d.ctx.close()));
        server?.stop();
        hub.close();
      }
    }
  }),
);
await browser.close();
console.log(`${total - failed} of ${total} passed`);
process.exit(failed ? 1 : 0);
