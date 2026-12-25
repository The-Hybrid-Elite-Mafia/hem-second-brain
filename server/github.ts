import type { Gate } from "./gate";
import type { Env } from "./index";

/** A problem with a message Steven can read. Nothing from GitHub is passed on, in case it holds something private. */
export class Trouble extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
  }
}

const SAFE = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const TEST_BRANCH = "hem-sync-test";
/** The only files the app may write: notes, and what goes in Attachments. */
const okPath = (p: unknown): p is string =>
  typeof p === "string" && p.length < 500 && !/[\\\0-\x1f]/.test(p) && p.split("/").every((x) => x && x !== "." && x !== ".." && x.toLowerCase() !== ".git") && (/\.md$/i.test(p) || /^Attachments\/[^/]+$/.test(p));

interface Repo {
  private: boolean;
  default_branch: string;
}

export class GitHub {
  private api: string;
  private repo: string;
  private branch = "";
  private expires: string | null = null;

  constructor(private env: Env, private gate: DurableObjectStub<Gate>) {
    this.api = env.GITHUB_API ?? "https://api.github.com";
    this.repo = `/repos/${env.NOTES_REPO}`;
  }

  private async call(path: string, init: RequestInit & { ok?: number[] } = {}) {
    // The old kind of key is never even tried.
    if (!this.env.GITHUB_TOKEN!.trim().startsWith("github_pat_"))
      throw new Trouble("key-too-wide", "Sync is stopped: this GitHub key is the old kind, which can open all your repos. Make a fine-grained one for the notes repo only.", 409);
    const res = await fetch(this.api + path, {
      ...init,
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "hem-second-brain",
        authorization: `Bearer ${this.env.GITHUB_TOKEN!.trim()}`,
        ...(init.headers as Record<string, string>),
      },
    });
    this.expires = res.headers.get("github-authentication-token-expiration") ?? this.expires;
    if (res.ok || init.ok?.includes(res.status)) return res;
    await res.body?.cancel();
    if (res.status === 401) throw new Trouble("github-key", "GitHub didn't accept the GitHub key. It may have ended. Make a new one and paste it into Cloudflare.", 502);
    if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after"))))
      throw new Trouble("github-busy", "GitHub asked the app to slow down. It tries again by itself.", 503);
    if (res.status === 403 || res.status === 404) throw new Trouble("github-access", "The GitHub key can't open the notes repo. Check that it is allowed to read and write Contents there.", 502);
    throw new Trouble("github", `GitHub is having trouble (${res.status}). The app tries again by itself.`, 502);
  }

  /** Nothing goes in or out unless the repo is private. Reading may trust an answer that is up to a minute old; writing asks every time. */
  async mustBePrivate(reading = false) {
    if (reading) {
      const seen = await this.gate.recall("private-branch", 60_000);
      if (seen) return void (this.branch = seen);
    }
    const repo = await (await this.call(this.repo)).json<Repo>();
    if (repo.private !== true) {
      await this.gate.remember("private-branch", "");
      throw new Trouble("not-private", "Sync is stopped: the notes repo is not private. Make it private on GitHub, then sync again.", 409);
    }
    this.branch = this.env.NOTES_BRANCH ?? repo.default_branch;
    await this.gate.remember("private-branch", this.branch);
  }

  /** The key must be the kind that can be limited to one repo, and must not see any other private repo. Asked once a day. */
  private async mustBeNarrow() {
    const token = this.env.GITHUB_TOKEN!.trim();
    const name = `narrow:${token.slice(-8)}`;
    if (await this.gate.recall(name, 24 * 3600_000)) return;
    const res = await this.call("/user/repos?visibility=private&per_page=100", { ok: [403] });
    // A key that isn't even allowed to list repos is narrow enough.
    const list = res.ok ? await res.json<{ full_name: string }[]>() : [];
    if (list.some((r) => r.full_name.toLowerCase() !== this.env.NOTES_REPO.toLowerCase()))
      throw new Trouble("key-too-wide", "Sync is stopped: this GitHub key can open other private repos too. Make one for the notes repo only.", 409);
    await this.gate.remember(name, "yes");
  }

  private async ref(branch = this.branch) {
    return (await (await this.call(`${this.repo}/git/ref/heads/${encodeURIComponent(branch)}`)).json<{ object: { sha: string } }>()).object.sha;
  }

  async head() {
    await this.mustBePrivate();
    await this.mustBeNarrow();
    return { head: await this.ref(), keyEnds: this.expires };
  }

  /** These go straight through without being read here, which keeps the server inside its small free time limit. */
  private pass(res: Response, type: string) {
    return new Response(res.body, { headers: { ...SAFE, "content-type": type } });
  }
  async tree(sha: string) {
    return this.pass(await this.call(`${this.repo}/git/trees/${sha}?recursive=1`), "application/json");
  }
  async file(sha: string) {
    return this.pass(await this.call(`${this.repo}/git/blobs/${sha}`, { headers: { accept: "application/vnd.github.raw+json" } }), "application/octet-stream");
  }
  async zip(sha: string) {
    return this.pass(await this.call(`${this.repo}/zipball/${sha}`), "application/zip");
  }
  async addFile(req: Request) {
    // 10 MB grows by a third on the way.
    if (Number(req.headers.get("content-length") ?? 0) > 14_500_000) throw new Trouble("too-big", "Files can be up to 10 MB.", 413);
    return this.pass(await this.call(`${this.repo}/git/blobs`, { method: "POST", body: req.body, headers: { "content-type": "application/json" } }), "application/json");
  }
  async history(path: string) {
    if (!okPath(path)) throw new Trouble("bad-request", "That path can't be used.", 400);
    return this.pass(await this.call(`${this.repo}/commits?sha=${encodeURIComponent(this.branch)}&path=${encodeURIComponent(path)}&per_page=30`), "application/json");
  }
  async old(path: string, commit: string) {
    if (!okPath(path) || !/^[0-9a-f]{40}$/.test(commit)) throw new Trouble("bad-request", "That path can't be used.", 400);
    const at = path.split("/").map(encodeURIComponent).join("/");
    return this.pass(await this.call(`${this.repo}/contents/${at}?ref=${commit}`, { headers: { accept: "application/vnd.github.raw+json" } }), "application/octet-stream");
  }

  /** Saves a batch on top of `base`. If GitHub has moved on since, nothing is written and the app has to merge first. */
  async commit(text: string) {
    if (text.length > 3_000_000) throw new Trouble("too-big", "That batch is too big.", 413);
    let body: { base?: unknown; note?: unknown; files?: unknown };
    try {
      body = JSON.parse(text);
    } catch {
      throw new Trouble("bad-request", "That request could not be read.", 400);
    }
    const { base, files } = body;
    if (typeof base !== "string" || !/^[0-9a-f]{40}$/.test(base) || !Array.isArray(files) || !files.length || files.length > 500) throw new Trouble("bad-request", "That batch isn't right.", 400);
    const tree = files.map((f: { path?: unknown; content?: unknown; sha?: unknown }) => {
      if (!okPath(f.path)) throw new Trouble("bad-request", "A file name in that batch can't be used.", 400);
      const entry = { path: f.path, mode: "100644", type: "blob" };
      if (typeof f.content === "string") return { ...entry, content: f.content };
      if (f.sha === null || (typeof f.sha === "string" && /^[0-9a-f]{40}$/.test(f.sha))) return { ...entry, sha: f.sha };
      throw new Trouble("bad-request", "That batch isn't right.", 400);
    });
    await this.mustBePrivate();
    await this.mustBeNarrow();
    if ((await this.ref()) !== base) throw new Trouble("moved", "The other device saved first.", 409);
    return { head: await this.save(base, tree, String(body.note ?? "Sync").slice(0, 100), this.branch) };
  }

  private async save(parent: string, tree: object[], message: string, branch: string) {
    const post = async (path: string, body: object) => (await (await this.call(this.repo + path, { method: "POST", body: JSON.stringify(body) })).json<{ sha: string }>()).sha;
    const treeSha = await post("/git/trees", { base_tree: parent, tree });
    const commit = await post("/git/commits", { message, tree: treeSha, parents: [parent] });
    // Never forced: if the other device got in between, GitHub refuses and nothing is lost.
    const res = await this.call(`${this.repo}/git/refs/heads/${encodeURIComponent(branch)}`, { method: "PATCH", body: JSON.stringify({ sha: commit, force: false }), ok: [409, 422] });
    if (!res.ok) throw new Trouble("moved", "The other device saved first.", 409);
    return commit;
  }

  /** Does everything a sync does, with a made-up note and a made-up file, on a branch of its own that is deleted again. Real notes aren't touched. */
  async selfTest() {
    await this.mustBePrivate();
    await this.mustBeNarrow();
    const start = await this.ref();
    const refs = `${this.repo}/git/refs`;
    const fail = (what: string) => new Trouble("test-failed", `The test with a made-up note failed: ${what}. Sync stays off, and your notes weren't sent.`, 502);
    const name = "Made-up test note é.md";
    const text = `# Made-up test note\n\nWritten by the sync test. Number ${crypto.randomUUID()}. Accents: é 音 🎚\n`;
    const drop = () => this.call(`${refs}/heads/${TEST_BRANCH}`, { method: "DELETE", ok: [404, 422] });
    await drop();
    await this.call(refs, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${TEST_BRANCH}`, sha: start }) });
    try {
      const file = { mode: "100644", type: "blob" };
      const one = await this.save(start, [{ ...file, path: name, content: text }], "Sync test with a made-up note", TEST_BRANCH);
      if ((await (await this.old(name, one)).text()) !== text) throw fail("it came back different");
      const blob = await (await this.call(`${this.repo}/git/blobs`, { method: "POST", body: JSON.stringify({ content: btoa("made-up file"), encoding: "base64" }) })).json<{ sha: string }>();
      if ((await (await this.file(blob.sha)).text()) !== "made-up file") throw fail("a file came back different");
      const two = await this.save(one, [{ ...file, path: name, sha: null }, { ...file, path: "Attachments/made-up.png", sha: blob.sha }], "Sync test: delete the made-up note, add a made-up file", TEST_BRANCH);
      const { tree } = await (await this.tree(two)).json<{ tree: { path: string; sha: string }[] }>();
      if (tree.some((f) => f.path === name) || !tree.some((f) => f.path === "Attachments/made-up.png" && f.sha === blob.sha)) throw fail("deleting or adding a file didn't work");
      // A save on top of an old version must be refused, or one device could write over the other.
      const refused = await this.save(one, [{ ...file, path: name, content: "too late" }], "Sync test: this one must be refused", TEST_BRANCH).then(() => false, (e) => e instanceof Trouble && e.code === "moved");
      if (!refused) throw fail("GitHub took a save that was out of date");
    } finally {
      await drop();
    }
    if ((await this.ref()) !== start) throw new Trouble("moved", "The other device saved during the test. Run it again.", 409);
    return { ok: true };
  }
}
