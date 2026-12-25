import { Check, CloudOff, Download, KeyRound, LogOut, RefreshCw, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { storage } from "../device";
import { api, type OldVersion, type Status } from "../sync/api";
import { type SyncState } from "../sync/engine";
import { mergeNote, type Pick } from "../sync/merge";
import type { Conflict } from "../sync/plan";
import { titleOf } from "../vault/note";
import { type UI, useUI, useVault } from "./context";
import { BoxButton, Confirm, GoldButton, inputClass, Labeled, RowButton } from "./parts";
import { exportVault } from "./screens";

export function useSync() {
  const { sync } = useUI();
  return useSyncExternalStore(sync.subscribe, sync.get);
}
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const DAY = 86_400_000;

export const SYNC_TEXT: Record<SyncState, string> = {
  off: "Saved on this device",
  login: "Needs you: log in to sync",
  backup: "Saved on this device",
  waiting: "Saved on this device, waiting to sync",
  syncing: "Syncing",
  synced: "Synced",
  offline: "Saved here. Waiting for internet",
  choose: "Needs you: pick a version",
  deletes: "Needs you: check deletes",
  problem: "Needs you: sync stopped",
};

/** One line at the top, only when something waits on Steven. */
export function SyncBanner() {
  const ui = useUI();
  const v = useSync();
  const days = v.keyEnds === undefined ? undefined : Math.ceil((v.keyEnds - Date.now()) / DAY);
  const row = (text: string, button: string, run: () => void) => (
    <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-line bg-card px-4 py-1">
      <span className="min-w-0 flex-1 basis-48">{text}</span>
      <button type="button" className="min-h-12 px-3 font-semibold text-teal" onClick={run}>
        {button}
      </button>
    </div>
  );
  if (v.state === "choose" && location.hash === "#conflicts") return null;
  if (v.state === "choose") return row(`${v.conflicts.length === 1 ? `"${titleOf(v.conflicts[0]!.path)}" was` : `${v.conflicts.length} notes were`} changed on both devices.`, "Pick", () => ui.go("conflicts"));
  if (v.state === "deletes") return row("A lot of notes would be deleted. Nothing is deleted until you say so.", "Look", () => ui.open({ title: "Check these deletes", body: <Deletes /> }));
  if (v.state === "login") return row("Log in again to sync. Your notes are still on this device.", "Log in", () => ui.go("settings"));
  if (v.state === "problem") return row(v.message, "Try again", () => void ui.sync.now());
  if (days !== undefined && days <= 14 && v.state !== "off") return row(days > 0 ? `The GitHub key ends in ${days} ${days === 1 ? "day" : "days"}. After that, sync stops until there's a new one.` : "The GitHub key has ended.", "What to do", () => ui.open({ title: "New GitHub key", body: <NewKey /> }));
  return null;
}

function NewKey() {
  const { close } = useUI();
  return (
    <div className="flex flex-col gap-3 overflow-y-auto p-4">
      <p>Your notes are safe. Sync only needs a fresh key:</p>
      <ol className="list-decimal pl-6">
        <li>On GitHub, open Settings, Developer settings, Fine-grained tokens.</li>
        <li>Open the key for hem-second-brain-notes and press Regenerate token.</li>
        <li>Save your own copy in a private place.</li>
        <li>In Cloudflare, open hem-second-brain, Settings, Variables and Secrets, and paste it over GITHUB_TOKEN.</li>
      </ol>
      <p>Never put the key in a note or a chat.</p>
      <GoldButton onClick={() => void close()}>OK</GoldButton>
    </div>
  );
}

function Deletes() {
  const ui = useUI();
  const v = useSync();
  const { here = [], there = [] } = v.gone ?? {};
  const list = (title: string, paths: string[]) =>
    paths.length > 0 && (
      <section aria-label={title}>
        <h3 className="font-semibold">{title}</h3>
        <ul className="max-h-[25vh] overflow-y-auto text-quiet">
          {paths.map((p) => (
            <li key={p}>{p.replace(/\.md$/i, "")}</li>
          ))}
        </ul>
      </section>
    );
  return (
    <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
      {list(`Deleted on the other device (${here.length}). They would go to the Bin here.`, here)}
      {list(`Deleted on this device (${there.length}). They would be deleted on the other one too.`, there)}
      <div className="flex flex-wrap gap-3">
        <BoxButton className="flex-1" onClick={() => void ui.close().then(() => ui.sync.keepDeleted())}>
          Bring them back
        </BoxButton>
        <GoldButton className="flex-1" onClick={() => void ui.close().then(() => ui.sync.now(true))}>
          Delete them
        </GoldButton>
      </div>
    </div>
  );
}

/** Both versions of what clashed, side by side, and what the note becomes. */
export function ConflictScreen() {
  const v = useSync();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-5">
        <h1 className="text-2xl font-semibold">Pick a version</h1>
        {v.conflicts.length === 0 && <p>No conflicts. Nothing is waiting on you.</p>}
        {v.conflicts.map((c) => (
          <OneConflict key={`${c.path}\n${c.local}\n${c.remote}`} c={c} />
        ))}
      </div>
    </div>
  );
}
function OneConflict({ c }: { c: Conflict }) {
  const ui = useUI();
  const clashes = useMemo(() => mergeNote(c.base, c.local, c.remote).clashes, [c]);
  const [picks, setPicks] = useState<(Pick | undefined)[]>([]);
  const ready = clashes.every((_, i) => picks[i]);
  const result = mergeNote(c.base, c.local, c.remote, picks.map((p) => p ?? "local")).text;
  return (
    <section aria-label={titleOf(c.path)} className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold break-words text-gold">{titleOf(c.path)}</h2>
      <p className="text-quiet">Everything else in this note was merged. Both versions are kept until you save.</p>
      {clashes.map((x, i) => (
        <fieldset key={i} className="flex min-w-0 flex-col gap-3">
          <legend className="mb-2 font-semibold">
            {x.field ? x.title : `${x.title}, spot ${clashes.slice(0, i + 1).filter((y) => !y.field).length}`}
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {([["local", "This device", x.local], ["remote", "Your other device", x.remote]] as const).map(([side, name, text]) => (
              <label key={side} className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border border-line bg-panel p-3 has-checked:border-teal">
                <span className="flex min-h-8 items-center gap-2 font-semibold">
                  <input type="radio" name={`${c.path}-${i}`} className="h-5 w-5 accent-teal" checked={picks[i] === side} onChange={() => setPicks(Object.assign([...picks], { [i]: side }))} /> {name}
                </span>
                <span className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap">{text || <em className="text-quiet">(took this out)</em>}</span>
              </label>
            ))}
          </div>
          {x.canKeepBoth && x.local && x.remote && (
            <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border border-line bg-panel px-3 font-semibold has-checked:border-teal">
              <input type="radio" name={`${c.path}-${i}`} className="h-5 w-5 accent-teal" checked={picks[i] === "both"} onChange={() => setPicks(Object.assign([...picks], { [i]: "both" }))} /> Keep both, one under the other
            </label>
          )}
        </fieldset>
      ))}
      {ready && (
        <details>
          <summary className="min-h-12 cursor-pointer py-3">See the whole note as it will be</summary>
          <pre className="max-h-[50vh] overflow-auto rounded-lg border border-line bg-panel p-3 text-sm break-words whitespace-pre-wrap" tabIndex={0}>
            {result}
          </pre>
        </details>
      )}
      <GoldButton
        disabled={!ready}
        onClick={() =>
          void ui.attempt(async () => {
            const ok = await ui.sync.settle(c, result);
            ui.say(ok ? `${titleOf(c.path)} is settled.` : "The note changed just now, so look at it once more.");
            if (!ok) void ui.sync.now();
          })
        }
      >
        <Check size={18} aria-hidden /> Save this note
      </GoldButton>
    </section>
  );
}

