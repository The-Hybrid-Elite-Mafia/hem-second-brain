import { completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import type { Vault } from "../vault/vault";
import { toggleBold } from "./commands";
import { linkAt, livePreview } from "./livePreview";
import { suggest } from "./linkSuggest";
import { vaultMarkdown } from "./markdown";
import { type Pictures, pictures } from "./pictures";

/** Shared by every note. `onText` goes to whichever note is open. */
export interface EditorHooks {
  vault: Vault;
  onText: () => void;
  openNote: (inside: string, newTab: boolean) => void;
  openUrl: (url: string) => void;
  pictures?: Pictures;
  /** Files that were pasted or dropped on the note. */
  addFiles?: (files: File[]) => void;
}

const filesFrom = (d: DataTransfer | null) => [...(d?.files ?? [])];
function fileDrops(hooks: EditorHooks) {
  return EditorView.domEventHandlers({
    paste(e) {
      const files = filesFrom(e.clipboardData);
      // Copied text can bring a picture of itself along. The text is what was meant.
      if (!files.length || e.clipboardData!.getData("text/plain")) return false;
      e.preventDefault();
      hooks.addFiles?.(files);
      return true;
    },
    drop(e, view) {
      const files = filesFrom(e.dataTransfer);
      if (!files.length) return false;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtCoords({ x: e.clientX, y: e.clientY }, false) } });
      hooks.addFiles?.(files);
      return true;
    },
  });
}

/** A link opens on a tap when its line isn't being edited. On the line you're editing, a tap just moves the cursor. */
function linkTaps(hooks: EditorHooks) {
  let armed: ReturnType<typeof linkAt> = null;
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      armed = null;
      const el = e.target as HTMLElement;
      if ((e.button !== 0 && e.button !== 1) || !el.closest?.(".cm-wikilink, .cm-link")) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      const editing = view.hasFocus && view.state.doc.lineAt(pos).number === view.state.doc.lineAt(view.state.selection.main.head).number;
      if (editing && !e.ctrlKey && !e.metaKey && e.button === 0) return false;
      armed = linkAt(view.state, pos);
      if (!armed) return false;
      e.preventDefault();
      return true;
    },
    click: (e) => follow(e, false),
    auxclick: (e) => e.button === 1 && follow(e, true),
  });
  function follow(e: MouseEvent, newTab: boolean) {
    const link = armed;
    armed = null;
    if (!link) return false;
    e.preventDefault();
    if ("url" in link) hooks.openUrl(link.url);
    else hooks.openNote(link.note, newTab || e.ctrlKey || e.metaKey);
    return true;
  }
}

const onListLine = (v: EditorView) => /^\s*([-*+]|\d+[.)])\s/.test(v.state.doc.lineAt(v.state.selection.main.head).text);

export function createState(text: string, hooks: EditorHooks, source: boolean) {
  return EditorState.create({
    doc: text,
    selection: { anchor: source ? 0 : text.replace(/\r\n?/g, "\n").length },
    extensions: [
      history(),
      linkTaps(hooks),
      fileDrops(hooks),
      hooks.pictures ? pictures.of(hooks.pictures) : [],
      vaultMarkdown(),
      source ? EditorView.editorAttributes.of({ class: "cm-source" }) : livePreview,
      suggest(hooks.vault),
      placeholder("Start typing"),
      EditorView.lineWrapping,
      // CodeMirror turns these off by default. A phone keyboard needs them on.
      EditorView.contentAttributes.of({
        autocorrect: "on",
        autocapitalize: "sentences",
        spellcheck: "true",
        "aria-label": source ? "Note file" : "Note text",
      }),
      keymap.of([
        { key: "Mod-b", run: toggleBold },
        ...completionKeymap,
        // Tab indents list items only. Anywhere else it moves on, so the keyboard never gets stuck here.
        { key: "Tab", run: (v) => onListLine(v) && indentMore(v), shift: (v) => onListLine(v) && indentLess(v) },
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      EditorView.updateListener.of((u) => u.docChanged && hooks.onText()),
    ],
  });
}
