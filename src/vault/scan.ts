// Finds headings, tags and links in a note, and skips code.
export interface Heading {
  level: number;
  text: string;
  pos: number;
}

const blank = (s: string) => s.replace(/[^\n]/g, " ");

/** Same length as the text, with code blanked out, so positions still match. */
export function maskCode(text: string) {
  if (!text.includes("`") && !text.includes("~~~")) return text;
  return text
    .replace(/^( {0,3})(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|$(?![\s\S]))|$(?![\s\S]))/gm, blank)
    .replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, blank);
}

export function headings(body: string): Heading[] {
  return [...maskCode(body).matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*$/gm)].map((m) => ({
    level: m[1]!.length,
    text: body.slice(m.index, m.index + m[0].length).replace(/^#+[ \t]+/, "").replace(/[ \t]+#+[ \t]*$/, "").trim(),
    pos: m.index,
  }));
}

export const isTag = (s: string) => /^[\p{L}\p{N}_/-]+$/u.test(s) && /[^\d/]/.test(s);

export function inlineTags(body: string) {
  return [...maskCode(body).matchAll(/(?<=^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]!).filter(isTag);
}

export function blockIds(body: string) {
  return [...maskCode(body).matchAll(/(?:^|\s)\^([A-Za-z0-9-]+)[ \t]*$/gm)].map((m) => ({ id: m[1]!, pos: m.index }));
}

/** Where a [[Note#Part]] link points inside the text, or -1. */
export function findPart(body: string, part: string) {
  const want = part.split("#").at(-1)!.trim();
  if (want.startsWith("^")) {
    const b = blockIds(body).find((x) => x.id.toLowerCase() === want.slice(1).toLowerCase());
    return b ? body.lastIndexOf("\n", b.pos) + 1 : -1;
  }
  // Names in links can't hold every character a heading can, so compare without them.
  const plain = (s: string) => s.toLowerCase().replace(/[#|^:%[\]\\]/g, " ").replace(/\s+/g, " ").trim();
  return headings(body).find((h) => plain(h.text) === plain(want))?.pos ?? -1;
}

/** The text a [[Note#Part]] embed shows: a heading with everything under it, or one block. Null when it isn't there. */
export function partOf(body: string, part: string): string | null {
  const from = findPart(body, part);
  if (from < 0) return null;
  if (part.split("#").at(-1)!.trim().startsWith("^")) {
    const start = body.lastIndexOf("\n\n", from) + 1;
    const stop = body.indexOf("\n\n", from);
    const block = body.slice(start, stop < 0 ? body.length : stop);
    // In a list, the block is only that line.
    const own = /^\s*([-*+]|\d+[.)])\s/.test(body.slice(from)) ? body.slice(from).split("\n")[0]! : block;
    return own.trim().replace(/\s\^[A-Za-z0-9-]+$/, "");
  }
  const all = headings(body);
  const i = all.findIndex((h) => h.pos === from);
  const end = all.slice(i + 1).find((h) => h.level <= all[i]!.level)?.pos ?? body.length;
  return body.slice(from, end);
}

/** Rewrites link targets. `to` gets the target as written and returns the new one, or undefined to leave it. */
export function rewriteLinks(text: string, to: (target: string) => string | undefined) {
  const masked = maskCode(text);
  let out = "";
  let last = 0;
  for (const m of masked.matchAll(/\[\[([^#|\\[\]\n]+)([^[\]\n]*)\]\]/g)) {
    const written = m[1]!.trim();
    const next = to(written);
    if (next === undefined || next === written) continue;
    out += `${text.slice(last, m.index)}[[${next}${m[2]}]]`;
    last = m.index + m[0].length;
  }
  return out + text.slice(last);
}

/** Things that must not be kept in notes. Catches common shapes, not everything. */
export function looksSecret(text: string): boolean {
  if (/sk-ant-[\w-]{8,}|tvly-[\w-]{8,}|github_pat_\w{16,}|gh[pousr]_\w{16,}|-----BEGIN [A-Z ]*PRIVATE KEY/.test(text)) return true;
  if (/\b(?:serial(?: number| no\.?)?|licen[cs]e (?:key|code)|activation (?:key|code)|password)[ \t]*[:=][ \t]*(?=\S*\d)\S{6,}/i.test(text)) return true;
  return [...text.matchAll(/(?<![\w-])[A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8}){3,}(?![\w-])/g)].some((m) => /\d/.test(m[0]) && /[A-Z]/.test(m[0]));
}
