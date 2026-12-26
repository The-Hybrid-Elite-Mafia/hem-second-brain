// Everything that reads the internet: Tavily for searching and reading pages, and the app itself for manuals.
import { getDocumentProxy } from "unpdf";
import type { Env } from "./index";
import { Trouble } from "./trouble";
import type { Money } from "./money";
import { manualTree, pageText, type Part } from "./proof";

export interface Found {
  title: string;
  url: string;
  content: string;
}
const BIGGEST = 20_000_000;
const AGENT = "Mozilla/5.0 (compatible; HEM-Second-Brain/1.0)";

export class Web {
  private api: string;
  private test: boolean;
  constructor(private env: Env, private money: Money, private signal: AbortSignal) {
    this.test = Boolean(env.TAVILY_API);
    this.api = env.TAVILY_API ?? "https://api.tavily.com";
  }

  private async tavily<T>(path: string, body: unknown, seconds: number): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.api + path, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.env.TAVILY_API_KEY!.trim()}` },
        body: JSON.stringify(body),
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(seconds * 1000)]),
      });
    } catch {
      if (this.signal.aborted) throw new Trouble("stopped", "Stopped.", 499);
      throw new Trouble("search-down", "The web search isn't answering right now. Try again in a few minutes.", 503);
    }
    if (res.ok) return res.json<T>();
    await res.body?.cancel();
    if (res.status === 401) throw new Trouble("search-key", "The web search didn't accept its key. Check TAVILY_API_KEY in Cloudflare.", 502);
    if (res.status === 432 || res.status === 433) throw new Trouble("searches", "This month's free web searches are used up. Nothing was bought.", 402);
    throw new Trouble("search-down", "The web search is having trouble. Try again in a few minutes.", 503);
  }

  async search(query: string, o: { deep?: boolean; max?: number; only?: string[] } = {}): Promise<Found[]> {
    const held = this.money.holdCredits(o.deep ? 2 : 1);
    try {
      const r = await this.tavily<{ results?: Found[] }>("/search", { query: query.slice(0, 380), search_depth: o.deep ? "advanced" : "basic", max_results: o.max ?? 8, ...(o.only && { include_domains: o.only }) }, 40);
      return (r.results ?? []).filter((x) => this.allowed(x.url)).map((x) => ({ title: String(x.title ?? x.url).slice(0, 200), url: x.url, content: String(x.content ?? "") }));
    } catch (e) {
      this.money.settleCredits(held, 0);
      throw e;
    }
  }

  /** Whole pages, as text. Pages that can't be read are left out. */
  async read(urls: string[]): Promise<Map<string, string>> {
    const list = [...new Set(urls)].filter((u) => this.allowed(u)).slice(0, 20);
    if (!list.length) return new Map();
    const held = this.money.holdCredits(Math.ceil(list.length / 5));
    try {
      const r = await this.tavily<{ results?: { url: string; raw_content?: string | null }[] }>("/extract", { urls: list, extract_depth: "basic", format: "markdown", timeout: 25 }, 60);
      const got = new Map((r.results ?? []).filter((x) => x.raw_content && list.includes(x.url)).map((x) => [x.url, x.raw_content!]));
      this.money.settleCredits(held, Math.ceil(got.size / 5));
      return got;
    } catch (e) {
      this.money.settleCredits(held, 0);
      throw e;
    }
  }

  /** Only normal public web addresses. */
  allowed(url: string) {
    try {
      const u = new URL(url);
      if (this.test) return /^https?:$/.test(u.protocol);
      return u.protocol === "https:" && !u.port && /\.[a-z]{2,}$/i.test(u.hostname) && !/\.(?:local|internal|localhost)$/i.test(u.hostname);
    } catch {
      return false;
    }
  }

  private async get(url: string) {
    if (!this.allowed(url)) return;
    try {
      const res = await fetch(url, { headers: { "user-agent": AGENT, accept: "text/html,application/pdf,*/*" }, signal: AbortSignal.any([this.signal, AbortSignal.timeout(30_000)]) });
      if (!res.ok || !res.body || Number(res.headers.get("content-length") ?? 0) > BIGGEST || !this.allowed(res.url)) {
        await res.body?.cancel();
        return;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        if ((size += c.length) > BIGGEST) return;
        chunks.push(c);
      }
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.length;
      }
      return { bytes, url: res.url, pdf: new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-" };
    } catch {
      if (this.signal.aborted) throw new Trouble("stopped", "Stopped.", 499);
    }
  }

  /** The page's own code, for finding links in it. */
  async html(url: string) {
    const r = await this.get(url);
    return r && !r.pdf ? { html: new TextDecoder().decode(r.bytes), url: r.url } : undefined;
  }

  /** The first page of a manual: a whole PDF, or one web page and the addresses of the others that belong to it. */
  async manual(url: string, name: string, careful = false): Promise<{ parts: Part[]; root: string; more: string[] }> {
    const r = careful ? undefined : await this.get(url);
    if (r?.pdf) {
      const parts = await pdfPages(r.bytes, url).catch(() => []);
      if (parts.length) return { parts, root: "", more: [] };
    } else if (r) {
      const html = new TextDecoder().decode(r.bytes);
      const { root, pages } = manualTree(html, r.url, name);
      const { title, text } = pageText(html);
      if (text.length > 300) return { parts: [{ url: r.url, place: title, text }], root, more: pages };
      if (pages.length) return { parts: [], root, more: [r.url, ...pages] };
    }
    const texts = await this.read([url]);
    return { parts: [...texts].map(([u, text]) => ({ url: u, text })), root: "", more: [] };
  }

  /** More pages of the same online manual. Reading them here is free. The search service only gets the ones that won't open. */
  async pages(urls: string[], root: string, name: string): Promise<{ parts: Part[]; more: string[]; failed: string[] }> {
    const got = new Map<string, Part>();
    const more = new Set<string>();
    const failed: string[] = [];
    const queue = [...urls];
    // Cloudflare allows six open connections at once.
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        for (let url = queue.shift(); url; url = queue.shift()) {
          const r = await this.html(url);
          const page = r && pageText(r.html);
          if (page && page.text.length > 100) got.set(url, { url: r.url, place: page.title, text: page.text });
          else failed.push(url);
          if (r) for (const u of manualTree(r.html, r.url, name).pages) if (u.startsWith(root)) more.add(u);
        }
      }),
    );
    if (failed.length) for (const [u, text] of await this.read(failed)) got.set(u, { url: u, place: /^#+ (.{2,80})$/m.exec(text)?.[1], text });
    return { parts: urls.flatMap((u) => got.get(u) ?? []), more: [...more], failed: failed.filter((u) => !got.has(u)) };
  }
}

export async function pdfPages(bytes: Uint8Array, url: string): Promise<Part[]> {
  const pdf = await getDocumentProxy(bytes);
  const parts: Part[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 700); n++) {
    const page = await pdf.getPage(n);
    const { items } = await page.getTextContent();
    const text = items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
    if (text.trim()) parts.push({ url: `${url}#page=${n}`, place: `page ${n}`, text });
    page.cleanup();
  }
  return parts;
}
