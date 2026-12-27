import { useEffect, useMemo, useRef, useState } from "react";
import { askToKeepData, becomeOnlyCopy, deviceName, drafts, onLeaving, onReturn, openLink, startOffline, storage } from "../device";
import type { EditorHooks } from "../editor/setup";
import { Research } from "../research/store";
import { api } from "../sync/api";
import { Sync } from "../sync/engine";
import { splitNote, titleOf } from "../vault/note";
import { headings } from "../vault/scan";
import { Saver, type SaveState } from "../vault/saver";
import { starterNotes } from "../vault/starters";
import { templateFiles } from "../vault/templates";
import { Refused, Vault } from "../vault/vault";
import { makeActions } from "./actions";
import { type Command, graphRoute, isNote, noteRoute, type Overlay, type Route, searchRoute, type UI, UIContext, usePc, useUI, useVault } from "./context";
import { DEFAULT_KEYS, keysOf } from "./hotkeys";
import { GraphScreen } from "./graph";
import { Links } from "./Links";
import { ConflictScreen } from "./sync";
import { KeyboardTest } from "./KeyboardTest";
import { type Mode, type NoteHandle, NoteView, useKeyboardUp } from "./NoteView";
import { Opening } from "./Opening";
import { OverlayBox } from "./parts";
import { BinScreen, exportVault, HomeScreen, SearchScreen, SettingsScreen } from "./screens";
import { isPrivate } from "../vault/private";
import { JobScreen, jobRoute, keepClones, ResearchPanel, ResearchScreen } from "./research";
import { PcFrame, PhoneFrame } from "./frames";
import { LeftPanel } from "./LeftPanel";

declare const __VERSION__: string;

export interface Tab {
  id: string;
  route: Route;
}
interface Spot {
  tab?: string;
  depth?: number;
  overlay?: boolean;
}

const SCREENS = ["home", "settings", "bin", "graph", "conflicts", "research"];
const hashFor = (r: Route) => `#${r.split("/").map(encodeURIComponent).join("/")}`;
function routeFromHash(): Route | undefined {
  try {
    const r = decodeURIComponent(location.hash.slice(1));
    if (r.startsWith("/") || r.startsWith("search/") || r.startsWith("graph/") || r.startsWith("research/") || SCREENS.includes(r)) return r;
  } catch {
    // A mangled address opens the home screen.
  }
}
export const routeTitle = (r: Route) => (isNote(r) ? titleOf(r) : r.startsWith("search/") ? "Search" : r.startsWith("graph") ? "Graph" : r === "conflicts" ? "Pick a version" : r.startsWith("research") ? "HEM Research" : r[0]!.toUpperCase() + r.slice(1));
const spot = () => (history.state ?? {}) as Spot;

/** Save state changes often while typing, so it lives outside the big component. */
export class SaveLight {
  state: SaveState = "saved";
  private runs = new Set<() => void>();
  set = (s: SaveState) => {
    if (s === this.state) return;
    this.state = s;
    for (const r of this.runs) r();
  };
  subscribe = (r: () => void) => {
    this.runs.add(r);
    return () => void this.runs.delete(r);
  };
  get = () => this.state;
}

const light = new SaveLight();
const vault = new Vault(storage);
const saver = new Saver((path, text) => vault.write(path, text), light.set, 300, 1000, 3000, { keep: (p, t) => drafts.keep(p, t, vault.entries.get(p)?.text ?? null), drop: drafts.drop });

const sync = new Sync(vault, saver, storage, api, deviceName);
const research = new Research();

