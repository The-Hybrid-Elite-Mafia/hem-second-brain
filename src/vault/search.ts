import type { Entry } from "./entry";

type Term =
  | { op: "text" | "file" | "path" | "tag"; value: string; not: boolean }
  | { op: "line" | "section"; words: string[]; not: boolean }
  | { op: "prop"; key: string; value?: string; not: boolean };

export interface Hit {
  entry: Entry;
  score: number;
  lines: { pos: number; text: string }[];
}

const TOKEN = /(-?)(?:\[([^\]:]+)(?::([^\]]*))?\]|(file|path|tag|line|section):(?:"([^"]*)"|\(([^)]*)\)|(\S+))|"([^"]+)"|(\S+))/gi;
const words = (s: string) => [...s.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => (m[1] ?? m[2]!).toLowerCase());

/** Groups joined by OR. Inside a group every term must fit. */
export function parseQuery(q: string): Term[][] {
  const groups: Term[][] = [[]];
  for (const m of q.matchAll(TOKEN)) {
    const not = m[1] === "-";
    if (m[9] === "OR") {
      if (groups.at(-1)!.length) groups.push([]);
      continue;
    }
    let t: Term | undefined;
    if (m[2]) t = { op: "prop", key: m[2].trim().toLowerCase(), value: m[3]?.trim().replace(/^"|"$/g, "").toLowerCase() || undefined, not };
    else if (m[4]) {
      const op = m[4].toLowerCase() as "file" | "path" | "tag" | "line" | "section";
      const value = (m[5] ?? m[6] ?? m[7] ?? "").toLowerCase();
      if (op === "line" || op === "section") t = { op, words: m[5] !== undefined ? [value] : words(value), not };
      else t = { op, value: op === "tag" ? value.replace(/^#/, "") : value, not };
    } else {
      const value = (m[8] ?? m[9] ?? "").toLowerCase();
      // A lone word that starts with # is a tag search.
      t = m[9] && /^#[^#\s]+$/.test(value) ? { op: "tag", value: value.slice(1), not } : { op: "text", value, not };
    }
    const empty = "words" in t ? !t.words.length : t.op !== "prop" && !t.value;
    if (!empty) groups.at(-1)!.push(t);
  }
  return groups.filter((g) => g.length);
}

function inSome(chunks: string[], all: string[]) {
  return chunks.some((c) => all.every((w) => c.includes(w)));
}

function fits(e: Entry, t: Term): boolean {
  switch (t.op) {
    case "text":
      return e.lower.includes(t.value) || e.title.toLowerCase().includes(t.value);
    case "file":
      return e.title.toLowerCase().includes(t.value);
    case "path":
      return e.path.toLowerCase().includes(t.value);
    case "tag":
      return e.tags.some((x) => x.toLowerCase() === t.value || x.toLowerCase().startsWith(`${t.value}/`));
    case "line":
      return t.words.every((w) => e.lower.includes(w)) && inSome(e.lower.split("\n"), t.words);
    case "section":
      return t.words.every((w) => e.lower.includes(w)) && inSome(e.body.toLowerCase().split(/^(?=#{1,6}[ \t])/m), t.words);
    case "prop": {
      const key = Object.keys(e.fields).find((k) => k.toLowerCase() === t.key);
      if (!key) return false;
      if (t.value === undefined) return true;
      const v = e.fields[key];
      const values = (Array.isArray(v) ? v : [v]).map((x) => (x === null ? "" : String(x).toLowerCase()));
      return values.some((x) => (typeof v === "string" || Array.isArray(v) ? x.includes(t.value!) : x === t.value));
    }
  }
}

const count = (hay: string, needle: string) => {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0 && n < 10; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
};

export function search(entries: Iterable<Entry>, q: string): Hit[] {
  const groups = parseQuery(q);
  if (!groups.length) return [];
  const find = [...new Set(groups.flat().flatMap((t) => (t.not ? [] : t.op === "text" ? [t.value] : "words" in t ? t.words : t.op === "tag" ? [`#${t.value}`] : [])))];
  const hits: Hit[] = [];
  for (const entry of entries) {
    if (!groups.some((g) => g.every((t) => fits(entry, t) !== t.not))) continue;
    const title = entry.title.toLowerCase();
    let score = entry.fields.proof === "tested" ? 3 : 0;
    for (const w of find) {
      if (title === w) score += 100;
      else if (title.includes(w)) score += 50;
      if (entry.lower.includes(w)) {
        if (entry.aliases.some((a) => a.toLowerCase().includes(w))) score += 40;
        if ([entry.fields.symptom, entry.fields.fix].some((v) => String(v ?? "").toLowerCase().includes(w))) score += 20;
        score += count(entry.lower, w);
      }
    }
    hits.push({ entry, score, lines: [] });
  }
  hits.sort((a, b) => b.score - a.score || b.entry.savedAt - a.entry.savedAt);
  for (const hit of hits.slice(0, 200)) hit.lines = matchingLines(hit.entry, find);
  return hits;
}

function matchingLines(e: Entry, find: string[]) {
  const out: Hit["lines"] = [];
  let pos = 0;
  for (const line of e.body.split("\n")) {
    const low = line.toLowerCase();
    if (find.some((w) => low.includes(w))) out.push({ pos, text: line.trim() });
    if (out.length === 3) break;
    pos += line.length + 1;
  }
  return out;
}

/** Letters in order, not always next to each other. Higher is better; -1 is no match. */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, "");
  const t = text.toLowerCase();
  if (!q) return 0;
  const whole = t.indexOf(query.toLowerCase().trim());
  if (whole >= 0) return 1000 - whole - t.length / 100 + (whole === 0 || /[\s/-]/.test(t[whole - 1]!) ? 200 : 0);
  let score = 0;
  let at = -1;
  for (const c of q) {
    const next = t.indexOf(c, at + 1);
    if (next < 0) return -1;
    score += next === at + 1 ? 8 : /[\s/-]/.test(t[next - 1] ?? " ") ? 6 : -Math.min(next - at, 5);
    at = next;
  }
  return Math.max(0, score + 100) - t.length / 100;
}
