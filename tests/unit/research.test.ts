// Everything here is made up: the plugins, the companies, the people and the numbers.
import { describe, expect, it } from "vitest";
import { copyText, esc, markdownOf } from "../../src/research/markdown";
import { isNormal, normalNames, renamed } from "../../src/research/names";
import { changesFor, noteFor, privateParts, relatedNotes, savePlugin, cloneNote, saveClone, saveAnswer, saveProblem, saveSheet } from "../../src/research/save";
import type { CloneReport, Control, Feature, PluginReport, ProblemReport, Proof, SheetReport } from "../../src/research/types";
import { costOf, Money, mostFor, type Sql } from "../../server/money";
import { findQuote, hideSerials, kindOf, loneHeadings, manualLinks, manualTree, markFor, mentions, neverMaker, numbersFit, pageText, rightPages, type Source } from "../../server/proof";
import { noInvented } from "../../src/research/numbers";
import { builtOf, checkSheet, namer } from "../../src/research/check";
import { gapsIn, gapWords, leftOff, missingOf, settingsFor } from "../../src/research/gaps";
import { finishAnswer } from "../../server/answer";
import { splitNote } from "../../src/vault/note";
import { PRIVATE } from "../../src/vault/private";
import { addFeatures, ownWords, tidyPlan } from "../../server/features";
import { templateFiles } from "../../src/vault/templates";
import { Vault } from "../../src/vault/vault";
import { memoryStore } from "./store";

const manual: Source = {
  n: 1, title: "Squish manual", url: "https://example.com/m.pdf", kind: "manual",
  parts: [
    { url: "https://example.com/m.pdf#page=1", place: "page 1", text: "Threshold sets the\nlevel where com-\npression starts, from −40 dB to +12 dB." },
    { url: "https://example.com/m.pdf#page=2", place: "page 2", text: "The “Mix” knob blends 0% to 100%. It handles up to 192,000 samples" },
  ],
};
const web: Source = { n: 2, title: "A page", url: "https://example.org/a", kind: "forum", parts: [{ url: "https://example.org/a", text: "I measured 64 samples at 48 kHz (HQ mode)." }] };

describe("checking what the AI says", () => {
  it("finds words across line breaks, dashes and curly quotes, and gives the right page", () => {
    expect(findQuote([manual], 1, "Threshold sets the level where compression starts, from -40 dB to +12 dB")?.place).toBe("page 1");
    expect(findQuote([manual], 1, 'The "Mix" knob blends 0% to 100%')?.url).toBe("https://example.com/m.pdf#page=2");
    expect(findQuote([manual], 1, "+12 dB. The “Mix” knob blends")?.place).toBe("page 1");
  });
  it("refuses words that aren't there, too few words, and the wrong page", () => {
    expect(findQuote([manual], 1, "Threshold sets the level where expansion starts")).toBeUndefined();
    expect(findQuote([manual], 1, "from 40 dB to +12 dB")).toBeUndefined();
    expect(findQuote([manual], 1, "Mix")).toBeUndefined();
    expect(findQuote([manual, web], 1, "I measured 64 samples at 48 kHz")).toBeUndefined();
    expect(findQuote([manual], 9, "Threshold sets the level")).toBeUndefined();
  });
  it("links to the exact words on a web page", () => {
    expect(findQuote([web], 2, "I measured 64 samples at 48 kHz (HQ mode)")!.url).toBe("https://example.org/a#:~:text=I%20measured%2064%20samples%20at%2048");
  });
  it("wants every number to be in the quote", () => {
    expect(numbersFit("-40 dB to 12 dB", "from −40 dB to +12 dB")).toBe(true);
    expect(numbersFit("up to 192000 samples", "up to 192,000 samples")).toBe(true);
    expect(numbersFit("2:1, 4:1 and 20:1", "2:1, 4:1 and 10:1")).toBe(false);
    expect(numbersFit("Based on the LA-2A", "an old tube unit")).toBe(true);
    expect(numbersFit("0.5 ms", "5 ms")).toBe(false);
  });
  it("decides the mark by who said it, not by what the AI calls it", () => {
    expect(markFor(manual, "stated", "x")).toBe("maker");
    expect(markFor(web, "measured", "I measured 64 samples")).toBe("measured");
    expect(markFor(web, "measured", "it feels like 64 samples")).toBe("guess");
    expect(markFor(web, "stated", "it has 64 samples")).toBe("guess");
    expect(kindOf("https://forum.example.com/t/1", new Set(["example.com"]))).toBe("forum");
    expect(kindOf("https://www.example.com/p", new Set(["example.com"]))).toBe("maker");
    expect(neverMaker("https://www.reddit.com/r/x")).toBe(true);
  });
  it("finds the manual on a maker's page and skips the license", () => {
    const html = '<a href="/eula.pdf">License</a><a href="/dl/other-manual.pdf">Other manual</a><a href="/dl/squish-7-manual.pdf"><b>Squish 7</b> manual</a><a href="javascript:x">manual</a>';
    expect(manualLinks(html, "https://example.com/p", "Squish 7")).toEqual(["https://example.com/dl/squish-7-manual.pdf", "https://example.com/dl/other-manual.pdf"]);
  });
  it("keeps the right part of a manual that covers many plugins", () => {
    const parts = Array.from({ length: 100 }, (_, i) => ({ url: `#${i}`, place: `page ${i}`, text: `${i >= 40 && i < 50 ? "Squish-7 " : "Other "}`.repeat(50) }));
    const r = rightPages(parts, "Squish 7", 5000);
    expect(r.cut).toBe(true);
    expect(r.parts.some((p) => p.place === "page 45")).toBe(true);
    expect(r.parts.length).toBeLessThan(15);
    expect(mentions("the SQUISH‑7 plugin", "Squish 7")).toBe(true);
    expect(mentions("Squish 6", "Squish 7")).toBe(false);
    expect(mentions("The Squash Master Bus Compressor", "Q-Master Buss Compressor")).toBe(true);
    expect(mentions("A master at work on 1177", "Master Limiter 1176 Pro")).toBe(false);
    expect(mentions("pro tips for q and 4 more", "Pro-X 4")).toBe(false);
  });
  it("hides serial numbers in pages", () => {
    expect(hideSerials(`code ${["AB12", "CD34", "EF56"].join("-")} here`)).toBe("code [hidden] here");
  });
});

