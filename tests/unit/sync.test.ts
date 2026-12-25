import { describe, expect, it } from "vitest";
import type { Asset, Batch, BinItem, StoredFile, SyncedRow } from "../../src/device";
import type { Api, FileChange } from "../../src/sync/api";
import { SyncError } from "../../src/sync/api";
import { Sync } from "../../src/sync/engine";
import { gitSha } from "../../src/sync/files";
import { mergeNote, sameButId } from "../../src/sync/merge";
import { planSync } from "../../src/sync/plan";
import { readFields, setField } from "../../src/vault/head";
import { splitNote } from "../../src/vault/note";
import { Saver } from "../../src/vault/saver";
import { Vault } from "../../src/vault/vault";

const note = (id: string, body: string, extra = "") => `---\nid: ${id}\ntype: note\ntags: []\nupdated: 2026-01-01T00:00:00\n${extra}---\n${body}`;

describe("merging one note", () => {
  const base = note("a", "one\ntwo\nthree\nfour\n", "maker: Old\nrating: 1\n");
  const edit = (from: string, to: string, t = base) => t.replace(from, to);
  it("keeps changes on different lines, also next to each other", () => {
    expect(mergeNote(base, edit("two", "TWO"), edit("three", "THREE"))).toEqual({ text: edit("two", "TWO", edit("three", "THREE")), clashes: [] });
    expect(mergeNote(base, edit("two\n", ""), edit("four", "FOUR")).text).toBe(edit("two\n", "", edit("four", "FOUR")));
  });
  it("keeps both when both add at the same place", () => {
    const r = mergeNote(base, `${base}mine\n`, `${base}theirs\n`);
    expect(r).toEqual({ text: `${base}theirs\nmine\n`, clashes: [] });
    expect(mergeNote(base, `${base}mine`, `${base}theirs`).text).toBe(`${base}theirs\nmine`);
    expect(mergeNote(base, `${base}same\nmore\n`, `${base}same\n`).text).toBe(`${base}same\nmore\n`);
  });
  it("asks when the same line changed, and follows the pick", () => {
    const [l, r] = [edit("two", "mine"), edit("two", "theirs")];
    const m = mergeNote(base, l, r);
    expect(m.clashes).toEqual([{ field: "", title: "Text", local: "mine", remote: "theirs", canKeepBoth: true }]);
    expect(mergeNote(base, l, r, ["remote"]).text).toBe(r);
    expect(mergeNote(base, l, r, ["both"]).text).toBe(edit("two", "theirs\nmine"));
  });
  it("asks when one deleted a line that the other changed", () => {
    expect(mergeNote(base, edit("two\n", ""), edit("two", "theirs")).clashes).toHaveLength(1);
  });
  it("merges fields one by one and lists together", () => {
    const l = edit("maker: Old", "maker: Mine").replace("tags: []", "tags:\n  - x\n  - mine").replace("01T00", "01T09");
    const r = edit("rating: 1", "rating: 5").replace("tags: []", "tags:\n  - theirs\n  - x").replace("01T00", "01T08");
    const m = mergeNote(base, l, r);
    expect(m.clashes).toEqual([]);
    expect(readFields(splitNote(m.text).head)).toMatchObject({ maker: "Mine", rating: 5, tags: ["x", "mine", "theirs"], updated: "2026-01-01T09:00:00" });
    const c = mergeNote(base, edit("maker: Old", "maker: Mine"), edit("maker: Old", "maker: Theirs"));
    expect(c.clashes).toMatchObject([{ field: "maker", local: "Mine", remote: "Theirs", canKeepBoth: false }]);
    expect(mergeNote(base, edit("maker: Old", "maker: Mine"), edit("maker: Old", "maker: Theirs"), ["remote"]).text).toContain("maker: Theirs");
  });
  it("a tag taken out on one device stays out", () => {
    const b = base.replace("tags: []", "tags:\n  - a\n  - b");
    expect(readFields(splitNote(mergeNote(b, b.replace("  - a\n", ""), b.replace("  - b", "  - b\n  - c")).text).head).tags).toEqual(["b", "c"]);
  });
  it("broken properties are merged as lines, not guessed at", () => {
    const m = mergeNote(base, edit("rating: 1", "rating: ["), edit("maker: Old", "maker: New"));
    expect(m.text).toContain("rating: [");
    expect(m.text).toContain("maker: New");
  });
  it("starter notes on two devices count as the same", () => {
    expect(sameButId(note("a", "x"), note("b", "x").replace("2026", "2027"))).toBe(true);
    expect(sameButId(note("a", "x"), note("b", "y"))).toBe(false);
  });
});

