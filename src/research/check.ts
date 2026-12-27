// Looks for places where a build sheet disagrees with itself. The server runs it before a sheet is done, and the app runs it again on every sheet it shows.
import { bareName, idleAt, isMeter, leftOff, settingsFor } from "./gaps";
import { type Amount, amounts } from "./numbers";
import { isNormal, renamed } from "./names";
import type { PluginReport, Report, SheetReport } from "./types";

type Draft = Pick<SheetReport, "plugin" | "plans" | "path" | "parts">;
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The controls that get built, each with its one range and one start. */
export function builtOf(r: Pick<SheetReport, "plugin" | "plans">) {
  const off = leftOff(r.plugin);
  return r.plugin.controls.flatMap((c, i) => (off(c) ? [] : [{ c, i, plan: r.plans[i], name: r.plans[i]?.hemName ?? "", set: settingsFor(r.plugin, c, r.plans[i]) }]));
}
/** The plans call every control by its number. This puts its one name in, so there can't be a second one. */
export function namer(r: Pick<SheetReport, "plugin" | "plans">) {
  const names = new Map(builtOf(r).flatMap(({ i, name }) => (name ? [[i + 1, name] as const] : [])));
  return (text: string) => {
    let s = text;
    for (const [n, name] of names) for (const twice of [`${name} (C${n})`, `C${n} (${name})`, `C${n} ${name}`]) s = s.replaceAll(twice, `C${n}`);
    return s.replace(/\bC(\d+)\b/g, (whole, n) => (names.has(Number(n)) ? `${names.get(Number(n))} (C${n})` : whole));
  };
}
export const hasSidechain = (p: PluginReport) =>
  p.fields.some((f) => f.name === "sidechain" && f.value === "yes") || p.facts.some((f) => f.topic === "sidechain" && f.mark !== "guess" && !/\b(?:no|not|doesn.t|without)\b/i.test(f.text)) || p.controls.some((c) => /side-?chain/i.test(c.name));

const same = (a: Amount, b: Amount) => a.value === b.value && (a.unit === b.unit || !a.unit || !b.unit);

