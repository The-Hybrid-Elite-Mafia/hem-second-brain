import { AI, SEARCH } from "./settings";
import { Trouble } from "./trouble";

/** The little of Cloudflare's database this needs. */
export interface Sql {
  exec<T extends Record<string, string | number | null>>(query: string, ...values: (string | number)[]): { one(): T; toArray(): T[] };
}
export interface Tokens {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}
export const costOf = (u: Tokens) =>
  (u.input_tokens * AI.price.in + (u.cache_creation_input_tokens ?? 0) * AI.price.cacheWrite + (u.cache_read_input_tokens ?? 0) * AI.price.cacheRead + u.output_tokens * AI.price.out) / 1e6;
/** The most a call can cost. Two bytes a token is far more tokens than text really has, so this is always too high. */
export const mostFor = (bytes: number, maxOut: number) => ((bytes / 2 + 2000) * AI.price.cacheWrite + maxOut * AI.price.out) / 1e6;

const dollars = (n: number) => `$${n.toFixed(2)}`;
export const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);
export const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
export function resetDate(t: number) {
  const d = new Date(t);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}

/**
 * Every dollar and search credit. The most a call could cost is set aside before it goes out, and swapped for
 * the real cost after. If the real cost never comes back, the amount set aside stays counted.
 * Nothing here waits, so two calls at the same moment can't both slip under the cap.
 */
export class Money {
  constructor(private sql: Sql, private now: () => number = Date.now) {
    sql.exec(`CREATE TABLE IF NOT EXISTS spend (id INTEGER PRIMARY KEY, job TEXT NOT NULL, at INTEGER NOT NULL, usd REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS spend_at ON spend (at);
      CREATE TABLE IF NOT EXISTS credits (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, n INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS choice (name TEXT PRIMARY KEY, value REAL NOT NULL);`);
  }
  private sum(what: "usd" | "n", table: "spend" | "credits", from: string) {
    return this.sql.exec<{ s: number }>(`SELECT coalesce(sum(${what}), 0) AS s FROM ${table} WHERE at >= ?`, Date.parse(from)).one().s;
  }
  private monthStart = () => `${monthOf(this.now())}-01T00:00:00Z`;
  private dayStart = () => `${dayOf(this.now())}T00:00:00Z`;
  used() {
    return { month: this.sum("usd", "spend", this.monthStart()), day: this.sum("usd", "spend", this.dayStart()), credits: this.sum("n", "credits", this.monthStart()), creditsToday: this.sum("n", "credits", this.dayStart()) };
  }
  private choice = (name: string) => this.sql.exec<{ value: number }>("SELECT value FROM choice WHERE name = ?", name).toArray()[0]?.value;
  private choose(name: string, n: number, from: readonly number[]) {
    if (!from.includes(n)) throw new Trouble("bad-request", "That isn't one of the choices.", 400);
    this.sql.exec("INSERT OR REPLACE INTO choice VALUES (?, ?)", name, n);
  }
  dayCap = () => this.choice("dayCap") ?? AI.dayCap;
  setDayCap = (n: number) => this.choose("dayCap", n, AI.dayChoices);
  monthCap = () => this.choice("monthCap") ?? AI.monthCap;
  setMonthCap = (n: number) => this.choose("monthCap", n, AI.monthChoices);
  ofJob(job: string) {
    return this.sql.exec<{ s: number }>("SELECT coalesce(sum(usd), 0) AS s FROM spend WHERE job = ?", job).one().s;
  }

  /** Stops with a plain message when this much isn't left. */
  room(usd: number) {
    const u = this.used();
    if (u.month + usd > this.monthCap()) throw new Trouble("cap", `This app has used ${dollars(u.month)} of its ${dollars(this.monthCap())} for the month, and this could go past it. It resets on ${resetDate(this.now())}. You can change the monthly stop in Settings.`, 402);
    if (u.day + usd > this.dayCap()) throw new Trouble("day-cap", `This app has used ${dollars(u.day)} today, and this could go past the daily stop of ${dollars(this.dayCap())}. It resets at midnight UTC. You can raise the daily stop in Settings.`, 402);
  }
  hold(job: string, usd: number) {
    this.room(usd);
    if (this.ofJob(job) + usd > AI.jobCap) throw new Trouble("job-cap", `This one job could go past ${dollars(AI.jobCap)}, so it stopped there.`, 402);
    return this.sql.exec<{ id: number }>("INSERT INTO spend (job, at, usd) VALUES (?, ?, ?) RETURNING id", job, this.now(), usd).one().id;
  }
  settle(id: number, usd: number) {
    this.sql.exec("UPDATE spend SET usd = ? WHERE id = ?", usd, id);
  }

  holdCredits(n: number) {
    const u = this.used();
    if (u.credits + n > SEARCH.monthCap) throw new Trouble("searches", `This month's ${SEARCH.monthCap} free web searches are used up. They come back on ${resetDate(this.now())}.`, 402);
    if (u.creditsToday + n > SEARCH.dayCap) throw new Trouble("searches", `Today's stop of ${SEARCH.dayCap} search credits is reached. It resets at midnight UTC.`, 402);
    return this.sql.exec<{ id: number }>("INSERT INTO credits (at, n) VALUES (?, ?) RETURNING id", this.now(), n).one().id;
  }
  settleCredits(id: number, n: number) {
    this.sql.exec("UPDATE credits SET n = ? WHERE id = ?", n, id);
  }
}
