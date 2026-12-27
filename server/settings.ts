// Everything about models, prices and limits is in this one file. No other file names a model.
export const AI = {
  model: "claude-sonnet-5-6",
  name: "Claude Sonnet 5.6",
  effort: "medium",
  /** Dollars per million tokens, from Anthropic's price page on 26 December 2026. */
  price: { in: 2, cacheWrite: 2.5, cacheRead: 0.1, out: 10 },
  /** Dollars. Steven set these, and picks others in Settings. Only the listed choices are ever accepted. */
  monthCap: 50,
  monthChoices: [25, 50, 75],
  dayCap: 5,
  dayChoices: [5, 10, 25],
  /** No single job may go past this. */
  jobCap: 2,
  /** A job only starts when at least this much is left. */
  toStart: { plugin: 1, problem: 0.4, question: 0.3, sheet: 0.8, clone: 0.8 },
  /** Shown until real jobs replace it. Worked out from typical sizes, not measured. */
  guess: { plugin: "$0.30 to $1", problem: "$0.10 to $0.30", question: "$0.05 to $0.30", sheet: "$0.30 to $0.80", clone: "$0.20 to $0.80" },
} as const;

/** Tavily's free plan. */
export const SEARCH = { monthCap: 1000, dayCap: 100 } as const;
