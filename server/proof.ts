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
export const clean = (s: unknown, max = 600) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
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
  if (source.kind === "note") return "mine";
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

/** Every normal link on a page. Some sites write href=/page with no quote marks, and that counts too. */
export function linksIn(html: string, base: string): { url: URL; words: string }[] {
  const out: { url: URL; words: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))[^>]*>([\s\S]{0,400}?)<\/a>/gi)) {
    try {
      const url = new URL((m[1] ?? m[2] ?? m[3] ?? "").replaceAll("&amp;", "&").trim(), base);
      if (!/^https?:$/.test(url.protocol)) continue;
      url.hash = "";
      out.push({ url, words: m[4]!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() });
    } catch {
      // Not a link.
    }
  }
  return out;
}

/** Links on a page that look like a manual, best first. */
export function manualLinks(html: string, base: string, name: string): string[] {
  const found = new Map<string, number>();
  const want = tokens(name);
  for (const { url, words } of linksIn(html, base)) {
    const both = `${url.pathname} ${words}`.toLowerCase();
    let score = 0;
    if (/manual|user[\s_-]*guide|owner'?s|documentation|handbook/.test(both) || /^(?:docs|manuals?)\./.test(url.hostname)) score += 5;
    else if (!/\.pdf$/i.test(url.pathname)) continue;
    if (/\.pdf$/i.test(url.pathname)) score += 4;
    if (/licen|eula|privacy|terms|warranty|install|release.?notes|catalog/.test(both)) score -= 6;
    score += want.filter((w) => both.includes(w)).length * 2;
    if (score > 0) found.set(url.href, Math.max(score, found.get(url.href) ?? 0));
  }
  return [...found].sort((a, b) => b[1] - a[1]).map(([u]) => u).slice(0, 5);
}

const NOT_MANUAL = /\/(?:print|search|tags?|categor(?:y|ies)|site-notices|legal|privacy|license-information|login|account|cart)(?:[/.]|$)|\.(?:png|jpe?g|gif|svg|css|js|zip|exe|dmg|pkg|ico|xml|webp|webmanifest|mp[34]|pdf)$/i;
const LANGUAGE = /\/(?:de|fr|es|it|ja|jp|ko|zh|pt|ru|nl)(?:[-_][a-z]{2,4})?\//i;

/**
 * An online manual is often many pages. This finds the folder they share and every page in it, from any one page.
 * The folder is the one named after the product, or else the closest one above this page that holds at least three other pages.
 */
export function manualTree(html: string, page: string, name = ""): { root: string; pages: string[] } {
  const here = new URL(page);
  here.hash = here.search = "";
  const all = new Map<string, URL>();
  for (const { url } of linksIn(html, page)) {
    url.search = "";
    if (url.origin === here.origin && !NOT_MANUAL.test(url.pathname) && !(LANGUAGE.test(url.pathname) && !LANGUAGE.test(here.pathname))) all.set(url.href.replace(/\/$/, ""), url);
  }
  all.delete(here.href.replace(/\/$/, ""));
  const steps = here.pathname.replace(/[^/]*$/, "").split("/").filter(Boolean);
  // The top of a whole site is never a manual, unless the site is only for manuals.
  const lowest = /^(?:docs?|manuals?|help|support|kb)\./i.test(here.hostname) ? 0 : 1;
  const named = steps.findIndex((s) => squeeze(s).length > 2 && (squeeze(name).startsWith(squeeze(s)) || (name && squeeze(s).startsWith(squeeze(name)))));
  for (const n of [...(named >= 0 ? [named + 1] : []), ...steps.map((_, i) => steps.length - i), 0].filter((n) => n >= lowest)) {
    const root = `${here.origin}/${steps.slice(0, n).map((s) => `${s}/`).join("")}`;
    const pages = [...all.values()].filter((u) => u.href.startsWith(root)).map((u) => u.href);
    if (pages.length >= (n === named + 1 && named >= 0 ? 1 : 3)) return { root, pages };
  }
  return { root: "", pages: [] };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", deg: "°", times: "×", minus: "−", plusmn: "±", micro: "µ", infin: "∞" };
const decode = (s: string) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, n) => (n ? (ENTITIES[n] ?? m) : String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : Number.parseInt(x, 16)))));
/** The words of a web page. Headings get a # in front, so they can be told apart. */
export function pageText(html: string): { title: string; text: string } {
  const title = decode(/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? "").trim();
  const h1 = decode((/<h1\b[^>]*>([\s\S]{0,300}?)<\/h1>/i.exec(html)?.[1] ?? "").replace(/<[^>]*>/g, "")).trim();
  let s = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|svg|noscript|template|nav|footer)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1\s*>/i.exec(s)?.[2];
  if (main && main.length > 200) s = main;
  s = s.replace(/\s+/g, " ").replace(/<h([1-6])\b[^>]*>/gi, "\n# ").replace(/<\/t[dh]\s*>/gi, " | ").replace(/<\/?(?:p|div|li|ul|ol|tr|table|h[1-6]|br|section|dt|dd|blockquote|pre)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "");
  const text = decode(s).replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n[ \n]*/g, "\n").trim();
  return { title: h1 || title, text };
}

/** Headings in the manual that no control on the list is named after. A good place to look for missed ones. */
export function loneHeadings(parts: Part[], names: string[]): string[] {
  const have = names.map(squeeze);
  const out = new Set<string>();
  for (const p of parts) for (const m of p.text.matchAll(/^# (.{2,60})$/gm)) if (!have.some((n) => n && (n.includes(squeeze(m[1]!)) || squeeze(m[1]!).includes(n)))) out.add(m[1]!.trim());
  return [...out].slice(0, 150);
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

/** Numbers with a unit that no source gives are taken out, so a made-up one can't pass for a fact. */
export function noInvented(text: string, known: string) {
  const flat = (s: string) => s.replace(/[−–]/g, "-").replace(/\s+/g, "").toLowerCase();
  const have = flat(known);
  return text.replace(/(?<![\w.])[-+−–±~]?\d+(?:[.,]\d+)?(?:\s*(?:-|–|to)\s*[-+]?\d+(?:[.,]\d+)?)?\s*(?:ms|milliseconds?|seconds?|sec|s|k?hz|db(?:fs)?|%|:\s*1|samples?)(?![\w])/gi, (m) => {
    const bare = flat(m).replace(/^[+±~]/, "");
    if (/^-?0(?:\.0+)?(?:db|dbfs|%|ms|s)$|^100%$/.test(bare)) return m;
    // "10 ms" isn't backed up by "110 ms".
    const at = have.indexOf(bare);
    return at >= 0 && !/[\d.]/.test(have[at - 1] ?? "") ? m : "(set by testing)";
  }).replace(/(\(set by testing\))(?:\s*(?:,|to|or|and|-)?\s*\(set by testing\))+/g, "$1");
}
