import { redo, undo } from "@codemirror/commands";
import { type EditorState } from "@codemirror/state";
import { type Command, EditorView } from "@codemirror/view";
import { Bold, Brackets, Hash, Heading, List, ListChecks, Redo2, Tags, TriangleAlert, Undo2 } from "lucide-react";
import { type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { cycleHeading, finishWord, insertLink, insertTag, toggleBold, toggleCheckbox, toggleList } from "../editor/commands";
import { createState, type EditorHooks } from "../editor/setup";
import type { Entry } from "../vault/entry";
import { stampUpdated } from "../vault/head";
import { splitNote } from "../vault/note";
import { findPart, looksSecret } from "../vault/scan";
import { useUI } from "./context";
import { AddProperty, type NoteEdit, Properties } from "./Properties";
import { Reading } from "./Reading";

export type Mode = "live" | "read" | "source";

/** Lets the menus and hotkeys reach the open note. */
export interface NoteHandle {
  edit: NoteEdit | null;
  addProperty: () => void;
  insert: (text: string) => void;
  jump: (to: { pos?: number; part?: string }) => void;
}

/** Editors of notes you left, so undo and the cursor are still there when you come back. */
const kept = new Map<string, { state: EditorState; scroll: number }>();

const TOOLS: [label: string, icon: typeof Bold, run: Command][] = [
  ["Link to a note", Brackets, insertLink],
  ["Tag", Hash, insertTag],
  ["Bold", Bold, toggleBold],
  ["List", List, toggleList],
  ["Checkbox", ListChecks, toggleCheckbox],
  ["Heading", Heading, cycleHeading],
  ["Undo", Undo2, undo],
  ["Redo", Redo2, redo],
];

interface Props {
  entry: Entry;
  mode: Mode;
  hooks: EditorHooks;
  handle: RefObject<NoteHandle | null>;
  startOpen: boolean;
  keyboardUp: boolean;
}

export function NoteView({ entry, mode, hooks, handle, startOpen, keyboardUp }: Props) {
  const ui = useUI();
  const { path } = entry;
  const host = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const [start] = useState(() => splitNote(entry.text));
  const [head, setHeadState] = useState(start.head);
  const [body, setBodyState] = useState(start.body);
  const now = useRef(start);
  const whole = useRef(entry.text);
  const [focused, setFocused] = useState(false);
  const source = mode === "source";

  const changed = () =>
    ui.saver.changed(path, () => {
      if (source) {
        const p = splitNote(whole.current);
        return stampUpdated(p.head, new Date()) + p.body;
      }
      return stampUpdated(now.current.head, new Date()) + now.current.body;
    });
  const changedRef = useRef(changed);
  changedRef.current = changed;

  useLayoutEffect(() => {
    if (mode === "read") return;
    const text = source ? entry.text : now.current.body;
    const key = `${mode}:${path}`;
    const old = kept.get(key);
    const plain = text.replace(/\r\n?/g, "\n");
    const reuse = old && old.state.doc.toString() === plain;
    const v = new EditorView({ parent: host.current!, state: reuse ? old.state : createState(text, hooks, source) });
    view.current = v;
    hooks.onText = () => {
      if (source) whole.current = v.state.doc.toString();
      else now.current = { ...now.current, body: v.state.doc.toString() };
      changedRef.current();
    };
    if (reuse) scroller.current!.scrollTop = old.scroll;
    const box = scroller.current!;
    // When the keyboard opens or the phone turns, keep the line being typed on screen.
    const resize = new ResizeObserver(() => {
      if (v.hasFocus) v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: "nearest", yMargin: 28 }) });
    });
    resize.observe(box);
    let scroll = box.scrollTop;
    const onScroll = () => (scroll = box.scrollTop);
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      kept.set(key, { state: v.state, scroll });
      if (kept.size > 30) kept.delete(kept.keys().next().value!);
      box.removeEventListener("scroll", onScroll);
      resize.disconnect();
      v.destroy();
      view.current = null;
      hooks.onText = () => {};
    };
    // A note that changed from outside gets a new key, and with it a new view.
  }, []);

  const setHead = (h: string) => {
    now.current = { ...now.current, head: h };
    setHeadState(h);
    changed();
  };
  const setBody = (next: string) => {
    const v = view.current;
    if (!v) {
      now.current = { ...now.current, body: next };
      setBodyState(next);
      return changed();
    }
    // Only the part that differs, so undo and the cursor keep working.
    const old = v.state.doc.toString();
    let a = 0;
    while (a < old.length && a < next.length && old[a] === next[a]) a++;
    let b = 0;
    while (b < old.length - a && b < next.length - a && old[old.length - 1 - b] === next[next.length - 1 - b]) b++;
    v.dispatch({ changes: { from: a, to: old.length - b, insert: next.slice(a, next.length - b) }, userEvent: "input" });
  };
  const edit: NoteEdit | null = source ? null : { head, setHead, getBody: () => now.current.body, setBody };

  useImperativeHandle(handle, () => ({
    edit,
    addProperty: () => edit && ui.open({ title: "Add a property", body: <AddProperty edit={edit} /> }),
    insert: (text) => {
      const v = view.current;
      if (v) {
        v.focus();
        v.dispatch({ ...v.state.replaceSelection(text), scrollIntoView: true, userEvent: "input" });
      } else setBody(`${now.current.body.replace(/\n*$/, "\n\n")}${text}`);
    },
    jump: ({ pos, part }) => {
      const at = pos ?? (part ? findPart(now.current.body, part) : -1);
      if (at < 0) return part ? ui.say(`This note has no part called "${part}".`) : undefined;
      const v = view.current;
      if (v) {
        const target = Math.min(at + (source ? splitNote(v.state.doc.toString()).head.length : 0), v.state.doc.length);
        v.dispatch({ selection: { anchor: v.state.doc.lineAt(target).to }, effects: EditorView.scrollIntoView(target, { y: "start", yMargin: 12 }) });
        // The first scroll goes by estimated heights. Once the text is drawn, land exactly.
        requestAnimationFrame(() => v.dispatch({ effects: EditorView.scrollIntoView(Math.min(target, v.state.doc.length), { y: "start", yMargin: 12 }) }));
      } else {
        const all = [...scroller.current!.querySelectorAll<HTMLElement>("[data-pos]")];
        (all.findLast((h) => Number(h.dataset.pos) <= at) ?? scroller.current!.firstElementChild)?.scrollIntoView({ block: "start" });
      }
    },
  }));

  const secret = looksSecret(entry.text);
  return (
    <div className="flex min-h-0 flex-1 flex-col" onFocus={(e) => setFocused(Boolean((e.target as HTMLElement).closest(".cm-editor")))} onBlur={() => setFocused(false)}>
      {secret && (
        <p role="alert" className="flex items-start gap-2 border-b border-line bg-card px-4 py-2">
          <TriangleAlert size={20} aria-hidden className="mt-0.5 shrink-0 text-gold" />
          This looks like a serial number, key or password. Those don't belong in notes. Take it out and keep it in a password manager.
        </p>
      )}
      <div
        ref={scroller}
        data-scroller
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        onMouseDown={(e) => {
          // A tap in the empty space around the note goes to the note.
          if (e.target !== e.currentTarget || !view.current) return;
          e.preventDefault();
          view.current.focus();
        }}
      >
        <div className="mx-auto max-w-3xl px-4 py-3">
          {edit && <Properties edit={edit} startOpen={startOpen} />}
          {mode === "read" ? (
            <Reading
              body={body}
              onToggle={(pos) => {
                const b = now.current.body;
                setBody(b.slice(0, pos) + (b[pos] === " " ? "x" : " ") + b.slice(pos + 1));
              }}
            />
          ) : (
            <div ref={host} />
          )}
        </div>
      </div>
      {mode !== "read" && (ui.pc || focused || keyboardUp) && (
        <div role="toolbar" aria-label="Formatting" className="flex shrink-0 overflow-x-auto border-t border-line bg-panel px-1">
          {TOOLS.map(([name, Icon, run]) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              title={name}
              className="grid h-[48px] min-w-[48px] flex-1 place-items-center rounded-lg active:bg-row pc:min-w-[48px] pc:flex-none pc:hover:bg-row"
              // Keeps the phone keyboard open while a button is used.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const v = view.current!;
                if (!v.hasFocus) v.focus();
                finishWord(v);
                run(v);
              }}
            >
              <Icon size={21} aria-hidden />
            </button>
          ))}
          {edit && (
            <button type="button" aria-label="Add a property" title="Add a property" className="grid h-[48px] min-w-[48px] flex-1 place-items-center rounded-lg active:bg-row pc:min-w-[48px] pc:flex-none pc:hover:bg-row" onClick={() => ui.open({ title: "Add a property", body: <AddProperty edit={edit} /> })}>
              <Tags size={21} aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function useKeyboardUp() {
  const [up, setUp] = useState(false);
  useEffect(() => {
    // The tallest the window has been at this width is its height without a keyboard.
    const tallest = new Map<number, number>();
    const check = () => {
      const max = Math.max(tallest.get(innerWidth) ?? 0, innerHeight);
      tallest.set(innerWidth, max);
      const el = document.activeElement as HTMLElement | null;
      const typing = Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)));
      setUp(matchMedia("(pointer: coarse)").matches && typing && innerHeight < Math.max(max, screen.height * 0.7) * 0.78);
    };
    check();
    window.addEventListener("resize", check);
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", check);
    return () => {
      window.removeEventListener("resize", check);
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", check);
    };
  }, []);
  return up;
}
