import { FileUp, LayoutTemplate } from "lucide-react";
import { useState } from "react";
import { pickFiles } from "../device";
import { gitSha, typeOf } from "../sync/files";
import type { Entry } from "../vault/entry";
import type { Fields } from "../vault/head";
import { folderOf, isGoodName } from "../vault/note";
import { fillTemplate, placeFor } from "../vault/templates";
import type { Incoming } from "../vault/zip";
import { useActions } from "./actions";
import { useUI, useVault } from "./context";
import { BoxButton, GoldButton, inputClass, Labeled, RowButton, SuggestInput } from "./parts";

export function PickTemplate({ pick }: { pick: (e: Entry) => void }) {
  const vault = useVault();
  const all = vault.notes.filter((e) => e.isTemplate).sort((a, b) => a.title.localeCompare(b.title));
  if (!all.length) return <p className="p-4">There are no templates. Any note in the Templates folder works as one.</p>;
  return (
    <ul className="overflow-y-auto p-2">
      {all.map((e, i) => (
        <li key={e.path}>
          <RowButton data-first={i === 0 || undefined} onClick={() => pick(e)}>
            <LayoutTemplate size={20} aria-hidden className="text-gold" /> {e.title}
          </RowButton>
        </li>
      ))}
    </ul>
  );
}

const ASK: Record<string, string> = { plugin: "Plugin name", problem: "What's wrong, in one short line", workflow: "What this gets done, in one short line", daw: "DAW name", research: "What it's about" };

export function FromTemplate({ template }: { template: Entry }) {
  const ui = useUI();
  const act = useActions();
  const vault = useVault();
  const { type } = template;
  const [title, setTitle] = useState("");
  const [extra, setExtra] = useState("");
  const list = (t: string, key?: string) => [...new Set(vault.notes.filter((e) => e.type === t && !e.isTemplate).map((e) => (key ? String(e.fields[key] ?? "") : e.title)))].filter(Boolean).sort();
  const daw = extra.trim().replace(/[[\]]/g, "");
  const fields: Fields = !extra.trim() ? {} : type === "plugin" ? { maker: extra.trim() } : type === "workflow" ? { daw: `[[${daw}]]` } : {};
  const place = placeFor(type, title.trim(), new Date(), fields);
  const named = title.trim() !== "" && place.name !== "";
  // A problem can happen twice on one day, so a used name gets a number. Everything else must be one note.
  const why = named && type !== "problem" ? vault.nameProblem(place.name) : undefined;
  return (
    <form
      className="flex flex-col gap-4 overflow-y-auto p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (named && !why) void ui.close().then(() => act.createFrom(template.text, title.trim(), fields));
      }}
    >
      <Labeled label={ASK[type] ?? "Name"}>{(id) => <input id={id} data-first autoComplete="off" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} />}</Labeled>
      {type === "plugin" && (
        <Labeled label="Maker, if you know it">{(id) => <SuggestInput id={id} options={list("plugin", "maker")} value={extra} onChange={(e) => setExtra(e.target.value)} onPick={setExtra} />}</Labeled>
      )}
      {type === "workflow" && <Labeled label="DAW, if it's for one">{(id) => <SuggestInput id={id} options={list("daw")} value={extra} onChange={(e) => setExtra(e.target.value)} onPick={setExtra} />}</Labeled>}
      {type === "problem" && <p className="text-quiet">{vault.rig() ? "What you filled in under My Rig is copied into the log." : "My Rig isn't filled in yet, so the rig fields start empty."}</p>}
      {named && !why && <p className="text-quiet">Goes in {place.folder || "Vault"}</p>}
      {why && <p role="alert">{why}</p>}
      <GoldButton type="submit" disabled={!named || Boolean(why)}>
        Make note
      </GoldButton>
    </form>
  );
}

export function PickFolder({ not, inside, pick }: { not: string; inside?: string; pick: (f: string) => void }) {
  const vault = useVault();
  const all = ["", ...vault.allFolders()].filter((f) => f !== not && (inside === undefined || (f !== inside && !f.startsWith(`${inside}/`))));
  return (
    <ul className="max-h-[60vh] overflow-y-auto p-2">
      {all.map((f, i) => (
        <li key={f}>
          <RowButton data-first={i === 0 || undefined} onClick={() => pick(f)}>
            {f || "Vault (no folder)"}
          </RowButton>
        </li>
      ))}
    </ul>
  );
}

