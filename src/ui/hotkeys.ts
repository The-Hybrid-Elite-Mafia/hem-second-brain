/** Keys by command. Chrome keeps Ctrl+N, Ctrl+T and Ctrl+W for itself, so those can't be used. */
export const DEFAULT_KEYS: Record<string, string> = {
  palette: "Ctrl+P",
  switcher: "Ctrl+O",
  mode: "Ctrl+E",
  search: "Ctrl+Shift+F",
  property: "Ctrl+;",
  save: "Ctrl+S",
  new: "Alt+N",
};

const TAKEN = new Set(["Ctrl+N", "Ctrl+T", "Ctrl+W", "Ctrl+Shift+N", "Ctrl+Shift+T", "Ctrl+Shift+W", "Ctrl+Tab", "Ctrl+Shift+Tab"]);
/** Typing needs these. */
const EDITING = new Set(["Ctrl+A", "Ctrl+B", "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+Y", "Ctrl+Z", "Ctrl+Shift+Z", "Ctrl+Shift+V"]);

export function keysOf(e: KeyboardEvent): string {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key) || e.getModifierState?.("AltGraph")) return "";
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1] ?? /^Digit(\d)$/.exec(e.code)?.[1];
  const key = letter ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return [(e.ctrlKey || e.metaKey) && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}

export function keyProblem(keys: string, id: string, all: Record<string, string>): string | undefined {
  if (!/^(Ctrl|Alt)\+/.test(keys) && !/^F\d+$/.test(keys)) return "Use Ctrl or Alt with another key.";
  if (TAKEN.has(keys)) return `Chrome keeps ${keys} for itself.`;
  if (EDITING.has(keys)) return `${keys} is needed for typing.`;
  if (Object.entries(all).some(([k, v]) => k !== id && v === keys)) return `${keys} is already used.`;
}

export const showKeys = (k: string) => k;
