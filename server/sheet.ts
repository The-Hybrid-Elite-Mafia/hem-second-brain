import { gapsIn, gapWords } from "../src/research/gaps";
import type { BuildPart, ControlPlan, PluginReport, SheetReport } from "../src/research/types";
import { Trouble } from "./trouble";
import { findQuote, kindOf, plain, type Source } from "./proof";
import { arr, clean, int, obj, pages, RULES, type Steps, str, type Work } from "./work";

interface Data {
  parts: { name: string; controls: number[]; query: string }[];
  path: SheetReport["path"];
  built: BuildPart[];
  assumed: SheetReport["assumed"];
  unknown: SheetReport["unknown"];
  plans: (ControlPlan | null)[];
  asked: number;
  names: string[];
  renamed?: boolean;
}
type W = Work<Data>;

const PAGE_MAX = 14_000;
/** How many controls Claude plans in one go, so the answer never gets cut off. */
const AT_ONCE = 40;

const RULES_FOR_BUILD = `${RULES}

You are planning an original plugin for the producer's own brand, HEM. It does the same kind of job as the plugin in the report.
- It has its own name, layout, look and code, and its own name for every control, mode and menu choice. Never plan to use the other company's names, logo, artwork, layout, presets or code, and never plan to open up, decompile or copy their plugin.
- In everything you write, call their plugin "the original". Never write its name or its maker's name.
- It's written in C++23 on his own Hybrid Core. No JUCE. VST3, and a standalone with ASIO.
- Every control drives a real engine. No fake meters and no placeholders. No memory is grabbed on the audio thread.
- Build with published methods. What nobody has published is a guess, and has to be called one.`;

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

const reportOf = (w: W) => {
  const r = w.load(w.ask.from ?? "");
  if (r?.type !== "plugin") throw new Trouble("not-found", "The plugin report for this build sheet isn't here any more. Research the plugin again first.", 404);
  if (!r.controls.length) throw new Trouble("not-found", "The report has no controls in it, so there is nothing to build from.", 409);
  return r;
};
/** The report as short lines. The same text every time, so it's only paid for in full once. */
const lines = (r: PluginReport) =>
  `<report plugin=${JSON.stringify(r.title)} maker=${JSON.stringify(r.maker)}>
CONTROLS
${r.controls.map((c, i) => `C${i} | ${c.section || "-"} | ${c.name} | ${c.kind} | ${c.what || "what it does is not known"} | range: ${c.range || "not known"} | default: ${c.start || "not known"} | steps: ${c.steps || "not known"} | unit: ${c.unit || "-"}`).join("\n")}
FACTS
${r.facts.map((f, i) => `F${i} | ${f.topic} | ${f.mark} | ${f.text}`).join("\n")}
NOT KNOWN
${r.missing.join("\n")}
</report>`.replace(/[\u0000-\u0008]/g, "");

