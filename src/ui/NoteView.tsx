import { redo, undo } from "@codemirror/commands";
import { type Command, EditorView } from "@codemirror/view";
import { ArrowLeft, Bold, Brackets, Hash, Heading, List, ListChecks, Redo2, Undo2 } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { onLeaving, openLink } from "../device";
import { cycleHeading, finishWord, insertLink, insertTag, toggleBold, toggleCheckbox, toggleList } from "../editor/commands";
import { createState } from "../editor/setup";
import { type NoteRef, splitNote, stampUpdated, titleOf } from "../vault/note";
import type { Saver } from "../vault/saver";
import { Properties } from "./Properties";

export interface OpenNote {
  path: string;
  text: string;
}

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
  note: OpenNote;
  saver: Saver;
  notes: RefObject<NoteRef[]>;
  canGoBack: boolean;
  hidden: boolean;
  openNote: (inside: string) => void;
}

export function NoteView({ note, saver, notes, canGoBack, hidden, openNote }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const [{ head, body }] = useState(() => splitNote(note.text));

  useLayoutEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: createState(body, {
        notes: () => notes.current,
        onText: () => saver.changed(note.path, () => stampUpdated(head, new Date()) + v.state.doc.toString()),
        openNote,
        openUrl: openLink,
        saveNow: () => void saver.flush(),
      }),
    });
    view.current = v;
    const stopLeaving = onLeaving(() => void saver.flush());
    // When the keyboard opens or the phone turns, keep the line being typed on screen.
    const resize = new ResizeObserver(() => {
      if (v.hasFocus) v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: "nearest", yMargin: 28 }) });
    });
    resize.observe(scroller.current!);
    return () => {
      stopLeaving();
      resize.disconnect();
      v.destroy();
    };
  }, [body, head, note.path, notes, openNote, saver]);

  useEffect(() => {
    document.title = `${titleOf(note.path)} - HEM Second Brain`;
  }, [note.path]);

  return (
    <main className={`min-w-0 flex-1 flex-col ${hidden ? "hidden pc:flex" : "flex"}`}>
      <nav aria-label="Where this note is" className="flex min-h-12 items-center gap-1 border-b border-line px-4 text-quiet short:hidden">
        {canGoBack && (
          <button aria-label="Back" onClick={() => history.back()} className="-ml-3 grid size-12 shrink-0 place-items-center text-main">
            <ArrowLeft size={22} aria-hidden />
          </button>
        )}
        <span className="truncate">
          Vault{note.path.split("/").slice(0, -1).map((f) => ` / ${f}`).join("")} / <span className="text-main">{titleOf(note.path)}</span>
        </span>
      </nav>
      <div
        ref={scroller}
        data-scroller
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        onMouseDown={(e) => {
          // A tap in the empty space around the note goes to the note.
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          view.current?.focus();
        }}
      >
        <div className="mx-auto max-w-3xl px-4 py-4">
          <Properties head={head} />
          <div ref={host} />
        </div>
      </div>
      <div role="toolbar" aria-label="Formatting" className="flex shrink-0 justify-between overflow-x-auto border-t border-line bg-panel px-1 pc:justify-start">
        {TOOLS.map(([label, Icon, run]) => (
          <button
            key={label}
            aria-label={label}
            title={label}
            className="grid h-[48px] min-w-[44px] flex-1 place-items-center rounded-lg active:bg-row pc:flex-none pc:min-w-12 pc:hover:bg-row"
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
      </div>
    </main>
  );
}
