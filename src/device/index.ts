// Everything that touches the device lives here. A Windows or Android wrapper replaces this file and nothing else.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export interface StoredFile {
  path: string;
  text: string;
  /** True when it has changes that no other place has yet. Sync (phase 2) uses it. */
  changed: boolean;
  savedAt: number;
}

export interface BinItem {
  id: string;
  path: string;
  text: string;
  deletedAt: number;
}

/** What GitHub had for a file at the last sync. Notes keep their text, because merging starts from it. */
export interface SyncedRow {
  path: string;
  sha: string;
  text?: string;
}
/** A picture or PDF in Attachments/. */
export interface Asset {
  path: string;
  sha: string;
  size: number;
  type: string;
}
export interface Snapshot {
  id?: number;
  path: string;
  text: string;
  at: number;
  /** The note's id, so its older copies are still found after a rename. */
  note?: string;
}

interface Schema extends DBSchema {
  synced: { key: string; value: SyncedRow };
  assets: { key: string; value: Asset & { bytes: ArrayBuffer } };
  snapshots: { key: number; value: Snapshot; indexes: { path: string; at: number } };
  files: { key: string; value: StoredFile };
  settings: { key: string; value: unknown };
  bin: { key: string; value: BinItem };
}

let db: Promise<IDBPDatabase<Schema>> | undefined;
const open = () =>
  (db ??= openDB<Schema>("hem-second-brain", 3, {
    upgrade(d, from) {
      if (from < 1) {
        d.createObjectStore("files", { keyPath: "path" });
        d.createObjectStore("settings");
      }
      if (from < 2) d.createObjectStore("bin", { keyPath: "id" });
      if (from < 3) {
        d.createObjectStore("synced", { keyPath: "path" });
        d.createObjectStore("assets", { keyPath: "path" });
        const s = d.createObjectStore("snapshots", { keyPath: "id", autoIncrement: true });
        s.createIndex("path", "path");
        s.createIndex("at", "at");
      }
    },
    // Lets a newer version of the app, opened in another tab, update the storage.
    blocking(_c, _b, e) {
      (e.target as IDBDatabase).close();
      db = undefined;
    },
    terminated() {
      db = undefined;
    },
  }).catch((e) => {
    db = undefined;
    throw e;
  }));

/** "strict" waits until the data is really on the disk before saying it is saved. */
const SAFE = { durability: "strict" } as const;

export interface Batch {
  write?: { path: string; text: string }[];
  remove?: string[];
  toBin?: BinItem[];
  fromBin?: string[];
  /** Older copies to keep for a week. */
  snapshots?: Snapshot[];
  synced?: SyncedRow[];
  unsynced?: string[];
  assets?: (Asset & { bytes: ArrayBuffer })[];
  removeAssets?: string[];
}

export const storage = {
  async writeFile(path: string, text: string) {
    await storage.apply({ write: [{ path, text }] });
  },
  /** Many changes as one: either all of them are kept or none. */
  async apply({ write = [], remove = [], toBin = [], fromBin = [], snapshots = [], synced = [], unsynced = [], assets = [], removeAssets = [] }: Batch) {
    const tx = (await open()).transaction(["files", "bin", "synced", "assets", "snapshots"], "readwrite", SAFE);
    const files = tx.objectStore("files");
    const bin = tx.objectStore("bin");
    await Promise.all([
      ...remove.map((p) => files.delete(p)),
      ...write.map((f) => files.put({ ...f, changed: true, savedAt: Date.now() })),
      ...toBin.map((b) => bin.put(b)),
      ...fromBin.map((id) => bin.delete(id)),
      ...snapshots.map((s) => tx.objectStore("snapshots").add(s)),
      ...unsynced.map((p) => tx.objectStore("synced").delete(p)),
      ...synced.map((s) => tx.objectStore("synced").put(s)),
      ...removeAssets.map((p) => tx.objectStore("assets").delete(p)),
      ...assets.map((a) => tx.objectStore("assets").put(a)),
      tx.done,
    ]);
  },
  /** Adds files that are not there yet. Never replaces one. */
  async addFiles(files: { path: string; text: string }[], doneKey: string) {
    const tx = (await open()).transaction(["files", "settings"], "readwrite", SAFE);
    if (!(await tx.objectStore("settings").get(doneKey))) {
      for (const f of files)
        if (!(await tx.objectStore("files").getKey(f.path)))
          await tx.objectStore("files").put({ ...f, changed: true, savedAt: Date.now() });
      await tx.objectStore("settings").put(true, doneKey);
    }
    await tx.done;
  },
  async listFiles() {
    return (await open()).getAll("files");
  },
  async listBin() {
    return (await open()).getAll("bin");
  },
  async listSynced() {
    return (await open()).getAll("synced");
  },
  /** Facts about the pictures and files, without loading them all. */
  async listAssets() {
    const out: Asset[] = [];
    for (let c = await (await open()).transaction("assets").store.openCursor(); c; c = await c.continue()) {
      const { bytes: _, ...facts } = c.value;
      out.push(facts);
    }
    return out;
  },
  async readAsset(path: string) {
    return (await open()).get("assets", path);
  },
  async listSnapshots(path: string, note?: string) {
    return (await (await open()).getAll("snapshots")).filter((s) => s.path === path || (note && s.note === note));
  },
  async dropSnapshots(before: number) {
    const tx = (await open()).transaction("snapshots", "readwrite");
    for (let c = await tx.store.index("at").openCursor(IDBKeyRange.upperBound(before)); c; c = await c.continue()) await c.delete();
    await tx.done;
  },
  async getSetting<T>(key: string) {
    return (await (await open()).get("settings", key)) as T | undefined;
  },
  async setSetting(key: string, value: unknown) {
    await (await open()).put("settings", value, key);
  },
};

