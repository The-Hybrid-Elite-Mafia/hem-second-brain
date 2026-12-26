import type { AnswerReport } from "../src/research/types";
import { clean, findQuote, kindOf, markFor, neverMaker, numbersFit, siteOf, type Source } from "./proof";

export interface RawPoint {
  text: string;
  step: boolean;
  source: number;
  quote: string;
  basis: string;
}

/** Keeps only what a page or his own note really says. */
export function finishAnswer(question: string, r: { makerPages: number[]; points: RawPoint[]; missing: string[] }, sources: Source[]): Omit<AnswerReport, "date" | "model" | "usd"> {
  const makers = new Set(sources.filter((s) => s.url && r.makerPages.includes(s.n) && !neverMaker(s.url)).map((s) => siteOf(s.url)));
  for (const s of sources) if (s.kind !== "note") s.kind = kindOf(s.url, makers);
  let dropped = 0;
  const points = r.points.flatMap((p) => {
    const text = clean(p.text);
    if (!text) return [];
    const proof = findQuote(sources, p.source, p.quote);
    const worked = p.basis === "worked out";
    // What Claude worked out itself can hold new numbers, so it's always marked as a guess.
    if (!proof || (!worked && !numbersFit(text, p.quote, question))) return dropped++, [];
    return [{ text, step: p.step, mark: worked ? ("guess" as const) : markFor(sources.find((s) => s.n === p.source)!, p.basis, p.quote), proof }];
  });
  const missing = r.missing.map((m) => clean(m, 300)).filter(Boolean);
  if (dropped) missing.push(`Proof for ${dropped} other ${dropped === 1 ? "thing" : "things"} Claude said. The pages don't say ${dropped === 1 ? "it, so it was" : "them, so they were"} left out.`);
  return { type: "question", title: clean(question, 200), points, missing, sources: sources.map(({ n, title, url, kind }) => ({ n, title, url, kind })) };
}
