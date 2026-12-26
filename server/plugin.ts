import { wantsRange, wantsStart } from "../src/research/gaps";
import type { Control, SourceInfo, Topic } from "../src/research/types";
import { TOPICS } from "../src/research/types";
import { Trouble } from "./trouble";
import { findQuote, hostOf, kindOf, loneHeadings, manualLinks, markFor, mentions, neverMaker, numbersFit, type Part, plain, rightPages, hideSerials, siteOf, type Source } from "./proof";
import type { Found } from "./web";
import { arr, clean, FIELD_NAMES, fieldHelp, int, obj, oneOf, pages, provenFacts, provenFields, type RawFact, type RawField, RULES, type Steps, str, type Work } from "./work";

export interface Module {
  name: string;
  what: string;
  /** Places in the manual, for this module and for what all modules share. */
  parts: number[];
}
export interface Data {
  name: string;
  /** The product it is a part of, when this is one module. */
  whole?: string;
  /** He asked for one module by name. */
  module?: string;
  /** Pages of an online manual that are still to be read, and the folder they are in. */
  todo?: string[];
  root?: string;
  seen?: string[];
  maker: string;
  makers: string[];
  product?: string;
  makerPages: string[];
  tries: { url: string; official: boolean }[];
  controls: Control[];
  missing: string[];
  dropped: number;
  loose: string[];
}
type W = Work<Data>;

const MANUAL_MAX = 260_000;
const PAGE_MAX = 12_000;
/** Pages of an online manual: at most this many, and this many in one step, because Cloudflare allows 50 requests at a time. */
const PAGES_MAX = 120;
const AT_A_TIME = 24;

/** One module as a job of its own: its pages of the manual, and what was already found out about the whole. */
export function moduleJob(all: Data, sources: Source[], m: Module): { data: Data; sources: Source[] } {
  const manual = { ...sources[0]!, title: `${sources[0]!.title}, ${m.name}`, url: sources[0]!.parts[m.parts[0]!]!.url, parts: m.parts.map((n) => sources[0]!.parts[n]!) };
  const data: Data = { ...all, name: `${all.name} ${m.name}`, whole: all.name, module: m.name, controls: [], missing: [...all.missing], dropped: 0, loose: [] };
  cut(data, manual);
  return { data, sources: [manual] };
}
/** On a site with manuals for many products, only addresses with this one's name are followed. */
const ownPages = (urls: string[], root: string, title: string | undefined, name: string) => (mentions(`${root} ${title ?? ""}`, name) ? urls : urls.filter((u) => mentions(u, name)));

/** Keeps the pages that name it the most, when there is more than Claude should read in one go. */
function cut(data: Data, manual: Source) {
  const r = rightPages(manual.parts, data.module || data.name, MANUAL_MAX);
  if (r.cut) data.missing.push(`The whole manual. It covers a lot, so I read "${r.parts[0]!.place ?? "the start"}" to "${r.parts.at(-1)!.place ?? "the end"}", where ${data.name} comes up most.`);
  manual.parts = r.parts;
}

const PICK = obj({
  answer: oneOf("one", "several", "bundle", "none"),
  name: str,
  module: str,
  maker: str,
  product: { type: ["integer", "null"] },
  makerPages: arr(int),
  manuals: arr(int),
  options: arr(obj({ name: str, maker: str, what: str })),
});

const CONTROL = obj({ name: str, kind: oneOf("knob", "slider", "button", "switch", "menu", "mode", "meter", "display", "number box", "other"), section: str, what: str, range: str, start: str, steps: str, unit: str, source: int, quotes: arr(str) });
interface RawControl {
  name: string;
  kind: string;
  section: string;
  what: string;
  range: string;
  start: string;
  steps: string;
  unit: string;
  source: number;
  quotes: string[];
}

const both = (a: Found[]) => [...new Map(a.map((x) => [x.url, x])).values()];

