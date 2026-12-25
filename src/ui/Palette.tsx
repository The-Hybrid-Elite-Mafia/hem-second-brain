import { FilePlus, FileText, Pin, PinOff, Search, SquareChevronRight, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { storage } from "../device";
import { folderOf } from "../vault/note";
import { fuzzy } from "../vault/search";
import { useActions } from "./actions";
import { type Command, noteRoute, searchRoute, useUI, useVault } from "./context";
import { showKeys } from "./hotkeys";
import { IconButton } from "./parts";

interface Item {
  key: string;
  icon: ReactNode;
  name: string;
  side?: string;
  score: number;
  /** Runs after the palette is gone. */
  run: (newTab: boolean) => void;
  command?: Command;
}

/** One box that finds notes, runs commands and starts a full search. With kind "notes" it's the quick switcher. */
export function Palette({ kind }: { kind: "all" | "notes" }) {
  const ui = useUI();
  const act = useActions();
  const vault = useVault();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [pins, setPins] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  useEffect(() => {
    void storage.getSetting<string[]>("pinned-commands").then((p) => setPins(p ?? []));
    void storage.getSetting<string[]>("recent-commands").then((r) => setRecent(r ?? []));
  }, []);

  const typed = q.trim();
  const items: Item[] = [];
  const notes = vault.notes
    .filter((e) => !e.isTemplate || typed)
    .flatMap((e) => {
      const alias = typed ? e.aliases.map((a) => ({ a, s: fuzzy(typed, a) })).sort((x, y) => y.s - x.s)[0] : undefined;
      const own = typed ? fuzzy(typed, e.title) : e.savedAt;
      const useAlias = alias && alias.s > own;
      const score = useAlias ? alias.s : own;
      return score < 0 ? [] : [{ e, score, side: useAlias ? `also called ${alias.a}` : folderOf(e.path) || "Vault" }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, typed ? 30 : 8);
  for (const { e, score, side } of notes) items.push({ key: `n${e.path}`, icon: <FileText size={18} aria-hidden />, name: e.title, side, score, run: (newTab) => ui.go(noteRoute(e.path), { newTab }) });

  if (kind === "all") {
    const commands = ui.commands().filter((c) => c.when !== false && c.id !== "palette");
    const rank = (c: Command) => (pins.includes(c.id) ? 2000 - pins.indexOf(c.id) : recent.includes(c.id) ? 1000 - recent.indexOf(c.id) : 0);
    const found: Item[] = commands
      .map((c) => ({
        key: `c${c.id}`,
        icon: <SquareChevronRight size={18} aria-hidden className="text-gold" />,
        name: c.name,
        side: ui.hotkeys[c.id] ? showKeys(ui.hotkeys[c.id]!) : undefined,
        score: typed ? fuzzy(typed, c.name) : rank(c),
        command: c,
        run: () => {
          void storage.setSetting("recent-commands", [c.id, ...recent.filter((r) => r !== c.id)].slice(0, 5));
          c.run();
        },
      }))
      .filter((c) => c.score >= 0)
      .sort((a, b) => b.score - a.score);
    if (typed) {
      items.push(...found);
      items.sort((a, b) => b.score - a.score);
      items.push({ key: "search", icon: <Search size={18} aria-hidden className="text-teal" />, name: `Search inside all notes for "${typed}"`, score: 0, run: () => ui.go(searchRoute(typed)) });
    } else {
      // Pinned ones go on top, above the recent notes.
      items.unshift(...found.filter((f) => pins.includes(f.command!.id)));
      items.push(...found.filter((f) => !pins.includes(f.command!.id)));
    }
  }
  const canMake = typed && !vault.nameProblem(typed) && !vault.find(typed);
  if (canMake) items.push({ key: "new", icon: <FilePlus size={18} aria-hidden className="text-teal" />, name: `Make a note called "${typed}"`, score: 0, run: () => void act.createNamed(typed) });
  const index = Math.min(at, items.length - 1);

  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, q]);

  const run = (i: Item | undefined, newTab = false) => i && void ui.close().then(() => i.run(newTab));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setAt(Math.min(items.length - 1, index + 1));
    else if (e.key === "ArrowUp") setAt(Math.max(0, index - 1));
    else if (e.key === "Enter") run(items[index], e.ctrlKey || e.metaKey);
    else return;
    e.preventDefault();
  };
  const pin = (c: Command) => {
    const next = pins.includes(c.id) ? pins.filter((p) => p !== c.id) : [...pins, c.id];
    setPins(next);
    void storage.setSetting("pinned-commands", next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line p-2">
        <input
          data-first
          role="combobox"
          aria-expanded
          aria-controls={id}
          aria-activedescendant={items[index] ? `${id}-${index}` : undefined}
          aria-label={kind === "notes" ? "Find a note" : "Find a note or a command"}
          placeholder={kind === "notes" ? "Find or make a note" : "Find anything"}
          enterKeyHint="go"
          autoComplete="off"
          autoCapitalize="off"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKey}
          className="min-h-12 min-w-0 flex-1 rounded-lg border border-line bg-app px-3 text-lg placeholder:text-quiet"
        />
        <IconButton label="Close" onClick={() => void ui.close()}>
          <X size={22} aria-hidden />
        </IconButton>
      </div>
      <ul ref={list} id={id} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.map((i, n) => (
          <li key={i.key} id={`${id}-${n}`} role="option" aria-selected={n === index} className="flex items-center rounded-lg aria-selected:bg-row">
            <button type="button" tabIndex={-1} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 text-left" onClick={(e) => run(i, e.ctrlKey || e.metaKey)}>
              <span className="shrink-0">{i.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{i.name}</span>
                {i.side && !i.command && <span className="block truncate text-sm text-quiet">{i.side}</span>}
              </span>
              {i.command && i.side && ui.pc && <kbd className="shrink-0 rounded border border-line px-1.5 font-sans text-sm text-quiet">{i.side}</kbd>}
            </button>
            {i.command && (
              <IconButton label={`${pins.includes(i.command.id) ? "Unpin" : "Pin"} ${i.name}`} aria-pressed={pins.includes(i.command.id)} className={pins.includes(i.command.id) ? "text-gold" : "text-quiet"} onClick={() => pin(i.command!)}>
                {pins.includes(i.command.id) ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}
              </IconButton>
            )}
          </li>
        ))}
        {!items.length && <li className="p-3 text-quiet">Nothing found.</li>}
      </ul>
    </div>
  );
}
