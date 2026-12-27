// The checks on what Claude says about an app, a website or a game. Nothing here talks to the internet.
import type { CloneReport, Feature } from "../src/research/types";
import { clean, findQuote, markFor, numbersFit, type Source } from "./proof";

export interface RawFeature {
  area: string;
  name: string;
  what: string;
  source: number;
  quote: string;
}
export interface RawPlan {
  names: string[];
  screens: { name: string; shows: string; features: number[] }[];
  data: string[];
  tools: { part: string; use: string; why: string }[];
  steps: { title: string; build: string; test: string; features: number[] }[];
  unknown: { what: string; check: string }[];
}
type Plan = Pick<CloneReport, "names" | "screens" | "data" | "tools" | "steps" | "unknown">;

const same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Adds the features whose words really are on a page. Returns how many were thrown out. */
export function addFeatures(have: Feature[], raw: RawFeature[], sources: Source[], names: string): number {
  let dropped = 0;
  for (const f of raw) {
    const [name, what] = [clean(f.name, 80), clean(f.what, 500)];
    if (!name || !what || have.some((h) => same(h.name, name))) continue;
    const proof = findQuote(sources, f.source, f.quote);
    if (!proof || !numbersFit(`${name} ${what}`, f.quote, names)) {
      dropped++;
      continue;
    }
    have.push({ area: clean(f.area, 60), name, what, mark: markFor(sources.find((s) => s.n === f.source)!, "stated", f.quote), proof });
  }
  return dropped;
}

/** Takes the other company's names out of plan text. Only the exact spelling, so everyday words stay. */
export function ownWords(theirs: string[]) {
  const list = theirs.filter((t) => t.length > 1).sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = list.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join("|")})(?![\\p{L}\\p{N}])`, "gu") : undefined;
  return (s: string, max = 600) => clean(re ? clean(s, max).replace(re, "the original") : s, max);
}

/** Tidies a plan and says which features have no build step yet. Features are numbered from 1 for Claude and from 0 here. */
export function tidyPlan(r: RawPlan, count: number, title: string, maker: string): { plan: Plan; left: number[] } {
  const say = ownWords([title, maker]);
  const real = (l: number[]) => [...new Set(l.map((n) => n - 1).filter((n) => n >= 0 && n < count))];
  const plan: Plan = {
    names: r.names.map((n) => clean(n, 40)).filter((n) => n && ![title, maker].some((t) => t && n.toLowerCase().includes(t.toLowerCase()))).slice(0, 5),
    screens: r.screens.map((s) => ({ name: say(s.name, 80), shows: say(s.shows), features: real(s.features) })).filter((s) => s.name),
    data: r.data.map((d) => say(d, 300)).filter(Boolean),
    // The tools are other people's products, so their names stay.
    tools: r.tools.map((t) => ({ part: clean(t.part, 80), use: clean(t.use, 160), why: clean(t.why, 300) })).filter((t) => t.part && t.use),
    steps: r.steps.map((s) => ({ title: say(s.title, 100), build: say(s.build, 1200), test: say(s.test), features: real(s.features) })).filter((s) => s.title && s.build),
    unknown: r.unknown.map((u) => ({ what: say(u.what), check: say(u.check) })).filter((u) => u.what),
  };
  const done = new Set(plan.steps.flatMap((s) => s.features));
  return { plan, left: Array.from({ length: count }, (_, i) => i).filter((i) => !done.has(i)) };
}
