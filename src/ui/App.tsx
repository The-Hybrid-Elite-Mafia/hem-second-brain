import { useCallback, useEffect, useRef, useState } from "react";
import { askToKeepData, becomeOnlyCopy, startOffline, storage } from "../device";
import { blankNote, findNote, isGoodName, linkTarget, type NoteRef, toRef } from "../vault/note";
import { Saver, type SaveState } from "../vault/saver";
import { FIRST_NOTE, starterNotes } from "../vault/starters";
import { Header } from "./Header";
import { KeyboardTest } from "./KeyboardTest";
import { NoteView, type OpenNote } from "./NoteView";
import { Opening } from "./Opening";

const hashFor = (path: string) => `#/${path.split("/").map(encodeURIComponent).join("/")}`;
function pathFromHash() {
  try {
    return decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  } catch {
    return "";
  }
}

export function App() {
  const [stage, setStage] = useState<"opening" | "waiting" | "failed" | "ready">("opening");
  const [note, setNote] = useState<OpenNote>();
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [message, setMessage] = useState("");
  const [testOpen, setTestOpen] = useState(false);
  const [update, setUpdate] = useState<{ use: () => void }>();
  const [canGoBack, setCanGoBack] = useState(false);
  const notes = useRef<NoteRef[]>([]);
  const [saver] = useState(() => new Saver(storage.writeFile, setSaveState));

  const show = useCallback(
    async (path: string) => {
      await saver.flush();
      const file = await storage.readFile(path);
      if (!file) return false;
      setNote({ path, text: file.text });
      setCanGoBack(((history.state as { depth?: number } | null)?.depth ?? 0) > 0);
      void storage.setSetting("last-note", path);
      return true;
    },
    [saver],
  );

  useEffect(() => {
    const started = performance.now();
    (async () => {
      await becomeOnlyCopy(() => setStage("waiting"));
      await storage.addFiles(starterNotes(new Date()), "starters-1");
      notes.current = (await storage.listFiles()).map((f) => toRef(f.path, f.text));
      for (const path of [pathFromHash(), await storage.getSetting<string>("last-note"), FIRST_NOTE, notes.current[0]?.path])
        if (path && (await storage.readFile(path))) {
          history.replaceState({ depth: 0 }, "", hashFor(path));
          await show(path);
          break;
        }
      // The logo stays up for a moment, but never longer than one second from the start.
      setTimeout(() => setStage("ready"), Math.max(0, 1000 - (performance.now() - started)));
      void askToKeepData();
    })().catch((e) => {
      console.error(e);
      setMessage(String((e as Error)?.message ?? e));
      setStage("failed");
    });
    startOffline((use) => setUpdate({ use }));
  }, [show]);

  useEffect(() => {
    const onMove = () => {
      setTestOpen(Boolean((history.state as { test?: boolean } | null)?.test));
      const path = pathFromHash();
      if (path) void show(path).then((found) => found || setMessage(`"${path}" is not on this device.`));
    };
    window.addEventListener("popstate", onMove);
    return () => window.removeEventListener("popstate", onMove);
  }, [show]);

  useEffect(() => {
    if (!message || stage === "failed") return;
    const t = setTimeout(() => setMessage(""), 6000);
    return () => clearTimeout(t);
  }, [message, stage]);

  const openNote = useCallback(
    async (inside: string) => {
      const { note: name } = linkTarget(inside);
      if (!name) return;
      let path = findNote(notes.current, name)?.path;
      if (!path) {
        if (!isGoodName(name)) return setMessage(`"${name}" can't be a note name. Some characters aren't allowed.`);
        path = `Inbox/${name}.md`;
        const text = blankNote(new Date(), `# ${name}\n\n`);
        await storage.writeFile(path, text);
        notes.current = [...notes.current, toRef(path, text)];
        setMessage(`New note made in Inbox: ${name}`);
      }
      const depth = ((history.state as { depth?: number } | null)?.depth ?? 0) + 1;
      history.pushState({ depth }, "", hashFor(path));
      await show(path);
    },
    [show],
  );

  const toggleTest = () => {
    if (testOpen) return history.back();
    history.pushState({ ...(history.state as object), test: true }, "");
    setTestOpen(true);
  };

  if (stage !== "ready" || !note)
    return (
      <Opening
        text={
          stage === "waiting"
            ? "This app is open in another tab or window. Close that one and it opens here by itself."
            : stage === "failed"
              ? `The app could not open its storage on this device. ${message}`
              : undefined
        }
        retry={stage === "failed"}
      />
    );

  return (
    <div className="flex h-dvh flex-col">
      <Header saveState={saveState} testOpen={testOpen} onTest={toggleTest} />
      {update && (
        <div className="flex items-center justify-between gap-3 bg-card px-4 py-1">
          <span>A new version is ready.</span>
          <button className="min-h-12 px-3 font-semibold text-teal" onClick={async () => (await saver.flush()) && update.use()}>
            Update
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <NoteView
          key={note.path}
          note={note}
          saver={saver}
          notes={notes}
          canGoBack={canGoBack}
          hidden={testOpen}
          openNote={openNote}
        />
        {testOpen && <KeyboardTest onClose={toggleTest} />}
      </div>
      <div role="status" aria-live="polite" className={message ? "bg-card px-4 py-3" : "sr-only"}>
        {message}
      </div>
    </div>
  );
}
