import type { Entry } from "./entry";
import { type Fields, localDate, localTime, readFields, setField } from "./head";
import { join, linkTarget, safeName, splitNote } from "./note";
import { AUTO_TAGS, BY_TYPE, fieldOf } from "./schema";

const PREFIX: Record<string, string> = { plugin: "plg", problem: "prb", workflow: "wfl", daw: "daw", rig: "rig", research: "rsh", thread: "thr", note: "nte" };
export const newId = (type: string) => `${PREFIX[type] ?? "nte"}_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;

/** A properties block for a type, in the plan's order, with everything unknown left empty. */
function blankHead(type: string, now: Date, tags: string[] = [], preset: Fields = {}) {
  const t = localTime(now);
  let head = "";
  const put = (k: string, v: unknown) => (head = setField(head, k, v, fieldOf(k, v).kind));
  put("id", newId(type));
  put("type", type);
  put("schema", 1);
  put("aliases", []);
  put("tags", tags);
  put("created", t);
  put("updated", t);
  put("proof", "guess");
  put("ai_access", "allow");
  for (const [k, f] of Object.entries(BY_TYPE[type] ?? {})) put(k, preset[k] ?? (f.kind === "list" || f.kind === "links" ? [] : null));
  put("source_urls", []);
  put("from_thread", null);
  return head;
}

export const blankNote = (now: Date, body = "", tags: string[] = []) => `${blankHead("note", now, tags)}\n${body}`;

export const RIG_NOTE = "My Rig";

const BODIES: [file: string, type: string, preset: Fields, body: string][] = [
  ["Plugin Spec", "plugin", {}, `## What I use it for

## Specs and where they came from

| Spec | Value | Source |
|---|---|---|

## Settings I like

## Quirks and problems

## Sources
`],
  ["Troubleshooting Log", "problem", { status: "open" }, `## What happens

## How to make it happen

1. 

## What I tried

| Time | Change (one at a time) | Result |
|---|---|---|

## Cause

## Fix

## How I know it is fixed

## Sources
`],
  ["DAW Workflow", "workflow", {}, `## Before you start

## Chain

| Slot | Plugin | Job | Key settings |
|---|---|---|---|

## Steps

- [ ] 

## How it should sound when it is right

## Watch out for

## Sources
`],
  ["DAW", "daw", {}, "## Setup\n\n## Quirks and problems\n\n## Sources\n"],
  [RIG_NOTE, "rig", {}, "## Notes\n"],
  ["Research", "research", {}, "## Question\n\n## What I found\n\n## Sources\n"],
  ["Note", "note", {}, ""],
];

export const templateFiles = (now: Date) =>
  BODIES.map(([name, type, preset, body]) => ({ path: `Templates/${name}.md`, text: `${blankHead(type, now, [], preset)}\n# {{title}}\n\n${body}` }));

/** Adds or swaps the tag that belongs to a field, such as plugin/eq for category: eq. */
export function withAutoTag(head: string, key: string, before: unknown, value: unknown) {
  const group = AUTO_TAGS[key];
  if (!group) return head;
  const tags = readFields(head).tags;
  const list = (Array.isArray(tags) ? tags.map(String) : tags ? [String(tags)] : []).filter((t) => t !== `${group}/${before}`);
  if (value && !list.includes(`${group}/${value}`)) list.unshift(`${group}/${value}`);
  return setField(head, "tags", list, "list");
}

/** Makes a new note's text from a template. The template keeps its own words and extra fields. */
export function fillTemplate(template: string, title: string, now: Date, fields: Fields = {}) {
  let { head, body } = splitNote(template);
  const type = String(readFields(head).type ?? "note");
  const all: Fields = { id: newId(type), type, created: localTime(now), updated: localTime(now), ...fields };
  for (const [k, v] of Object.entries(all)) {
    const before = readFields(head)[k];
    head = setField(head, k, v, fieldOf(k, v).kind);
    if (AUTO_TAGS[k]) head = withAutoTag(head, k, before, v);
  }
  body = body.replaceAll("{{title}}", () => title).replaceAll("{{date}}", localDate(now)).replaceAll("{{time}}", localTime(now).slice(11, 16));
  return head + body;
}

/** Adds a template's fields to a note that already exists. What is there already always stays. */
export function mergeHead(head: string, template: string) {
  const extra = readFields(splitNote(template).head);
  let out = head;
  const have = readFields(head);
  for (const [k, v] of Object.entries(extra)) {
    if (["id", "created", "updated", "schema", "proof", "ai_access"].includes(k) && k in have) continue;
    if (k === "id") out = setField(out, k, newId(String(have.type ?? extra.type ?? "note")));
    else if (Array.isArray(v) && Array.isArray(have[k])) {
      const both = [...new Set([...(have[k] as unknown[]), ...v])];
      if (both.length !== (have[k] as unknown[]).length) out = setField(out, k, both, "list");
    } else if (!(k in have) || (have[k] === null && v !== null) || (k === "type" && have[k] === "note")) out = setField(out, k, v, fieldOf(k, v).kind);
  }
  return out;
}

