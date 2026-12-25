// Reads and changes the properties block. A change touches only the lines of that one field.
import { isMap, isScalar, parseDocument } from "yaml";
import type { Kind } from "./schema";

export type Fields = Record<string, unknown>;

const OPEN = /^\uFEFF?---[ \t]*\r?\n/;
const CLOSE = /---[ \t]*(?:\r?\n)?$/;
const inner = (head: string) => head.replace(OPEN, "").replace(CLOSE, "");

const HARD = Symbol("needs the full YAML reader");
function simpleScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === "" || s === "~" || s === "null") return null;
  if (s === "[]") return [];
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^"(?:[^"\\]|\\["\\])*"$/.test(s)) return JSON.parse(s);
  if (/^'(?:[^']|'')*'$/.test(s)) return s.slice(1, -1).replaceAll("''", "'");
  if (/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/.test(s)) return Number(s);
  if (/^\d{4}-\d\d-\d\d(?:T[\d:]+)?$/.test(s)) return s;
  if (/^[A-Za-z][^:#]*$/.test(s) && !/^(?:null|true|false)$/i.test(s)) return s;
  if (/^https?:\/\/[^\s#]+$/.test(s)) return s;
  return HARD;
}

/** Handles the flat blocks this app writes, quickly. Anything unusual goes to the full YAML reader. */
function quickRead(src: string): Fields | null {
  const out: Fields = {};
  let list: unknown[] | null = null;
  let listKey = "";
  for (const line of src.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const item = /^ *- (.*)$/.exec(line);
    if (item && listKey) {
      const v = simpleScalar(item[1]!);
      if (v === HARD || v === null || Array.isArray(v)) return null;
      if (!list) out[listKey] = list = [];
      list.push(v);
      continue;
    }
    const pair = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(line);
    if (!pair || pair[1]! in out) return null;
    const v = simpleScalar(pair[2] ?? "");
    if (v === HARD) return null;
    out[pair[1]!] = v;
    list = null;
    listKey = (pair[2] ?? "").trim() === "" ? pair[1]! : "";
  }
  return out;
}

/** Broken YAML gives an empty result. It is never "fixed" behind Steven's back. */
export function readFields(head: string): Fields {
  if (!head) return {};
  return quickRead(inner(head)) ?? slowRead(head);
}

export function slowRead(head: string): Fields {
  const doc = parseDocument(inner(head));
  if (doc.errors.length) return {};
  const value: unknown = doc.toJS();
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

export const isBroken = (head: string) => head !== "" && quickRead(inner(head)) === null && parseDocument(inner(head)).errors.length > 0;

const quote = (s: string) => JSON.stringify(s);
const PLAIN = /^[A-Za-z][\w .,()/+&'-]*$/;
const RESERVED = /^(?:y|n|yes|no|on|off|true|false|null)$/i;

function scalar(v: unknown, kind: Kind): string {
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = String(v);
  if (kind === "date" || kind === "datetime") return /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?)?$/.test(s) ? s : quote(s);
  if (kind === "version") return quote(s);
  if (/^https?:\/\/[^\s#"'{}[\],]+$/.test(s)) return s;
  return PLAIN.test(s) && !RESERVED.test(s) && s === s.trim() ? s : quote(s);
}

/** What goes after `key:`. */
function written(v: unknown, kind: Kind, eol: string): string {
  if (Array.isArray(v)) return v.length ? v.map((x) => `${eol}  - ${scalar(x, "text")}`).join("") : " []";
  return v === null || v === undefined || v === "" ? "" : ` ${scalar(v, kind)}`;
}

/** Sets one field. `undefined` removes it, `null` leaves it there but empty. */
export function setField(head: string, key: string, value: unknown, kind: Kind = "text"): string {
  if (!/^[A-Za-z_][\w-]*$/.test(key)) throw new Error("A property name can use letters, numbers, - and _ only.");
  if (!head) return value === undefined ? "" : `---\n${key}:${written(value, kind, "\n")}\n---\n`;
  const open = OPEN.exec(head)![0].length;
  const src = inner(head);
  const eol = head.includes("\r\n") ? "\r\n" : "\n";
  const doc = parseDocument(src);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) throw new Error("These properties have a typing mistake. Fix it in Source mode first.");
  const pair = isMap(doc.contents) ? doc.contents.items.find((p) => isScalar(p.key) && p.key.value === key) : undefined;

  let next: string;
  if (!pair) {
    if (value === undefined) return head;
    next = `${src}${src && !src.endsWith("\n") ? eol : ""}${key}:${written(value, kind, eol)}${eol}`;
  } else {
    const [from, keyEnd] = (pair.key as { range: [number, number, number] }).range;
    const colon = src.indexOf(":", keyEnd) + 1;
    let end = Math.max(colon, (pair.value as { range?: [number, number, number] } | null)?.range?.[1] ?? 0);
    while (end > colon && /[\r\n]/.test(src[end - 1]!)) end--;
    const nl = src.indexOf("\n", end);
    const lineEnd = nl < 0 ? src.length : src[nl - 1] === "\r" ? nl - 1 : nl;
    if (value === undefined) next = src.slice(0, from) + src.slice(nl < 0 ? src.length : nl + 1);
    else {
      const rest = src.slice(end, lineEnd);
      const comment = /^\s+#/.test(rest) ? rest : "";
      const w = written(value, kind, eol);
      next = src.slice(0, colon) + (w.startsWith(eol) ? comment + w : w + comment) + src.slice(lineEnd);
    }
  }
  const result = head.slice(0, open) + next + head.slice(open + src.length);
  // Safety net: nothing but this field may have changed.
  const [a, b] = [{ ...slowRead(head) }, { ...slowRead(result) }];
  delete a[key];
  delete b[key];
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error("That change would have touched other properties, so nothing was changed.");
  return result;
}

/** Changes only the `updated` line. */
export function stampUpdated(head: string, now: Date) {
  return head.replace(/^updated:[^\r\n]*/m, `updated: ${localTime(now)}`);
}

const p2 = (n: number) => String(n).padStart(2, "0");
export const localDate = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const localTime = (d: Date) => `${localDate(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