export function App() {
  const [stage, setStage] = useState<"opening" | "waiting" | "failed" | "ready">("opening");
  const [problem, setProblem] = useState("");
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState("");
  const [mode, setModeState] = useState<Mode>("live");
  const [hotkeys, setHotkeysState] = useState(DEFAULT_KEYS);
  const [overlay, setOverlay] = useState<(Overlay & { id: number }) | undefined>();
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } }>();
  const [update, setUpdate] = useState<{ use: () => void }>();
  const [panels, setPanelsState] = useState({ left: true, right: true, leftWidth: 280, rightWidth: 240 });
  const pc = usePc();
  const keyboardUp = useKeyboardUp();
  const note = useRef<NoteHandle>(null);
  /** What to do once the next note is on screen. */
  const arriving = useRef<{ pos?: number; part?: string; edit?: boolean }>(undefined);
  const renamed = useRef(new Map<string, string>());
  const [fresh, setFresh] = useState("");

  const route = tabs.find((t) => t.id === active)?.route ?? "home";
  const now = useRef({ tabs, active, route, overlay, mode, hotkeys, panels });
  now.current = { tabs, active, route, overlay, mode, hotkeys, panels };

  const ui = useMemo<UI>(() => {
    let nextOverlay = 1;
    const setTabsNow = (t: Tab[], a: string) => {
      now.current = { ...now.current, tabs: t, active: a, route: t.find((x) => x.id === a)!.route };
      setTabs(t);
      setActive(a);
    };
    const ui: UI = {
      vault,
      saver,
      sync,
      research,
      ask: (start) => {
        if (start) research.draft = start;
        research.wantsFocus++;
        // On the PC the box may already be on the right.
        if (now.current.route === "research" || (pc && now.current.panels.right && lastSide === "research")) void ui.close().then(() => research.poke());
        else ui.go("research");
      },
      pc,
      hotkeys,
      open: (o) => {
        if (!now.current.overlay) history.pushState({ ...spot(), overlay: true }, "");
        const next = { ...o, id: nextOverlay++ };
        now.current.overlay = next;
        setOverlay(next);
      },
      close: () => {
        if (!now.current.overlay) return Promise.resolve();
        return new Promise((resolve) => {
          window.addEventListener("popstate", () => resolve(), { once: true });
          history.back();
        });
      },
      go: async (r, o = {}) => {
        if (now.current.overlay) await ui.close();
        const { tabs, active, route } = now.current;
        const { pos, part, edit } = o;
        if (r === route && !o.newTab) {
          if (pos !== undefined || part) note.current?.jump({ pos, part });
          return;
        }
        if (o.replace) {
          setTabsNow(tabs.map((t) => (t.id === active ? { ...t, route: r } : t)), active);
          history.replaceState(spot(), "", hashFor(r));
          return;
        }
        if (!(await saver.flush())) return ui.say("This note isn't saved yet, so it stays open. Free some space on the device and try again.");
        arriving.current = { pos, part, edit };
        if (edit) {
          setFresh(r);
          if (now.current.mode === "read") setModeState("live");
        }
        const tab = o.newTab && pc ? { id: crypto.randomUUID(), route: r } : { id: active, route: r };
        const next = o.newTab && pc ? tabs.toSpliced(tabs.findIndex((t) => t.id === active) + 1, 0, tab) : tabs.map((t) => (t.id === active ? tab : t));
        history.pushState({ tab: tab.id, depth: (spot().depth ?? 0) + 1 } satisfies Spot, "", hashFor(r));
        setTabsNow(next, tab.id);
      },
      follow: (inside, newTab) => {
        const { entry, name, part } = vault.resolve(inside);
        if (!name) return part ? note.current?.jump({ part }) : undefined;
        if (entry) return ui.go(noteRoute(entry.path), { newTab, part });
        if (vault.nameProblem(name)) return ui.say(`"${name}" can't be a note name. Some characters aren't allowed.`);
        void makeActions(ui).createNamed(name).then((ok) => ok && ui.say(`New note made in Inbox: ${name}`));
      },
      say: (text, action) => setToast({ text, action }),
      attempt: async (run) => {
        try {
          // A sync that is putting notes away right now goes first.
          if (!(await saver.flush())) throw new Refused("The open note isn't saved yet. Free some space on the device and try again.");
          await run();
          return true;
        } catch (e) {
          if (!(e instanceof Refused)) console.warn(e);
          ui.say(e instanceof Refused ? e.message : `That didn't work, and nothing was changed. ${(e as Error).message}`);
          return false;
        }
      },
      moved: (moves) => {
        for (const [a, b] of moves) renamed.current.set(a, b);
        const { tabs, active } = now.current;
        const next = tabs.map((t) => {
          if (!isNote(t.route)) return t;
          const to = moves.find(([a]) => noteRoute(a) === t.route)?.[1] ?? t.route.slice(1);
          return { ...t, route: vault.entries.has(to) ? noteRoute(to) : "home" };
        });
        setTabsNow(next, active);
        history.replaceState(spot(), "", hashFor(now.current.route));
      },
      commands: () => commands(),
      setHotkeys: (h) => {
        setHotkeysState(h);
        void storage.setSetting("hotkeys", h);
      },
    };
    const commands = (): Command[] => {
      const act = makeActions(ui);
      const { route, mode, panels } = now.current;
      const path = isNote(route) ? route.slice(1) : "";
      const onNote = path !== "";
      const edit = note.current?.edit;
      return [
        { id: "palette", name: "Search and commands", run: act.palette },
        { id: "switcher", name: "Open a note", run: act.switcher },
        { id: "search", name: "Search inside all notes", run: () => ui.go(searchRoute("")) },
        { id: "new", name: "New note", run: () => act.newNote("Inbox") },
        { id: "capture", name: "Quick note", run: act.capture },
        { id: "template", name: "New from template", run: act.fromTemplate },
        { id: "problem", name: "Log a problem", run: () => act.byType("problem") },
        { id: "plugin", name: "Add a plugin", run: () => act.byType("plugin") },
        { id: "plugins", name: "Add plugins from a list", run: act.addPlugins },
        { id: "mode", name: "Switch between editing and reading", run: () => setMode(mode === "read" ? "live" : "read"), when: onNote },
        { id: "source", name: mode === "source" ? "Leave Source mode" : "Source mode", run: () => setMode(mode === "source" ? "live" : "source"), when: onNote },
        { id: "property", name: "Add a property", run: () => note.current?.addProperty(), when: Boolean(edit) },
        { id: "insert", name: "Insert a template", run: () => edit && act.insertTemplate(edit, (t) => note.current?.insert(t), titleOf(path)), when: Boolean(edit) },
        { id: "attach", name: "Add a picture or file", run: () => note.current?.attach(), when: onNote },
        { id: "versions", name: "Older versions of this note", run: () => act.versions(path), when: onNote },
        { id: "graph", name: "Graph of the whole vault", run: () => ui.go("graph") },
        { id: "neargraph", name: "Graph near this note", run: () => ui.go(graphRoute(path)), when: onNote },
        { id: "sync", name: "Sync now", run: () => void sync.now(), when: !["off", "login", "backup"].includes(sync.view.state) },
        { id: "save", name: "Save now", run: () => void saver.flush().then((ok) => ui.say(ok ? "Saved on this device." : "Not saved yet. Trying again.")) },
        { id: "rename", name: "Rename this note", run: () => act.renameNote(path), when: onNote },
        { id: "move", name: "Move this note", run: () => act.pickFolder(path), when: onNote },
        { id: "delete", name: "Delete this note", run: () => act.deleteNote(path), when: onNote },
        { id: "folder", name: "New folder", run: () => act.newFolder("") },
        { id: "left", name: panels.left ? "Hide the left panel" : "Show the left panel", run: () => setPanels({ left: !now.current.panels.left }), when: pc },
        { id: "right", name: panels.right ? "Hide links and outline" : "Show links and outline", run: () => setPanels({ right: !now.current.panels.right }), when: pc },
        { id: "closetab", name: "Close this tab", run: () => closeTab(now.current.active), when: pc && now.current.tabs.length > 1 },
        { id: "home", name: "Home", run: () => ui.go("home") },
        { id: "rig", name: "My Rig", run: act.myRig },
        { id: "research", name: "HEM Research", run: () => ui.ask() },
        { id: "researchthis", name: "Research this plugin", run: () => ui.ask({ type: "plugin", text: [vault.entries.get(path)?.fields.maker, titleOf(path)].filter(Boolean).join(" ") }), when: onNote && vault.entries.get(path)?.type === "plugin" },
        { id: "clone", name: "Clone something", run: () => ui.ask({ type: "clone", text: "" }) },
        { id: "clonethis", name: "Clone this", run: () => ui.ask({ type: "clone", text: titleOf(path).replace(/ - (?:study|HEM build sheet)(?: \d+)?$/, "") }), when: onNote && (isPrivate(path) || vault.entries.get(path)?.type === "plugin") },
        { id: "fixthis", name: "Find a fix for this", run: () => ui.ask({ type: "problem", text: String(vault.entries.get(path)?.fields.symptom || titleOf(path)) }), when: onNote && vault.entries.get(path)?.type === "problem" },
        { id: "bin", name: "Bin", run: () => ui.go("bin") },
        { id: "settings", name: "Settings", run: () => ui.go("settings") },
        { id: "export", name: "Export Vault as .zip", run: () => void exportVault(ui) },
        { id: "import", name: "Import notes", run: act.importNotes },
        { id: "keyboard", name: "Keyboard test", run: () => ui.open({ title: "Keyboard test", side: "full", body: <KeyboardTest /> }) },
      ];
    };
    return ui;
  }, [pc, hotkeys]);

  const setMode = async (m: Mode) => {
    if (await saver.flush()) {
      arriving.current = undefined;
      setModeState(m);
    } else ui.say("The note isn't saved yet. Free some space on the device and try again.");
  };
  const setPanels = (p: Partial<typeof panels>) => {
    const next = { ...now.current.panels, ...p };
    now.current.panels = next;
    setPanelsState(next);
    void storage.setSetting("panels", next);
  };
  const pickTab = async (id: string) => {
    if (id === now.current.active || !(await saver.flush())) return;
    const t = now.current.tabs.find((x) => x.id === id);
    if (!t) return;
    history.pushState({ tab: id, depth: (spot().depth ?? 0) + 1 } satisfies Spot, "", hashFor(t.route));
    setActive(id);
  };
  const closeTab = async (id: string) => {
    if (!(await saver.flush())) return;
    const { tabs, active } = now.current;
    if (tabs.length < 2) return;
    const i = tabs.findIndex((t) => t.id === id);
    const next = tabs.toSpliced(i, 1);
    setTabs(next);
    if (id !== active) return;
    const t = next[Math.min(i, next.length - 1)]!;
    history.pushState({ tab: t.id, depth: (spot().depth ?? 0) + 1 } satisfies Spot, "", hashFor(t.route));
    setActive(t.id);
  };

  useEffect(() => {
    const started = performance.now();
    (async () => {
      await becomeOnlyCopy(() => setStage("waiting"));
      const today = new Date();
      await storage.addFiles(starterNotes(today), "starters-1");
      await storage.addFiles(templateFiles(today), "starters-2");
      await vault.load();
      // Words from a page that closed before its save was done. A copy goes away only after it's really saved.
      const back = drafts.list();
      const found = await vault.recover(back);
      for (const d of back) drafts.drop(d.path);
      if (found.length) setToast({ text: `Got back the last words you typed in ${found.map(titleOf).join(", ")}.` });
      const [savedTabs, keys, savedPanels] = await Promise.all([
        storage.getSetting<{ tabs: Tab[]; active: string }>("tabs"),
        storage.getSetting<Record<string, string>>("hotkeys"),
        storage.getSetting<Partial<typeof panels>>("panels"),
      ]);
      if (keys) setHotkeysState({ ...DEFAULT_KEYS, ...keys });
      if (savedPanels) setPanelsState((p) => ({ ...p, ...savedPanels }));
      const ok = (r: Route) => !isNote(r) || vault.entries.has(r.slice(1));
      let list = (savedTabs?.tabs ?? []).filter((t) => ok(t.route));
      if (!list.length) list = [{ id: crypto.randomUUID(), route: "home" }];
      const current = list.find((t) => t.id === savedTabs?.active) ?? list[0]!;
      const asked = routeFromHash();
      if (asked && ok(asked)) list = list.map((t) => (t === current ? { ...t, route: asked } : t));
      else if (asked) setToast({ text: `"${routeTitle(asked)}" is not on this device.` });
      setTabs(list);
      setActive(current.id);
      history.replaceState({ tab: current.id, depth: 0 } satisfies Spot, "", hashFor(list.find((t) => t.id === current.id)!.route));
      // The logo stays up for a moment, but never longer than one second from the start.
      setTimeout(() => setStage("ready"), Math.max(0, 1000 - (performance.now() - started)));
      void askToKeepData();
      void storage.dropSnapshots(Date.now() - 7 * 86_400_000);
      void sync.start();
    })().catch((e) => {
      console.error(e);
      setProblem(String((e as Error)?.message ?? e));
      setStage("failed");
    });
    startOffline((use) => setUpdate({ use }));
    return onLeaving(() => void saver.flush().then(() => sync.now()));
  }, []);
  useEffect(() => {
    if (stage !== "ready") return;
    sync.onMoved = (moves) => ui.moved(moves);
    research.onDone = (j) => {
      if (now.current.route === jobRoute(j.id)) return;
      ui.say(j.state === "done" ? (j.ready === false ? `Finished, but it fails the check: ${j.text}` : `Ready: ${j.text}`) : j.state === "pick" ? `Which ${j.text} do you mean?` : `Research stopped: ${j.text}`, { label: "Open", run: () => ui.go(jobRoute(j.id)) });
    };
    let known = false;
    research.onList = (jobs) => {
      if (!known) void storage.setSetting("research", (known = true));
      void keepClones(ui, jobs);
    };
    // A clone that got finished while the app was closed is put away now. Only on a device that has used research.
    void storage.getSetting<boolean>("research").then((used) => (used ? api.status().then((s) => (s.loggedIn && s.research ? research.look(s) : undefined)) : undefined)).catch(() => undefined);
    return onReturn(() => {
      void sync.now();
      if (research.view.jobs.length) void research.look();
    });
  }, [stage, ui]);

  useEffect(() => {
    const onMove = async () => {
      if (now.current.overlay) {
        now.current.overlay = undefined;
        setOverlay(undefined);
        return;
      }
      const state = spot();
      let r = routeFromHash() ?? "home";
      const { tabs, active, route } = now.current;
      if (!(await saver.flush())) {
        // Leaving now could lose what was typed, so stay.
        history.pushState({ tab: active, depth: (state.depth ?? 0) + 1 }, "", hashFor(route));
        return ui.say("This note isn't saved yet, so it stays open.");
      }
      if (isNote(r)) {
        let p = r.slice(1);
        for (let to = renamed.current.get(p); to && !vault.entries.has(p); to = renamed.current.get(p)) p = to;
        if (!vault.entries.has(p)) {
          ui.say(`"${titleOf(p)}" is not in the vault any more.`);
          r = "home";
        } else r = noteRoute(p);
      }
      const id = tabs.some((t) => t.id === state.tab) ? state.tab! : active;
      arriving.current = undefined;
      history.replaceState({ ...state, tab: id, overlay: undefined }, "", hashFor(r));
      setTabs(tabs.map((t) => (t.id === id ? { ...t, route: r } : t)));
      setActive(id);
    };
    window.addEventListener("popstate", onMove);
    return () => window.removeEventListener("popstate", onMove);
  }, [ui]);

  useEffect(() => {
    if (stage !== "ready") return;
    document.title = `${routeTitle(route)} - HEM Second Brain`;
    void storage.setSetting("tabs", { tabs, active });
  }, [stage, tabs, active, route]);

  useEffect(() => {
    if (stage !== "ready") return;
    const onKey = (e: KeyboardEvent) => {
      const keys = keysOf(e);
      const id = keys && Object.entries(now.current.hotkeys).find(([, k]) => k === keys)?.[0];
      if (!id) return;
      // Even when there's nothing to do, Chrome must not print or save the page.
      e.preventDefault();
      e.stopPropagation();
      if (now.current.overlay) return;
      const c = ui.commands().find((x) => x.id === id);
      if (c && c.when !== false) c.run();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [stage, ui]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), toast.action ? 10_000 : 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const [hooks] = useState<EditorHooks>(() => ({ vault, onText: () => {}, openNote: () => {}, openUrl: openLink }));
  hooks.openNote = ui.follow;

  if (stage !== "ready")
    return (
      <Opening
        text={
          stage === "waiting"
            ? "This app is open in another tab or window. Close that one and it opens here by itself."
            : stage === "failed"
              ? `The app could not open its storage on this device. ${problem}`
              : undefined
        }
        retry={stage === "failed"}
      />
    );

  const middle = <Middle route={route} mode={mode} hooks={hooks} handle={note} arriving={arriving} fresh={fresh === route} keyboardUp={keyboardUp} />;
  const outline = <SidePanel route={route} jump={(pos) => void ui.close().then(() => note.current?.jump({ pos }))} />;
  const frame = { route, mode, setMode: (m: Mode) => void setMode(m), light, middle, outline, left: <LeftPanel route={route} /> };
  return (
    <UIContext.Provider value={ui}>
      <div className="flex h-dvh flex-col">
        {update && (
          <div className="flex items-center justify-between gap-3 bg-card px-4 py-1">
            <span>A new version is ready.</span>
            <button type="button" className="min-h-12 px-3 font-semibold text-teal" onClick={async () => {
                // Anything typed from here on has its backup copy, which the new version picks up.
                if ((await saver.flush()) || saver.safe) update.use();
                else ui.say("Not updated, because this note isn't saved yet. Free some space on the device and try again.");
              }}>
              Update
            </button>
          </div>
        )}
        {pc ? (
          <PcFrame {...frame} tabs={tabs} active={active} pickTab={(id) => void pickTab(id)} closeTab={(id) => void closeTab(id)} panels={panels} setPanels={setPanels} />
        ) : (
          <PhoneFrame {...frame} keyboardUp={keyboardUp} />
        )}
        <Toast toast={toast} clear={() => setToast(undefined)} inside={!overlay} />
      </div>
      {overlay && <OverlayBox key={overlay.id} overlay={overlay} toast={toast?.text} />}
    </UIContext.Provider>
  );
}

function Toast({ toast, clear, inside }: { toast?: { text: string; action?: { label: string; run: () => void } }; clear: () => void; inside: boolean }) {
  return (
    <div role="status" aria-live="polite" className={toast && inside ? "flex items-center justify-between gap-3 border-t border-line bg-card px-4 py-2" : "sr-only"}>
      <span>{toast?.text}</span>
      {toast?.action && (
        <button
          type="button"
          className="min-h-12 shrink-0 px-3 font-semibold text-teal"
          onClick={() => {
            clear();
            toast.action!.run();
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

interface MiddleProps {
  route: Route;
  mode: Mode;
  hooks: EditorHooks;
  handle: React.RefObject<NoteHandle | null>;
  arriving: React.RefObject<{ pos?: number; part?: string; edit?: boolean } | undefined>;
  fresh: boolean;
  keyboardUp: boolean;
}
function Middle({ route, mode, hooks, handle, arriving, fresh, keyboardUp }: MiddleProps) {
  const vault = useVault();
  const entry = isNote(route) ? vault.entries.get(route.slice(1)) : undefined;
  const key = entry && `${mode}:${entry.path}`;
  useEffect(() => {
    const a = arriving.current;
    arriving.current = undefined;
    if (!a || !key) return;
    // A new plugin or problem starts at its form. A plain note starts ready to type.
    if (a.edit && entry?.type === "note") handle.current?.insert("");
    if (a.pos !== undefined || a.part) handle.current?.jump(a);
  }, [key]);
  if (entry) return <NoteView key={key} entry={entry} mode={mode} hooks={hooks} handle={handle} startOpen={fresh && entry.type !== "note"} keyboardUp={keyboardUp} />;
  if (route.startsWith("search/")) return <SearchScreen start={route.slice(7)} />;
  if (route.startsWith("graph")) return <GraphScreen key={route} path={route.slice(6) || undefined} />;
  if (route === "research") return <ResearchScreen />;
  if (route.startsWith("research/")) return <JobScreen key={route} id={route.slice(9)} />;
  if (route === "conflicts") return <ConflictScreen />;
  if (route === "bin") return <BinScreen />;
  if (route === "settings") return <SettingsScreen version={__VERSION__} />;
  return <HomeScreen />;
}

/** Research, Links and Outline, as tabs. Research is only on the PC; the phone has its own screen. The last one used comes back. */
let lastSide: "research" | "links" | "outline" = "links";
function SidePanel({ route, jump }: { route: Route; jump: (pos: number) => void }) {
  const ui = useUI();
  const [picked, setSide] = useState(lastSide);
  const side = ui.pc ? picked : picked === "research" ? "links" : picked;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="group" aria-label="Show" className="flex shrink-0 flex-wrap border-b border-line">
        {([...(ui.pc ? (["research"] as const) : []), "links", "outline"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide((lastSide = s))} className="min-h-12 flex-1 border-b-2 border-transparent px-1 text-quiet aria-pressed:border-gold aria-pressed:text-main pc:min-h-10">
            {s === "research" ? "Ask" : s === "links" ? "Links" : "Outline"}
          </button>
        ))}
      </div>
      {side === "research" ? <ResearchPanel route={route} /> : side === "links" ? <Links path={isNote(route) ? route.slice(1) : undefined} open={(p, pos) => ui.go(noteRoute(p), pos >= 0 ? { pos } : {})} /> : <Outline route={route} jump={jump} />}
    </div>
  );
}

function Outline({ route, jump }: { route: Route; jump: (pos: number) => void }) {
  const vault = useVault();
  const entry = isNote(route) ? vault.entries.get(route.slice(1)) : undefined;
  const list = entry ? headings(splitNote(entry.text).body) : [];
  return (
    <nav aria-label="Outline" className="min-h-0 flex-1 overflow-y-auto p-2">
      {list.length === 0 && <p className="px-2 py-1 text-quiet">{entry ? "No headings in this note." : "Open a note to see its headings."}</p>}
      <ul>
        {list.map((h) => (
          <li key={h.pos}>
            <button type="button" style={{ paddingLeft: `${8 + (h.level - 1) * 14}px` }} className="flex min-h-12 w-full items-center rounded-lg pr-2 text-left hover:bg-row pc:min-h-9" onClick={() => jump(h.pos)}>
              {h.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
