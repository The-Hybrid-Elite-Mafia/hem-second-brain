import { ChevronDown, ChevronRight, Plus, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { type Fields, isBroken, localDate, localTime, readFields, setField } from "../vault/head";
import { linkTarget } from "../vault/note";
import { isTag } from "../vault/scan";
import { APP_OWNED, type Field, fieldOf, fieldsFor, label } from "../vault/schema";
import { addTry, checkFields, latencyMs, missingForSolved, RESULTS, withAutoTag } from "../vault/templates";
import { searchRoute, useUI, useVault } from "./context";
import { BoxButton, GoldButton, IconButton, inputClass, Labeled, SuggestInput } from "./parts";

export interface NoteEdit {
  head: string;
  setHead: (h: string) => void;
  getBody: () => string;
  setBody: (b: string) => void;
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
const asList = (v: unknown) => (Array.isArray(v) ? v.map(String) : v === null || v === undefined || v === "" ? [] : [String(v)]);
const bare = (s: string) => s.replace(/^\[\[|\]\]$/g, "");

export function Properties({ edit, startOpen }: { edit: NoteEdit; startOpen: boolean }) {
  const ui = useUI();
  const vault = useVault();
  const [open, setOpen] = useState(startOpen);
  const [all, setAll] = useState(startOpen);
  const { head } = edit;
  const f = readFields(head);

  const set = (key: string, value: unknown) => {
    const before = f[key];
    if (key === "status" && value === "solved") {
      if (missingForSolved(f, edit.getBody()).length) return ui.open({ title: "Mark as solved", body: <Solve edit={edit} /> });
    }
    try {
      let next = setField(head, key, value, fieldOf(key, value).kind);
      next = withAutoTag(next, key, before, value);
      edit.setHead(next);
    } catch (e) {
      ui.say((e as Error).message);
    }
  };

  const every = Object.keys(f).filter((k) => !APP_OWNED.has(k));
  const [filled, setFilled] = useState(() => new Set(every.filter((k) => !isEmpty(f[k]))));
  // A field you just emptied stays in place until the note is opened again.
  if (every.some((k) => !isEmpty(f[k]) && !filled.has(k))) setFilled(new Set([...filled, ...every.filter((k) => !isEmpty(f[k]))]));
  const keys = all ? every : every.filter((k) => filled.has(k) || k === "tags" || !(k in fieldsFor(f.type)));
  const empty = every.filter((k) => isEmpty(f[k])).length;
  if (isBroken(head))
    return (
      <p role="alert" className="mb-2 flex items-center gap-2 rounded-lg border border-gold bg-panel px-4 py-3">
        <TriangleAlert size={20} aria-hidden className="shrink-0 text-gold" />
        The properties of this note have a typing mistake. Open Source mode from the menu to fix it.
      </p>
    );

  const tags = asList(f.tags);
  const warnings = checkFields(f, String(vault.rig()?.fields.os ?? ""));
  const ms = latencyMs(f);

  return (
    <section aria-label="Properties" className="mb-1 rounded-lg border border-line bg-panel">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-2 flex min-h-12 items-center gap-1 rounded-lg px-1 font-semibold pc:min-h-9">
          {open ? <ChevronDown size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
          Properties
        </button>
        {!open &&
          (["type", "status", "proof"] as const).map(
            (k) =>
              typeof f[k] === "string" && (
                <span key={k}>
                  <span className="text-quiet">{k}:</span> {f[k]}
                </span>
              ),
          )}
        {!open && tags.map((t) => (
          <button key={t} type="button" onClick={() => ui.go(searchRoute(`tag:${t}`))} className="relative rounded-full bg-pill px-2.5 text-teal before:absolute before:-inset-x-0.5 before:-inset-y-3">
            #{t}
          </button>
        ))}
      </div>
      {f.type === "problem" && (
        <div className="flex flex-wrap gap-3 px-4 pb-3">
          <BoxButton onClick={() => ui.open({ title: "Log a try", body: <LogTry edit={edit} /> })}>
            <Plus size={18} aria-hidden /> Log a try
          </BoxButton>
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="px-4 pb-3">
          {warnings.map((w) => (
            <li key={w} className="flex items-start gap-2">
              <TriangleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-gold" /> {w}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3">
          {keys.map((k) => (
            <Row key={k} name={k} value={f[k]} field={fieldOf(k, f[k])} set={(v) => set(k, v)} fields={f} />
          ))}
          {ms !== undefined && <p className="text-quiet">Latency is {ms.toFixed(2)} ms at that sample rate.</p>}
          {(all ? empty > 0 : keys.length < every.length) && (
            <BoxButton aria-pressed={all} onClick={() => setAll(!all)}>
              {all ? "Hide empty fields" : `Show ${every.length - keys.length} empty fields`}
            </BoxButton>
          )}
          <BoxButton onClick={() => ui.open({ title: "Add a property", body: <AddProperty edit={edit} /> })}>
            <Plus size={18} aria-hidden /> Add a property
          </BoxButton>
          <p className="text-sm text-quiet">
            {typeof f.created === "string" && `Made ${f.created.replace("T", " ")}. `}
            {typeof f.updated === "string" && `Changed ${f.updated.replace("T", " ")}.`}
          </p>
        </div>
      )}
    </section>
  );
}

const HINTS: Record<string, string> = {
  proof: "Guess: nobody checked it. Sourced: a listed source says so. Tested: you tried it yourself.",
  ai_access: 'Set this to "never" to keep this note away from AI and web search. AI search isn\'t built yet. Sync still puts this note in your private GitHub repo.',
};

function Row({ name, value, field, set, fields }: { name: string; value: unknown; field: Field; set: (v: unknown) => void; fields: Fields }) {
  const { vault } = useUI();
  const nested = value !== null && typeof value === "object" && (!Array.isArray(value) || value.some((v) => v !== null && typeof v === "object"));
  const isDefault = name in fieldsFor(fields.type);
  return (
    <div className="flex items-end gap-1">
      <div className="min-w-0 flex-1">
        <Labeled label={label(name)} hint={HINTS[name]}>
          {(id) => {
            if (nested) return <p id={id} className="text-quiet">This one has parts inside it. Change it in Source mode.</p>;
            switch (field.kind) {
              case "checkbox":
                return (
                  <select id={id} className={inputClass} value={value === true ? "yes" : value === false ? "no" : ""} onChange={(e) => set(e.target.value === "" ? null : e.target.value === "yes")}>
                    <option value="">Empty</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                );
              case "choice": {
                const v = value === null || value === undefined ? "" : String(value);
                const all = field.choices!.includes(v) || v === "" ? field.choices! : [v, ...field.choices!];
                return (
                  <select id={id} className={inputClass} value={v} onChange={(e) => set(e.target.value || null)}>
                    {!["type", "proof", "ai_access"].includes(name) && <option value="">Empty</option>}
                    {all.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                );
              }
              case "list":
                return (
                  <Chips
                    id={id}
                    values={asList(value)}
                    set={set}
                    options={name === "tags" ? vault.tagCounts().map((t) => t.name) : [...(field.choices ?? [])]}
                    clean={(v) => {
                      if (name !== "tags") return field.choices && !field.choices.includes(v.toLowerCase()) ? { why: `Pick one of: ${field.choices.join(", ")}.` } : { ok: field.choices ? v.toLowerCase() : v };
                      const t = v.replace(/^#/, "").replace(/\s+/g, "-");
                      return isTag(t) ? { ok: t } : { why: "A tag can use letters, numbers, - _ and /, with at least one letter." };
                    }}
                  />
                );
              case "link":
              case "links":
                return (
                  <Chips
                    id={id}
                    links
                    values={asList(value)}
                    one={field.kind === "link"}
                    set={(v) => set(field.kind === "link" ? ((v as string[])[0] ?? null) : v)}
                    options={vault.notes.filter((e) => !e.isTemplate && fitsField(name, e.type)).map((e) => e.title)}
                    clean={(v) => (/[[\]\n]/.test(bare(v)) ? { why: "Leave out [ and ]." } : { ok: `[[${bare(v)}]]` })}
                  />
                );
              default:
                return <Typed id={id} kind={field.kind} value={value} set={set} />;
            }
          }}
        </Labeled>
      </div>
      {!isDefault && (
        <IconButton label={`Remove ${label(name)}`} onClick={() => set(undefined)}>
          <X size={20} aria-hidden />
        </IconButton>
      )}
    </div>
  );
}

/** Offers the right kind of note first: plugins for a plugin field, DAWs for a DAW field. */
function fitsField(name: string, type: string) {
  if (/daw/.test(name)) return type === "daw";
  if (/^plugins?$|similar_to/.test(name)) return type === "plugin";
  if (/known_issues|same_as/.test(name)) return type === "problem";
  return true;
}

function Typed({ id, kind, value, set }: { id: string; kind: Field["kind"]; value: unknown; set: (v: unknown) => void }) {
  const start = value === null || value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(start);
  const [sent, setSent] = useState(start);
  const [bad, setBad] = useState(false);
  // The value changed somewhere else, so show the new one.
  if (start !== sent) {
    setSent(start);
    setDraft(start);
    setBad(false);
  }
  const type = kind === "date" ? "date" : kind === "datetime" ? "datetime-local" : "text";
  return (
    <>
      <input
        id={id}
        type={type}
        inputMode={kind === "number" ? "decimal" : undefined}
        autoComplete="off"
        className={inputClass}
        value={draft}
        aria-invalid={bad}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          const v = raw.trim();
          if (kind === "number") {
            const n = Number(v.replace(",", "."));
            const ok = v === "" || (/^-?\d*[.,]?\d+$/.test(v) && Number.isFinite(n));
            setBad(!ok);
            if (!ok) return;
            setSent(v === "" ? "" : String(n));
            return set(v === "" ? null : n);
          }
          setSent(v);
          set(v || null);
        }}
      />
      {bad && <p role="alert">Numbers only, with no units. Not saved yet.</p>}
    </>
  );
}

type Clean = (v: string) => { ok: string } | { why: string };
function Chips({ id, values, set, options, clean, one, links }: { id: string; values: string[]; set: (v: string[]) => void; options: string[]; clean: Clean; one?: boolean; links?: boolean }) {
  const ui = useUI();
  const [draft, setDraft] = useState("");
  const [why, setWhy] = useState("");
  const add = (v: string) => {
    const r = clean(v);
    if ("why" in r) return setWhy(r.why);
    setWhy("");
    setDraft("");
    if (!values.some((x) => x.toLowerCase() === r.ok.toLowerCase())) set(one ? [r.ok] : [...values, r.ok]);
  };
  const shown = (v: string) => (links ? (linkTarget(bare(v)).shown ?? bare(v)) : v);
  return (
    <div>
      {values.length > 0 && (
        <ul className="mb-1 flex flex-wrap gap-2">
          {values.map((v, i) => (
            <li key={`${v}${i}`} className="flex items-center rounded-lg bg-pill text-teal">
              {links ? (
                <button type="button" className="min-h-12 pl-3 text-left pc:min-h-9" onClick={() => ui.follow(bare(v))}>
                  [[{shown(v)}]]
                </button>
              ) : (
                <span className="pl-3">{shown(v)}</span>
              )}
              <button type="button" aria-label={`Remove ${shown(v)}`} className="grid h-[48px] w-[44px] place-items-center pc:h-[36px] pc:w-[36px]" onClick={() => set(values.filter((_, j) => j !== i))}>
                <X size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!(one && values.length) && (
        <SuggestInput
          id={id}
          placeholder={links ? "Note name" : "Add"}
          options={options.filter((o) => !values.some((v) => bare(v).toLowerCase() === o.toLowerCase()))}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPick={add}
          onBlur={() => draft.trim() && add(draft.trim())}
        />
      )}
      {why && <p role="alert">{why}</p>}
    </div>
  );
}

export function AddProperty({ edit }: { edit: NoteEdit }) {
  const ui = useUI();
  const f = readFields(edit.head);
  const [name, setName] = useState("");
  const [why, setWhy] = useState("");
  const add = (raw: string) => {
    const key = raw.trim().toLowerCase().replace(/\s+/g, "_");
    if (!/^[a-z_][\w-]*$/.test(key)) return setWhy("Use letters, numbers, - and _ and start with a letter.");
    if (key in f) return setWhy("This note already has that one.");
    const kind = fieldOf(key, null).kind;
    try {
      edit.setHead(setField(edit.head, key, kind === "list" || kind === "links" ? [] : null, kind));
      void ui.close();
    } catch (e) {
      setWhy((e as Error).message);
    }
  };
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-4">
      <Labeled label="Property name" hint="Pick one that fits this note, or type your own.">
        {(id) => <SuggestInput id={id} data-first options={Object.keys(fieldsFor(f.type)).filter((k) => !(k in f) && !APP_OWNED.has(k))} value={name} onChange={(e) => (setName(e.target.value), setWhy(""))} onPick={add} />}
      </Labeled>
      {why && <p role="alert">{why}</p>}
      <GoldButton disabled={!name.trim()} onClick={() => add(name)}>
        Add
      </GoldButton>
    </div>
  );
}

export function LogTry({ edit }: { edit: NoteEdit }) {
  const ui = useUI();
  const [change, setChange] = useState("");
  const done = async (result: (typeof RESULTS)[number]) => {
    edit.setBody(addTry(edit.getBody(), localTime(new Date()).slice(11, 16), change.trim(), result));
    if (result === "Worked") ui.open({ title: "Mark as solved", body: <Solve edit={edit} worked={change.trim()} /> });
    else await ui.close();
  };
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-4">
      <Labeled label="What did you change? One thing at a time.">{(id) => <input id={id} data-first className={inputClass} value={change} onChange={(e) => setChange(e.target.value)} />}</Labeled>
      <p className="text-quiet">What happened?</p>
      <div className="flex flex-col gap-3 pc:flex-row">
        {RESULTS.map((r) => (
          <BoxButton key={r} className="flex-1" disabled={!change.trim()} onClick={() => void done(r)}>
            {r}
          </BoxButton>
        ))}
      </div>
    </div>
  );
}

function Solve({ edit, worked }: { edit: NoteEdit; worked?: string }) {
  const ui = useUI();
  const f = readFields(edit.head);
  const needsTry = missingForSolved({ fix: "x", date_solved: "x" }, edit.getBody()).length > 0;
  const [fix, setFix] = useState(String(f.fix ?? worked ?? ""));
  const [cause, setCause] = useState(String(f.root_cause ?? ""));
  const [date, setDate] = useState(String(f.date_solved ?? localDate(new Date())));
  const save = () => {
    try {
      let h = edit.head;
      h = setField(h, "fix", fix.trim());
      h = setField(h, "root_cause", cause.trim() || null);
      h = setField(h, "date_solved", date, "date");
      h = setField(h, "status", "solved", "choice");
      h = setField(h, "proof", "tested", "choice");
      if (needsTry) edit.setBody(addTry(edit.getBody(), localTime(new Date()).slice(11, 16), fix.trim(), "Worked"));
      edit.setHead(h);
      void ui.close();
    } catch (e) {
      ui.say((e as Error).message);
    }
  };
  return (
    <form
      className="flex flex-col gap-4 overflow-y-auto p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (fix.trim() && date) save();
      }}
    >
      <Labeled label="What fixed it?">{(id) => <input id={id} data-first className={inputClass} value={fix} onChange={(e) => setFix(e.target.value)} />}</Labeled>
      <Labeled label="Why did it happen?" hint="Leave this empty if you don't know. Fixed, cause unknown is an honest answer.">
        {(id) => <input id={id} className={inputClass} value={cause} onChange={(e) => setCause(e.target.value)} />}
      </Labeled>
      <Labeled label="Date solved">{(id) => <input id={id} type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />}</Labeled>
      <p className="text-quiet">This sets status to solved and proof to tested, because you tried it yourself.{needsTry && " It also adds the fix to What I tried, marked Worked."}</p>
      <GoldButton type="submit" disabled={!fix.trim() || !date}>
        Yes, I tested it and it's solved
      </GoldButton>
    </form>
  );
}
