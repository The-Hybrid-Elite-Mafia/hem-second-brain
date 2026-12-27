import type { Asset, Batch, BinItem, Draft, Snapshot, StoredFile } from "../device";
import { mergeNote } from "../sync/merge";
import { Entry } from "./entry";
import { readFields, setField } from "./head";
import { folderOf, isGoodName, join, linkTarget, titleOf } from "./note";
import { type Graph, type GraphNode, lineAt, type Mention, unlinked } from "./links";
import { headings, rewriteLinks } from "./scan";
import { splitNote } from "./note";
import { isPrivate, PRIVATE } from "./private";
import { newId } from "./templates";

export interface Store {
  apply(b: Batch): Promise<void>;
  listFiles(): Promise<StoredFile[]>;
  listBin(): Promise<BinItem[]>;
  listAssets(): Promise<Asset[]>;
  getSetting<T>(key: string): Promise<T | undefined>;
  setSetting(key: string, value: unknown): Promise<void>;
}

export const FOLDERS = ["Inbox", "Plugins", "Problems", "Workflows", "DAWs", "Research", "Templates", PRIVATE];

/** A problem Steven can read and fix. Its message is shown as it is. */
export class Refused extends Error {}

export interface MovePlan {
  moves: [from: string, to: string][];
  /** Notes whose text changes because a link in them points to a moved note. */
  linked: Map<string, string>;
}

const low = (s: string) => s.toLowerCase();

export class Vault {
  entries = new Map<string, Entry>();
  folders = new Set<string>(FOLDERS);
  bin: BinItem[] = [];
  /** Pictures and PDFs, by path. The files themselves stay in storage until they're shown. */
  assets = new Map<string, Asset>();
  /** When each note last got an older copy put aside. */
  private copied = new Map<string, number>();
  version = 0;
  /** Counts changes to a note made outside its open editor, so the editor knows to reload. */
  outside = new Map<string, number>();
  private listeners = new Set<() => void>();
  private links?: { graph: Graph; to: Map<string, Mention[]> };
  /** Changes that aren't finished yet. */
  private working = 0;
  private names?: { title: Map<string, Entry>; alias: Map<string, Entry> };

  constructor(private store: Store) {}

  subscribe = (run: () => void) => {
    this.listeners.add(run);
    return () => void this.listeners.delete(run);
  };
  getVersion = () => this.version;
  private bump() {
    this.version++;
    this.names = undefined;
    this.links = undefined;
    for (const l of this.listeners) l();
  }

  async load() {
    const [files, bin, folders, assets] = await Promise.all([this.store.listFiles(), this.store.listBin(), this.store.getSetting<string[]>("folders"), this.store.listAssets()]);
    this.assets = new Map(assets.map((a) => [a.path, a]));
    this.entries = new Map(files.map((f) => [f.path, new Entry(f.path, f.text, f.savedAt)]));
    this.bin = bin;
    // The private folder is always there, also on a device from before it came.
    if (folders) this.folders = new Set([...folders, PRIVATE]);
    this.bump();
  }

  get notes() {
    return [...this.entries.values()];
  }

  /** Finds a note the way a link does: full path, then name, then alias. Case doesn't matter. */
  find(target: string): Entry | undefined {
    const want = low(target.trim().replace(/\.md$/i, ""));
    if (!want) return;
    if (!this.names) {
      const title = new Map<string, Entry>();
      const alias = new Map<string, Entry>();
      // A template never wins over a real note with the same name.
      for (const e of [...this.entries.values()].sort((a, b) => Number(a.isTemplate) - Number(b.isTemplate) || a.path.length - b.path.length)) {
        title.set(low(e.path.replace(/\.md$/i, "")), e);
        if (!title.has(low(e.title))) title.set(low(e.title), e);
        for (const a of e.aliases) if (!alias.has(low(a))) alias.set(low(a), e);
      }
      this.names = { title, alias };
    }
    return this.names.title.get(want) ?? this.names.alias.get(want);
  }

  rig() {
    return this.notes.find((e) => e.type === "rig" && !e.isTemplate);
  }

