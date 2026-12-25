import { type Fields, isBroken, readFields, setField } from "../vault/head";
import { splitNote } from "../vault/note";
import { APP_OWNED, fieldOf, label } from "../vault/schema";

type Hunk = { from: number; to: number; lines: string[] };
export type Pick = "local" | "remote" | "both";
export interface Clash {
  /** A property's name, or empty for lines of text. */
  field: string;
  title: string;
  local: string;
  remote: string;
  canKeepBoth: boolean;
}

/** Which lines of `a` were replaced by what in `b`. */
export function diff(a: string[], b: string[]): Hunk[] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const [n, m] = [a.length - s - e, b.length - s - e];
  if (!n && !m) return [];
  // Two huge rewrites: treat them as one change. Then a clash shows both in full.
  if (n * m > 6_000_000 || !n || !m) return [{ from: s, to: s + n, lines: b.slice(s, s + m) }];
  const w = m + 1;
  const best = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) best[i * w + j] = a[s + i] === b[s + j] ? best[(i + 1) * w + j + 1]! + 1 : Math.max(best[(i + 1) * w + j]!, best[i * w + j + 1]!);
  const out: Hunk[] = [];
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && a[s + i] === b[s + j]) {
      i++;
      j++;
      continue;
    }
    const h: Hunk = { from: s + i, to: s + i, lines: [] };
    while ((i < n || j < m) && !(i < n && j < m && a[s + i] === b[s + j])) {
      if (j < m && (i >= n || best[i * w + j + 1]! >= best[(i + 1) * w + j]!)) h.lines.push(b[s + j++]!);
      else i++;
    }
    h.to = s + i;
    out.push(h);
  }
  return out;
}

const eq = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const starts = (a: string[], b: string[]) => a.length >= b.length && b.every((x, i) => x === a[i]);
const touches = (a: Hunk, b: Hunk) => (a.from < b.to && b.from < a.to) || (a.from === a.to && b.from === b.to && a.from === b.from) || (a.from === a.to && b.from < a.from && a.from < b.to) || (b.from === b.to && a.from < b.from && b.from < a.to);

type Piece = { lines: string[] } | { local: string[]; remote: string[] };
/** Three-way merge by line. `base` is null when the two were never the same note, and then nothing is guessed. */
export function mergeLines(base: string[] | null, local: string[], remote: string[]): Piece[] {
  const strict = base === null;
  if (base === null) {
    // What they have in common stands in for the version they started from.
    base = [];
    let at = 0;
    for (const h of diff(local, remote)) {
      base.push(...local.slice(at, h.from));
      at = h.to;
    }
    base.push(...local.slice(at));
  }
  const L = diff(base, local);
  const R = diff(base, remote);
  const out: Piece[] = [];
  let at = 0;
  let [i, j] = [0, 0];
  const keep = (lines: string[]) => lines.length && out.push({ lines });
  while (i < L.length || j < R.length) {
    const group = { from: 0, to: 0, l: [] as Hunk[], r: [] as Hunk[] };
    const first = j >= R.length || (i < L.length && (L[i]!.from < R[j]!.from || (L[i]!.from === R[j]!.from && L[i]!.to <= R[j]!.to))) ? L[i]! : R[j]!;
    group.from = first.from;
    group.to = first.to;
    if (first === L[i]) group.l.push(L[i++]!);
    else group.r.push(R[j++]!);
    for (let grew = true; grew; ) {
      grew = false;
      const g: Hunk = { from: group.from, to: group.to, lines: [] };
      if (i < L.length && group.r.some((x) => touches(x, L[i]!) || touches(g, L[i]!))) (group.l.push(L[i]!), (group.to = Math.max(group.to, L[i]!.to)), i++, (grew = true));
      if (j < R.length && group.l.some((x) => touches(x, R[j]!) || touches(g, R[j]!))) (group.r.push(R[j]!), (group.to = Math.max(group.to, R[j]!.to)), j++, (grew = true));
    }
    keep(base.slice(at, group.from));
    at = group.to;
    const side = (hunks: Hunk[]) => {
      const lines: string[] = [];
      let p = group.from;
      for (const h of hunks) {
        lines.push(...base!.slice(p, h.from), ...h.lines);
        p = h.to;
      }
      return [...lines, ...base!.slice(p, group.to)];
    };
    const was = base.slice(group.from, group.to);
    const [l, r] = [side(group.l), side(group.r)];
    if (eq(l, r) || eq(r, was)) keep(l);
    else if (eq(l, was)) keep(r);
    // One of them typed further than the other.
    else if (!strict && was.every((x) => !x.trim()) && (starts(l, r) || starts(r, l))) keep(l.length >= r.length ? l : r);
    // Both added something new in the same empty place. Nothing was replaced, so both stay.
    else if (!strict && was.every((x) => !x.trim())) keep([...r, ...l]);
    else out.push({ local: l, remote: r });
  }
  keep(base.slice(at));
  return out;
}

