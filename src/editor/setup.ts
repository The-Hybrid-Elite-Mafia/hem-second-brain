import { completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import type { NoteRef } from "../vault/note";
import { toggleBold } from "./commands";
import { linkAt, livePreview } from "./livePreview";
import { suggestLinks } from "./linkSuggest";
import { vaultMarkdown } from "./markdown";

export interface EditorHooks {
  notes: () => NoteRef[];
  onText: () => void;
  openNote: (inside: string) => void;
  openUrl: (url: string) => void;
  saveNow: () => void;
}

/** A link opens on a tap when its line isn't being edited. On the line you're editing, a tap just moves the cursor. */
function linkTaps(hooks: EditorHooks) {
  let armed: ReturnType<typeof linkAt> = null;
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      armed = null;
      const el = e.target as HTMLElement;
      if (e.button !== 0 || !el.closest?.(".cm-wikilink, .cm-link")) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      const editing = view.hasFocus && view.state.doc.lineAt(pos).number === view.state.doc.lineAt(view.state.selection.main.head).number;
      if (editing && !e.ctrlKey && !e.metaKey) return false;
      armed = linkAt(view.state, pos);
      if (!armed) return false;
      e.preventDefault();
      return true;
    },
    click(e) {
      const link = armed;
      armed = null;
      if (!link) return false;
      e.preventDefault();
      if ("url" in link) hooks.openUrl(link.url);
      else hooks.openNote(link.note);
      return true;
    },
  });
}

const onListLine = (v: EditorView) => /^\s*([-*+]|\d+[.)])\s/.test(v.state.doc.lineAt(v.state.selection.main.head).text);

export function createState(text: string, hooks: EditorHooks, cursor = text.length) {
  return EditorState.create({
    doc: text,
    selection: { anchor: Math.min(cursor, text.length) },
    extensions: [
      history(),
      linkTaps(hooks),
      vaultMarkdown(),
      livePreview,
      suggestLinks(hooks.notes),
      placeholder("Start typing"),
      EditorView.lineWrapping,
      // CodeMirror turns these off by default. A phone keyboard needs them on.
      EditorView.contentAttributes.of({
        autocorrect: "on",
        autocapitalize: "sentences",
        spellcheck: "true",
        "aria-label": "Note text",
      }),
      keymap.of([
        { key: "Mod-b", run: toggleBold },
        { key: "Mod-s", run: () => (hooks.saveNow(), true), preventDefault: true },
        ...completionKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        // Tab indents list items only. Anywhere else it moves on, so the keyboard never gets stuck here.
        { key: "Tab", run: (v) => onListLine(v) && indentMore(v), shift: (v) => onListLine(v) && indentLess(v) },
      ]),
      EditorView.updateListener.of((u) => u.docChanged && hooks.onText()),
    ],
  });
}
