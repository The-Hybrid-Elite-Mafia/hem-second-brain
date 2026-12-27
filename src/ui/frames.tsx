import { ArrowLeft, ArrowRight, BookOpen, Check, CircleAlert, CloudOff, Code, Ellipsis, FolderTree, Globe, House, ListTree, LoaderCircle, Menu, PanelLeft, PanelRight, Pencil, Plus, Search, Waypoints, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useSyncExternalStore } from "react";
import { folderOf, titleOf } from "../vault/note";
import { useActions } from "./actions";
import { routeTitle, type SaveLight, type Tab } from "./App";
import { graphRoute, isNote, type Route, useUI, useVault } from "./context";
import { SYNC_TEXT, SyncBanner, useSync } from "./sync";
import type { Mode } from "./NoteView";
import { IconButton, RowButton } from "./parts";

interface FrameProps {
  route: Route;
  mode: Mode;
  setMode: (m: Mode) => void;
  light: SaveLight;
  middle: ReactNode;
  left: ReactNode;
  outline: ReactNode;
}

const STATES = {
  // Shown while sync is off.
  saved: { Icon: Check, text: "Saved on this device" },
  saving: { Icon: LoaderCircle, text: "Saving" },
  failed: { Icon: CircleAlert, text: "Not saved. Trying again" },
};
function Saved({ light, className = "" }: { light: SaveLight; className?: string }) {
  const s = useSyncExternalStore(light.subscribe, light.get);
  const { state } = useSync();
  const own = STATES[s];
  // Once it's safe on the device, the line is about GitHub.
  const Icon = s !== "saved" ? own.Icon : state === "syncing" ? LoaderCircle : state === "offline" ? CloudOff : /^Needs you/.test(SYNC_TEXT[state]) ? CircleAlert : Check;
  const text = s === "saved" ? SYNC_TEXT[state] : own.text;
  return (
    <p data-save={s} data-sync={state} className={`flex min-w-0 items-center gap-1 text-quiet ${className}`}>
      <Icon size={14} aria-hidden className={`shrink-0 ${s === "failed" ? "text-gold" : ""}`} />
      <span className="truncate">{text}</span>
    </p>
  );
}

const MODES: [Mode, string, typeof Pencil][] = [
  ["live", "Edit", Pencil],
  ["read", "Read", BookOpen],
  ["source", "Source", Code],
];

