import type { BuildPart, ControlPlan, PluginReport, SheetReport } from "../src/research/types";
import { Trouble } from "./trouble";
import { findQuote, kindOf, type Source } from "./proof";
import { arr, clean, int, obj, pages, RULES, type Steps, str, type Work } from "./work";

interface Data {
  parts: { name: string; controls: number[]; query: string }[];
  path: SheetReport["path"];
  built: BuildPart[];
  assumed: SheetReport["assumed"];
  unknown: SheetReport["unknown"];
  plans: (ControlPlan | null)[];
  asked: number;
}
type W = Work<Data>;

const PAGE_MAX = 14_000;
/** How many controls Claude plans in one go, so the answer never gets cut off. */
const AT_ONCE = 40;

const RULES_FOR_BUILD = `${RULES}

You are planning an original plugin for the producer's own brand, HEM. It does the same kind of job as the plugin in the report.
- It has its own name, layout, look and code. Never plan to use the other company's name, logo, artwork, presets or code, and never plan to open up, decompile or copy their plugin.
- It's written in C++23 on his own Hybrid Core. No JUCE. VST3, and a standalone with ASIO.
- Every control drives a real engine. No fake meters and no placeholders. No memory is grabbed on the audio thread.
- Build with published methods. What nobody has published is a guess, and has to be called one.`;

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
      const a = await w.claude.ask<{ parts: Data["parts"] }>({
        system: RULES_FOR_BUILD,
        shared: lines(r),
        question: `Split the audio engine into the parts that have to be built, at most 8, in the order the sound goes through them. Metering counts as a part. For each:
- "name": a plain name, such as "Level detector" or "Oversampling".
- "controls": the C numbers this part uses, without the letter.
- "query": a web search that would find a published, public way to build it: a paper, a textbook page, a cookbook or a technical article. Use technical words. Never put the plugin's name or its maker in the search.`,
        schema: obj({ parts: arr(obj({ name: str, controls: arr(int), query: str })) }),
        maxOut: 8000,
      });
      const parts = a.parts.filter((p) => p.name && p.query).slice(0, 8);
      if (!parts.length) throw new Trouble("bad-answer", "Claude couldn't split this plugin into parts, so there is no sheet.", 502);
      Object.assign(w.data, { parts, path: [], built: [], assumed: [], unknown: [], plans: r.controls.map(() => null), asked: 0 } satisfies Data);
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
- "hemStart": where it starts. His rule: controls start at zero or off, unless one needs a set value to work, such as a frequency, a time or a ratio. For a meter or display write "nothing to set".
- "startWhy": why it needs a set value, or "" when it starts at zero or off.
- "build": what it drives in the engine: the exact thing it changes, how the value maps to it, and how it's smoothed so it doesn't click. For a meter, where it reads and how it moves.
- "test": how to prove with numbers that it does its job: the signal to play, what to measure, and what the reading must be. Don't invent numbers the report doesn't have. Say "from the ASSUMED list" instead.`,
          schema: obj({ plans: arr(obj({ control: int, hemStart: str, startWhy: str, build: str, test: str })) }),
          maxOut: 24_000,
        });
        for (const p of a.plans) if (todo.includes(p.control) && p.build && p.test) data.plans[p.control] = { hemStart: clean(p.hemStart, 120), startWhy: clean(p.startWhy, 300), build: clean(p.build, 900), test: clean(p.test, 900) };
        return { step: "controls" };
      }
      const missing: string[] = [];
      const plans = data.plans.map((p, i): ControlPlan => {
        if (p) return p;
        missing.push(`A build plan for ${r.controls[i]!.name}. Claude left it out twice, so work it out before building.`);
        return { hemStart: "", startWhy: "", build: "", test: "" };
      });
      for (const p of data.built) if (!p.proofs.length) missing.push(`A published method for "${p.name}". Its build steps are a guess.`);
      if (r.controls.some((_, i) => !data.built.some((p) => p.controls.includes(i)))) missing.push(`Which part drives: ${r.controls.filter((_, i) => !data.built.some((p) => p.controls.includes(i))).map((c) => c.name).join(", ")}. They are screen or setup controls, or Claude didn't place them.`);
      return { report: { type: "sheet", title: `Build sheet: ${r.title}`, plugin: r, plans, path: data.path, parts: data.built, assumed: data.assumed, unknown: data.unknown, missing, sources: sources.map(({ n, title, url, kind }: Source) => ({ n, title, url, kind })) } satisfies Omit<SheetReport, "date" | "model" | "usd"> };
    },
  },
};
