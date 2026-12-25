export type SaveState = "saved" | "saving" | "failed";

/** Where a copy goes at once, until the real save is done. */
export interface Backup {
  keep(path: string, text: string): boolean;
  drop(path: string): void;
}

/** Saves soon after typing pauses, and at least once a second while typing goes on. One write at a time, newest text last. */
export class Saver {
  private jobs = new Map<string, () => string>();
  private timer?: ReturnType<typeof setTimeout>;
  private firstChange = 0;
  private running?: Promise<void>;
  private noCopy = new Set<string>();

  constructor(
    private write: (path: string, text: string) => Promise<void>,
    private onState: (s: SaveState, error?: unknown) => void,
    private pause = 300,
    private longest = 1000,
    private retry = 3000,
    private backup?: Backup,
  ) {}

  changed(path: string, text: () => string) {
    if (!this.jobs.size) this.firstChange = Date.now();
    this.jobs.set(path, text);
    if (this.backup?.keep(path, text())) this.noCopy.delete(path);
    else this.noCopy.add(path);
    this.onState("saving");
    this.later(Math.max(0, Math.min(this.pause, this.firstChange + this.longest - Date.now())));
  }

  /** True when closing the page this moment would lose nothing. */
  get safe() {
    return [...this.jobs.keys()].every((p) => !this.noCopy.has(p));
  }

  /** Saves now. Resolves true only when nothing is left unsaved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.running) await this.running;
    if (this.jobs.size) {
      this.running = this.run().finally(() => (this.running = undefined));
      await this.running;
    }
    return !this.jobs.size && !this.running;
  }

  private later(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private async run() {
    const jobs = [...this.jobs];
    this.jobs.clear();
    let failed: { error: unknown } | undefined;
    await Promise.all(
      jobs.map(async ([path, text]) => {
        try {
          await this.write(path, text());
          // Something newer may have been typed meanwhile. Then its copy stays.
          if (!this.jobs.has(path)) this.backup?.drop(path);
        } catch (error) {
          failed = { error };
          if (!this.jobs.has(path)) this.jobs.set(path, text);
        }
      }),
    );
    if (failed) {
      this.onState("failed", failed.error);
      this.later(this.retry);
    } else if (!this.jobs.size) this.onState("saved");
  }
}
