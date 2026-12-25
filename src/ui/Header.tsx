import { Check, CircleAlert, ClipboardCheck, LoaderCircle } from "lucide-react";
import type { SaveState } from "../vault/saver";

const STATES = {
  saved: { Icon: Check, text: "Saved on this device" },
  saving: { Icon: LoaderCircle, text: "Saving" },
  failed: { Icon: CircleAlert, text: "Not saved. Trying again" },
};

export function Header({ saveState, testOpen, onTest }: { saveState: SaveState; testOpen: boolean; onTest: () => void }) {
  const { Icon, text } = STATES[saveState];
  return (
    <header className="flex items-center gap-3 border-b border-line bg-panel py-1 pr-[8px] pl-[16px] short:hidden">
      <img src="/icons/crown.svg" alt="" className="h-[28px] w-auto shrink-0" />
      <div className="min-w-0 flex-1">
        <h1 className="text-[length:min(1.125rem,6.2vw)] leading-tight font-semibold tracking-wide text-gold">HEM SECOND BRAIN</h1>
        <p className="flex items-center gap-1 text-[length:min(0.875rem,5vw)] leading-snug text-quiet" data-save={saveState}>
          <Icon size={14} aria-hidden className="shrink-0" />
          {text}
        </p>
      </div>
      <button onClick={onTest} aria-expanded={testOpen} className="flex min-h-12 shrink-0 items-center gap-2 rounded-lg border border-line bg-card px-[14px] font-semibold">
        <ClipboardCheck size={20} aria-hidden className="text-teal" />
        Test
      </button>
    </header>
  );
}
