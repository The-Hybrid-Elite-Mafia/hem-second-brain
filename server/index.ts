import { Gate, sha256 } from "./gate";
import { Desk } from "./desk";
import { GitHub } from "./github";
import { Trouble } from "./trouble";

export { Desk, Gate };

export interface Env {
  ASSETS: Fetcher;
  GATE: DurableObjectNamespace<Gate>;
  DESK: DurableObjectNamespace<Desk>;
  NOTES_REPO: string;
  /** Added by hand in Cloudflare. */
  ACCESS_KEY?: string;
  GITHUB_TOKEN?: string;
  ANTHROPIC_API_KEY?: string;
  TAVILY_API_KEY?: string;
  /** Only for tests. */
  GITHUB_API?: string;
  CLAUDE_API?: string;
  TAVILY_API?: string;
  NOTES_BRANCH?: string;
}

const COOKIE = "__Host-hem";
const SAFE = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const json = (body: unknown, status = 200, more: Record<string, string> = {}) => Response.json(body, { status, headers: { ...SAFE, ...more } });
const cookie = (value: string, age: number) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
const SHORTEST_KEY = 20;

export default {
  async fetch(req, env): Promise<Response> {
    try {
      const url = new URL(req.url);
      if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
      return await api(req, url, env);
    } catch (e) {
      if (e instanceof Trouble) return json({ error: e.code, message: e.message }, e.status);
      // The details stay here. They could hold something private.
      console.error("api error", e instanceof Error ? e.name : "unknown");
      return json({ error: "server", message: "The app's server had a problem. Your notes on this device are safe." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

/** One person's address. An IPv6 home gets a whole block of addresses, so count the block. */
function who(req: Request) {
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
}

async function api(req: Request, url: URL, env: Env): Promise<Response> {
  const route = `${req.method} ${url.pathname.slice(4)}`;
  // Only this app's own pages may change anything.
  if (req.method !== "GET" && req.headers.get("origin") !== url.origin) throw new Trouble("origin", "This request didn't come from the app.", 403);

  const key = env.ACCESS_KEY?.trim() ?? "";
  const ready = key.length >= SHORTEST_KEY && Boolean(env.GITHUB_TOKEN);
  const gate = env.GATE.get(env.GATE.idFromName("gate"));
  const keyId = key ? await sha256(`hem:${key}`) : "";
  const token = new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(req.headers.get("cookie") ?? "")?.[1];

  if (route === "GET /status") {
    const loggedIn = ready && token ? await gate.check(token, keyId) : false;
    const research = Boolean(env.ANTHROPIC_API_KEY && env.TAVILY_API_KEY);
    return json({ ready, loggedIn, research, ...(!ready && { missing: [!key ? "ACCESS_KEY" : key.length < SHORTEST_KEY ? "ACCESS_KEY is too short" : "", env.GITHUB_TOKEN ? "" : "GITHUB_TOKEN"].filter(Boolean) }) });
  }
  if (!ready) throw new Trouble("not-ready", "Sync isn't set up in Cloudflare yet.", 503);

  if (route === "POST /login") {
    const body = await req.text();
    if (body.length > 2000) throw new Trouble("bad-request", "That is too long to be the key.", 400);
    let typed = "";
    try {
      typed = String((JSON.parse(body) as { key?: unknown }).key ?? "").trim();
    } catch {
      throw new Trouble("bad-request", "That request could not be read.", 400);
    }
    // Comparing fingerprints takes the same time however close the guess is.
    const right = same(await sha256(`hem:${typed}`), keyId);
    const r = await gate.login(who(req), right, keyId);
    if ("waitMs" in r) {
      const minutes = Math.ceil(r.waitMs / 60_000);
      return json({ error: "wait", message: `Too many wrong tries. Wait ${minutes} ${minutes === 1 ? "minute" : "minutes"}, then try again.` }, 429, { "retry-after": String(Math.ceil(r.waitMs / 1000)) });
    }
    if ("left" in r) return json({ error: "wrong-key", message: `That isn't the access key. ${r.left === 0 ? "Wait 15 minutes before trying again." : `${r.left} ${r.left === 1 ? "try" : "tries"} left.`}` }, 401);
    return json({ ok: true }, 200, { "set-cookie": cookie(r.token, 400 * 86400) });
  }

  if (!token || !(await gate.check(token, keyId))) throw new Trouble("login", "Log in again to sync.", 401);
  if (route === "POST /logout") {
    await gate.logout(token);
    return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
  }
  if (route === "POST /logout-all") {
    await gate.logoutAll();
    return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
  }

  const asked = /^\/api\/research\/([a-z]+)(?:\/([0-9a-f-]{36}))?$/.exec(url.pathname);
  if (asked) {
    // Looking never changes anything, and changing something is never a plain link.
    const looking = ["usage", "jobs", "job"].includes(asked[1]!);
    if (looking !== (req.method === "GET")) throw new Trouble("not-found", "There is nothing here.", 404);
    if (["start", "pick", "modules", "again"].includes(asked[1]!) && !(env.ANTHROPIC_API_KEY && env.TAVILY_API_KEY)) throw new Trouble("not-ready", "Research needs its two keys in Cloudflare first.", 503);
    let body: Record<string, unknown> = { id: asked[2] };
    if (!looking) {
      const sent = await req.text();
      if (sent.length > 30_000) throw new Trouble("bad-request", "That's too much to send in one go.", 400);
      try {
        body = { ...(JSON.parse(sent) as Record<string, unknown>) };
      } catch {
        throw new Trouble("bad-request", "That request could not be read.", 400);
      }
    }
    const r = await env.DESK.get(env.DESK.idFromName("desk")).call(asked[1]!, body);
    return new Response(r.json, { status: r.status, headers: { ...SAFE, "content-type": "application/json" } });
  }

  const hub = new GitHub(env, gate);
  const sha = /^\/api\/vault\/(tree|zip|file)\/([0-9a-f]{40})$/.exec(url.pathname);
  if (req.method === "GET" && sha) {
    await hub.mustBePrivate(true);
    return sha[1] === "tree" ? hub.tree(sha[2]!) : sha[1] === "zip" ? hub.zip(sha[2]!) : hub.file(sha[2]!);
  }
  switch (route) {
    case "GET /vault/head":
      return json(await hub.head());
    case "POST /vault/blob":
      await hub.mustBePrivate();
      return hub.addFile(req);
    case "POST /vault/commit":
      return json(await hub.commit(await req.text()));
    case "POST /vault/selftest":
      return json(await hub.selfTest());
    case "GET /vault/history":
      await hub.mustBePrivate(true);
      return hub.history(url.searchParams.get("path") ?? "");
    case "GET /vault/old":
      await hub.mustBePrivate(true);
      return hub.old(url.searchParams.get("path") ?? "", url.searchParams.get("commit") ?? "");
  }
  throw new Trouble("not-found", "There is nothing here.", 404);
}

function same(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return diff === 0;
}
