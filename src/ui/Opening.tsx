export function Opening({ text, retry }: { text?: string; retry?: boolean }) {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <img src="/icons/badge-opening.webp" alt="Hybrid Elite Mafia" width={720} height={720} className="h-auto max-h-[60vh] w-[min(80vw,360px)] object-contain" />
      <h1 className="text-2xl font-semibold tracking-wide text-gold">HEM SECOND BRAIN</h1>
      {text && <p className="max-w-md text-lg">{text}</p>}
      {retry && (
        <button className="min-h-12 rounded-lg bg-gold px-6 font-semibold text-app" onClick={() => location.reload()}>
          Try again
        </button>
      )}
    </main>
  );
}