/** Just enough of the server's database for the money rules. */
function fakeSql() {
  const t = { spend: [] as { id: number; job: string; at: number; usd: number }[], credits: [] as { id: number; at: number; n: number }[], choice: new Map<string, number>() };
  let id = 0;
  const rows = (r: unknown[]) => ({ one: () => r[0], toArray: () => r });
  const exec = (q: string, ...a: never[]) => {
    if (q.includes("sum(usd)") && q.includes("at >=")) return rows([{ s: t.spend.filter((x) => x.at >= a[0]!).reduce((n, x) => n + x.usd, 0) }]);
    if (q.includes("sum(usd)")) return rows([{ s: t.spend.filter((x) => x.job === a[0]).reduce((n, x) => n + x.usd, 0) }]);
    if (q.includes("sum(n)")) return rows([{ s: t.credits.filter((x) => x.at >= a[0]!).reduce((n, x) => n + x.n, 0) }]);
    if (q.startsWith("INSERT INTO spend")) return t.spend.push({ id: ++id, job: a[0]!, at: a[1]!, usd: a[2]! }), rows([{ id }]);
    if (q.startsWith("INSERT INTO credits")) return t.credits.push({ id: ++id, at: a[0]!, n: a[1]! }), rows([{ id }]);
    if (q.startsWith("UPDATE spend")) t.spend.find((x) => x.id === a[1])!.usd = a[0]!;
    if (q.startsWith("UPDATE credits")) t.credits.find((x) => x.id === a[1])!.n = a[0]!;
    if (q.startsWith("INSERT OR REPLACE INTO choice")) t.choice.set(String(a[0]), a[1]!);
    if (q.startsWith("SELECT value")) return rows(t.choice.has(String(a[0])) ? [{ value: t.choice.get(String(a[0])) }] : []);
    return rows([]);
  };
  return { exec } as unknown as Sql;
}