export const pluginSteps: Steps = {
  find: {
    says: "Finding the plugin and its maker",
    async run({ ask, data, claude, web }: W) {
      const q = ask.maker ? `${ask.text} by ${ask.maker}` : ask.text;
      const found = both((await Promise.all([web.search(`${q} audio plugin official product page`), web.search(`${q} plugin user manual pdf`)])).flat());
      if (!found.length) throw new Trouble("not-found", `Nothing turned up for "${ask.text}". Check the spelling, or add the maker's name.`, 404);
      const list: Source[] = found.map((f, i) => ({ n: i + 1, title: f.title, url: f.url, kind: "site", parts: [{ url: f.url, text: f.content.slice(0, 1500) }] }));
      const r = await claude.ask<{ answer: string; name: string; module: string; maker: string; product: number | null; makerPages: number[]; manuals: number[]; options: { name: string; maker: string; what: string }[] }>({
        system: RULES,
        question: `${pages(list)}

He typed this plugin name: ${JSON.stringify(q)}
Work out which audio plugin he means, going by the pages.
- answer "one" when it's clear. A version he didn't name means the newest one on the pages. "name" is the plugin's name without the maker, and without a package word such as Advanced, Standard or Bundle. "maker" is the company.
- answer "several" when it could be plugins from different makers, or different plugins in one family. Put up to 6 in "options", each with a few words on what it is. Don't guess for him.
- answer "bundle" when he names a pack or collection of separate plugins that each open on their own. List every plugin in it in "options". One plugin with modules inside it is "one".
- "module": when he names one module inside a bigger plugin, "name" is the bigger plugin and "module" is that part, such as name "Squash Suite 3" and module "Gate". Otherwise "".
- answer "none" when no page is about an audio plugin by that name. Don't swap in one with a similar name.
- "product": number of the maker's own page for it, or null.
- "makerPages": numbers of pages on the maker's own website. Shops, forums, news and video sites are not the maker.
- "manuals": numbers of pages that are its manual, best first.`,
        schema: PICK,
        maxOut: 6000,
        effort: "low",
      });
      const options = r.options.filter((o) => o.name && list.some((s) => mentions(s.title + s.parts[0]!.text, o.name))).slice(0, r.answer === "bundle" ? 60 : 6).map((o) => ({ name: clean(o.name, 80), maker: clean(o.maker, 80), what: clean(o.what, 160) }));
      if (r.answer === "several" && options.length > 1) return { options };
      if (r.answer === "bundle" && options.length > 1) {
        Object.assign(data, { name: clean(r.name, 80), maker: clean(r.maker, 80) });
        return { modules: options.map((o) => ({ name: o.name, what: o.what, parts: [] })) };
      }
      const name = clean(r.name || options[0]?.name, 80);
      if (r.answer === "none" || !name || !list.some((s) => mentions(s.title + s.parts[0]!.text + s.url, name)))
        throw new Trouble("not-found", `I couldn't find an audio plugin called "${ask.text}". Check the spelling, or add the maker's name.`, 404);
      const at = (n: number | null) => list.find((s) => s.n === n && !neverMaker(s.url))?.url;
      const product = at(r.product);
      const makerPages = [...new Set([product, ...r.makerPages.map(at)])].filter((u) => u !== undefined);
      const makers = [...new Set(makerPages.map(siteOf))];
      Object.assign(data, {
        name, module: clean(r.module, 80), maker: clean(r.maker || options[0]?.maker, 80), makers, product, makerPages,
        tries: r.manuals.flatMap((n) => list.find((s) => s.n === n)?.url ?? []).map((url) => ({ url, official: makers.includes(siteOf(url)) })),
        controls: [], missing: [], dropped: 0, loose: [],
      } satisfies Data);
      return { step: "look" };
    },
  },

  look: {
    says: "Looking for the maker's manual",
    async run({ data, web }: W) {
      const add = (url: string, official: boolean) => {
        const had = data.tries.find((t) => t.url === url);
        if (had) had.official ||= official;
        else data.tries.push({ url, official });
      };
      const scan = async (list: string[]) => {
        for (const page of await Promise.all(list.map((u) => web.html(u)))) for (const u of page ? manualLinks(page.html, page.url, data.name) : []) add(u, !neverMaker(u));
      };
      await scan(data.makerPages.filter((u) => !/\.pdf($|\?)/i.test(u)).slice(0, 3));
      if (!data.tries.some((t) => t.official) && data.makers.length) {
        const more = await web.search(`${data.name} user manual`, { only: data.makers, max: 6 });
        for (const f of more) if (/manual|guide|help|support|docs|\.pdf/i.test(f.url + f.title) && mentions(f.title + f.content + f.url, data.name)) add(f.url, true);
        await scan(more.map((f) => f.url).filter((u) => !/\.pdf($|\?)/i.test(u)).slice(0, 2));
      }
      data.tries.sort((a, b) => Number(b.official) - Number(a.official));
      data.tries = data.tries.slice(0, 5);
      return { step: "read" };
    },
  },

  read: {
    says: "Reading the manual",
    async run({ data, web, sources, tries }: W) {
      const now = data.tries[0];
      if (!now) {
        data.missing.push("The maker's manual. I couldn't find one I could read, so the controls come from other pages and some may be missing.");
        return { step: "around" };
      }
      // The first crash hands the file to the search service. A second one moves on to the next manual.
      const { parts, root, more } = tries > 2 ? { parts: [], root: "", more: [] } : await web.manual(now.url, data.name, tries > 1);
      sources.length = 0;
      sources.push({ n: 1, title: now.official ? `${data.maker} ${data.name} manual`.trim() : `${data.name} manual, copy on ${hostOf(now.url)}`, url: now.url, kind: now.official ? "manual" : "site", parts });
      Object.assign(data, { root, todo: ownPages(more, root, parts[0]?.place, data.name).slice(0, PAGES_MAX), seen: [now.url, ...parts.map((p) => p.url)] });
      return { step: "pages" };
    },
  },

  pages: {
    says: "Reading every page of the manual",
    async run({ data, web, sources, tries }: W) {
      const manual = sources[0]!;
      const { todo = [], root = "", seen = [] } = data;
      const key = (u: string) => u.replace(/\/$/, "");
      const old = new Set(seen.map(key));
      const batch = todo.filter((u) => !old.has(key(u))).slice(0, AT_A_TIME);
      if (batch.length && tries < 3) {
        const r = await web.pages(batch, root, data.name);
        // A folder of manuals for many plugins: only the pages about this one stay.
        const ours = mentions(root, data.name);
        manual.parts.push(...r.parts.filter((p) => ours || mentions(`${p.place} ${p.text}`, data.name)));
        for (const u of batch) old.add(key(u));
        if (r.failed.length) data.missing.push(`These pages of the manual, because they wouldn't open: ${r.failed.join(", ")}.`);
        data.seen = [...old];
        data.todo = [...new Set([...todo, ...ownPages(r.more, root, manual.parts[0]?.place, data.name)])].filter((u) => !old.has(key(u))).slice(0, Math.max(0, PAGES_MAX - old.size));
        return { step: "pages" };
      }
      if (batch.length) data.missing.push(`${batch.length} or more pages of the manual. Reading them kept failing.`);
      const text = manual.parts.map((p) => `${p.place ?? ""} ${p.text}`).join("\n");
      if (text.length < 800 || !mentions(`${text} ${manual.url}`, data.name)) {
        sources.length = 0;
        data.tries.shift();
        return { step: "read" };
      }
      if (!data.tries[0]!.official) data.missing.push("A manual on the maker's own site. This one is a copy on another site, so its facts are marked as guesses.");
      data.tries = [data.tries[0]!];
      data.todo = data.seen = undefined;
      // The link to an online manual goes to its front, not to the page the search happened to find.
      if (manual.parts.length > 1 && !manual.url.toLowerCase().endsWith(".pdf")) manual.url = manual.parts.map((p) => p.url).sort((a, b) => a.length - b.length)[0]!;
      // A PDF for a hundred plugins is cut down to this one first. An online manual is already only about this product.
      if (manual.parts[0]!.url.includes("#page=")) cut(data, manual);
      return { step: "parts" };
    },
  },

  parts: {
    says: "Checking if it's one plugin or a bundle",
    async run({ data, claude, sources }: W) {
      const manual = sources[0]!;
      if (manual.parts.length < 3) return { step: "around" };
      const r = await claude.ask<{ bundle: boolean; modules: { name: string; what: string; pages: number[] }[]; shared: number[] }>({
        system: RULES,
        question: `This is the start of every page in the manual of the plugin ${JSON.stringify(data.name)} by ${JSON.stringify(data.maker)}:
<page number="1" kind="manual">
${manual.parts.map((p, i) => `P${i} | ${p.place ?? ""} | ${hideSerials(p.text.slice(0, 220)).replace(/\s+/g, " ").replace(/<\/?page/gi, "(page")}`).join("\n")}
</page>

- "bundle": true only when ${JSON.stringify(data.name)} holds two or more separate processors, each with its own pages and its own set of controls, that could each be a plugin by itself: a channel strip or suite with a compressor module, a reverb module and so on. One effect with many panels, bands or pages is not a bundle.
- "modules": every such processor, none left out, in the manual's order. "name" is what the manual calls it. "what" is a few plain words on what it does. "pages" are the P numbers about it, without the letter. When it runs over several pages, give every one, up to where the next part starts.
- "shared": P numbers of pages with controls that work on every module, such as input, output, bypass, mix and the module chain. Leave out presets, licences, options and what's new.
When it isn't a bundle, give empty lists.`,
        schema: obj({ bundle: { type: "boolean" }, modules: arr(obj({ name: str, what: str, pages: arr(int) })), shared: arr(int) }),
        maxOut: 12_000,
        effort: "low",
      });
      const real = (l: number[]) => [...new Set(l)].filter((n) => manual.parts[n]).sort((a, b) => a - b);
      const shared = real(r.shared).slice(0, 6);
      const modules: Module[] = r.modules.map((m) => ({ name: clean(m.name, 80), what: clean(m.what, 160), parts: real(m.pages) })).filter((m) => m.name && m.parts.length && mentions(m.parts.map((n) => `${manual.parts[n]!.place} ${manual.parts[n]!.text}`).join(" "), m.name));
      if (!r.bundle || modules.length < 2) {
        cut(data, manual);
        return { step: "around" };
      }
      for (const m of modules) m.parts = [...new Set([...m.parts, ...shared])];
      const asked = data.module && modules.find((m) => plain(m.name) === plain(data.module!));
      if (!asked) return { modules };
      const one = moduleJob(data, sources, asked);
      Object.assign(data, one.data);
      sources.splice(0, sources.length, ...one.sources);
      return { step: "around" };
    },
  },

  around: {
    says: "Searching reviews, forums, measurements and videos",
    async run({ data, web, sources }: W) {
      const q = `${data.maker} ${data.name}`.trim();
      const makers = new Set(data.makers);
      const [facts, latency, users, hardware, videos] = await Promise.all([
        web.search(`${q} plugin price formats VST3 AAX system requirements version`),
        web.search(`${q} plugin latency samples measured reported oversampling`),
        web.search(`${q} plugin review favorite settings complaints forum`, { max: 10 }),
        web.search(`${q} plugin modeled after which hardware how it works algorithm`),
        web.search(`${q} plugin tutorial walkthrough`, { only: ["youtube.com"], max: 6 }),
      ]);
      // Pages about the whole product count for a module. Claude then keeps to the module.
      const known = data.whole ?? data.name;
      const about = (f: Found) => mentions(f.title + f.content + f.url, known);
      const isVideo = (u: string) => kindOf(u, makers) === "video";
      const webPages = both([...facts, ...latency, ...users, ...hardware]).filter((f) => about(f) && !isVideo(f.url) && f.url !== sources[0]?.url);
      const own = data.makerPages.filter((u) => u !== sources[0]?.url).slice(0, 3);
      // A few from each search, so one busy topic doesn't push the others out.
      const turn = [facts, latency, users, hardware].map((l) => l.filter((f) => webPages.includes(f)));
      const picked: string[] = [...own];
      for (let i = 0; picked.length < 12 && i < 10; i++) for (const l of turn) if (l[i] && !picked.includes(l[i]!.url) && picked.length < 12) picked.push(l[i]!.url);
      const texts = await web.read(picked);
      let n = Math.max(1, ...sources.map((s) => s.n));
      for (const url of picked) {
        const hit = webPages.find((f) => f.url === url);
        const text = texts.get(url) ?? hit?.content;
        if (!text || !mentions(text + (hit?.title ?? "") + url, known)) continue;
        const { parts } = rightPages(split(text, url), data.module && data.whole ? data.module : data.name, PAGE_MAX);
        sources.push({ n: ++n, title: hit?.title ?? `${data.name} at ${hostOf(url)}`, url, kind: kindOf(url, makers), parts: [{ url, text: parts.map((p) => p.text).join("") }] });
      }
      for (const v of both([...videos, ...facts, ...users]).filter((f) => isVideo(f.url) && about(f)).slice(0, 5)) sources.push({ n: ++n, title: v.title, url: v.url, kind: "video", parts: [{ url: v.url, text: v.content.slice(0, 3000) }] });
      if (!sources.length) throw new Trouble("not-found", `I found the plugin, but no page about ${data.name} that I could read.`, 404);
      return { step: "controls" };
    },
  },

  controls: {
    says: "Listing every control",
    async run({ data, claude, sources }: W) {
      const r = await claude.ask<{ controls: RawControl[] }>({
        system: RULES,
        shared: main(sources),
        question: `List every control and every readout of ${who(data)}: every knob, slider, button, switch, menu, mode and meter, including the small ones, the ones inside panels and menus, and the ones for one band or one channel.
- One entry for each. Never join two controls into one entry, even when the page describes them together.
${data.whole ? `- Only the ${data.module} module. Shared controls, such as input, output, bypass and mix, go on the list when the pages say they work on this module. Give those the section "Shared". Leave out everything that belongs to other modules or to the whole plugin only.\n` : ""}- Read every page to its end. A page often lists the controls first and gives each one's range and default further down.
- Leave out things that belong to other plugins, to the installer, or to the DAW.
- "name" is what the plugin calls it. "section" is the part of the plugin it sits in, or "".
- "what" says what it does in one or two plain sentences.
- "range" is the lowest to the highest value, or the list of choices. "start" is the default. "steps" is the step size or the fixed positions. "unit" is dB, Hz, ms, % and so on. Each is "" when the page doesn't say.
- "quotes" holds one to three pieces copied from the page. Between them they must back up "what" and hold every number in "range", "start" and "steps". Copy a short line such as "Default: 2 dB." together with the line before or after it, so the piece is at least 4 words.`,
        schema: obj({ controls: arr(CONTROL) }),
        maxOut: 40_000,
      });
      addControls(data, r.controls, sources);
      return { step: "missed" };
    },
  },

  missed: {
    says: "Going through it again for missed controls",
    async run({ data, claude, sources }: W) {
      const r = await claude.ask<{ controls: RawControl[] }>({
        system: RULES,
        shared: main(sources),
        question: `Someone listed the controls of ${who(data)} from these pages, and may have missed some. This is the list so far:
${data.controls.map((c) => `- ${c.section ? `${c.section}: ` : ""}${c.name}`).join("\n") || "(nothing yet)"}

These headings in the manual have no control on the list yet. Some are controls, some are only text: ${loneHeadings(sources[0]!.parts, data.controls.map((c) => c.name)).join(" | ") || "none"}

${gapList(data.controls)}Go through the pages from start to end and give the controls and readouts that are NOT on the list: small buttons, right-click choices, modes inside a menu, meters, output and mix controls, settings panels.${data.whole ? ` Only the ${data.module} module and shared controls the pages say work on it.` : ""} Also give again, with the same name and section, each one from the "no range or no default" list when a page does give it. An empty list is fine.
Fill in each one like this: "name" is what the plugin calls it, "section" the part it sits in or "", "what" one or two plain sentences, "range" lowest to highest or the choices, "start" the default, "steps" the step size or fixed positions, "unit" such as dB. Use "" when the page doesn't say. "quotes" holds one to three pieces copied from the page that back all of it up, with every number in them.`,
        schema: obj({ controls: arr(CONTROL) }),
        maxOut: 24_000,
      });
      addControls(data, r.controls, sources);
      return { step: "facts" };
    },
  },

  facts: {
    says: "Checking facts, latency, price and what people say",
    async run({ data, claude, sources }: W) {
      const first = main(sources);
      const rest = sources[0]?.n === 1 ? sources.slice(1) : [];
      const r = await claude.ask<{ facts: RawFact[]; fields: RawField[]; videos: number[] }>({
        system: RULES,
        shared: first,
        question: `${rest.length ? `${pages(rest)}\n\n` : ""}Now collect everything these pages say about ${who(data)}, apart from the list of controls.

"facts": one fact each, one or two plain sentences, with a short "name" for it. Topics:
- what: what it does and what it's for
- hardware: the real gear it's based on, if any
- flow: the order the sound goes through it. One fact for each stage, in order, from input to output
- modes: its working modes and what each changes
- inside: how it works inside, as far as it's published
- latency, with the setting and sample rate it was read at
- sidechain: what sidechain it has
- channels: mono, stereo, mid/side, surround
- formats, version, price: say on what date or page when the page tells
- setup: install and license facts worth knowing
- loved, hated: what people like and dislike. Say who, such as "a user on Gearspace"
- settings: settings people or the maker say they really use, with the numbers
"basis" is "stated" when the page just says it, "measured" only when that person measured it themselves, "opinion" for taste.
When pages disagree, give both.

"fields": single values for these names, only when a page says so, with "values" as a list even for one value:
${fieldHelp}

"videos": numbers of up to 4 video pages worth watching for this plugin.`,
        schema: obj({ facts: arr(obj({ topic: oneOf(...TOPICS), name: str, text: str, source: int, quote: str, basis: oneOf("stated", "measured", "opinion") })), fields: arr(obj({ name: oneOf(...FIELD_NAMES), values: arr(str), source: int, quote: str, basis: oneOf("stated", "measured") })), videos: arr(int) }),
        maxOut: 32_000,
      });
      const { facts, dropped } = provenFacts(r.facts, sources, data.name);
      data.dropped += dropped;
      const info = ({ n, title, url, kind }: Source): SourceInfo => ({ n, title, url, kind });
      const manual = sources.find((s) => s.n === 1);
      return {
        report: {
          type: "plugin",
          title: data.name,
          maker: data.maker,
          manual: manual && info(manual),
          product: data.product,
          controls: data.controls,
          facts,
          fields: provenFields(r.fields, sources),
          videos: sources.filter((s) => s.kind === "video" && r.videos.includes(s.n)).map(info),
          sources: sources.map(info),
          missing: [...data.missing, ...notFound(data, facts.map((f) => f.topic))],
        },
      };
    },
  },
};