  /** From the editor's own saving. */
  async write(path: string, text: string) {
    // A late save must not bring back a note that was just moved or deleted.
    if (!this.entries.has(path)) return;
    await this.commit({ write: [{ path, text }] }, false);
  }

  /**
   * Puts back text that was typed but not saved in time. If the note is newer than what was typed into,
   * such as after a sync, the two are merged. If they clash, the newer note stays and the words get a note of their own.
   */
  async recover(found: Draft[]) {
    const write: { path: string; text: string }[] = [];
    for (const d of found) {
      const now = this.entries.get(d.path)?.text;
      if (now === d.text) continue;
      if (now === undefined || d.from === undefined || d.from === now) {
        write.push({ path: d.path, text: d.text });
        continue;
      }
      const { text, clashes } = mergeNote(d.from, d.text, now);
      if (!clashes.length) {
        if (text !== now) write.push({ path: d.path, text });
        continue;
      }
      const name = this.freeName(`${titleOf(d.path)} (words that came back)`);
      const { head, body } = splitNote(d.text);
      write.push({ path: join(folderOf(d.path), `${name}.md`), text: setField(head, "id", newId(String(readFields(head).type ?? "note"))) + body });
    }
    if (write.length) await this.commit({ write }, true);
    return write.map((w) => w.path);
  }

  /** From anywhere else, such as a rename or a ticked box. The open editor reloads. */
  async change(path: string, text: string) {
    await this.commit({ write: [{ path, text }] }, true);
  }

  get busy() {
    return this.working > 0;
  }
  private async commit(b: Batch, outside: boolean) {
    this.working++;
    try {
      await this.keep(b, outside);
    } finally {
      this.working--;
    }
  }
  private async keep(b: Batch, outside: boolean) {
    const now = Date.now();
    b.snapshots = this.olderCopies(b, now, outside);
    await this.store.apply(b);
    for (const s of b.snapshots) this.copied.set(s.path, now);
    for (const p of b.removeAssets ?? []) this.assets.delete(p);
    for (const { bytes: _, ...a } of b.assets ?? []) this.assets.set(a.path, a);
    for (const p of b.remove ?? []) this.entries.delete(p);
    for (const f of b.write ?? []) {
      this.entries.set(f.path, new Entry(f.path, f.text, now));
      if (outside) this.outside.set(f.path, (this.outside.get(f.path) ?? 0) + 1);
    }
    if (b.toBin) this.bin = [...this.bin, ...b.toBin];
    if (b.fromBin) this.bin = this.bin.filter((x) => !b.fromBin!.includes(x.id));
    this.bump();
  }

  /** While typing, one older copy every 5 minutes is enough. A change from anywhere else always leaves one. */
  private olderCopies(b: Batch, now: number, always: boolean): Snapshot[] {
    return (b.write ?? []).flatMap((f) => {
      const old = this.entries.get(f.path);
      if (!old || old.text === f.text || (!always && now - (this.copied.get(f.path) ?? 0) < 300_000)) return [];
      return [{ path: f.path, text: old.text, at: now, note: idOf(old) }];
    });
  }

  /** Everything a sync changes on this device, as one step. Notes that go away go to the Bin. */
  async applySync(b: Batch & { away?: string[] }) {
    const now = Date.now();
    const { away = [], ...rest } = b;
    const toBin = away.flatMap((path) => {
      const e = this.entries.get(path);
      return e ? [{ id: crypto.randomUUID(), path, text: e.text, deletedAt: now }] : [];
    });
    if (toBin.length || Object.values(rest).some((v) => v?.length)) await this.commit({ ...rest, toBin }, true);
  }

  async addAssets(assets: (Asset & { bytes: ArrayBuffer })[]) {
    await this.commit({ assets }, true);
  }
  async removeAsset(path: string) {
    await this.commit({ removeAssets: [path] }, true);
  }
  /** Finds a picture or file the way an embed names it: by its name, or its full path. */
  findAsset(name: string) {
    const want = low(name.trim());
    return [...this.assets.values()].find((a) => low(a.path) === want || low(a.path) === `attachments/${want}`);
  }

