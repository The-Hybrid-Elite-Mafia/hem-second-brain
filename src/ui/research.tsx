import { Check, CircleAlert, CircleHelp, Copy, Hammer, LoaderCircle, Plug, RotateCcw, Save, Search, Square, Trash2, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Change, changesFor, noteFor, privateParts, relatedNotes, saveAnswer, saveProblem, saveSheet, savePlugin } from "../research/save";
import { copyText, markdownOf } from "../research/markdown";
import { gapsIn, gapWords } from "../research/gaps";
import { busy, type Research, researchApi } from "../research/store";
import type { JobView, Report } from "../research/types";
import { api } from "../sync/api";
import { titleOf } from "../vault/note";
import { label } from "../vault/schema";
import { noteRoute, type Route, type UI, useUI, useVault } from "./context";
import { BoxButton, Confirm, GoldButton, inputClass, RowButton } from "./parts";
import { Reading } from "./Reading";

export const useResearch = () => {
  const { research } = useUI();
  useSyncExternalStore(research.subscribe, research.get);
  return research;
};
const money = (n: number) => `$${n.toFixed(2)}`;
export const jobRoute = (id: string): Route => `research/${id}`;
const NAMES = { plugin: "Plugin research", problem: "Problem", question: "Question", sheet: "Build sheet" } as const;
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric" });

const refresh = (research: Research) => api.status().then((s) => research.look(s), () => research.look());

/** Runs one thing against the server and says plainly when it can't. */
const tryIt = async (ui: UI, run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (e) {
    ui.say((e as Error).message);
  }
};

/** The model, the money and the searches, in true numbers. */
export function UsageLine({ full = false }: { full?: boolean }) {
  const { usage: u } = useResearch().view;
  if (!u) return null;
  const share = Math.min(100, (u.month.usd / u.month.cap) * 100);
  return (
    <div className="flex flex-col gap-1 text-quiet" data-usage>
      <p>
        <span className="text-main">{money(u.month.usd)}</span> of {money(u.month.cap)} used this month. It stops there. Resets {day(u.month.resets)}.
      </p>
      <div role="progressbar" aria-label="Claude dollars used this month" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} className="h-2 overflow-hidden rounded bg-row">
        <div className="h-full bg-teal" style={{ width: `${share}%` }} />
      </div>
      <p>
        {u.searches.used} of {u.searches.cap} free web searches used.{full && ` Today: ${money(u.day.usd)} of ${money(u.day.cap)}, and ${u.searches.today} of ${u.searches.dayCap} searches.`}
      </p>
      {full && <p>This counts only this app. Your lyrics app uses the same Claude credits, and its use isn't in these numbers.</p>}
    </div>
  );
}

const WHY = {
  login: "Log in under Settings first. Research runs on the app's own server.",
  keys: "Research isn't switched on yet. It needs its two keys in Cloudflare.",
  offline: "There is no internet right now. Your notes still work.",
};