/** The rig facts copied into a problem log, so the log keeps showing what was true that day. */
export function rigFields(rig: Entry | undefined): Fields {
  if (!rig) return {};
  const r = rig.fields;
  const driver = [r.driver, r.driver_version].filter(Boolean).join(" ") || null;
  const all: Fields = { daw: r.main_daw, daw_version: r.daw_version, os: [r.os, r.os_build].filter(Boolean).join(" ") || null, audio_device: r.audio_device, driver, sample_rate_hz: r.default_sample_rate_hz, buffer_samples: r.default_buffer_samples };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null && v !== undefined));
}

/** Where a new note of a type goes, from section 7 of the plan. */
export function placeFor(type: string, name: string, now: Date, fields: Fields = {}): { folder: string; name: string } {
  const linked = (v: unknown) => safeName(linkTarget(String(v ?? "").replace(/^\[\[|\]\]$/g, "")).note);
  if (type === "plugin") return { folder: join("Plugins", safeName(String(fields.maker ?? ""))).replace(/\/$/, ""), name };
  if (type === "problem") return { folder: `Problems/${now.getFullYear()}`, name: safeName(`${localDate(now)} ${name}`, 110) };
  if (type === "workflow") return { folder: join("Workflows", linked(fields.daw)).replace(/\/$/, ""), name };
  if (type === "daw") return { folder: "DAWs", name };
  if (type === "research") return { folder: "Research", name };
  if (type === "rig") return { folder: "", name };
  return { folder: "Inbox", name };
}

/** What still has to be there before a problem can be called solved. */
export function missingForSolved(fields: Fields, body: string): string[] {
  const missing: string[] = [];
  if (!fields.fix) missing.push("the fix");
  if (!fields.date_solved) missing.push("the date it was solved");
  const tried = body.split(/^(?=## )/m).find((s) => /^## What I tried/i.test(s)) ?? "";
  if (!/^\|.*\|[ \t]*\**Worked\**[ \t]*\|[ \t]*$/im.test(tried)) missing.push('a "What I tried" row marked Worked');
  return missing;
}

export const RESULTS = ["Worked", "No change", "Made it worse"] as const;

/** Adds a row to the "What I tried" table, making the table if it's gone. */
export function addTry(body: string, time: string, change: string, result: string) {
  const cell = (s: string) => s.replace(/\s*\n\s*/g, " ").replace(/(?<!\\)\|/g, "\\|").trim();
  const row = `| ${time} | ${cell(change)} | ${result} |`;
  const sections = body.split(/^(?=## )/m);
  const i = sections.findIndex((s) => /^## What I tried/i.test(s));
  const table = `| Time | Change (one at a time) | Result |\n|---|---|---|\n${row}\n`;
  if (i < 0) return `${body.replace(/\s*$/, "")}\n\n## What I tried\n\n${table}`;
  const lines = sections[i]!.split("\n");
  const last = lines.findLastIndex((l) => /^\s*\|/.test(l));
  if (last < 0) sections[i] = `${lines[0]}\n\n${table}${lines.slice(1).join("\n").replace(/^\n?/, "\n")}`;
  else {
    lines.splice(last + 1, 0, row);
    sections[i] = lines.join("\n");
  }
  return sections.join("");
}

/** Numbers and choices that don't add up. From section 12.4 of the plan. */
export function checkFields(f: Fields, rigOs: string): string[] {
  const out: string[] = [];
  if (typeof f.latency_samples === "number" && !f.latency_sample_rate_hz) out.push("Latency in samples means little without its sample rate.");
  if (f.format_used && Array.isArray(f.formats) && !f.formats.includes(f.format_used)) out.push(`"Format used" is ${f.format_used}, but that isn't in the formats list.`);
  if (f.format_used === "au" && /windows/i.test(rigOs)) out.push("AU is a Mac format. It can't run on your Windows PC.");
  if (typeof f.rating === "number" && (f.rating < 1 || f.rating > 5)) out.push("Rating goes from 1 to 5.");
  return out;
}

export function latencyMs(f: Fields) {
  const [n, hz] = [f.latency_samples, f.latency_sample_rate_hz];
  return typeof n === "number" && typeof hz === "number" && hz > 0 ? (n / hz) * 1000 : undefined;
}
