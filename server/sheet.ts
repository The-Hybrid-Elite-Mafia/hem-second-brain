import { gapsIn, gapWords, idleAt, isMeter, leftOff, missingOf, settingsFor } from "../src/research/gaps";
import { forBuilding, NOT_FOR_BUILDING } from "../src/research/gaps";
import { builtOf, hasSidechain, problemsOf } from "../src/research/check";
import { isNormal, normalNames } from "../src/research/names";
import { amounts, noInvented } from "../src/research/numbers";
import type { BuildPart, ControlPlan, PluginReport, SheetReport } from "../src/research/types";
import { Trouble } from "./trouble";
import { findQuote, kindOf, plain, type Source } from "./proof";
import { arr, clean, int, obj, pages, RULES, type Steps, str, type Work } from "./work";

interface Data {
  parts: { name: string; controls: number[]; query: string }[];
  path: SheetReport["path"];
  built: BuildPart[];
  testing: NonNullable<SheetReport["testing"]>;
  unknown: SheetReport["unknown"];
  plans: ControlPlan[];
  asked: number;
  names: string[];
  renamed?: number;
  checks?: number;
  unsettled?: string[];
  /** The version with the fewest mistakes so far, in case a fix makes it worse. */
  best?: { score: number; draft: Draft };
  /** Why it had to stop fixing. */
  stopped?: string;
}
type Draft = Pick<Data, "path" | "built" | "plans"> & { unsettled: string[] };
type W = Work<Data>;

const PAGE_MAX = 14_000;
/** How many controls Claude plans in one go, so the answer never gets cut off. */
const AT_ONCE = 40;
/** How often Claude may read and repair a sheet before it is shown. */
const TURNS = 4;

const RULES_FOR_BUILD = `${RULES}

You are planning a plugin for the producer's own brand, HEM. It does the same job as the plugin in the report, with the same controls, the same ranges and the same behavior. Only the plugin's name, the look and the code are his own, and the code is written from scratch.
- The plugin has its own name, layout, look and code. Its knobs keep their normal names, such as Threshold and Mix. Never plan to use the other company's names, logo, artwork, layout, presets or code, and never plan to open up, decompile or copy their plugin.
- In everything you write, call their plugin "the original". Never write its name or its maker's name.
- It's written in C++23 on his own Hybrid Core. No JUCE. VST3, and a standalone with ASIO.
- No presets of any kind: no preset menu, no preset files, no suggested settings. Don't mention presets. The plugin still saves its knob positions with the song.
- Every control does its real job. No dead knobs, no fake meters and no placeholders. No memory is grabbed on the audio thread.
- Build with published methods. What nobody has published is a guess, and has to be called one.
- Never make up a number for how the original behaves. When a time, a level, a slope, a ratio or a frequency isn't in the report, write "set by testing" where the number would go.
- The numbers the report does give are right. Never leave one out and never call one "set by testing".
- In everything you write, call a control only by its number, such as C3. The app puts its name in. Never give a control a name, a label or a nickname in the text.
- The app prints each control's range and start itself. Never write another one. "Neutral" for a mix knob is 100%, fully processed.
- It's built as a plugin by itself. There is no rack, no chain of modules and no overview page. It's on when it opens.
- Decide each thing once: one place in the signal path for each control, one method for each job. Say it the same way everywhere.
- When the report says a control does nothing at a setting, the math has to give exactly nothing there: no soft knee that reaches past it, no rounding left over.
- The math has to behave with silence going in: a level compared with silence can't come out as loud, so nothing is turned down or up between sounds.
- Only talk about a sidechain input when the report has one. A copy of the sound that only the detector hears is "the listening copy". Never write about prices, sales, trials or licenses.`;