const M = (o: Record<string, string>) => new Map(Object.entries(o));
describe("deciding what goes where", () => {
  const a = note("a", "text\n");
  it("edited here, deleted there: the edit wins", () => {
    const p = planSync(M({ "a.md": a }), M({ "a.md": `${a}more` }), M({}));
    expect([...p.there.write]).toEqual([["a.md", `${a}more`]]);
    expect(p.here.remove).toEqual([]);
    const q = planSync(M({ "a.md": a }), M({}), M({ "a.md": `${a}more` }));
    expect([...q.here.write]).toEqual([["a.md", `${a}more`]]);
  });
  it("deleted on one, untouched on the other: goes away", () => {
    expect(planSync(M({ "a.md": a }), M({ "a.md": a }), M({})).gone).toEqual({ here: ["a.md"], there: [] });
    expect(planSync(M({ "a.md": a }), M({}), M({ "a.md": a })).there.remove).toEqual(["a.md"]);
  });
  it("renamed on one, edited on the other: both are kept, and new links follow", () => {
    const p = planSync(M({ "a.md": a, "n.md": "x" }), M({ "New.md": a, "n.md": "x" }), M({ "a.md": `${a}edit\n`, "n.md": "x [[a]]" }));
    expect(Object.fromEntries(p.here.write)).toEqual({ "New.md": `${a}edit\n`, "n.md": "x [[New]]" });
    expect(p.there.remove).toEqual(["a.md"]);
    expect(p.gone).toEqual({ here: [], there: [] });
  });
  it("two different notes with one name both stay", () => {
    const p = planSync(M({}), M({ "a.md": note("x", "mine") }), M({ "A.md": note("y", "theirs") }));
    expect(Object.fromEntries(p.here.write)).toEqual({ "A.md": note("y", "theirs"), "a (2).md": note("x", "mine") });
    expect(p.here.remove).toEqual(["a.md"]);
  });
  it("a clash leaves both sides alone", () => {
    const p = planSync(M({ "a.md": a }), M({ "a.md": a.replace("text", "mine") }), M({ "a.md": a.replace("text", "theirs") }));
    expect(p.conflicts).toHaveLength(1);
    expect([p.here.write.size, p.there.write.size, p.here.remove.length, p.there.remove.length]).toEqual([0, 0, 0, 0]);
    expect(p.base.get("a.md")).toBe(a);
  });
  it("two notes that swapped names", () => {
    const b = note("b", "bbb\n");
    const p = planSync(M({ "a.md": a, "b.md": b }), M({ "a.md": b, "b.md": a }), M({ "a.md": a, "b.md": `${b}edit\n` }));
    expect(Object.fromEntries(p.there.write)).toEqual({ "a.md": `${b}edit\n`, "b.md": a });
  });
});

