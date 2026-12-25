import { parseDocument } from "yaml";

/** Splits a note into its properties block (kept byte for byte) and the text under it. */
export function splitNote(text: string): { head: string; body: string } {
  const m = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  return m ? { head: m[0], body: text.slice(m[0].length) } : { head: "", body: text };
}

/** Reads the properties for display. Broken YAML gives an empty result and is never "fixed". */
export function readFields(head: string): Record<string, unknown> {
  const yaml = head.replace(/^\uFEFF?---[ \t]*\r?\n/, "").replace(/---[ \t]*(?:\r?\n)?$/, "");
  const doc = parseDocument(yaml);
  if (doc.errors.length) return {};
  const value: unknown = doc.toJS();
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Changes only the `updated` line. Everything else in the block stays as it was. */
export function stampUpdated(head: string, now: Date) {
  return head.replace(/^updated:[^\r\n]*/m, `updated: ${localTime(now)}`);
}

export function localTime(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export const titleOf = (path: string) => path.replace(/^.*\//, "").replace(/\.md$/i, "");

export function linkTarget(inside: string) {
  const [target = "", shown] = inside.split("|", 2);
  return { note: target.split("#", 1)[0]!.trim(), shown: shown?.trim() || undefined };
}

/** Characters that break links in Obsidian or are not allowed in Windows file names. */
export const isGoodName = (name: string) =>
  name.trim() !== "" && !/[#|^:<>"/\\?*[\]]|%%|[. ]$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name);

export interface NoteRef {
  path: string;
  title: string;
  aliases: string[];
}

export function toRef(path: string, text: string): NoteRef {
  const { aliases } = readFields(splitNote(text).head);
  return { path, title: titleOf(path), aliases: Array.isArray(aliases) ? aliases.map(String) : [] };
}

/** Finds a note by its name first, then by an alias. Upper and lower case count as the same. */
export function findNote(notes: NoteRef[], name: string) {
  const want = titleOf(name).toLowerCase();
  return (
    notes.find((n) => n.title.toLowerCase() === want) ??
    notes.find((n) => n.aliases.some((a) => a.toLowerCase() === want))
  );
}

export function blankNote(now: Date, body = "", tags: string[] = []) {
  const id = `nte_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const t = localTime(now);
  const tagLines = tags.length ? `tags:\n${tags.map((x) => `  - ${x}`).join("\n")}` : "tags: []";
  return `---\nid: ${id}\ntype: note\nschema: 1\naliases: []\n${tagLines}\ncreated: ${t}\nupdated: ${t}\nproof: guess\nai_access: allow\n---\n\n${body}`;
}
