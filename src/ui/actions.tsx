import { FilePlus, FileText, FolderInput, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { pickFiles } from "../device";
import { type Fields, localDate, readFields } from "../vault/head";
import { folderOf, isGoodName, join, safeName, splitNote, titleOf } from "../vault/note";
import { PRIVATE } from "../vault/private";
import { blankNote, fillTemplate, mergeHead, placeFor, RIG_NOTE, rigFields } from "../vault/templates";
import type { MovePlan } from "../vault/vault";
import { type Incoming, readIncoming } from "../vault/zip";
import { Capture } from "./Capture";
import { noteRoute, type UI, useUI } from "./context";
import { AddPlugins, FromTemplate, ImportReview, PickFolder, PickTemplate } from "./dialogs";
import { Versions } from "./sync";
import { Palette } from "./Palette";
import { AskText, Confirm, RowButton } from "./parts";

/** Everything the menus, buttons, hotkeys and palette can do to notes. */
export function makeActions(ui: UI) {
  const { vault } = ui;
  const open = (path: string, edit = false) => ui.go(noteRoute(path), { edit });

  const doMove = (plan: MovePlan, run: () => Promise<void>, done: string) => {
    const go = () =>
      void ui.attempt(async () => {
        await run();
        ui.moved(plan.moves);
        ui.say(plan.linked.size ? `${done} Links updated in ${plan.linked.size} ${plan.linked.size === 1 ? "note" : "notes"}.` : done);
      });
    if (plan.linked.size <= 10) return go();
    ui.open({
      title: "Update links",
      body: (
        <Confirm text={`This also changes links in ${plan.linked.size} notes:`} yes="Go ahead" run={go}>
          <ul className="max-h-[40vh] overflow-y-auto rounded-lg border border-line p-3">
            {[...plan.linked.keys()].map((p) => (
              <li key={p}>{p.replace(/\.md$/, "")}</li>
            ))}
          </ul>
        </Confirm>
      ),
    });
  };

  const a = {
    palette: () => ui.open({ title: "Search and commands", side: "full", hideTitle: true, body: <Palette kind="all" /> }),
    switcher: () => ui.open({ title: "Open a note", side: "full", hideTitle: true, body: <Palette kind="notes" /> }),
    capture: () => ui.open({ title: "Quick note", side: "full", body: <Capture /> }),

    newNote: (folder: string) =>
      ui.open({
        title: "New note",
        body: (
          <AskText
            label={`Name, in ${folder || "Vault"}`}
            yes="Make note"
            problem={(v) => vault.nameProblem(v)}
            run={(name) => void ui.attempt(async () => open(await vault.create(folder, name, blankNote(new Date(), `# ${name}\n\n`)), true))}
          />
        ),
      }),
    /** Makes the note right away. The palette and [[links]] use this. */
    createNamed: (name: string) => ui.attempt(async () => open(await vault.create("Inbox", name, blankNote(new Date(), `# ${name}\n\n`)), true)),

    fromTemplate: () => ui.open({ title: "New from template", body: <PickTemplate pick={(e) => a.useTemplate(e.path)} /> }),
    useTemplate: (path: string) => {
      const t = vault.entries.get(path);
      if (!t) return ui.say("That template isn't here any more. You can get it back from the Bin.");
      ui.open({ title: `New: ${t.title}`, body: <FromTemplate template={t} /> });
    },
    byType: (type: string) => {
      const t = vault.notes.find((e) => e.isTemplate && e.type === type);
      if (t) a.useTemplate(t.path);
      else ui.say(`There is no template with type "${type}" in the Templates folder.`);
    },
    createFrom: (template: string, title: string, fields: Fields) =>
      ui.attempt(async () => {
        const now = new Date();
        const type = String(readFields(splitNote(template).head).type ?? "note");
        const all: Fields = type === "problem" ? { ...rigFields(vault.rig()), symptom: title, date_opened: localDate(now), ...fields } : type === "workflow" ? { goal: title, ...fields } : fields;
        const place = placeFor(type, safeName(title) || "New note", now, all);
        const path = await vault.create(place.folder, vault.freeName(place.name), fillTemplate(template, title, now, all));
        open(path, true);
      }),
    myRig: () => {
      const rig = vault.rig();
      if (rig) return open(rig.path, true);
      const t = vault.notes.find((e) => e.isTemplate && e.type === "rig");
      if (!t) return ui.say("The My Rig template isn't in the Templates folder.");
      void ui.attempt(async () => open(await vault.create("", vault.freeName(RIG_NOTE), fillTemplate(t.text, RIG_NOTE, new Date())), true));
    },
    addPlugins: () => ui.open({ title: "Add plugins from a list", side: "full", body: <AddPlugins /> }),

    insertTemplate: (edit: { head: string; setHead: (h: string) => void }, insert: (t: string) => void, title: string) =>
      ui.open({
        title: "Insert a template",
        body: (
          <PickTemplate
            pick={(e) =>
              void ui.close().then(() => {
                try {
                  const filled = fillTemplate(e.text, title, new Date());
                  edit.setHead(mergeHead(edit.head, filled));
                  // The note has its own name already, so the template's big heading stays out.
                  insert(splitNote(filled).body.replace(/^\s*# [^\n]*\n+/, ""));
                } catch (err) {
                  ui.say((err as Error).message);
                }
              })
            }
          />
        ),
      }),

    renameNote: (path: string) =>
      ui.open({
        title: "Rename note",
        body: (
          <AskText
            label="New name"
            start={titleOf(path)}
            yes="Rename"
            problem={(v) => (v === titleOf(path) ? "That's the name it has now." : vault.nameProblem(v, path))}
            run={(name) => a.moveNote(path, join(folderOf(path), `${name}.md`))}
          />
        ),
      }),
    moveNote: (from: string, to: string) =>
      void ui.attempt(async () => {
        const plan = vault.planMove([[from, to]]);
        doMove(plan, () => vault.applyMove(plan), folderOf(from) === folderOf(to) ? `Renamed to ${titleOf(to)}.` : `Moved to ${folderOf(to) || "Vault"}.`);
      }),
    pickFolder: (path: string) =>
      ui.open({ title: `Move ${titleOf(path)}`, body: <PickFolder not={folderOf(path)} pick={(f) => void ui.close().then(() => a.moveNote(path, join(f, `${titleOf(path)}.md`)))} /> }),
    deleteNote: (path: string) =>
      void ui.attempt(async () => {
        const ids = await vault.remove([path]);
        ui.moved([]);
        ui.say(`${titleOf(path)} is in the Bin.`, { label: "Undo", run: () => void a.restore(ids) });
      }),
    restore: (ids: string[]) =>
      ui.attempt(async () => {
        const paths = await vault.restore(ids);
        ui.say(paths.length === 1 ? `Back in ${folderOf(paths[0]!) || "Vault"}: ${titleOf(paths[0]!)}` : `${paths.length} notes are back.`);
      }),
    versions: (path: string) => ui.open({ title: `Older versions of ${titleOf(path)}`, side: "full", body: <Versions path={path} /> }),
    noteMenu: (path: string) =>
      ui.open({
        title: titleOf(path),
        body: (
          <Menu
            rows={[
              ["Open", FileText, () => open(path)],
              ["Rename", Pencil, () => a.renameNote(path)],
              ["Move to another folder", FolderInput, () => a.pickFolder(path)],
              ["Delete", Trash2, () => a.deleteNote(path)],
            ]}
          />
        ),
      }),

    newFolder: (inside: string) =>
      ui.open({
        title: "New folder",
        body: (
          <AskText
            label={`Folder name, in ${inside || "Vault"}`}
            yes="Make folder"
            problem={(v) => (!v ? "Type a name." : !isGoodName(v) ? "That name can't be used." : undefined)}
            run={(name) => void ui.attempt(() => vault.addFolder(join(inside, name)))}
          />
        ),
      }),
    moveFolder: (from: string, to: string) =>
      void ui.attempt(async () => {
        const plan = vault.planFolderMove(from, to);
        doMove(plan, () => vault.applyFolderMove(from, to, plan), folderOf(from) === folderOf(to) ? `Renamed to ${titleOf(to)}.` : `Moved to ${folderOf(to) || "Vault"}.`);
      }),
    deleteFolder: (folder: string) => {
      const n = [...vault.entries.keys()].filter((p) => p.startsWith(`${folder}/`)).length;
      const go = () =>
        void ui.attempt(async () => {
          const ids = await vault.removeFolder(folder);
          ui.moved([]);
          ui.say(n ? `${n} ${n === 1 ? "note is" : "notes are"} in the Bin.` : "Folder deleted.", n ? { label: "Undo", run: () => void a.restore(ids) } : undefined);
        });
      if (!n) return go();
      ui.open({ title: "Delete folder", body: <Confirm text={`Delete "${titleOf(folder)}" and move the ${n === 1 ? "note" : `${n} notes`} in it to the Bin?`} yes="Delete" run={go} /> });
    },
    folderMenu: (folder: string) =>
      ui.open({
        title: titleOf(folder),
        body: (
          <Menu
            rows={[
              ["New note here", FilePlus, () => a.newNote(folder)],
              ["New folder in here", FolderPlus, () => a.newFolder(folder)],
              // The private folder keeps its name and place.
              ...(folder === PRIVATE ? [] : ([
                [
                  "Rename",
                  Pencil,
                  () =>
                    ui.open({
                      title: "Rename folder",
                      body: (
                        <AskText
                          label="New name"
                          start={titleOf(folder)}
                          yes="Rename"
                          problem={(v) => (v === titleOf(folder) ? "That's the name it has now." : isGoodName(v) ? undefined : "That name can't be used.")}
                          run={(name) => a.moveFolder(folder, join(folderOf(folder), name))}
                        />
                      ),
                    }),
                ],
                [
                  "Move to another folder",
                  FolderInput,
                  () => ui.open({ title: `Move ${titleOf(folder)}`, body: <PickFolder not={folderOf(folder)} inside={folder} pick={(f) => void ui.close().then(() => a.moveFolder(folder, join(f, titleOf(folder))))} /> }),
                ],
                ["Delete", Trash2, () => a.deleteFolder(folder)],
              ] satisfies MenuRow[])),
            ]}
          />
        ),
      }),

    importNotes: () =>
      void ui.attempt(async () => {
        const files = await pickFiles(".md,.zip");
        if (!files.length) return;
        const incoming: Incoming = readIncoming(files);
        ui.open({ title: "Import notes", body: <ImportReview incoming={incoming} /> });
      }),
  };
  return a;
}

export const useActions = () => makeActions(useUI());

/** Each choice closes the menu first, unless it opens something of its own. */
type MenuRow = [name: string, icon: typeof Pencil, run: () => void];
function Menu({ rows }: { rows: MenuRow[] }) {
  const { close } = useUI();
  return (
    <ul className="p-2">
      {rows.map(([name, Icon, run], i) => (
        <li key={name}>
          <RowButton data-first={i === 0 || undefined} onClick={() => void close().then(run)}>
            <Icon size={20} aria-hidden className="text-gold" /> {name}
          </RowButton>
        </li>
      ))}
    </ul>
  );
}