/** GitHub in memory, with the same refusals. */
class FakeHub {
  commits = new Map<string, Map<string, string | ArrayBuffer>>([["0".repeat(40), new Map()]]);
  head = "0".repeat(40);
  offline = false;
  /** Saves arrive, but the answer gets lost. */
  loseAnswer = false;
  files = new Map<string, string | ArrayBuffer>();
  tested = 0;
  n = 0;
  api = {
    head: async () => (this.net(), { head: this.head, keyEnds: "2027-12-01 10:00:00 UTC" }),
    tree: async (h: string) => (this.net(), Promise.all([...this.commits.get(h)!].map(async ([path, c]) => ({ path, sha: await this.put(c) })))),
    file: async (sha: string) => {
      this.net();
      const c = this.files.get(sha)!;
      return typeof c === "string" ? (new TextEncoder().encode(c).buffer as ArrayBuffer) : c;
    },
    zip: async () => Promise.reject(new Error("not here")),
    addFile: async (b64: string) => (this.net(), this.put(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer)),
    selfTest: async () => void this.tested++,
    commit: async (base: string, _n: string, files: FileChange[]) => {
      this.net();
      await Promise.resolve();
      if (base !== this.head) throw new SyncError("moved", "moved");
      const next = new Map(this.commits.get(base)!);
      for (const f of files) {
        if ("content" in f) next.set(f.path, f.content);
        else if (f.sha === null) {
          if (!next.delete(f.path)) throw new Error(`deleting ${f.path}, which isn't there`);
        } else next.set(f.path, this.files.get(f.sha)!);
      }
      const h = String(++this.n).padStart(40, "0");
      this.commits.set(h, next);
      this.head = h;
      if (this.loseAnswer) throw new SyncError("offline", "lost");
      return h;
    },
  } as unknown as Api;
  private net() {
    if (this.offline) throw new SyncError("offline", "offline");
  }
  private async put(c: string | ArrayBuffer) {
    const sha = await gitSha(c);
    this.files.set(sha, c);
    return sha;
  }
  get now() {
    return this.commits.get(this.head)!;
  }
}

async function device(hub: FakeHub, name: string, files: Record<string, string> = {}, on = true) {
  const disk = {
    files: new Map<string, StoredFile>(Object.entries(files).map(([path, text]) => [path, { path, text, changed: true, savedAt: 1 }])),
    bin: new Map<string, BinItem>(),
    rows: new Map<string, SyncedRow>(),
    assets: new Map<string, Asset & { bytes: ArrayBuffer }>(),
    settings: new Map<string, unknown>(on ? [["sync-on", true], ["sync-login", true]] : []),
  };
  const store = {
    apply: async (b: Batch) => {
      b.remove?.forEach((p) => disk.files.delete(p));
      b.write?.forEach((w) => disk.files.set(w.path, { ...w, changed: true, savedAt: 2 }));
      b.toBin?.forEach((x) => disk.bin.set(x.id, x));
      b.fromBin?.forEach((x) => disk.bin.delete(x));
      b.unsynced?.forEach((p) => disk.rows.delete(p));
      b.synced?.forEach((r) => disk.rows.set(r.path, r));
      b.removeAssets?.forEach((p) => disk.assets.delete(p));
      b.assets?.forEach((a) => disk.assets.set(a.path, a));
    },
    listFiles: async () => [...disk.files.values()],
    listBin: async () => [...disk.bin.values()],
    listAssets: async () => [...disk.assets.values()],
    listSynced: async () => [...disk.rows.values()],
    readAsset: async (p: string) => disk.assets.get(p),
    getSetting: async <T>(k: string) => disk.settings.get(k) as T | undefined,
    setSetting: async (k: string, v: unknown) => void disk.settings.set(k, v),
  };
  /** Opens the app again from what is on the disk. */
  const open = async () => {
    const vault = new Vault(store);
    await vault.load();
    const saver = new Saver((p, t) => vault.write(p, t), () => {});
    const sync = new Sync(vault, saver, store, hub.api, () => name, 1e9);
    await sync.start();
    await sync.now();
    return { vault, saver, sync, disk, open };
  };
  return open();
}

