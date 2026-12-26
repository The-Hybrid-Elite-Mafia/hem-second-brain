// Everything here is made up: the plugins, the companies, the people and the numbers.
import { describe, expect, it } from "vitest";
import { copyText, esc, markdownOf } from "../../src/research/markdown";
import { changesFor, noteFor, privateParts, relatedNotes, savePlugin, saveAnswer, saveProblem, saveSheet } from "../../src/research/save";
import type { Control, PluginReport, ProblemReport, Proof, SheetReport } from "../../src/research/types";
import { costOf, Money, mostFor, type Sql } from "../../server/money";
import { findQuote, hideSerials, kindOf, loneHeadings, manualLinks, manualTree, markFor, mentions, neverMaker, numbersFit, pageText, rightPages, type Source } from "../../server/proof";
import { gapsIn } from "../../src/research/gaps";
import { finishAnswer } from "../../server/answer";
import { AI } from "../../server/settings";
import { splitNote } from "../../src/vault/note";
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
    if (q.startsWith("INSERT OR REPLACE INTO choice")) t.choice.set("dayCap", a[0]!);
    if (q.startsWith("SELECT value")) return rows(t.choice.has("dayCap") ? [{ value: t.choice.get("dayCap") }] : []);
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
  it("has the cap Steven set", () => expect(AI.monthCap).toBe(25));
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
  plans: p.controls.map((c, i) => ({ hemStart: i === 1 ? "10 ms" : "0 dB", startWhy: i === 1 ? "A time needs a value" : "", build: `drives ${c.name}`, test: `measure ${c.name}` })),
  path: [{ text: "Input to detector", fact: 0 }, { text: "Core color", fact: 2 }, { text: "Mix at the end" }],
  parts: [{ name: "Detector", controls: [0, 1, 2], method: "Smoothed level", steps: ["Do it"], proofs: [{ source: 1, url: "https://example.net/paper", quote: "a smoothed level" }] }, { name: "Color", controls: [3], method: "Waveshaper", steps: ["Shape"], proofs: [] }],
  assumed: [{ what: "Knee", value: "6 dB", why: "Common", check: "Sweep it" }], unknown: [{ what: "The feel", check: "Listen on drums" }],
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
  it("counts what's missing, and doesn't ask a meter or a button for a range", () => {
    expect(gapsIn({ controls: [c("knob", "0 to 1", "0"), c("knob", "0 to 1", ""), c("meter", "", ""), c("button", "", ""), c("switch", "", "")] }).thin).toBe(false);
    expect(gapsIn({ controls: [c("knob", "", ""), c("knob", "0 to 1", ""), c("knob", "0 to 1", "1")] }).thin).toBe(true);
    expect(gapsIn({ controls: [] }).thin).toBe(true);
  });
  it("puts a warning on the sheet itself", () => {
    const s = sheet();
    s.plugin.controls = s.plugin.controls.map((x) => ({ ...x, range: "", start: "" }));
    expect(markdownOf(s)).toContain("WARNING: this sheet has big gaps.");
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
  it("leads with the HEM name, and keeps the original's word only for looking it up", () => {
    const s = sheet();
    s.names = ["Made Up Name"];
    s.plans[0] = { ...s.plans[0]!, hemName: "Trigger Level", hemChoices: "Fat = Warm" };
    const md = markdownOf(s);
    expect(md).toMatch(/- \[ \] \*\*C1\*\* \*\*HEM name: Trigger Level\*\*\n  - HEM names for the choices: Fat = Warm\.\n  - In the original: \*\*Threshold\*\*/);
    expect(md).toContain("**C2** **HEM name: ask Steven**");
    expect(md).toContain("Ideas to show Steven: Made Up Name. Nobody has checked");
    expect(md).toContain("Don't copy the original's preset names or settings.");
  });
  const md = markdownOf(sheet());
  it("has every control on its own, even two with the same name", () => {
    expect(md.match(/^- \[ \] \*\*C\d+\*\*/gm)).toHaveLength(5);
    expect(md).toContain("Build all 5 controls below. Don't drop any and don't combine any.");
    for (const w of ["drives Threshold", "drives Attack", "measure GR", "HEM version starts at: 10 ms. A time needs a value."]) expect(md).toContain(w);
    footnotesFit(md);
  });
  it("still lists a control that has no plan", () => {
    const s = sheet();
    s.plans[2] = { hemStart: "", startWhy: "", build: "", test: "" };
    expect(markdownOf(s).match(/^- \[ \] \*\*C\d+\*\*/gm)).toHaveLength(5);
    expect(markdownOf(s)).toContain("Build: not worked out. Do this before building.");
  });
  it("puts every guess in one list, numbered, and nothing marked guess anywhere else", () => {
    const list = md.slice(md.indexOf("## ASSUMED"), md.indexOf("## Tests that prove"));
    const have = new Set([...list.matchAll(/^- \*\*A(\d+)\*\*/gm)].map((m) => m[1]));
    for (const m of md.matchAll(/ASSUMED A(\d+)/g)) expect(have.has(m[1])).toBe(true);
    for (const w of ["C4 Color", "Maybe a tube", "Mix at the end", "Core color", "How to build \"Color\"", "Knee"]) expect(list).toContain(w);
    expect(md).not.toContain("*Guess*");
  });
  it("has Steven's rules, the parts he asked for and the tests", () => {
    for (const w of ["Our own name", "no decompiling", "C++23", "No JUCE", "ASIO", "Knobs start at zero unless", "No fake meters", "## Signal path, in order", "## Modes", "## Meters", "## Latency", "## Sidechain", "## Mono and stereo", "## How to build each part", "Bypass is exact", "Levels match", "No clicks", "No memory grabbed on the audio thread", "## What we can't know from the outside", "ask Steven. Don't pick one yourself", "https://example.net/paper"]) expect(md).toContain(w);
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
    await saveSheet(v, sheet());
    const body = v.entries.get("Plugins/Example Audio/Squish 7.md")!.body;
    expect(body.match(/^- \[\[Squish 7 - HEM build sheet( 2)?\]\]$/gm)).toHaveLength(2);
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
