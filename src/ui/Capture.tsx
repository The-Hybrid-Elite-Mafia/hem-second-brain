import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drafts } from "../device";
import { localDate, localTime } from "../vault/head";
import { folderOf, safeName, splitNote, titleOf } from "../vault/note";
import { blankNote } from "../vault/templates";
import { useActions } from "./actions";
import { useUI } from "./context";
import { BoxButton, GoldButton } from "./parts";

/** Type or talk. The note is made with the first letter and saved as you go. */
export function Capture() {
  const ui = useUI();
  const act = useActions();
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const note = useRef<{ path?: Promise<string>; name?: string; head: string }>({ head: "" });
  const latest = useRef("");

  // Runs inside the tap that opened this, which is what lets the phone keyboard come up.
  useLayoutEffect(() => box.current?.focus(), []);

  useEffect(
    () => () => {
      // However this closes, the note gets a name from its first line.
      const { path } = note.current;
      if (!path) return;
      void (async () => {
        const from = await path;
        // Not saved yet: keep the name, so the next try still finds the note.
        if (!(await ui.saver.flush())) return;
        if (!latest.current.trim()) {
          await ui.vault.remove([from]);
          return;
        }
        const first = safeName(latest.current.trim().split("\n")[0]!, 50);
        if (!first) return;
        const to = `${folderOf(from)}/${ui.vault.freeName(`${localDate(new Date())} ${first}`)}.md`;
        await ui.vault.applyMove(ui.vault.planMove([[from, to]]));
        ui.say(`Saved in Inbox: ${titleOf(to)}`);
      })().catch((e) => ui.say(`The note is saved, but it kept its first name. ${(e as Error).message}`));
    },
    [],
  );

  const change = (value: string) => {
    setText(value);
    latest.current = value;
    if (!note.current.path) {
      if (!value.trim()) return;
      const now = new Date();
      const full = blankNote(now, "");
      note.current.head = splitNote(full).head;
      const name = ui.vault.freeName(`Quick note ${localTime(now).replace("T", " ").replaceAll(":", ".")}`);
      note.current.name = `Inbox/${name}.md`;
      note.current.path = ui.vault.create("Inbox", name, `${full}${value}\n`);
    }
    // The note itself may not exist yet. The copy is there at once.
    drafts.keep(note.current.name!, `${note.current.head}\n${value}\n`, ui.vault.entries.get(note.current.name!)?.text ?? null);
    note.current.path.then(
      (path) => ui.saver.changed(path, () => `${note.current.head}\n${latest.current}\n`),
      (e) => {
        note.current.path = undefined;
        ui.say(`Not saved yet: ${(e as Error).message}`);
      },
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 pc:h-[50vh]">
      <textarea
        ref={box}
        data-first
        aria-label="Quick note"
        placeholder="Type, or use the mic on your keyboard"
        value={text}
        onChange={(e) => change(e.target.value)}
        className="min-h-0 w-full flex-1 resize-none rounded-lg border border-line bg-app p-3 text-lg placeholder:text-quiet"
      />
      <div className="flex flex-wrap gap-2">
        {!text.trim() && (
          <>
            <BoxButton className="flex-1 !px-2" onClick={() => void ui.close().then(() => act.byType("problem"))}>
              Log a problem
            </BoxButton>
            <BoxButton className="flex-1 !px-2" onClick={() => void ui.close().then(act.fromTemplate)}>
              From template
            </BoxButton>
          </>
        )}
        {text.trim() !== "" && (
          <GoldButton className="flex-1" onClick={() => void ui.close()}>
            Done
          </GoldButton>
        )}
      </div>
    </div>
  );
}