export const sheetSteps: Steps = {
  plan: {
    says: "Splitting the plugin into parts",
    async run(w: W) {
      const r = reportOf(w);
      const a = await w.claude.ask<{ parts: Data["parts"]; names: string[] }>({
        system: RULES_FOR_BUILD,
        shared: lines(r),
        question: `Split the audio engine into the parts that have to be built, at most 8, in the order the sound goes through them. Metering counts as a part. For each:
- "name": a plain name, such as "Level detector" or "Oversampling".
- "controls": the C numbers this part uses, without the letter.
- "query": a web search that would find a published, public way to build it: a paper, a textbook page, a cookbook or a technical article. Use technical words. Never put the plugin's name or its maker in the search.

Also give "names": 5 ideas for what the HEM plugin could be called. Short, easy to say, about what it does to the sound. Nothing that sounds like the original, its maker, or another plugin you know.`,
        schema: obj({ parts: arr(obj({ name: str, controls: arr(int), query: str })), names: arr(str) }),
        maxOut: 8000,
      });
      const parts = a.parts.filter((p) => p.name && p.query).slice(0, 8);
      if (!parts.length) throw new Trouble("bad-answer", "Claude couldn't split this plugin into parts, so there is no sheet.", 502);
      const names = a.names.map((x) => clean(x, 40)).filter((x) => x && !borrowed(x, r)).slice(0, 5);
      Object.assign(w.data, { names, parts, path: [], built: [], assumed: [], unknown: [], plans: r.controls.map(() => null), asked: 0 } satisfies Data);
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
      const a = await claude.ask<{ parts: { name: string; controls: number[]; method: string; steps: string[]; proofs: { source: number; quote: string }[] }[]; path: { text: string; fact: number | null }[]; assumed: Data["assumed"]; unknown: Data["unknown"] }>({
        system: RULES_FOR_BUILD,
        shared: lines(r),
        question: `${pages(sources) || "(No pages on methods were found.)"}

The parts to build: ${JSON.stringify(data.parts.map(({ name, controls }) => ({ name, controls })))}

1. "parts": the same parts in the same order, with the same "controls". "method" names the published method in a sentence. "steps" are build steps for a programmer, with the math written out in plain text. "proofs" holds quotes from the pages that back up the method. If no page backs it, still give the best way you know, with an empty "proofs" list. The sheet will then call it a guess.
2. "path": the signal path from input to output, one line for each stage. Include where mono and stereo split, where the sidechain is tapped, where bypass and mix sit, where the meters read, and where latency is added and reported. "fact" is the F number that says so, without the letter, or null when it's your guess.
3. "assumed": every guess someone has to make to build this that the report doesn't settle: curves, time constants, order of stages, hidden behavior, ranges and defaults marked not known. "value" is what to start with, "why" the reason, "check" how to test it.
4. "unknown": what can't be known from the outside at all, so it needs listening and testing. "check" says what to play, what to compare and what to listen for.`,
        schema: obj({
          parts: arr(obj({ name: str, controls: arr(int), method: str, steps: arr(str), proofs: arr(obj({ source: int, quote: str })) })),
          path: arr(obj({ text: str, fact: { type: ["integer", "null"] } })),
          assumed: arr(obj({ what: str, value: str, why: str, check: str })),
          unknown: arr(obj({ what: str, check: str })),
        }),
        maxOut: 32_000,
      });
      const known = new Set(r.controls.keys());
      data.built = a.parts.map((p) => ({ name: clean(p.name, 80), controls: [...new Set(p.controls)].filter((n) => known.has(n)), method: clean(p.method, 800), steps: p.steps.map((s) => clean(s, 1200)).filter(Boolean), proofs: p.proofs.flatMap((q) => findQuote(sources, q.source, q.quote) ?? []) }));
      data.path = a.path.map((p) => ({ text: clean(p.text, 500), ...(p.fact !== null && r.facts[p.fact] && { fact: p.fact }) }));
      data.assumed = a.assumed.map((x) => ({ what: clean(x.what), value: clean(x.value), why: clean(x.why), check: clean(x.check) }));
      data.unknown = a.unknown.map((x) => ({ what: clean(x.what), check: clean(x.check) }));
      return { step: "controls" };
    },
  },
  controls: {
    says: "Planning every control",
    async run(w: W) {
      const { data, claude, sources } = w;
      const r = reportOf(w);
      const todo = data.plans.flatMap((p, i) => (p ? [] : [i])).slice(0, AT_ONCE);
      // Asked again for any it skipped, but not forever.
      if (todo.length && data.asked < Math.ceil(r.controls.length / AT_ONCE) + 2) {
        data.asked++;
        const a = await claude.ask<{ plans: ({ control: number } & ControlPlan)[] }>({
          system: RULES_FOR_BUILD,
          shared: lines(r),
          question: `Plan these controls for the HEM version, one entry for each, none left out and none joined: ${todo.map((i) => `C${i}`).join(", ")}.
- "control": the number, without the letter.
- "hemName": HEM's own name for it on the screen. One to three plain words a producer gets right away. Never the original's word for it, not even a common one: "Threshold" could become "Trigger Level". Every control gets a different name.
- "hemChoices": for a menu or a mode, HEM's own name for each choice, as "original = HEM name", split by commas. Plain values such as 2:1 or 24 dB stay as they are. Otherwise "".
- "hemStart": where it starts. His rule: controls start at zero or off, unless one needs a set value to work, such as a frequency, a time or a ratio. For a meter or display write "nothing to set".
- "startWhy": why it needs a set value, or "" when it starts at zero or off.
- "build": what it drives in the engine: the exact thing it changes, how the value maps to it, and how it's smoothed so it doesn't click. For a meter, where it reads and how it moves.
- "test": how to prove with numbers that it does its job: the signal to play, what to measure, and what the reading must be. Don't invent numbers the report doesn't have. Say "from the ASSUMED list" instead.`,
          schema: obj({ plans: arr(obj({ control: int, hemName: str, hemChoices: str, hemStart: str, startWhy: str, build: str, test: str })) }),
          maxOut: 24_000,
        });
        for (const p of a.plans) if (todo.includes(p.control) && p.build && p.test) data.plans[p.control] = { hemName: clean(p.hemName, 60), hemChoices: clean(p.hemChoices, 600), hemStart: clean(p.hemStart, 120), startWhy: clean(p.startWhy, 300), build: clean(p.build, 900), test: clean(p.test, 900) };
        return { step: "controls" };
      }
      // Names that are too close to the original get one more try. After that Steven picks.
      const bad = (i: number) => {
        const p = data.plans[i];
        const mine = plain(p?.hemName ?? "");
        return !p || !mine || mine === plain(r.controls[i]!.name) || borrowed(p.hemName!, r) || data.plans.some((q, j) => j < i && q && plain(q.hemName ?? "") === mine);
      };
      const again = r.controls.flatMap((_, i) => (data.plans[i] && bad(i) ? [i] : []));
      if (again.length && !data.renamed) {
        data.renamed = true;
        const a = await claude.ask<{ names: { control: number; hemName: string }[] }>({
          system: RULES_FOR_BUILD,
          shared: lines(r),
          question: `These controls need a new HEM name, because the last one was the original's own word or was used twice: ${again.map((i) => `C${i}`).join(", ")}.
"hemName" is one to three plain words a producer gets right away. It can't be the original's word for it, and can't be any of these, which are taken: ${data.plans.flatMap((p, i) => (p && !bad(i) ? [p.hemName] : [])).join(", ") || "none"}.`,
          schema: obj({ names: arr(obj({ control: int, hemName: str })) }),
          maxOut: 6000,
          effort: "low",
        });
        for (const n of a.names) if (again.includes(n.control)) data.plans[n.control]!.hemName = clean(n.hemName, 60);
        return { step: "controls" };
      }
      const nameless = r.controls.flatMap((c, i) => (bad(i) ? [(data.plans[i] && (data.plans[i]!.hemName = ""), c.name)] : []));
      const missing: string[] = [];
      if (nameless.length) missing.push(`Our own name for: ${nameless.join(", ")}. Steven has to pick ${nameless.length === 1 ? "one" : "them"}.`);
      const gaps = gapsIn(r);
      if (gaps.thin) missing.unshift(`Too much to build from safely. ${gapWords(gaps)}`);
      const plans = data.plans.map((p, i): ControlPlan => {
        if (p) return p;
        missing.push(`A build plan for ${r.controls[i]!.name}. Claude left it out twice, so work it out before building.`);
        return { hemName: "", hemStart: "", startWhy: "", build: "", test: "" };
      });
      for (const p of data.built) if (!p.proofs.length) missing.push(`A published method for "${p.name}". Its build steps are a guess.`);
      if (r.controls.some((_, i) => !data.built.some((p) => p.controls.includes(i)))) missing.push(`Which part drives: ${r.controls.filter((_, i) => !data.built.some((p) => p.controls.includes(i))).map((c) => c.name).join(", ")}. They are screen or setup controls, or Claude didn't place them.`);
      return { report: { type: "sheet", title: `Build sheet: ${r.title}`, names: data.names, plugin: r, ...unbranded({ plans, path: data.path, parts: data.built, assumed: data.assumed, unknown: data.unknown }, r), missing, sources: sources.map(({ n, title, url, kind }: Source) => ({ n, title, url, kind })) } satisfies Omit<SheetReport, "date" | "model" | "usd"> };
    },
  },
};