function NoteMenu({ route, mode, setMode }: { route: Route; mode: Mode; setMode: (m: Mode) => void }) {
  const ui = useUI();
  const run = (r: () => void) => () => void ui.close().then(r);
  const want = isNote(route) ? ["researchthis", "clonethis", "fixthis", "insert", "attach", "property", "versions", "neargraph", "rename", "move", "delete"] : [];
  const rows = ui.commands().filter((c) => [...want, "export", "settings"].includes(c.id) && c.when !== false);
  return (
    <div className="overflow-y-auto p-2">
      {isNote(route) && (
        <div role="group" aria-label="View" className="mb-2 flex flex-wrap gap-2">
          {MODES.map(([m, name, Icon]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={run(() => setMode(m))} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg border border-line px-3 aria-pressed:border-teal aria-pressed:text-teal">
              <Icon size={18} aria-hidden /> {name}
            </button>
          ))}
        </div>
      )}
      <ul>
        {rows.map((c) => (
          <li key={c.id}>
            <RowButton onClick={run(c.run)}>{c.name}</RowButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Something under the finger that scrolls sideways or takes text keeps its own touches. */
const keepsTouch = (el: Element | null): boolean => {
  for (let e = el; e && !e.hasAttribute("data-swipe"); e = e.parentElement)
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX))) return true;
  return false;
};

/** So the Graph button starts near the note you were just in. */
const lastNote: { path?: string } = {};

export function PhoneFrame({ route, mode, setMode, light, middle, left, outline, keyboardUp }: FrameProps & { keyboardUp: boolean }) {
  const ui = useUI();
  const act = useActions();
  const touch = useRef<{ x: number; y: number; top: boolean; at: number }>(undefined);
  if (isNote(route)) lastNote.path = route.slice(1);
  const folders = () => ui.open({ title: "Notes", side: "left", body: left });
  const openOutline = () => ui.open({ title: "Links and outline", side: "right", body: outline });
  return (
    <>
      <header className="flex shrink-0 items-center border-b border-line bg-panel px-[4px] short:hidden">
        <IconButton label="Notes and folders" onClick={folders}>
          <Menu size={22} aria-hidden />
        </IconButton>
        <img src="/icons/crown.svg" alt="" className="mr-[8px] h-[22px] w-auto shrink-0" />
        <div className="min-w-0 flex-1 py-1">
          <h1 className="truncate text-[length:min(1.0625rem,6vw)] leading-tight font-semibold text-gold">{isNote(route) ? titleOf(route) : route === "home" ? "HEM SECOND BRAIN" : routeTitle(route)}</h1>
          <Saved light={light} className="text-[length:min(0.875rem,5vw)] leading-snug" />
        </div>
        {isNote(route) && (
          <IconButton label="Links and outline" onClick={openOutline}>
            <ListTree size={22} aria-hidden />
          </IconButton>
        )}
        <IconButton label="More" onClick={() => ui.open({ title: routeTitle(route), body: <NoteMenu route={route} mode={mode} setMode={setMode} /> })}>
          <Ellipsis size={22} aria-hidden />
        </IconButton>
      </header>
      <SyncBanner />
      <main
        data-swipe
        className="flex min-h-0 flex-1 flex-col"
        onTouchStart={(e) => {
          touch.current = undefined;
          const t = e.touches[0]!;
          // The very edge of the screen belongs to the phone's own Back swipe.
          if (e.touches.length > 1 || t.clientX < 28 || t.clientX > innerWidth - 28 || keepsTouch(e.target as Element)) return;
          let top = true;
          for (let el = e.target as Element | null; el && el !== e.currentTarget; el = el.parentElement) if (el.scrollTop > 0) top = false;
          touch.current = { x: t.clientX, y: t.clientY, top, at: Date.now() };
        }}
        onTouchEnd={(e) => {
          const s = touch.current;
          touch.current = undefined;
          const t = e.changedTouches[0]!;
          // A slow drag is someone selecting text.
          if (!s || Date.now() - s.at > 700 || !getSelection()!.isCollapsed) return;
          const [dx, dy] = [t.clientX - s.x, t.clientY - s.y];
          if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 2) {
            if (dx > 0) folders();
            else if (isNote(route)) openOutline();
          } else if (s.top && dy > 110 && dy > Math.abs(dx) * 2 && !keyboardUp) act.palette();
        }}
      >
        {middle}
      </main>
      {!keyboardUp && (
        <div className="shrink-0 border-t border-line bg-panel short:hidden">
          <div className="mx-3 mt-2 flex gap-2">
            <button type="button" onClick={() => ui.ask()} className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border border-teal bg-app px-3 text-left text-quiet">
              <Globe size={20} aria-hidden className="shrink-0 text-teal" /> Ask HEM Research
            </button>
            <button type="button" onClick={act.palette} className="flex min-h-12 shrink-0 items-center gap-2 rounded-xl border border-gold bg-app px-3 text-quiet" aria-label="Find anything">
              <Search size={20} aria-hidden className="shrink-0 text-gold" /> Find
            </button>
          </div>
          <nav aria-label="Main" className="flex pb-[env(safe-area-inset-bottom)]">
            {([
              ["Home", House, () => ui.go("home"), route === "home"],
              ["Notes", FolderTree, folders, false],
              ["Graph", Waypoints, () => ui.go(graphRoute(isNote(route) ? route.slice(1) : lastNote.path)), route.startsWith("graph")],
              ["New", Plus, act.capture, false],
            ] as const).map(([name, Icon, run, on]) => (
              <button key={name} type="button" onClick={run} aria-current={on ? "page" : undefined} className="flex min-h-[56px] flex-1 flex-col items-center justify-center text-quiet aria-[current]:text-gold">
                <Icon size={22} aria-hidden />
                <span className="text-[length:min(0.875rem,5vw)]">{name}</span>
              </button>
            ))}
          </nav>
        </div>
      )}
    </>
  );
}

interface Panels {
  left: boolean;
  right: boolean;
  leftWidth: number;
  rightWidth: number;
}
interface PcProps extends FrameProps {
  tabs: Tab[];
  active: string;
  pickTab: (id: string) => void;
  closeTab: (id: string) => void;
  panels: Panels;
  setPanels: (p: Partial<Panels>) => void;
}

function Divider({ label, width, set, dir }: { label: string; width: number; set: (w: number) => void; dir: 1 | -1 }) {
  const start = useRef<{ x: number; w: number }>(undefined);
  const to = (w: number) => set(Math.round(Math.min(480, Math.max(200, w))));
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={200}
      aria-valuemax={480}
      tabIndex={0}
      className="w-1.5 shrink-0 cursor-col-resize touch-none border-x border-line bg-panel hover:bg-teal"
      onPointerDown={(e: PointerEvent<HTMLElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
      }}
      onPointerMove={(e) => start.current && to(start.current.w + (e.clientX - start.current.x) * dir)}
      onPointerUp={() => (start.current = undefined)}
      onPointerCancel={() => (start.current = undefined)}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "ArrowLeft") to(width - 16 * dir);
        if (e.key === "ArrowRight") to(width + 16 * dir);
      }}
    />
  );
}

