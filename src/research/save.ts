import type { Entry } from "../vault/entry";
import { type Fields, localDate, setField } from "../vault/head";
import { folderOf, safeName, splitNote, titleOf } from "../vault/note";
import { looksSecret } from "../vault/scan";
import { fieldOf } from "../vault/schema";
import { fillTemplate, placeFor, rigFields, templateFiles, withAutoTag } from "../vault/templates";
import { isPrivate, PRIVATE } from "../vault/private";
import type { Vault } from "../vault/vault";
import { esc, markdownOf, MARKS } from "./markdown";
import type { AnswerReport, PluginReport, ProblemReport, Report, SheetReport } from "./types";

export interface Change {
  name: string;
  value: unknown;
  old: unknown;
  from: string;
  /** Starts switched on only when nothing of Steven's would be replaced. */
  on: boolean;
}
const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
const shown = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v));

/** His own note on this plugin, if there is one. */
export function noteFor(vault: Vault, r: PluginReport): Entry | undefined {
  for (const name of [r.title, `${r.maker} ${r.title}`]) {
    const e = vault.find(safeName(name) || name);
    if (e?.type === "plugin" && !e.isTemplate) return e;
  }
}

/** Every property the research can fill, next to what the note has now. */
export function changesFor(r: PluginReport, had?: Fields): Change[] {
  const all: Omit<Change, "old" | "on">[] = [
    ...(r.maker ? [{ name: "maker", value: r.maker, from: "The search" }] : []),
    ...r.fields.map((f) => ({ name: f.name, value: f.value, from: `${MARKS[f.mark]}: ${r.sources.find((s) => s.n === f.proof.source)?.title ?? f.proof.url}` })),
    ...(r.fields.some((f) => f.name === "version_latest") ? [{ name: "version_checked", value: r.date, from: "Today" }] : []),
    ...(r.fields.some((f) => f.name === "latency_samples") ? [{ name: "latency_from", value: { maker: "maker", measured: "measured", guess: "forum", opinion: "forum", mine: "tested" }[r.fields.find((f) => f.name === "latency_samples")!.mark], from: "The same source" }] : []),
    ...(r.manual ? [{ name: "manual_url", value: r.manual.url, from: r.manual.title }] : []),
    ...(r.product ? [{ name: "product_url", value: r.product, from: "The maker's site" }] : []),
  ];
  return all.flatMap((c) => {
    const old = had?.[c.name];
    if (shown(old) === shown(c.value)) return [];
    // What Steven tested himself is never offered for replacing.
    if (!empty(old) && had?.proof === "tested") return [];
    return [{ ...c, old: empty(old) ? null : old, on: empty(old) }];
  });
}

const sourceList = (r: Report) => [...new Set(r.sources.map((s) => s.url).filter(Boolean))].slice(0, 40);
const template = (type: string, now: Date) => templateFiles(now).find((t) => t.text.includes(`\ntype: ${type}\n`))!.text;
const putAll = (head: string, fields: Fields) => {
  let out = head;
  for (const [k, v] of Object.entries(fields)) out = setField(out, k, v, fieldOf(k, v).kind);
  return out;
};

