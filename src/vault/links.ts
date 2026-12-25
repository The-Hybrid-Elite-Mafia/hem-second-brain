import { type Entry } from "./entry";
import { linkTarget } from "./note";
import { maskCode } from "./scan";

export interface Mention {
  entry: Entry;
  /** The line it's on, and where that line starts in the text under the properties. -1 when it is in the properties. */
  line: string;
  pos: number;
  /** Where the words are in the whole file. Only for words that aren't a link yet. */
  at?: { from: number; to: number };
}

/** Every [[link]] in a file, with where it is. Links in code don't count. */
export function linksIn(text: string) {
  if (!text.includes("[[")) return [];
  return [...maskCode(text).matchAll(/(!?)\[\[([^[\]\n]+)\]\]/g)].map((m) => ({ to: linkTarget(m[2]!).note, pos: m.index, embed: m[1] === "!" }));
}

export function lineAt(text: string, pos: number) {
  const from = text.lastIndexOf("\n", pos - 1) + 1;
  const end = text.indexOf("\n", pos);
  return { from, text: text.slice(from, end < 0 ? text.length : end).trim() };
}

/** Places in the text that name this note without linking to it. Two-letter names would match everywhere, so they're left out. */
export function unlinked(target: Entry, all: Iterable<Entry>): Mention[] {
  const names = [target.title, ...target.aliases].map((n) => n.trim()).filter((n) => n.length > 2);
  if (!names.length) return [];
  const esc = names.sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const find = new RegExp(`(?<![\\p{L}\\p{N}_#/])(?:${esc.join("|")})(?![\\p{L}\\p{N}_])`, "giu");
  const quick = names.map((n) => n.toLowerCase());
  const out: Mention[] = [];
  for (const e of all) {
    if (e === target || e.isTemplate || !quick.some((n) => e.lower.includes(n))) continue;
    // Links, web addresses and code are blanked out, so nothing gets linked inside them.
    const body = maskCode(e.body)
      .replace(/!?\[\[[^[\]\n]*\]\]|\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/\S+/g, (s) => " ".repeat(s.length));
    for (const m of body.matchAll(find)) {
      const l = lineAt(e.body, m.index);
      const from = e.head.length + m.index;
      out.push({ entry: e, line: l.text, pos: l.from, at: { from, to: from + m[0].length } });
    }
  }
  return out;
}

export interface GraphNode {
  id: string;
  title: string;
  /** Not there when the note is only linked to and doesn't exist yet. */
  entry?: Entry;
  links: number;
}
export interface Graph {
  nodes: GraphNode[];
  edges: [from: string, to: string][];
}

/** Keeps only what is within `steps` links of one note. */
export function near(g: Graph, id: string, steps: number): Graph {
  const next = new Map<string, string[]>();
  const add = (a: string, b: string) => (next.get(a) ?? next.set(a, []).get(a)!).push(b);
  for (const [a, b] of g.edges) (add(a, b), add(b, a));
  const seen = new Set([id]);
  let ring = [id];
  for (let i = 0; i < steps; i++) {
    ring = ring.flatMap((x) => next.get(x) ?? []).filter((x) => !seen.has(x) && seen.add(x));
  }
  return { nodes: g.nodes.filter((n) => seen.has(n.id)), edges: g.edges.filter(([a, b]) => seen.has(a) && seen.has(b)) };
}