export function SyncPart() {
  const ui = useUI();
  const v = useSync();
  const [status, setStatus] = useState<Status | "offline">();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const [zip, setZip] = useState(false);
  const out = v.state === "off" || v.state === "login";
  useEffect(() => {
    if (out) void api.status().then(setStatus, () => setStatus("offline"));
  }, [out]);
  const run = (work: () => Promise<unknown>) => async () => {
    setBusy(true);
    setWhy("");
    try {
      await work();
    } catch (e) {
      setWhy((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <section aria-label="Sync" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-gold">Sync</h2>
      {out && status === "offline" && (
        <p className="flex items-center gap-2 text-quiet">
          <CloudOff size={18} aria-hidden /> The app's server can't be reached right now. Notes still work on this device.
        </p>
      )}
      {out && typeof status === "object" && !status.ready && <p className="text-quiet">Sync isn't set up yet. The two keys still have to go into Cloudflare. Until then, notes stay on this device only.</p>}
      {out && typeof status === "object" && status.ready && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await ui.sync.login(key);
              setKey("");
            })();
          }}
        >
          <Labeled label="Access key" hint="You paste this once on each device. Keep your own copy in a password manager.">
            {(id) => <input id={id} type="password" autoComplete="current-password" className={inputClass} value={key} onChange={(e) => setKey(e.target.value)} />}
          </Labeled>
          <GoldButton type="submit" disabled={busy || !key.trim()}>
            <KeyRound size={18} aria-hidden /> {busy ? "Checking" : "Log in"}
          </GoldButton>
        </form>
      )}
      {v.state === "backup" && (
        <>
          <p>You're logged in. Before the first sync on this device, make a backup zip.</p>
          <BoxButton onClick={() => void exportVault(ui).then((ok) => setZip(ok))}>
            <Download size={18} aria-hidden /> 1. Make my backup zip
          </BoxButton>
          <GoldButton
            disabled={!zip || busy}
            onClick={run(async () => {
              await ui.sync.backedUp();
              await ui.sync.turnOn();
            })}
          >
            <RefreshCw size={18} aria-hidden /> {busy ? "Testing with a made-up note" : "2. The zip is in Downloads. Start sync"}
          </GoldButton>
          <p className="text-quiet">The app first tests with a made-up note and a made-up file: it saves them on GitHub, reads them back and deletes them. Your own notes only go after that works.</p>
        </>
      )}
      {!out && v.state !== "backup" && (
        <>
          <p>{SYNC_TEXT[v.state]}.</p>
          {v.message && <p>{v.message}</p>}
          <p className="text-quiet">
            {v.lastSynced ? `Last synced ${when(v.lastSynced)}. ` : ""}Notes go to your private repo on GitHub.
            {v.keyEnds ? ` The GitHub key works until ${new Date(v.keyEnds).toLocaleDateString(undefined, { dateStyle: "medium" })}.` : ""}
          </p>
          <BoxButton disabled={v.state === "syncing"} onClick={() => void ui.saver.flush().then(() => ui.sync.now())}>
            <RefreshCw size={18} aria-hidden /> Sync now
          </BoxButton>
        </>
      )}
      {!out && (
        <div className="flex flex-wrap gap-3">
          <BoxButton className="flex-1" onClick={run(() => ui.sync.logout(false))}>
            <LogOut size={18} aria-hidden /> Log out this device
          </BoxButton>
          <BoxButton
            className="flex-1"
            onClick={() =>
              ui.open({
                title: "Log out all devices",
                body: <Confirm text="Every device has to log in again with the access key. If you lost a device, also put a new access key in Cloudflare. Notes stay on each device." yes="Log out all" run={() => void run(() => ui.sync.logout(true))()} />,
              })
            }
          >
            <LogOut size={18} aria-hidden /> Log out all devices
          </BoxButton>
        </div>
      )}
      {why && <p role="alert">{why}</p>}
    </section>
  );
}

