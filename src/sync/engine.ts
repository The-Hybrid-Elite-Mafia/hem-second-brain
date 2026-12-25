import { unzipSync } from "fflate";
import type { Asset, Batch, SyncedRow } from "../device";
import type { Saver } from "../vault/saver";
import type { Vault } from "../vault/vault";
import { type Api, type FileChange, SyncError } from "./api";
import { gitSha, isFileName, toBase64, typeOf } from "./files";
import { mergeAll } from "./merge";
import { type Conflict, type Notes, planSync } from "./plan";

export type SyncState =
  | "off" // never set up on this device
  | "login"
  | "backup" // logged in, waiting for the backup zip
  | "waiting" // changes here that GitHub doesn't have yet
  | "syncing"
  | "synced"
  | "offline"
  | "choose" // the same line changed on both devices
  | "deletes" // a lot of notes would go away
  | "problem";

export interface SyncView {
  state: SyncState;
  message: string;
  conflicts: Conflict[];
  gone?: { here: string[]; there: string[] };
  lastSynced?: number;
  /** When the GitHub key stops working. */
  keyEnds?: number;
}

export interface SyncStore {
  apply(b: Batch): Promise<void>;
  listSynced(): Promise<SyncedRow[]>;
  readAsset(path: string): Promise<(Asset & { bytes: ArrayBuffer }) | undefined>;
  getSetting<T>(key: string): Promise<T | undefined>;
  setSetting(key: string, value: unknown): Promise<void>;
}