const PLAIN = /^(?:the )?(?:de-?esser|compressor|limiter|gate|expander|reverb|delay|echo|chorus|flanger|phaser|eq|equali[sz]er|saturat(?:or|ion)|distortion|clipper|imager|pitch|vocoder|tape|filter|tremolo|vibrato)$/i;
/** Words that belong to the other company: its name, and the plugin's. */
const theirs = (r: PluginReport) => {
  const [maker, title] = [r.maker.trim(), r.title.trim()];
  // "Suite 3 De-esser" gives "Suite 3" too. The kind of effect is a plain word anybody may use.
  const whole = /^(.*\d)\s+\D+$/.exec(title)?.[1];
  return [title, whole, whole?.replace(/\s*\d+$/, ""), maker].filter((x): x is string => Boolean(x) && x!.length > 2 && !PLAIN.test(x!)).sort((a, b) => b.length - a.length);
};
const borrowed = (name: string, r: PluginReport) => {
  // "Squish 7" also takes "Squish" out of the ideas for a name.
  const bare = r.title.replace(/\s*\d+$/, "");
  return [...theirs(r), ...(bare.length > 2 && !PLAIN.test(bare) ? [bare] : [])].some((t) => plain(name).includes(plain(t)));
};
/** The plans talk about "the original", so no name of theirs ends up in code or on a screen. */
function unbranded<T>(x: T, r: PluginReport): T {
  const words = theirs(r).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const swap = (v: unknown, key = ""): unknown =>
    typeof v === "string" && !["url", "quote", "place"].includes(key) ? v.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:the )?(?:${words.join("|")})(?![\\p{L}\\p{N}])`, "giu"), "the original").replace(/the original(?: the original)+/g, "the original").replace(/^the original/, "The original")
    : Array.isArray(v) ? v.map((y) => swap(y))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, y]) => [k, swap(y, k)]))
    : v;
  return words.length ? (swap(x) as T) : x;
}

/** Everything the research can back up, for checking the numbers in a plan. The usual settings count as our choice. */
const saidIn = (r: PluginReport) => [...r.controls.map((c) => { const s = settingsFor(r, c); const all = `${c.what} ; ${c.range} ; ${c.start} ; ${c.steps} ; ${c.proof.quote} ; ${s.range?.value ?? ""} ; ${s.start?.value ?? ""}`; return `${all} ; ${c.unit ? amounts(`${c.range} ; ${c.start} ; ${c.steps}`).filter((a) => !a.unit).map((a) => `${a.value} ${c.unit}`).join(" ; ") : ""}`; }), ...r.facts.filter((f) => f.mark === "maker" || f.mark === "measured").map((f) => `${f.text} ${f.proof.quote}`)].join("\n");

const reportOf = (w: W) => {
  const r = w.load(w.ask.from ?? "");
  if (r?.type !== "plugin") throw new Trouble("not-found", "The plugin report for this build sheet isn't here any more. Research the plugin again first.", 404);
  if (!r.controls.length) throw new Trouble("not-found", "The report has no controls in it, so there is nothing to build from.", 409);
  return r;
};
const PRESET = /\bpresets?\b/i;
const DYNAMIC = /de-?ess|compress|limit|gate|expand|duck|level(?:l?er|l?ing)|transient/i;

/** The report as short lines. The same text every time, so it's only paid for in full once. */
const lines = (r: PluginReport) =>
  `<report plugin=${JSON.stringify(r.title)} maker=${JSON.stringify(r.maker)}>
CONTROLS
${r.controls.map((c, i) => leftOff(r)(c) ? `C${i + 1} | not built, never mention it` : `C${i + 1} | ${c.section || "-"} | ${c.name} | ${c.kind} | ${c.what || "what it does is not known"} | range: ${c.range || "not known"} | default: ${c.start || "not known"} | steps: ${c.steps || "not known"} | unit: ${c.unit || "-"}`).join("\n")}
FACTS
${r.facts.flatMap((f, i) => (!forBuilding(f) ? [] : [`F${i} | ${f.topic} | ${f.mark} | ${f.text}`])).join("\n")}
NOT KNOWN
${missingOf(r).filter((m) => !NOT_FOR_BUILDING.test(m)).join("\n")}
</report>`.replace(/[\u0000-\u0008]/g, "");

/** What is settled already. Every later step gets this same list, so none of them can pick its own. */
const settled = (r: PluginReport, d: Data) =>
  `<settled>