/** Older copies of one note: from this device for a week, and everything GitHub kept. */
export function Versions({ path }: { path: string }) {
  const ui = useUI();
  const vault = useVault();
  const v = useSync();
  const online = !["off", "login", "backup"].includes(v.state);
  const [mine, setMine] = useState<{ at: number; text: string }[]>();
  const [hub, setHub] = useState<OldVersion[] | string | undefined>(online ? undefined : "Log in under Settings to see the copies on GitHub too.");
  const [seen, setSeen] = useState<{ title: string; text: string }>();
  const entry = vault.entries.get(path);
  useEffect(() => {
    const id = entry?.fields.id;
    void storage.listSnapshots(path, typeof id === "string" ? id : undefined).then((s) => setMine(s.sort((a, b) => b.at - a.at)));
    if (online) void api.history(path).then(setHub, (e: Error) => setHub(e.message));
  }, []);
  if (seen)
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <p className="text-quiet">{seen.title}</p>
        <pre data-first tabIndex={0} className="min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-app p-3 text-sm break-words whitespace-pre-wrap">
          {seen.text}
        </pre>
        <div className="flex gap-3">
          <BoxButton className="flex-1" onClick={() => setSeen(undefined)}>
            Back
          </BoxButton>
          <GoldButton className="flex-1" disabled={seen.text === entry?.text} onClick={() => void ui.close().then(() => bringBack(ui, path, seen.text))}>
            <RotateCcw size={18} aria-hidden /> {seen.text === entry?.text ? "Same as now" : "Bring this back"}
          </GoldButton>
        </div>
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <h3 className="px-2 font-semibold text-gold">On this device, last 7 days</h3>
      {mine?.length === 0 && <p className="px-2 py-2 text-quiet">None yet. A copy is kept when you change the note, at most every 5 minutes.</p>}
      <ul>
        {mine?.map((s, i) => (
          <li key={i}>
            <RowButton onClick={() => setSeen({ title: `How it was before ${when(s.at)}`, text: s.text })}>Before {when(s.at)}</RowButton>
          </li>
        ))}
      </ul>
      <h3 className="px-2 pt-4 font-semibold text-gold">On GitHub</h3>
      {hub === undefined && <p className="px-2 py-2 text-quiet">Looking</p>}
      {typeof hub === "string" && <p className="px-2 py-2 text-quiet">{hub}</p>}
      {Array.isArray(hub) && hub.length === 0 && <p className="px-2 py-2 text-quiet">None yet.</p>}
      {Array.isArray(hub) && (
        <ul>
          {hub.map((h) => (
            <li key={h.commit}>
              <RowButton onClick={() => void api.old(path, h.commit).then((text) => setSeen({ title: `As saved ${when(h.at)}`, text }), (e: Error) => setHub(e.message))}>
                <span>
                  {when(h.at)} <span className="block text-sm text-quiet">{h.note.replace(/:.*/, "")}</span>
                </span>
              </RowButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function bringBack(ui: UI, path: string, text: string) {
  void ui.attempt(async () => {
    const now = ui.vault.entries.get(path)?.text;
    await ui.vault.change(path, text);
    ui.say("The older version is back.", now === undefined ? undefined : { label: "Undo", run: () => void ui.attempt(() => ui.vault.change(path, now)) });
  });
}
