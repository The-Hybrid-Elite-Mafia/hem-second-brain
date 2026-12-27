// What each knob is called on a build sheet. Normal names stay normal. Only a name its maker made up gets one of ours.
import { bareName, isMeter } from "./gaps";
import type { Control } from "./types";

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Longer spellings of the names every producer knows. */
const SHORT: [RegExp, string][] = [
  [/^(?:detection |detector )?threshold$/i, "Threshold"],
  [/^(?:detection |detector )?cut-?off(?: freq(?:uency)?)?$/i, "Cutoff"],
  [/^(?:input|in)(?: (?:gain|level|trim|volume))?$/i, "Input"],
  [/^(?:output|out)(?: (?:gain|level|trim|volume))?$/i, "Output"],
  [/^(?:(?:global|master|main|overall|output|plugin) )?(?:mix|dry ?\/? ?wet|wet ?\/? ?dry)$/i, "Mix"],
  [/^(?:output )?pan$/i, "Pan"],
  [/^(?:stereo )?width$/i, "Width"],
  [/^(?:plugin )?bypass$/i, "Bypass"],
  [/^listen$/i, "Listen"],
];
const COMMON = new Set(
  `threshold cutoff cut off listen mix input output in out pan balance width bypass attack release ratio knee range depth amount frequency freq gain drive hold lookahead look ahead makeup make up reduction time feedback size decay pre
  predelay delay damping rate tone q low high mid middle top bottom pass shelf band solo mute power on level volume trim stereo link sidechain side chain mono left right peak rms lufs loudness meter meters readout value spectrum analyzer analyser
  display graph detection detector mode type filter shape slope speed sensitivity density bias ceiling limit auto automatic quality oversampling phase polarity invert dry wet blend match shift pitch formant tune tuning key scale note
  intensity saturation compression expansion floor sync tempo rhythm division modulation mod lfo envelope sustain delta difference channel channels center spread reverse freeze waveform history clip soft hard parallel the and of to for a`.split(/\s+/),
);
const short = (c: Control) => (isMeter(c) ? undefined : SHORT.find(([re]) => re.test(bareName(c)))?.[1]);
/** True for names no maker owns, such as Threshold or Output peak level. */
export const isNormal = (c: Control) => Boolean(short(c)) || plain(bareName(c)).split(" ").every((w) => COMMON.has(w) || /^\d+$/.test(w));

/** The normal name of each of these controls. Two that would end up the same keep the words that tell them apart. */
export function normalNames(list: { c: Control; i: number }[]): Map<number, string> {
  const ways: ((c: Control) => string)[] = [(c) => short(c) ?? bareName(c), bareName, (c) => (c.section && !/^shared/i.test(c.section) ? `${c.section} ${bareName(c)}` : bareName(c)), (c) => c.name];
  const out = new Map<number, string>();
  let left = list;
  for (const way of ways) {
    const names = left.map(({ c }) => plain(way(c)));
    const taken = new Set([...out.values()].map(plain));
    const alone = left.filter((_, k) => !taken.has(names[k]!) && names.filter((n) => n === names[k]).length === 1);
    for (const x of alone) out.set(x.i, way(x.c));
    left = left.filter((x) => !alone.includes(x));
  }
  const taken = new Set([...out.values()].map(plain));
  for (const { c, i } of left) {
    let n = 1;
    while (taken.has(plain(`${bareName(c)} ${n}`))) n++;
    taken.add(plain(`${bareName(c)} ${n}`));
    out.set(i, `${bareName(c)} ${n}`);
  }
  return out;
}
/** Normal knobs that a sheet calls something else. */
export function renamed(list: { c: Control; i: number; name: string }[]): string[] {
  return list.flatMap(({ c, i, name }) => {
    if (!name || !isNormal(c)) return [];
    const want = [short(c), bareName(c)].filter((n) => n !== undefined);
    return want.some((n) => plain(name).includes(plain(n))) ? [] : [`C${i + 1} is ${want[0]}, not ${name}`];
  });
}
