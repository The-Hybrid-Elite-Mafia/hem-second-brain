import { DurableObject } from "cloudflare:workers";
import type { Ask, JobView, Report, Usage } from "../src/research/types";
import { problemsOf } from "../src/research/check";
import { gapsIn } from "../src/research/gaps";
import { CLONE_KINDS, type CloneKind, type PluginReport } from "../src/research/types";
import { Claude } from "./claude";
import { cloneSteps } from "./clone";
import { Trouble } from "./trouble";
import type { Env } from "./index";
import { dayOf, Money, resetDate } from "./money";
import { type Data as PluginData, type Module, moduleJob, pluginSteps } from "./plugin";
import { problemSteps } from "./problem";
import type { Source } from "./proof";
import { questionSteps } from "./question";
import { AI, SEARCH } from "./settings";
import { sheetSteps } from "./sheet";
import { Web } from "./web";
import type { Steps, Work } from "./work";

const JOBS: Record<Ask["type"], { first: string; steps: Steps }> = { plugin: { first: "find", steps: pluginSteps }, problem: { first: "search", steps: problemSteps }, question: { first: "search", steps: questionSteps }, sheet: { first: "plan", steps: sheetSteps }, clone: { first: "find", steps: cloneSteps } };
/** Worth another go by itself. */
const PASSING = new Set(["claude-busy", "search-down"]);

type Row = { id: string; type: Ask["type"]; ask: string; state: JobView["state"]; step: string; tries: number; created: number; data: string; sources: string; message: string | null; options: string | null; report: string | null; cost: number };

/**
 * Does the research, one job at a time, in small steps that are saved as they finish.
 * It runs on its own clock, so a locked phone or a closed app doesn't stop it.
 */
