import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Wrong tries before a wait, for one address and for everybody together. */
export const LIMITS = { one: 5, oneWindow: 15 * MINUTE, all: 50, allWindow: 60 * MINUTE };
const LASTS = 400 * DAY;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

/** Remembers logins and counts wrong guesses. There is only one of these, so two guesses can't slip past the count together. */
export class Gate extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS logins (hash TEXT PRIMARY KEY, key TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS wrong (who TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);`);
  }

  /** `key` is a fingerprint of the access key in use, so changing the key ends every login. */
  async login(who: string, right: boolean, key: string): Promise<{ token: string } | { left: number } | { waitMs: number }> {
    const now = Date.now();
    this.sql.exec("DELETE FROM wrong WHERE at < ?", now - LIMITS.allWindow);
    const waits = [
      this.wait("SELECT at FROM wrong WHERE who = ? AND at > ? ORDER BY at DESC LIMIT 1 OFFSET ?", LIMITS.oneWindow, now, who, now - LIMITS.oneWindow, LIMITS.one - 1),
      this.wait("SELECT at FROM wrong WHERE at > ? ORDER BY at DESC LIMIT 1 OFFSET ?", LIMITS.allWindow, now, now - LIMITS.allWindow, LIMITS.all - 1),
    ];
    const waitMs = Math.max(...waits);
    // Even the right key has to wait, or a guesser would learn that it was right.
    if (waitMs > 0) return { waitMs };
    if (!right) {
      this.sql.exec("INSERT INTO wrong VALUES (?, ?)", who, now);
      const n = this.sql.exec<{ n: number }>("SELECT count(*) AS n FROM wrong WHERE who = ? AND at > ?", who, now - LIMITS.oneWindow).one().n;
      return { left: Math.max(0, LIMITS.one - n) };
    }
    this.sql.exec("DELETE FROM wrong WHERE who = ?", who);
    this.sql.exec("DELETE FROM logins WHERE key <> ? OR created < ?", key, now - LASTS);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
    this.sql.exec("INSERT INTO logins VALUES (?, ?, ?)", await sha256(token), key, now);
    return { token };
  }
  private wait(query: string, window: number, now: number, ...args: (string | number)[]) {
    const row = this.sql.exec<{ at: number }>(query, ...args).toArray()[0];
    return row ? row.at + window - now : 0;
  }

  async check(token: string, key: string) {
    const row = this.sql.exec<{ created: number }>("SELECT created FROM logins WHERE hash = ? AND key = ?", await sha256(token), key).toArray()[0];
    return Boolean(row && row.created > Date.now() - LASTS);
  }
  async logout(token: string) {
    this.sql.exec("DELETE FROM logins WHERE hash = ?", await sha256(token));
  }
  async logoutAll() {
    this.sql.exec("DELETE FROM logins");
  }

  async remember(name: string, value: string) {
    this.sql.exec("INSERT OR REPLACE INTO facts VALUES (?, ?, ?)", name, value, Date.now());
  }
  async recall(name: string, maxAge: number) {
    return this.sql.exec<{ value: string }>("SELECT value FROM facts WHERE name = ? AND at > ?", name, Date.now() - maxAge).toArray()[0]?.value ?? null;
  }
}
