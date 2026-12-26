import type { Batch, BinItem, StoredFile } from "../../src/device";
import type { Store } from "../../src/vault/vault";

/** Storage in memory. */
export function memoryStore(files: { path: string; text: string }[]): Store {
  const f = new Map<string, StoredFile>(files.map((x) => [x.path, { ...x, changed: true, savedAt: 1 }]));
  const settings = new Map<string, unknown>();
  return {
    apply: async (b: Batch) => {
      b.remove?.forEach((p) => f.delete(p));
      b.write?.forEach((w) => f.set(w.path, { ...w, changed: true, savedAt: 2 }));
    },
    listFiles: async () => [...f.values()],
    listBin: async () => [] as BinItem[],
    listAssets: async () => [],
    getSetting: async <T>(k: string) => settings.get(k) as T | undefined,
    setSetting: async (k: string, v: unknown) => void settings.set(k, v),
  };
}
