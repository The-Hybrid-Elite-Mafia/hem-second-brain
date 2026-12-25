import { isFileName } from "../sync/files";
import { linkTarget } from "../vault/note";
import { pictures, PictureWidget } from "./pictures";
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

/*
 * Formatted text everywhere, plain Markdown on the line being edited.
 * It works by whole lines on purpose: while a phone keyboard is building a word,
 * nothing on that line appears or disappears, so the cursor has no reason to jump.
 */

class Bullet extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bullet";
    el.textContent = "•";
    return el;
  }
}

class Checkbox extends WidgetType {
  constructor(readonly done: boolean) {
    super();
  }
  override eq(o: Checkbox) {
    return o.done === this.done;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-check";
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(this.done));
    el.setAttribute("aria-label", this.done ? "Done" : "Not done");
    el.onmousedown = (e) => e.preventDefault(); // ticking a box must not open the keyboard
    el.onclick = (e) => {
      e.preventDefault();
      const from = view.posAtDOM(el);
      const mark = view.state.sliceDoc(from, from + 3);
      if (/^\[[ xX]\]$/.test(mark))
        view.dispatch({ changes: { from: from + 1, to: from + 2, insert: mark[1] === " " ? "x" : " " }, userEvent: "input.check" });
    };
    return el;
  }
  override ignoreEvent() {
    return true;
  }
}

const hide = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Bullet() });
const box = { true: Decoration.replace({ widget: new Checkbox(true) }), false: Decoration.replace({ widget: new Checkbox(false) }) };
const mark = (cls: string) => Decoration.mark({ class: cls });
const line = (cls: string) => Decoration.line({ class: cls });

const STYLES: Record<string, Decoration> = {
  Emphasis: mark("cm-em"),
  StrongEmphasis: mark("cm-strong"),
  Strikethrough: mark("cm-strike"),
  InlineCode: mark("cm-code"),
  Tag: mark("cm-tag"),
  HeaderMark: mark("cm-headmark"),
  WikiLink: mark("cm-wikilink"),
};
const INLINE_MARKS = new Set(["EmphasisMark", "StrikethroughMark", "CodeMark"]);
const BLOCK_LINES: Record<string, Decoration> = {
  FencedCode: line("cm-codeline"),
  Blockquote: line("cm-quote"),
  Table: line("cm-tableline"),
};
const HEADINGS = [1, 2, 3, 4, 5, 6].map((n) => line(`cm-h cm-h${n}`));

export function activeLines(state: EditorState, focused: boolean) {
  const lines = new Set<number>();
  if (focused)
    for (const r of state.selection.ranges) {
      lines.add(state.doc.lineAt(r.from).number);
      lines.add(state.doc.lineAt(r.to).number);
    }
  return lines;
}

function urlOf(node: SyntaxNode) {
  return node.name === "Link" ? node.getChild("URL") : null;
}

export function buildDecorations(state: EditorState, ranges: readonly { from: number; to: number }[], active: Set<number>) {
  const out: Range<Decoration>[] = [];
  const { doc } = state;
  const isActive = (pos: number) => active.has(doc.lineAt(pos).number);
  const styleLines = (from: number, to: number, deco: Decoration) => {
    for (let n = doc.lineAt(from).number, last = doc.lineAt(to).number; n <= last; n++) out.push(deco.range(doc.line(n).from));
  };

  for (const { from, to } of ranges)
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const { name } = node;
        if (node.from === node.to) return;
        if (name === "WikiLink" && node.from > 0 && state.sliceDoc(node.from - 1, node.from) === "!" && !isActive(node.from)) {
          const file = linkTarget(state.sliceDoc(node.from + 2, node.to - 2)).note;
          if (isFileName(file)) {
            out.push(Decoration.replace({ widget: new PictureWidget(file, state.facet(pictures).has(file)) }).range(node.from - 1, node.to));
            return false;
          }
        }
        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) out.push(HEADINGS[+heading[1]! - 1]!.range(doc.lineAt(node.from).from));
        if (BLOCK_LINES[name]) styleLines(Math.max(node.from, from), Math.min(node.to, to), BLOCK_LINES[name]);
        if (name === "HorizontalRule") out.push(line("cm-rule").range(doc.lineAt(node.from).from));
        if (STYLES[name]) out.push(STYLES[name].range(node.from, node.to));
        if (name === "FencedCode") return false;

        const url = urlOf(node.node);
        if (url) out.push(mark("cm-link").range(node.from, node.to));
        if (name === "URL" && node.node.parent?.name !== "Link") out.push(mark("cm-link").range(node.from, node.to));

        if (isActive(node.from)) return;
        if (INLINE_MARKS.has(name) || name === "WikiLinkTarget") out.push(hide.range(node.from, node.to));
        if (url) {
          const marks = node.node.getChildren("LinkMark");
          const close = marks[1];
          // Only when the whole link sits on one line; a hidden part may not cross a line break.
          if (marks[0] && close && !state.sliceDoc(close.from, node.to).includes("\n")) {
            out.push(hide.range(marks[0].from, marks[0].to), hide.range(close.from, node.to));
          }
        }
        if (name === "ListMark" && /^[-*+]$/.test(state.sliceDoc(node.from, node.to))) {
          const task = node.node.parent?.getChild("Task");
          if (task) out.push(hide.range(node.from, task.from));
          else out.push(bullet.range(node.from, node.to));
        }
        if (name === "TaskMarker") out.push(box[`${/x/i.test(state.sliceDoc(node.from, node.to))}`].range(node.from, node.to));
      },
    });
  return Decoration.set(out, true);
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    active: Set<number>;
    mouseDown = false;
    waiting = false;

    constructor(view: EditorView) {
      this.active = activeLines(view.state, view.hasFocus);
      this.decorations = buildDecorations(view.state, view.visibleRanges, this.active);
    }

    update(u: ViewUpdate) {
      const next = activeLines(u.state, u.view.hasFocus);
      const moved = next.size !== this.active.size || [...next].some((n) => !this.active.has(n));
      const text = u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state);
      // While a mouse button is down, don't reveal marks: moving text would turn a click into a selection.
      if (moved && this.mouseDown && !text) {
        this.waiting = true;
        return;
      }
      if (moved || text || this.waiting) {
        this.waiting = false;
        this.active = next;
        this.decorations = buildDecorations(u.state, u.view.visibleRanges, next);
      }
    }
  },
  {
    decorations: (p) => p.decorations,
    eventHandlers: {
      pointerdown(e, view) {
        if (e.pointerType !== "mouse") return;
        this.mouseDown = true;
        const up = () => {
          this.mouseDown = false;
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          // After CodeMirror has handled the same event.
          setTimeout(() => this.waiting && view.dispatch({}), 0);
        };
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      },
    },
  },
);

/** What a tap landed on, if it is a link. */
export function linkAt(state: EditorState, pos: number): { note: string } | { url: string } | null {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 0); n; n = n.parent) {
    if (n.name === "WikiLink") return { note: state.sliceDoc(n.from + 2, n.to - 2) };
    const url = urlOf(n);
    if (url) return { url: state.sliceDoc(url.from, url.to) };
    if (n.name === "URL" || n.name === "Autolink") return { url: state.sliceDoc(n.from, n.to).replace(/^<|>$/g, "") };
  }
  return null;
}
