import { strToU8, unzipSync, zipSync } from "fflate";
import { isGoodName } from "./note";

/** The whole vault as a normal folder of .md files, byte for byte. */
export function exportZip(notes: Iterable<{ path: string; text: string; savedAt: number }>): Uint8Array<ArrayBuffer> {
  const files: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const n of notes) files[`HEM Vault/${n.path}`] = [strToU8(n.text), { mtime: new Date(Math.max(n.savedAt, 315_619_200_000)) }];
  return zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>;
}

export interface Incoming {
  notes: { path: string; text: string }[];
  /** Files that were left out, with the reason. */
  skipped: { path: string; why: string }[];
}

/** Reads .md files and .zip files. Nothing is written here. */
export function readIncoming(files: { name: string; bytes: Uint8Array }[], loose = "Inbox"): Incoming {
  const out: Incoming = { notes: [], skipped: [] };
  const add = (path: string, bytes: Uint8Array) => {
    if (!/\.md$/i.test(path)) return out.skipped.push({ path, why: "not a .md note" });
    const parts = path.replace(/\.md$/i, "").split("/");
    if (!parts.every(isGoodName)) return out.skipped.push({ path, why: "the name can't be used" });
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return out.skipped.push({ path, why: "not plain UTF-8 text" });
    }
    out.notes.push({ path: `${parts.join("/")}.md`, text });
  };
  for (const f of files) {
    if (!/\.zip$/i.test(f.name)) {
      add(f.name.toLowerCase().endsWith(".md") ? `${loose}/${f.name}` : f.name, f.bytes);
      continue;
    }
    let inside: [string, Uint8Array][];
    try {
      inside = Object.entries(unzipSync(f.bytes)).map(([p, b]) => [p.replaceAll("\\", "/"), b]);
    } catch {
      out.skipped.push({ path: f.name, why: "the zip can't be opened" });
      continue;
    }
    // Hidden folders (.obsidian, __MACOSX) and folder entries aren't notes.
    inside = inside.filter(([p]) => !p.endsWith("/") && !p.split("/").some((x) => x.startsWith(".") || x === "__MACOSX"));
    // One folder around everything is just the zip's own folder.
    const top = inside[0]?.[0].split("/")[0];
    const wrapped = top !== undefined && inside.every(([p]) => p.startsWith(`${top}/`)) && (top === "HEM Vault" || inside.some(([p]) => p.split("/").length > 2));
    for (const [p, b] of inside) add(wrapped ? p.slice(top.length + 1) : p, b);
  }
  return out;
}