const who = (d: Data) => (d.whole ? `the ${JSON.stringify(d.module)} module of the plugin ${JSON.stringify(d.whole)}` : `the plugin ${JSON.stringify(d.name)}`) + ` by ${JSON.stringify(d.maker)}`;
const gapList = (l: Control[]) => {
  const open = l.filter((c) => (wantsRange(c) && !c.range) || (wantsStart(c) && !c.start));
  return open.length ? `No range or no default yet for: ${open.map((c) => `${c.section ? `${c.section}: ` : ""}${c.name}`).join(" | ")}\n\n` : "";
};
/** The manual when there is one, or else everything. The same text every time, so it's only paid for in full once. */
const main = (sources: Source[]) => pages(sources[0]?.n === 1 ? [sources[0]] : sources);

/** A long page in pieces, so the part about this plugin can be kept. */
const split = (text: string, url: string): Part[] => (text.match(/[\s\S]{1,1500}/g) ?? []).map((t) => ({ url, text: t }));

export function addControls(data: Pick<Data, "controls" | "missing" | "dropped" | "loose">, raw: RawControl[], sources: Source[]) {
  for (const c of raw) {
    const name = clean(c.name, 80);
    const section = clean(c.section, 80);
    if (!name) continue;
    const had = data.controls.find((x) => plain(x.name) === plain(name) && plain(x.section) === plain(section));
    const proofs = c.quotes.flatMap((q) => findQuote(sources, c.source, q) ?? []);
    const source = sources.find((s) => s.n === c.source);
    const named = source && source.parts.some((p) => plain(p.text).includes(plain(name)));
    if (had) {
      // A second look only fills what was empty. It never changes what already has proof.
      const more = proofs.filter((p) => !had.proof.quote.includes(p.quote));
      const now = `${had.proof.quote} ${more.map((p) => p.quote).join(" ")}`;
      let filled = false;
      for (const k of ["range", "start", "steps"] as const) if (!had[k] && c[k] && more.length && source?.n === had.proof.source && numbersFit(c[k], now, name)) (had[k] = clean(c[k], 300)), (filled = true);
      if (filled) had.proof = { ...had.proof, quote: [had.proof.quote, ...more.map((p) => p.quote)].join(" ... ").slice(0, 800) };
      continue;
    }
    if (!source || !proofs.length) {
      // Its name is in the manual but the words behind it aren't: leave it out, and say so.
      if (named) data.loose.push(name);
      else data.dropped++;
      continue;
    }
    const said = proofs.map((p) => p.quote).join(" ");
    const keep = (s: string) => (numbersFit(s, said, name) ? clean(s, 300) : "");
    const what = keep(c.what);
    data.controls.push({ name, kind: c.kind, section, what, range: keep(c.range), start: keep(c.start), steps: keep(c.steps), unit: clean(c.unit, 20), mark: markFor(source, "stated", said), proof: { ...proofs[0]!, quote: proofs.map((p) => p.quote).join(" ... ").slice(0, 600) } });
  }
}

