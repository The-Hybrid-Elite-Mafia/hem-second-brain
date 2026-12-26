import type { Fix, FixProof, ProblemReport } from "../src/research/types";
import { Trouble } from "./trouble";
import { findQuote, kindOf, markFor, neverMaker, numbersFit, siteOf, type Source } from "./proof";
import { arr, clean, int, obj, oneOf, pages, RULES, type Steps, str, type Work } from "./work";

type W = Work<object>;

const PAGE_MAX = 14_000;
/** The words someone uses when it really worked for them. */
const WORKED = /\b(fix(?:ed|es)?|solv(?:ed|es)|resolved|work(?:ed|s|ing)|did the trick|gone|no (?:more|longer)|stopped|helped|cured|sorted|that was it)\b/i;
const DIDNT = /\b(did(?:n['’]t| not)|does(?:n['’]t| not)|has(?:n['’]t| not)|never|nothing|not|won['’]t|isn['’]t)\s+(?:\w+\s+){0,2}(?:fix|solv|resolv|work|help)/i;

/** Makes searches from what he typed, and reads the best pages. His rig and notes never go into a search. */
export async function gather({ ask, claude, web, sources }: W, system: string, question: (typed: string) => string) {
  const r = await claude.ask<{ queries: string[] }>({ system, question: question(JSON.stringify(ask.text)), schema: obj({ queries: arr(str) }), maxOut: 2000, effort: "low" });
  let queries = r.queries.map((q) => clean(q, 200)).filter(Boolean).slice(0, 3);
  if (!queries.length) queries = [clean(ask.text, 200)];
  const lists = await Promise.all(queries.map((q) => web.search(q, { max: 8 })));
  const urls: string[] = [];
  for (let i = 0; i < 8; i++) for (const l of lists) if (l[i] && !urls.includes(l[i]!.url) && urls.length < 12) urls.push(l[i]!.url);
  const all = lists.flat();
  const texts = await web.read(urls.filter((u) => kindOf(u, new Set()) !== "video"));
  urls.forEach((url, i) => {
    const hit = all.find((f) => f.url === url)!;
    const text = texts.get(url) ?? hit.content;
    if (text) sources.push({ n: i + 1, title: hit.title, url, kind: kindOf(url, new Set()), parts: [{ url, text: text.slice(0, PAGE_MAX) }] });
  });
  if (!sources.length) throw new Trouble("not-found", "The web search found no pages about this. Try other words, such as the exact error text.", 404);
}

interface RawFix {
  title: string;
  steps: string[];
  why: string;
  risk: Fix["risk"];
  backup: string;
  proofs: { source: number; quote: string; who: FixProof["who"] }[];
}

export const problemSteps: Steps = {
  search: {
    says: "Searching the web",
    async run(w: W) {
      await gather(w, "You turn a music producer's studio problem into web searches. Use the names and exact error words he gives. Don't add names he didn't type. Leave out anything personal, such as people's names, song names or folders.", (t) => `The problem: ${t}\nGive 3 different short searches that would find people who had the same problem and what fixed it. One should look for the maker's own help page.`);
      return { step: "answer" };
    },
  },
  answer: {
    says: "Reading the pages and checking each fix",
    async run({ ask, claude, sources }: W) {
      const r = await claude.ask<{ makerPages: number[]; causes: { text: string; source: number; quote: string }[]; fixes: RawFix[]; missing: string[] }>({
        system: `${RULES}\nNever tell him to turn off virus protection, pay for anything, use cracked software, or run a program from an unknown site.`,
        shared: pages(sources),
        question: `The producer's problem: ${JSON.stringify(ask.text)}
${ask.rig ? `\nHis setup, from his own note:\n${ask.rig}\n` : ""}${ask.notes?.length ? `\nHis own notes that may matter:\n${ask.notes.map((n) => `- ${n.title}: ${n.text}`).join("\n")}\n` : ""}
Find fixes on the pages for this problem.
- "causes": likely causes the pages give.
- "fixes": each fix as steps he can follow, in plain words, using the button and menu names from the page. Leave out fixes for a different problem${ask.rig ? " or ones that can't apply to his setup" : ""}.
- "why": one sentence on why it may help. "risk": "safe" if it's easy to undo, "careful" if it changes settings or files, "risky" if it could lose work or needs a reinstall. "backup": what to save first, or "".
- "proofs": who says so. "worked" only when that person says it fixed it for them, with a quote that says that. "maker" for the maker's own help page. "says" for advice with no proof it worked. Give every person you can find.
- "makerPages": numbers of pages on the own website of the company that makes the product in question.
- "missing": what the pages don't answer, in short plain sentences.
If no page has a fix for this problem, give an empty list. That is better than a weak guess.`,
        schema: obj({
          makerPages: arr(int),
          causes: arr(obj({ text: str, source: int, quote: str })),
          fixes: arr(obj({ title: str, steps: arr(str), why: str, risk: oneOf("safe", "careful", "risky"), backup: str, proofs: arr(obj({ source: int, quote: str, who: oneOf("maker", "worked", "says") })) })),
          missing: arr(str),
        }),
        maxOut: 20_000,
      });
      return { report: finishProblem(ask.text, r, sources) };
    },
  },
};

export function finishProblem(problem: string, r: { makerPages: number[]; causes: { text: string; source: number; quote: string }[]; fixes: RawFix[]; missing: string[] }, sources: Source[]): Omit<ProblemReport, "date" | "model" | "usd"> {
  const makers = new Set(sources.filter((s) => r.makerPages.includes(s.n) && !neverMaker(s.url)).map((s) => siteOf(s.url)));
  for (const s of sources) s.kind = kindOf(s.url, makers);
  let dropped = 0;
  const causes = r.causes.flatMap((c) => {
    const proof = findQuote(sources, c.source, c.quote);
    if (!proof || !numbersFit(c.text, c.quote, problem)) return dropped++, [];
    return [{ text: clean(c.text), mark: markFor(sources.find((s) => s.n === c.source)!, "stated", c.quote), proof }];
  });
  const fixes = r.fixes.flatMap((f): Fix[] => {
    const proofs = f.proofs.flatMap((p): FixProof[] => {
      const proof = findQuote(sources, p.source, p.quote);
      if (!proof) return [];
      const maker = sources.find((s) => s.n === p.source)!.kind === "maker";
      const worked = p.who === "worked" && WORKED.test(p.quote) && !DIDNT.test(p.quote);
      return [{ ...proof, who: worked ? "worked" : maker ? "maker" : "says" }];
    });
    const own = proofs.filter((p, i) => proofs.findIndex((q) => q.quote === p.quote) === i);
    const steps = f.steps.map((s) => clean(s, 400)).filter(Boolean);
    if (!own.length || !steps.length) return dropped++, [];
    return [{ title: clean(f.title, 120), steps, why: clean(f.why, 300), risk: f.risk, backup: clean(f.backup, 200), proofs: own }];
  });
  const rank = (f: Fix) => (f.proofs.some((p) => p.who === "worked") ? 0 : f.proofs.some((p) => p.who === "maker") ? 1 : 2) * 10 + ["safe", "careful", "risky"].indexOf(f.risk);
  fixes.sort((a, b) => rank(a) - rank(b));
  const missing = r.missing.map((m) => clean(m, 300)).filter(Boolean);
  if (dropped) missing.push(`Proof for ${dropped} other ${dropped === 1 ? "idea" : "ideas"} from Claude. The pages don't say ${dropped === 1 ? "it" : "them"}, so ${dropped === 1 ? "it was" : "they were"} left out.`);
  return { type: "problem", title: clean(problem, 200), causes, fixes, missing, sources: sources.map(({ n, title, url, kind }) => ({ n, title, url, kind })) };
}
