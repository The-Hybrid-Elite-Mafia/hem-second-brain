// Everything that touches the device lives here. A Windows or Android wrapper replaces this file and nothing else.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export interface StoredFile {
  path: string;
  text: string;
  /** True when it has changes that no other place has yet. Sync (phase 2) uses it. */
  changed: boolean;
  savedAt: number;
}

interface Schema extends DBSchema {
  files: { key: string; value: StoredFile };
  settings: { key: string; value: unknown };
}

let db: Promise<IDBPDatabase<Schema>> | undefined;
const open = () =>
  (db ??= openDB<Schema>("hem-second-brain", 1, {
    upgrade(d) {
      d.createObjectStore("files", { keyPath: "path" });
      d.createObjectStore("settings");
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

export const storage = {
  async readFile(path: string) {
    return (await open()).get("files", path);
  },
  async writeFile(path: string, text: string) {
    const tx = (await open()).transaction("files", "readwrite", SAFE);
    await Promise.all([tx.store.put({ path, text, changed: true, savedAt: Date.now() }), tx.done]);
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
  async getSetting<T>(key: string) {
    return (await (await open()).get("settings", key)) as T | undefined;
  },
  async setSetting(key: string, value: unknown) {
    await (await open()).put("settings", value, key);
  },
};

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