const DRAFT = "hem-draft:";
export interface Draft {
  path: string;
  text: string;
  from?: string | null;
}
/**
 * Backup copies of text that isn't in the main storage yet. This storage is small, but it saves at once,
 * even while the page is closing. The main storage can't do that: a page that goes away takes its unfinished saves with it.
 */
export const drafts = {
  /** `from` is the saved text the words were typed into. False when the copy could not be made. */
  keep(path: string, text: string, from: string | null) {
    try {
      localStorage.setItem(DRAFT + path, JSON.stringify({ draft: 2, text, from }));
      return true;
    } catch {
      return false;
    }
  },
  drop(path: string) {
    try {
      localStorage.removeItem(DRAFT + path);
    } catch {
      // Storage is blocked, so there was no copy either.
    }
  },
  list(): Draft[] {
    try {
      return Object.keys(localStorage)
        .filter((k) => k.startsWith(DRAFT))
        .map((k) => {
          const raw = localStorage.getItem(k)!;
          const path = k.slice(DRAFT.length);
          try {
            const d = JSON.parse(raw) as { draft?: number; text: string; from: string | null };
            if (d?.draft === 2) return { path, text: d.text, from: d.from };
          } catch {
            // The first version kept only the text.
          }
          return { path, text: raw };
        });
    } catch {
      return [];
    }
  },
};

export async function storageFacts() {
  const [kept, used] = await Promise.all([navigator.storage?.persisted?.() ?? false, navigator.storage?.estimate?.()]);
  return { kept, usedBytes: used?.usage };
}

/** Hands a file to the browser's own download. */
export function saveToDownloads(name: string, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function pickFiles(accept: string): Promise<{ name: string; bytes: Uint8Array }[]> {
  return new Promise((resolve, reject) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept, multiple: true });
    input.oncancel = () => resolve([]);
    input.onchange = () =>
      Promise.all([...(input.files ?? [])].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))).then(resolve, reject);
    input.click();
  });
}

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}
let installEvent: InstallEvent | undefined;
let installWatcher: ((ready: boolean) => void) | undefined;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallEvent;
    installWatcher?.(true);
  });
  window.addEventListener("appinstalled", () => {
    installEvent = undefined;
    installWatcher?.(false);
  });
}
/** Says when the browser is ready to install the app. */
export function watchInstall(run: (ready: boolean) => void) {
  installWatcher = run;
  run(Boolean(installEvent));
  return () => (installWatcher = undefined);
}
export async function install() {
  await installEvent?.prompt();
  installEvent = undefined;
  installWatcher?.(false);
}
export const isInstalled = () => matchMedia("(display-mode: standalone)").matches;

/** Asks the browser not to clear the notes on its own. */
export async function askToKeepData() {
  return (await navigator.storage?.persist?.()) ?? false;
}

/** Resolves when this is the only open copy of the app, so two tabs can't overwrite each other. */
export function becomeOnlyCopy(onWaiting: () => void): Promise<void> {
  if (!navigator.locks) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const hold = () => (resolve(), new Promise<never>(() => {}));
    navigator.locks
      .request("hem-second-brain", { ifAvailable: true }, (lock) => {
        if (lock) return hold();
        onWaiting();
        navigator.locks.request("hem-second-brain", hold).catch(reject);
      })
      .catch(reject);
  });
}

/** Runs when it's a good moment to look for changes: the app comes back, the internet comes back, and every minute while it's on screen. */
export function onReturn(run: () => void) {
  const seen = () => document.visibilityState === "visible" && run();
  const timer = setInterval(seen, 60_000);
  document.addEventListener("visibilitychange", seen);
  window.addEventListener("focus", run);
  window.addEventListener("online", run);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", seen);
    window.removeEventListener("focus", run);
    window.removeEventListener("online", run);
  };
}
export const deviceName = () => (matchMedia("(pointer: coarse)").matches ? "phone" : "PC");

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function openLink(url: string) {
  if (/^(https?|mailto):/i.test(url)) window.open(url, "_blank", "noopener,noreferrer");
}

/** Runs when the app may be about to stop: tab hidden, app switched, page closed. */
export function onLeaving(run: () => void) {
  const hidden = () => document.visibilityState === "hidden" && run();
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", run);
  return () => {
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", run);
  };
}

/** Turns on offline use. Calls back when a newer version is ready; it only takes over when `use` is called. */
export function startOffline(onUpdate: (use: () => void) => void) {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
  let asked = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => asked && location.reload());
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .then((reg) => {
      const offer = (worker: ServiceWorker | null) => {
        if (worker && navigator.serviceWorker.controller)
          onUpdate(() => {
            asked = true;
            worker.postMessage("use-new-version");
          });
      };
      offer(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        worker?.addEventListener("statechange", () => worker.state === "installed" && offer(worker));
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });
    })
    .catch((e) => console.warn("Offline use is not on:", e));
}

/** Facts that help explain a typing problem. Shown to the user in the copied test results. */
export function deviceFacts() {
  return [
    `Screen: ${innerWidth} x ${innerHeight}, scale ${devicePixelRatio}`,
    `Opened as: ${matchMedia("(display-mode: standalone)").matches ? "installed app" : "browser tab"}`,
    `Typing system: ${"EditContext" in window && /Android/.test(navigator.userAgent) ? "EditContext" : "standard"}`,
    `Browser: ${navigator.userAgent}`,
  ];
}