export function checkSheet(r: Draft): string[] {
  const out: string[] = [];
  const built = builtOf(r);
  const byNumber = new Map(built.map((x) => [x.i + 1, x]));
  const call = (x: (typeof built)[number]) => (x.name ? `C${x.i + 1} ${x.name}` : `C${x.i + 1}`);
  const texts = [
    ...built.flatMap((x) => (x.plan ? [{ at: `the build line of ${call(x)}`, text: x.plan.build, about: [x] }, { at: `the test of ${call(x)}`, text: x.plan.test, about: [x] }] : [])),
    ...r.path.map((s, i) => ({ at: `step ${i + 1} of the signal path`, text: s.text, about: (s.controls ?? []).flatMap((n) => byNumber.get(n + 1) ?? []) })),
    ...r.parts.flatMap((p, i) => [p.method, ...p.steps].map((text, j) => ({ at: j ? `step ${j} of part ${i + 1}` : `the method of part ${i + 1}`, text, about: p.controls.flatMap((n) => byNumber.get(n + 1) ?? []) }))),
  ];

  // One name.
  const names = new Map<string, string>();
  for (const x of built) {
    const key = plain(x.name);
    if (!key) out.push(`C${x.i + 1} has no name.`);
    else if (names.has(key)) out.push(`${call(x)} and ${names.get(key)} have the same name.`);
    else names.set(key, call(x));
  }
  // The normal name a knob has on the original isn't a second name.
  const theirs = new Set(built.filter((x) => isNormal(x.c)).flatMap((x) => [plain(x.c.name), plain(bareName(x.c))]));
  const wrong = renamed(built);
  if (wrong.length) out.push(`Normal knob names were swapped for made-up ones: ${wrong.join("; ")}.`);
  for (const x of built) if (!x.plan?.build) out.push(`${call(x)} has no build plan.`);
  const choices = plain(built.map((x) => x.plan?.hemChoices ?? "").join(" "));
  for (const t of texts)
    for (const sentence of t.text.split(/(?<=[.;])\s/))
      if (/\b(?:labels?|labell?ed|names?|named|called)\b/i.test(sentence))
        for (const [, word] of sentence.matchAll(/(?<!\w)['"“‘]([A-Z][^'"“”‘’]{1,30})['"”’](?!\w)/g))
          if (!names.has(plain(word!)) && !theirs.has(plain(word!)) && !choices.includes(plain(word!))) out.push(`${t.at} uses the name "${word}". No control has that name.`);

  // Only controls that are on the sheet.
  for (const t of texts) for (const [, n] of t.text.matchAll(/\bC(\d+)\b/g)) if (!byNumber.has(Number(n))) out.push(`${t.at} talks about C${n}, which isn't on this plugin.`);

  // One place in the signal path.
  if (r.path.length && r.path.every((s) => !s.controls)) out.push("Nothing says where each control sits in the signal path.");
  else
    for (const x of built) {
      const at = r.path.flatMap((s, i) => (s.controls?.includes(x.i) ? [i + 1] : []));
      if (!at.length) out.push(`${call(x)} has no place in the signal path.`);
      if (at.length > 1) out.push(`${call(x)} sits in more than one place in the signal path: steps ${at.join(" and ")}.`);
    }

  // One range and one start, and none of it lost.
  for (const t of texts) {
    for (const [, before, after] of t.text.matchAll(/(?:([-+−]?\d[\d.,]*\s*k?\w*)\s*to\s*)?\(set by testing\)(?:\s*to\s*([-+−]?\d[\d.,]*\s*k?(?:hz|db|%|ms|s)?))?/gi)) {
      const end = amounts(after ?? before ?? "")[0];
      const x = end && t.about.find((y) => y.set.range?.from === "original" && amounts(y.set.range.value).some((v) => same(v, end)));
      if (x) out.push(`${t.at} lost a number the manual gives. The range of ${call(x)} is ${x.set.range!.value}.`);
    }
    for (const sentence of t.text.split(/(?<=[.;])\s/)) {
      const said = [...new Set([...sentence.matchAll(/\bC(\d+)\b/g)].map((m) => Number(m[1])))];
      const x = said.length === 1 ? byNumber.get(said[0]!) : !said.length && t.about.length === 1 ? t.about[0] : undefined;
      if (!x || isMeter(x.c)) continue;
      const start = /\b(?:starts|starting(?: value)?|defaults?(?: value)?)(?: is| at| to| of| in the|:)* ([-+−]?\d[\d.,]*\s*(?:k?hz|db|%|ms|s\b)?|center|off\b|on\b)/i.exec(sentence)?.[1];
      const real = x.set.start?.value;
      if (start && real) {
        const [a, b] = [amounts(start)[0], amounts(real)[0]];
        if (a && b ? !same(a, b) : !a && !b && !plain(real).includes(plain(start))) out.push(`${t.at} says ${call(x)} starts at ${start.trim()}. It starts at ${real}.`);
      }
      const range = /\b(?:ranges?|goes|covers)(?: is| of| from|:)* ([-+−]?\d[\d.,]*\s*(?:k?hz|db|%|ms)?\s*to\s*[-+−]?\d[\d.,]*\s*(?:k?hz|db|%|ms)?)/i.exec(sentence)?.[1];
      const real2 = x.set.range?.value && amounts(x.set.range.value);
      if (range && real2 && real2.length === 2 && amounts(range).some((v, k) => !same(v, real2[k]!))) out.push(`${t.at} says the range of ${call(x)} is ${range.trim()}. It's ${x.set.range!.value}.`);
    }
  }

  // One way to measure loudness.
  for (const x of built) {
    const about = texts.filter((t) => (t.about.length === 1 && t.about[0] === x) || (t.about.includes(x) && /\bloudness|level match|match(?:es|ing)?\b/i.test(t.text) && /\bmatch\b/i.test(x.c.name)));
    const weighted = about.filter((t) => /K-?weight|LUFS|BS\.?1770/i.test(t.text));
    const rms = about.filter((t) => /\bRMS\b/.test(t.text) && !/K-?weight|LUFS|BS\.?1770/i.test(t.text));
    if (weighted.length && rms.length) out.push(`${call(x)} measures level two ways: RMS in ${rms[0]!.at}, K-weighted in ${weighted[0]!.at}.`);
  }

  // One dry signal for a mix.
  for (const x of built) {
    if (!/\b(?:mix|blend|dry|wet)\b/i.test(x.c.name)) continue;
    const dry = texts.filter((t) => t.about.includes(x)).flatMap((t) => t.text.split(/(?<=[.;])\s/).filter((s) => /\bdry\b|\bunprocessed\b/i.test(s)).map((s) => ({ at: t.at, s })));
    const first = dry.find(({ s }) => /\b(?:plugin(?:'s)? input|untouched|clean copy)\b/i.test(s));
    const later = dry.find(({ s }) => /\bdry (?:is|comes|signal is)\b[^.]*\bafter\b/i.test(s));
    if (first && later) out.push(`${call(x)} has two dry signals: the plugin input in ${first.at}, and a later one in ${later.at}.`);
  }

  // Doing nothing has to mean nothing.
  for (const x of built) {
    const idle = idleAt(x.c);
    if (!idle) continue;
    const low = texts.find((t) => t.about.includes(x) && /\bknee\b/i.test(t.text) && /(?:[<>≤≥]=?|\bat|\bfrom)\s*-\s*\(?\s*\w+\s*\/\s*2|\(\s*\w+\s*\+\s*\w+\s*\/\s*2\s*\)/.test(t.text));
    if (low) out.push(`${low.at} has a soft knee that starts below the threshold, so it can act with ${call(x)} at ${idle}. The manual says it does nothing there.`);
  }
  if (!hasSidechain(r.plugin)) for (const t of texts) if (/\b(?:external |outside )?side-?chain (?:input|in|tap|bus|signal)\b/i.test(t.text)) out.push(`${t.at} talks about a sidechain. The research found none on the original.`);
  return [...new Set(out)].map((s) => s.replace(/^./, (c) => c.toUpperCase()));
}

/** Everything that has to be fixed before a sheet may be built from. Empty when it's ready. */
export const problemsOf = (r: Report): string[] =>
  r.type === "sheet" ? [...checkSheet(r), ...(r.unsettled ?? [])] : r.type === "clone" ? r.features.flatMap((f, i) => (r.steps.some((s) => s.features.includes(i)) ? [] : [`F${i + 1} ${f.name} has no build step.`])) : [];
