import { type Fields, readFields } from "./head";
import { splitNote, titleOf } from "./note";
import { linksIn } from "./links";
import { headings, type Heading, inlineTags } from "./scan";

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x !== null).map(String) : typeof v === "string" && v ? [v] : []);

/** One note, with everything worked out from its text the first time it's needed. */
export class Entry {
  readonly title: string;
  private parts?: { head: string; body: string };
  private f?: Fields;
  private t?: string[];
  private h?: Heading[];
  private l?: string;
  private k?: ReturnType<typeof linksIn>;

  constructor(readonly path: string, readonly text: string, readonly savedAt: number) {
    this.title = titleOf(path);
  }
  private get split() {
    return (this.parts ??= splitNote(this.text));
  }
  get head() {
    return this.split.head;
  }
  get body() {
    return this.split.body;
  }
  get fields() {
    return (this.f ??= readFields(this.head));
  }
  get aliases() {
    return strings(this.fields.aliases);
  }
  /** Tags from the properties and from the text, each once. Case doesn't matter; the first spelling wins. */
  get tags() {
    if (!this.t) {
      const seen = new Map<string, string>();
      for (const tag of [...strings(this.fields.tags).map((x) => x.replace(/^#/, "")), ...inlineTags(this.body)])
        if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
      this.t = [...seen.values()];
    }
    return this.t;
  }
  get headings() {
    return (this.h ??= headings(this.body));
  }
  get links() {
    return (this.k ??= linksIn(this.text));
  }
  get lower() {
    return (this.l ??= this.text.toLowerCase());
  }
  get type() {
    return String(this.fields.type ?? "");
  }
  get isTemplate() {
    return this.path.startsWith("Templates/");
  }
}