const isNote = (p: string) => /\.md$/i.test(p);
const isAsset = (p: string) => /^Attachments\/[^/]+$/.test(p) && isFileName(p);
/** Deleting more than this many notes in one go asks first. */
const MANY = 10;
const ZIP_FROM = 20;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export class Sync {
  view: SyncView = { state: "off", message: "", conflicts: [] };
  private listeners = new Set<() => void>();
  private rows = new Map<string, SyncedRow>();
  private head = "";
  private on = false;
  private running?: Promise<void>;
  private next?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private seen = 0;
  /** Files GitHub has, by their number. A number never changes its content. */
  private cache = new Map<string, string>();

  constructor(private vault: Vault, private saver: Saver, private store: SyncStore, private api: Api, private device: () => string, private quiet = 5000) {
    vault.subscribe(() => {
      if (!this.on || this.vault.version === this.seen) return;
      this.seen = this.vault.version;
      if (this.view.state === "synced") this.show({ state: "waiting" });
      this.soon();
    });
  }

  subscribe = (run: () => void) => {
    this.listeners.add(run);
    return () => void this.listeners.delete(run);
  };
  get = () => this.view;
  private show(v: Partial<SyncView>) {
    this.view = { ...this.view, message: "", ...v };
    for (const l of this.listeners) l();
  }

  /** On opening the app. */
  async start() {
    const [rows, head, last, set, loggedIn] = await Promise.all([
      this.store.listSynced(),
      this.store.getSetting<string>("sync-head"),
      this.store.getSetting<number>("sync-last"),
      this.store.getSetting<boolean>("sync-on"),
      this.store.getSetting<boolean>("sync-login"),
    ]);
    this.rows = new Map(rows.map((r) => [r.path, r]));
    this.head = head ?? "";
    this.on = Boolean(set && loggedIn);
    this.show({ state: this.on ? "waiting" : loggedIn ? "backup" : set ? "login" : "off", lastSynced: last });
    if (this.on) void this.now();
  }

  async login(key: string) {
    await this.api.login(key);
    await this.store.setSetting("sync-login", true);
    const set = await this.store.getSetting<boolean>("sync-on");
    this.on = Boolean(set);
    this.show({ state: set ? "waiting" : "backup" });
    if (set) void this.now();
  }

  async backedUp() {
    await this.store.setSetting("sync-backup", true);
  }
  /** The first sync on this device. Only after the backup zip, and after a round trip with a made-up note. */
  async turnOn() {
    if (!(await this.store.getSetting<boolean>("sync-backup"))) throw new SyncError("backup", "Make the backup zip first.");
    await this.api.selfTest();
    await this.store.setSetting("sync-on", true);
    this.on = true;
    this.show({ state: "waiting" });
    await this.now();
  }

  async logout(everywhere: boolean) {
    clearTimeout(this.timer);
    await this.running;
    await (everywhere ? this.api.logoutAll() : this.api.logout());
    await this.loggedOut();
  }
  private async loggedOut() {
    this.on = false;
    await this.store.setSetting("sync-login", false);
    this.show({ state: "login", message: "Log in to sync again. Your notes are still here." });
  }

  private soon(ms = this.quiet) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.now(), ms);
  }

  /** Syncs now, or once more right after the sync that's running. */
  now(allowDeletes = false): Promise<void> {
    clearTimeout(this.timer);
    if (!this.on) return Promise.resolve();
    if (this.running)
      return (this.next ??= this.running.then(() => {
        this.next = undefined;
        return this.now(allowDeletes);
      }));
    this.running = this.run(allowDeletes).finally(() => (this.running = undefined));
    return this.running;
  }

  private async run(allowDeletes: boolean) {
    const before = this.view;
    try {
      // When the other device saves in between, start over from what it saved.
      for (let tries = 0; ; tries++) {
        try {
          if (await this.round(allowDeletes)) return;
        } catch (e) {
          if (!(e instanceof SyncError && e.code === "moved") || tries > 6) throw e;
        }
        if (tries > 12) throw new SyncError("busy", "The notes keep changing. The app tries again in a moment.");
        await new Promise((r) => setTimeout(r, 50 * tries));
      }
    } catch (e) {
      const code = e instanceof SyncError ? e.code : "app";
      const message = e instanceof SyncError ? e.message : `Sync stopped: ${(e as Error).message}`;
      if (code === "login") return void (await this.loggedOut());
      this.show({ state: code === "offline" ? "offline" : "problem", message, conflicts: before.conflicts });
      if (["github", "github-busy", "server", "busy", "offline"].includes(code)) this.soon(60_000);
    }
  }

  private localNotes(): Notes {
    return new Map([...this.vault.entries.values()].map((e) => [e.path, e.text]));
  }

  /** For "Bring them back": notes the other side deleted count as new again, so they return on both. */
  async keepDeleted() {
    const { gone } = this.view;
    if (!gone) return;
    await this.running;
    const back = [...gone.here, ...gone.there];
    await this.addRows([], back);
    this.head = "";
    await this.now();
  }

  /** One pass. Returns false when something changed meanwhile and it has to be done again. */
  private async round(allowDeletes: boolean): Promise<boolean> {
    if (!(await this.saver.flush())) return false;
    const { head, keyEnds } = await this.api.head();
    const ends = keyEnds ? Date.parse(keyEnds.replace(" UTC", "Z").replace(/(\d) (\d)/, "$1T$2").replace(/ ([+-]\d\d)(\d\d)$/, "$1:$2")) : NaN;
    if (!Number.isNaN(ends)) this.view = { ...this.view, keyEnds: ends };

    const base: Notes = new Map([...this.rows.values()].filter((r) => r.text !== undefined).map((r) => [r.path, r.text!]));
    let local = this.localNotes();
    const sameNotes = local.size === base.size && [...local].every(([p, t]) => base.get(p) === t);
    const baseAssets = new Map([...this.rows.values()].filter((r) => r.text === undefined).map((r) => [r.path, r.sha]));
    const sameAssets = baseAssets.size === this.vault.assets.size && [...this.vault.assets.values()].every((a) => baseAssets.get(a.path) === a.sha);
    if (head === this.head && sameNotes && sameAssets) return this.done(head, []);

    this.show({ state: "syncing" });
    const tree = await this.api.tree(head);
    const shas = new Map(tree.filter((f) => isNote(f.path) || isAsset(f.path)).map((f) => [f.path, f.sha]));
    const remote = await this.download(head, shas);

    // Typing may have gone on while files came down.
    if (!(await this.saver.flush())) return false;
    local = this.localNotes();
    const version = this.vault.version;
    const plan = planSync(base, local, remote.notes);
    if (!allowDeletes && Math.max(plan.gone.here.length, plan.gone.there.length) > MANY) {
      this.show({ state: "deletes", gone: plan.gone, conflicts: plan.conflicts });
      return true;
    }

    // Pictures and files have a name of their own, so they are only ever added or taken away.
    const files = { get: [] as string[], drop: [] as string[], put: [] as Asset[], cut: [] as string[] };
    for (const [path, sha] of shas) {
      if (!isAsset(path)) continue;
      const mine = this.vault.assets.get(path);
      if (mine?.sha === sha) continue;
      if (!mine && baseAssets.get(path) === sha) files.cut.push(path);
      else files.get.push(path);
    }
    for (const a of this.vault.assets.values()) {
      if (shas.has(a.path)) continue;
      if (baseAssets.get(a.path) === a.sha) files.drop.push(a.path);
      else files.put.push(a);
    }
    const incoming: (Asset & { bytes: ArrayBuffer })[] = [];
    for (const path of files.get) {
      const bytes = remote.files.get(path) ?? (await this.api.file(shas.get(path)!));
      const mine = this.vault.assets.get(path);
      if (mine && baseAssets.get(path) !== mine.sha) {
        // Two different files with one name. The one here moves aside; both stay.
        const moved = path.replace(/(\.\w+)$/, ` (${mine.sha.slice(0, 4)})$1`);
        const old = (await this.store.readAsset(path))!;
        incoming.push({ ...old, path: moved });
        files.put.push({ ...mine, path: moved });
      }
      incoming.push({ path, sha: shas.get(path)!, size: bytes.byteLength, type: typeOf(path)!, bytes });
    }

    const rows: SyncedRow[] = [...plan.base].map(([path, text]) => ({ path, text, sha: remote.notes.get(path) === text ? shas.get(path)! : (this.rows.get(path)?.sha ?? "") }));
    for (const [path, sha] of shas) if (isAsset(path) && !files.cut.includes(path)) rows.push({ path, sha });
    for (const path of files.cut) rows.push({ path, sha: shas.get(path)! });
    if (this.vault.version !== version || this.vault.busy || this.saver.busy) return false;
    // From here until it's stored, typing waits, so an old text can't land on top of a merged one.
    const go = this.saver.hold();
    try {
      await this.keepRows(rows, {
        write: [...plan.here.write].map(([path, text]) => ({ path, text })),
        remove: plan.here.remove,
        away: plan.gone.here,
        assets: incoming,
        removeAssets: files.drop,
      });
      // Words typed in those few moments into a note that got another place, or went away.
      const to = new Map(plan.moved);
      for (const path of plan.here.remove) {
        const typed = this.saver.take(path);
        const place = to.get(path) ?? path;
        if (typed !== undefined) await this.vault.change(place, mergeAll(local.get(path)!, typed, this.vault.entries.get(place)?.text ?? local.get(path)!));
        this.saver.done(path);
      }
      if (plan.moved.length || plan.gone.here.length) this.onMoved(plan.moved);
    } finally {
      go();
    }

    let now = head;
    const send: FileChange[] = [...plan.there.remove, ...files.cut].map((path) => ({ path, sha: null }));
    const news: (SyncedRow | string)[] = [...plan.there.remove, ...files.cut];
    for (const a of files.put) {
      const file = await this.store.readAsset(a.path);
      if (!file) continue;
      const sha = await this.api.addFile(toBase64(new Uint8Array(file.bytes)));
      if (sha !== a.sha) throw new SyncError("damaged", `"${a.path}" didn't arrive in one piece. Trying again later.`);
      send.push({ path: a.path, sha });
      news.push({ path: a.path, sha });
    }
    for (const [path, content] of plan.there.write) {
      send.push({ path, content });
      news.push({ path, text: content, sha: await gitSha(content) });
    }
    for (let i = 0; i < send.length; ) {
      let [n, size] = [0, 0];
      while (i + n < send.length && n < 200 && size < 400_000) size += 100 + ((send[i + n++] as { content?: string }).content?.length ?? 0);
      const part = send.slice(i, i + n);
      now = await this.api.commit(now, `Sync from the ${this.device()}: ${send.length} ${send.length === 1 ? "file" : "files"}`, part);
      const got = news.slice(i, i + n);
      await this.addRows(got.filter((r) => typeof r !== "string"), got.filter((r) => typeof r === "string"));
      i += n;
    }
    return this.done(now, plan.conflicts);
  }

  private async done(head: string, conflicts: Conflict[]) {
    this.head = head;
    const last = Date.now();
    await this.store.setSetting("sync-head", conflicts.length ? "" : head);
    await this.store.setSetting("sync-last", last);
    // "Synced" only when GitHub has everything that is on this device right now.
    const all = !this.saver.busy && [...this.vault.entries.values()].every((e) => this.rows.get(e.path)?.text === e.text);
    this.seen = this.vault.version;
    clearTimeout(this.timer);
    if (conflicts.length) this.head = "";
    this.show({ state: conflicts.length ? "choose" : all ? "synced" : "waiting", conflicts, gone: undefined, lastSynced: last });
    if (!all && !conflicts.length) this.soon();
    return true;
  }

  /** Called when notes got another place, so open tabs can follow. */
  onMoved: (moves: [string, string][]) => void = () => {};

  /** Changes on this device and what GitHub had, saved together, so a crash in between can't mix them up. */
  private async keepRows(rows: SyncedRow[], b: Batch & { away: string[] }) {
    const next = new Map(rows.map((r) => [r.path, r]));
    const changed = rows.filter((r) => this.rows.get(r.path)?.sha !== r.sha || this.rows.get(r.path)?.text !== r.text);
    const unsynced = [...this.rows.keys()].filter((p) => !next.has(p));
    await this.vault.applySync({ ...b, synced: changed, unsynced });
    this.rows = next;
  }
  private async addRows(synced: SyncedRow[], unsynced: string[]) {
    await this.store.apply({ synced, unsynced });
    for (const p of unsynced) this.rows.delete(p);
    for (const r of synced) this.rows.set(r.path, r);
  }

  /** Gets only what this device doesn't have yet. Many at once come as one zip. */
  private async download(head: string, shas: Map<string, string>) {
    const notes: Notes = new Map();
    const files = new Map<string, ArrayBuffer>();
    const known = new Map([...this.rows.values()].filter((r) => r.text !== undefined && r.sha).map((r) => [r.sha, r.text!]));
    const missing: [string, string][] = [];
    for (const [path, sha] of shas) {
      if (!isNote(path)) continue;
      const text = known.get(sha) ?? this.cache.get(sha);
      if (text === undefined) missing.push([path, sha]);
      else notes.set(path, text);
    }
    const read = (path: string, bytes: Uint8Array | ArrayBuffer) => {
      try {
        return utf8.decode(bytes);
      } catch {
        throw new SyncError("damaged", `"${path}" on GitHub isn't plain text, so sync stopped. Nothing was changed.`);
      }
    };
    if (missing.length > ZIP_FROM) {
      // If the big zip doesn't come through, the notes come one by one instead.
      const all = await this.api.zip(head).then((z) => Object.entries(unzipSync(z)), (e) => (e instanceof SyncError && ["offline", "login", "not-private"].includes(e.code) ? Promise.reject(e) : []));
      for (const [name, bytes] of all) {
        const path = name.slice(name.indexOf("/") + 1);
        if (isAsset(path) && shas.has(path)) files.set(path, bytes.slice().buffer);
        else if (missing.some(([p]) => p === path)) notes.set(path, read(path, bytes));
      }
    }
    const left = missing.filter(([p]) => !notes.has(p));
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let m; (m = left.shift()); ) notes.set(m[0], read(m[0], await this.api.file(m[1])));
      }),
    );
    for (const [path, sha] of missing) {
      const text = notes.get(path)!;
      if ((await gitSha(text)) !== sha) throw new SyncError("damaged", `"${path}" didn't arrive in one piece. Trying again later.`);
      this.cache.set(sha, text);
    }
    if (this.cache.size > 500) this.cache.clear();
    return { notes, files };
  }

  /** Saves what Steven picked. It only counts if neither side changed since he saw it. */
  async settle(c: Conflict, text: string) {
    if (!(await this.saver.flush()) || this.vault.entries.get(c.path)?.text !== c.local || !this.view.conflicts.some((x) => x.path === c.path && x.remote === c.remote)) return false;
    const synced = [{ path: c.remotePath, text: c.remote, sha: await gitSha(c.remote) }];
    const old = c.remotePath === c.path ? [] : [c.path];
    await this.vault.applySync({ write: [{ path: c.path, text }], synced, unsynced: old });
    for (const p of old) this.rows.delete(p);
    this.rows.set(c.remotePath, synced[0]!);
    this.show({ state: "waiting", conflicts: this.view.conflicts.filter((x) => x !== c) });
    void this.now();
    return true;
  }
}