  /**
   * Says why a name can't be used, or nothing if it can. Names count across the whole vault, because links use only the name.
   * Templates are left out: "My Rig" the note and "My Rig" the template can both be there.
   */
  nameProblem(name: string, except?: string, template = this.entries.get(except ?? "")?.isTemplate ?? false): string | undefined {
    if (!name.trim()) return "Type a name.";
    if (!isGoodName(name)) return 'That name can\'t be used. Leave out # | ^ : < > " / \\ ? * [ ] and don\'t end with a dot.';
    const taken = this.notes.find((e) => low(e.title) === low(name) && e.path !== except && e.isTemplate === template);
    if (taken) return `There is already a note called "${taken.title}" in ${folderOf(taken.path) || "Vault"}.`;
  }

  freeName(name: string) {
    if (!this.nameProblem(name)) return name;
    for (let n = 2; ; n++) if (!this.nameProblem(`${name} ${n}`)) return `${name} ${n}`;
  }

  async create(folder: string, name: string, text: string) {
    const path = join(this.sameCase(folder), `${name}.md`);
    const problem = this.nameProblem(name, undefined, /^Templates\//i.test(path));
    if (problem) throw new Refused(problem);
    if (isPrivate(path)) text = setField(splitNote(text).head, "ai_access", "never") + splitNote(text).body;
    await this.commit({ write: [{ path, text }] }, true);
    return path;
  }

  /** Windows treats EQ and eq as one folder, so use the spelling that is already there. */
  private sameCase(folder: string) {
    const all = this.allFolders();
    let out = "";
    for (const part of folder.split("/").filter(Boolean)) {
      const next = join(out, part);
      out = all.find((f) => low(f) === low(next)) ?? next;
    }
    return out;
  }

  allFolders() {
    const all = new Set<string>();
    const add = (f: string) => {
      for (let x = f; x; x = folderOf(x)) all.add(x);
    };
    for (const f of this.folders) add(f);
    for (const p of this.entries.keys()) add(folderOf(p));
    return [...all].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  }

  /** Works out a rename or move without doing it, so it can be shown first. */
  planMove(moves: [from: string, to: string][]): MovePlan {
    const from = new Set(moves.map((m) => m[0]));
    const seen = new Set<string>();
    for (const [a, b] of moves) {
      if (!this.entries.has(a)) throw new Refused("That note isn't here any more.");
      const clash = [...this.entries.keys()].some((p) => low(p) === low(b) && !from.has(p)) || seen.has(low(b));
      if (clash) throw new Refused(`There is already a note at ${b.replace(/\.md$/i, "")}.`);
      seen.add(low(b));
    }
    const target = new Map(moves.map(([a, b]) => [this.entries.get(a)!, b] as const));
    const linked = new Map<string, string>();
    for (const e of this.entries.values()) {
      if (!e.text.includes("[[")) continue;
      const text = rewriteLinks(e.text, (written) => {
        const hit = this.find(written);
        const to = hit && target.get(hit);
        if (!to) return;
        if (written.includes("/")) return to.replace(/\.md$/i, "");
        // A link that uses an alias still works, so it stays as it is.
        return low(written.replace(/\.md$/i, "")) === low(hit.title) ? titleOf(to) : undefined;
      });
      if (text !== e.text) linked.set(e.path, text);
    }
    return { moves, linked };
  }

  /** The links are worked out again here, because notes may have changed since the plan was shown. */
  async applyMove({ moves }: Pick<MovePlan, "moves">) {
    const { linked } = this.planMove(moves);
    const write = new Map<string, string>(linked);
    const remove: string[] = [];
    for (const [a, b] of moves) {
      let text = write.get(a) ?? this.entries.get(a)!.text;
      write.delete(a);
      const [old, next] = [titleOf(a), titleOf(b)];
      if (old !== next) text = retitle(text, old, next);
      if (a !== b) remove.push(a);
      write.set(b, text);
    }
    await this.commit({ remove, write: [...write].map(([path, text]) => ({ path, text })) }, true);
  }

  async addFolder(folder: string) {
    const clean = this.sameCase(folder);
    if (!clean.split("/").every(isGoodName)) throw new Refused("That folder name can't be used.");
    if (this.allFolders().includes(clean)) throw new Refused("That folder is already there.");
    await this.setFolders([...this.folders, clean]);
  }

  private async setFolders(list: Iterable<string>) {
    const next = new Set(list);
    await this.store.setSetting("folders", [...next]);
    this.folders = next;
    this.bump();
  }

  planFolderMove(from: string, to: string): MovePlan {
    if (low(from) === low(PRIVATE)) throw new Refused("This folder keeps its name and place, so the app always knows what's private.");
    if (!to.split("/").every(isGoodName)) throw new Refused("That folder name can't be used.");
    if (low(`${to}/`).startsWith(low(`${from}/`)) && low(to) !== low(from)) throw new Refused("A folder can't go inside itself.");
    if (low(to) !== low(from) && this.allFolders().some((f) => low(f) === low(to))) throw new Refused("There is already a folder with that name.");
    return this.planMove([...this.entries.keys()].filter((p) => p.startsWith(`${from}/`)).map((p) => [p, to + p.slice(from.length)]));
  }

  async applyFolderMove(from: string, to: string, plan: MovePlan) {
    if (plan.moves.length) await this.applyMove(plan);
    await this.setFolders([...this.folders].map((f) => (f === from || f.startsWith(`${from}/`) ? to + f.slice(from.length) : f)).concat(to));
  }

  /** Deleted notes go to the bin and stay there until Steven empties it. */
  async remove(paths: string[]) {
    const now = Date.now();
    const toBin = paths.flatMap((path) => {
      const e = this.entries.get(path);
      return e ? [{ id: crypto.randomUUID(), path, text: e.text, deletedAt: now }] : [];
    });
    await this.commit({ remove: paths, toBin }, true);
    return toBin.map((b) => b.id);
  }

  async removeFolder(folder: string) {
    if (low(folder) === low(PRIVATE)) throw new Refused("This folder can't be deleted. You can delete the notes in it.");
    const ids = await this.remove([...this.entries.keys()].filter((p) => p.startsWith(`${folder}/`)));
    await this.setFolders([...this.folders].filter((f) => f !== folder && !f.startsWith(`${folder}/`)));
    return ids;
  }

  async restore(ids: string[]) {
    const items = this.bin.filter((b) => ids.includes(b.id));
    const taken = new Set([...this.entries.values()].map((e) => low(e.title)));
    const write = items.map((b) => {
      const title = titleOf(b.path);
      let name = title;
      for (let n = 2; taken.has(low(name)); n++) name = `${title} (restored${n > 2 ? ` ${n - 1}` : ""})`;
      taken.add(low(name));
      return { path: join(folderOf(b.path), `${name}.md`), text: b.text };
    });
    await this.commit({ write, fromBin: items.map((b) => b.id) }, true);
    return write.map((w) => w.path);
  }

  async emptyBin(ids: string[]) {
    await this.commit({ fromBin: ids }, false);
  }

  /** Adds pictures and files from a zip. The same file is skipped; a different one with the same name gets another name. */
  async importAssets(files: (Asset & { bytes: ArrayBuffer })[]) {
    const add = files.flatMap((f) => {
      const mine = this.assets.get(f.path);
      if (mine?.sha === f.sha) return [];
      return [mine ? { ...f, path: f.path.replace(/(\.\w+)$/, ` (${f.sha.slice(0, 4)})$1`) } : f];
    });
    if (add.length) await this.addAssets(add);
    return add.length;
  }

  /** Adds notes from outside. Never replaces one: same text is skipped, different text gets its own name. */
  async importNotes(files: { path: string; text: string }[]) {
    const paths = new Map([...this.entries.values()].map((e) => [low(e.path), e.text]));
    const write: { path: string; text: string }[] = [];
    let same = 0;
    let renamed = 0;
    for (const f of files) {
      const folder = this.sameCase(folderOf(f.path));
      const title = titleOf(f.path);
      let path = join(folder, `${title}.md`);
      for (let n = 1; paths.has(low(path)) && paths.get(low(path)) !== f.text; n++) path = join(folder, `${title} (imported${n > 1 ? ` ${n}` : ""}).md`);
      if (paths.has(low(path))) {
        same++;
        continue;
      }
      if (path !== join(folder, `${title}.md`)) renamed++;
      paths.set(low(path), f.text);
      write.push({ path, text: f.text });
    }
    if (write.length) await this.commit({ write }, true);
    return { added: write.length, same, renamed };
  }

  /** Every tag with how many notes use it. A parent such as `plugin` counts its children too. */
  tagCounts() {
    const counts = new Map<string, { name: string; count: number }>();
    for (const e of this.entries.values()) {
      if (e.isTemplate) continue;
      const mine = new Set<string>();
      for (const tag of e.tags) for (let t = tag; t; t = t.includes("/") ? t.slice(0, t.lastIndexOf("/")) : "") mine.add(t);
      const once = new Map([...mine].map((t) => [low(t), t]));
      for (const [key, name] of once) counts.set(key, { name: counts.get(key)?.name ?? name, count: (counts.get(key)?.count ?? 0) + 1 });
    }
    return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Who links to what. Worked out once after each change. */
  private get linked() {
    if (this.links) return this.links;
    const nodes = new Map<string, GraphNode>();
    const edges = new Map<string, [string, string]>();
    const to = new Map<string, Mention[]>();
    for (const e of this.entries.values()) if (!e.isTemplate) nodes.set(e.path, { id: e.path, title: e.title, entry: e, links: 0 });
    for (const e of this.entries.values()) {
      if (e.isTemplate) continue;
      for (const l of e.links) {
        if (!l.to) continue;
        const hit = this.find(l.to);
        if (!hit && this.findAsset(l.to)) continue;
        if (hit === e || hit?.isTemplate) continue;
        const id = hit?.path ?? `?${low(l.to)}`;
        if (!nodes.has(id)) nodes.set(id, { id, title: l.to, links: 0 });
        const key = [e.path, id].sort().join("\n");
        if (!edges.has(key)) {
          edges.set(key, [e.path, id]);
          nodes.get(e.path)!.links++;
          nodes.get(id)!.links++;
        }
        if (!hit) continue;
        const line = lineAt(e.text, l.pos);
        const list = to.get(id) ?? to.set(id, []).get(id)!;
        const pos = line.from < e.head.length ? -1 : line.from - e.head.length;
        if (!list.some((m) => m.entry === e && m.pos === pos && m.line === line.text)) list.push({ entry: e, line: line.text, pos });
      }
    }
    return (this.links = { graph: { nodes: [...nodes.values()], edges: [...edges.values()] }, to });
  }
  get graph() {
    return this.linked.graph;
  }
  mentions(path: string) {
    return this.linked.to.get(path) ?? [];
  }
  unlinked(path: string) {
    const e = this.entries.get(path);
    return e ? unlinked(e, this.entries.values()) : [];
  }
  /** Turns words that name a note into a link to it. */
  async linkIt(target: string, m: Mention) {
    const now = this.entries.get(m.entry.path);
    const title = titleOf(target);
    if (!m.at || now?.text !== m.entry.text) throw new Refused("That note just changed. Try again.");
    const said = now.text.slice(m.at.from, m.at.to);
    await this.change(now.path, `${now.text.slice(0, m.at.from)}[[${said === title ? title : `${title}|${said}`}]]${now.text.slice(m.at.to)}`);
  }

  /** Follows a link to a note, if it exists. */
  resolve(inside: string) {
    const { note, part } = linkTarget(inside);
    return { entry: this.find(note), name: note, part };
  }
}

const idOf = (e: Entry) => (typeof e.fields.id === "string" ? e.fields.id : undefined);

/** Keeps the big heading the same as the name, but only if it was the same before. */
function retitle(text: string, old: string, next: string) {
  const { head, body } = splitNote(text);
  const first = headings(body)[0];
  if (!first || first.level !== 1 || first.text !== old) return text;
  const at = head.length + first.pos;
  const end = text.indexOf("\n", at) < 0 ? text.length : text.indexOf("\n", at);
  return `${text.slice(0, at)}# ${next}${text.slice(end)}`;
}