export class Desk extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private money = new Money(this.sql);
  private running?: { id: string; stop: AbortController };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, ask TEXT NOT NULL, state TEXT NOT NULL, step TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}', sources TEXT NOT NULL DEFAULT '[]', message TEXT, options TEXT, report TEXT, cost REAL NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS saved (id TEXT PRIMARY KEY)`);
  }
  private job = (id: unknown) => this.sql.exec<Row>("SELECT * FROM jobs WHERE id = ?", String(id)).toArray()[0];

  /** Errors go back as plain data, because an error loses its code on the way between the two parts of the server. */
  async call(route: string, body: Record<string, unknown>): Promise<{ status: number; json: string }> {
    try {
      return { status: 200, json: JSON.stringify((await this.route(route, body)) ?? { ok: true }) };
    } catch (e) {
      if (e instanceof Trouble) return { status: e.status, json: JSON.stringify({ error: e.code, message: e.message }) };
      throw e;
    }
  }
  private async route(route: string, b: Record<string, unknown>): Promise<unknown> {
    switch (route) {
      case "usage":
        return this.usage();
      case "jobs":
        return this.sql.exec<Row>("SELECT id, type, ask, state, step, created, message, options, '' AS report, cost FROM jobs ORDER BY created DESC LIMIT 200").toArray().map((r) => this.view(r));
      case "job": {
        const r = this.job(b.id);
        if (!r) throw new Trouble("not-found", "That research isn't here any more.", 404);
        return this.view(r);
      }
      case "monthcap":
        this.money.setMonthCap(Number(b.usd));
        return this.usage();
      case "daycap":
        this.money.setDayCap(Number(b.usd));
        return this.usage();
      case "start":
        return { id: await this.start(readAsk(b)) };
      case "pick": {
        const r = this.job(b.id);
        const o = r?.state === "pick" ? (JSON.parse(r.options ?? "[]") as { name: string; maker: string }[])[Number(b.n)] : undefined;
        if (!o) throw new Trouble("bad-request", "That choice isn't here any more.", 409);
        this.money.room(AI.toStart[r!.type]);
        const ask: Ask = { ...(JSON.parse(r!.ask) as Ask), text: o.name, maker: o.maker };
        this.sql.exec("UPDATE jobs SET ask = ?, state = 'waiting', step = 'find', tries = 0, options = NULL WHERE id = ?", JSON.stringify(ask), r!.id);
        return this.wake();
      }
      case "modules": {
        const r = this.job(b.id);
        const all = r?.state === "modules" ? (JSON.parse(r.options ?? "[]") as Module[]) : [];
        const picked = [...new Set(Array.isArray(b.n) ? b.n.map(Number) : [])].map((n) => all[n]).filter((m) => m !== undefined);
        if (!picked.length) throw new Trouble("bad-request", "Tick at least one module first.", 400);
        const had = this.children(r!.id);
        this.money.room(AI.toStart.plugin);
        const data = JSON.parse(r!.data) as PluginData;
        const sources = JSON.parse(r!.sources) as Source[];
        const clone = this.isClone(r!);
        const ids: string[] = [];
        for (const m of picked) {
          // Tapping twice, or ticking one again, doesn't pay twice.
          const old = had.get(m.name);
          if (old) {
            ids.push(old);
            continue;
          }
          const text = m.parts.length ? `${data.name} ${m.name}` : m.name;
          const id = this.add({ type: "plugin", text, maker: data.maker, from: r!.id, module: m.name, ...(clone && { clone }) }, m.parts.length ? { step: "around", ...moduleJob(data, sources, m) } : undefined);
          ids.push(id);
        }
        await this.wake();
        return { ids };
      }
      case "again": {
        const r = this.job(b.id);
        if (!r || !["failed", "stopped"].includes(r.state)) throw new Trouble("bad-request", "That research isn't stopped.", 409);
        this.money.room(AI.toStart[r.type]);
        // Finished steps are kept, so they aren't paid for twice.
        this.sql.exec("UPDATE jobs SET state = 'waiting', tries = 0, message = NULL WHERE id = ?", r.id);
        return this.wake();
      }
      case "saved": {
        // Only the first device that asks gets to save it, so the phone and the PC don't both make a note.
        const id = String(b.id);
        if (!this.job(id)) throw new Trouble("not-found", "That research isn't here any more.", 404);
        const had = this.isSaved(id);
        this.sql.exec(b.on === false ? "DELETE FROM saved WHERE id = ?" : "INSERT OR IGNORE INTO saved VALUES (?)", id);
        return { yours: !had };
      }
      case "stop":
        this.sql.exec("UPDATE jobs SET state = 'stopped', message = 'You stopped this.' WHERE id = ? AND state IN ('waiting', 'working', 'pick')", String(b.id));
        if (this.running?.id === b.id) this.running?.stop.abort();
        return;
      case "remove":
        if (this.running?.id === b.id) this.running?.stop.abort();
        // The money it cost stays counted.
        this.sql.exec("DELETE FROM jobs WHERE id = ?", String(b.id));
        this.sql.exec("DELETE FROM saved WHERE id = ?", String(b.id));
        return;
    }
    throw new Trouble("not-found", "There is nothing here.", 404);
  }

  private async start(ask: Ask) {
    if (ask.type === "sheet" && this.job(ask.from)?.state !== "done") throw new Trouble("not-found", "The plugin report for this build sheet isn't here any more. Research the plugin again first.", 404);
    // A double tap doesn't pay twice.
    const same = this.sql.exec<Row>("SELECT * FROM jobs WHERE state IN ('waiting', 'working')").toArray().find((r) => r.type === ask.type && JSON.parse(r.ask).text === ask.text && JSON.parse(r.ask).from === ask.from && JSON.parse(r.ask).kind === ask.kind);
    if (same && ask.clone) this.markClone(same);
    if (same) return same.id;
    const known = ask.clone && ask.type === "plugin" ? this.known(ask.text) : undefined;
    if (known) return this.cloneKnown(known);
    this.money.room(AI.toStart[ask.type]);
    const id = this.add(ask);
    await this.wake();
    return id;
  }
  private add(ask: Ask, ready?: { step: string; data: object; sources: Source[] }) {
    const id = crypto.randomUUID();
    this.sql.exec("INSERT INTO jobs (id, type, ask, state, step, created, data, sources) VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?)", id, ask.type, JSON.stringify(ask), ready?.step ?? JOBS[ask.type].first, Date.now(), JSON.stringify(ready?.data ?? {}), JSON.stringify(ready?.sources ?? []));
    return id;
  }
  private isClone = (r: Row) => Boolean((JSON.parse(r.ask) as Ask).clone);
  private isSaved = (id: string) => this.sql.exec("SELECT id FROM saved WHERE id = ?", id).toArray().length > 0;
  private markClone = (r: Row) => void this.sql.exec("UPDATE jobs SET ask = ? WHERE id = ?", JSON.stringify({ ...(JSON.parse(r.ask) as Ask), clone: true }), r.id);
  /** A plugin he already has a report on isn't paid for again. */
  private known(text: string) {
    const want = text.toLowerCase().replace(/\s+/g, " ");
    return this.sql.exec<Row>("SELECT * FROM jobs WHERE type = 'plugin' AND state IN ('done', 'modules') ORDER BY created DESC").toArray().find((r) => {
      const ask = JSON.parse(r.ask) as Ask;
      const p = JSON.parse(r.report || "null") as PluginReport | null;
      return [ask.text, `${ask.maker} ${ask.text}`, p?.title, `${p?.maker} ${p?.title}`].some((n) => n?.toLowerCase() === want);
    });
  }
  private fit = new Map<string, boolean>();
  /** Whether a finished sheet passes the check. A finished report never changes, so it's worked out once. */
  private ready(id: string) {
    if (!this.fit.has(id)) this.fit.set(id, !problemsOf(JSON.parse(this.job(id)!.report!) as Report).length);
    return this.fit.get(id)!;
  }
  /** The sheet that counts for a study: one being made now, else the newest that passes the check, else the newest. */
  private sheetOf(id: string) {
    const all = this.sql.exec<Row>("SELECT * FROM jobs WHERE type = 'sheet' AND state IN ('waiting', 'working', 'done') ORDER BY created DESC").toArray().filter((r) => (JSON.parse(r.ask) as Ask).from === id);
    return all.find((r) => r.state !== "done") ?? all.find((r) => this.ready(r.id)) ?? all[0];
  }
  private async cloneKnown(r: Row) {
    const sheet = this.sheetOf(r.id) ?? this.sheetNext(r);
    this.markClone(r);
    // A sheet that fails the check is never handed over as finished. The study's page says so and offers a new one.
    if (!sheet || (sheet.state === "done" && !this.ready(sheet.id))) return r.id;
    this.markClone(sheet);
    await this.wake();
    return sheet.id;
  }
  /** Lines up the build sheet for a finished study. A report with big gaps waits for him to decide, because the sheet costs money. */
  private sheetNext(r: Row): Row | undefined {
    const p = JSON.parse(r.report || "null") as PluginReport | null;
    if (!p?.controls.length || gapsIn(p).thin) return;
    this.money.room(AI.toStart.sheet);
    return this.job(this.add({ type: "sheet", text: p.title, from: r.id, clone: true }));
  }
  /** The modules of a bundle that already have a job. */
  private children = (id: string) =>
    new Map(this.sql.exec<Row>("SELECT id, ask FROM jobs WHERE type = 'plugin' ORDER BY created").toArray().flatMap((r) => {
      const ask = JSON.parse(r.ask) as Ask;
      return ask.from === id && ask.module ? [[ask.module, r.id] as const] : [];
    }));
  private wake = (inMs = 0) => this.ctx.storage.setAlarm(Date.now() + inMs);

  async alarm() {
    const row = this.sql.exec<Row>("SELECT * FROM jobs WHERE state IN ('working', 'waiting') ORDER BY state DESC, created LIMIT 1").toArray()[0];
    if (!row) return;
    const { id } = row;
    // Counted before the work, so a step that crashes the server still counts as tried.
    const tries = row.tries + 1;
    this.sql.exec("UPDATE jobs SET state = 'working', tries = ? WHERE id = ?", tries, id);
    const end = (state: JobView["state"], message: string | null) => {
      this.sql.exec("UPDATE jobs SET state = ?, message = ?, cost = ? WHERE id = ? AND state = 'working'", state, message, this.money.ofJob(id), id);
      // Finished: his rig, his notes and the pages it read aren't needed here any more.
      const { rig: _rig, notes: _notes, ...ask } = JSON.parse(row.ask) as Ask;
      this.sql.exec("UPDATE jobs SET data = '{}', sources = '[]', ask = ? WHERE id = ? AND state IN ('done', 'pick')", JSON.stringify(ask), id);
    };
    const step = JOBS[row.type].steps[row.step];
    if (!step || tries > 4) {
      end("failed", `This step kept crashing: ${step?.says ?? row.step}. That's a fault in the app, so tell Claude Code.`);
      return this.wake();
    }
    const stop = new AbortController();
    this.running = { id, stop };
    try {
      if (!this.env.ANTHROPIC_API_KEY || !this.env.TAVILY_API_KEY) throw new Trouble("not-ready", "Research needs its two keys in Cloudflare first.", 503);
      const claude = new Claude(this.env, this.money, id, stop.signal);
      const work: Work<Record<string, unknown>> = {
        ask: JSON.parse(row.ask) as Ask, data: JSON.parse(row.data), sources: JSON.parse(row.sources) as Source[], tries, claude,
        web: new Web(this.env, this.money, stop.signal),
        load: (from) => JSON.parse(this.job(from)?.report || "null") as Report | undefined,
      };
      const next = await step.run(work);
      if ("step" in next) {
        // The model that answered is kept with the job, because the last step may be one that doesn't ask it.
        this.sql.exec("UPDATE jobs SET step = ?, tries = 0, data = ?, sources = ?, cost = ? WHERE id = ? AND state = 'working'", next.step, JSON.stringify({ ...work.data, model: claude.answered ?? work.data.model }), JSON.stringify(work.sources), this.money.ofJob(id), id);
      } else if ("modules" in next) {
        // The manual stays with the job, so more modules can be ticked later without reading it again.
        this.sql.exec("UPDATE jobs SET options = ?, data = ?, sources = ? WHERE id = ? AND state = 'working'", JSON.stringify(next.modules), JSON.stringify(work.data), JSON.stringify(work.sources), id);
        end("modules", null);
      } else if ("options" in next) {
        this.sql.exec("UPDATE jobs SET options = ? WHERE id = ?", JSON.stringify(next.options), id);
        end("pick", null);
      } else {
        const report = { ...next.report, date: dayOf(Date.now()), model: claude.answered ?? work.data.model ?? AI.name, usd: this.money.ofJob(id) } as Report;
        this.sql.exec("UPDATE jobs SET report = ? WHERE id = ? AND state = 'working'", JSON.stringify(report), id);
        end("done", null);
        const now = this.job(id);
        if (now?.state === "done" && now.type === "plugin" && this.isClone(now) && !this.sheetOf(id))
          try {
            this.sheetNext(now);
          } catch (e) {
            if (!(e instanceof Trouble)) throw e;
            this.sql.exec("UPDATE jobs SET message = ? WHERE id = ?", `The study is finished, but the build sheet didn't start. ${e.message}`, id);
          }
      }
    } catch (e) {
      const t = e instanceof Trouble ? e : undefined;
      // The details can hold his question, so only the kind of error is logged.
      if (!t) console.error("research error", row.type, row.step, e instanceof Error ? e.name : "unknown");
      if (t?.code !== "stopped") {
        if ((!t || PASSING.has(t.code)) && tries < 3) {
          this.sql.exec("UPDATE jobs SET cost = ? WHERE id = ?", this.money.ofJob(id), id);
          await this.wake(this.env.CLAUDE_API ? 200 : tries * 20_000);
          return;
        }
        end("failed", t?.message ?? `Something went wrong at this step: ${step.says}. That's a fault in the app, so tell Claude Code.`);
      }
    } finally {
      this.running = undefined;
    }
    await this.wake();
  }

  private modules(r: Row): JobView["modules"] {
    const had = this.children(r.id);
    return (JSON.parse(r.options!) as Module[]).map((m) => ({ name: m.name, what: m.what, pages: m.parts.length, ...(had.has(m.name) && { job: had.get(m.name) }) }));
  }
  private view(r: Row): JobView {
    const ask = JSON.parse(r.ask) as Ask;
    const step = JOBS[r.type].steps[r.step]?.says ?? "";
    return {
      id: r.id, type: r.type, text: ask.maker ? `${ask.maker} ${ask.text}` : ask.text, state: r.state, step: r.state === "waiting" ? "Waiting for its turn" : step, created: r.created, usd: r.cost,
      ...(ask.from && { from: ask.from }), ...((ask.clone || r.type === "clone") && { clone: true, saved: this.isSaved(r.id) }), ...(r.state === "done" && ["sheet", "clone"].includes(r.type) && { ready: this.ready(r.id) }),
      ...(r.options && r.state === "modules" ? { modules: this.modules(r) } : r.options ? { options: JSON.parse(r.options) } : {}), ...(r.message && { message: r.message }), ...(r.report && { report: JSON.parse(r.report) as Report }),
    };
  }

  private usage(): Usage {
    const u = this.money.used();
    const average = Object.fromEntries(
      (Object.keys(JOBS) as Ask["type"][]).map((t) => {
        const r = this.sql.exec<{ n: number; usd: number | null }>("SELECT count(*) AS n, avg(cost) AS usd FROM jobs WHERE type = ? AND state = 'done'", t).one();
        return [t, { usd: r.usd ?? 0, count: r.n }];
      }),
    ) as Usage["average"];
    return { model: AI.name, month: { usd: u.month, cap: this.money.monthCap(), choices: [...AI.monthChoices], resets: resetDate(Date.now()) }, day: { usd: u.day, cap: this.money.dayCap(), choices: [...AI.dayChoices] }, searches: { used: u.credits, cap: SEARCH.monthCap, today: u.creditsToday, dayCap: SEARCH.dayCap }, average, guess: AI.guess, jobCap: AI.jobCap };
  }
}

