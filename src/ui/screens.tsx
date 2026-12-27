import { CircleAlert, CopyPlus, Download, FileText, FolderInput, Keyboard, LayoutTemplate, ListPlus, MonitorDown, PlugZap, RotateCcw, Search, Trash2, Wrench } from "lucide-react";
import { type ReactNode, useDeferredValue, useEffect, useMemo, useState } from "react";
import { install, isInstalled, saveToDownloads, storage, storageFacts, watchInstall } from "../device";
import { localDate } from "../vault/head";
import { folderOf, titleOf } from "../vault/note";
import { search } from "../vault/search";
import { exportZip } from "../vault/zip";
import { useActions } from "./actions";
import { noteRoute, searchRoute, type UI, useUI, useVault } from "./context";
import { DEFAULT_KEYS, keyProblem, keysOf } from "./hotkeys";
import { FileList } from "./files";
import { ResearchPart } from "./research";
import { SyncPart } from "./sync";
import { KeyboardTest } from "./KeyboardTest";
import { BoxButton, Confirm, GoldButton, inputClass, RowButton } from "./parts";

const Page = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-5">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children}
    </div>
  </div>
);
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="flex flex-col gap-2">
    <h2 className="text-lg font-semibold text-gold">{title}</h2>
    {children}
  </section>
);

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function HomeScreen() {
  const ui = useUI();
  const act = useActions();
  const vault = useVault();
  const real = vault.notes.filter((e) => !e.isTemplate);
  const open = real.filter((e) => e.type === "problem" && !["solved", "gave-up"].includes(String(e.fields.status ?? ""))).sort((a, b) => b.savedAt - a.savedAt);
  const recent = [...real].sort((a, b) => b.savedAt - a.savedAt).slice(0, 8);
  const row = (path: string, side: string) => (
    <li key={path}>
      <RowButton onClick={(e) => ui.go(noteRoute(path), { newTab: e.ctrlKey || e.metaKey })}>
        <FileText size={18} aria-hidden className="shrink-0 text-quiet" />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{titleOf(path)}</span>
          <span className="block truncate text-sm text-quiet">{side}</span>
        </span>
      </RowButton>
    </li>
  );
  return (
    <Page title="Home">
      <BoxButton className="!border-gold" onClick={() => ui.ask({ type: "clone", text: "" })}>
        <CopyPlus size={20} aria-hidden className="text-gold" /> CLONE
      </BoxButton>
      <div className="grid gap-3 sm:grid-cols-3">
        <BoxButton onClick={act.myRig}>
          <Wrench size={20} aria-hidden className="text-gold" /> {vault.rig() ? "My Rig" : "Fill in My Rig"}
        </BoxButton>
        <BoxButton onClick={() => act.byType("plugin")}>
          <PlugZap size={20} aria-hidden className="text-gold" /> Add a plugin
        </BoxButton>
        <BoxButton onClick={() => act.byType("problem")}>
          <CircleAlert size={20} aria-hidden className="text-gold" /> Log a problem
        </BoxButton>
      </div>
      <Part title="Open problems">{open.length ? <ul>{open.slice(0, 10).map((e) => row(e.path, `${e.fields.status ?? "no status"}${e.fields.plugin ? `, ${String(e.fields.plugin).replace(/^\[\[|\]\]$/g, "")}` : ""}`))}</ul> : <p className="text-quiet">None logged.</p>}</Part>
      <Part title="Recent notes">
        <ul>{recent.map((e) => row(e.path, `${folderOf(e.path) || "Vault"}, saved ${when(e.savedAt)}`))}</ul>
      </Part>
    </Page>
  );
}

const TIPS = ["low end", '"exact words"', "one OR two", "-without", "tag:plugin/eq", "file:name", "path:Inbox", "line:(both words)", "section:(both words)", "[status:open]"];

