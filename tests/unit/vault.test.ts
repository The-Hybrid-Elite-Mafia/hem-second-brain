import { describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JavaScript file
import { findKeys } from "../../scripts/check-keys.mjs";
import type { Batch, BinItem, StoredFile } from "../../src/device";
import { Entry } from "../../src/vault/entry";
import { readFields, setField, slowRead, stampUpdated } from "../../src/vault/head";
import { isGoodName, linkTarget, safeName, splitNote, titleOf } from "../../src/vault/note";
import { Saver } from "../../src/vault/saver";
import { findPart, headings, inlineTags, looksSecret, maskCode, rewriteLinks } from "../../src/vault/scan";
import { fieldOf } from "../../src/vault/schema";
import { fuzzy, search } from "../../src/vault/search";
import { starterNotes } from "../../src/vault/starters";
import { addTry, blankNote, checkFields, fillTemplate, latencyMs, mergeHead, missingForSolved, placeFor, rigFields, templateFiles } from "../../src/vault/templates";
import { type Store, Vault } from "../../src/vault/vault";
import { exportZip, readIncoming } from "../../src/vault/zip";
import { results } from "../../src/ui/testResults";

describe("note files", () => {
  const samples = [
    "", "no properties", "---\na: 1\n---\nbody", "---\r\na: 1\r\n---\r\nbody\r\n", "---\n---\n", "---\nnever closed",
    "\uFEFF---\na: 1\n---\n\nx", "text\n---\nnot: props\n---\n", "---\nodd:   'kept'  # note\nx: [1,2]\n---\n\n---\n",
  ];
  it.each(samples)("splitting and joining changes nothing: %j", (s) => {
    const { head, body } = splitNote(s);
    expect(head + body).toBe(s);
  });
  it("reads fields, and broken YAML gives nothing", () => {
    expect(readFields('---\ntags:\n  - a/b\nv: "4.10"\n---\n')).toEqual({ tags: ["a/b"], v: "4.10" });
    expect(readFields("---\na: [\n---\n")).toEqual({});
    expect(readFields("")).toEqual({});
  });
  it("only changes the updated line", () => {
    const head = "---\nodd:   'kept'  # note\r\nupdated: 2020-01-01T00:00:00\nzz: last_updated: no\n---\n";
    expect(stampUpdated(head, new Date(2026, 11, 25, 9, 5, 7))).toBe(head.replace("2020-01-01T00:00:00", "2026-12-25T09:05:07"));
    expect(stampUpdated("---\na: 1\n---\n", new Date())).toBe("---\na: 1\n---\n");
  });
  it("reads link parts and refuses bad file names", () => {
    expect(linkTarget("Note#Part|shown")).toEqual({ note: "Note", part: "Part", shown: "shown" });
    for (const bad of ["a/b", "a:b", "a?", "CON", "dot.", " ", "50%%", "a#b"]) expect(isGoodName(bad), bad).toBe(false);
    expect(isGoodName("2026-12-25 Crackle at 64")).toBe(true);
  });
  it("starter notes are honest and well formed", () => {
    const notes = starterNotes(new Date());
    expect(new Set(notes.map((n) => n.path.toLowerCase())).size).toBe(notes.length);
    for (const n of notes) {
      const f = readFields(splitNote(n.text).head);
      expect(f).toMatchObject({ type: "note", schema: 1, proof: "guess", ai_access: "allow" });
      for (const m of n.text.matchAll(/\[\[(.+?)\]\]/g)) expect(notes.some((x) => titleOf(x.path) === m[1])).toBe(true);
    }
    expect(blankNote(new Date())).toContain("tags: []");
  });
});

describe("saving", () => {
  const setup = (write: (p: string, t: string) => Promise<void>) => {
    const states: string[] = [];
    return { states, saver: new Saver(write, (s) => states.push(s), 300, 1000, 3000) };
  };
  it("saves after a pause, and every second during nonstop typing", async () => {
    vi.useFakeTimers();
    const write = vi.fn(async () => {});
    const { saver, states } = setup(write);
    saver.changed("a", () => "1");
    await vi.advanceTimersByTimeAsync(299);
    expect(write).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["saving", "saved"]);
    for (let i = 0; i < 22; i++) {
      saver.changed("a", () => `${i}`);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(write.mock.calls.length).toBeGreaterThanOrEqual(3);
    vi.useRealTimers();
  });
  it("keeps the newest text when typing continues during a slow save", async () => {
    let release = () => {};
    const disk: string[] = [];
    const { saver, states } = setup(async (_p, t) => {
      if (!disk.length) await new Promise<void>((r) => (release = r));
      disk.push(t);
    });
    saver.changed("a", () => "old");
    const first = saver.flush();
    saver.changed("a", () => "new");
    const all = [first, saver.flush(), saver.flush()];
    release();
    await Promise.all(all);
    expect(disk).toEqual(["old", "new"]);
    expect(states.at(-1)).toBe("saved");
  });
  it("never says saved after a failure, and tries again", async () => {
    vi.useFakeTimers();
    let ok = false;
    const { saver, states } = setup(async () => {
      if (!ok) throw new Error("disk full");
    });
    saver.changed("a", () => "x");
    expect(await saver.flush()).toBe(false);
    expect(states).toEqual(["saving", "failed"]);
    ok = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(states.at(-1)).toBe("saved");
    vi.useRealTimers();
  });
});

it("test results never claim a step nobody marked", () => {
  const text = results({ 0: { mark: "good" }, 1: { mark: "bad", note: "doubled" } }, ["fact"], new Date());
  expect(text).toContain("1. GOOD");
  expect(text).toContain("2. BAD");
  expect(text).toContain("Problem: doubled");
  expect(text.match(/NOT MARKED/g)).toHaveLength(7);
});

it("key check catches key shapes and lets placeholders through", () => {
  const long = "a1".repeat(20);
  for (const s of [`sk-ant-${long}`, `tvly-${long}`, `github_pat_${long}`, `ghp_${long}`, `APP_ACCESS_KEY=${long}`]) expect(findKeys("x.ts", s), s).not.toEqual([]);
  expect(findKeys(".env.example", "APP_ACCESS_KEY=placeholder")).toEqual([]);
  expect(findKeys("sub/.env", "")).toEqual(["Key file"]);
  expect(findKeys(".dev.vars", "")).toEqual(["Key file"]);
});

/** Storage in memory that can be told to fail. */
function memory(files: Record<string, string> = {}) {
  const f = new Map<string, StoredFile>(Object.entries(files).map(([path, text]) => [path, { path, text, changed: true, savedAt: 1 }]));
  const bin = new Map<string, BinItem>();
  const settings = new Map<string, unknown>();
  const m = {
    fail: false,
    f,
    apply: async (b: Batch) => {
      if (m.fail) throw new Error("disk full");
      b.remove?.forEach((p) => f.delete(p));
      b.write?.forEach((w) => f.set(w.path, { ...w, changed: true, savedAt: 2 }));
      b.toBin?.forEach((x) => bin.set(x.id, x));
      b.fromBin?.forEach((x) => bin.delete(x));
    },
    listFiles: async () => [...f.values()],
    listBin: async () => [...bin.values()],
    listAssets: async () => [],
    getSetting: async <T>(k: string) => settings.get(k) as T | undefined,
    setSetting: async (k: string, v: unknown) => void settings.set(k, v),
  } satisfies Store & Record<string, unknown>;
  return m;
}
const vaultOf = async (files: Record<string, string>) => {
  const store = memory(files);
  const vault = new Vault(store);
  await vault.load();
  return { store, vault };
};

describe("backup copies", () => {
  const setup = (write: (p: string, t: string) => Promise<void>, room = true) => {
    const copies = new Map<string, string>();
    const saver = new Saver(write, () => {}, 300, 1000, 3000, { keep: (p, t) => room && !!copies.set(p, t), drop: (p) => void copies.delete(p) });
    return { copies, saver };
  };
  it("is there before anything else happens, and goes away only after the real save", async () => {
    let done = () => {};
    const { copies, saver } = setup(() => new Promise((r) => (done = r)));
    saver.changed("a.md", () => "one");
    expect(copies.get("a.md")).toBe("one");
    const flushed = saver.flush();
    saver.changed("a.md", () => "two");
    done();
    await flushed;
    expect(copies.get("a.md")).toBe("two");
    const again = saver.flush();
    done();
    expect(await again).toBe(true);
    expect(copies.size).toBe(0);
  });
  it("stays when saving fails, and says so when there is no room for it", async () => {
    const bad = setup(async () => Promise.reject(new Error("disk full")));
    bad.saver.changed("a.md", () => "one");
    expect(await bad.saver.flush()).toBe(false);
    expect(bad.copies.get("a.md")).toBe("one");
    expect(bad.saver.safe).toBe(true);
    const none = setup(async () => Promise.reject(new Error("disk full")), false);
    none.saver.changed("a.md", () => "one");
    expect(await none.saver.flush()).toBe(false);
    expect(none.saver.safe).toBe(false);
  });
});

describe("properties", () => {
  const head = `---\nid: x1\nodd:   'kept'  # why\ntags:\n  - a/b # one\n  - c\nempty:\nver: "4.10"\nupdated: 2020-01-01T00:00:00\nlinks: ["[[A]]", b]\nlast: |\n  two\n  lines\n---\n`;
  it("changes only the field asked for", () => {
    expect(setField(head, "empty", "now set")).toBe(head.replace("empty:", "empty: now set"));
    expect(setField(head, "ver", "5.0", "version")).toBe(head.replace('"4.10"', '"5.0"'));
    expect(setField(head, "odd", "new")).toBe(head.replace("  'kept'  # why", "new  # why"));
    expect(setField(head, "tags", ["z"], "list")).toBe(head.replace("  - a/b # one\n  - c", "  - z"));
    expect(setField(head, "tags", [], "list")).toBe(head.replace("\n  - a/b # one\n  - c", " []"));
    expect(setField(head, "empty", undefined)).toBe(head.replace("empty:\n", ""));
    expect(setField(head, "last", null)).toBe(head.replace("last: |\n  two\n  lines", "last:"));
    expect(setField(head, "links", null)).toBe(head.replace(' ["[[A]]", b]', ""));
    expect(setField(head, "fresh", "[[A]]", "link")).toBe(head.replace(/---\n$/, 'fresh: "[[A]]"\n---\n'));
    expect(setField("", "a", "b")).toBe("---\na: b\n---\n");
    expect(setField("---\r\na: 1\r\n---\r\n", "b", ["x"], "list")).toBe("---\r\na: 1\r\nb:\r\n  - x\r\n---\r\n");
    expect(setField("---\n---\n", "a", 1, "number")).toBe("---\na: 1\n---\n");
  });
  it("refuses broken YAML and odd names instead of guessing", () => {
    expect(() => setField("---\na: [\n---\n", "b", "c")).toThrow(/Source mode/);
    expect(() => setField(head, "bad: name", "c")).toThrow();
  });
  it("writes values that read back exactly the same, also in strict YAML 1.1 terms", () => {
    const nasty = ["yes", "No", "on", "null", "~", "", "4.10", "1e3", "0x1F", "a: b", "a #b", "- x", "# x", "[[Note|shown]]", "it's", '"q"', "back\\slash", " lead", "trail ", "2026-12-25", "two\nlines", "@x", "*a", "&a", "!t", "%p", "{a}", "é ü 音", "https://example.com/a?b=c", "true", "-", "?", "a, b", "100%"];
    for (const v of nasty) {
      const h = setField(setField("---\nz: 1\n---\n", "a", v), "l", [v || "x", "end"], "list");
      expect(slowRead(h), JSON.stringify(v)).toEqual({ z: 1, a: v === "" ? null : v, l: [v || "x", "end"] });
      expect(readFields(h), JSON.stringify(v)).toEqual(slowRead(h));
    }
    expect(setField("", "mid_side", "yes", "choice")).toContain('"yes"');
  });
  it("the quick reader agrees with the full one", () => {
    const heads = [head, "---\na: 010\nb: .5\nc: +1\n---\n", "---\na: 1\na: 2\n---\n", "---\na:\n  b: 1\n---\n", "---\na:\n- x\n- 2\n---\n", "---\n# note\na: b\n---\n", '---\na: "x\\ty"\n---\n', "---\na: 12345678901234567890\n---\n", "---\na:\n  - \n---\n", "---\na: b\n  c\n---\n", "---\njust text\n---\n", ...templateFiles(new Date()).map((t) => splitNote(t.text).head)];
    for (const h of heads) expect(readFields(h), h).toEqual(slowRead(h));
  });
});

describe("reading note text", () => {
  it("skips code", () => {
    const t = "# A\n```\n# no\n[[No]] #no\n```\n`[[No]] #no` [[Yes]] #yes #12 a#no\n~~~\n# open to the end";
    expect(maskCode(t)).toHaveLength(t.length);
    expect(headings(t).map((h) => h.text)).toEqual(["A"]);
    expect(inlineTags(t)).toEqual(["yes"]);
    expect(rewriteLinks(t, () => "X")).toBe(t.replace("[[Yes]]", "[[X]]"));
  });
  it("finds headings and blocks for links", () => {
    const t = "# One\n\ntext\nlast ^abc\n\n## Two: parts #\n";
    expect(findPart(t, "Two parts")).toBe(t.indexOf("## Two"));
    expect(findPart(t, "One#Two parts")).toBe(t.indexOf("## Two"));
    expect(findPart(t, "^ABC")).toBe(t.indexOf("last"));
    expect(findPart(t, "nope")).toBe(-1);
  });
  it("warns about serial and key shapes, not normal notes", () => {
    for (const s of ["AB12-CD34-EF56-GH78", "Serial: 12345-abcde", "license key = X9X9X9X9", `sk-ant-${"a".repeat(10)}`]) expect(looksSecret(s), s).toBe(true);
    for (const s of ["buffer 64-128-256-512", "2026-12-25", "PRO-Q-FOUR-BAND", "Save the serial number in your account", "password reset page", blankNote(new Date())]) expect(looksSecret(s), s).toBe(false);
  });
});

describe("the vault", () => {
  it("finds notes by path, name and alias", async () => {
    const { vault } = await vaultOf({ "A/Made Up EQ.md": "---\naliases:\n  - MuEQ\n---\n", "B/x.md": "" });
    for (const q of ["made up eq", "MUEQ", "a/made up eq", "Made Up EQ.md"]) expect(vault.find(q)?.path, q).toBe("A/Made Up EQ.md");
    expect(vault.find("nope")).toBeUndefined();
  });
  it("rename updates every kind of link and nothing else", async () => {
    const other = '---\nplugin: "[[old eq]]"\n---\n[[Old EQ]] [[Old EQ#Part|shown]] ![[Old EQ]] [[A/Old EQ]] [[OEQ]] [[Old EQ 2]] `[[Old EQ]]`\n| [[Old EQ\\|cell]] |';
    const { vault, store } = await vaultOf({ "A/Old EQ.md": "---\naliases:\n  - OEQ\n---\n# Old EQ\nsee [[Old EQ]]", "n.md": other, "z.md": "nothing" });
    const plan = vault.planMove([["A/Old EQ.md", "B/New EQ.md"]]);
    expect([...plan.linked.keys()].sort()).toEqual(["A/Old EQ.md", "n.md"]);
    await vault.applyMove(plan);
    expect(store.f.get("n.md")!.text).toBe('---\nplugin: "[[New EQ]]"\n---\n[[New EQ]] [[New EQ#Part|shown]] ![[New EQ]] [[B/New EQ]] [[OEQ]] [[Old EQ 2]] `[[Old EQ]]`\n| [[New EQ\\|cell]] |');
    expect(store.f.get("B/New EQ.md")!.text).toContain("# New EQ\nsee [[New EQ]]");
    expect(store.f.has("A/Old EQ.md")).toBe(false);
    expect(store.f.get("z.md")!.savedAt).toBe(1);
  });
  it("refuses clashes, allows a change of case", async () => {
    const { vault, store } = await vaultOf({ "a.md": "1", "B/c.md": "2" });
    expect(() => vault.planMove([["a.md", "b/C.md"]])).toThrow(/already/);
    expect(vault.nameProblem("C")).toMatch(/already/);
    await expect(vault.create("", "A", "x")).rejects.toThrow(/already/);
    await vault.applyMove(vault.planMove([["a.md", "A.md"]]));
    expect([...store.f.keys()].sort()).toEqual(["A.md", "B/c.md"]);
    expect(await vault.create("b", "new", "x")).toBe("B/new.md");
  });
  it("a failed save changes nothing on screen either", async () => {
    const { vault, store } = await vaultOf({ "a.md": "1" });
    store.fail = true;
    await expect(vault.remove(["a.md"])).rejects.toThrow("disk full");
    await expect(vault.applyMove(vault.planMove([["a.md", "b.md"]]))).rejects.toThrow("disk full");
    expect([...vault.entries.keys()]).toEqual(["a.md"]);
    expect(vault.bin).toEqual([]);
  });
  it("delete and restore bring back the same text, and never replace a newer note", async () => {
    const { vault, store } = await vaultOf({ "F/a.md": "first" });
    const ids = await vault.remove(["F/a.md"]);
    await vault.write("F/a.md", "late save");
    expect(store.f.size).toBe(0);
    await vault.create("F", "a", "second");
    expect(await vault.restore(ids)).toEqual(["F/a (restored).md"]);
    expect(store.f.get("F/a (restored).md")!.text).toBe("first");
    expect(store.f.get("F/a.md")!.text).toBe("second");
    expect(vault.bin).toEqual([]);
  });
  it("moves and deletes folders with everything in them", async () => {
    const { vault, store } = await vaultOf({ "F/a.md": "[[F/G/b]]", "F/G/b.md": "b", "FF/c.md": "c" });
    await vault.applyFolderMove("F", "H", vault.planFolderMove("F", "H"));
    expect([...store.f.keys()].sort()).toEqual(["FF/c.md", "H/G/b.md", "H/a.md"]);
    expect(store.f.get("H/a.md")!.text).toBe("[[H/G/b]]");
    expect(() => vault.planFolderMove("H", "H/x")).toThrow(/itself/);
    expect(() => vault.planFolderMove("H", "ff")).toThrow(/already/);
    await vault.removeFolder("H");
    expect([...store.f.keys()]).toEqual(["FF/c.md"]);
    expect(vault.bin).toHaveLength(2);
  });
  it("counts tags once per note, with parents", async () => {
    const { vault } = await vaultOf({ "a.md": "---\ntags:\n  - plugin/eq\n---\n#Plugin/EQ #idea", "b.md": "#plugin/comp" });
    expect(vault.tagCounts()).toEqual([{ name: "idea", count: 1 }, { name: "plugin", count: 2 }, { name: "plugin/comp", count: 1 }, { name: "plugin/eq", count: 1 }]);
  });
});

describe("zip", () => {
  const files = { "Home.md": "x", "A/B/é 音.md": "---\r\na: 1\r\n---\r\n\uFEFFodd  \n\n", "Inbox/empty.md": "" };
  it("export then import gives back every byte", async () => {
    const { vault } = await vaultOf(files);
    const zip = exportZip(vault.notes);
    const { notes, skipped } = readIncoming([{ name: "v.zip", bytes: zip }]);
    expect(skipped).toEqual([]);
    expect(Object.fromEntries(notes.map((n) => [n.path, n.text]))).toEqual(files);
    const again = await vaultOf({ "Home.md": "different", "A/B/é 音.md": files["A/B/é 音.md"] });
    expect(await again.vault.importNotes(notes)).toEqual({ added: 2, same: 1, renamed: 1 });
    expect(again.store.f.get("Home.md")!.text).toBe("different");
    expect(again.store.f.get("Home (imported).md")!.text).toBe("x");
  });
  it("leaves out what isn't a note and says why", () => {
    const enc = new TextEncoder();
    const r = readIncoming([{ name: "n.md", bytes: enc.encode("hi") }, { name: "bad.zip", bytes: enc.encode("no") }, { name: "latin.md", bytes: new Uint8Array([0xe9, 0x20]) }, { name: "p.png", bytes: new Uint8Array() }]);
    expect(r.notes).toEqual([{ path: "Inbox/n.md", text: "hi" }]);
    expect(r.skipped.map((s) => s.path)).toEqual(["bad.zip", "Inbox/latin.md", "p.png"]);
  });
});

describe("search", () => {
  const at = (path: string, text: string) => new Entry(path, text, 1);
  const notes = [
    at("Plugins/Alpha.md", '---\ntags:\n  - plugin/eq\nowned: true\nmaker: Made Up Audio\nrating: 4\nformats:\n  - vst3\nempty:\n---\n# Alpha\ncut the low end\nboost air'),
    at("Problems/Beta.md", "# Beta\ncrackle at low buffer\n## Fix\nraise buffer"),
    at("Inbox/Gamma.md", "low\nend alpha"),
  ];
  const find = (q: string) => search(notes, q).map((h) => h.entry.title).sort().join();
  it.each([
    ["low", "Alpha,Beta,Gamma"], ["low end", "Alpha,Gamma"], ['"low end"', "Alpha"], ["low -crackle", "Alpha,Gamma"], ["crackle OR air", "Alpha,Beta"],
    ["file:beta", "Beta"], ["path:problems", "Beta"], ["tag:plugin", "Alpha"], ["tag:#plugin/eq", "Alpha"], ["#plugin", "Alpha"], ["tag:plug", ""],
    ["line:(low end)", "Alpha"], ["section:(crackle raise)", ""], ["section:(fix raise)", "Beta"], ["[owned:true]", "Alpha"], ["[owned]", "Alpha"], ["[owned:tr]", ""],
    ["[maker:made up]", "Alpha"], ["[formats:vst3]", "Alpha"], ["-[owned]", "Beta,Gamma"], ["[rating:4] -file:beta", "Alpha"], ["", ""], ["OR", ""], ["tag:", ""], ["(", ""], ['"', ""],
  ])("%s", (q, want) => expect(find(q)).toBe(want));
  it("puts the name first and shows the lines", () => {
    const hits = search(notes, "alpha");
    expect(hits[0]!.entry.title).toBe("Alpha");
    expect(hits[1]!.lines).toEqual([{ pos: 4, text: "end alpha" }]);
  });
  it("fuzzy matching", () => {
    expect(fuzzy("crdr", "Crackles or dropouts")).toBeGreaterThan(0);
    expect(fuzzy("zz", "Crackles")).toBe(-1);
    expect(fuzzy("home", "Home")).toBeGreaterThan(fuzzy("home", "At home"));
  });
  it("2,000 notes in well under the target", () => {
    const head = blankNote(new Date()).replace(/nte_\w+/, "nte_same");
    const many = Array.from({ length: 2000 }, (_, i) => at(`N/${i}.md`, `${head}# ${i}\n${"made up words about levels ".repeat(60)}\nitem ${i}`));
    search(many, "warm up");
    const t = performance.now();
    expect(search(many, "levels item 1999 -nothing")).toHaveLength(1);
    const ms = performance.now() - t;
    console.log(`search over 2,000 notes: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(150);
  });
});

describe("templates", () => {
  const now = new Date(2026, 11, 25, 11, 5);
  const tpl = (n: string) => templateFiles(now).find((t) => t.path === `Templates/${n}.md`)!.text;
  it("match the plan's rules", () => {
    for (const t of templateFiles(now)) {
      const f = readFields(splitNote(t.text).head);
      expect(f.proof).toBe("guess");
      for (const [k, v] of Object.entries(f)) if (v !== null && !["id", "type", "schema", "created", "updated", "proof", "ai_access", "status"].includes(k)) expect(v, k).toEqual([]);
    }
  });
  it("fill a problem log from the rig, by copying", () => {
    const rig = new Entry("My Rig.md", '---\ntype: rig\nmain_daw: "[[Example DAW]]"\ndaw_version: "1.10"\nos: Windows 11\ndriver:\ndefault_buffer_samples: 64\n---\n', 1);
    const text = fillTemplate(tpl("Troubleshooting Log"), "Crackles $& at 64", now, { ...rigFields(rig), problem_kind: "crackle", date_opened: "2026-12-25" });
    const f = readFields(splitNote(text).head);
    expect(f).toMatchObject({ type: "problem", status: "open", daw: "[[Example DAW]]", daw_version: "1.10", os: "Windows 11", buffer_samples: 64, driver: null, sample_rate_hz: null, tags: ["problem/crackle"] });
    expect(text).toContain("# Crackles $& at 64\n");
    expect(f.id).toMatch(/^prb_\w{16}$/);
  });
  it("puts notes where the plan says", () => {
    expect(placeFor("plugin", "EQ", now, { maker: "Made: Up" })).toEqual({ folder: "Plugins/Made Up", name: "EQ" });
    expect(placeFor("plugin", "EQ", now)).toEqual({ folder: "Plugins", name: "EQ" });
    expect(placeFor("problem", "Crackle", now)).toEqual({ folder: "Problems/2026", name: "2026-12-25 Crackle" });
    expect(placeFor("workflow", "Clean up", now, { daw: "[[Example DAW|x]]" })).toEqual({ folder: "Workflows/Example DAW", name: "Clean up" });
    expect(safeName("a/b: c?  ")).toBe("a b c");
  });
  it("merging a template never replaces what is there", () => {
    const head = "---\nid: keep\ntype: note\ntags:\n  - mine\nmaker: Mine\nproof: tested\n---\n";
    const f = readFields(mergeHead(head, fillTemplate(tpl("Plugin Spec"), "x", now, { category: "eq" })));
    expect(f).toMatchObject({ id: "keep", type: "plugin", maker: "Mine", proof: "tested", tags: ["mine", "plugin/eq"], category: "eq" });
  });
  it("solved needs a fix, a date and a try that worked", () => {
    const body = splitNote(tpl("Troubleshooting Log")).body;
    expect(missingForSolved({}, body)).toHaveLength(3);
    const tried = addTry(addTry(body, "11:10", "Buffer 64 | 128", "No change"), "11:12", "Bypass", "Worked");
    expect(tried).toContain("|---|---|---|\n| 11:10 | Buffer 64 \\| 128 | No change |\n| 11:12 | Bypass | Worked |\n\n## Cause");
    expect(missingForSolved({ fix: "x", date_solved: "2026-12-25" }, tried)).toEqual([]);
    expect(missingForSolved({ fix: "x", date_solved: "y" }, addTry("## Other\n| Worked |\n", "1", "a", "No change"))).toHaveLength(1);
    expect(addTry("text", "1", "a", "Worked")).toBe("text\n\n## What I tried\n\n| Time | Change (one at a time) | Result |\n|---|---|---|\n| 1 | a | Worked |\n");
  });
  it("smart checks", () => {
    expect(checkFields({ latency_samples: 64 }, "")).toHaveLength(1);
    expect(checkFields({ format_used: "au", formats: ["vst3"] }, "Windows 11")).toHaveLength(2);
    expect(latencyMs({ latency_samples: 64, latency_sample_rate_hz: 48000 })).toBeCloseTo(1.333, 3);
    expect(fieldOf("my_link", "[[A]]").kind).toBe("link");
  });
});
