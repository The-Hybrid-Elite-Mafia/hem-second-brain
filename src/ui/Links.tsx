import { ArrowDownAZ, ClockArrowDown, Link2 } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import type { Mention } from "../vault/links";
import { titleOf } from "../vault/note";
import { useUI, useVault } from "./context";
import { BoxButton, IconButton, inputClass, RowButton } from "./parts";

/** What links here, and what names this note without a link. */
export function Links({ path, open }: { path?: string; open: (path: string, pos: number) => void }) {
  const vault = useVault();
  const ui = useUI();
  const [q, setQ] = useState("");
  const [byName, setByName] = useState(true);
  const { version } = vault;
  const [linked, plain] = useMemo(() => (path ? [vault.mentions(path), vault.unlinked(path)] : [[], []]), [vault, version, path]);
  if (!path || !vault.entries.has(path)) return <p className="p-4 text-quiet">Open a note to see what links to it.</p>;
  const want = q.trim().toLowerCase();
  const groups = (list: Mention[]) => {
    const m = new Map<string, Mention[]>();
    for (const x of list) if (!want || `${x.entry.title}\n${x.line}`.toLowerCase().includes(want)) (m.get(x.entry.path) ?? m.set(x.entry.path, []).get(x.entry.path)!).push(x);
    return [...m.values()].sort((a, b) => (byName ? a[0]!.entry.title.localeCompare(b[0]!.entry.title) : b[0]!.entry.savedAt - a[0]!.entry.savedAt));
  };
  const part = (title: string, list: Mention[], none: string, extra?: (m: Mention) => ReactNode) => (
    <section aria-label={title}>
      <h3 className="px-2 pt-3 pb-1 font-semibold text-gold">
        {title} ({list.length})
      </h3>
      {!list.length && <p className="px-2 text-quiet">{none}</p>}
      <ul>
        {groups(list).map((g) => (
          <li key={g[0]!.entry.path} className="border-b border-line py-1">
            <p className="px-2 pt-1 font-semibold break-words">{g[0]!.entry.title}</p>
            {g.map((m, i) => (
              <div key={i} className="flex items-center gap-1">
                <RowButton className="min-w-0 flex-1 !px-2 text-quiet" onClick={() => open(m.entry.path, m.pos)}>
                  <span className="line-clamp-3 break-words">{m.pos < 0 ? `Property: ${m.line.replace(/^- /, "")}` : m.line}</span>
                </RowButton>
                {extra?.(m)}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <div className="flex items-center gap-1">
        <input type="search" aria-label="Filter the links" placeholder="Filter" className={inputClass} value={q} onChange={(e) => setQ(e.target.value)} />
        <IconButton label={byName ? "Sorted by name. Sort by newest" : "Sorted by newest. Sort by name"} onClick={() => setByName(!byName)}>
          {byName ? <ArrowDownAZ size={18} aria-hidden /> : <ClockArrowDown size={18} aria-hidden />}
        </IconButton>
      </div>
      {part("Linked mentions", linked, "No note links here yet.")}
      {part("Unlinked mentions", plain, "No other note names this one.", (m) => (
        <BoxButton
          className="shrink-0 !px-3 pc:min-h-9"
          aria-label={`Link it in ${m.entry.title}`}
          onClick={() => void ui.attempt(async () => (await vault.linkIt(path, m), ui.say(`Linked from ${m.entry.title} to ${titleOf(path)}.`)))}
        >
          <Link2 size={16} aria-hidden /> Link it
        </BoxButton>
      ))}
    </div>
  );
}
