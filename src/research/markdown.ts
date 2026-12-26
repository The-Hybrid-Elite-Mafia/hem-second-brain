// Turns a finished piece of research into the text of a note. What's on screen, what's saved and what's copied are the same words.
import { gapsIn, gapWords } from "./gaps";
import type { AnswerReport, Control, Fact, Mark, PluginReport, ProblemReport, Proof, Report, SheetReport, SourceInfo, Topic } from "./types";

export const MARKS: Record<Mark, string> = { maker: "From the maker", measured: "Measured", guess: "Guess", opinion: "Opinion", mine: "From your notes" };

/** Words from the web as plain text, so nothing in them turns into a link, a tag or a heading. */
export const esc = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\[\[/g, "[ [")
    .replace(/#(?=\S)/g, "# ")
    .replace(/[\\`*_[\]<>|~]/g, "\\$&")
    .replace(/^(\d+)([.)]) /, "$1\\$2 ")
    .replace(/^([#+-])(?=\s|$)/, "\\$1");
const address = (u: string) => u.replace(/[\s()<>\\]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
const link = (s: Pick<SourceInfo, "title" | "url">) => `[${esc(s.title)}](${address(s.url)})`;
const stop = (s: string) => (!s || /[.!?:]$/.test(s) ? s : `${s}.`);

/** Numbers the sources in the order they come up. The same words on the same page keep one number. */
class Notes {
  private seen = new Map<string, number>();
  private lines: string[] = [];
  constructor(private sources: SourceInfo[], private date: string, private prefix = "") {}
  ref = (p: Proof) => {
    const key = `${p.url}\n${p.quote}`;
    let n = this.seen.get(key);
    if (!n) {
      this.seen.set(key, (n = this.seen.size + 1));
      const source = this.sources.find((s) => s.n === p.source);
      const title = source?.title ?? p.url;
      if (source?.kind === "note") {
        this.lines.push(`[^${this.prefix}${n}]: Your note [[${title.replace(/[[\]|#]/g, "")}]], read ${this.date}: "${esc(p.quote)}"`);
        return `[^${this.prefix}${n}]`;
      }
      this.lines.push(`[^${this.prefix}${n}]: [${esc(title)}${p.place ? `, ${p.place}` : ""}](${address(p.url)}), read ${this.date}: "${esc(p.quote)}"`);
    }
    return `[^${this.prefix}${n}]`;
  };
  end = () => (this.lines.length ? `## Sources\n\n${this.lines.join("\n")}\n` : "");
}

const section = (title: string, body: string) => (body.trim() ? `## ${title}\n\n${body.trim()}\n\n` : "");
const bullets = (lines: string[]) => lines.map((l) => `- ${l}`).join("\n");
const about = (r: Report) => `Researched ${r.date} with ${r.model}. It cost about $${r.usd.toFixed(2)}.`;

function controlLine(c: Control, ref: (p: Proof) => string, mark = MARKS[c.mark]) {
  const unit = c.unit && !`${c.range}${c.start}${c.steps}`.includes(c.unit) ? ` Unit: ${esc(c.unit)}.` : "";
  const meter = /meter|display/.test(c.kind);
  const part = (name: string, v: string) => (v || !meter ? ` ${name}: ${stop(esc(v) || "not found")}` : "");
  return `**${esc(c.name)}** (${esc(c.kind)}). ${stop(esc(c.what)) || "What it does: not found."}${part("Range", c.range)}${part("Default", c.start)}${c.steps ? ` Steps: ${stop(esc(c.steps))}` : ""}${unit} *${mark}* ${ref(c.proof)}`;
}
/** Controls under the part of the plugin they sit in, in the order they were found. */
function bySection<T extends { c: Control }>(list: T[]) {
  const out = new Map<string, T[]>();
  for (const x of list) (out.get(x.c.section) ?? out.set(x.c.section, []).get(x.c.section)!).push(x);
  return out;
}

export function pluginMarkdown(r: PluginReport, o: { prefix?: string } = {}) {
  const notes = new Notes(r.sources, r.date, o.prefix);
  const of = (...t: Topic[]) => r.facts.filter((f) => t.includes(f.topic));
  const say = (f: Fact) => `${f.name && !f.text.toLowerCase().startsWith(f.name.toLowerCase()) ? `**${esc(f.name)}:** ` : ""}${stop(esc(f.text))} *${MARKS[f.mark]}* ${notes.ref(f.proof)}`;
  const list = (...t: Topic[]) => bullets(of(...t).map(say));
  const spell = (n: string) => n.replaceAll("_", " ").replace(/\bhz\b/, "Hz").replace(/^./, (c) => c.toUpperCase());
  // Made only when its place in the report comes, so the source numbers go up down the page.
  const specs = () =>
    !r.fields.length ? "" : `| Spec | Value | From | Source |\n|---|---|---|---|\n${r.fields.map((f) => `| ${spell(f.name)} | ${esc(Array.isArray(f.value) ? f.value.join(", ") : String(f.value))} | ${MARKS[f.mark]} | ${notes.ref(f.proof)} |`).join("\n")}\n\n`;
  const controls = [...bySection(r.controls.map((c) => ({ c })))].map(([s, l]) => `${s || r.controls.some((c) => c.section) ? `### ${esc(s || "Other controls")}\n\n` : ""}${bullets(l.map(({ c }) => controlLine(c, notes.ref)))}`).join("\n\n");
  const links = [
    ...(r.manual ? [`Manual: ${link(r.manual)}`] : []),
    ...(r.product && r.product !== r.manual?.url ? [`Maker's page: ${link({ title: r.title, url: r.product })}`] : []),
    ...r.videos.map((v) => `Video: ${link(v)}`),
  ];
  return [
    `${r.maker ? `By ${esc(r.maker)}. ` : ""}${about(r)}\n\n*From the maker* means the maker says so. *Measured* means someone measured it. *Opinion* is how someone feels about it. *Guess* is anyone else's word.\n\n`,
    section("What it does", list("what")),
    section("What it's based on", list("hardware")),
    section(`Every control (${r.controls.length})`, controls),
    section("Signal path, in order", of("flow").map((f, i) => `${i + 1}. ${say(f)}`).join("\n")),
    section("Modes", list("modes")),
    section("How it works inside", list("inside")),
    section("Specs and where they came from", specs() + list("latency", "sidechain", "channels", "formats", "version", "price", "setup")),
    section("What people love", list("loved")),
    section("What people don't like", list("hated")),
    section("Settings people really use", list("settings")),
    section("Manual, maker's page and videos", bullets(links)),
    section("What I couldn't find", bullets(r.missing.map(esc)) || "Nothing. Every part of the report has a source."),
    notes.end(),
  ].join("");
}

export function problemMarkdown(r: ProblemReport, o: { prefix?: string } = {}) {
  const notes = new Notes(r.sources, r.date, o.prefix);
  const worked = r.fixes.filter((f) => f.proofs.some((p) => p.who === "worked")).length;
  const maker = r.fixes.filter((f) => !f.proofs.some((p) => p.who === "worked") && f.proofs.some((p) => p.who === "maker")).length;
  const head = !r.fixes.length
    ? "**I didn't find a real fix for this.** No page I read has one."
    : worked
      ? `**${worked} ${worked === 1 ? "fix" : "fixes"} below worked for someone who said so.** Try them in this order, one at a time.`
      : maker
        ? "**Nobody I found says a fix worked for them.** The maker suggests what's below."
        : "**Nobody I found has a proven fix.** These are only ideas people gave, with no word that they worked.";
  const fixes = r.fixes.map((f, i) => {
    const who = { worked: f.proofs.filter((p) => p.who === "worked"), maker: f.proofs.filter((p) => p.who === "maker"), says: f.proofs.filter((p) => p.who === "says") };
    const proof = [
      who.worked.length && `Worked for ${who.worked.length === 1 ? "one person" : `${who.worked.length} people`} ${who.worked.map(notes.ref).join("")}`,
      who.maker.length && `The maker says so ${who.maker.map(notes.ref).join("")}`,
      who.says.length && `${who.worked.length || who.maker.length ? "Also suggested" : "Only suggested, not confirmed"} ${who.says.map(notes.ref).join("")}`,
    ].filter(Boolean);
    return `### ${i + 1}. ${esc(f.title)}\n\n${proof.join(". ")}.\n\n${f.why ? `Why: ${stop(esc(f.why))}\n\n` : ""}${f.risk !== "safe" ? `**${f.risk === "risky" ? "Risky" : "Careful"}.** ${f.backup ? `First: ${stop(esc(f.backup))}` : "Save your project first."}\n\n` : ""}${f.steps.map((s, j) => `${j + 1}. ${esc(s)}`).join("\n")}`;
  });
  return [
    `${about(r)}\n\n${head}\n\n`,
    section("Fixes", fixes.join("\n\n")),
    section("Likely causes", bullets(r.causes.map((c) => `${stop(esc(c.text))} *${MARKS[c.mark]}* ${notes.ref(c.proof)}`))),
    section("What I couldn't find", bullets(r.missing.map(esc))),
    notes.end(),
  ].join("");
}

/** The short answer first, then what else matters, then any steps. */
export function answerMarkdown(r: AnswerReport, o: { prefix?: string } = {}) {
  const notes = new Notes(r.sources, r.date, o.prefix);
  const say = (p: AnswerReport["points"][number]) => `${stop(esc(p.text))} *${MARKS[p.mark]}* ${notes.ref(p.proof)}`;
  const [first, ...rest] = r.points;
  // Written first, so its source is number 1.
  const head = first ? `**${stop(esc(first.text))}** *${MARKS[first.mark]}* ${notes.ref(first.proof)}\n\n` : "**I couldn't find an answer to this.** No page I read has one.\n\n";
  const out: string[] = [];
  let step = 0;
  for (const p of rest) {
    step = p.step ? step + 1 : 0;
    // A new list starts when it goes from talk to steps, or back.
    if (out.length && (p.step ? step === 1 : /^\d/.test(out.at(-1)!))) out.push("");
    out.push(p.step ? `${step}. ${say(p)}` : `- ${say(p)}`);
  }
  return [
    head,
    out.length ? `${out.join("\n")}\n\n` : "",
    section("What I couldn't find", bullets(r.missing.map(esc))),
    notes.end(),
    `\n${about(r)}\n`,
  ].join("");
}

const zero = /^(?:0(?:[.,]0+)?\s*(?:db|%|ms|hz|cents?|st|semitones?)?|off|zero|nothing to set)\.?$/i;

/** The full set of building instructions. The control list comes from the report itself, so none can go missing. */
export function sheetMarkdown(r: SheetReport, o: { prefix?: string } = {}) {
  const p = r.plugin;
  const notes = new Notes([...p.sources, ...r.sources.map((s) => ({ ...s, n: s.n + 10_000 }))], r.date, o.prefix);
  const method = (x: Proof) => notes.ref({ ...x, source: x.source + 10_000 });
  const known = (f: Fact) => f.mark === "maker" || f.mark === "measured";
  const factsOf = (...t: Topic[]) => p.facts.filter((f) => t.includes(f.topic) && known(f));
  const fact = (f: Fact) => `${stop(esc(f.text))} *${MARKS[f.mark]}* ${notes.ref(f.proof)}`;
  const list = (...t: Topic[]) => bullets(factsOf(...t).map(fact)) || "- Not found. See ASSUMED and \"What we can't know from the outside\".";

  const assumed: string[] = [];
  const assume = (text: string) => `ASSUMED A${assumed.push(text)}`;
  // Every guess gets its number here first, so the rest of the sheet can point at it.
  const guessedControls = new Map(p.controls.flatMap((c, i) => (c.mark === "guess" ? [[i, assume(`C${i + 1} ${esc(c.name)}: what the report says about it comes from someone else, not the maker. ${notes.ref(c.proof)}`)] as const] : [])));
  const gaps = new Map(
    p.controls.flatMap((c, i) => {
      const meter = /meter|display/.test(c.kind);
      const no = [!c.what && "what it does", !c.range && !meter && !/button|switch/.test(c.kind) && "range", !c.start && !meter && "default"].filter(Boolean);
      return no.length ? [[i, assume(`C${i + 1} ${esc(c.name)}: ${no.join(", ")} not found. Pick a sensible value, write it down, and test it.`)] as const] : [];
    }),
  );
  for (const f of p.facts) if (f.mark === "guess") assume(`${stop(esc(f.text))} Someone says this, but it isn't from the maker and nobody measured it. ${notes.ref(f.proof)}`);
  const path = r.path.map((s, i) => {
    const f = s.fact === undefined ? undefined : p.facts[s.fact];
    return `${i + 1}. ${stop(esc(s.text))} ${f && known(f) ? `*${MARKS[f.mark]}* ${notes.ref(f.proof)}` : `*${assume(`Signal path step ${i + 1}: ${stop(esc(s.text))}`)}*`}`;
  });
  const parts = r.parts.map((x, i) => {
    const drives = x.controls.map((n) => `C${n + 1} ${esc(p.controls[n]!.name)}`).join(", ");
    const from = x.proofs.length ? `Published method: ${stop(esc(x.method))} ${x.proofs.map(method).join("")}` : `*${assume(`How to build "${esc(x.name)}": ${stop(esc(x.method))} No published source found.`)}*: ${stop(esc(x.method))}`;
    return `### ${i + 1}. ${esc(x.name)}\n\n${drives ? `Controls: ${drives}.\n\n` : ""}${from}\n\n${x.steps.map((s, j) => `${j + 1}. ${esc(s)}`).join("\n")}`;
  });
  for (const a of r.assumed) assume(`${stop(esc(a.what))} Start with: ${stop(esc(a.value))} Why: ${stop(esc(a.why))} Test: ${stop(esc(a.check))}`);

  const controls = [...bySection(p.controls.map((c, i) => ({ c, i })))].map(
    ([s, l]) =>
      `### ${esc(s || "Controls")}\n\n${l
        .map(({ c, i }) => {
          const plan = r.plans[i]!;
          const none = "not worked out. Do this before building.";
          const own = plan.hemName ? `**HEM name: ${esc(plan.hemName)}**` : "**HEM name: ask Steven**";
          return `- [ ] **C${i + 1}** ${own}${plan.hemChoices ? `\n  - HEM names for the choices: ${stop(esc(plan.hemChoices))}` : ""}\n  - In the original: ${controlLine(c, notes.ref, guessedControls.get(i) ?? MARKS[c.mark])}${gaps.has(i) ? ` *${gaps.get(i)}*` : ""}\n  - HEM version starts at: ${stop(esc(plan.hemStart) || "0")}${plan.startWhy && !zero.test(plan.hemStart) ? ` ${stop(esc(plan.startWhy))}` : ""}\n  - Build: ${stop(esc(plan.build)) || none}\n  - Test: ${stop(esc(plan.test)) || none}`;
        })
        .join("\n")}`,
  );
  const meters = p.controls.flatMap((c, i) => (/meter|display/.test(c.kind) ? [`C${i + 1} ${esc(c.name)}: ${stop(esc(c.what) || "what it shows was not found")}`] : []));
  const total = p.controls.length;
  const g = gapsIn(p);
  return [
    `Paste this whole sheet into Claude Code. ${about(r)}\n\nIt is made from research on ${esc(p.title)}${p.maker ? ` by ${esc(p.maker)}` : ""}, which is only the thing we learn from. The name of the HEM version: **ask Steven. Don't pick one yourself.**${r.names?.length ? ` Ideas to show Steven: ${r.names.map(esc).join(", ")}. Nobody has checked if these names are taken.` : ""}\n\n${g.thin ? `**WARNING: this sheet has big gaps.** ${gapWords(g)} Those are listed under ASSUMED. Find them out or ask Steven before building those controls.\n\n` : ""}`,
    section(
      "Rules",
      bullets([
        `Our own names, our own layout and look, our own code. Never use the names, logo, artwork, layout, presets or code of ${esc(p.maker || "the other company")}, not in the plugin, the code, the parameter list, the file names or the repo.`,
        "Every control below has a HEM name. Use that one on the screen and in the code. The original's word is only there so the research can be looked up.",
        "The look is HEM's own. Don't copy the original's layout, colors, graphics or screen shapes, and don't work from pictures of it. Show Steven the layout before you finish it.",
        "Presets are made from scratch by ear. Don't copy the original's preset names or settings.",
        "Never take their plugin apart: no decompiling, no opening its files. Listen, measure and read only.",
        "C++23 on the HEM Hybrid Core. No JUCE. Read the Hybrid Core first and use what's there.",
        "Build a VST3 and a standalone. The standalone uses ASIO.",
        "Knobs start at zero unless one needs a set value. Each control below says which.",
        "A real engine behind every control. No fake meters, no placeholders, no control that does nothing.",
        `Build all ${total} controls below. Don't drop any and don't combine any. Tick each one only after its test passes.`,
        "Anything marked ASSUMED is a guess. Test it, and tell Steven which ones changed.",
      ]),
    ),
    section(`Every control (${total})`, controls.join("\n\n")),
    section("Signal path, in order", path.join("\n")),
    section("Modes", list("modes")),
    section("Meters", bullets([...meters, "Every meter reads the real audio. Feed a tone of known level and check the number."])),
    section("Latency", `${list("latency")}\n- Report the real latency of the HEM version to the DAW, and measure it: send one click through and count the samples.`),
    section("Sidechain", list("sidechain")),
    section("Mono and stereo", `${list("channels")}\n- The HEM version has to work in mono and in stereo. The same sound on left and right must come out the same on both.`),
    section("How the original works inside, as far as published", list("inside", "hardware")),
    section("How to build each part", parts.join("\n\n")),
    section("Facts from the maker", bullets(p.facts.filter((f) => f.mark === "maker" && ["what", "formats", "version"].includes(f.topic)).map(fact)) || "- The rest of the maker's facts are marked in the lists above."),
    section("ASSUMED: every guess in one list", assumed.map((a, i) => `- **A${i + 1}** ${a}`).join("\n") || "None."),
    section(
      "Tests that prove it works",
      [
        `Every knob does its job: run the test under each of the ${total} controls, at the lowest, middle and highest setting. Show the numbers.`,
        "Bypass is exact: with bypass on, the output matches the input bit for bit, lined up for latency.",
        "Levels match: with everything at zero or off, the output level is within 0.1 dB of the input. Check it at 44.1, 48, 96 and 192 kHz.",
        "No clicks: move every knob, switch and mode while a steady tone plays, and look for jumps between samples.",
        "No memory grabbed on the audio thread: hook the memory functions, run every control and mode, and count zero calls. No locks and no file access there either.",
        "Reported latency equals measured latency, in every mode.",
        "Mono, stereo and sidechain each run with real audio.",
        "Block sizes from 1 to 2048 samples, and odd ones like 37, give the same output.",
        "Silence in gives silence out. No NaN, no endless numbers and no CPU jump on very quiet tails.",
        "Save a project, open it again, and every control is back where it was.",
        "Every meter shows the right number for a tone of known level.",
        "The VST3 passes Steinberg's validator, and the standalone plays through ASIO.",
      ]
        .map((t) => `- [ ] ${t}`)
        .join("\n"),
    ),
    section("What we can't know from the outside", `Test these, and let Steven's ears decide.\n\n${bullets(r.unknown.map((u) => `${stop(esc(u.what))} How to check: ${stop(esc(u.check))}`)) || "- Claude listed nothing here. Treat every ASSUMED line as something to test by ear."}`),
    section("What the research couldn't find", bullets([...p.missing, ...r.missing].map(esc))),
    notes.end(),
  ].join("");
}

export const markdownOf = (r: Report, o?: { prefix?: string }) => (r.type === "plugin" ? pluginMarkdown(r, o) : r.type === "problem" ? problemMarkdown(r, o) : r.type === "question" ? answerMarkdown(r, o) : sheetMarkdown(r, o));
/** What the copy button gives. */
export const copyText = (r: Report) => `# ${r.type === "sheet" ? `HEM build sheet, from research on ${r.plugin.title}` : r.title}\n\n${markdownOf(r)}`;
