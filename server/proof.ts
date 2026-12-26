// Checks what the AI hands back against the pages it was given. Nothing here talks to the internet.
import type { Mark, Proof, SourceInfo } from "../src/research/types";

/** One page of a manual, or one web page. */
export interface Part {
  url: string;
  place?: string;
  text: string;
}
export interface Source extends SourceInfo {
  parts: Part[];
}

/** Letters and numbers only, so line breaks and curly quotes don't matter. Signs that change a number's meaning stay. */
export const plain = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2212\u2012-\u2014]/g, "-")
    .replace(/-(?!\d)|(?<=[\p{L}\d])-/gu, " ")
    .replace(/(?<=\d),(?=\d{3}\b)/g, "")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ")
    .replace(/[^\p{L}\p{N}.\-%]+/gu, "");

const cache = new WeakMap<Source, { all: string; ends: number[] }>();
function flat(s: Source) {
  let f = cache.get(s);
  if (!f) {
    let all = "";
    const ends = s.parts.map((p) => (all += plain(p.text)).length);
    cache.set(s, (f = { all, ends }));
  }
  return f;
}

/** Finds the exact words in a source. The page number comes from here, never from the AI. */
export function findQuote(sources: Source[], n: number, quote: string): Proof | undefined {
  const source = sources.find((s) => s.n === n);
  const want = plain(quote);
  if (!source || want.length < 8) return;
  const { all, ends } = flat(source);
  const at = all.indexOf(want);
  if (at < 0) return;
  const part = source.parts[ends.findIndex((e) => e > at)]!;
  return { source: n, url: linkTo(part, quote), place: part.place, quote: quote.replace(/\s+/g, " ").trim().slice(0, 400) };
}

