import { ChevronDown, ChevronRight, Ellipsis, FilePlus, FileText, Folder, FolderOpen, FolderPlus, Globe, House, Lock, Search, Settings, Trash2, Waypoints } from "lucide-react";
import { type DragEvent, useMemo, useState } from "react";
import { folderOf, join, titleOf } from "../vault/note";
import { PRIVATE } from "../vault/private";
import { noteRoute, type Route, searchRoute, useUI, useVault } from "./context";
import { useActions } from "./actions";
import { BoxButton, IconButton, RowButton } from "./parts";

/** Which folders are open is remembered while the app runs. */
const openFolders = new Set<string>(["Inbox"]);
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

export function LeftPanel({ route }: { route: Route }) {
  const ui = useUI();
  const act = useActions();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 p-3">
        {ui.pc && (
          <button type="button" onClick={act.palette} className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-app px-3 text-left text-quiet hover:border-teal">
            <Search size={18} aria-hidden /> Search notes, tags, commands
          </button>
        )}
        {ui.pc && (
          <BoxButton onClick={() => ui.go("research")}>
            <Globe size={18} aria-hidden className="text-teal" /> HEM Research
          </BoxButton>
        )}
        <div className="flex gap-2">
          <BoxButton className="flex-1 !px-2" onClick={() => act.newNote("Inbox")}>
            <FilePlus size={18} aria-hidden /> New note
          </BoxButton>
          <BoxButton className="flex-1 !px-2" onClick={() => act.newFolder("")}>
            <FolderPlus size={18} aria-hidden /> New folder
          </BoxButton>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <Tree route={route} />
        <TagList />
      </div>
      <nav aria-label="More" className="grid shrink-0 grid-cols-2 border-t border-line p-1">
        {([["home", "Home", House], ["graph", "Graph", Waypoints], ["bin", "Bin", Trash2], ["settings", "Settings", Settings]] as const).map(([r, name, Icon]) => (
          <button key={r} type="button" aria-current={route === r ? "page" : undefined} onClick={() => ui.go(r)} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-1 hover:bg-row aria-[current]:bg-row pc:min-h-10">
            <Icon size={18} aria-hidden /> {name}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Tree({ route }: { route: Route }) {
  const vault = useVault();
  const [, redraw] = useState(0);
  const [over, setOver] = useState<string>();
  const act = useActions();
  const ui = useUI();
  const data = useMemo(() => {
    const folders = new Map<string, string[]>();
    const notes = new Map<string, string[]>();
    const push = (m: Map<string, string[]>, k: string, v: string) => (m.get(k) ?? m.set(k, []).get(k)!).push(v);
    for (const f of vault.allFolders()) push(folders, folderOf(f), f);
    for (const p of vault.entries.keys()) push(notes, folderOf(p), p);
    for (const l of notes.values()) l.sort((a, b) => byName(titleOf(a), titleOf(b)));
    return { folders, notes };
  }, [vault, vault.version]);

  const drop = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("application/x-hem")) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(folder);
    },
    onDragLeave: () => setOver(undefined),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setOver(undefined);
      const [kind, path] = JSON.parse(e.dataTransfer.getData("application/x-hem")) as ["note" | "folder", string];
      if (folderOf(path) === folder || path === folder) return;
      if (kind === "note") act.moveNote(path, join(folder, `${titleOf(path)}.md`));
      else act.moveFolder(path, join(folder, titleOf(path)));
    },
  });
  const drag = (kind: "note" | "folder", path: string) => ({
    draggable: ui.pc,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.setData("application/x-hem", JSON.stringify([kind, path]));
      e.dataTransfer.effectAllowed = "move";
    },
  });

  const level = (folder: string, depth: number) => (
    <ul className={depth ? "ml-4 border-l border-line pl-1" : ""}>
      {(data.folders.get(folder) ?? []).map((f) => {
        const isOpen = openFolders.has(f);
        const Icon = f === PRIVATE ? Lock : isOpen ? FolderOpen : Folder;
        return (
          <li key={f} {...drop(f)}>
            <div className={`flex items-center rounded-lg ${over === f ? "outline-2 outline-teal" : ""}`} {...drag("folder", f)} onContextMenu={(e) => (e.preventDefault(), act.folderMenu(f))}>
              <RowButton
                aria-expanded={isOpen}
                className="min-w-0 flex-1 !gap-2 !px-1 pc:!min-h-9"
                onClick={() => {
                  if (!openFolders.delete(f)) openFolders.add(f);
                  redraw((n) => n + 1);
                }}
              >
                {isOpen ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                <Icon size={18} aria-hidden className="shrink-0 text-gold" />
                <span className="truncate">{titleOf(f)}</span>
              </RowButton>
              <IconButton label={`Menu for ${titleOf(f)}`} className="text-quiet pc:!h-9" onClick={() => act.folderMenu(f)}>
                <Ellipsis size={18} aria-hidden />
              </IconButton>
            </div>
            {isOpen && level(f, depth + 1)}
          </li>
        );
      })}
      {(data.notes.get(folder) ?? []).map((p) => (
        <li key={p} {...drag("note", p)}>
          <RowButton
            aria-current={route === noteRoute(p) ? "page" : undefined}
            className="!gap-2 !px-2 aria-[current]:bg-row pc:!min-h-9"
            onClick={(e) => ui.go(noteRoute(p), { newTab: e.ctrlKey || e.metaKey })}
            onAuxClick={(e) => e.button === 1 && ui.go(noteRoute(p), { newTab: true })}
            onContextMenu={(e) => (e.preventDefault(), act.noteMenu(p))}
          >
            <FileText size={16} aria-hidden className="shrink-0 text-quiet" />
            <span className="truncate">{titleOf(p)}</span>
          </RowButton>
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-label="Folders" {...drop("")} className={over === "" ? "rounded-lg outline-2 outline-teal" : ""}>
      <h2 className="px-2 py-1 text-sm font-semibold text-quiet">Vault</h2>
      {level("", 0)}
    </section>
  );
}

function TagList() {
  const vault = useVault();
  const ui = useUI();
  const tags = useMemo(() => vault.tagCounts(), [vault, vault.version]);
  if (!tags.length) return null;
  return (
    <section aria-label="Tags" className="mt-3 border-t border-line pt-2">
      <h2 className="px-2 py-1 text-sm font-semibold text-quiet">Tags</h2>
      <ul className="flex flex-wrap gap-x-2 gap-y-1 px-2">
        {tags.map((t) => (
          <li key={t.name}>
            <button type="button" onClick={() => ui.go(searchRoute(`tag:${t.name}`))} className="flex min-h-12 items-center pc:min-h-8">
              <span className="rounded-full border border-line px-3 py-1 text-teal">
                #{t.name} <span className="text-quiet">{t.count}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