export function PcFrame({ route, mode, setMode, light, middle, left, outline, tabs, active, pickTab, closeTab, panels, setPanels }: PcProps) {
  const ui = useUI();
  const vault = useVault();
  const entry = isNote(route) ? vault.entries.get(route.slice(1)) : undefined;
  const words = entry ? (entry.body.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0) : 0;
  return (
    <>
      <div className="flex min-h-0 flex-1">
        {panels.left && (
          <>
            <aside aria-label="Notes" style={{ width: panels.leftWidth }} className="flex min-h-0 shrink-0 flex-col bg-panel">
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <img src="/icons/crown.svg" alt="" className="h-[28px] w-auto shrink-0" />
                <h1 className="truncate font-semibold tracking-wide text-gold">HEM SECOND BRAIN</h1>
              </div>
              {left}
            </aside>
            <Divider label="Width of the left panel" width={panels.leftWidth} set={(leftWidth) => setPanels({ leftWidth })} dir={1} />
          </>
        )}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center border-b border-line bg-panel">
            <IconButton label={panels.left ? "Hide the left panel" : "Show the left panel"} onClick={() => setPanels({ left: !panels.left })}>
              <PanelLeft size={18} aria-hidden />
            </IconButton>
            <div role="tablist" aria-label="Open tabs" className="flex min-w-0 flex-1 overflow-x-auto">
              {tabs.map((t) => (
                <div key={t.id} className={`flex max-w-56 min-w-24 items-center border-r border-line ${t.id === active ? "border-b-2 border-b-gold bg-app" : ""}`}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={t.id === active}
                    className="min-h-10 min-w-0 flex-1 truncate px-3 text-left"
                    onClick={() => pickTab(t.id)}
                    onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
                  >
                    {routeTitle(t.route)}
                  </button>
                  {tabs.length > 1 && (
                    <button type="button" aria-label={`Close ${routeTitle(t.route)}`} className="grid h-9 w-8 shrink-0 place-items-center rounded hover:bg-row" onClick={() => closeTab(t.id)}>
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </div>
              ))}
              <IconButton label="New tab" onClick={() => ui.go("home", { newTab: true })}>
                <Plus size={18} aria-hidden />
              </IconButton>
            </div>
            <IconButton label={panels.right ? "Hide links and outline" : "Show links and outline"} onClick={() => setPanels({ right: !panels.right })}>
              <PanelRight size={18} aria-hidden />
            </IconButton>
          </div>
          <SyncBanner />
          <div className="flex shrink-0 items-center gap-1 border-b border-line px-2">
            <IconButton label="Back" onClick={() => history.back()}>
              <ArrowLeft size={18} aria-hidden />
            </IconButton>
            <IconButton label="Forward" onClick={() => history.forward()}>
              <ArrowRight size={18} aria-hidden />
            </IconButton>
            <p className="min-w-0 flex-1 truncate px-2 text-quiet">
              {entry ? (
                <>
                  {["Vault", ...folderOf(entry.path).split("/").filter(Boolean)].join(" / ")} / <span className="text-main">{entry.title}</span>
                </>
              ) : (
                routeTitle(route)
              )}
            </p>
            {entry && (
              <div role="group" aria-label="View" className="flex rounded-lg border border-line">
                {MODES.map(([m, name, Icon]) => (
                  <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className="flex min-h-9 items-center gap-1.5 px-3 hover:bg-row aria-pressed:bg-row aria-pressed:text-teal">
                    <Icon size={16} aria-hidden /> {name}
                  </button>
                ))}
              </div>
            )}
            <IconButton label="More" onClick={() => ui.open({ title: routeTitle(route), body: <NoteMenu route={route} mode={mode} setMode={setMode} /> })}>
              <Ellipsis size={20} aria-hidden />
            </IconButton>
          </div>
          {middle}
        </main>
        {panels.right && (
          <>
            <Divider label="Width of the right panel" width={panels.rightWidth} set={(rightWidth) => setPanels({ rightWidth })} dir={-1} />
            <aside aria-label="Links and outline" style={{ width: panels.rightWidth }} className="flex min-h-0 shrink-0 flex-col bg-panel">
              {outline}
            </aside>
          </>
        )}
      </div>
      <footer className="flex shrink-0 items-center gap-4 border-t border-line bg-panel px-4 py-1 text-sm text-quiet">
        <Saved light={light} />
        <span className="flex-1" />
        {entry && <span>{words === 1 ? "1 word" : `${words.toLocaleString()} words`}</span>}
        <span>{vault.entries.size.toLocaleString()} notes</span>
      </footer>
    </>
  );
}
