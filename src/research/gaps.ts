import type { Control, ControlPlan, Fact, PluginReport } from "./types";

type Some = Pick<PluginReport, "controls"> & Partial<PluginReport>;
const squeeze = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
export const isMeter = (c: Control) => c.kind === "meter" || c.kind === "display";
const isPress = (c: Control) => c.kind === "button" || c.kind === "switch";
/** A button you press has no range, and no default either. A switch has a default. */
export const wantsRange = (c: Control) => !isMeter(c) && !isPress(c);
export const wantsStart = (c: Control) => !isMeter(c) && c.kind !== "button";

/** The module this report is about, when it's one part of a bigger plugin. Reports from before 0.6 only have it in the manual's title. */
export function moduleOf(r: Some): string | undefined {
  if (r.module) return r.module;
  const last = /manual, ([^,]+)$/.exec(r.manual?.title ?? "")?.[1];
  return last && r.title?.endsWith(last) ? last : undefined;
}

/** Controls that work the same way on nearly every plugin, with the usual range and the setting that changes nothing. */
const USUAL: [RegExp, { range: string; start: string }][] = [
  // A mix knob that starts at 0% makes a plugin that does nothing, so for this one "neutral" is all the way up.
  [/^(?:(?:global|master|main|overall|output|plugin) )?(?:mix|dry ?\/? ?wet|wet ?\/? ?dry|blend)(?: (?:knob|slider|control|amount))?$/i, { range: "0% to 100%", start: "100%" }],
  [/^(?:output )?(?:pan|balance)$/i, { range: "100% left to 100% right", start: "center" }],
  [/^(?:output|out|trim|output (?:gain|level|trim|volume)|make-?up gain)$/i, { range: "-24 dB to +24 dB", start: "0 dB" }],
];
/** Only when the pages say it's shared. In a reverb, for one, Width is a main control. */
const USUAL_SHARED: typeof USUAL = [
  [/^(?:stereo )?width$/i, { range: "0% to 200%", start: "100%" }],
  [/^(?:input|in|input (?:gain|level|trim|volume))$/i, { range: "-24 dB to +24 dB", start: "0 dB" }],
];
/** "Mix (component plugin)" is a Mix. */
export const bareName = (c: Control) => c.name.replace(/\s*\([^)]*\)\s*$/, "").trim();
const usual = (c: Control, shared: boolean) => [...USUAL, ...(shared ? USUAL_SHARED : [])].find(([re]) => re.test(bareName(c)))?.[1];

/** True for controls that sit around the module, or do the same on every plugin. Everything else is a main control. */
export function sharedIn(r: Some): (c: Control) => boolean {
  const module = squeeze(moduleOf(r) ?? "");
  const own = (c: Control) => squeeze(`${c.proof.place ?? ""} ${c.proof.url.split("#")[0]}`).includes(module);
  const paged = Boolean(module) && r.controls.some(own);
  return (c) => /^shared/i.test(c.section) || Boolean(usual(c, false)) || (paged ? !own(c) : /^(?:global|i\/o|input\/output|module chain|header|overview)/i.test(c.section));
}

function mainOf(r: Some) {
  const [shared, off] = [sharedIn(r), leftOff(r)];
  return r.controls.filter((c) => !shared(c) && !off(c));
}
/** Only a main control with no range makes a report too thin to build from. */
export function gapsIn(r: Some) {
  const main = mainOf(r);
  const noRange = main.filter((c) => wantsRange(c) && !c.range);
  // A lone button such as Bypass isn't what a module is about.
  const noMain = Boolean(moduleOf(r)) && !main.some((c) => !isPress(c));
  return { noRange, noMain, thin: noRange.length > 0 || noMain };
}
const names = (l: Control[]) => l.map((c) => (c.section ? `${c.name} (${c.section})` : c.name)).join(", ");
export const gapWords = (g: ReturnType<typeof gapsIn>) => (g.noMain ? "None of this module's own controls were found, only the shared ones." : `No range was found for ${g.noRange.length === 1 ? "this main control" : "these main controls"}: ${names(g.noRange)}.`);

/** What the research couldn't find. Worked out from the report itself, so it can't say a thing is missing that is right there. */
export function missingOf(r: Pick<PluginReport, "controls" | "missing"> & Partial<PluginReport>): string[] {
  const has = (topic: string, field: string) => r.facts?.some((f) => f.topic === topic) || r.fields?.some((f) => f.name === field);
  const stale: [RegExp, boolean | undefined][] = [
    [/^Its plugin formats\.$/, has("formats", "formats")], [/^Its newest version\.$/, has("version", "version_latest")], [/^Its latency\.$/, has("latency", "latency_samples")],
    [/^Whether it has a sidechain\.$/, has("sidechain", "sidechain")], [/^The (?:range|default) of: /, true],
  ];
  const main = mainOf(r);
  const [range, start] = [main.filter((c) => wantsRange(c) && !c.range), main.filter((c) => wantsStart(c) && !c.start)];
  return [...r.missing.filter((m) => !stale.some(([re, gone]) => gone && re.test(m))), ...(range.length ? [`The range of: ${names(range)}.`] : []), ...(start.length ? [`The default of: ${names(start)}.`] : [])];
}