describe("the money", () => {
  it("adds up what a call costs, and always sets aside more than that", () => {
    expect(costOf({ input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 })).toBeCloseTo(2 + 10 + 2.5 + 0.1);
    // Even text that takes a token for every two bytes.
    expect(mostFor(200_000, 8000)).toBeGreaterThan(costOf({ input_tokens: 0, output_tokens: 8000, cache_creation_input_tokens: 100_000 }));
  });
  it("stops at the month's cap, and two calls at once can't both slip under it", () => {
    let now = Date.UTC(2026, 5, 1, 12);
    const m = new Money(fakeSql(), () => now);
    m.setDayCap(25);
    m.setMonthCap(25);
    for (let i = 0; i < 12; i++) m.settle(m.hold(`j${i}`, 2), 2);
    m.hold("a", 0.6);
    expect(() => m.hold("b", 0.6)).toThrow(/of its \$25\.00/);
    expect(m.used().month).toBeCloseTo(24.6);
    now = Date.UTC(2026, 6, 1, 0, 0, 1);
    expect(m.used().month).toBe(0);
    m.hold("b", 0.6);
  });
  it("stops at the day's cap and one job's cap, and an unfinished call stays counted", () => {
    const m = new Money(fakeSql(), () => Date.UTC(2026, 5, 2));
    m.settle(m.hold("a", 1.5), 0.5);
    m.hold("a", 1.4);
    expect(() => m.hold("a", 0.2)).toThrow(/one job/);
    m.settle(m.hold("b", 2), 2);
    expect(() => m.hold("c", 1.2)).toThrow(/daily stop/);
    expect(() => m.setDayCap(1000)).toThrow();
    expect(m.used().day).toBeCloseTo(3.9);
  });
  it("counts free searches the same way", () => {
    const m = new Money(fakeSql(), () => Date.UTC(2026, 5, 2));
    m.settleCredits(m.holdCredits(100), 99);
    expect(() => m.holdCredits(2)).toThrow(/Today's stop/);
  });
  it("starts at the stops Steven set, takes only the listed ones, and obeys a lower pick at once", () => {
    let date = 1;
    const m = new Money(fakeSql(), () => Date.UTC(2026, 5, date));
    expect([m.monthCap(), m.dayCap()]).toEqual([50, 5]);
    for (const n of [0, 60, 100, 1e9, Number.NaN, -25]) expect(() => m.setMonthCap(n)).toThrow();
    m.setDayCap(25);
    for (let i = 0; i < 12; i++, date++) m.settle(m.hold(`j${i}`, 2), 2);
    m.room(1.5);
    m.setMonthCap(25);
    expect(() => m.room(1.5)).toThrow(/of its \$25\.00.*change the monthly stop in Settings/);
    m.setMonthCap(75);
    expect(m.monthCap()).toBe(75);
    expect(m.dayCap()).toBe(25);
  });
});

const proof = (quote: string, source = 1): Proof => ({ source, url: `https://example.com/m.pdf#page=${source}`, place: "page 1", quote });
const control = (name: string, more: Partial<Control> = {}): Control => ({ name, kind: "knob", section: "", what: `Moves ${name}.`, range: "0 to 10", start: "0", steps: "", unit: "dB", mark: "maker", proof: proof(`about ${name}`), ...more });
const plugin = (more: Partial<PluginReport> = {}): PluginReport => ({
  type: "plugin", title: "Squish 7", maker: "Example Audio", date: "2026-12-26", model: "Claude Test 1", usd: 0.421,
  manual: { n: 1, title: "Squish manual", url: "https://example.com/m.pdf", kind: "manual" }, product: "https://example.com/squish",
  controls: [control("Threshold", { section: "Main" }), control("Attack", { section: "Band 1" }), control("Attack", { section: "Band 2" }), control("Color", { mark: "guess", range: "" }), control("GR", { kind: "meter", range: "", start: "" })],
  facts: [
    { topic: "flow", name: "Order", text: "Input goes to the detector", mark: "maker", proof: proof("input to detector") },
    { topic: "latency", name: "Latency", text: "64 samples", mark: "measured", proof: proof("64 samples", 2) },
    { topic: "inside", name: "Core", text: "Maybe a tube", mark: "guess", proof: proof("maybe a tube", 2) },
  ],
  fields: [{ name: "category", value: "compressor", mark: "maker", proof: proof("a compressor") }, { name: "latency_samples", value: 64, mark: "measured", proof: proof("64 samples", 2) }],
  videos: [], sources: [{ n: 1, title: "Squish manual", url: "https://example.com/m.pdf", kind: "manual" }, { n: 2, title: "A [forum]", url: "https://example.org/a_(b)", kind: "forum" }],
  missing: ["Its price."], ...more,
});
const problem: ProblemReport = { type: "problem", title: "Squish 7 crackles in Example DAW", date: "2026-12-26", model: "Claude Test 1", usd: 0.1, causes: [], sources: plugin().sources, missing: [], fixes: [{ title: "Raise the buffer", steps: ["Open settings", "Pick 256"], why: "More time", risk: "careful", backup: "", proofs: [{ ...proof("256 fixed it", 2), who: "worked" }] }] };
const sheet = (p = plugin()): SheetReport => ({
  type: "sheet", title: "x", date: "2026-12-26", model: "Claude Test 1", usd: 0.3, plugin: p, missing: [], sources: [{ n: 1, title: "A paper", url: "https://example.net/paper", kind: "site" }],
  plans: p.controls.map((c, i) => ({ hemName: normalNames(p.controls.map((c, i) => ({ c, i }))).get(i)!, build: `drives ${c.name}`, test: `measure ${c.name}` })),
  path: [{ text: "Input to detector", fact: 0, controls: p.controls.map((_, i) => i) }, { text: "Core color", fact: 2, controls: [] }, { text: "Mix at the end", controls: [] }],
  parts: [{ name: "Detector", controls: [0, 1, 2], method: "Smoothed level", steps: ["Do it"], proofs: [{ source: 1, url: "https://example.net/paper", quote: "a smoothed level" }] }, { name: "Color", controls: [3], method: "Waveshaper", steps: ["Shape"], proofs: [] }],
  testing: [{ what: "The shape of the knee.", check: "Sweep it" }], unknown: [{ what: "The feel", check: "Listen on drums" }],
});

const start = async (...files: { path: string; text: string }[]) => {
  const now = new Date();
  const v = new Vault(memoryStore([...templateFiles(now), ...files]));
  await v.load();
  return v;
};
/** Every source number that is used has a source line, and the other way round. */
const footnotesFit = (md: string) => {
  const used = new Set([...md.matchAll(/\[\^([\w-]+)\](?!:)/g)].map((m) => m[1]));
  const made = [...md.matchAll(/^\[\^([\w-]+)\]:/gm)].map((m) => m[1]);
  expect(new Set(made)).toEqual(used);
  expect(made.length).toBe(new Set(made).size);
};

describe("the report as a note", () => {
  it("has a source for every line and shows all marks", () => {
    const md = markdownOf(plugin());
    footnotesFit(md);
    expect([...md.matchAll(/\[\^(\d+)\](?!:)/g)].map((m) => Number(m[1])).filter((n, i, a) => a.indexOf(n) === i)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const w of ["Every control (5)", "*From the maker*", "*Measured*", "*Guess*", "What I couldn't find", "Its price.", "### Band 2", "$0.42"]) expect(md).toContain(w);
    expect(md).toContain('[^2]: [Squish manual, page 1](https://example.com/m.pdf#page=1), read 2026-12-26: "about Attack"');
    expect(copyText(plugin()).startsWith("# Squish 7\n")).toBe(true);
  });
  it("turns nothing from a page into a link, a tag, a heading or a picture", () => {
    const bad = "[[Secret]] #tag ![x](http://evil.example/p.png) <img src=x> `a` | b\n# big";
    const out = esc(bad);
    expect(out).not.toMatch(/\[\[|(?<!\\)`|(?<!\\)<|#\S|\n|(?<!\\)\|/);
    expect(out).not.toMatch(/(?<!\\)\]\(/);
  });
  it("says it plainly when nobody has a real fix", () => {
    expect(markdownOf({ ...problem, fixes: [] })).toContain("I didn't find a real fix");
    expect(markdownOf(problem)).toContain("1 fix below worked for someone");
    expect(markdownOf({ ...problem, fixes: [{ ...problem.fixes[0]!, proofs: [{ ...proof("try 256", 2), who: "says" }] }] })).toContain("Nobody I found has a proven fix");
  });
});

const online = `<html><head><title>Gate - Suite 3</title></head><body><nav>${["gate", "reverb", "delay", "global"].map((p) => `<a class=x href=/suite3/docs/${p}/>${p}</a>`).join("")}<a href=/suite3/print>All</a><a href=/other9/docs/>Other</a><a href='/suite3/docs/gate/#top'>Top</a></nav><main><h1>Gate</h1><p>${"The gate turns quiet parts down. ".repeat(10)}</p><h2 id=t>Threshold</h2><p>Range: &#45;60&nbsp;dB to 0&nbsp;dB.</p><p>Default: 0 dB.</p></main></body></html>`;
describe("manuals made of many web pages", () => {
  it("finds every page from any one of them, with or without quote marks in the links", () => {
    const t = manualTree(online, "https://docs.example.com/suite3/docs/gate/", "Suite 3");
    expect(t.root).toBe("https://docs.example.com/suite3/");
    expect(t.pages).toEqual(["reverb", "delay", "global"].map((p) => `https://docs.example.com/suite3/docs/${p}/`));
    expect(manualTree(online, "https://docs.example.com/suite3/docs/gate/").root).toBe("https://docs.example.com/suite3/docs/");
    expect(manualTree('<a href="/a">1</a><a href="/b">2</a><a href="/c">3</a>', "https://www.example.com/suite3").pages).toEqual([]);
  });
  it("reads the words of a page, with headings, and without the menu", () => {
    const p = pageText(online);
    expect(p.title).toBe("Gate");
    expect(p.text).toContain("# Threshold\nRange: -60 dB to 0 dB.\nDefault: 0 dB.");
    expect(p.text).not.toContain("reverb");
    expect(loneHeadings([{ url: "", text: p.text }], ["Gate"])).toEqual(["Threshold"]);
  });
});

describe("a report too thin to build from", () => {
  const c = (kind: string, range: string, start: string) => ({ ...plugin().controls[0]!, kind, range, start });
  it("only warns about a main control with no range", () => {
    const thin = (...l: Control[]) => gapsIn({ controls: l }).thin;
    expect(thin(c("knob", "0 to 1", ""), c("meter", "", ""), c("button", "", ""), c("switch", "", ""), control("Mix", { range: "", start: "" }), control("Pan", { range: "" }))).toBe(false);
    expect(thin(c("knob", "0 to 1", "0"), control("Attack", { range: "" }))).toBe(true);
    expect(gapWords(gapsIn({ controls: [control("Attack", { range: "", section: "Band 1" })] }))).toBe("No range was found for this main control: Attack (Band 1).");
  });
  it("puts a warning on the sheet itself", () => {
    const s = sheet();
    s.plugin.controls = s.plugin.controls.map((x) => ({ ...x, range: "", start: "" }));
    expect(markdownOf(s)).toContain("WARNING: this sheet has a big gap.");
  });
});

/** The shape of a real module report from version 0.5, with made-up names: no "module" on it, and holes only in what's shared. */
const old = (): PluginReport => {
  const at = (page: string, place: string) => (quote: string): Proof => ({ source: 1, url: `https://docs.example.com/suite3/docs/${page}/#:~:text=De-esser`, place, quote });
  const [own, all] = [at("de-esser", "De-esser"), at("global", "Global Controls")];
  return plugin({
    title: "Suite 3 De-esser", manual: { n: 1, title: "Example Audio Suite 3 manual, De-esser", url: "https://docs.example.com/suite3/docs/de-esser/", kind: "manual" },
    controls: [
      control("Cutoff", { range: "800 Hz to 8 kHz", start: "2.5 kHz", unit: "Hz", proof: own("cutoff words here") }), control("Threshold", { range: "-20 dB to 0 dB", start: "", proof: own("threshold words here") }), control("Listen", { kind: "button", range: "", start: "", proof: own("listen words here") }),
      control("Reduction", { kind: "slider", section: "Overview page", range: "", start: "", unit: "", proof: all("reduction words here") }), control("Output gain", { range: "-60 dB to +10 dB", start: "0 dB", proof: all("output words here") }),
      control("Pan", { range: "", start: "center", proof: all("pan words here") }), control("Mix", { range: "", start: "", section: "I/O panel", proof: all("mix words here") }), control("Mix", { range: "", start: "", section: "Module chain", proof: all("chain mix words") }),
      control("Solo", { kind: "button", range: "", start: "", section: "Module chain", proof: all("solo words here") }), control("Power button", { kind: "button", range: "", start: "", section: "Module chain", proof: all("power words here") }), control("Bypass", { kind: "button", range: "", start: "", proof: all("bypass words here") }), control("Presets", { kind: "menu", range: "", start: "", proof: all("presets words here") }),
    ],
    facts: [{ topic: "settings", name: "Vocal", text: "People set it to 5 kHz", mark: "measured", proof: proof("5 kHz") }, { topic: "setup", name: "Presets", text: "It has 400 presets", mark: "maker", proof: proof("400 presets") }],
    fields: [{ name: "formats", value: ["vst3", "aax"], mark: "maker", proof: proof("VST3 and AAX") }],
    missing: ["Its plugin formats.", "Its price.", "Settings people really use.", "The range of: Reduction (Overview page), Pan, Mix (I/O panel).", "The default of: Mix (I/O panel), Threshold."],
  });
};
describe("a module report he already has", () => {
  it("isn't called thin over Mix, Pan and Reduction", () => {
    expect(gapsIn(old()).thin).toBe(false);
    const r = old();
    r.controls[0]!.range = "";
    expect(gapWords(gapsIn(r))).toContain("this main control: Cutoff.");
    expect(gapsIn({ ...old(), controls: old().controls.slice(3) }).noMain).toBe(true);
  });
  it("doesn't say a thing is missing when it's in the report, and leaves shared controls out of the gaps", () => {
    expect(missingOf(old())).toEqual(["Its price.", "Settings people really use.", "The default of: Threshold."]);
    expect(missingOf({ ...old(), missing: missingOf(old()) })).toEqual(missingOf(old()));
    expect(markdownOf(old())).not.toContain("Its plugin formats.");
  });
  it("uses the original's settings first, then the usual ones as our choice, and never lets the AI overrule the manual", () => {
    const r = old();
    const say = (i: number, plan = {}) => { const s = settingsFor(r, r.controls[i]!, plan); return [s.range?.value, s.range?.from, s.start?.value, s.start?.from]; };
    expect(say(0, { start: "4 kHz", range: "1 Hz to 2 Hz" })).toEqual(["800 Hz to 8 kHz", "original", "2.5 kHz", "original"]);
    expect(say(1, { start: "-90 dB" })).toEqual(["-20 dB to 0 dB", "original", "0 dB", "ours"]);
    expect(say(2)).toEqual([undefined, undefined, "off", "ours"]);
    expect(say(3)).toEqual(["0% to 100%", "ours", "0%", "ours"]);
    expect(say(5)).toEqual(["100% left to 100% right", "ours", "center", "original"]);
    expect(say(6)).toEqual(["0% to 100%", "ours", "100%", "ours"]);
    r.controls[0] = { ...r.controls[0]!, range: "", start: "" };
    expect(say(0, { start: "4 kHz", range: "1 kHz to 9 kHz" })).toEqual(["", "testing", "", "testing"]);
  });
  it("makes a sheet with no presets, no dead knobs, and a reason for each one left off", () => {
    const md = markdownOf(sheet(old()));
    expect(old().controls.filter(leftOff(old())).map((c) => `${c.name} ${c.section}`.trim())).toEqual(["Reduction Overview page", "Mix Module chain", "Solo Module chain", "Power button Module chain", "Presets"]);
    expect(md).toContain("Build all 7 controls below.");
    expect(md.match(/^- \[ \] \*\*C\d+\*\*/gm)).toHaveLength(7);
    expect(md).toContain("## Not on this plugin, and why");
    expect(md).toContain("Range: 0% to 100%, **our choice**. Starts at: 100%, **our choice**.");
    expect(md).toContain("Range: 800 Hz to 8 kHz, the same as the original. Starts at: 2.5 kHz, where the original starts.");
    expect(md).not.toMatch(/WARNING|400 presets|5 kHz\b(?<!2\.5 kHz)|Settings people really use/);
    for (const w of ["same dry vocal", "free trial", "the manual says", "That isn't a preset, and it has to work"]) expect(md).toContain(w);
    footnotesFit(md);
  });
  it("takes out numbers nobody gave", () => {
    const known = "Range: 800 Hz to 8 kHz. It adds 110 ms. Default: 2.5 kHz.";
    expect(noInvented("Use a 10 ms attack and a 5-10 ms hold.", known)).toBe("Use a (set by testing) attack and a (set by testing) hold.");
    expect(noInvented("Map 800 Hz to 8 kHz, start at 2.5 kHz, 0 dB, 100%.", known)).toBe("Map 800 Hz to 8 kHz, start at 2.5 kHz, 0 dB, 100%.");
    expect(noInvented("exp(-1/(t*fs)) with 2 filters", known)).toBe("exp(-1/(t*fs)) with 2 filters");
    // The first real sheet lost these, because the number came right after a full stop in the report.
    const real = "Drag it left or right. ; 800 Hz to 8 kHz ; 2.5 kHz\nMore of it. ; -20 dB to 0 dB ; 0 dB\nThe level. ; -60 dB to +10 dB";
    for (const x of ["It covers 800 Hz to 8 kHz.", "From -20 dB to 0 dB.", "From -60 dB to +10 dB.", "800-8000 Hz", "0.8 kHz", "−60 dB", "all 60 dB of it"]) expect(noInvented(x, real)).toBe(x);
    expect(noInvented("From -48 dB to +10 dB, +20 dB, 8 ms", real)).toBe("From (set by testing) to +10 dB, (set by testing)");
  });
});

describe("a sheet that agrees with itself", () => {
  // The same mistakes the first real sheet had, on a made-up plugin.
  const bad = (change: (s: SheetReport) => void) => {
    const p = old();
    const at = p.controls[1]!;
    Object.assign(at, { start: "0 dB", proof: { ...at.proof, quote: "Range: -20 dB to 0 dB. Default: 0 dB, so it doesn’t act until you lower it." } });
    p.controls[6]!.name = "Mix (component plugin)";
    p.controls[7]!.name = "Mix (module chain)";
    p.controls.push(control("Match", { kind: "button", range: "", start: "", proof: { ...p.controls[10]!.proof, quote: "match words here" } }));
    const s = sheet(p);
    s.parts = [{ name: "Detector", controls: [0, 1], method: "Levels", steps: ["Keep C1 between 800 Hz and 8 kHz. It starts at 2.5 kHz.", "If o <= 0, cut = 0. The soft knee ends at W, where cut = s * (o - W/2)."], proofs: [] }, { name: "Mix", controls: [6], method: "Blend", steps: ["Dry is the clean copy from the plugin input."], proofs: [] }, { name: "Match", controls: [12], method: "K-weighted loudness", steps: ["Match the loudness."], proofs: [] }];
    s.plans.forEach((x, i) => Object.assign(x, { build: `Drives C${i + 1}.`, test: "Measure it." }));
    change(s);
    return checkSheet(s);
  };
  it("has nothing to say about a good one", () => expect(bad(() => {})).toEqual([]));
  it("builds the plugin by itself, and a mix with any name starts all the way up", () => {
    bad((s) => {
      expect(builtOf(s).map(({ c }) => c.name)).toEqual(["Cutoff", "Threshold", "Listen", "Output gain", "Pan", "Mix (component plugin)", "Bypass", "Match"]);
      expect(settingsFor(s.plugin, s.plugin.controls[6]!, { start: "0%" }).start).toEqual({ value: "100%", from: "ours" });
    });
    // A plugin whose only page is an overview keeps its controls.
    expect(leftOff({ ...plugin(), controls: [control("Amount", { section: "Overview" })] })(control("Amount", { section: "Overview" }))).toBeUndefined();
  });
  it.each<[string, (s: SheetReport) => void, RegExp]>([
    ["a second name", (s) => s.parts[0]!.steps.push("Own label: 'Hiss Floor'."), /uses the name "Hiss Floor"/],
    ["a number that got lost", (s) => (s.plans[0]!.build = "It covers (set by testing) to 8 kHz."), /lost a number.*800 Hz to 8 kHz/],
    ["a normal knob with a made-up name", (s) => (s.plans[1]!.hemName = "Hiss Leash"), /swapped for made-up ones: C2 is Threshold, not Hiss Leash/],
    ["a control nobody planned", (s) => (s.plans[1]!.build = ""), /C2 Threshold has no build plan/],
    ["another range", (s) => (s.plans[0]!.build = "Its range is 500 Hz to 8 kHz."), /says the range of C1 Cutoff is 500 Hz to 8 kHz/],
    ["another start", (s) => s.parts[0]!.steps.push("C2 starts at -6 dB."), /says C2 Threshold starts at -6 dB\. It starts at 0 dB/],
    ["two places", (s) => s.path[1]!.controls!.push(6), /C7 .*Mix sits in more than one place.*steps 1 and 2/],
    ["no place", (s) => (s.path[0]!.controls = s.path[0]!.controls!.slice(1)), /C1 Cutoff has no place/],
    ["two dry signals", (s) => (s.parts[1]!.steps.push("Dry is the signal after the input gain and before the cut.")), /C7 .*Mix has two dry signals/],
    ["two ways to measure", (s) => (s.plans[12]!.build = "Matching by RMS."), /C13 Match measures level two ways/],
    ["a knee that reaches past zero", (s) => s.parts[0]!.steps.push("Soft knee: if o <= -W/2, cut = 0; in between, cut = s * (o + W/2)^2 / (2*W)."), /soft knee that starts below the threshold.*C2 Threshold at 0 dB/],
    ["a sidechain nobody found", (s) => (s.path[0]!.text = "Sidechain tap: a copy goes to the detector."), /talks about a sidechain/],
    ["a control that isn't built", (s) => (s.plans[0]!.test = "Compare with C9."), /talks about C9, which isn't on this plugin/],
  ])("finds %s", (_, change, says) => {
    const found = bad(change);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(says);
  });
  it("finds the same name twice", () => expect(bad((s) => (s.plans[4]!.hemName = "Threshold")).join()).toMatch(/have the same name/));
  it("puts what's wrong at the top of the sheet, and nothing when it's right", () => {
    const s = sheet();
    expect(markdownOf(s)).not.toContain("NOT READY TO BUILD");
    s.plans[1]!.hemName = "Threshold";
    expect(markdownOf(s)).toContain("**NOT READY TO BUILD. This sheet disagrees with itself.**");
    expect(markdownOf({ ...sheet(), unsettled: ["Two things about C1."] })).toContain("- Two things about Threshold (C1).");
  });
  it("writes every control with its one name", () => {
    const say = namer(sheet());
    expect(say("Move C1, then Color (C4) and C5 (GR). C99 stays.")).toBe("Move Threshold (C1), then Color (C4) and GR (C5). C99 stays.");
  });
  it("leaves money out, and only talks about a sidechain when there is one", () => {
    const p = plugin();
    p.facts.push({ topic: "setup", name: "Buying", text: "Upgrades from version 6 cost $119.", mark: "guess", proof: proof("$119") }, { topic: "price", name: "Price", text: "It is 99 dollars.", mark: "maker", proof: proof("99") });
    const md = markdownOf(sheet(p));
    expect(md).not.toMatch(/\$119|99 dollars|sidechain each|Its price/);
    expect(md).toContain("No sidechain input.");
    p.fields.push({ name: "sidechain", value: "yes", mark: "maker", proof: proof("has a sidechain") });
    expect(markdownOf(sheet(p))).toContain("Mono, stereo and sidechain each run");
  });
  it("lists the small guesses, and tests that doing nothing is nothing", () => {
    const s = sheet();
    s.parts[0]!.steps = ["Side gain doubles at the top. This mapping is a guess."];
    s.plugin.controls[0]!.proof.quote = "Default: 0, so it does nothing until you turn it.";
    const md = markdownOf(s);
    expect(md).toContain("Part 1, Detector: Side gain doubles at the top. This mapping is a guess.");
    expect(md).toContain("C1 Threshold does exactly nothing at 0, like the manual says");
    expect(md).toContain("A fresh copy works");
  });
});

describe("a plain question", () => {
  const src = (): Source[] => [web, { n: 3, title: "My Rig", url: "", kind: "note", parts: [{ url: "", text: "interface: Made Up 4 at 48 kHz" }] }];
  const p = (text: string, source: number, quote: string, basis = "stated", step = false) => ({ text, source, quote, basis, step });
  const r = { ...finishAnswer("What rate do I use?", { makerPages: [], missing: [], points: [p("You use 48 kHz.", 3, "interface: Made Up 4 at 48 kHz"), p("64 samples is about 1.33 ms.", 2, "I measured 64 samples at 48 kHz", "worked out"), p("Set it to 96.", 2, "I measured 64 samples at 48 kHz"), p("Open the panel.", 2, "I measured 64 samples at 48 kHz", "stated", true)] }, src()), date: "2026-12-26", model: "M", usd: 0.1 };
  it("answers first, marks his own notes and its own math, and drops what no page says", () => {
    expect(r.points.map((x) => x.mark)).toEqual(["mine", "guess", "guess"]);
    const md = markdownOf(r);
    expect(md.split("\n")[0]).toBe("**You use 48 kHz.** *From your notes* [^1]");
    expect(md).toContain("[^1]: Your note [[My Rig]]");
    expect(md).toContain("\n\n1. Open the panel.");
    expect(md).toContain("Proof for 1 other thing");
    expect(md).not.toMatch(/Fixes|\]\(\)/);
    expect(markdownOf({ ...r, points: [] })).toContain("I couldn't find an answer");
    footnotesFit(md);
  });
  it("saves as a note under Research", async () => {
    const v = await start();
    const path = await saveAnswer(v, r);
    expect(path).toMatch(/^Research\/What rate do I use/);
    expect(v.entries.get(path)!.fields.proof).toBe("sourced");
  });
});

describe("the build sheet", () => {
  it("keeps normal names, gives a made-up one ours, and keeps the original's word only for looking it up", () => {
    const s = sheet();
    s.names = ["Made Up Name"];
    s.plans[3] = { ...s.plans[3]!, hemName: "Warmth", special: true, hemChoices: "Fat = Warm" };
    const md = markdownOf(s);
    expect(md).toMatch(/- \[ \] \*\*C4\*\* \*\*Warmth\*\* \(our own name, because the maker made up theirs\)\n  - Our names for the choices: Fat = Warm\.\n  - In the original: \*\*Color\*\*/);
    expect(md).toContain("- [ ] **C1** **Threshold**\n");
    expect(md).toContain("Only the plugin itself gets a HEM name.");
    s.plans[1]!.hemName = "";
    expect(markdownOf(s)).toContain("**C2** **Name: ask Steven**");
    expect(md).toContain("Ideas to show Steven: Made Up Name. Nobody has checked");
    expect(md).toContain("No presets. Not theirs, not ours, no preset menu");
  });
  const md = markdownOf(sheet());
  it("has every control on its own, even two with the same name", () => {
    expect(md.match(/^- \[ \] \*\*C\d+\*\*/gm)).toHaveLength(5);
    expect(md).toContain("Build all 5 controls below. Don't drop any and don't combine any.");
    for (const w of ["drives Threshold", "drives Attack", "measure GR", "Ours: Range: 0 to 10, the same as the original. Starts at: 0, where the original starts.", "Nothing to set. It shows the real value."]) expect(md).toContain(w);
    footnotesFit(md);
  });
  it("still lists a control that has no plan", () => {
    const s = sheet();
    s.plans[2] = { build: "", test: "" };
    expect(markdownOf(s).match(/^- \[ \] \*\*C\d+\*\*/gm)).toHaveLength(5);
    expect(markdownOf(s)).toContain("Build: not worked out. Do this before building.");
  });
  it("puts every guess in one list, numbered, and nothing marked guess anywhere else", () => {
    const list = md.slice(md.indexOf("## ASSUMED"), md.indexOf("## Tests that prove"));
    const have = new Set([...list.matchAll(/^- \*\*A(\d+)\*\*/gm)].map((m) => m[1]));
    for (const m of md.matchAll(/ASSUMED A(\d+)/g)) expect(have.has(m[1])).toBe(true);
    for (const w of ["C4 Color", "Maybe a tube", "Mix at the end", "Core color", "How to build \"Color\""]) expect(list).toContain(w);
    expect(md).not.toContain("*Guess*");
  });
  it("has Steven's rules, the parts he asked for and the tests", () => {
    for (const w of ["Our own plugin name", "no decompiling", "C++23", "No JUCE", "ASIO", "same range as the original, and starts where the original starts", "No dead knobs", "## Remembering the knobs with the song", "## Testing ours against the original", "The shape of the knee. How to set it: Sweep it.", "no fake meters", "## Signal path, in order", "## Modes", "## Meters", "## Latency", "## Sidechain", "## Mono and stereo", "## How to build each part", "Bypass is exact", "Levels match", "No clicks", "No memory grabbed on the audio thread", "## What we can't know from the outside", "ask Steven. Don't pick one yourself", "https://example.net/paper"]) expect(md).toContain(w);
  });
});

describe("saving research", () => {
  it("makes a new plugin note, marked sourced and never tested", async () => {
    const v = await start();
    const r = plugin();
    const path = await savePlugin(v, r, changesFor(r));
    expect(path).toBe("Plugins/Example Audio/Squish 7.md");
    const e = v.entries.get(path)!;
    expect(e.fields).toMatchObject({ type: "plugin", proof: "sourced", maker: "Example Audio", category: "compressor", latency_samples: 64, latency_from: "measured", manual_url: "https://example.com/m.pdf" });
    expect(e.tags).toContain("plugin/compressor");
    expect(e.body).toContain(markdownOf(r));
  });
  it("never replaces his words, his tested values, or anything he didn't pick", async () => {
    const mine = "---\nid: plg_1\ntype: plugin\nproof: tested\nmaker: Example Audio\ncategory: eq\nlatency_samples:\nmine: keep\n---\n\n# Squish 7\n\nMy own words.[^1]\n\n[^1]: my source\n";
    const v = await start({ path: "Plugins/Squish 7.md", text: mine });
    const r = plugin();
    const c = changesFor(r, noteFor(v, r)!.fields);
    expect(c.some((x) => x.name === "category")).toBe(false);
    expect(await savePlugin(v, r, c.filter((x) => x.on))).toBe("Plugins/Squish 7.md");
    const e = v.entries.get("Plugins/Squish 7.md")!;
    expect(e.fields).toMatchObject({ proof: "tested", category: "eq", latency_samples: 64, mine: "keep" });
    expect(e.body.startsWith(splitNote(mine).body.trimEnd())).toBe(true);
    footnotesFit(e.body);
  });
  it("offers a different value switched off when the note isn't tested", async () => {
    const c = changesFor(plugin(), { maker: "Example Audio", category: "eq", proof: "guess" }).find((x) => x.name === "category")!;
    expect([c.old, c.value, c.on]).toEqual(["eq", "compressor", false]);
  });
  it("saves the sheet beside the plugin note, with links both ways", async () => {
    const v = await start();
    const a = await saveSheet(v, sheet());
    expect(a).toBe("Plugins/Example Audio/Squish 7 - HEM build sheet.md");
    const old = v.entries.get(a)!.text;
    expect(await saveSheet(v, { ...sheet(), usd: 0.77 })).toBe(a);
    expect(v.entries.get(a)!.text).not.toBe(old);
    expect(v.notes.filter((e) => /HEM build sheet/.test(e.path))).toHaveLength(1);
    const body = v.entries.get("Plugins/Example Audio/Squish 7.md")!.body;
    expect(body.match(/^- \[\[Squish 7 - HEM build sheet( 2)?\]\]$/gm)).toHaveLength(1);
    expect(body.match(/^## HEM build sheets$/gm)).toHaveLength(1);
    expect(v.entries.get(a)!.body).toContain("Made from [[Squish 7]].");
  });
  it("saves a problem as an open one, with nothing called solved", async () => {
    const v = await start();
    const e = v.entries.get(await saveProblem(v, problem))!;
    expect(e.fields).toMatchObject({ type: "problem", status: "open", proof: "sourced", symptom: problem.title });
    expect(e.fields.fix ?? null).toBeNull();
    expect(e.body.match(/^## Sources$/gm)).toHaveLength(1);
    footnotesFit(e.body);
  });
});

describe("what leaves the device", () => {
  const note = (name: string, more: string, body: string) => ({ path: `Problems/${name}.md`, text: `---\ntype: problem\n${more}\n---\n\n${body}` });
  it("leaves out notes marked never and notes with a serial, and tells what it sends", async () => {
    const v = await start(
      { path: "My Rig.md", text: "---\ntype: rig\nos: Windows 11\nphone: Example Phone\nram_gb: 64\n---\n" },
      note("Squish crackles open", "status: solved\nfix: bigger buffer", "Squish crackles a lot"),
      note("Squish crackles secret", "ai_access: never", "Squish crackles hidden words"),
      note("Squish crackles key", "status: open", `Squish crackles. Serial: ${"9Z".repeat(6)}`),
      note("Cooking", "status: open", "Soup"),
    );
    const p = privateParts(v, "Squish crackles in my DAW");
    expect(p.rig).toBe("os: Windows 11\nram gb: 64");
    expect(p.notes.map((n) => n.title)).toEqual(["Squish crackles open"]);
    expect(p.notes[0]!.text).toContain("fix: bigger buffer");
    expect(relatedNotes(v, "Squish crackles in my DAW").map((e) => e.title)).toContain("Squish crackles secret");
    expect(relatedNotes(v, "the and of")).toEqual([]);
  });
  it("leaves out My Rig when it's marked never", async () => {
    const v = await start({ path: "My Rig.md", text: "---\ntype: rig\nos: Windows 11\nai_access: never\n---\n" });
    expect(privateParts(v, "anything here").rig).toBeUndefined();
  });
});

describe("templates and real notes with the same name", () => {
  it("My Rig stays My Rig, and links go to the real one", async () => {
    const v = await start();
    expect(v.freeName("My Rig")).toBe("My Rig");
    const path = await v.create("", "My Rig", "---\ntype: rig\n---\n");
    expect(v.find("My Rig")!.path).toBe(path);
    expect(v.freeName("My Rig")).toBe("My Rig 2");
    await expect(v.create("Templates", "My Rig", "x")).rejects.toThrow(/already a note/);
  });
});

describe("clones and the private folder", () => {
  const page: Source = { n: 1, title: "Jotter", url: "https://example.com/j", kind: "maker", parts: [{ url: "https://example.com/j", text: "Up to 5 people can edit one list at the same time." }] };
  const raw = (o: object) => ({ area: "Lists", name: "Shared lists", what: "Up to 5 people edit one list.", source: 1, quote: "Up to 5 people can edit one list", ...o });
  const features: Feature[] = [];
  const dropped = addFeatures(features, [raw({}), raw({ name: "shared-lists" }), raw({ name: "Big", what: "Up to 50 people." }), raw({ name: "Magic", quote: "it reads your mind" })], [page], "Jotter");
  const report: CloneReport = { type: "clone", kind: "app", title: "Jotter", maker: "Sample Works", date: "2026-12-27", model: "Claude", usd: 0.3, sources: [page], missing: [], features, names: ["Own Idea"], screens: [], data: [], tools: [], unknown: [], steps: [{ title: "Lists", build: "Make lists", test: "Reload", features: [0] }] };
  const start = async () => {
    const v = new Vault(memoryStore(templateFiles(new Date())));
    await v.load();
    return v;
  };

  it("keeps only features a page proves, once each", () => {
    expect(features.map((f) => f.name)).toEqual(["Shared lists"]);
    expect(dropped).toBe(2);
  });
  it("takes the other company's names out and finds features without a step", () => {
    expect(ownWords(["Jotter", "Sample Works"])("Like Jotter by Sample Works, not Jotters")).toBe("Like the original by the original, not Jotters");
    const { plan, left } = tidyPlan({ names: ["My Jotter", "Own Idea"], screens: [], data: [], tools: [], unknown: [], steps: [{ title: "A", build: "B", test: "", features: [2, 2, 9, 0] }] }, 3, "Jotter", "");
    expect([plan.names, plan.steps[0]!.features, left]).toEqual([["Own Idea"], [1], [0, 2]]);
  });
  it("puts the rules on the sheet, and says when a feature has no step", () => {
    const text = markdownOf(report);
    expect(text).toMatch(/Copy none of it, not one line/);
    expect(text).toMatch(/one real Setup\.exe/);
    expect(text).not.toMatch(/NOT READY/);
    expect(markdownOf({ ...report, steps: [] })).toMatch(/NOT READY TO BUILD.*F1 Shared lists/);
  });
  it("saves a clone once, in the private folder, closed to AI", async () => {
    const v = await start();
    const path = await saveClone(v, report, { id: "job-1" });
    expect(path).toBe(`${PRIVATE}/Jotter - HEM build sheet.md`);
    expect(v.entries.get(path)!.fields.ai_access).toBe("never");
    expect(cloneNote(v, "job-1")!.path).toBe(path);
    expect(await saveClone(v, report, { id: "job-1" })).toBe(path);
    expect(v.notes.filter((e) => e.path.startsWith(PRIVATE)).length).toBe(1);
  });
  it("puts a new sheet in the old one's note, and keeps the old one as an older version", async () => {
    const store = memoryStore(templateFiles(new Date()));
    const kept: string[] = [];
    const v = new Vault({ ...store, apply: (b) => (kept.push(...(b.snapshots ?? []).map((x) => x.text)), store.apply(b)) });
    await v.load();
    await saveClone(v, plugin(), { id: "study" });
    await v.create("Inbox", "Squish 7 - HEM build sheet", "taken");
    const path = await saveClone(v, sheet(), { id: "sheet-1", from: "study" });
    expect(path).toBe(`${PRIVATE}/Squish 7 - HEM build sheet 2.md`);
    await v.change(path, v.entries.get(path)!.text.replace("not built yet. The download link goes here.", "https://example.com/Setup.exe").replace("drives Threshold", "drives the old way"));
    const old = v.entries.get(path)!.text;
    expect(await saveClone(v, sheet(), { id: "sheet-2", from: "study" }, new Date(), ["sheet-1"])).toBe(path);
    const e = v.entries.get(path)!;
    expect(v.notes.filter((n) => n.path.startsWith(PRIVATE)).map((n) => n.title).sort()).toEqual(["Squish 7 - HEM build sheet 2", "Squish 7 - study"]);
    expect([e.fields.research_id, e.fields.ai_access]).toEqual(["sheet-2", "never"]);
    expect(e.text).toContain("**Finished build:** not built yet");
    expect(e.text).toContain("**Finished build, from an older sheet:** https://example.com/Setup.exe");
    expect(e.text).not.toContain("the old way");
    expect(kept).toContain(old);
    // The old job was removed from the list: the name finds it. It can be done again and again.
    expect(await saveClone(v, sheet(), { id: "sheet-3", from: "study" })).toBe(path);
    expect(v.entries.get(path)!.text.match(/from an older sheet/g)).toHaveLength(1);
  });
  it("never hands a private note to research, even one marked allow", async () => {
    const v = await start();
    const text = (await v.create("Inbox", "Jotter crackles", "---\ntype: note\nai_access: allow\n---\nJotter crackles loudly"), v.entries.get("Inbox/Jotter crackles.md")!.text);
    expect(privateParts(v, "Jotter crackles").notes.length).toBe(1);
    const move = v.planMove([["Inbox/Jotter crackles.md", `${PRIVATE}/Jotter crackles.md`]]);
    await v.applyMove(move);
    expect(v.entries.get(`${PRIVATE}/Jotter crackles.md`)!.text).toBe(text);
    expect(privateParts(v, "Jotter crackles").notes).toEqual([]);
    await v.create(PRIVATE, "New one", "---\nai_access: allow\n---\nx");
    expect(v.entries.get(`${PRIVATE}/New one.md`)!.fields.ai_access).toBe("never");
  });
  it("is always there, and can't be renamed, moved or deleted", async () => {
    const store = memoryStore([]);
    await store.setSetting("folders", ["Inbox"]);
    const v = new Vault(store);
    await v.load();
    expect(v.allFolders()).toContain(PRIVATE);
    expect(() => v.planFolderMove(PRIVATE, "Open")).toThrow(/keeps its name/);
    await expect(v.removeFolder(PRIVATE)).rejects.toThrow(/can't be deleted/);
  });
});

describe("the names on the knobs", () => {
  const list = (...c: Control[]) => c.map((x, i) => ({ c: x, i }));
  it("keeps the names every producer knows", () => {
    const names = normalNames(list(control("Detection cutoff"), control("Threshold"), control("Input gain", { section: "Shared" }), control("Output gain", { section: "Shared" }), control("Mix (component plugin)", { section: "Shared" }), control("Pan"), control("Width"), control("Bypass"), control("Listen")));
    expect([...names.values()]).toEqual(["Cutoff", "Threshold", "Input", "Output", "Mix", "Pan", "Width", "Bypass", "Listen"]);
  });
  it("tells two of the same apart", () => {
    const names = [...normalNames(list(control("Attack", { section: "Low" }), control("Attack", { section: "High" }), control("Gain"), control("Gain"))).values()];
    expect(names).toEqual(["Low Attack", "High Attack", "Gain 1", "Gain 2"]);
  });
  it("knows a made-up name from a normal one", () => {
    expect(["Threshold", "Output peak level", "Band 2 Q"].every((n) => isNormal(control(n)))).toBe(true);
    expect(["Fur", "Turbo Magic"].some((n) => isNormal(control(n)))).toBe(false);
    expect(renamed([{ c: control("Fur"), i: 0, name: "Warmth" }, { c: control("Input gain"), i: 1, name: "Input" }, { c: control("Mix"), i: 2, name: "Stage Blend" }])).toEqual(["C3 is Mix, not Stage Blend"]);
  });
});