${builtOf({ plugin: r, plans: d.plans }).map(({ c, i, set }) => `C${i + 1} | ${isMeter(c) ? "meter or display, nothing to set" : `range: ${set.range ? set.range.value || "set by testing" : "a button"} | starts at: ${set.start?.value || "set by testing"}`}${idleAt(c) ? ` | does exactly nothing at ${idleAt(c)}` : ""}`).join("\n")}
Sidechain input: ${hasSidechain(r) ? "yes" : "none"}
</settled>`;
const decided = (d: Data) =>
  `<path>
${d.path.map((p, i) => `${i + 1}. ${p.text} | controls: ${(p.controls ?? []).map((n) => `C${n + 1}`).join(", ") || "-"}`).join("\n")}
</path>
${d.built.map((p, i) => `<part number="${i + 1}" name=${JSON.stringify(p.name)} controls="${p.controls.map((n) => `C${n + 1}`).join(", ")}">
Method: ${p.method}
${p.steps.map((x, j) => `${j + 1}. ${x}`).join("\n")}
</part>`).join("\n")}`;
const live = (r: PluginReport) => {
  const off = leftOff(r);
  return r.controls.flatMap((c, i) => (off(c) ? [] : [i]));
};
/** Gives every control that has a normal name that name. The rest need one of ours. */
function nameNormal(r: PluginReport, d: Data) {
  const list = live(r).filter((i) => !d.plans[i]!.special).map((i) => ({ i, c: r.controls[i]! }));
  for (const [i, name] of normalNames(list)) d.plans[i]!.hemName = name;
}
/** Controls whose maker made up the name, and that have no good one of ours yet: none, the maker's own, or one that is taken. */
const badNames = (r: PluginReport, d: Data) =>
  live(r).filter((i, _, all) => {
    if (!d.plans[i]!.special) return false;
    const mine = plain(d.plans[i]!.hemName ?? "");
    return !mine || mine === plain(r.controls[i]!.name) || borrowed(d.plans[i]!.hemName!, r) || all.some((j) => j !== i && (j < i || !d.plans[j]!.special) && plain(d.plans[j]!.hemName ?? "") === mine);
  });
const sheetOf = (r: PluginReport, d: Data) => unbranded({ plans: d.plans, path: d.path, parts: d.built, testing: d.testing, unknown: d.unknown, unsettled: d.unsettled ?? [] }, r);
const wrongIn = (r: PluginReport, d: Data) => problemsOf({ type: "sheet", plugin: r, ...sheetOf(r, d) } as SheetReport);

/** A control with two places keeps the first. One with none goes where its part sits. Says which ones it moved. */
function placeLoose(r: PluginReport, d: Data): number[] {
  const moved: number[] = [];
  for (const i of live(r)) {
    const at = d.path.flatMap((s, k) => (s.controls?.includes(i) ? [k] : []));
    const mates = d.built.filter((p) => p.controls.includes(i)).flatMap((p) => p.controls);
    const to = at[0] ?? d.path.findIndex((s) => s.controls?.some((n) => mates.includes(n)));
    if (at.length === 1 || to < 0) continue;
    d.path.forEach((s, k) => (s.controls = [...(s.controls ?? []).filter((n) => n !== i), ...(k === to ? [i] : [])]));
    moved.push(i);
  }
  return moved;
}

export const sheetSteps: Steps = {
  plan: {
    says: "Splitting the plugin into parts",
    async run(w: W) {
      const r = reportOf(w);
      const a = await w.claude.ask<{ parts: Data["parts"]; names: string[]; controls: ({ control: number } & Pick<ControlPlan, "hemName" | "special" | "hemChoices" | "start" | "range">)[] }>({
        system: RULES_FOR_BUILD,
        shared: lines(r),
        question: `Split the audio engine into the parts that have to be built, at most 8, in the order the sound goes through them. Metering counts as a part. For each:
- "name": a plain name, such as "Level detector" or "Oversampling".
- "controls": the C numbers this part uses, without the letter.
- "query": a web search that would find a published, public way to build it: a paper, a textbook page, a cookbook or a technical article. Use technical words. Never put the plugin's name or its maker in the search.

Also give "names": 5 ideas for what the HEM plugin could be called. Short, easy to say, about what it does to the sound. Nothing that sounds like the original, its maker, or another plugin you know.