export async function savePlugin(vault: Vault, r: PluginReport, picks: Change[], now = new Date()): Promise<string> {
  const had = noteFor(vault, r);
  const fields = Object.fromEntries(picks.map((c) => [c.name, c.value]));
  if (!had) {
    const all = { ...fields, proof: "sourced", source_urls: sourceList(r) };
    const place = placeFor("plugin", safeName(r.title) || "Plugin", now, all);
    const { head } = splitNote(fillTemplate(template("plugin", now), r.title, now, all));
    const own = "## What I use it for\n\n## Settings I like\n\n## Quirks and problems\n\n";
    return vault.create(place.folder, vault.freeName(place.name), `${head}\n# ${r.title}\n\n${own}${markdownOf(r)}`);
  }
  const { head, body } = splitNote(had.text);
  let next = head;
  for (const c of picks) next = withAutoTag(setField(next, c.name, c.value, fieldOf(c.name, c.value).kind), c.name, c.old, c.value);
  const urls = Array.isArray(had.fields.source_urls) ? had.fields.source_urls.map(String) : [];
  next = setField(next, "source_urls", [...new Set([...urls, ...sourceList(r)])], "list");
  // His own words stay where they are. The new report goes under them, with source numbers that can't clash.
  const mark = `r${Date.now().toString(36)}-`;
  const added = markdownOf(r, { prefix: mark }).replace(/^(#{2,5}) /gm, "#$1 ");
  await vault.change(had.path, `${next}${body.replace(/\s*$/, "")}\n\n## Research, ${r.date}\n\n${added}`);
  return had.path;
}

export async function saveProblem(vault: Vault, r: ProblemReport, now = new Date()): Promise<string> {
  const fields = { ...rigFields(vault.rig()), symptom: r.title, date_opened: localDate(now), proof: "sourced", source_urls: sourceList(r) };
  const name = safeName(r.title, 70) || "Problem";
  const place = placeFor("problem", name, now, fields);
  const { head, body } = splitNote(fillTemplate(template("problem", now), name, now, fields));
  const own = body.replace(/\n*## Sources\s*$/, "\n");
  return vault.create(place.folder, vault.freeName(place.name), `${head}${own}\n## Research, ${r.date}\n\n${markdownOf(r)}`);
}

export async function saveAnswer(vault: Vault, r: AnswerReport, now = new Date()): Promise<string> {
  const title = vault.freeName(safeName(r.title, 90) || "Question");
  let { head } = splitNote(fillTemplate(template("research", now), title, now, {}));
  head = putAll(head, { proof: "sourced", source_urls: sourceList(r) });
  return vault.create(placeFor("research", title, now).folder, title, `${head}\n# ${title}\n\n${r.title === title ? "" : `**Question:** ${esc(r.title)}\n\n`}${markdownOf(r)}`);
}

/** The build sheet with this name in this folder. A name that was taken elsewhere has a number after it. */
const sheetNamed = (vault: Vault, folder: string, name: string) =>
  vault.notes.find((e) => folderOf(e.path) === folder && e.tags.includes("build-sheet") && (e.title === name || (e.title.startsWith(`${name} `) && /^\d+$/.test(e.title.slice(name.length + 1)))));
/** A new sheet goes in the old one's note, so there is only one. The old text stays under Older versions. */
async function replaceSheet(vault: Vault, had: Entry, r: SheetReport, body: string, fields: Fields = {}) {
  await vault.change(had.path, `${putAll(splitNote(had.text).head, { source_urls: sourceList(r), ...fields })}\n# ${had.title}\n\n${body}`);
  return had.path;
}

/** The sheet gets a note of its own beside the plugin note, and the plugin note gets a link to it. */
export async function saveSheet(vault: Vault, r: SheetReport, now = new Date()): Promise<string> {
  const plugin = noteFor(vault, r.plugin)?.path ?? (await savePlugin(vault, r.plugin, changesFor(r.plugin), now));
  const name = `${titleOf(plugin).slice(0, 90)} - HEM build sheet`;
  const had = sheetNamed(vault, folderOf(plugin), name);
  if (had) return replaceSheet(vault, had, r, `Made from [[${titleOf(plugin)}]].\n\n${markdownOf(r)}`);
  const title = vault.freeName(name);
  let { head } = splitNote(fillTemplate(template("research", now), title, now, {}));
  head = putAll(head, { proof: "sourced", tags: ["build-sheet"], source_urls: sourceList(r) });
  const path = await vault.create(folderOf(plugin), title, `${head}\n# ${title}\n\nMade from [[${titleOf(plugin)}]].\n\n${markdownOf(r)}`);
  const { head: h, body } = splitNote(vault.entries.get(plugin)!.text);
  const line = `- [[${title}]]\n`;
  const at = /^## HEM build sheets[ \t]*\r?\n\s*/m.exec(body);
  const next = at ? body.slice(0, at.index + at[0].length) + line + body.slice(at.index + at[0].length) : body.replace(/^(# [^\n]*\n+)?/, (m) => `${m}## HEM build sheets\n\n${line}\n`);
  await vault.change(plugin, h + next);
  return path;
}

/** The note a clone job was saved as, on whichever device that happened. */
export const cloneNote = (vault: Vault, job: string): Entry | undefined => vault.notes.find((e) => e.fields.research_id === job);

/** Every part of a clone goes in the private folder, as a note of its own, and nowhere else. */
export async function saveClone(vault: Vault, r: Report, job: { id: string; from?: string }, now = new Date(), before: string[] = []): Promise<string> {
  const had = cloneNote(vault, job.id);
  if (had) return had.path;
  const of = r.type === "sheet" ? r.plugin.title : r.title;
  const study = r.type === "plugin";
  const name = `${safeName(of, 90) || "Clone"} - ${study ? "study" : "HEM build sheet"}`;
  const from = job.from && cloneNote(vault, job.from);
  const made = from ? `Made from [[${from.title}]].\n\n` : "";
  if (r.type === "sheet") {
    // The sheets made before this one from the same study. The name is for one whose job was removed.
    const old = before.map((id) => cloneNote(vault, id)).find((e) => e) ?? sheetNamed(vault, PRIVATE, name);
    if (old) {
      const link = /^\*\*Finished build[^\n]*:\*\* (?!not built yet)([^\n]+)$/m.exec(old.text)?.[1];
      return replaceSheet(vault, old, r, `${made}${NOT_BUILT}${link ? `**Finished build, from an older sheet:** ${link}\n\n` : ""}${markdownOf(r)}`, { research_id: job.id });
    }
  }
  const title = vault.freeName(name);
  let { head } = splitNote(fillTemplate(template("research", now), title, now, {}));
  head = putAll(head, { proof: "sourced", ai_access: "never", tags: ["clone", ...(study ? [] : ["build-sheet"])], source_urls: sourceList(r), research_id: job.id });
  return vault.create(PRIVATE, title, `${head}\n# ${title}\n\n${study ? "" : made + NOT_BUILT}${markdownOf(r)}`);
}
const NOT_BUILT = "**Finished build:** not built yet. The download link goes here.\n\n";

const SMALL = new Set("the a an and or but with when what why how does did not for from that this then than into onto over under have has had get got its it's are was were will would can can't could should there their they them you your mine about after before every some any all just very also plugin plugins daw help fix problem issue".split(" "));
const wordsOf = (s: string) => [...new Set(s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.-]+/gu) ?? [])].filter((w) => w.length > 2 && !SMALL.has(w));

/** His own notes that share the most words with the question. */
export function relatedNotes(vault: Vault, text: string, most = 4): Entry[] {
  const words = wordsOf(text);
  if (!words.length) return [];
  return vault.notes
    .filter((e) => !e.isTemplate && e.type !== "rig")
    .map((e) => {
      const title = `${e.title} ${e.aliases.join(" ")}`.toLowerCase();
      const inTitle = words.filter((w) => title.includes(w)).length;
      const hits = words.filter((w) => e.lower.includes(w) || title.includes(w)).length;
      return { e, hits, score: hits + inTitle * 2 + (e.fields.status === "solved" ? 2 : 0) };
    })
    .filter((x) => x.hits >= Math.min(2, words.length) && x.score >= words.length * 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map((x) => x.e);
}

/** Exactly what would go to Claude from this device. Notes in the private folder, notes marked "never" and notes that look like they hold a key stay out completely. */
export function privateParts(vault: Vault, text: string): { rig?: string; notes: { title: string; text: string }[] } {
  const ok = (e: Entry) => !isPrivate(e.path) && e.fields.ai_access !== "never" && !looksSecret(e.text);
  const rig = vault.rig();
  const skip = new Set(["id", "type", "schema", "aliases", "tags", "created", "updated", "proof", "ai_access", "source_urls", "from_thread", "phone"]);
  const facts = rig && ok(rig) ? Object.entries(rig.fields).filter(([k, v]) => !skip.has(k) && !empty(v)).map(([k, v]) => `${k.replaceAll("_", " ")}: ${shown(v)}`) : [];
  return {
    ...(facts.length && { rig: facts.join("\n") }),
    notes: relatedNotes(vault, text).filter(ok).map((e) => ({ title: e.title, text: [e.fields.status && `status: ${e.fields.status}`, e.fields.fix && `fix: ${e.fields.fix}`, e.body.replace(/\s+/g, " ").trim()].filter(Boolean).join(". ").slice(0, 1200) })),
  };
}