/** The setting where the pages say a control does nothing at all, such as "Default: 0 dB, so it doesn't act until you lower it". */
export const idleAt = (c: Control) =>
  c.start && c.mark === "maker" && /\bdefault\b(?:[^.]|\.\d){0,60}?(?:(?:doesn.t|does not|won.t|will not) (?:act|react|work|do anything|change|cut)|does nothing|no (?:change|effect|cut|reduction))/i.test(c.proof.quote) ? c.start : undefined;

/** Why a control isn't built, or nothing when it is. A module is built by itself, so the bigger plugin's pages and chain aren't. */
export function leftOff(r: Some): (c: Control) => string | undefined {
  const module = moduleOf(r);
  const chained = (c: Control) => /chain/i.test(`${c.section} ${c.name}`) || /module chain/i.test(c.what);
  const overview = (c: Control) => /overview/i.test(`${c.section} ${c.name}`);
  // A plugin whose only page is called Overview keeps its controls.
  const hasOwn = r.controls.some((c) => !overview(c) && !isPress(c) && !chained(c) && !usual(c, true));
  return (c) => {
    if (/\bpresets?\b/i.test(c.name)) return "No presets in this build.";
    if (!module) return;
    if (overview(c) && hasOwn) return `It belongs to the bigger plugin's Overview page. ${module} is built by itself, with its own controls.`;
    if (/^(?:open|show) module$|^\+ /i.test(bareName(c))) return `It opens or adds a module in the bigger plugin. ${module} by itself is always there.`;
    if (/^(?:module )?(?:solo|s|remove|x|add module)\b/i.test(c.name) || /^s \(solo\)|^x \(remove\)/i.test(c.name)) return `It only works in the bigger plugin's chain of modules. On ${module} by itself it would do nothing.`;
    if (/^(?:module )?(?:power|on\/off)(?: (?:button|switch))?$/i.test(c.name) && r.controls.some((x) => /^bypass$/i.test(x.name))) return "Bypass already does this job when the module is a plugin by itself.";
    if (/^mix$/i.test(bareName(c)) && chained(c) && r.controls.some((x) => x !== c && /^mix$/i.test(bareName(x)) && !chained(x))) return "It's the chain's copy of Mix. The Mix on the plugin does the same job.";
  };
}

const values = (s: string) => [...s.replace(/[−–](?=\d)/g, "-").matchAll(/([-+]?\d+(?:\.\d+)?)\s*(k)?/gi)].map((m) => Number(m[1]) * (m[2] ? 1000 : 1));
/** True when a setting really is inside the range. */
function fits(start: string, range: string, steps: string) {
  const [v, all] = [values(start), values(range)];
  if (!start) return false;
  if (!v.length) return /^(?:off|center|none)$/i.test(start) || squeeze(range + steps).includes(squeeze(start));
  return all.length >= 2 && v.every((x) => x >= Math.min(...all) && x <= Math.max(...all));
}

export interface Setting {
  value: string;
  /** original: the same as the original. ours: our choice. testing: nobody knows, so it's set by testing. */
  from: "original" | "ours" | "testing";
}
/** The range and the start for our version. What the manual gives always wins over what the AI says. */
export function settingsFor(r: Some, c: Control, plan?: Pick<ControlPlan, "range" | "start">): { range?: Setting; start?: Setting } {
  if (isMeter(c)) return {};
  const shared = sharedIn(r)(c);
  const std = usual(c, shared);
  if (isPress(c)) return { start: c.start && c.mark === "maker" ? { value: c.start, from: "original" } : { value: /^(?:module |plugin )?(?:power|on\/off|enabled?|active)\b/i.test(c.name) ? "on" : "off", from: "ours" } };
  const range: Setting = c.range ? { value: c.range, from: "original" } : std ? { value: std.range, from: "ours" } : shared && !/menu|mode/.test(c.kind) ? { value: plan?.range || "0% to 100%", from: "ours" } : { value: "", from: "testing" };
  if (c.start && c.mark === "maker") return { range, start: { value: c.start, from: "original" } };
  const all = values(range.value);
  const zero = all.length >= 2 && Math.min(...all) <= 0 && Math.max(...all) >= 0;
  const unit = c.unit || /\d\s*(%|(?:dB|ms|Hz|cents?|st)\b)/.exec(range.value)?.[1] || "";
  const neutral = std && (fits(std.start, range.value, c.steps) || !c.range) ? std.start : plan?.start && fits(plan.start, range.value, c.steps) ? plan.start : zero ? `0${unit === "%" ? "%" : unit && ` ${unit}`}` : "";
  return { range, start: neutral ? { value: neutral, from: "ours" } : { value: "", from: "testing" } };
}

const MONEY = /[$€£]\s?\d|\b(?:pric(?:e[ds]?|ing)|on sale|sale price|discount|upgrades? from|licen[cs]e[ds]?|authori[sz]ed? (?:with|by)|serial number|subscription|free trial|the trial|editions?)\b/i;
/** Facts that help build it. What it costs, how it's sold, who likes it and which settings people use don't. */
export const forBuilding = (f: Fact) => !["settings", "price", "loved", "hated", "formats", "version"].includes(f.topic) && !/\bpresets?\b/i.test(`${f.name} ${f.text}`) && !MONEY.test(`${f.name} ${f.text}`);
/** The same for the list of what wasn't found. */
export const NOT_FOR_BUILDING = /^(?:Settings people|What people|Its (?:price|newest version|plugin formats)|Whether it has a sidechain)|\bpresets?\b/i;
