import type { Control, PluginReport } from "./types";

const SHOWS = new Set(["meter", "display"]);
/** A button you press has no range, and no default either. A switch has a default. */
export const wantsRange = (c: Control) => !SHOWS.has(c.kind) && c.kind !== "button" && c.kind !== "switch";
export const wantsStart = (c: Control) => !SHOWS.has(c.kind) && c.kind !== "button";

/** More than a third missing in all, or half of one kind, is too many to build from. */
export function gapsIn(r: Pick<PluginReport, "controls">) {
  const [ranged, started] = [r.controls.filter(wantsRange), r.controls.filter((c) => wantsRange(c) && wantsStart(c))];
  const [noRange, noStart] = [ranged.filter((c) => !c.range), started.filter((c) => !c.start)];
  return { noRange, noStart, ranged: ranged.length, started: started.length, thin: r.controls.length < 2 || noRange.length + noStart.length > (ranged.length + started.length) / 3 || noRange.length > ranged.length / 2 || noStart.length > started.length / 2 };
}
export const gapWords = (g: ReturnType<typeof gapsIn>) => `${g.noRange.length} of ${g.ranged} controls that need a range don't have one, and ${g.noStart.length} of the same ${g.started} have no default.`;
