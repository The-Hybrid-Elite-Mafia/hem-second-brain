import type { Nodes, Parent, Root, RootContent, Table } from "mdast";
import { Fragment, type ReactNode, useId, useMemo } from "react";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { openLink } from "../device";
import { linkTarget } from "../vault/note";
import { isFileName } from "../sync/files";
import { isTag, partOf } from "../vault/scan";
import { noteRoute, searchRoute, useUI, useVault } from "./context";
import { Picture } from "./files";

const parser = unified().use(remarkParse).use(remarkGfm);

/*
 * Reading view. It builds the page piece by piece from the Markdown and never inserts HTML,
 * so code hidden in a note can't run. HTML in a note shows as plain text.
 */
export function Reading({ body, onToggle, from, trail = [] }: { body: string; /** The note itself, so it isn't shown inside itself. */ from?: string; onToggle?: (pos: number) => void; /** The notes this one is shown inside of. */ trail?: string[] }) {
  const ui = useUI();
  const page = useId();
  const tree = useMemo(() => parser.parse(body) as Root, [body]);
  const notes = useMemo(() => {
    const order: string[] = [];
    const defs = new Map<string, Parent>();
    const urls = new Map<string, string>();
    const walk = (n: Nodes) => {
      if (n.type === "footnoteReference" && !order.includes(n.identifier)) order.push(n.identifier);
      if (n.type === "footnoteDefinition") defs.set(n.identifier, n);
      if (n.type === "definition") urls.set(n.identifier, n.url);
      if ("children" in n) n.children.forEach(walk);
    };
    walk(tree);
    return { order, defs, urls };
  }, [tree]);

  const text = (value: string) => {
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of value.matchAll(/!?\[\[([^[\]\n]+)\]\]|(?<=^|\s)#([\p{L}\p{N}_/-]+)/gu)) {
      if (m[2] && !isTag(m[2])) continue;
      out.push(value.slice(last, m.index));
      last = m.index + m[0].length;
      if (m[2])
        out.push(
          <button key={m.index} type="button" className="cm-tag" onClick={() => ui.go(searchRoute(`tag:${m[2]}`))}>
            #{m[2]}
          </button>,
        );
      else if (m[0].startsWith("!") && isFileName(linkTarget(m[1]!).note)) out.push(<Picture key={m.index} name={linkTarget(m[1]!).note} />);
      else {
        const { note, part, shown } = linkTarget(m[1]!);
        out.push(
          <a key={m.index} href="#" className="cm-wikilink" onClick={(e) => (e.preventDefault(), ui.follow(m[1]!, e.ctrlKey || e.metaKey))}>
            [[{shown ?? [note, part].filter(Boolean).join(" › ")}]]
          </a>,
        );
      }
    }
    out.push(value.slice(last));
    return out;
  };

  const kids = (n: Parent) => n.children.map((c, i) => <Fragment key={i}>{draw(c)}</Fragment>);
  const link = (url: string, inner: ReactNode) =>
    /^(https?|mailto):/i.test(url) ? (
      <a href={url} rel="noopener noreferrer" className="cm-link" onClick={(e) => (e.preventDefault(), openLink(url))}>
        {inner}
      </a>
    ) : (
      <span>{inner}</span>
    );

  const table = (n: Table) => {
    const [first, ...rest] = n.children;
    const align = (i: number) => ({ textAlign: n.align?.[i] ?? undefined }) as const;
    return (
      <div className="overflow-x-auto" tabIndex={0} role="group" aria-label="Table">
        <table>
          <thead>
            <tr>{first?.children.map((c, i) => <th key={i} style={align(i)}>{kids(c)}</th>)}</tr>
          </thead>
          <tbody>
            {rest.map((r, j) => (
              <tr key={j}>{r.children.map((c, i) => <td key={i} style={align(i)}>{kids(c)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  function draw(n: RootContent): ReactNode {
    switch (n.type) {
      case "text":
        return text(n.value);
      case "paragraph": {
        const whole = body.slice(n.position?.start.offset, n.position?.end.offset);
        const embed = /^\s*!\[\[([^[\]\n]+)\]\]\s*$/.exec(whole)?.[1];
        if (embed && !isFileName(linkTarget(embed).note)) return <Embed inside={embed} from={from} trail={trail} />;
        return <p>{kids(n)}</p>;
      }
      case "heading": {
        const H = `h${Math.min(n.depth + 1, 6)}` as "h2";
        return (
          <H data-pos={trail.length ? undefined : n.position?.start.offset} className={`cm-h cm-h${n.depth}`}>
            <span className="cm-headmark" aria-hidden>{"#".repeat(n.depth)} </span>
            {kids(n)}
          </H>
        );
      }
      case "strong":
        return <strong>{kids(n)}</strong>;
      case "emphasis":
        return <em>{kids(n)}</em>;
      case "delete":
        return <del>{kids(n)}</del>;
      case "inlineCode":
        return <code className="cm-code">{n.value}</code>;
      case "code":
        return <pre tabIndex={0}><code>{n.value}</code></pre>;
      case "html":
        return n.value;
      case "break":
        return <br />;
      case "thematicBreak":
        return <hr />;
      case "blockquote":
        return <blockquote>{kids(n)}</blockquote>;
      case "list": {
        const L = n.ordered ? "ol" : "ul";
        return <L start={n.ordered ? (n.start ?? 1) : undefined}>{kids(n)}</L>;
      }
      case "listItem": {
        if (typeof n.checked !== "boolean") return <li>{kids(n)}</li>;
        const from = n.position!.start.offset!;
        const box = body.slice(from, n.position!.end.offset).search(/\[[ xX]\]/);
        return (
          <li className="task">
            <button type="button" role="checkbox" aria-checked={n.checked} aria-label={n.checked ? "Done" : "Not done"} disabled={!onToggle} className="cm-check" onClick={() => onToggle?.(from + box + 1)} />
            <div>{kids(n)}</div>
          </li>
        );
      }
      case "link":
        return link(n.url, kids(n));
      case "linkReference":
        return link(notes.urls.get(n.identifier) ?? "", kids(n));
      case "image":
        // Pictures from other sites aren't loaded: that would tell the site you opened this note.
        return link(n.url, n.alt || n.url);
      case "table":
        return table(n);
      case "footnoteReference": {
        const i = notes.order.indexOf(n.identifier) + 1;
        return (
          <a href="#" className="cm-wikilink" aria-label={`Source ${i}`} onClick={(e) => (e.preventDefault(), document.getElementById(`${page}source-${i}`)?.scrollIntoView({ block: "center" }))}>
            [{i}]
          </a>
        );
      }
      default:
        return null;
    }
  }

  return (
    <article className="reading" aria-label={trail.length ? undefined : "Note"}>
      {kids(tree)}
      {notes.order.some((id) => notes.defs.has(id)) && (
        <ol className="sources">
          {notes.order.map((id, i) => (
            <li key={id} id={`${page}source-${i + 1}`}>
              {notes.defs.has(id) ? kids(notes.defs.get(id)!) : "This source is missing from the note."}
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

/** One note, or a part of it, shown inside another. */
function Embed({ inside, from, trail }: { inside: string; from?: string; trail: string[] }) {
  const ui = useUI();
  const vault = useVault();
  const { entry, name, part } = vault.resolve(inside);
  const id = `${entry?.path ?? ""}#${part ?? ""}`;
  const body = entry && (part ? partOf(entry.body, part) : entry.body);
  const why = !entry
    ? `There is no note called "${name}" yet.`
    : body === null
      ? `"${entry.title}" has no part called "${part}".`
      : id === from || trail.includes(id) || trail.length > 3
        ? `"${entry.title}" isn't shown again inside itself.`
        : undefined;
  return (
    <section className="embed" aria-label={`From ${entry?.title ?? name}`}>
      {entry ? (
        <a href="#" className="cm-wikilink" onClick={(e) => (e.preventDefault(), ui.go(noteRoute(entry.path), { newTab: e.ctrlKey || e.metaKey, part }))}>
          {entry.title}
          {part && ` › ${part.replace(/^\^/, "")}`}
        </a>
      ) : null}
      {why ? <p className="text-quiet">{why}</p> : <Reading body={body!} from={from} trail={[...trail, id]} />}
    </section>
  );
}
