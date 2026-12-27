import { call, post, SyncError } from "../sync/api";
import type { Ask, CloneKind, JobView, Usage } from "./types";

export const researchApi = {
  usage: async () => (await call("/research/usage")).json() as Promise<Usage>,
  jobs: async () => (await call("/research/jobs")).json() as Promise<JobView[]>,
  job: async (id: string) => (await call(`/research/job/${id}`)).json() as Promise<JobView>,
  start: async (ask: Ask) => ((await (await post("/research/start", ask)).json()) as { id: string }).id,
  pick: async (id: string, n: number) => void (await post("/research/pick", { id, n })),
  modules: async (id: string, n: number[]) => ((await (await post("/research/modules", { id, n })).json()) as { ids: string[] }).ids,
  again: async (id: string) => void (await post("/research/again", { id })),
  stop: async (id: string) => void (await post("/research/stop", { id })),
  remove: async (id: string) => void (await post("/research/remove", { id })),
  /** True when this device is the one that gets to save it. */
  saved: async (id: string, on: boolean) => ((await (await post("/research/saved", { id, on })).json()) as { yours: boolean }).yours,
  monthCap: async (usd: number) => (await post("/research/monthcap", { usd })).json() as Promise<Usage>,
  dayCap: async (usd: number) => (await post("/research/daycap", { usd })).json() as Promise<Usage>,
};

export interface ResearchView {
  /** What the screen should say when it can't be used right now. */
  off?: "login" | "keys" | "offline";
  jobs: JobView[];
  usage?: Usage;
  trouble?: string;
}
export const busy = (j: JobView) => j.state === "waiting" || j.state === "working";
const sheetsOf = (jobs: JobView[], study?: string) => jobs.filter((j) => study && j.type === "sheet" && j.from === study).sort((a, b) => b.created - a.created);
/** The sheet that counts for a study, by the same rule as the server, and one that is being made right now. */
export function sheetFor(jobs: JobView[], study?: string) {
  const all = sheetsOf(jobs, study);
  const done = all.filter((j) => j.state === "done");
  return { making: all.find(busy), sheet: done.find((j) => j.ready !== false) ?? done[0] };
}
/** The newer good sheet that took this one's place. */
export function newerThan(jobs: JobView[], j: JobView) {
  const { sheet } = j.type === "sheet" ? sheetFor(jobs, j.from) : {};
  return sheet && sheet.id !== j.id && sheet.ready !== false && sheet.created > j.created ? sheet : undefined;
}
export const otherSheets = (jobs: JobView[], j: JobView) => sheetsOf(jobs, j.from).filter((x) => x.id !== j.id).map((x) => x.id);

/** Follows the jobs that run on the server. The work goes on there with the app closed; this only looks. */
export class Research {
  view: ResearchView = { jobs: [] };
  /** What he typed but hasn't sent yet, so leaving the screen doesn't lose it. */
  draft: { type: "plugin" | "problem" | "question" | "clone"; text: string; kind?: CloneKind } = { type: "plugin", text: "" };
  /** Goes up each time an "ask" button is tapped, so the box takes the keyboard. */
  wantsFocus = 0;
  onDone: (j: JobView) => void = () => {};
  /** Every time the list has been read. */
  onList: (jobs: JobView[]) => void = () => {};
  private reports = new Map<string, JobView>();
  private runs = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private looking?: Promise<void>;

  subscribe = (r: () => void) => {
    this.runs.add(r);
    return () => void this.runs.delete(r);
  };
  get = () => this.view;
  private set(v: Partial<ResearchView>) {
    this.view = { ...this.view, ...v };
    for (const r of this.runs) r();
  }
  poke() {
    this.set({});
  }

  /** `status` says if he's logged in and the keys are there. */
  async look(status?: { loggedIn: boolean; research?: boolean }) {
    if (status && (!status.loggedIn || !status.research)) return this.set({ off: status.loggedIn ? "keys" : "login" });
    // Two looks at the same moment become one.
    await (this.looking ??= this.lookNow().finally(() => (this.looking = undefined)));
  }
  private async lookNow() {
    clearTimeout(this.timer);
    try {
      const before = new Map(this.view.jobs.map((j) => [j.id, j]));
      const [jobs, usage] = await Promise.all([researchApi.jobs(), researchApi.usage()]);
      this.set({ jobs, usage, off: undefined, trouble: undefined });
      for (const j of jobs) {
        const was = before.get(j.id);
        if (was && was.state !== j.state) this.reports.delete(j.id);
        if (was && busy(was) && !busy(j) && j.state !== "stopped") this.onDone(j);
      }
      this.onList(jobs);
    } catch (e) {
      const code = e instanceof SyncError ? e.code : "";
      this.set({ off: code === "login" ? "login" : code === "offline" ? "offline" : this.view.off, trouble: code === "login" || code === "offline" ? undefined : (e as Error).message });
    }
    if (!this.view.off && this.view.jobs.some(busy)) this.timer = setTimeout(() => document.visibilityState === "visible" && void this.look(), 2500);
  }

  /** One job with its whole report. A finished one is only fetched once. */
  async open(id: string) {
    const had = this.reports.get(id);
    if (had) return had;
    const j = await researchApi.job(id);
    if (j.state === "done") this.reports.set(id, j);
    return j;
  }
  async act<T>(run: Promise<T>) {
    const r = await run;
    await this.looking;
    await this.look();
    return r;
  }
}