/** Paste names, one per line. "Maker | Plugin" fills in the maker too. */
export function AddPlugins() {
  const ui = useUI();
  const vault = useVault();
  const [text, setText] = useState("");
  const seen = new Set<string>();
  const rows = text.split(/\r?\n/).flatMap((l) => {
    const line = l.trim();
    if (!line) return [];
    const [a, b] = line.split("|", 2).map((s) => s.trim());
    const [maker, name] = b ? [a!, b] : ["", a!];
    const known = vault.find(name) ?? undefined;
    const why = !isGoodName(name) ? "this name can't be used" : known || seen.has(name.toLowerCase()) ? "already there" : undefined;
    seen.add(name.toLowerCase());
    return [{ maker, name, why }];
  });
  const good = rows.filter((r) => !r.why);
  const template = vault.notes.find((e) => e.isTemplate && e.type === "plugin");
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <Labeled label="Plugin names, one on each line" hint='To add the maker too, write "Maker | Plugin".'>
        {(id) => <textarea id={id} data-first rows={8} className={`${inputClass} py-2`} value={text} onChange={(e) => setText(e.target.value)} />}
      </Labeled>
      <BoxButton onClick={() => void pickFiles(".txt,.csv,text/plain").then((f) => f.length && setText((t) => `${t && `${t.trimEnd()}\n`}${f.map((x) => new TextDecoder().decode(x.bytes)).join("\n")}`))}>
        <FileUp size={18} aria-hidden /> Use a text file
      </BoxButton>
      {rows.some((r) => r.why) && (
        <ul className="text-quiet" aria-label="Left out">
          {rows.filter((r) => r.why).map((r, i) => (
            <li key={i}>
              Skipping {r.name}: {r.why}
            </li>
          ))}
        </ul>
      )}
      {!template && <p role="alert">The Plugin Spec template isn't in the Templates folder.</p>}
      <GoldButton
        disabled={!good.length || !template}
        onClick={() =>
          void ui.close().then(() =>
            ui.attempt(async () => {
              const now = new Date();
              const { added } = await vault.importNotes(
                good.map((r) => {
                  const f: Fields = r.maker ? { maker: r.maker } : {};
                  const place = placeFor("plugin", r.name, now, f);
                  return { path: `${place.folder}/${r.name}.md`, text: fillTemplate(template!.text, r.name, now, f) };
                }),
              );
              ui.say(`${added} plugin ${added === 1 ? "note" : "notes"} made. Everything but the name is empty.`);
            }),
          )
        }
      >
        {good.length ? `Make ${good.length} ${good.length === 1 ? "note" : "notes"}` : "Make notes"}
      </GoldButton>
    </div>
  );
}

export function ImportReview({ incoming }: { incoming: Incoming }) {
  const ui = useUI();
  const vault = useVault();
  const { notes, files, skipped } = incoming;
  const folders = [...new Set(notes.map((n) => folderOf(n.path) || "Vault"))];
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-4">
      <p>
        {notes.length ? `Found ${notes.length} ${notes.length === 1 ? "note" : "notes"} for: ${folders.slice(0, 6).join(", ")}${folders.length > 6 ? ` and ${folders.length - 6} more folders` : ""}.` : "Found no notes to add."}{files.length > 0 && ` Also ${files.length} ${files.length === 1 ? "picture or file" : "pictures and files"}.`} Your files stay as they are, and
        no note here gets replaced.
      </p>
      {skipped.length > 0 && (
        <details>
          <summary className="min-h-12 cursor-pointer py-3">{skipped.length} left out</summary>
          <ul className="max-h-[30vh] overflow-y-auto text-quiet">
            {skipped.map((s, i) => (
              <li key={i}>
                {s.path}: {s.why}
              </li>
            ))}
          </ul>
        </details>
      )}
      <GoldButton
        data-first
        onClick={() =>
          void ui.close().then(() =>
            notes.length || files.length
              ? ui.attempt(async () => {
                  const got = await vault.importAssets(await Promise.all(files.map(async (f) => ({ path: f.path, bytes: f.bytes.slice().buffer, size: f.bytes.length, type: typeOf(f.path)!, sha: await gitSha(f.bytes) }))));
                  const r = await vault.importNotes(notes);
                  ui.say([`${r.added} added.`, got && `${got} ${got === 1 ? "picture or file" : "pictures and files"} added.`, r.same && `${r.same} were already here.`, r.renamed && `${r.renamed} got "(imported)" in the name because a different note had it.`].filter(Boolean).join(" "));
                })
              : undefined,
          )
        }
      >
        {notes.length || files.length ? "Add them" : "OK"}
      </GoldButton>
    </div>
  );
}
