export type SaveState = "saved" | "saving" | "failed";

interface Job {
  path: string;
  text: () => string;
}

/** Saves soon after typing pauses, and at least once a second while typing goes on. One write at a time, newest text last. */
export class Saver {
  private job?: Job;
  private timer?: ReturnType<typeof setTimeout>;
  private firstChange = 0;
  private running?: Promise<void>;

  constructor(
    private write: (path: string, text: string) => Promise<void>,
    private onState: (s: SaveState, error?: unknown) => void,
    private pause = 300,
    private longest = 1000,
    private retry = 3000,
  ) {}

  changed(path: string, text: () => string) {
    if (!this.job) this.firstChange = Date.now();
    this.job = { path, text };
    this.onState("saving");
    this.later(Math.max(0, Math.min(this.pause, this.firstChange + this.longest - Date.now())));
  }

  /** Saves now. Resolves true only when nothing is left unsaved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.running) await this.running;
    if (this.job) {
      this.running = this.run().finally(() => (this.running = undefined));
      await this.running;
    }
    return !this.job && !this.running;
  }

  private later(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private async run() {
    const job = this.job!;
    this.job = undefined;
    try {
      await this.write(job.path, job.text());
      if (!this.job) this.onState("saved");
    } catch (error) {
      this.job ??= job;
      this.onState("failed", error);
      this.later(this.retry);
    }
  }
}
