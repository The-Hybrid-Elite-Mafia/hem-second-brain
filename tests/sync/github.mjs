// A stand-in for GitHub with the same answers and refusals, for tests only. Everything is in memory.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
const { zipSync } = createRequire(import.meta.url)("fflate");

const sha = (type, data) => createHash("sha1").update(`${type} ${data.length}\0`).update(data).digest("hex");
// Fake keys are put together here, so nothing shaped like a real key is ever in the repo.
export const fakeGitHubKey = (word) => ["github", "pat", word.padEnd(20, "0")].join("_");
export const TOKEN = fakeGitHubKey("madeup");

export async function startGitHub(port) {
  const s = {};
  const reset = () => {
    Object.assign(s, { blobs: new Map(), trees: new Map(), commits: new Map(), refs: new Map(), private: true, others: [], down: false, log: [], expires: "2027-12-01 10:00:00 UTC" });
    const tree = putTree(new Map([["README.md", put(Buffer.from("# made-up repo\n"))]]));
    s.refs.set("main", putCommit(tree, [], "start"));
    s.first = s.refs.get("main");
  };
  const put = (data) => (s.blobs.set(sha("blob", data), data), sha("blob", data));
  const putTree = (files) => {
    const id = sha("tree", Buffer.from(JSON.stringify([...files].sort())));
    s.trees.set(id, files);
    return id;
  };
  const putCommit = (tree, parents, message) => {
    const at = new Date().toISOString();
    const id = sha("commit", Buffer.from(JSON.stringify([tree, parents, message, at, s.commits.size])));
    s.commits.set(id, { tree, parents, message, at });
    return id;
  };
  s.reset = reset;
  s.files = (ref = "main") => Object.fromEntries([...s.trees.get(s.commits.get(s.refs.get(ref)).tree)].map(([p, b]) => [p, s.blobs.get(b).toString()]));
  s.bytes = (path) => s.blobs.get(s.trees.get(s.commits.get(s.refs.get("main")).tree).get(path));
  s.push = (files, message = "other device") => {
    const tree = new Map(s.trees.get(s.commits.get(s.refs.get("main")).tree));
    for (const [p, t] of Object.entries(files)) t === null ? tree.delete(p) : tree.set(p, put(Buffer.from(t)));
    s.refs.set("main", putCommit(putTree(tree), [s.refs.get("main")], message));
  };
  reset();

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = new URL(req.url, "http://x");
    const path = decodeURIComponent(url.pathname);
    s.log.push(`${req.method} ${path}`);
    const send = (code, body, type = "application/json") => {
      res.writeHead(code, { "content-type": type, "github-authentication-token-expiration": s.expires });
      res.end(Buffer.isBuffer(body) ? body : typeof body === "string" ? body : JSON.stringify(body));
    };
    if (s.down) return send(503, {});
    if (req.headers.authorization !== `Bearer ${TOKEN}` && !req.headers.authorization?.startsWith("Bearer github_pat_other")) return send(401, { message: "Bad credentials" });
    if (path === "/user/repos") return send(200, [{ full_name: "The-Hybrid-Elite-Mafia/hem-second-brain-notes" }, ...s.others.map((full_name) => ({ full_name }))]);
    const m = /^\/repos\/The-Hybrid-Elite-Mafia\/hem-second-brain-notes(.*)$/.exec(path);
    if (!m) return send(404, { message: "Not Found" });
    const r = m[1];
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const raw = String(req.headers.accept).includes("raw");
    let x;
    if (r === "") return send(200, { private: s.private, default_branch: "main" });
    if ((x = /^\/git\/ref\/heads\/(.+)$/.exec(r))) return s.refs.has(x[1]) ? send(200, { object: { sha: s.refs.get(x[1]) } }) : send(404, {});
    if (r === "/git/refs") {
      const name = body.ref.replace("refs/heads/", "");
      if (s.refs.has(name)) return send(422, { message: "Reference already exists" });
      s.refs.set(name, body.sha);
      return send(201, { object: { sha: body.sha } });
    }
    if ((x = /^\/git\/refs\/heads\/(.+)$/.exec(r))) {
      if (req.method === "DELETE") return s.refs.delete(x[1]) ? send(204, "") : send(422, { message: "Reference does not exist" });
      if (body.force !== false) return send(500, "forced");
      if (!s.commits.get(body.sha).parents.includes(s.refs.get(x[1]))) return send(422, { message: "Update is not a fast forward" });
      s.refs.set(x[1], body.sha);
      return send(200, { object: { sha: body.sha } });
    }
    if (r === "/git/blobs") return send(201, { sha: put(Buffer.from(body.content, body.encoding === "base64" ? "base64" : "utf8")) });
    if ((x = /^\/git\/blobs\/(\w+)$/.exec(r))) return s.blobs.has(x[1]) && raw ? send(200, s.blobs.get(x[1]), "application/octet-stream") : send(404, {});
    if (r === "/git/trees") {
      const tree = new Map(s.trees.get(s.commits.get(body.base_tree)?.tree ?? body.base_tree));
      for (const e of body.tree) {
        if (e.sha === null) {
          if (!tree.delete(e.path)) return send(422, { message: "GitRPC::BadObjectState" });
        } else tree.set(e.path, e.sha ?? put(Buffer.from(e.content)));
      }
      return send(201, { sha: putTree(tree) });
    }
    if ((x = /^\/git\/trees\/(\w+)$/.exec(r))) return send(200, { truncated: false, tree: [...s.trees.get(s.commits.get(x[1])?.tree ?? x[1])].map(([p, b]) => ({ path: p, type: "blob", sha: b })) });
    if (r === "/git/commits") return send(201, { sha: putCommit(body.tree, body.parents, body.message) });
    if ((x = /^\/zipball\/(\w+)$/.exec(r))) return send(200, Buffer.from(zipSync(Object.fromEntries([...s.trees.get(s.commits.get(x[1]).tree)].map(([p, b]) => [`made-up-${x[1].slice(0, 7)}/${p}`, new Uint8Array(s.blobs.get(b))])))), "application/zip");
    if (r === "/commits") {
      const out = [];
      const want = url.searchParams.get("path");
      for (let id = s.refs.get(url.searchParams.get("sha")); id; id = s.commits.get(id).parents[0]) {
        const c = s.commits.get(id);
        const before = c.parents[0] && s.trees.get(s.commits.get(c.parents[0]).tree).get(want);
        if (s.trees.get(c.tree).get(want) !== before) out.push({ sha: id, commit: { message: c.message, committer: { date: c.at } } });
      }
      return send(200, out);
    }
    if ((x = /^\/contents\/(.+)$/.exec(r))) {
      const b = s.trees.get(s.commits.get(url.searchParams.get("ref"))?.tree)?.get(x[1]);
      return b && raw ? send(200, s.blobs.get(b), "application/octet-stream") : send(404, {});
    }
    send(404, { message: `the stand-in has no ${r}` });
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  s.close = () => server.close();
  return s;
}