const show = (v: unknown) => (v === undefined ? "(not there)" : v === null || (Array.isArray(v) && !v.length) ? "(empty)" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Merges a note field by field and line by line. Where it can't, the picks decide, and without a pick this device's version stands in. */
export function mergeNote(base: string | null, local: string, remote: string, picks: Pick[] = []): { text: string; clashes: Clash[] } {
  if (local === remote || base === remote) return { text: local, clashes: [] };
  if (base === local) return { text: remote, clashes: [] };
  // Line ends of the old Windows kind on one side only would make every line look changed.
  if (new Set([base ?? local, local, remote].map((t) => t.includes("\r\n"))).size > 1) {
    const plain = (t: string) => t.replaceAll("\r\n", "\n");
    return mergeNote(base === null ? null : plain(base), plain(local), plain(remote), picks);
  }
  const [b, l, r] = [base === null ? null : splitNote(base), splitNote(local), splitNote(remote)];
  const clashes: Clash[] = [];
  const pick = (c: Clash) => {
    clashes.push(c);
    return picks[clashes.length - 1] ?? "local";
  };
  const lines = (bt: string | null, lt: string, rt: string, title: string) =>
    mergeLines(bt === null ? null : bt.split("\n"), lt.split("\n"), rt.split("\n"))
      .flatMap((p) => {
        if ("lines" in p) return p.lines;
        const p2 = pick({ field: "", title, local: p.local.join("\n"), remote: p.remote.join("\n"), canKeepBoth: true });
        return p2 === "local" ? p.local : p2 === "remote" ? p.remote : [...p.remote, ...p.local];
      })
      .join("\n");

  let head: string;
  if (l.head === r.head || r.head === b?.head) head = l.head;
  else if (l.head === b?.head) head = r.head;
  else if (!l.head || !r.head || isBroken(l.head) || isBroken(r.head) || (b?.head && isBroken(b.head))) head = lines(b?.head ?? null, l.head, r.head, "Properties");
  else {
    head = l.head;
    const [bf, lf, rf] = [b ? readFields(b.head) : ({} as Fields), readFields(l.head), readFields(r.head)];
    for (const k of new Set([...Object.keys(lf), ...Object.keys(rf)])) {
      const [bv, lv, rv] = [bf[k], lf[k], rf[k]];
      if (same(lv, rv) || (b && same(rv, bv)) || (!b && rv === undefined)) continue;
      let v = rv;
      if ((b && same(lv, bv)) || lv === undefined && !b) v = rv;
      else if (k === "updated") v = String(rv) > String(lv) ? rv : lv;
      else if (k === "created") v = String(rv) < String(lv) ? rv : lv;
      else if (APP_OWNED.has(k)) v = lv ?? rv;
      else if (Array.isArray(lv) && Array.isArray(rv) && (bv === undefined || bv === null || Array.isArray(bv))) {
        const was = new Set((bv as unknown[] | null | undefined)?.map((x) => JSON.stringify(x)) ?? []);
        const has = (list: unknown[], x: unknown) => list.some((y) => same(x, y));
        // Combined. Something taken out on either device stays out.
        v = [...lv.filter((x) => has(rv, x) || !was.has(JSON.stringify(x))), ...rv.filter((x) => !has(lv, x) && !was.has(JSON.stringify(x)))];
      } else v = pick({ field: k, title: label(k), local: show(lv), remote: show(rv), canKeepBoth: false }) === "remote" ? rv : lv;
      if (!same(v, lv)) head = setField(head, k, v, fieldOf(k, v).kind);
    }
  }
  return { text: head + lines(b?.body ?? null, l.body, r.body, "Text"), clashes };
}

/** Merges without asking and keeps everything: where lines clash, both stay. */
export const mergeAll = (base: string | null, mine: string, theirs: string) => {
  const { clashes } = mergeNote(base, mine, theirs);
  return mergeNote(base, mine, theirs, clashes.map((c) => (c.canKeepBoth ? "both" : "local"))).text;
};

/** The same note made twice, such as the starter notes on two devices: only its id and dates differ. */
export function sameButId(a: string, b: string) {
  if (a === b) return true;
  const [x, y] = [splitNote(a), splitNote(b)];
  if (x.body !== y.body) return false;
  const rest = (h: string) => {
    const { id: _, created: __, updated: ___, ...f } = readFields(h);
    return JSON.stringify(Object.entries(f).sort(([p], [q]) => (p < q ? -1 : 1)));
  };
  return !isBroken(x.head) && !isBroken(y.head) && rest(x.head) === rest(y.head);
}
