import { describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JavaScript file
import { findKeys } from "../../scripts/check-keys.mjs";
import { blankNote, findNote, isGoodName, linkTarget, readFields, splitNote, stampUpdated, toRef } from "../../src/vault/note";
import { Saver } from "../../src/vault/saver";
import { starterNotes } from "../../src/vault/starters";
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
  it("finds notes by name and alias, any case", () => {
    const n = [toRef("A/Made Up EQ.md", "---\naliases:\n  - MuEQ\n---\n")];
    expect(findNote(n, "made up eq")?.path).toBe("A/Made Up EQ.md");
    expect(findNote(n, "mueq")?.path).toBe("A/Made Up EQ.md");
    expect(findNote(n, "nope")).toBeUndefined();
  });
  it("reads link parts and refuses bad file names", () => {
    expect(linkTarget("Note#Part|shown")).toEqual({ note: "Note", shown: "shown" });
    for (const bad of ["a/b", "a:b", "a?", "CON", "dot.", " ", "50%%", "a#b"]) expect(isGoodName(bad), bad).toBe(false);
    expect(isGoodName("2026-12-25 Crackle at 64")).toBe(true);
  });
  it("starter notes are honest and well formed", () => {
    const notes = starterNotes(new Date());
    expect(new Set(notes.map((n) => n.path.toLowerCase())).size).toBe(notes.length);
    for (const n of notes) {
      const f = readFields(splitNote(n.text).head);
      expect(f).toMatchObject({ type: "note", schema: 1, proof: "guess", ai_access: "allow" });
      for (const m of n.text.matchAll(/\[\[(.+?)\]\]/g)) expect(findNote(notes.map((x) => toRef(x.path, x.text)), m[1]!)).toBeTruthy();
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
