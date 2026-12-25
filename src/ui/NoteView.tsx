import { redo, undo } from "@codemirror/commands";
import { type EditorState, Transaction } from "@codemirror/state";
import { type Command, EditorView } from "@codemirror/view";
import { Bold, Brackets, Hash, Heading, List, ListChecks, Paperclip, Redo2, Tags, TriangleAlert, Undo2 } from "lucide-react";
import { type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { cycleHeading, finishWord, insertLink, insertTag, toggleBold, toggleCheckbox, toggleList } from "../editor/commands";
import { createState, type EditorHooks } from "../editor/setup";
import { diff, mergeAll } from "../sync/merge";
import type { Entry } from "../vault/entry";
import { stampUpdated } from "../vault/head";
import { splitNote } from "../vault/note";
import { findPart, looksSecret } from "../vault/scan";
import { useUI } from "./context";
import { attachThen, openFile, pickToAttach, pictureUrl } from "./files";
import { LocalCard } from "./graph";
import { AddProperty, type NoteEdit, Properties } from "./Properties";
import { Reading } from "./Reading";

export type Mode = "live" | "read" | "source";

/** Lets the menus and hotkeys reach the open note. */
export interface NoteHandle {
  edit: NoteEdit | null;
  addProperty: () => void;
  insert: (text: string) => void;
  attach: () => void;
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
  const [, setHeadState] = useState(start.head);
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
  /** What the storage had when the editor and it were last the same. */
  const known = useRef({ text: entry.text, times: ui.vault.outside.get(path) ?? 0 });
  const quietly = useRef(false);
  useEffect(
    () =>
      ui.vault.subscribe(() => {
        const text = ui.vault.entries.get(path)?.text;
        const times = ui.vault.outside.get(path) ?? 0;
        if (text === undefined) return;
        const was = known.current;
        known.current = { text, times };
        if (times === was.times || text === was.text) return;
        // Something else changed this note, such as a sync. Anything typed since goes on top of it.
        const mine = source ? whole.current : now.current.head + now.current.body;
        const next = mine === was.text ? text : mergeAll(was.text, mine, text);
        quietly.current = true;
        try {
          if (source) {
            whole.current = next;
            put(next);
          } else {
            const p = splitNote(next);
            now.current = p;
            setHeadState(p.head);
            setBodyState(p.body);
            put(p.body);
          }
        } finally {
          quietly.current = false;
        }
        if (next !== text) changedRef.current();
      }),
    [],
  );
  /** Changes only the lines that differ, so the cursor and the rest stay where they are. */
  const put = (next: string) => {
    const v = view.current;
    if (!v) return;
    const { doc } = v.state;
    const lines = next.replace(/\r\n?/g, "\n").split("\n");
    const old = doc.toString().split("\n");
    const end = (n: number) => (n > old.length ? doc.length : doc.line(n).from);
    const changes = diff(old, lines).map((h) => {
      const text = h.lines.join("\n");
      // Lines at the very end have no line break after them.
      if (h.to === old.length) return h.from === 0 ? { from: 0, to: doc.length, insert: text } : { from: doc.line(h.from).to, to: doc.length, insert: h.lines.length ? `\n${text}` : "" };
      return { from: end(h.from + 1), to: end(h.to + 1), insert: h.lines.length ? `${text}\n` : "" };
    });
    if (changes.length) v.dispatch({ changes, annotations: Transaction.addToHistory.of(false) });
  };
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
      if (!quietly.current) changedRef.current();
    };
    hooks.addFiles = (files) => void Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))).then((f) => attachThen(ui, f, insert));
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
  const insert = (text: string) => {
    const v = view.current;
    if (v) {
      v.focus();
      v.dispatch({ ...v.state.replaceSelection(text), scrollIntoView: true, userEvent: "input" });
    } else setBody(`${now.current.body.replace(/\n*$/, "\n\n")}${text}`);
  };
  const edit: NoteEdit | null = source ? null : { get head() { return now.current.head; }, setHead, getBody: () => now.current.body, setBody };

  useImperativeHandle(handle, () => ({
    edit,
    addProperty: () => edit && ui.open({ title: "Add a property", body: <AddProperty edit={edit} /> }),
    insert,
    attach: () => void pickToAttach(ui, insert),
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

  hooks.pictures ??= { url: (n) => pictureUrl(ui.vault, n), has: (n) => Boolean(ui.vault.findAsset(n)), open: (n) => void openFile(ui, n) };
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
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">{edit && <Properties edit={edit} startOpen={startOpen} />}</div>
            {ui.pc && !source && <LocalCard path={path} />}
          </div>
          {mode === "read" ? (
            <Reading
              body={body}
              from={`${path}#`}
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
          <button type="button" aria-label="Add a picture or file" title="Add a picture or file" className="grid h-[48px] min-w-[48px] flex-1 place-items-center rounded-lg active:bg-row pc:min-w-[48px] pc:flex-none pc:hover:bg-row" onClick={() => void pickToAttach(ui, insert)}>
            <Paperclip size={21} aria-hidden />
          </button>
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
