import { autocompletion, type Completion, type CompletionContext, type CompletionResult, pickedCompletion } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { folderOf } from "../vault/note";
import { blockIds, headings } from "../vault/scan";
import type { Vault } from "../vault/vault";
import { finishWord } from "./commands";

/** Puts the picked text in and closes the link, using brackets that are already there. */
const closing = (insertText: string) => (view: EditorView, option: Completion, from: number, to: number) => {
  finishWord(view);
  const after = view.state.sliceDoc(to, to + 2);
  const end = to + (after === "]]" ? 2 : after[0] === "]" ? 1 : 0);
  put(view, option, from, end, `${insertText}]]`);
};
const plain = (insertText: string) => (view: EditorView, option: Completion, from: number, to: number) => {
  finishWord(view);
  put(view, option, from, to, insertText);
};
function put(view: EditorView, option: Completion, from: number, to: number, insert: string) {
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    annotations: pickedCompletion.of(option),
    scrollIntoView: true,
    userEvent: "input.complete",
  });
}

/** Real notes after [[, headings and blocks after [[Note#, and tags already in use after #. */
export function suggest(vault: Vault) {
  const notes = (cx: CompletionContext): CompletionResult | null => {
    const typed = cx.matchBefore(/\[\[[^[\]|#\n]*$/);
    if (!typed) return null;
    const options = vault.notes.filter((e) => !e.isTemplate).flatMap((e): Completion[] => [
      { label: e.title, detail: folderOf(e.path) || "Vault", apply: closing(e.title) },
      ...e.aliases.map((a) => ({ label: a, detail: `→ ${e.title}`, apply: closing(`${e.title}|${a}`) })),
    ]);
    return { from: typed.from + 2, options, validFor: /^[^[\]|#\n]*$/ };
  };

  const parts = (cx: CompletionContext): CompletionResult | null => {
    const typed = cx.matchBefore(/\[\[[^[\]|#\n]*#[^[\]|#\n]*$/);
    if (!typed) return null;
    const hash = typed.text.indexOf("#");
    const name = typed.text.slice(2, hash);
    const body = name.trim() ? vault.find(name)?.body : cx.state.doc.toString();
    if (body === undefined) return null;
    const safe = (s: string) => s.replace(/[#|^[\]\\]|%%/g, " ").replace(/\s+/g, " ").trim();
    const options = [
      ...headings(body).map((h) => ({ label: safe(h.text), detail: `Heading ${h.level}`, apply: closing(safe(h.text)) })),
      ...blockIds(body).map((b) => ({ label: `^${b.id}`, detail: "Block", apply: closing(`^${b.id}`) })),
    ].filter((o) => o.label);
    return { from: typed.from + hash + 1, options, validFor: /^[^[\]|#\n]*$/ };
  };

  const tags = (cx: CompletionContext): CompletionResult | null => {
    const typed = cx.matchBefore(/(?:^|\s)#[\p{L}\p{N}_/-]*$/u);
    if (!typed || (!cx.explicit && /#$/.test(typed.text))) return null;
    const word = typed.text.replace(/^\s?#/, "");
    const known = vault.tagCounts();
    const options: Completion[] = known.map((t) => ({ label: t.name, detail: t.count === 1 ? "1 note" : `${t.count} notes`, apply: plain(t.name) }));
    // What was typed comes first, so Enter never swaps a new tag for an old one.
    if (word && !known.some((t) => t.name.toLowerCase() === word.toLowerCase())) options.push({ label: word, detail: "New tag", boost: 99, apply: plain(word) });
    return { from: cx.pos - word.length, options };
  };

  return autocompletion({ override: [notes, parts, tags], icons: false, activateOnTypingDelay: 50 });
}
