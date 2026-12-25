import { startCompletion } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { type ChangeSpec, EditorSelection } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

/**
 * Makes the phone keyboard finish the word it is still building.
 * Without this it would put that word back on top of the change we are about to make.
 */
export function finishWord(view: EditorView) {
  if (!view.composing && !view.compositionStarted) return;
  view.contentDOM.blur();
  view.focus();
}

const MARK = "**";

/** Bold on or off. With nothing selected it opens a bold pair, and pressing it again steps out. */
export const toggleBold: Command = (view) => {
  const { state } = view;
  view.dispatch(
    state.changeByRange((r) => {
      const { from, to } = r;
      let node: SyntaxNode | null = syntaxTree(state).resolveInner(from, r.empty ? -1 : 1);
      while (node && node.name !== "StrongEmphasis") node = node.parent;
      if (node && node.to >= to && node.from < Math.max(to, from + 1)) {
        if (r.empty && from === node.to) node = null;
        else if (r.empty && from === node.to - 2) return { range: EditorSelection.cursor(node.to) };
      }
      if (node && node.to >= to) {
        const changes = [{ from: node.from, to: node.from + 2 }, { from: node.to - 2, to: node.to }];
        const map = state.changes(changes);
        return { changes, range: EditorSelection.range(map.mapPos(r.anchor), map.mapPos(r.head)) };
      }
      if (r.empty) {
        if (state.sliceDoc(from - 2, from + 2) === MARK + MARK)
          return { changes: { from: from - 2, to: from + 2 }, range: EditorSelection.cursor(from - 2) };
        return { changes: { from, insert: MARK + MARK }, range: EditorSelection.cursor(from + 2) };
      }
      // Bold can't cross lines or touch spaces, so wrap the words on each line.
      const changes: ChangeSpec[] = [];
      let grew = 0;
      for (let pos = from; pos <= to; ) {
        const line = state.doc.lineAt(pos);
        const start = Math.max(line.from, from);
        const text = state.sliceDoc(start, Math.min(line.to, to));
        const lead = /^\s*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)\s+(?:\[[ xX]\]\s+)?)?/.exec(start === line.from ? text : "")![0].length || /^\s*/.exec(text)![0].length;
        const body = text.slice(lead).trimEnd();
        if (body) {
          changes.push({ from: start + lead, insert: MARK }, { from: start + lead + body.length, insert: MARK });
          grew += 4;
        }
        pos = line.to + 1;
      }
      return { changes, range: EditorSelection.range(from, to + grew) };
    }),
    { scrollIntoView: true, userEvent: "input.format" },
  );
  return true;
};

const PREFIX = /^(\s*)((?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+)?/;

/** Swaps the mark at the start of each selected line. */
function setPrefix(view: EditorView, next: (current: string) => string) {
  const { state } = view;
  const changes: ChangeSpec[] = [];
  const seen = new Set<number>();
  for (const r of state.selection.ranges)
    for (let pos = r.from; pos <= r.to; ) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      if (seen.has(line.from) || (!line.length && !r.empty)) continue;
      seen.add(line.from);
      const [, indent = "", old = ""] = PREFIX.exec(line.text)!;
      const insert = next(old);
      if (insert !== old) changes.push({ from: line.from + indent.length, to: line.from + indent.length + old.length, insert });
    }
  const set = state.changes(changes);
  view.dispatch({ changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent: "input.format" });
  return true;
}

const isTask = (p: string) => /\[[ xX]\]/.test(p);
export const toggleList: Command = (v) => setPrefix(v, (p) => (/^[-*+]/.test(p) && !isTask(p) ? "" : "- "));
export const toggleCheckbox: Command = (v) => setPrefix(v, (p) => (isTask(p) ? "" : "- [ ] "));
/** No heading, then big, medium, small, then none again. */
export const cycleHeading: Command = (v) =>
  setPrefix(v, (p) => {
    const level = /^#+/.exec(p)?.[0].length ?? 0;
    return level >= 3 ? "" : `${"#".repeat(level + 1)} `;
  });

export const insertLink: Command = (view) => {
  view.dispatch(view.state.replaceSelection("[["), { scrollIntoView: true, userEvent: "input.type" });
  return startCompletion(view);
};

export const insertTag: Command = (view) => {
  const { from } = view.state.selection.main;
  const before = view.state.sliceDoc(from - 1, from);
  view.dispatch(view.state.replaceSelection(before && !/\s/.test(before) ? " #" : "#"), { scrollIntoView: true, userEvent: "input.type" });
  return true;
};
