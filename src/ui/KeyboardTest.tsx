import { ThumbsDown, ThumbsUp, X } from "lucide-react";
import { useEffect, useState } from "react";
import { copyText, deviceFacts, storage } from "../device";
import { results, STEPS, type Marks } from "./testResults";

export function KeyboardTest({ onClose }: { onClose: () => void }) {
  const [marks, setMarks] = useState<Marks>();
  const [copied, setCopied] = useState<"yes" | "no">();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    storage.getSetting<Marks>("keyboard-test").then((m) => setMarks(m ?? {}), () => setMarks({}));
  }, []);

  if (!marks) return null;
  const change = (next: Marks) => {
    setMarks(next);
    setCopied(undefined);
    storage.setSetting("keyboard-test", next).then(() => setFailed(false), () => setFailed(true));
  };
  const text = results(marks, deviceFacts(), new Date());
  const done = STEPS.filter((_, i) => marks[i]?.mark).length;

  return (
    <aside aria-label="Keyboard test" className="flex min-w-0 flex-1 flex-col bg-panel pc:max-w-md pc:border-l pc:border-line">
      <div className="flex items-center justify-between border-b border-line pl-4">
        <h2 className="text-lg font-semibold">
          Keyboard test <span className="font-normal text-quiet">{done} of {STEPS.length} marked</span>
        </h2>
        <button aria-label="Close test list" onClick={onClose} className="grid size-12 place-items-center">
          <X size={22} aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <p className="mb-3 text-quiet">Do each one in the note, then come back and mark it. Look for doubled words, lost letters, a jumping cursor, hidden text, or anything slow.</p>
        <ol className="flex flex-col gap-3">
          {STEPS.map((step, i) => {
            const m = marks[i];
            const set = (mark: "good" | "bad") => change({ ...marks, [i]: { ...m, mark: m?.mark === mark ? undefined : mark } });
            return (
              <li key={step} className="rounded-lg border border-line bg-card p-3">
                <p className="mb-2">
                  <span className="text-gold">{i + 1}.</span> {step}
                </p>
                <div className="flex gap-3">
                  <button aria-pressed={m?.mark === "good"} onClick={() => set("good")} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg border border-line font-semibold aria-pressed:border-teal aria-pressed:bg-teal aria-pressed:text-app">
                    <ThumbsUp size={18} aria-hidden /> Good
                  </button>
                  <button aria-pressed={m?.mark === "bad"} onClick={() => set("bad")} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg border border-line font-semibold aria-pressed:border-gold aria-pressed:bg-gold aria-pressed:text-app">
                    <ThumbsDown size={18} aria-hidden /> Bad
                  </button>
                </div>
                {m?.mark === "bad" && (
                  <input
                    aria-label={`What went wrong in ${i + 1}`}
                    placeholder="What went wrong?"
                    value={m.note ?? ""}
                    onChange={(e) => change({ ...marks, [i]: { ...m, note: e.target.value } })}
                    className="mt-3 min-h-12 w-full rounded-lg border border-line bg-app px-3 placeholder:text-quiet"
                  />
                )}
              </li>
            );
          })}
        </ol>
        {copied === "no" && (
          <label className="mt-3 block">
            Copying was blocked. Press and hold in this box, then Select all and Copy.
            <textarea readOnly value={text} rows={8} className="mt-2 w-full rounded-lg border border-line bg-app p-3" />
          </label>
        )}
        {failed && <p role="alert" className="mt-3">Your marks could not be saved on this device. Copy the results now.</p>}
      </div>
      <div className="border-t border-line p-3">
        <button onClick={async () => setCopied((await copyText(text)) ? "yes" : "no")} className="min-h-12 w-full rounded-lg bg-gold font-semibold text-app">
          {copied === "yes" ? "Copied. Paste it in the chat" : "Copy results"}
        </button>
      </div>
    </aside>
  );
}
