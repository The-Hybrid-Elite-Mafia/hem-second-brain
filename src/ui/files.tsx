import { FileText, FileUp, ImageOff, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { pickFiles, saveToDownloads, storage } from "../device";
import { gitSha, isFileName, MAX_FILE, realType } from "../sync/files";
import { localDate } from "../vault/head";
import { safeName } from "../vault/note";
import type { Vault } from "../vault/vault";
import { type UI, useUI, useVault } from "./context";
import { BoxButton, Confirm, RowButton } from "./parts";

export const isPdf = (name: string) => /\.pdf$/i.test(name);
const nameOf = (path: string) => path.replace(/^Attachments\//, "");
export const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** Pictures on screen, by what is in them, so each is read from storage once. */
const shown = new Map<string, Promise<string | null>>();
export function pictureUrl(vault: Vault, name: string): Promise<string | null> {
  const a = vault.findAsset(name);
  if (!a || isPdf(a.path)) return Promise.resolve(null);
  let url = shown.get(a.sha);
  if (!url) {
    url = storage.readAsset(a.path).then((f) => (f ? URL.createObjectURL(new Blob([f.bytes], { type: f.type })) : null));
    shown.set(a.sha, url);
    // Phones run out of memory before they run out of pictures.
    if (shown.size > 60) {
      const [old, gone] = shown.entries().next().value!;
      shown.delete(old);
      void gone.then((u) => setTimeout(() => u && !document.querySelector(`img[src="${u}"]`) && URL.revokeObjectURL(u), 5000));
    }
  }
  return url;
}

/** Shows a picture full size, or saves a PDF where a PDF reader can open it. */
export async function openFile(ui: UI, name: string) {
  const a = ui.vault.findAsset(name);
  const file = a && (await storage.readAsset(a.path));
  if (!file) return ui.say(`"${name}" isn't on this device.`);
  if (isPdf(file.path)) {
    saveToDownloads(nameOf(file.path), new Uint8Array(file.bytes), file.type);
    return ui.say(`${nameOf(file.path)} is saved to Downloads. Open it from there.`);
  }
  const url = await pictureUrl(ui.vault, name);
  ui.open({
    title: nameOf(file.path),
    side: "full",
    body: (
      <div className="min-h-0 flex-1 overflow-auto p-2" tabIndex={0} role="group" aria-label="Picture">
        <img src={url!} alt={nameOf(file.path)} className="mx-auto max-w-full" />
      </div>
    ),
  });
}

/** Puts files in the vault and gives back the text that shows them. */
export async function attach(ui: UI, files: { name: string; bytes: Uint8Array }[]): Promise<string> {
  const now = new Date();
  const add = [];
  const no: string[] = [];
  const taken = new Set([...ui.vault.assets.keys()].map((p) => p.toLowerCase()));
  for (const f of files) {
    const type = realType(f.bytes);
    if (!type) no.push(`${f.name}: only PNG, JPG, WebP, GIF and PDF files can go in notes.`);
    else if (f.bytes.length > MAX_FILE) no.push(`${f.name} is ${size(f.bytes.length)}. The limit is 10 MB.`);
    else {
      const end = type === "application/pdf" ? "pdf" : type === "image/jpeg" ? "jpg" : type.slice(6);
      // Pasted pictures are all called "image".
      const own = safeName(f.name.replace(/\.\w+$/, "").replace(/[()]/g, " "), 60);
      const base = `${localDate(now)} ${!own || /^image$/i.test(own) ? "picture" : own}`;
      let path = `Attachments/${base}.${end}`;
      for (let n = 2; taken.has(path.toLowerCase()); n++) path = `Attachments/${base} ${n}.${end}`;
      taken.add(path.toLowerCase());
      const bytes = f.bytes.slice().buffer;
      add.push({ path, bytes, type, size: bytes.byteLength, sha: await gitSha(bytes) });
    }
  }
  if (no.length) ui.say(no.join(" "));
  if (add.length) await ui.vault.addAssets(add);
  return add.map((a) => `![[${nameOf(a.path)}]]`).join("\n");
}
export async function pickToAttach(ui: UI, insert: (text: string) => void) {
  const files = await pickFiles("image/png,image/jpeg,image/webp,image/gif,application/pdf");
  if (files.length) await attachThen(ui, files, insert);
}
export async function attachThen(ui: UI, files: { name: string; bytes: Uint8Array }[], insert: (text: string) => void) {
  await ui.attempt(async () => {
    const text = await attach(ui, files);
    if (text) insert(text);
  });
}

/** A picture or PDF inside a note. */
export function Picture({ name }: { name: string }) {
  const ui = useUI();
  const vault = useVault();
  const a = vault.findAsset(name);
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let on = true;
    void pictureUrl(vault, name).then((u) => on && setUrl(u));
    return () => void (on = false);
  }, [a?.sha, name]);
  if (!a)
    return (
      <span className="inline-flex items-center gap-2 text-quiet">
        <ImageOff size={18} aria-hidden /> {name} isn't on this device
      </span>
    );
  if (isPdf(a.path))
    return (
      <button type="button" className="cm-file" onClick={() => void openFile(ui, name)}>
        <FileText size={18} aria-hidden /> {nameOf(a.path)}
      </button>
    );
  return url ? (
    <button type="button" className="cm-picture" aria-label={`Picture: ${nameOf(a.path)}. Show it bigger`} onClick={() => void openFile(ui, name)}>
      <img src={url} alt="" />
    </button>
  ) : null;
}

/** Settings, pictures and files: what is there, which note uses it, and a way to delete it. */
export function FileList() {
  const ui = useUI();
  const vault = useVault();
  const used = new Set<string>();
  for (const e of vault.notes) for (const l of e.links) if (isFileName(l.to)) used.add(vault.findAsset(l.to)?.path ?? "");
  const all = [...vault.assets.values()].sort((a, b) => Number(used.has(a.path)) - Number(used.has(b.path)) || b.path.localeCompare(a.path));
  if (!all.length)
    return (
      <p className="flex items-center gap-2 text-quiet">
        <FileUp size={18} aria-hidden /> No pictures or files yet. Open a note and use the paperclip.
      </p>
    );
  return (
    <ul>
      {all.map((a) => (
        <li key={a.path} className="flex items-center gap-2 border-b border-line py-1">
          <RowButton className="min-w-0 flex-1 !px-1" onClick={() => void openFile(ui, nameOf(a.path))}>
            <span className="min-w-0 flex-1">
              <span className="block break-words">{nameOf(a.path)}</span>
              <span className="block text-sm text-quiet">
                {size(a.size)}, {used.has(a.path) ? "used in a note" : "not used in any note"}
              </span>
            </span>
          </RowButton>
          <BoxButton
            aria-label={`Delete ${nameOf(a.path)}`}
            onClick={() =>
              ui.open({
                title: "Delete file",
                body: (
                  <Confirm
                    text={`Delete "${nameOf(a.path)}"? ${used.has(a.path) ? "A note still shows it. " : ""}This can't be undone here.`}
                    yes="Delete"
                    run={() => void ui.attempt(() => vault.removeAsset(a.path))}
                  />
                ),
              })
            }
          >
            <Trash2 size={18} aria-hidden /> Delete
          </BoxButton>
        </li>
      ))}
    </ul>
  );
}