And "controls": one entry for each of these, none left out: ${live(r).map((i) => `C${i + 1}`).join(", ")}.
- "control": the number, without the letter.
- "special": true only when its maker made up the name, so no other plugin would call it that. False for every normal word: Threshold, Cutoff, Listen, Mix, Input, Output, Pan, Width, Bypass, Attack, Tone and the like. Normal names stay as they are.
- "hemName": only when "special" is true: our own name for it, one to three plain words that say what it does. Otherwise "".
- "hemChoices": only for choices in a menu or a mode whose names the maker made up: our own name for each of those, as "original = our name", split by commas. Normal words and values such as Vintage, Soft or 2:1 stay as they are. Otherwise "".
- "start": only when the report's default is not known: the setting that changes the sound the least while the plugin still works, inside the range. A mix is 100%. When the default is known, or for a meter, "".
- "range": only when the report's range is not known and the control isn't special to this plugin, such as an amount or a gain: the usual range for a control like that. Otherwise "".`,
        schema: obj({ parts: arr(obj({ name: str, controls: arr(int), query: str })), names: arr(str), controls: arr(obj({ control: int, special: { type: "boolean" }, hemName: str, hemChoices: str, start: str, range: str })) }),
        maxOut: 20_000,
      });
      const parts = a.parts.filter((p) => p.name && p.query).slice(0, 8).map((p) => ({ ...p, controls: p.controls.map((n) => n - 1) }));
      if (!parts.length) throw new Trouble("bad-answer", "Claude couldn't split this plugin into parts, so there is no sheet.", 502);
      const names = a.names.map((x) => clean(x, 40)).filter((x) => x && !borrowed(x, r)).slice(0, 5);
      Object.assign(w.data, { names, parts, path: [], built: [], testing: [], unknown: [], plans: r.controls.map(() => ({ hemName: "", build: "", test: "" })), asked: 0 } satisfies Data);
      const mine = new Set(live(r));
      for (const c of a.controls) if (mine.has(c.control - 1)) {
        const own = r.controls[c.control - 1]!;
        const special = !isNormal(own) && (c.special === true || borrowed(own.name, r));
        Object.assign(w.data.plans[c.control - 1]!, { hemName: special ? clean(c.hemName, 60) : "", ...(special && { special }), hemChoices: clean(c.hemChoices, 600), start: clean(c.start, 60), range: clean(c.range, 80) });
      }
      nameNormal(r, w.data);
      return { step: badNames(r, w.data).length ? "names" : "methods" };
    },
  },
  names: {
    says: "Finding our own name for the made-up ones",
    async run(w: W) {
      const { data } = w;
      const r = reportOf(w);
      const again = badNames(r, data);
      // They get three more tries. After that Steven picks.
      if (again.length && (data.renamed ?? 0) < 3) {
        data.renamed = (data.renamed ?? 0) + 1;
        const a = await w.claude.ask<{ names: { control: number; hemName: string }[] }>({
          system: RULES_FOR_BUILD,
          shared: lines(r),
          question: `These controls need a new name of our own, because their maker made up the old one, and the last idea was missing, was theirs or was used twice: ${again.map((i) => `C${i + 1}`).join(", ")}.
