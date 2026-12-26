import { finishAnswer, type RawPoint } from "./answer";
import { gather } from "./problem";
import type { Source } from "./proof";
import { arr, int, obj, oneOf, pages, RULES, type Steps, str, type Work } from "./work";

/** An everyday question gets a straight answer, not a list of fixes. */
export const questionSteps: Steps = {
  search: {
    says: "Searching the web",
    async run(w: Work<object>) {
      await gather(w, "You turn a music producer's question into web searches. Use the names he gives. Don't add names he didn't type. Leave out anything personal, such as people's names, song names or folders.", (t) => `The question: ${t}\nGive 1 to 3 different short searches that would find the answer. One is enough for a simple question. When it's about one product, one should look for the maker's own page.`);
      return { step: "answer" };
    },
  },
  answer: {
    says: "Reading the pages and writing the answer",
    async run({ ask, claude, sources }: Work<object>) {
      // His own notes are sources too, so the answer can say when something comes from him.
      let n = sources.length ? Math.max(...sources.map((s) => s.n)) : 0;
      const own = [...(ask.rig ? [{ title: "My Rig", text: ask.rig }] : []), ...(ask.notes ?? [])];
      const all: Source[] = [...sources, ...own.map((o): Source => ({ n: ++n, title: o.title, url: "", kind: "note", parts: [{ url: "", text: o.text }] }))];
      const r = await claude.ask<{ makerPages: number[]; points: RawPoint[]; missing: string[] }>({
        system: `${RULES}\nPages with kind "note" are his own notes. Never tell him to turn off virus protection, pay for anything, use cracked software, or run a program from an unknown site.`,
        shared: pages(all),
        question: `His question: ${JSON.stringify(ask.text)}

Answer it the way a studio friend would: straight, short, and only what he asked. It's a question, not a fault to repair, so don't list fixes.
- "points": the answer in pieces, in the order he should read them. The first one is the short answer, in one or two sentences. After that, only what he needs to understand or use it. A simple question needs 1 to 3 pieces, a big one no more than 10. Never say the same thing twice.
- "step": true when the piece is a thing to do, in order. Otherwise false.
- "quote": the words that back it up. "basis" is "stated" when the page says it, "measured" when that person measured it, "opinion" for taste, and "worked out" when you did the math or put it together from what the quote says.
- When pages disagree, say so and give both.
- "makerPages": numbers of pages on the own website of the company that makes the product in question.
- "missing": the parts of his question the pages don't answer, in short plain sentences. If they answer none of it, give no points.`,
        schema: obj({ makerPages: arr(int), points: arr(obj({ text: str, step: { type: "boolean" }, source: int, quote: str, basis: oneOf("stated", "measured", "opinion", "worked out") })), missing: arr(str) }),
        maxOut: 12_000,
      });
      return { report: finishAnswer(ask.text, r, all) };
    },
  },
};
