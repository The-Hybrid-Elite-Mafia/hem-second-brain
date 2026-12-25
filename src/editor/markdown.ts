import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { tags as t } from "@lezer/highlight";
import type { MarkdownConfig } from "@lezer/markdown";

/** Adds [[wikilinks]] and #tags to normal Markdown. */
const vaultSyntax: MarkdownConfig = {
  defineNodes: [
    { name: "WikiLink", style: t.link },
    { name: "WikiLinkMark", style: t.processingInstruction },
    { name: "WikiLinkTarget" },
    { name: "Tag", style: t.tagName },
  ],
  parseInline: [
    {
      name: "WikiLink",
      // Links come before pictures here, so this also gets to ![[Note]] first.
      before: "Link",
      parse(cx, next, pos) {
        if (next === 33 && cx.char(pos + 1) === 91 && cx.char(pos + 2) === 91) next = cx.char(++pos);
        if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
        const m = /^\[\[([^[\]\n]+)\]\]/.exec(cx.slice(pos, cx.end));
        if (!m) return -1;
        const end = pos + m[0].length;
        const bar = m[1]!.indexOf("|");
        const parts = [cx.elt("WikiLinkMark", pos, pos + 2)];
        if (bar > -1) parts.push(cx.elt("WikiLinkTarget", pos + 2, pos + 3 + bar));
        parts.push(cx.elt("WikiLinkMark", end - 2, end));
        return cx.addElement(cx.elt("WikiLink", pos, end, parts));
      },
    },
    {
      name: "Tag",
      parse(cx, next, pos) {
        if (next !== 35 || (pos > cx.offset && !/\s/.test(cx.slice(pos - 1, pos)))) return -1;
        const m = /^#[\p{L}\p{N}_/-]+/u.exec(cx.slice(pos, cx.end));
        return m && /[^\d#]/.test(m[0]) ? cx.addElement(cx.elt("Tag", pos, pos + m[0].length)) : -1;
      },
    },
  ],
};

// Enter continues a list and Backspace removes its mark, both from this package's own keys.
export const vaultMarkdown = () => markdown({ base: markdownLanguage, extensions: [vaultSyntax], completeHTMLTags: false });