function linkTo(part: Part, quote: string) {
  if (part.place || part.url.includes("#") || !/^https?:/.test(part.url)) return part.url;
  // Chrome jumps to these words on the page and marks them.
  const words = quote.replace(/[*_`#|[\]()]/g, " ").trim().split(/\s+/).slice(0, 6).join(" ");
  return `${part.url}#:~:text=${encodeURIComponent(words).replace(/-/g, "%2D").replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}

const NUMBER = /(?<![\p{L}\d.])(?<!\p{L}-)\d+(?:[.,]\d+)*/gu;
const numbers = (s: string) => [...s.normalize("NFKC").replace(/[\u2212\u2012-\u2014]/g, "-").matchAll(NUMBER)].map((m) => String(Number(m[0].replace(/,(?=\d{3}\b)/g, "").replace(",", ".")) || 0));
/** Every number in the text must also be in the words behind it. Numbers that are part of a name, such as LA-2A, don't count. */
export function numbersFit(text: string, quote: string, names = "") {
  const have = new Set([...numbers(quote), ...numbers(names), ...[...quote.matchAll(/\d+(?:\.\d+)?/g)].map((m) => String(Number(m[0])))]);
  return numbers(text).every((x) => have.has(x));
}

const MEASURED = /measur|analy[sz]er|plugin ?doctor|\btested\b|\bbench|null(?:s|ed)? test|we got|i got|reports? (?:a )?latency|reported latency/i;
export function markFor(source: SourceInfo, basis: string, quote: string): Mark {
  if (basis === "opinion") return "opinion";
  if (source.kind === "maker" || source.kind === "manual") return "maker";
  return basis === "measured" && MEASURED.test(quote) && /\d/.test(quote) ? "measured" : "guess";
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
/** plugins.example.co.uk and www.example.co.uk belong together. */
export const siteOf = (url: string) => {
  const p = hostOf(url).split(".");
  return p.slice(p.length > 2 && p.at(-2)!.length <= 3 && p.at(-1)!.length === 2 ? -3 : -2).join(".");
};
export const kindOf = (url: string, makers: Set<string>): SourceInfo["kind"] => {
  const site = siteOf(url);
  if (/^(youtube\.com|youtu\.be|vimeo\.com)$/.test(site)) return "video";
  // First, because users write in a maker's own forum too, and they aren't the maker.
  if (/reddit|gearspace|gearslutz|kvraudio|forum|community|vi-control|stackexchange|discourse/i.test(url)) return "forum";
  return makers.has(site) ? "maker" : "site";
};
/** Shops and forums never count as the maker, whatever the AI says. */
export const neverMaker = (url: string) =>
  /^(youtube|youtu|reddit|gearspace|kvraudio|manualslib|scribd|amazon|ebay|sweetwater|pluginboutique|thomann|thomannmusic|guitarcenter|wikipedia|archive|facebook|github|audiofanzine|musicradar|soundonsound|vintageking|bhphotovideo|musiciansfriend|audiodeluxe|pluginfox|everyplugin|splice|medium|blogspot|wordpress)\./.test(siteOf(url));

const tokens = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const squeeze = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/**
 * True when the text is about this plugin. The whole name is best. Makers also spell long names their own way ("Buss" and "Bus"),
 * so for a name of three or more words, most of them is enough. Short names such as "Pro-X 4" have to be exact.
 */
export const mentions = (text: string, name: string) => {
  if (squeeze(text).includes(squeeze(name))) return true;
  const words = tokens(name).filter((w) => w.length > 1);
  if (words.length < 3) return false;
  const have = new Set(tokens(text));
  const digits = words.filter((w) => /\d/.test(w));
  return digits.every((w) => have.has(w)) && words.filter((w) => have.has(w)).length / words.length >= 0.6;
};

/** Links on a page that look like a manual, best first. */
export function manualLinks(html: string, base: string, name: string): string[] {
  const found = new Map<string, number>();
  const want = tokens(name);
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'<>]+)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) {
    const words = m[2]!.replace(/<[^>]*>/g, " ");
    let url: URL;
    try {
      url = new URL(m[1]!.replaceAll("&amp;", "&"), base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    url.hash = "";
    const both = `${url.pathname} ${words}`.toLowerCase();
    let score = 0;
    if (/manual|user[\s_-]*guide|owner'?s|documentation|handbook/.test(both)) score += 5;
    else if (!/\.pdf$/i.test(url.pathname)) continue;
    if (/\.pdf$/i.test(url.pathname)) score += 4;
    if (/licen|eula|privacy|terms|warranty|install|release.?notes|catalog/.test(both)) score -= 6;
    score += want.filter((w) => both.includes(w)).length * 2;
    if (score > 0) found.set(url.href, Math.max(score, found.get(url.href) ?? 0));
  }
  return [...found].sort((a, b) => b[1] - a[1]).map(([u]) => u).slice(0, 5);
}

/** Other pages of the same online manual. */
export function morePages(html: string, base: string): string[] {
  const dir = base.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
  if (new URL(dir).pathname.split("/").filter(Boolean).length < 2) return [];
  const out = new Set<string>();
  for (const m of html.matchAll(/href\s*=\s*["']([^"'<>]+)["']/gi)) {
    try {
      const u = new URL(m[1]!.replaceAll("&amp;", "&"), base);
      u.hash = "";
      if (u.href.startsWith(dir) && u.href !== base && !/\.(?:png|jpe?g|gif|svg|css|js|zip|exe|dmg|ico|xml|webp)$/i.test(u.pathname)) out.add(u.href);
    } catch {
      // Not a link.
    }
  }
  return [...out].slice(0, 15);
}

/** One manual can cover a hundred plugins. This keeps the run of pages that names this one the most. */
export function rightPages(parts: Part[], name: string, max: number): { parts: Part[]; cut: boolean } {
  const total = parts.reduce((n, p) => n + p.text.length, 0);
  if (total <= max) return { parts, cut: false };
  const count = (want: string) => parts.map((p) => squeeze(p.text).split(want).length - 1);
  let hits = count(squeeze(name));
  if (!hits.some(Boolean)) hits = count(tokens(name).sort((a, b) => b.length - a.length)[0] ?? name);
  let [best, from, to] = [-1, 0, 0];
  for (let a = 0, b = 0, size = 0, n = 0; b < parts.length; b++) {
    size += parts[b]!.text.length;
    n += hits[b]!;
    for (; size > max && a < b; a++) {
      size -= parts[a]!.text.length;
      n -= hits[a]!;
    }
    if (n > best) [best, from, to] = [n, a, b];
  }
  return { parts: parts.slice(from, to + 1).map((p) => ({ ...p, text: p.text.slice(0, max) })), cut: true };
}

/** Hides anything that looks like a serial number or a key. */
export const hideSerials = (s: string) => s.replace(/\b[A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8}){2,}\b/gi, (m) => (/\d/.test(m) ? "[hidden]" : m)).replace(/\b(?:sk-|tvly-|gh[pousr]_|github_pat_)[\w-]{8,}/g, "[hidden]");
