// Turns a finished piece of research into the text of a note. What's on screen, what's saved and what's copied are the same words.
import { builtOf, hasSidechain, namer, problemsOf } from "./check";
import { forBuilding, gapsIn, gapWords, idleAt, isMeter, leftOff, missingOf, NOT_FOR_BUILDING, type Setting } from "./gaps";
import type { AnswerReport, CloneReport, Control, Fact, Mark, PluginReport, ProblemReport, Proof, Report, SheetReport, SourceInfo, Topic } from "./types";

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
    section("What I couldn't find", bullets(missingOf(r).map(esc)) || "Nothing. Every part of the report has a source."),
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

/** The same on every sheet: how far to look at other people's work. */
const STUCK = [
  "If you get stuck, you may read public open source code to learn the idea. Then close it and write ours from scratch. Copy none of it, not one line. List every project you read, with its license, in the repo.",
];

/** Building instructions for an app, website or game. */
export function cloneMarkdown(r: CloneReport, o: { prefix?: string } = {}) {
  const notes = new Notes(r.sources, r.date, o.prefix);
  const label = (i: number) => `F${i + 1} ${esc(r.features[i]!.name)}`;
  const at = (l: number[]) => (l.length ? ` Features: ${l.map(label).join(", ")}.` : "");
  const areas = new Map<string, number[]>();
  r.features.forEach((f, i) => (areas.get(f.area) ?? areas.set(f.area, []).get(f.area)!).push(i));
  const left = r.features.flatMap((_, i) => (r.steps.some((s) => s.features.includes(i)) ? [] : [i]));
  const theirs = esc(r.maker || "the other company");
  return [
    `Paste this whole sheet into Claude Code. ${about(r)}\n\nIt is made from research on the ${r.kind} ${r.product ? link({ title: r.title, url: r.product }) : esc(r.title)}${r.maker ? ` by ${esc(r.maker)}` : ""}, which is only the thing we learn from. The name of the HEM version: **ask Steven. Don't pick one yourself.**${r.names.length ? ` Ideas to show Steven: ${r.names.map(esc).join(", ")}. Nobody has checked if these names are taken.` : ""}\n\n${left.length ? `**NOT READY TO BUILD. These features have no build step yet:** ${left.map(label).join(", ")}. Plan them first.\n\n` : ""}`,
    section(
      "Rules",
      bullets([
        `Same job, our own version. Our own name, look, wording and code. Never use the names, logo, artwork, texts, sounds or code of ${theirs}, not on the screen, in the code, in the file names or in the repo.`,
        "It must be clear that it isn't the original. Never copy the original's sign-in or payment pages.",
        "Never open up or take apart the original, and never get around a login, a payment or copy protection. Use it, read about it and measure it only.",
        ...STUCK,
        "Show Steven the look before you finish it.",
        `Build all ${r.features.length} features below. Don't drop any. Tick each one only after its test passes.`,
        "Every button does its real job. No placeholders, no made-up data and no fake screens.",
        "Everything is free to build and to run. If something would cost money, stop and tell Steven why.",
        r.kind === "website" ? "Steven gets one link that opens the finished site." : "If it runs on Windows, Steven gets one real Setup.exe. Never loose files.",
        "Anything marked Guess comes from someone who isn't the maker. Check it before you count on it.",
      ]),
    ),
    section(`Every feature (${r.features.length})`, [...areas].map(([a, l]) => `### ${esc(a || "Other")}\n\n${l.map((i) => `- [ ] **${label(i)}**. ${stop(esc(r.features[i]!.what))} *${MARKS[r.features[i]!.mark]}* ${notes.ref(r.features[i]!.proof)}`).join("\n")}`).join("\n\n")),
    section("Screens", bullets(r.screens.map((s) => `**${esc(s.name)}.** ${stop(esc(s.shows))}${at(s.features)}`))),
    section("What it has to remember", bullets(r.data.map(esc))),
    section("Free tools to build it with", `Claude's suggestion, not from the research. Check that each one is still free.\n\n${bullets(r.tools.map((t) => `**${esc(t.part)}:** ${stop(esc(t.use))} ${stop(esc(t.why))}`))}`),
    section("Build it in this order", `Claude's plan, not from the research.\n\n${r.steps.map((s, i) => `### ${i + 1}. ${esc(s.title)}\n\n- Build: ${stop(esc(s.build))}\n- Test: ${stop(esc(s.test)) || "not worked out. Do this before building."}${s.features.length ? `\n-${at(s.features)}` : ""}`).join("\n\n")}`),
    section("What we can't know from the outside", bullets(r.unknown.map((u) => `${stop(esc(u.what))} How to check: ${stop(esc(u.check))}`))),
    section("What the research couldn't find", bullets(r.missing.map(esc))),
    notes.end(),
  ].join("");
}

/** The full set of building instructions. The control list comes from the report itself, so none can go missing. */
export function sheetMarkdown(r: SheetReport, o: { prefix?: string } = {}) {
  const p = r.plugin;
  const notes = new Notes([...p.sources, ...r.sources.map((s) => ({ ...s, n: s.n + 10_000 }))], r.date, o.prefix);
  const method = (x: Proof) => notes.ref({ ...x, source: x.source + 10_000 });
  const known = (f: Fact) => (f.mark === "maker" || f.mark === "measured") && forBuilding(f);
  const factsOf = (...t: Topic[]) => p.facts.filter((f) => t.includes(f.topic) && known(f));
  const fact = (f: Fact) => `${stop(esc(f.text))} *${MARKS[f.mark]}* ${notes.ref(f.proof)}`;
  const list = (...t: Topic[]) => bullets(factsOf(...t).map(fact)) || "- The research found nothing about this.";

  const assumed: string[] = [];
  const assume = (text: string) => `ASSUMED A${assumed.push(text)}`;
  const off = leftOff(p);
  const built = builtOf(r);
  const named = namer(r);
  /** Plan text, with every control under its one name. */
  const say = (t: string) => esc(named(t));
  const label = (i: number) => `C${i + 1} ${esc(r.plans[i]?.hemName || p.controls[i]!.name)}`;
  const problems = problemsOf(r);
  // Every guess gets its number here first, so the rest of the sheet can point at it.
  const guessedControls = new Map(built.flatMap(({ c, i }) => (c.mark === "guess" ? [[i, assume(`C${i + 1} ${esc(c.name)}: what the report says about it comes from someone else, not the maker. ${notes.ref(c.proof)}`)] as const] : [])));
  for (const f of p.facts) if (f.mark === "guess" && forBuilding(f)) assume(`${stop(esc(f.text))} Someone says this, but it isn't from the maker and nobody measured it. ${notes.ref(f.proof)}`);
  const path = r.path.map((s, i) => {
    const f = s.fact === undefined ? undefined : p.facts[s.fact];
    return `${i + 1}. ${stop(say(s.text))}${s.controls?.length ? ` Here: ${s.controls.map(label).join(", ")}.` : ""} ${f && known(f) ? `*${MARKS[f.mark]}* ${notes.ref(f.proof)}` : `*${assume(`Signal path step ${i + 1}: ${stop(say(s.text))}`)}*`}`;
  });
  const parts = r.parts.map((x, i) => {
    const drives = x.controls.filter((n) => !off(p.controls[n]!)).map(label).join(", ");
    const from = x.proofs.length ? `Published method: ${stop(say(x.method))} ${x.proofs.map(method).join("")}` : `*${assume(`How to build "${esc(x.name)}": ${stop(say(x.method))} No published source found.`)}*: ${stop(say(x.method))}`;
    return `### ${i + 1}. ${esc(x.name)}\n\n${drives ? `Controls: ${drives}.\n\n` : ""}${from}\n\n${x.steps.map((s, j) => `${j + 1}. ${say(s)}`).join("\n")}`;
  });

  // A guess inside a build line belongs in the list too. A short "That's a guess." takes the sentence before it along.
  const inline = (at: string, texts: string[]) => {
    for (const t of texts) {
      const l = t.split(/(?<=[.:;])\s+/);
      l.forEach((x, i) => /\b(?:our|a) guess\b/i.test(x) && assume(`${at}: ${stop(say(`${x.length < 60 && i ? `${l[i - 1]} ` : ""}${x}${/:$/.test(x) && l[i + 1] ? ` ${l[i + 1]}` : ""}`))}`));
    }
  };
  r.parts.forEach((x, i) => inline(`Part ${i + 1}, ${esc(x.name)}`, x.steps));
  for (const { i, plan } of built) if (plan) inline(label(i), [plan.build]);

  const show = (name: string, x: Setting | undefined, same: string) =>
    !x ? "" : x.from === "testing" ? ` ${name}: not found. **Set by testing.**` : ` ${name}: ${esc(x.value)}, ${x.from === "ours" ? "**our choice**" : same}.`;
  const controls = [...bySection(built)].map(
    ([s, l]) =>
      `### ${esc(s || "Controls")}\n\n${l
        .map(({ c, i, set }) => {
          const plan = r.plans[i]!;
          const none = "not worked out. Do this before building.";
          const own = plan.hemName ? `**${esc(plan.hemName)}**${plan.special ? " (our own name, because the maker made up theirs)" : ""}` : "**Name: ask Steven**";
          const ours = isMeter(c) ? " Nothing to set. It shows the real value." : `${show("Range", set.range, c.mark === "guess" ? "from the ASSUMED list" : "the same as the original")}${show("Starts at", set.start, "where the original starts")}`;
          const at = r.path.findIndex((x) => x.controls?.includes(i)) + 1;
          return `- [ ] **C${i + 1}** ${own}${plan.hemChoices ? `\n  - Our names for the choices: ${stop(esc(plan.hemChoices))}` : ""}\n  - In the original: ${controlLine(c, notes.ref, guessedControls.get(i) ?? MARKS[c.mark])}\n  - Ours:${ours}${at ? `\n  - Place: step ${at} of the signal path.` : ""}\n  - Build: ${stop(say(plan.build)) || none}\n  - Test: ${stop(say(plan.test)) || none}`;
        })
        .join("\n")}`,
  );
  const meters = built.flatMap(({ c, i }) => (isMeter(c) ? [`${label(i)}: ${stop(esc(c.what) || "what it shows was not found")}`] : []));
  const skipped = p.controls.flatMap((c, i) => (off(c) ? [`C${i + 1} ${esc(c.name)}: ${off(c)}`] : []));
  const choices = built.flatMap(({ i, set }) => {
    const mine = [set.range?.from === "ours" && `range ${esc(set.range.value)}`, set.start?.from === "ours" && `starts at ${esc(set.start.value)}`].filter(Boolean);
    return mine.length ? [`${label(i)}: ${mine.join(", ")}. The manual doesn't say.`] : [];
  });
  const unset = built.flatMap(({ i, set }) => {
    const no = [set.range?.from === "testing" && "range", set.start?.from === "testing" && "start setting"].filter(Boolean);
    return no.length ? [`${label(i)}: its ${no.join(" and ")}. The research couldn't find ${no.length > 1 ? "them" : "it"}. Read it off the original if Steven has it or its free trial. If not, find it by ear with Steven.`] : [];
  });
  const covered = (re: RegExp) => (r.testing ?? []).some((x) => re.test(x.what));
  const silent = (t: Topic, field = "") => !factsOf(t).length && !p.fields.some((f) => f.name === field);
  const testing = [
    ...(silent("latency", "latency_samples") && !covered(/latency|looks? ahead|delay/i) ? ["How much latency the original adds. How to set it: ours only needs to report its own latency correctly. Measure the original's if Steven has it."] : []),
    ...(silent("channels") && !covered(/left and right|stereo/i) ? ["Whether the original treats left and right together or apart. How to set it: play the sound on the left side only and see if the right side moves too."] : []),
    ...unset, ...(r.testing ?? []).map((x) => `${stop(say(x.what))} How to set it: ${stop(say(x.check))}`),
  ];
  const total = built.length;
  const g = gapsIn(p);
  return [
    `Paste this whole sheet into Claude Code. ${about(r)}\n\nIt is made from research on ${esc(p.title)}${p.maker ? ` by ${esc(p.maker)}` : ""}, which is only the thing we learn from. The name of the HEM version: **ask Steven. Don't pick one yourself.**${r.names?.length ? ` Ideas to show Steven: ${r.names.map(esc).join(", ")}. Nobody has checked if these names are taken.` : ""}\n\n${problems.length ? `**NOT READY TO BUILD. This sheet disagrees with itself.** Fix these first:\n\n${bullets(problems.map(say))}\n\n` : ""}${g.thin ? `**WARNING: this sheet has a big gap.** ${esc(gapWords(g))} See \"Set by testing\" before building.\n\n` : ""}`,
    section(
      "Rules",
      bullets([
        `Our own plugin name, our own layout and look, our own code. Never use the plugin name, made-up feature names, logo, artwork, layout, presets or code of ${esc(p.maker || "the other company")}, not in the plugin, the code, the parameter list, the file names or the repo.`,
        "Only the plugin itself gets a HEM name. Knobs keep the normal names every producer knows, such as Threshold, Cutoff and Mix. A name its maker made up is swapped for one of ours. Use the name below everywhere, on the screen and in the code.",
        "The look is HEM's own. Don't copy the original's layout, colors, graphics or screen shapes, and don't work from pictures of it. Show Steven the layout before you finish it.",
        "Same job, same controls, same behavior as the original, as if it was downloaded from the maker. Only the plugin's name, the look and the code are ours, and the code is written from scratch.",
        "No presets. Not theirs, not ours, no preset menu, no preset files and no suggested settings. Steven does that later as a separate job.",
        "The plugin still remembers every knob position when a song is saved and opened again. That isn't a preset, and it has to work.",
        "Never take their plugin apart: no decompiling, no opening its files. Listen, measure and read only.",
        ...STUCK,
        "C++23 on the HEM Hybrid Core. No JUCE. Read the Hybrid Core first and use what's there.",
        "Build a VST3 and a standalone. The standalone uses ASIO.",
        "Every control has the same range as the original, and starts where the original starts. Where the manual doesn't say, it starts at neutral and is marked **our choice**.",
        "It's a plugin by itself. No rack, no chain of modules and no overview page. It's on when it opens: bypass starts off, and any mix starts at 100%, which is fully processed.",
        "Each control has one range, one start and one place in the signal path. If two lines ever seem to disagree, stop and ask Steven.",
        "Every control does its real job. No dead knobs, no fake meters, no placeholders.",
        `Build all ${total} controls below. Don't drop any and don't combine any. Tick each one only after its test passes.`,
        "Anything marked ASSUMED is a guess. Test it, and tell Steven which ones changed.",
        "Never make up a number for how the original behaves. Anything marked **set by testing** has no known number. Find it with the test next to it, write down what you found and how, and tell Steven.",
      ]),
    ),
    section(`Every control (${total})`, controls.join("\n\n")),
    section("Not on this plugin, and why", bullets(skipped)),
    section("Signal path, in order", path.join("\n")),
    section("Modes", list("modes")),
    section("Meters", bullets([...meters, "Any colors named here are the original's. Use HEM's own.", "Every meter reads the real audio, and every readout of a setting shows what the engine really uses. Feed a tone of known level and check the number."])),
    section("Latency", `${list("latency")}\n- Report the real latency of the HEM version to the DAW, and measure it: send one click through and count the samples.`),
    section("Sidechain", hasSidechain(p) ? list("sidechain") : "- No sidechain input. The research found no sign of one, so don't build one."),
    section("Mono and stereo", `${list("channels")}\n- The HEM version has to work in mono and in stereo. The same sound on left and right must come out the same on both.`),
    section("How the original works inside, as far as published", list("inside", "hardware")),
    section("How to build each part", parts.join("\n\n")),
    section("Facts from the maker", bullets(p.facts.filter((f) => f.mark === "maker" && f.topic === "what" && forBuilding(f)).map(fact)) || "- The rest of the maker's facts are marked in the lists above."),
    section(
      "Remembering the knobs with the song",
      bullets([
        "Save the value of every control in the VST3's own state, with a version number, and load it back exactly. The DAW keeps it inside the song.",
        "Give every control a fixed ID that never changes, so old songs and automation keep working.",
        "The standalone remembers its last positions too.",
        "Test: move every control off its start, save the song, close the DAW, open it again, and compare every value. Do it with two copies of the plugin at different settings.",
      ]),
    ),
    section("OUR CHOICE: settings the manual doesn't give", bullets(choices)),
    section("SET BY TESTING: what the research couldn't find", `No numbers here on purpose. Nobody published them, so don't fill one in from memory.\n\n${bullets(testing) || "- Nothing."}`),
    section("ASSUMED: every guess in one list", assumed.map((a, i) => `- **A${i + 1}** ${a}`).join("\n") || "None."),
    section(
      "Tests that prove it works",
      [
        `Every knob does its job: run the test under each of the ${total} controls, at the lowest, middle and highest setting. Show the numbers.`,
        "A fresh copy works: open it, touch nothing, and check that bypass is off and the processing runs. Then move one main control and check that the sound changes, with nothing else touched.",
        ...built.flatMap(({ c, i }) => (idleAt(c) ? [`${label(i)} does exactly nothing at ${esc(idleAt(c)!)}, like the manual says: set only this one there, let it settle, play loud and bright sounds, and check that what it controls is untouched, sample for sample.`] : [])),
        "Bypass is exact: with bypass on, the output matches the input bit for bit, lined up for latency.",
        "Levels match: with every control at the setting that does nothing, the output level is within 0.1 dB of the input. Check it at 44.1, 48, 96 and 192 kHz.",
        "No clicks: move every knob, switch and mode while a steady tone plays, and look for jumps between samples.",
        "No memory grabbed on the audio thread: hook the memory functions, run every control and mode, and count zero calls. No locks and no file access there either.",
        "Reported latency equals measured latency, in every mode.",
        `${hasSidechain(p) ? "Mono, stereo and sidechain each run" : "Mono and stereo both run"} with real audio.`,
        "Block sizes from 1 to 2048 samples, and odd ones like 37, give the same output.",
        "Silence in gives silence out. No NaN, no endless numbers and no CPU jump on very quiet tails.",
        "Save a song, open it again, and every control is back where it was.",
        "Every meter shows the right number for a tone of known level.",
        "The VST3 passes Steinberg's validator, and the standalone plays through ASIO.",
      ]
        .map((t) => `- [ ] ${t}`)
        .join("\n"),
    ),
    section(
      "Testing ours against the original",
      `Ask Steven first: does he have the original, or want to try its free trial if there is one? Don't buy anything.\n\n**If he has it:**\n\n${[
        "Use the same dry vocal, the same song, sample rate and block size for both.",
        `Open both with nothing changed. Write down where each control of the original starts and ends, and fix every "our choice" line that turns out different.`,
        "Set every control the same on both. Line them up for latency and match the levels to 0.1 dB, or the louder one will win.",
        "Run every control at its lowest, middle and highest setting. Write the two readings side by side: output level, how much it turns down, and when.",
        `Go through "Set by testing" and move ours until both act the same. Write down the numbers you ended with.`,
        "Print both versions of the vocal. Steven listens blind, without knowing which is which.",
        "Only listen and measure. Never open its files or take it apart.",
      ].map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\n**If he doesn't:** check ours against what the manual says it does, and tell Steven it was never compared with the original.\n\n${bullets(built.filter(({ c }) => c.mark === "maker" && c.what).map(({ c, i }) => `${label(i)}${r.plans[i]?.hemName === c.name ? "" : ` (${esc(c.name)} in the original)`}: the manual says it does this: ${stop(esc(c.what))} ${notes.ref(c.proof)}`))}`,
    ),
    section("What we can't know from the outside", `Test these, and let Steven's ears decide.\n\n${bullets(r.unknown.map((u) => `${stop(say(u.what))} How to check: ${stop(say(u.check))}`)) || "- Nothing listed. Use \"Set by testing\"."}`),
    section("What the research couldn't find", bullets([...missingOf(p), ...r.missing].filter((m) => !NOT_FOR_BUILDING.test(m)).map(esc))),
    notes.end(),
  ].join("");
}

export const markdownOf = (r: Report, o?: { prefix?: string }) => (r.type === "plugin" ? pluginMarkdown(r, o) : r.type === "problem" ? problemMarkdown(r, o) : r.type === "question" ? answerMarkdown(r, o) : r.type === "clone" ? cloneMarkdown(r, o) : sheetMarkdown(r, o));
/** What the copy button gives. */
export const copyText = (r: Report) => `# ${r.type === "sheet" ? `HEM build sheet, from research on ${r.plugin.title}` : r.type === "clone" ? `HEM build sheet, from research on ${r.title}` : r.title}\n\n${markdownOf(r)}`;
