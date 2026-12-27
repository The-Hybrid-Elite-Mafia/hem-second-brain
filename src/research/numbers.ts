// Reads amounts such as "800 Hz to 8 kHz" out of plain text, so two pieces of text can be compared by value and not by spelling.

const UNIT = String.raw`milliseconds?|ms|seconds?|secs?|s|k?hz|db(?:fs)?|%|:\s*1|samples?`;
const NUMBER = String.raw`[-+−–±~]?\d+(?:[.,]\d+)?`;
/** One amount, or two with "to" between them. The first of two can leave its unit out. */
const AMOUNT = new RegExp(String.raw`(?<![\w.])(${NUMBER})(?:\s*(${UNIT})(?![\w]))?(?:(\s*(?:to|and|or|-|–)\s*)(${NUMBER})\s*(${UNIT})(?![\w]))?`, "gi");

export interface Amount {
  value: number;
  /** hz, ms, db, %, :1, samples, or empty. */
  unit: string;
  signed: boolean;
}
function read(n: string, unit = ""): Amount {
  const u = unit.toLowerCase().replace(/\s/g, "");
  const value = Number(n.replace(/[−–]/, "-").replace(/^[+±~]/, "").replace(",", "."));
  const [times, name] = u === "khz" ? [1000, "hz"] : /^s(?:ec|$)/.test(u) ? [1000, "ms"] : /^milli/.test(u) ? [1, "ms"] : u.startsWith("db") ? [1, "db"] : u.startsWith("sample") ? [1, "samples"] : [1, u];
  return { value: Math.round(value * times * 1e6) / 1e6, unit: name as string, signed: /^[-+−–]/.test(n) };
}
export function amounts(text: string): Amount[] {
  return [...text.matchAll(AMOUNT)].flatMap(([, a, ua, , b, ub]) => [read(a!, ua ?? ub), ...(b ? [read(b, ub)] : [])]);
}

/**
 * Takes out amounts nobody gave, so a made-up one can't pass for a fact. The ones the sources do give stay, however they are spelled.
 * Zero and 100% are never made up.
 */
export function noInvented(text: string, known: string) {
  const have = amounts(known);
  const ok = (x: Amount) =>
    (x.value === 0 && ["db", "%", "ms"].includes(x.unit)) || (x.value === 100 && x.unit === "%") ||
    have.some((k) => k.unit === x.unit && (k.value === x.value || (!x.signed && Math.abs(k.value) === x.value)));
  const GONE = "(set by testing)";
  return text
    .replace(AMOUNT, (whole, a: string, ua: string | undefined, join: string | undefined, b: string | undefined, ub: string | undefined) => {
      // A number with no unit is math or a count, not a claim about the original.
      if (!b) return !ua || ok(read(a, ua)) ? whole : GONE;
      const [first, last] = [ok(read(a, ua ?? ub)), ok(read(b, ub))];
      if (first && last) return whole;
      return `${first ? `${a}${ua || ub ? ` ${ua ?? ub}` : ""}` : GONE}${/-|–/.test(join!) ? " to " : join}${last ? `${b} ${ub}` : GONE}`;
    })
    .replace(/(\(set by testing\))(?:\s*(?:,|to|or|and|-)?\s*\(set by testing\))+/g, "$1");
}