"hemName" is one to three plain words a producer gets right away. It can't be the original's word for it, and can't be any of these, which are taken: ${live(r).filter((i) => !again.includes(i)).map((i) => data.plans[i]!.hemName).join(", ") || "none"}.`,
          schema: obj({ names: arr(obj({ control: int, hemName: str })) }),
          maxOut: 6000,
          effort: "low",
        });
        for (const n of a.names) if (again.includes(n.control - 1)) data.plans[n.control - 1]!.hemName = clean(n.hemName, 60);
        return { step: "names" };
      }
      for (const i of badNames(r, data)) data.plans[i]!.hemName = "";
      return { step: "methods" };
    },
  },
  methods: {
    says: "Finding published ways to build each part",
    async run({ data, web, sources }: W) {
      const lists = await Promise.all(data.parts.map((p) => web.search(clean(p.query, 300), { max: 5 })));
      const urls: string[] = [];
      for (let i = 0; i < 5; i++) for (const l of lists) if (l[i] && kindOf(l[i]!.url, new Set()) !== "video" && !urls.includes(l[i]!.url) && urls.length < 16) urls.push(l[i]!.url);
      const all = lists.flat();
      const texts = await web.read(urls);
      urls.forEach((url, i) => {
        const hit = all.find((f) => f.url === url)!;
        const text = texts.get(url) ?? hit.content;
        if (text) sources.push({ n: i + 1, title: hit.title, url, kind: kindOf(url, new Set()), parts: [{ url, text: text.slice(0, PAGE_MAX) }] });
      });
      return { step: "engine" };
    },
  },
  engine: {
    says: "Working out how to build each part",
    async run(w: W) {
      const { data, claude, sources } = w;
      const r = reportOf(w);
      const a = await claude.ask<{ parts: { name: string; controls: number[]; method: string; steps: string[]; proofs: { source: number; quote: string }[] }[]; path: { text: string; fact: number | null; controls: number[] }[]; testing: Data["testing"]; unknown: Data["unknown"] }>({
        system: RULES_FOR_BUILD,
        shared: lines(r),
        question: `${pages(sources) || "(No pages on methods were found.)"}

${settled(r, data)}

The parts to build: ${JSON.stringify(data.parts.map(({ name, controls }) => ({ name, controls: controls.map((n) => n + 1) })))}

1. "parts": the same parts in the same order, with the same "controls". "method" names the published method in a sentence. "steps" are build steps for a programmer, with the math written out in plain text. "proofs" holds quotes from the pages that back up the method. If no page backs it, still give the best way you know, with an empty "proofs" list. The sheet will then call it a guess. When there is a choice of method, pick one and only write that one.
2. "path": the signal path from input to output, one line for each stage. Include where mono and stereo split, where the listening copy is taken, where bypass and mix sit and which signal is their dry side, where each meter reads, and where latency is added and reported. "controls" holds the C numbers that sit at that stage, without the letter. Every control in the settled list, meters and buttons too, sits at exactly one stage. A readout sits with the control it shows. The parts have to follow this same order. Leave out what no source tells and put it in "testing" instead when it's a number. "fact" is the F number that says so, without the letter, or null when it's your guess.
3. "testing": everything about how the original behaves that the report doesn't give and that has to be set by testing: how fast it grabs and lets go, curves, slopes, detector type, the most it can turn down, main controls with no known range. "what" says it plainly, in words a producer knows, with no number. "check" says how to find it: what to play, what to measure, and how to know it's right.
4. "unknown": what can't be known from the outside at all, so it needs listening and testing. "check" says what to play, what to compare and what to listen for.`,
        schema: obj({
          parts: arr(obj({ name: str, controls: arr(int), method: str, steps: arr(str), proofs: arr(obj({ source: int, quote: str })) })),
          path: arr(obj({ text: str, fact: { type: ["integer", "null"] }, controls: arr(int) })),
          testing: arr(obj({ what: str, check: str })),
          unknown: arr(obj({ what: str, check: str })),
        }),
        maxOut: 32_000,
      });
      const known = new Set(live(r));
      const places = (l: number[]) => [...new Set(l.map((n) => n - 1))].filter((n) => known.has(n));
      const said = saidIn(r);
      data.built = a.parts.map((p) => ({ name: clean(p.name, 80), controls: places(p.controls), method: noInvented(clean(p.method, 800), said), steps: p.steps.map((s) => noInvented(clean(s, 1200), said)).filter((s) => s && !PRESET.test(s)), proofs: p.proofs.flatMap((q) => findQuote(sources, q.source, q.quote) ?? []) }));
      data.path = a.path.map((p) => ({ text: noInvented(clean(p.text, 500), said), controls: places(p.controls), ...(p.fact !== null && r.facts[p.fact] && { fact: p.fact }) }));
      const plainOnes = (l: Data["testing"]) => l.map((x) => ({ what: noInvented(clean(x.what), said), check: clean(x.check) })).filter((x) => x.what && !PRESET.test(x.what));
      data.testing = plainOnes(a.testing);
      data.unknown = plainOnes(a.unknown);
      // The one thing everybody needs for this kind of plugin, so it's never left unsaid.
      const speed = /\b(?:attack|release)\b/i;
      if (DYNAMIC.test(`${r.title} ${r.fields.find((f) => f.name === "category")?.value ?? ""}`) && !r.controls.some((c) => speed.test(c.name)) && !r.facts.some((f) => speed.test(f.text) && /\d/.test(f.text)) && !data.testing.some((x) => /attack|release|how fast|let(?:s|ting)? go|grab/i.test(x.what)))
        data.testing.unshift({ what: "How fast it grabs the sound, and how fast it lets go.", check: "Play short bursts of the sound it reacts to, then silence, and look at how the level moves. Set ours until it moves the same as the original, or until it sounds right to Steven if there is no original to compare with." });
      return { step: "controls" };
    },
  },
  controls: {
    says: "Planning every control",
    async run(w: W) {
      const { data, claude } = w;
      const r = reportOf(w);
      const said = saidIn(r);
      const todo = live(r).filter((i) => !data.plans[i]!.build).slice(0, AT_ONCE);
      // Asked again for any it skipped, but not forever.
      if (!todo.length || data.asked >= Math.ceil(r.controls.length / AT_ONCE) + 2) return { step: "check" };
      data.asked++;
      const a = await claude.ask<{ plans: { control: number; build: string; test: string }[] }>({
        system: RULES_FOR_BUILD,
        shared: lines(r),
        question: `${settled(r, data)}
${decided(data)}

The signal path and the parts above are final. Plan these controls so they fit them exactly, one entry for each, none left out and none joined: ${todo.map((i) => `C${i + 1}`).join(", ")}.
- "control": the number, without the letter.
- "build": what it drives in the engine: the exact thing it changes, how the value maps to it over its whole range, and how it's smoothed so it doesn't click. Use the method and the place the parts and the path give it. For a meter, where it reads and how it moves.
- "test": how to prove with numbers that it does its job: the signal to play, what to measure, and what the reading must be. It has to match the place in the path and the method. Don't invent numbers the report doesn't have. Say "set by testing" instead.`,
        schema: obj({ plans: arr(obj({ control: int, build: str, test: str })) }),
        maxOut: 24_000,
      });
      for (const p of a.plans) if (todo.includes(p.control - 1) && p.build && p.test) Object.assign(data.plans[p.control - 1]!, { build: noInvented(clean(p.build, 900), said), test: clean(p.test, 900) });
      return { step: "controls" };
    },
  },
  check: {
    says: "Checking the sheet for contradictions",
    async run(w: W) {
      const { data, claude } = w;
      const r = reportOf(w);
      const said = saidIn(r);
      const found = wrongIn(r, data);
      const turn = (data.checks = (data.checks ?? 0) + 1);
      if (turn > 1 && found.length < (data.best?.score ?? Number.POSITIVE_INFINITY)) data.best = { score: found.length, draft: structuredClone({ path: data.path, built: data.built, plans: data.plans, unsettled: data.unsettled ?? [] }) };
      // Claude reads the whole sheet once, and keeps repairing it while something is still wrong.
      if (!data.stopped && (turn === 1 || (turn <= TURNS && found.length))) {
        const a = await claude.ask<{ fixes: { where: "path" | "method" | "step" | "build" | "test"; number: number; step: number; text: string }[]; places: { control: number; step: number }[]; unsettled: string[] }>({
          system: RULES_FOR_BUILD,
          shared: lines(r),
          question: `${settled(r, data)}
${decided(data)}
<controls>
${live(r).map((i) => `C${i + 1} build: ${data.plans[i]!.build}\nC${i + 1} test: ${data.plans[i]!.test}`).join("\n")}
</controls>

This is a finished build sheet. Read all of it and look for places where it disagrees with itself or with the report. Check each control against the settled list, the path, its part, its build line and its test. Look for: a control that sits in two places, two methods for one job, a different range or start, two different dry signals, a meter that reads in two places, a test that would fail when the build line is followed, math that does something at a setting where the report says it does nothing, and a plugin that does nothing when it opens and its main control is moved.
${found.length ? `The app already found these:\n${[...new Set(found)].map((x) => `- ${x}`).join("\n")}\n` : ""}
Pick one answer for each and rewrite every line that says something else. The settled list always wins.
- "fixes": only lines that have to change, with the whole new line in "text". "where" is path, method, step, build or test. "number" is the number of the path step, the part or the control. "step" is the step inside a part, or 0.
- "places": for a control with no place or more than one in the path, the one step it belongs to.
- "unsettled": only real contradictions that you could not end by picking one answer, and why, in plain words. Something nobody knows yet is not a contradiction. Empty when nothing disagrees.`,
          schema: obj({ fixes: arr(obj({ where: { type: "string", enum: ["path", "method", "step", "build", "test"] }, number: int, step: int, text: str })), places: arr(obj({ control: int, step: int })), unsettled: arr(str) }),
          maxOut: 24_000,
        }).catch((e: unknown) => {
          // The first reading has to happen. After that, a sheet with its mistakes named is better than none.
          if (turn === 1 || !(e instanceof Trouble) || !["job-cap", "cap", "day-cap"].includes(e.code)) throw e;
          data.stopped = e.message;
        });
        if (!a) return { step: "check" };
        const mine = new Set(live(r));
        for (const f of a.fixes) {
          const text = f.where === "test" ? clean(f.text, 900) : noInvented(clean(f.text, 1200), said);
          if (!text || PRESET.test(text)) continue;
          const [step, part, plan] = [data.path[f.number - 1], data.built[f.number - 1], mine.has(f.number - 1) ? data.plans[f.number - 1] : undefined];
          if (f.where === "path" && step) {
            // The old words had a source. The new ones are ours.
            if (step.text !== text) delete step.fact;
            step.text = text;
          } else if (f.where === "method" && part) part.method = text;
          else if (f.where === "step" && part?.steps[f.step - 1]) part.steps[f.step - 1] = text;
          else if ((f.where === "build" || f.where === "test") && plan) plan[f.where] = text;
        }
        for (const p of a.places) if (mine.has(p.control - 1) && data.path[p.step - 1]) data.path.forEach((x, i) => (x.controls = [...(x.controls ?? []).filter((n) => n !== p.control - 1), ...(i === p.step - 1 ? [p.control - 1] : [])]));
        data.unsettled = a.unsettled.map((x) => clean(x, 300)).filter(Boolean);
        return { step: "check" };
      }

      if (data.best && data.best.score < found.length) Object.assign(data, data.best.draft);
      const moved = placeLoose(r, data);
      const all = live(r);
      const missing: string[] = [];
      if (moved.length) missing.push(`The place in the signal path of ${moved.map((i) => `C${i + 1}`).join(", ")}. The app put ${moved.length === 1 ? "it" : "them"} with the part ${moved.length === 1 ? "it belongs" : "they belong"} to. Check that first.`);
      if (data.stopped && wrongIn(r, data).length) (data.unsettled ??= []).push(`The repairs had to stop early. ${data.stopped}`);
      const nameless = all.filter((i) => !data.plans[i]!.hemName).map((i) => r.controls[i]!.name);
      if (nameless.length) missing.push(`Our own name for: ${nameless.join(", ")}. Steven has to pick ${nameless.length === 1 ? "one" : "them"}.`);
      const gaps = gapsIn(r);
      if (gaps.thin) missing.unshift(gapWords(gaps));
      for (const i of all) if (!data.plans[i]!.build) missing.push(`A build plan for ${r.controls[i]!.name}. Claude left it out twice, so work it out before building.`);
      for (const p of data.built) if (!p.proofs.length) missing.push(`A published method for "${p.name}". Its build steps are a guess.`);
      const loose = all.filter((i) => !data.built.some((p) => p.controls.includes(i)));
      if (loose.length) missing.push(`Which part drives: ${loose.map((i) => r.controls[i]!.name).join(", ")}. They are screen or setup controls, or Claude didn't place them.`);
      return { report: { type: "sheet", title: `Build sheet: ${r.title}`, names: data.names, plugin: r, ...sheetOf(r, data), missing, sources: w.sources.map(({ n, title, url, kind }: Source) => ({ n, title, url, kind })) } satisfies Omit<SheetReport, "date" | "model" | "usd"> };
    },
  },
};
