import { createContext, type ReactNode, useContext, useSyncExternalStore } from "react";
import type { Research } from "../research/store";
import type { Sync } from "../sync/engine";
import type { Saver } from "../vault/saver";
import type { Vault } from "../vault/vault";

/** What the middle of the screen shows. A note is "/" and its path. */
export type Route = string;
export const noteRoute = (path: string) => `/${path}`;
export const isNote = (r: Route) => r.startsWith("/");
/** The whole graph, or the part near one note. */
export const graphRoute = (path?: string): Route => (path ? `graph/${path}` : "graph");
export const searchRoute = (q: string) => `search/${q}`;

export interface Overlay {
  title: string;
  /** Where it sits on the phone. On the PC everything but a side panel is a box in the middle. */
  side?: "left" | "right" | "full";
  hideTitle?: boolean;
  body: ReactNode;
  /** Runs once when it goes away, however that happens. */
  onGone?: () => void;
}

export interface Command {
  id: string;
  name: string;
  run: () => void;
  /** Hidden when it can't do anything right now. */
  when?: boolean;
}

export interface UI {
  vault: Vault;
  saver: Saver;
  sync: Sync;
  research: Research;
  /** Opens HEM Research with the box ready to type in. */
  ask: (start?: { type: "plugin" | "problem" | "clone"; text: string }) => void;
  pc: boolean;
  open: (o: Overlay) => void;
  close: () => Promise<void>;
  go: (r: Route, o?: { newTab?: boolean; part?: string; pos?: number; replace?: boolean; edit?: boolean }) => void;
  follow: (inside: string, newTab?: boolean) => void;
  say: (text: string, action?: { label: string; run: () => void }) => void;
  /** Saves what's open, runs a change, and shows a plain message if it can't be done. */
  attempt: (run: () => Promise<unknown>) => Promise<boolean>;
  commands: () => Command[];
  /** Follows notes that got a new place, in tabs and history. */
  moved: (moves: [from: string, to: string][]) => void;
  hotkeys: Record<string, string>;
  setHotkeys: (h: Record<string, string>) => void;
}

export const UIContext = createContext<UI>(null!);
export const useUI = () => useContext(UIContext);
/** Redraws when any note changes. */
export function useVault() {
  const { vault } = useUI();
  useSyncExternalStore(vault.subscribe, vault.getVersion);
  return vault;
}

export function usePc() {
  return useSyncExternalStore(
    (run) => {
      const m = matchMedia("(min-width: 1024px)");
      m.addEventListener("change", run);
      return () => m.removeEventListener("change", run);
    },
    () => matchMedia("(min-width: 1024px)").matches,
  );
}