describe("two devices", () => {
  it("same line changed on both: both versions kept, and the pick reaches both", async () => {
    const hub = new FakeHub();
    const start = note("a", "line one\nline two\n");
    const pc = await device(hub, "PC", { "a.md": start });
    const phone = await device(hub, "phone");
    expect(phone.vault.entries.get("a.md")!.text).toBe(start);
    await pc.vault.change("a.md", start.replace("two", "from PC"));
    await phone.vault.change("a.md", start.replace("two", "from phone"));
    await pc.sync.now();
    await phone.sync.now();
    expect(phone.sync.view.state).toBe("choose");
    expect(phone.vault.entries.get("a.md")!.text).toContain("from phone");
    expect(hub.now.get("a.md")).toContain("from PC");
    // still there after closing and opening the app
    const again = await phone.open();
    expect(again.sync.view.state).toBe("choose");
    const c = again.sync.view.conflicts[0]!;
    expect(await again.sync.settle(c, mergeNote(c.base, c.local, c.remote, ["both"]).text)).toBe(true);
    await again.sync.now();
    await pc.sync.now();
    for (const t of [pc.vault.entries.get("a.md")!.text, hub.now.get("a.md") as string]) expect(t).toMatch(/line from PC\nline from phone\n$/);
    expect([pc.sync.view.state, again.sync.view.state]).toEqual(["synced", "synced"]);
  });
  it("many deletes ask first", async () => {
    const hub = new FakeHub();
    const pc = await device(hub, "PC", Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i}.md`, note(`n${i}`, "x")])));
    const phone = await device(hub, "phone");
    await pc.vault.remove([...pc.vault.entries.keys()]);
    await pc.sync.now();
    expect(pc.sync.view.state).toBe("deletes");
    expect(hub.now.size).toBe(12);
    await pc.sync.now(true);
    expect(hub.now.size).toBe(0);
    await phone.sync.now();
    expect(phone.sync.view.state).toBe("deletes");
    await phone.sync.now(true);
    expect(phone.vault.entries.size).toBe(0);
    expect(phone.vault.bin).toHaveLength(12);
  });
  it("pictures go over whole, and deletes follow", async () => {
    const hub = new FakeHub();
    const [pc, phone] = [await device(hub, "PC"), await device(hub, "phone")];
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 10, 13]).buffer;
    await pc.vault.addAssets([{ path: "Attachments/made up.png", bytes, sha: await gitSha(bytes), size: 8, type: "image/png" }]);
    await pc.sync.now();
    await phone.sync.now();
    expect(new Uint8Array(phone.disk.assets.get("Attachments/made up.png")!.bytes)).toEqual(new Uint8Array(bytes));
    await phone.vault.removeAsset("Attachments/made up.png");
    await phone.sync.now();
    await pc.sync.now();
    expect(pc.disk.assets.size + hub.now.size).toBe(0);
  });
  it("typing during a sync is never lost", async () => {
    const hub = new FakeHub();
    const start = note("a", "one\n");
    const pc = await device(hub, "PC", { "a.md": start });
    const phone = await device(hub, "phone");
    await phone.vault.change("a.md", `${start}from phone\n`);
    await phone.sync.now();
    const tree = hub.api.tree;
    let once = true;
    hub.api.tree = async (h) => {
      if (once) pc.saver.changed("a.md", () => start.replace("one", "typed on PC"));
      once = false;
      return tree(h);
    };
    await pc.sync.now();
    await pc.sync.now();
    expect(hub.now.get("a.md")).toMatch(/typed on PC\nfrom phone\n$/);
  });

  it("random edits, renames, deletes, lost answers and restarts: both end the same and nothing vanishes", async () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    let [syncs, clashes, words] = [0, 0, 0];
    for (let round = 0; round < 150; round++) {
      const hub = new FakeHub();
      const devices = [await device(hub, "PC"), await device(hub, "phone")];
      const kept = new Set<string>();
      let n = 0;
      const sync = async (i: number, allow = true) => {
        await devices[i]!.sync.now(allow);
        syncs++;
        for (let g = 0; devices[i]!.sync.view.state === "choose" && g < 40; g++) {
          const c = devices[i]!.sync.view.conflicts[0]!;
          const m = mergeNote(c.base, c.local, c.remote);
          clashes++;
          await devices[i]!.sync.settle(c, mergeNote(c.base, c.local, c.remote, m.clashes.map((x) => (x.canKeepBoth ? "both" : "remote"))).text);
          await devices[i]!.sync.now(allow);
        }
      };
      for (let step = 0; step < 30; step++) {
        const i = rnd(2);
        const { vault } = devices[i]!;
        const paths = [...vault.entries.keys()];
        const path = paths[rnd(paths.length || 1)];
        const word = `w${round}x${n++}`;
        const what = rnd(12);
        if (what < 2 || !path) {
          const name = ["A", "B", "a", "C"][rnd(4)]!;
          if (!vault.nameProblem(name)) (await vault.create("", name, note(`id${word}`, `${word}\n`)), kept.add(word));
        } else if (what < 7) {
          const lines = vault.entries.get(path)!.text.split("\n");
          const from = lines.indexOf("---", 1) + 1;
          lines.splice(from + rnd(lines.length - from + 1), 0, word);
          kept.add(word);
          await vault.change(path, lines.join("\n"));
        } else if (what === 7) {
          const e = vault.entries.get(path)!;
          await vault.change(path, setField(e.head, "tags", [`t${rnd(4)}`], "list") + e.body);
        } else if (what === 8) {
          const to = `${["A", "B", "D", "E"][rnd(4)]}.md`;
          if (!vault.nameProblem(to.slice(0, -3), path)) await vault.applyMove(vault.planMove([[path, to]]));
        } else if (what === 9) await vault.remove([path]);
        else {
          hub.loseAnswer = rnd(6) === 0;
          await sync(i);
          hub.loseAnswer = false;
          if (rnd(4) === 0) devices[i] = await devices[i]!.open();
        }
      }
      for (let k = 0; k < 4; k++) await sync(k % 2);
      const text = (i: number) => Object.fromEntries([...devices[i]!.vault.entries.values()].map((e) => [e.path, e.text]).sort());
      expect(text(0), `round ${round}`).toEqual(text(1));
      expect(Object.fromEntries([...hub.now].sort()), `round ${round}`).toEqual(text(0));
      expect(devices.map((d) => d.sync.view.state)).toEqual(["synced", "synced"]);
      const everything = [...Object.values(text(0)), ...devices.flatMap((d) => d.vault.bin.map((b) => b.text))].join("\n");
      for (const w of kept) expect(everything.includes(w), `${w} is gone in round ${round}`).toBe(true);
      words += kept.size;
    }
    console.log(`two devices: ${syncs} syncs, ${clashes} clashes, ${words} words, none lost`);
  }, 60_000);
});

describe("words that come back", () => {
  const start = note("a", "one\ntwo\n");
  it("never write over a newer note", async () => {
    const v = async (now: string) => (await device(new FakeHub(), "PC", { "a.md": now }, false)).vault;
    let vault = await v(start);
    await vault.recover([{ path: "a.md", from: start, text: start.replace("one", "typed") }]);
    expect(vault.entries.get("a.md")!.text).toContain("typed");
    // A newer note, other line: both stay.
    vault = await v(start.replace("two", "newer"));
    await vault.recover([{ path: "a.md", from: start, text: start.replace("one", "typed") }]);
    expect(vault.entries.get("a.md")!.text).toMatch(/typed\nnewer/);
    // A newer note, same line: the newer one stays as it is and the words get their own note.
    const newer = start.replace("one", "newer");
    vault = await v(newer);
    await vault.recover([{ path: "a.md", from: start, text: start.replace("one", "typed") }]);
    expect(vault.entries.get("a.md")!.text).toBe(newer);
    expect(vault.entries.get("a (words that came back).md")!.text).toContain("typed");
  });
});