export function SearchScreen({ start }: { start: string }) {
  const ui = useUI();
  const vault = useVault();
  const [q, setQ] = useState(start);
  const [seen, setSeen] = useState(start);
  if (start !== seen) {
    setSeen(start);
    setQ(start);
  }
  const later = useDeferredValue(q);
  const hits = useMemo(() => search(vault.entries.values(), later), [vault, vault.version, later]);
  return (
    <Page title="Search">
      <div className="flex items-center gap-2">
        <Search size={20} aria-hidden className="shrink-0 text-quiet" />
        <input
          autoFocus={!start}
          type="search"
          aria-label="Search all notes"
          placeholder="Search all notes"
          autoCapitalize="off"
          autoComplete="off"
          className={`${inputClass} text-lg`}
          value={q}
          onChange={(e) => {
            const v = e.target.value;
            setQ(v);
            setSeen(v);
            ui.go(searchRoute(v), { replace: true });
          }}
        />
      </div>
      {later.trim() ? (
        <section aria-label="Results">
          <p role="status" className="text-quiet">
            {hits.length === 0 ? "Nothing found." : `${hits.length} ${hits.length === 1 ? "note" : "notes"}${hits.length > 100 ? ", showing the best 100" : ""}`}
          </p>
          <ul>
            {hits.slice(0, 100).map(({ entry, lines }) => (
              <li key={entry.path} className="border-b border-line py-1">
                <RowButton onClick={(e) => ui.go(noteRoute(entry.path), { newTab: e.ctrlKey || e.metaKey })}>
                  <FileText size={18} aria-hidden className="shrink-0 text-gold" />
                  <span className="min-w-0 flex-1 truncate font-semibold">{entry.title}</span>
                  <span className="shrink-0 truncate text-sm text-quiet">{folderOf(entry.path) || "Vault"}</span>
                </RowButton>
                {lines.map((l) => (
                  <RowButton key={l.pos} className="!pl-9 text-quiet" onClick={() => ui.go(noteRoute(entry.path), { pos: l.pos })}>
                    <span className="line-clamp-2">{l.text}</span>
                  </RowButton>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <Part title="Ways to search">
          <ul className="flex flex-wrap gap-2">
            {TIPS.map((t) => (
              <li key={t} className="rounded-lg border border-line bg-card px-3 py-1 font-mono text-sm">
                {t}
              </li>
            ))}
          </ul>
        </Part>
      )}
    </Page>
  );
}

export function BinScreen() {
  const ui = useUI();
  const act = useActions();
  const vault = useVault();
  const items = [...vault.bin].sort((a, b) => b.deletedAt - a.deletedAt);
  return (
    <Page title="Bin">
      <p className="text-quiet">Deleted notes stay here until you empty the Bin.</p>
      {items.length === 0 ? (
        <p>The Bin is empty.</p>
      ) : (
        <>
          <ul>
            {items.map((b) => (
              <li key={b.id} className="flex items-center gap-3 border-b border-line py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{titleOf(b.path)}</span>
                  <span className="block truncate text-sm text-quiet">
                    {folderOf(b.path) || "Vault"}, deleted {when(b.deletedAt)}
                  </span>
                </span>
                <BoxButton onClick={() => void act.restore([b.id])}>
                  <RotateCcw size={18} aria-hidden /> Restore
                </BoxButton>
              </li>
            ))}
          </ul>
          <BoxButton
            onClick={() =>
              ui.open({
                title: "Empty the Bin",
                body: <Confirm text={`Delete ${items.length === 1 ? "this note" : `these ${items.length} notes`} for good? This can't be undone.`} yes="Delete for good" run={() => void ui.attempt(() => vault.emptyBin(items.map((b) => b.id)))} />,
              })
            }
          >
            <Trash2 size={18} aria-hidden /> Empty the Bin
          </BoxButton>
        </>
      )}
    </Page>
  );
}

export function exportVault(ui: UI) {
  return ui.attempt(async () => {
      const notes = ui.vault.notes;
      const name = `HEM Vault ${localDate(new Date())}.zip`;
      const files = (await Promise.all([...ui.vault.assets.keys()].map((p) => storage.readAsset(p)))).filter((f) => f !== undefined);
      saveToDownloads(name, exportZip(notes, files), "application/zip");
      ui.say(`Made ${name} with ${notes.length} notes${files.length ? ` and ${files.length} ${files.length === 1 ? "file" : "files"}` : ""}. Look in Downloads.`);
    });
}

export function SettingsScreen({ version }: { version: string }) {
  const ui = useUI();
  const act = useActions();
  const [facts, setFacts] = useState<Awaited<ReturnType<typeof storageFacts>>>();
  const [canInstall, setCanInstall] = useState(false);
  useEffect(() => void storageFacts().then(setFacts), []);
  useEffect(() => {
    const stop = watchInstall(setCanInstall);
    return () => void stop();
  }, []);
  return (
    <Page title="Settings">
      <Part title="Your setup">
        <BoxButton onClick={act.myRig}>
          <Wrench size={18} aria-hidden /> {ui.vault.rig() ? "Open My Rig" : "Fill in My Rig"}
        </BoxButton>
        <BoxButton onClick={act.addPlugins}>
          <ListPlus size={18} aria-hidden /> Add plugins from a list
        </BoxButton>
      </Part>
      <SyncPart />
      <ResearchPart />
      <Part title="Backup">
        <p className="text-quiet">A zip holds every note, picture and file, and opens on any computer. Export now and then to keep a copy somewhere else.</p>
        <GoldButton onClick={() => void exportVault(ui)}>
          <Download size={18} aria-hidden /> Export Vault as .zip
        </GoldButton>
        <BoxButton onClick={act.importNotes}>
          <FolderInput size={18} aria-hidden /> Import notes (.zip or .md)
        </BoxButton>
      </Part>
      <Part title="Pictures and files">
        <FileList />
      </Part>
      <Part title="This device">
        {isInstalled() ? (
          <p>Installed as an app.</p>
        ) : canInstall ? (
          <BoxButton onClick={() => void install()}>
            <MonitorDown size={18} aria-hidden /> Install the app
          </BoxButton>
        ) : (
          <p className="text-quiet">To install, open the browser's menu and look for Install or Add to Home screen.</p>
        )}
        {facts && (
          <p className="text-quiet">
            {facts.kept ? "The browser has agreed not to clear your notes on its own." : "The browser hasn't promised to keep your notes if it runs low on space. Installing the app usually helps."}
            {facts.usedBytes !== undefined && ` The app and your notes use ${(facts.usedBytes / 1e6).toFixed(1)} MB.`}
          </p>
        )}
      </Part>
      <Hotkeys />
      <Part title="Help">
        <BoxButton onClick={() => ui.open({ title: "Keyboard test", side: "full", body: <KeyboardTest /> })}>
          <Keyboard size={18} aria-hidden /> Keyboard test
        </BoxButton>
        <BoxButton onClick={act.fromTemplate}>
          <LayoutTemplate size={18} aria-hidden /> Templates
        </BoxButton>
        <p className="text-quiet">
          Version {version}.{" "}
          <a className="cm-link" href="/licenses.txt" target="_blank" rel="noreferrer">
            Licences of the free packages used
          </a>
        </p>
      </Part>
    </Page>
  );
}

function Hotkeys() {
  const ui = useUI();
  const [waiting, setWaiting] = useState<string>();
  const [why, setWhy] = useState("");
  useEffect(() => {
    if (!waiting) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const keys = keysOf(e);
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey) return setWaiting(undefined);
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") return setWaiting(undefined);
      if (!keys) return;
      const problem = keyProblem(keys, waiting, ui.hotkeys);
      setWhy(problem ?? "");
      if (problem) return;
      ui.setHotkeys({ ...ui.hotkeys, [waiting]: keys });
      setWaiting(undefined);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [waiting, ui]);
  if (!ui.pc) return null;
  const names = new Map(ui.commands().map((c) => [c.id, c.name]));
  return (
    <Part title="Hotkeys">
      <ul>
        {Object.keys(DEFAULT_KEYS).map((id) => (
          <li key={id} className="flex items-center justify-between gap-3 border-b border-line py-1">
            <span>{names.get(id)}</span>
            <BoxButton aria-label={`${names.get(id)}: ${ui.hotkeys[id]}. Change`} className="min-w-36" onClick={() => (setWhy(""), setWaiting(id))}>
              {waiting === id ? "Press the keys" : ui.hotkeys[id]}
            </BoxButton>
          </li>
        ))}
      </ul>
      {why && <p role="alert">{why}</p>}
      <BoxButton onClick={() => ui.setHotkeys(DEFAULT_KEYS)}>Put them back to normal</BoxButton>
    </Part>
  );
}