const TOPIC_NAMES: Partial<Record<Topic, string>> = {
  hardware: "Which hardware it's based on, or that it isn't based on any.", flow: "The order the sound goes through it.", inside: "How it works inside.", latency: "Its latency.", formats: "Its plugin formats.", version: "Its newest version.", price: "Its price.", loved: "What people love about it.", hated: "What people don't like about it.", settings: "Settings people really use.", sidechain: "Whether it has a sidechain.", channels: "How it handles mono and stereo.",
};
function notFound(data: Data, have: Topic[]) {
  const out = Object.entries(TOPIC_NAMES).flatMap(([t, words]) => (have.includes(t as Topic) ? [] : [words]));
  const names = (l: Control[]) => l.map((c) => (c.section ? `${c.name} (${c.section})` : c.name)).join(", ");
  const [noRange, noStart, noWhat] = [data.controls.filter((c) => wantsRange(c) && !c.range), data.controls.filter((c) => wantsStart(c) && !c.start), data.controls.filter((c) => !c.what)];
  if (!data.controls.length) out.unshift("Its controls. No page I could read lists them.");
  if (noWhat.length) out.push(`What these do, in words I could check: ${names(noWhat)}.`);
  if (noRange.length) out.push(`The range of: ${names(noRange)}.`);
  if (noStart.length) out.push(`The default of: ${names(noStart)}.`);
  if (data.loose.length) out.push(`Words that back up what Claude said about these controls, so they are NOT in the list above. Look for them in the plugin: ${[...new Set(data.loose)].filter((n) => !data.controls.some((c) => c.name === n)).join(", ")}.`);
  if (data.dropped) out.push(`Proof for ${data.dropped} other ${data.dropped === 1 ? "thing" : "things"} Claude said. The pages don't say ${data.dropped === 1 ? "it" : "them"}, so ${data.dropped === 1 ? "it was" : "they were"} left out.`);
  return out.filter((l) => !/in the plugin: \.$/.test(l));
}
