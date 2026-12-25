import { useMemo } from "react";
import { readFields } from "../vault/note";

/** Shows what is in the file. The form for changing it comes in phase 1. */
export function Properties({ head }: { head: string }) {
  const f = useMemo(() => readFields(head), [head]);
  const tags = Array.isArray(f.tags) ? f.tags.map(String) : [];
  const rows = (["type", "proof"] as const).filter((k) => typeof f[k] === "string");
  if (!rows.length && !tags.length) return null;
  return (
    <dl aria-label="Properties" className="mb-1 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-line bg-panel px-4 py-3">
      {rows.map((k) => (
        <div key={k} className="flex gap-1.5">
          <dt className="text-quiet">{k}:</dt>
          <dd>{f[k] as string}</dd>
        </div>
      ))}
      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <dt className="text-quiet">tags:</dt>
          {tags.map((t) => (
            <dd key={t} className="rounded-full bg-pill px-2.5 text-teal">
              #{t}
            </dd>
          ))}
        </div>
      )}
    </dl>
  );
}
