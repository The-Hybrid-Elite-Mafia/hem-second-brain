import { readFields } from "../vault/head";
import { folderOf, join, splitNote, titleOf } from "../vault/note";
import { rewriteLinks } from "../vault/scan";
import { mergeNote, sameButId } from "./merge";

export type Notes = Map<string, string>;
export interface Conflict {
  path: string;
  remotePath: string;
  base: string | null;
  local: string;
  remote: string;
}
export interface Plan {
  here: { write: Notes; remove: string[] };
  there: { write: Notes; remove: string[] };
  /** What GitHub has now, for every note that is settled. This is the starting point for the next merge. */
  base: Notes;
  conflicts: Conflict[];
  moved: [from: string, to: string][];
  /** Notes that would really go away, on each side. Moves don't count. */
  gone: { here: string[]; there: string[] };
}

type At = { path: string; text: string };
interface Track {
  b?: At;
  l?: At;
  r?: At;
}

const low = (s: string) => s.toLowerCase();
const idOf = (text: string) => {
  const id = readFields(splitNote(text).head).id;
  return typeof id === "string" && id ? id : undefined;
};
/** Notes by id, leaving out ids that two notes share. */
function byId(notes: Notes) {
  const out = new Map<string, string>();
  const twice = new Set<string>();
  for (const [path, text] of notes) {
    const id = idOf(text);
    if (!id) continue;
    if (out.has(id)) twice.add(id);
    out.set(id, path);
  }
  for (const id of twice) out.delete(id);
  return out;
}

/** Decides what happens to every note. It only works things out; it changes nothing itself. */
export function planSync(base: Notes, local: Notes, remote: Notes): Plan {
  const ids = { b: byId(base), l: byId(local), r: byId(remote) };
  const tracks: Track[] = [];
  const used = { l: new Set<string>(), r: new Set<string>() };
  const take = (side: "l" | "r", path: string | undefined): At | undefined => {
    if (path === undefined || used[side].has(path)) return;
    const text = (side === "l" ? local : remote).get(path);
    if (text === undefined) return;
    used[side].add(path);
    return { path, text };
  };

  // Follow each known note by its id first, so a renamed note is still the same note.
  const known: Track[] = [...base].map(([path, text]) => ({ b: { path, text } }));
  for (const side of ["l", "r"] as const) {
    const notes = side === "l" ? local : remote;
    // Same id in the same place is the plain case, and must win over a copy somewhere else.
    for (const t of known) if (notes.get(t.b!.path) !== undefined && idOf(notes.get(t.b!.path)!) === idOf(t.b!.text)) t[side] = take(side, t.b!.path);
    for (const t of known) {
      const id = idOf(t.b!.text);
      if (!t[side] && id && ids.b.has(id)) t[side] = take(side, ids[side].get(id));
    }
    for (const t of known) {
      if (t[side]) continue;
      const now = notes.get(t.b!.path);
      // A different note with its own id took this place. The old one is gone.
      const other = now !== undefined && idOf(t.b!.text) && idOf(now) && ids[side].has(idOf(now)!) && idOf(now) !== idOf(t.b!.text);
      if (!other) t[side] = take(side, t.b!.path);
    }
  }
  tracks.push(...known);
  for (const path of remote.keys()) {
    if (used.r.has(path)) continue;
    const r = take("r", path)!;
    const id = idOf(r.text);
    const t: Track = { r };
    const mine = id && ids.r.has(id) ? ids.l.get(id) : undefined;
    const samePlace = [...local.keys()].find((p) => low(p) === low(path) && !used.l.has(p));
    if (mine && !used.l.has(mine)) t.l = take("l", mine);
    else if (samePlace && (sameButId(local.get(samePlace)!, r.text) || (!id && !idOf(local.get(samePlace)!)))) t.l = take("l", samePlace);
    tracks.push(t);
  }
  for (const path of local.keys()) if (!used.l.has(path)) tracks.push({ l: take("l", path)! });

  const wantHere: Notes = new Map();
  const wantThere: Notes = new Map();
  const plan: Plan = { here: { write: new Map(), remove: [] }, there: { write: new Map(), remove: [] }, base: new Map(), conflicts: [], moved: [], gone: { here: [], there: [] } };
  const settled: { t: Track; path: string; text: string }[] = [];
  const taken = new Set<string>();

  for (const t of tracks) {
    const { b, l, r } = t;
    if (l && r) {
      // Never the same note before, and it only looks different by its id: use GitHub's, so every device agrees.
      if (!b && l.path === r.path && idOf(l.text) !== idOf(r.text) && sameButId(l.text, r.text)) {
        settled.push({ t, path: r.path, text: r.text });
        continue;
      }
      const path = !b || l.path === b.path ? r.path : r.path === b.path ? l.path : r.path;
      const { text, clashes } = mergeNote(b?.text ?? null, l.text, r.text);
      if (clashes.length) {
        plan.conflicts.push({ path: l.path, remotePath: r.path, base: b?.text ?? null, local: l.text, remote: r.text });
        wantHere.set(l.path, l.text);
        wantThere.set(r.path, r.text);
        taken.add(low(l.path)).add(low(r.path));
        if (b) plan.base.set(b.path, b.text);
      } else settled.push({ t, path, text });
    } else if (l && b) {
      if (l.text === b.text && l.path === b.path) plan.gone.here.push(l.path);
      else settled.push({ t, path: l.path, text: l.text });
    } else if (r && b) {
      if (r.text === b.text && r.path === b.path) plan.gone.there.push(r.path);
      else settled.push({ t, path: r.path, text: r.text });
    } else if (l) settled.push({ t, path: l.path, text: l.text });
    else if (r) settled.push({ t, path: r.path, text: r.text });
  }

  // Two different notes can't share a name. GitHub's keeps it, and the other gets a number.
  settled.sort((x, y) => Number(Boolean(y.t.r)) - Number(Boolean(x.t.r)));
  for (const s of settled) {
    const title = titleOf(s.path);
    for (let n = 2; taken.has(low(s.path)); n++) s.path = join(folderOf(s.path), `${title} (${n}).md`);
    taken.add(low(s.path));
  }

  // A link added on one device to a note that was renamed on the other still has to work.
  const titles = new Set(settled.map((s) => low(titleOf(s.path))));
  const renamed = new Map<string, string>();
  for (const { t, path } of settled) if (t.b && titleOf(t.b.path) !== titleOf(path) && !titles.has(low(titleOf(t.b.path)))) renamed.set(low(titleOf(t.b.path)), titleOf(path));
  for (const s of settled) {
    if (renamed.size && s.text.includes("[[")) s.text = rewriteLinks(s.text, (to) => renamed.get(low(to)));
    wantHere.set(s.path, s.text);
    wantThere.set(s.path, s.text);
    if (s.t.r) plan.base.set(s.t.r.path, s.t.r.text);
    if (s.t.l && s.t.l.path !== s.path) plan.moved.push([s.t.l.path, s.path]);
  }

  for (const [p, t] of wantHere) if (local.get(p) !== t) plan.here.write.set(p, t);
  for (const p of local.keys()) if (!wantHere.has(p)) plan.here.remove.push(p);
  for (const [p, t] of wantThere) if (remote.get(p) !== t) plan.there.write.set(p, t);
  for (const p of remote.keys()) if (!wantThere.has(p)) plan.there.remove.push(p);
  return plan;
}
