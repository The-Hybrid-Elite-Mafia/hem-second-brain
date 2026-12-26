/** Talks to the app's own server. The keys are there, never here. */
export class SyncError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface Status {
  ready: boolean;
  loggedIn: boolean;
  /** The two research keys are in Cloudflare. */
  research?: boolean;
  missing?: string[];
}
export type FileChange = { path: string; content: string } | { path: string; sha: string | null };
export interface TreeFile {
  path: string;
  sha: string;
}
export interface OldVersion {
  commit: string;
  at: number;
  note: string;
}

export async function call(path: string, init?: RequestInit) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, signal: AbortSignal.timeout(60_000), headers: init?.body ? { "content-type": "application/json" } : undefined });
  } catch {
    throw new SyncError("offline", "There is no internet right now. Changes wait on this device.");
  }
  if (res.ok) return res;
  const said = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  throw new SyncError(said?.error ?? "server", said?.message ?? "The app's server isn't answering right now. It tries again by itself.");
}
export const post = (path: string, body: unknown = {}) => call(path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

export const api = {
  status: async () => (await call("/status")).json() as Promise<Status>,
  login: async (key: string) => void (await post("/login", { key })),
  logout: async () => void (await post("/logout")),
  logoutAll: async () => void (await post("/logout-all")),
  selfTest: async () => void (await post("/vault/selftest")),
  head: async () => (await call("/vault/head")).json() as Promise<{ head: string; keyEnds: string | null }>,
  async tree(head: string): Promise<TreeFile[]> {
    const t = (await (await call(`/vault/tree/${head}`)).json()) as { truncated: boolean; tree: { path: string; type: string; sha: string }[] };
    if (t.truncated) throw new SyncError("too-many", "The notes repo has more files than GitHub lists in one go, so sync stopped.");
    return t.tree.filter((f) => f.type === "blob").map(({ path, sha }) => ({ path, sha }));
  },
  file: async (sha: string) => (await call(`/vault/file/${sha}`)).arrayBuffer(),
  zip: async (head: string) => new Uint8Array(await (await call(`/vault/zip/${head}`)).arrayBuffer()),
  addFile: async (base64: string) => ((await (await post("/vault/blob", { content: base64, encoding: "base64" })).json()) as { sha: string }).sha,
  commit: async (base: string, note: string, files: FileChange[]) => ((await (await post("/vault/commit", { base, note, files })).json()) as { head: string }).head,
  async history(path: string): Promise<OldVersion[]> {
    const list = (await (await call(`/vault/history?path=${encodeURIComponent(path)}`)).json()) as { sha: string; commit: { message: string; committer: { date: string } } }[];
    return list.map((c) => ({ commit: c.sha, at: Date.parse(c.commit.committer.date), note: c.commit.message.split("\n")[0]! }));
  },
  old: async (path: string, commit: string) => (await call(`/vault/old?path=${encodeURIComponent(path)}&commit=${commit}`)).text(),
};
export type Api = typeof api;
