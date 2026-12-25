import { X } from "lucide-react";
import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Overlay } from "./context";
import { useUI } from "./context";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;
const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export const GoldButton = ({ className, ...p }: ButtonProps) => (
  <button type="button" {...p} className={cx("flex min-h-12 items-center justify-center gap-2 rounded-lg bg-gold px-5 font-semibold text-app disabled:bg-row disabled:text-quiet", className)} />
);
export const BoxButton = ({ className, ...p }: ButtonProps) => (
  <button type="button" {...p} className={cx("flex min-h-12 items-center justify-center gap-2 rounded-lg border border-line bg-card px-4 font-semibold hover:bg-row active:bg-row", className)} />
);
export const IconButton = ({ label, className, children, ...p }: ButtonProps & { label: string }) => (
  <button type="button" aria-label={label} title={label} {...p} className={cx("grid h-[48px] min-w-[48px] shrink-0 place-items-center rounded-lg hover:bg-row active:bg-row pc:h-[40px] pc:min-w-[40px]", className)}>
    {children}
  </button>
);
/** A full-width line to tap in a menu or list. */
export const RowButton = ({ className, ...p }: ButtonProps) => (
  <button type="button" {...p} className={cx("flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-row active:bg-row", className)} />
);

export const inputClass = "min-h-12 w-full min-w-0 rounded-lg border border-line bg-app px-3 placeholder:text-quiet pc:min-h-10";

export function Labeled({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-quiet">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-sm text-quiet">{hint}</p>}
    </div>
  );
}

/** Everything that opens on top. The browser's own dialog keeps focus inside and the page behind still. */
export function OverlayBox({ overlay, toast }: { overlay: Overlay; toast?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { close } = useUI();
  const id = useId();
  useLayoutEffect(() => {
    const d = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    d.showModal();
    d.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      d.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => overlay.onGone, [overlay]);
  const place = {
    left: "mr-auto h-dvh w-[min(88vw,360px)] border-r",
    right: "ml-auto h-dvh w-[min(88vw,360px)] border-l",
    full: "h-dvh w-screen pc:my-[8vh] pc:mx-auto pc:h-auto pc:max-h-[84vh] pc:w-[min(92vw,640px)] pc:rounded-xl pc:border",
    box: "mt-auto w-screen rounded-t-xl border-t pc:m-auto pc:w-[min(92vw,520px)] pc:rounded-xl pc:border",
  }[overlay.side ?? "box"];
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={cx("fixed inset-0 m-0 max-h-dvh max-w-none flex-col overflow-hidden border-line bg-panel text-main backdrop:bg-black/60 open:flex", place)}
      onCancel={(e) => {
        e.preventDefault();
        void close();
      }}
      onMouseDown={(e) => e.target === e.currentTarget && void close()}
    >
      <div className={overlay.hideTitle ? "sr-only" : "flex shrink-0 items-center justify-between border-b border-line pl-4"}>
        <h2 id={id} className="text-lg font-semibold">
          {overlay.title}
        </h2>
        {!overlay.hideTitle && (
          <IconButton label="Close" onClick={() => void close()}>
            <X size={22} aria-hidden />
          </IconButton>
        )}
      </div>
      {overlay.body}
      {toast && (
        <p role="alert" className="shrink-0 border-t border-line bg-card px-4 py-3">
          {toast}
        </p>
      )}
    </dialog>
  );
}

/** Asks before something big. Resolves the promise-free way: it runs `yes` after closing. */
export function Confirm({ text, yes, run, children }: { text: string; yes: string; run: () => void; children?: ReactNode }) {
  const { close } = useUI();
  return (
    <div className="flex min-h-0 flex-col gap-4 p-4">
      <p>{text}</p>
      {children}
      <div className="flex gap-3">
        <BoxButton className="flex-1" onClick={() => void close()}>
          Cancel
        </BoxButton>
        <GoldButton className="flex-1" onClick={() => void close().then(run)}>
          {yes}
        </GoldButton>
      </div>
    </div>
  );
}

/** One text box and a button, with a plain reason when the text can't be used. */
export function AskText({ label, start = "", yes, problem, run, children }: { label: string; start?: string; yes: string; problem: (v: string) => string | undefined; run: (v: string) => void; children?: ReactNode }) {
  const { close } = useUI();
  const [value, setValue] = useState(start);
  const [touched, setTouched] = useState(false);
  const why = problem(value.trim());
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!why) void close().then(() => run(value.trim()));
      }}
    >
      <Labeled label={label}>
        {(id) => (
          <input
            id={id}
            data-first
            autoComplete="off"
            value={value}
            aria-invalid={Boolean(touched && why)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setValue(e.target.value);
              setTouched(true);
            }}
            className={inputClass}
          />
        )}
      </Labeled>
      {touched && why && value.trim() !== start && <p role="alert">{why}</p>}
      {children}
      <GoldButton type="submit">{yes}</GoldButton>
    </form>
  );
}

interface SuggestProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onSubmit" | "list"> {
  options: string[];
  /** Called with a picked or typed value. */
  onPick: (v: string) => void;
}
/** A text box with matching choices under it. Works by tap, mouse or arrow keys. */
export function SuggestInput({ options, onPick, value, className, ...p }: SuggestProps) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const id = useId();
  const q = String(value ?? "").trim().toLowerCase();
  const shown = open ? options.filter((o) => o.toLowerCase().includes(q)).slice(0, 6) : [];
  const pick = (v: string) => {
    setOpen(false);
    setAt(-1);
    onPick(v);
  };
  return (
    <div className={cx("min-w-0", className)}>
      <input
        {...p}
        value={value}
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={id}
        aria-activedescendant={at >= 0 && shown[at] ? `${id}-${at}` : undefined}
        autoComplete="off"
        className={inputClass}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          setOpen(false);
          p.onBlur?.(e);
        }}
        onInput={() => {
          setOpen(true);
          setAt(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setAt((i) => Math.max(-1, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const v = shown[at] ?? String(value ?? "").trim();
            if (v) pick(v);
          } else if (e.key === "Escape" && shown.length) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          } else p.onKeyDown?.(e);
        }}
      />
      <ul id={id} role="listbox" className={shown.length ? "mt-1 rounded-lg border border-line bg-card" : "hidden"}>
        {shown.map((o, i) => (
          <li
            key={o}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === at}
            className="flex min-h-12 cursor-pointer items-center px-3 hover:bg-row aria-selected:bg-row pc:min-h-9"
            onMouseDown={(e) => {
              e.preventDefault();
              pick(o);
            }}
          >
            {o}
          </li>
        ))}
      </ul>
    </div>
  );
}
