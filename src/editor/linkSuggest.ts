import { autocompletion, type Completion, type CompletionContext, type CompletionResult, pickedCompletion } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { NoteRef } from "../vault/note";
import { finishWord } from "./commands";

function pick(view: EditorView, option: Completion, from: number, to: number) {
  finishWord(view);
  const after = view.state.sliceDoc(to, to + 2);
  const end = to + (after === "]]" ? 2 : after[0] === "]" ? 1 : 0);
  const insert = `${option.apply_name}]]`;
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length },
    annotations: pickedCompletion.of(option),
    scrollIntoView: true,
    userEvent: "input.complete",
  });
}

declare module "@codemirror/autocomplete" {
  interface Completion {
    apply_name?: string;
  }
}

/** Suggests real notes on this device after [[. Aliases find the note they belong to. */
export function suggestLinks(notes: () => NoteRef[]) {
  const source = (cx: CompletionContext): CompletionResult | null => {
    const typed = cx.matchBefore(/\[\[[^[\]|#\n]*$/);
    if (!typed) return null;
    const options = notes().flatMap((n): Completion[] => {
      const folder = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : "Vault";
      return [
        { label: n.title, detail: folder, apply: pick, apply_name: n.title },
        ...n.aliases.map((a) => ({ label: a, detail: `→ ${n.title}`, apply: pick, apply_name: `${n.title}|${a}` })),
      ];
    });
    return { from: typed.from + 2, options, validFor: /^[^[\]|#\n]*$/ };
  };
  return autocompletion({ override: [source], icons: false, activateOnTypingDelay: 50 });
}