/** The box to type in, with everything that decides what is sent and what it costs. */
export function AskBox() {
  const ui = useUI();
  const vault = useVault();
  const research = useResearch();
  const { off, usage } = research.view;
  const { type, text } = research.draft;
  /** Only problems and questions can use his own notes. */
  const personal = type !== "plugin";
  const [own, setOwn] = useState(true);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => void refresh(research), [research]);
  const focus = research.wantsFocus;
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);
  const set = (d: Partial<typeof research.draft>) => {
    research.draft = { ...research.draft, ...d };
    research.poke();
  };
  const mine = useMemo(() => relatedNotes(vault, text), [vault, vault.version, text]);
  const priv = useMemo(() => (personal && own ? privateParts(vault, text) : { notes: [] }), [vault, vault.version, text, personal, own]);
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const at = location.hash;
    await tryIt(ui, async () => {
      const id = await research.act(researchApi.start({ type, text: text.trim(), ...(personal && own && { rig: priv.rig, notes: priv.notes }) }));
      set({ text: "" });
      // Unless he has gone somewhere else in the meantime.
      if (location.hash === at) ui.go(jobRoute(id));
    });
    setSending(false);
  };
  const avg = usage?.average[type];
  return (
    <form
      aria-label="HEM Research"
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div role="group" aria-label="What to research" className="flex flex-wrap gap-2">
        {([["plugin", "A plugin", Plug], ["problem", "A problem", Wrench], ["question", "A question", CircleHelp]] as const).map(([t, name, Icon]) => (
          <button key={t} type="button" aria-pressed={type === t} onClick={() => set({ type: t })} className="flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg border border-line px-1 py-1 text-center text-[0.9375rem] whitespace-nowrap aria-pressed:border-teal aria-pressed:text-teal">
            <Icon size={18} aria-hidden className="shrink-0" /> {name}
          </button>
        ))}
      </div>
      <textarea
        ref={box}
        rows={type === "plugin" ? 2 : 4}
        maxLength={type === "plugin" ? 200 : 2000}
        aria-label={type === "plugin" ? "Plugin name" : type === "problem" ? "What's wrong" : "Your question"}
        placeholder={type === "plugin" ? "Plugin name, and the maker if you know it" : type === "problem" ? "What happens, in which DAW and plugin, and any error text" : "Ask anything about studio gear, plugins, mixing or your DAW"}
        value={text}
        onChange={(e) => set({ text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && (type === "plugin" || ui.pc) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
        className={`${inputClass} resize-none !border-teal py-2 text-lg`}
      />
      {mine.length > 0 && (
        <section aria-label="In your notes already">
          <h3 className="font-semibold">In your notes already</h3>
          <ul>
            {mine.map((e) => (
              <li key={e.path}>
                <RowButton onClick={() => ui.go(noteRoute(e.path))}>
                  <span className="min-w-0 flex-1 truncate">{e.title}</span>
                  {e.fields.status ? <span className="shrink-0 text-sm text-quiet">{String(e.fields.status)}</span> : null}
                </RowButton>
              </li>
            ))}
          </ul>
        </section>
      )}
      {personal && (
        <div className="flex flex-wrap items-center gap-x-3">
          <button type="button" role="switch" aria-checked={own} onClick={() => setOwn(!own)} className="flex min-h-12 flex-1 items-center gap-3 text-left">
            <span aria-hidden className={`flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 ${own ? "justify-end border-teal bg-teal" : "justify-start border-line bg-app"}`}>
              <span className={`h-5 w-5 rounded-full ${own ? "bg-app" : "bg-quiet"}`} />
            </span>
            Use My Rig and my notes: {own ? "on" : "off"}
          </button>
          <button type="button" className="min-h-12 px-1 font-semibold text-teal" onClick={() => ui.open({ title: "What will be sent", side: "full", body: <WhatIsSent text={text} rig={priv.rig} notes={priv.notes} /> })}>
            Show what will be sent
          </button>
        </div>
      )}
      <GoldButton type="submit" disabled={!text.trim() || sending || Boolean(off)}>
        <Search size={18} aria-hidden /> {sending ? "Sending" : type === "plugin" ? "Research this plugin" : type === "problem" ? "Find a fix" : "Get an answer"}
      </GoldButton>
      {off && (
        <p role="status">
          {WHY[off]}
          {off === "login" && (
            <button type="button" className="min-h-12 px-3 font-semibold text-teal" onClick={() => ui.go("settings")}>
              Settings
            </button>
          )}
        </p>
      )}
      {research.view.trouble && <p role="alert">{research.view.trouble}</p>}
      {usage && !off && (
        <p className="text-quiet">
          Uses {usage.model}. {avg?.count ? `One costs about ${money(avg.usd)}, going by the last ${avg.count === 1 ? "one" : avg.count}.` : `One should cost about ${usage.guess[type]}. That's a guess until the first one is done.`}
        </p>
      )}
      {!off && <UsageLine />}
    </form>
  );
}

function WhatIsSent({ text, rig, notes }: { text: string; rig?: string; notes: { title: string; text: string }[] }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4" data-first tabIndex={0}>
      <section>
        <h3 className="font-semibold text-gold">To the web search and Claude</h3>
        <p className="break-words whitespace-pre-wrap">{text.trim() || "Nothing typed yet."}</p>
        <p className="text-sm text-quiet">Claude turns this into short searches. Your rig and notes are never put in a search.</p>
      </section>
      <section>
        <h3 className="font-semibold text-gold">My Rig, to Claude only</h3>
        <p className="break-words whitespace-pre-wrap">{rig ?? "Nothing."}</p>
      </section>
      <section>
        <h3 className="font-semibold text-gold">Notes, to Claude only</h3>
        {notes.length === 0 && <p>None.</p>}
        {notes.map((n) => (
          <div key={n.title} className="mb-3">
            <p className="font-semibold">{n.title}</p>
            <p className="break-words whitespace-pre-wrap">{n.text}</p>
          </div>
        ))}
      </section>
      <p className="text-quiet">Notes with AI access set to "never" are left out, and so is any note that looks like it holds a serial or a password.</p>
    </div>
  );
}

const STATE = { waiting: "Waiting", working: "Working", pick: "Needs you: which one?", modules: "A bundle: tick what you want", done: "Ready", failed: "Didn't work", stopped: "Stopped" } as const;
export function JobList({ current }: { current?: string }) {
  const ui = useUI();
  const { jobs } = useResearch().view;
  if (!jobs.length) return null;
  return (
    <section aria-label="Your research">
      <h2 className="text-lg font-semibold text-gold">Your research</h2>
      <ul>
        {jobs.map((j) => (
          <li key={j.id}>
            <RowButton aria-current={current === j.id ? "page" : undefined} className="aria-[current]:bg-row" onClick={() => ui.go(jobRoute(j.id))}>
              {busy(j) ? <LoaderCircle size={18} aria-hidden className="shrink-0 text-teal" /> : j.state === "done" ? <Check size={18} aria-hidden className="shrink-0 text-gold" /> : <CircleAlert size={18} aria-hidden className="shrink-0 text-quiet" />}
              <span className="min-w-0 flex-1 py-1">
                <span className="line-clamp-2 break-words">{j.text}</span>
                <span className="block text-sm text-quiet">
                  {NAMES[j.type]}. {STATE[j.state]}
                </span>
              </span>
            </RowButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The right side on the PC. */
export function ResearchPanel({ route }: { route: Route }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3">
      <h2 className="font-semibold text-gold">HEM Research</h2>
      <AskBox />
      <JobList current={route.slice(9)} />
    </div>
  );
}

export function ResearchScreen() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-5">
        <h1 className="text-2xl font-semibold">HEM Research</h1>
        <AskBox />
        <JobList />
      </div>
    </div>
  );
}

export function JobScreen({ id }: { id: string }) {
  const ui = useUI();
  const research = useResearch();
  const seen = research.view.jobs.find((j) => j.id === id);
  const [job, setJob] = useState<JobView>();
  const [why, setWhy] = useState("");
  useEffect(() => void refresh(research), [research, id]);
  useEffect(() => {
    let live = true;
    setWhy("");
    void research.open(id).then((j) => live && setJob(j), (e: Error) => live && setWhy(e.message));
    return () => void (live = false);
  }, [research, id, seen?.state]);
  const j = seen && job?.state !== seen.state ? { ...seen, report: undefined } : job;
  if (!j)
    return (
      <div className="p-5">
        <p role={why ? "alert" : "status"}>{why || "Opening"}</p>
        {why && <BoxButton className="mt-3" onClick={() => ui.go("research")}>Back to HEM Research</BoxButton>}
      </div>
    );
  const now = seen ?? j;
  const remove = () =>
    ui.open({
      title: "Remove this research",
      body: <Confirm text="Remove it from the list? Notes you saved from it stay." yes="Remove" run={() => void tryIt(ui, async () => { await research.act(researchApi.remove(id)); ui.go("research", { replace: true }); })} />,
    });
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-job={now.state}>
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-5">
        <div>
          <p className="text-quiet">{NAMES[j.type]}</p>
          <h1 className="text-2xl font-semibold break-words">{j.report?.type === "plugin" ? j.report.title : j.text}</h1>
        </div>
        {busy(now) && (
          <>
            <p role="status" className="flex items-center gap-2">
              <LoaderCircle size={20} aria-hidden className="shrink-0 text-teal" /> {now.step}
            </p>
            <p className="text-quiet">You can close the app or lock the phone. It keeps going and waits here. So far: {money(now.usd)}.</p>
            <BoxButton onClick={() => void tryIt(ui, () => research.act(researchApi.stop(id)))}>
              <Square size={16} aria-hidden /> Stop
            </BoxButton>
          </>
        )}
        {now.state === "pick" && (
          <section aria-label="Which one do you mean?" className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold text-gold">Which one do you mean?</h2>
            {j.options?.map((o, n) => (
              <BoxButton key={n} className="!justify-start !py-2 text-left" onClick={() => void tryIt(ui, () => research.act(researchApi.pick(id, n)))}>
                <span>
                  {o.name}{o.maker && `, ${o.maker}`}
                  <span className="block font-normal text-quiet">{o.what}</span>
                </span>
              </BoxButton>
            ))}
          </section>
        )}
        {now.state === "modules" && j.modules && <Modules job={{ ...j, modules: now.modules ?? j.modules }} />}
        {(now.state === "failed" || now.state === "stopped") && (
          <>
            <p role="alert">{now.message}</p>
            <p className="text-quiet">Cost so far: {money(now.usd)}.</p>
            <GoldButton onClick={() => void tryIt(ui, () => research.act(researchApi.again(id)))}>
              <RotateCcw size={18} aria-hidden /> Try again from this step
            </GoldButton>
          </>
        )}
        {j.report && <Finished job={j} report={j.report} />}
        {!busy(now) && (
          <BoxButton onClick={remove}>
            <Trash2 size={18} aria-hidden /> Remove from the list
          </BoxButton>
        )}
      </div>
    </div>
  );
}

/** The parts of a bundle. Each one that's ticked becomes a job of its own, with its own build sheet. */
function Modules({ job }: { job: JobView }) {
  const ui = useUI();
  const research = useResearch();
  const [on, setOn] = useState<number[]>([]);
  const [sending, setSending] = useState(false);
  const list = job.modules!;
  const { usage: u } = research.view;
  const open = list.flatMap((m, i) => (m.job ? [] : [i]));
  const picked = on.filter((i) => open.includes(i));
  const each = u?.average.plugin.count ? u.average.plugin.usd : undefined;
  return (
    <section aria-label="Modules" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-gold">This is a bundle with {list.length} modules</h2>
      <p>Tick the ones you want. Each gets its own report and its own build sheet. This list stays here, so you can come back for more.</p>
      {open.length > 1 && (
        <BoxButton onClick={() => setOn(picked.length === open.length ? [] : open)}>{picked.length === open.length ? "Untick all" : `Tick all ${open.length}`}</BoxButton>
      )}
      <ul>
        {list.map((m, i) => {
          const child = m.job ? research.view.jobs.find((x) => x.id === m.job) : undefined;
          const ticked = picked.includes(i);
          const words = (
            <span className="min-w-0 flex-1 py-1 break-words">
              <span className="font-semibold">{m.name}</span>
              <span className="block text-sm text-quiet">{m.job ? `${child ? STATE[child.state] : "Started"}. Tap to open` : m.what}</span>
            </span>
          );
          return (
            <li key={m.name} className="border-b border-line">
              {m.job ? (
                <RowButton onClick={() => ui.go(jobRoute(m.job!))}>
                  {child?.state === "done" ? <Check size={20} aria-hidden className="mx-0.5 shrink-0 text-gold" /> : <LoaderCircle size={20} aria-hidden className="mx-0.5 shrink-0 text-teal" />}
                  {words}
                </RowButton>
              ) : (
                <RowButton role="checkbox" aria-checked={ticked} onClick={() => setOn(ticked ? on.filter((x) => x !== i) : [...on, i])}>
                  <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded border ${ticked ? "border-teal bg-teal text-app" : "border-quiet"}`}>{ticked && <Check size={16} />}</span>
                  {words}
                </RowButton>
              )}
            </li>
          );
        })}
      </ul>
      {open.length > 0 && (
        <>
          <GoldButton
            disabled={!picked.length || sending}
            onClick={() => {
              setSending(true);
              void tryIt(ui, async () => {
                await research.act(researchApi.modules(job.id, picked));
                setOn([]);
                ui.say(`${picked.length === 1 ? "1 module" : `${picked.length} modules`} started, one after the other.`);
              }).then(() => setSending(false));
            }}
          >
            <Search size={18} aria-hidden /> {sending ? "Sending" : picked.length ? `Research ${picked.length === 1 ? "this module" : `these ${picked.length} modules`}` : "Tick a module first"}
          </GoldButton>
          {picked.length > 0 && u && (
            <p className="text-quiet">
              {each !== undefined && `About ${money(each * picked.length)} in all. `}Each one also uses about 7 web searches, and {Math.max(0, u.searches.dayCap - u.searches.today)} of today's {u.searches.dayCap} are left. If they reach that or your {money(u.day.cap)} daily stop, the rest stop there, and you can tap Try again the next day.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Finished({ job, report: r }: { job: JobView; report: Report }) {
  const ui = useUI();
  const research = useResearch();
  const [copied, setCopied] = useState(false);
  const body = useMemo(() => markdownOf(r), [r]);
  const sheet = research.view.jobs.find((x) => x.type === "sheet" && x.from === job.id && !["failed", "stopped"].includes(x.state));
  const copy = () =>
    navigator.clipboard.writeText(copyText(r)).then(
      () => {
        setCopied(true);
        ui.say(r.type === "sheet" ? "The whole build sheet is copied. Paste it into Claude Code." : r.type === "question" ? "The answer is copied." : "The whole report is copied.");
      },
      () => ui.say("The browser didn't allow copying. Save it as a note and copy it from there."),
    );
  const gaps = gapsIn(r.type === "plugin" ? r : { controls: [] });
  const names = (l: { name: string }[]) => `${l.slice(0, 12).map((c) => c.name).join(", ")}${l.length > 12 ? `, and ${l.length - 12} more` : ""}`;
  const makeSheet = () =>
    void tryIt(ui, async () => {
      const id = await research.act(researchApi.start({ type: "sheet", text: r.title, from: job.id }));
      ui.go(jobRoute(id));
    });
  const saved = (path: string) => {
    ui.say(`Saved: ${titleOf(path)}`);
    ui.go(noteRoute(path));
  };
  const save = () => {
    if (r.type === "plugin") return ui.open({ title: "Save as plugin note", side: "full", body: <SaveReview report={r} done={saved} /> });
    void ui.attempt(async () => saved(r.type === "sheet" ? await saveSheet(ui.vault, r) : r.type === "question" ? await saveAnswer(ui.vault, r) : await saveProblem(ui.vault, r)));
  };
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <GoldButton className="flex-1 basis-40" onClick={save}>
          <Save size={18} aria-hidden /> {r.type === "plugin" ? "Save as plugin note" : r.type === "sheet" ? "Save with the plugin note" : r.type === "question" ? "Save as a note" : "Save as problem note"}
        </GoldButton>
        <BoxButton className="flex-1 basis-40" onClick={() => void copy()}>
          {copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />} {copied ? "Copied" : r.type === "sheet" ? "Copy the whole sheet" : r.type === "question" ? "Copy the answer" : "Copy the whole report"}
        </BoxButton>
      </div>
      {r.type === "plugin" && r.controls.length > 0 && (
        <BoxButton
          className="!border-gold"
          onClick={() =>
            sheet
              ? ui.go(jobRoute(sheet.id))
              : gaps.thin
                ? ui.open({
                    title: "This report has gaps",
                    body: (
                      <Confirm text={`${r.controls.length < 2 ? `Only ${r.controls.length} control was found. ` : ""}${gapWords(gaps)} A build sheet made from this would be full of guesses.`} yes="Make it anyway" run={makeSheet}>
                        {gaps.noRange.length > 0 && <p className="text-quiet">No range: {names(gaps.noRange)}.</p>}
                        {gaps.noStart.length > 0 && <p className="text-quiet">No default: {names(gaps.noStart)}.</p>}
                      </Confirm>
                    ),
                  })
                : makeSheet()
          }
        >
          <Hammer size={18} aria-hidden className="text-gold" /> {sheet ? "OPEN MY BUILD SHEET" : "MAKE MY BUILD SHEET"}
        </BoxButton>
      )}
      {r.type === "plugin" && r.controls.length > 0 && !sheet && research.view.usage && <p className="text-quiet">A build sheet should cost about {research.view.usage.average.sheet.count ? money(research.view.usage.average.sheet.usd) : `${research.view.usage.guess.sheet}. That's a guess until the first one is done`}.</p>}
      {r.type === "plugin" && r.controls.length > 0 && gaps.thin && (
        <p role="note" className="flex items-start gap-2">
          <CircleAlert size={20} aria-hidden className="mt-1 shrink-0 text-gold" /> <span>Too thin to build from yet. {gapWords(gaps)}</span>
        </p>
      )}
      <Reading body={body} />
    </>
  );
}

const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v));
function SaveReview({ report, done }: { report: Extract<Report, { type: "plugin" }>; done: (path: string) => void }) {
  const ui = useUI();
  const had = noteFor(ui.vault, report);
  const [list, setList] = useState<Change[]>(() => changesFor(report, had?.fields));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" data-first tabIndex={0}>
        <p>{had ? `You already have a note called "${had.title}". The report goes under your own words, and nothing you wrote is changed.` : "This makes a new plugin note with the whole report in it."}</p>
        <p className="text-quiet">Properties to fill in. Tap one to leave it out.{list.some((c) => c.old !== null) ? " Ones that would replace what you have start switched off." : ""}</p>
        {list.length === 0 && <p>None to add.</p>}
        <ul>
          {list.map((c, i) => (
            <li key={c.name} className="border-b border-line">
              <RowButton role="checkbox" aria-checked={c.on} onClick={() => setList(list.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}>
                <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded border ${c.on ? "border-teal bg-teal text-app" : "border-quiet"}`}>{c.on && <Check size={16} />}</span>
                <span className="min-w-0 flex-1 py-1 break-words">
                  <span className="font-semibold">{label(c.name)}:</span> {show(c.value)}
                  {c.old !== null && <span className="block">Now: {show(c.old)}</span>}
                  <span className="block text-sm text-quiet">{c.from}</span>
                </span>
              </RowButton>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 gap-3 border-t border-line p-3">
        <BoxButton className="flex-1" onClick={() => void ui.close()}>
          Cancel
        </BoxButton>
        <GoldButton className="flex-1" onClick={() => void ui.close().then(() => ui.attempt(async () => done(await savePlugin(ui.vault, report, list.filter((c) => c.on)))))}>
          {had ? "Add to my note" : "Save note"}
        </GoldButton>
      </div>
    </div>
  );
}

/** In Settings: the caps, what's used, and where Claude's own numbers are. */
export function ResearchPart() {
  const ui = useUI();
  const research = useResearch();
  const { usage: u, off } = research.view;
  useEffect(() => void refresh(research), [research]);
  return (
    <section aria-label="HEM Research" className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold text-gold">HEM Research</h2>
      {off && <p>{WHY[off]}</p>}
      {u && !off && (
        <>
          <p>Uses {u.model}. No card, and nothing is ever bought.</p>
          <UsageLine full />
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="text-quiet">Stop for the day at</legend>
            {u.day.choices.map((n) => (
              <button key={n} type="button" aria-pressed={u.day.cap === n} className="min-h-12 min-w-16 rounded-lg border border-line px-4 aria-pressed:border-teal aria-pressed:text-teal" onClick={() => void tryIt(ui, () => research.act(researchApi.dayCap(n)))}>
                ${n}
              </button>
            ))}
          </fieldset>
          <p>
            <a className="cm-link" href="https://platform.claude.com/usage" target="_blank" rel="noreferrer">
              See all your Claude use on Anthropic's site
            </a>
          </p>
        </>
      )}
    </section>
  );
}