function readAsk(b: Record<string, unknown>): Ask {
  const text = String(b.text ?? "").trim();
  const type = b.type as Ask["type"];
  if (!(type in JOBS) || !text) throw new Trouble("bad-request", "Type something first.", 400);
  const most = type === "problem" || type === "question" ? 2000 : 200;
  if (text.length > most) throw new Trouble("bad-request", `That's too long. Keep it under ${most} letters.`, 400);
  if (type === "clone") {
    if (!CLONE_KINDS.includes(b.kind as CloneKind)) throw new Trouble("bad-request", "Pick what it is first: a plugin, an app, a website or a game.", 400);
    // A plugin goes through the plugin study, which reads the manual control by control.
    return b.kind === "plugin" ? { type: "plugin", text, clone: true } : { type, text, kind: b.kind as CloneKind };
  }
  if (type === "sheet") return { type, text, from: String(b.from), ...(b.clone === true && { clone: true }) };
  if (type === "plugin") return { type, text };
  const notes = Array.isArray(b.notes) ? b.notes.slice(0, 5).map((n: { title?: unknown; text?: unknown }) => ({ title: String(n.title ?? "").slice(0, 200), text: String(n.text ?? "").slice(0, 2000) })) : undefined;
  return { type, text, ...(b.rig ? { rig: String(b.rig).slice(0, 3000) } : {}), ...(notes?.length && { notes }) };
}
