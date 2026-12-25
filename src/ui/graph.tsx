import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from "d3-force";
import { ChevronDown, ChevronUp, List, Maximize2, Minus, Plus, Scan, Waypoints } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { storage } from "../device";
import type { Entry } from "../vault/entry";
import { type Graph, type GraphNode, near } from "../vault/links";
import { folderOf, linkTarget, titleOf } from "../vault/note";
import { useActions } from "./actions";
import { graphRoute, noteRoute, useUI, useVault } from "./context";
import { BoxButton, GoldButton, IconButton, inputClass, RowButton } from "./parts";

type Dot = SimulationNodeDatum & { n: GraphNode; r: number };
interface Edge {
  source: Dot;
  target: Dot;
}

const kindOf = (n: GraphNode): Kind => (!n.entry ? "missing" : n.entry.type === "plugin" || n.entry.type === "problem" || n.entry.type === "workflow" ? n.entry.type : "other");
const COLOR = { plugin: "#d0ac70", problem: "#f2f2f2", workflow: "#60b4bc", other: "#b4b4b4", missing: "#b4b4b4" } as const;
type Kind = keyof typeof COLOR;
const KEY: [Kind, string][] = [["plugin", "Plugin"], ["problem", "Problem"], ["workflow", "Workflow"], ["other", "Other notes"], ["missing", "Not made yet"]];

/** A shape for each type, so color is never the only clue. */
function shape(c: CanvasRenderingContext2D, kind: Kind, x: number, y: number, r: number) {
  c.beginPath();
  if (kind === "problem") {
    c.moveTo(x, y - r * 1.25);
    c.lineTo(x + r * 1.15, y + r * 0.8);
    c.lineTo(x - r * 1.15, y + r * 0.8);
    c.closePath();
  } else if (kind === "workflow") c.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
  else c.arc(x, y, r, 0, Math.PI * 2);
}
function Mark({ kind }: { kind: Kind }) {
  const color = COLOR[kind];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      {kind === "problem" ? <path d="M8 1 15 14H1Z" fill={color} /> : kind === "workflow" ? <rect x="2" y="2" width="12" height="12" fill={color} /> : kind === "missing" ? <circle cx="8" cy="8" r="4.5" fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="3 2" /> : <circle cx="8" cy="8" r={kind === "plugin" ? 6.5 : 3.5} fill={color} />}
    </svg>
  );
}

/** Where dots were, so a redraw or a second visit doesn't shuffle them. */
const places = new Map<string, { x: number; y: number }>();

interface CanvasProps {
  graph: Graph;
  focus?: string;
  picked?: string;
  small?: boolean;
  onPick: (id: string | undefined) => void;
  onOpen: (id: string) => void;
  handle?: React.RefObject<{ zoom: (by: number) => void; fit: () => void } | null>;
}
function Canvas({ graph, focus, picked, onPick, onOpen, handle, small }: CanvasProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef({ picked, focus, onPick, onOpen });
  now.current = { picked, focus, onPick, onOpen };
  const redraw = useRef(() => {});
  // The same dots and lines stay as they are when only the text of a note changed.
  const same = `${graph.nodes.map((n) => `${n.id}|${kindOf(n)}|${n.links}`).join("\n")}\n\n${graph.edges.join("\n")}`;

  useEffect(() => {
    const el = canvas.current!;
    const c = el.getContext("2d")!;
    const dots: Dot[] = graph.nodes.map((n) => ({ n, r: (kindOf(n) === "other" || kindOf(n) === "missing" ? 4 : 6) + Math.sqrt(n.links) * 2, ...places.get(n.id) }));
    const byId = new Map(dots.map((d) => [d.n.id, d]));
    const lines: Edge[] = graph.edges.flatMap(([a, b]) => {
      const [source, target] = [byId.get(a), byId.get(b)];
      return source && target ? [{ source, target }] : [];
    });
    const next = new Map<string, Set<string>>();
    for (const { source, target } of lines) {
      (next.get(source.n.id) ?? next.set(source.n.id, new Set()).get(source.n.id)!).add(target.n.id);
      (next.get(target.n.id) ?? next.set(target.n.id, new Set()).get(target.n.id)!).add(source.n.id);
    }
    const see = { x: 0, y: 0, k: 1 };
    let [w, h] = [0, 0];
    let moved = false;
    const longest = small ? 14 : 26;
    let frame = 0;

    const draw = () => {
      frame = 0;
      const { picked, focus } = now.current;
      const hot = picked ?? undefined;
      const on = hot ? next.get(hot) : undefined;
      const dpr = devicePixelRatio;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      c.translate(w / 2 + see.x, h / 2 + see.y);
      c.scale(see.k, see.k);
      for (const pass of [false, true]) {
        c.beginPath();
        for (const { source: a, target: b } of lines) {
          if ((hot === a.n.id || hot === b.n.id) !== pass) continue;
          c.moveTo(a.x!, a.y!);
          c.lineTo(b.x!, b.y!);
        }
        c.strokeStyle = pass ? "#60b4bc" : "#5a5a5a";
        c.lineWidth = (pass ? 2 : 1) / see.k;
        c.stroke();
      }
      const [left, top] = [(-w / 2 - see.x) / see.k, (-h / 2 - see.y) / see.k];
      const inside = (d: Dot) => d.x! > left - 80 && d.x! < left + w / see.k + 80 && d.y! > top - 40 && d.y! < top + h / see.k + 40;
      const visible = dots.filter(inside);
      for (const d of visible) {
        const kind = kindOf(d.n);
        c.globalAlpha = hot && hot !== d.n.id && !on?.has(d.n.id) ? 0.35 : 1;
        shape(c, kind, d.x!, d.y!, d.r);
        if (kind === "missing") {
          c.setLineDash([3, 2]);
          c.strokeStyle = COLOR.missing;
          c.lineWidth = 1.5;
          c.stroke();
          c.setLineDash([]);
        } else {
          c.fillStyle = COLOR[kind];
          c.fill();
        }
        if (d.n.id === hot || d.n.id === focus) {
          c.globalAlpha = 1;
          c.beginPath();
          c.arc(d.x!, d.y!, d.r + 5 / see.k, 0, Math.PI * 2);
          c.strokeStyle = d.n.id === hot ? "#60b4bc" : "#d0ac70";
          c.lineWidth = 2 / see.k;
          c.stroke();
        }
      }
      // Names: all of them when there's room, otherwise the ones that matter.
      const all = visible.length < 40 || see.k > 1.4;
      c.font = `${13 / see.k}px "Source Sans 3 Variable", sans-serif`;
      c.textAlign = "center";
      c.lineWidth = 3 / see.k;
      c.strokeStyle = "#1c1c1c";
      c.fillStyle = "#f2f2f2";
      for (const d of visible) {
        const mine = d.n.id === hot || d.n.id === focus || on?.has(d.n.id);
        if (!mine && (hot || !(all || (d.r > 11 && see.k > 0.5)))) continue;
        c.globalAlpha = 1;
        const name = d.n.title.length > longest ? `${d.n.title.slice(0, longest - 1)}…` : d.n.title;
        const y = d.y! + d.r + 15 / see.k;
        c.strokeText(name, d.x!, y);
        c.fillText(name, d.x!, y);
      }
      c.globalAlpha = 1;
    };
    const ask = () => (frame ||= requestAnimationFrame(draw));
    redraw.current = ask;

    const fit = () => {
      if (!dots.length || !w) return;
      const xs = dots.map((d) => d.x!);
      const ys = dots.map((d) => d.y!);
      const [x0, x1, y0, y1] = [Math.min(...xs) - 60, Math.max(...xs) + 60, Math.min(...ys) - 30, Math.max(...ys) + 40];
      see.k = Math.min(1.5, Math.max(0.08, Math.min(w / (x1 - x0), h / (y1 - y0))));
      see.x = (-(x0 + x1) / 2) * see.k;
      see.y = (-(y0 + y1) / 2) * see.k;
      ask();
    };
    const zoom = (by: number, x = w / 2, y = h / 2) => {
      const k = Math.min(4, Math.max(0.08, see.k * by));
      const [px, py] = [x - w / 2 - see.x, y - h / 2 - see.y];
      see.x -= px * (k / see.k - 1);
      see.y -= py * (k / see.k - 1);
      see.k = k;
      moved = true;
      ask();
    };
    if (handle) handle.current = { zoom, fit };

    const sim: Simulation<Dot, undefined> = forceSimulation(dots)
      .force("link", forceLink<Dot, Edge>(lines).distance(small ? 90 : 70))
      .force("apart", forceManyBody().strength(-180).distanceMax(500).theta(dots.length > 400 ? 1.4 : 0.9))
      .force("center", forceCenter(0, 0).strength(0.05))
      .force("x", forceX(0).strength(0.05))
      .force("y", forceY(0).strength(0.05))
      .force("touch", forceCollide<Dot>((d) => d.r + 6))
      .stop();
    const known = dots.every((d) => places.has(d.n.id));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A head start out of sight, so it opens nearly settled. Never more than a blink.
    const until = performance.now() + 60;
    for (let i = 0; i < 150 && sim.alpha() > sim.alphaMin() && (performance.now() < until || still); i++) sim.tick();
    const keep = () => {
      for (const d of dots) places.set(d.n.id, { x: d.x!, y: d.y! });
    };
    sim.on("tick", () => {
      if (!moved) fit();
      ask();
    });
    if (known) sim.alpha(0.05);
    if (!still) sim.restart();

    const size = new ResizeObserver(() => {
      w = el.clientWidth;
      h = el.clientHeight;
      el.width = Math.round(w * devicePixelRatio);
      el.height = Math.round(h * devicePixelRatio);
      if (!moved) fit();
      ask();
    });
    size.observe(el);

    const at = (e: { clientX: number; clientY: number }) => {
      const b = el.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const hit = (p: { x: number; y: number }, touch: boolean) => {
      const [x, y] = [(p.x - w / 2 - see.x) / see.k, (p.y - h / 2 - see.y) / see.k];
      let best: Dot | undefined;
      let far = Infinity;
      for (const d of dots) {
        const dist = Math.hypot(d.x! - x, d.y! - y);
        if (dist < Math.max(d.r + 4, (touch ? 24 : 10) / see.k) && dist < far) [best, far] = [d, dist];
      }
      return best;
    };
    const fingers = new Map<number, { x: number; y: number }>();
    let drag: { dot?: Dot; from: { x: number; y: number }; went: boolean } | undefined;
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      const p = at(e);
      fingers.set(e.pointerId, p);
      if (fingers.size === 1) drag = { dot: hit(p, e.pointerType !== "mouse"), from: p, went: false };
      else {
        if (drag?.dot) drag.dot.fx = drag.dot.fy = undefined;
        if (drag) (drag.dot = undefined), (drag.went = true);
      }
    };
    const move = (e: PointerEvent) => {
      const before = fingers.get(e.pointerId);
      if (!before) {
        if (e.pointerType === "mouse") el.style.cursor = hit(at(e), false) ? "pointer" : "grab";
        return;
      }
      const p = at(e);
      if (fingers.size === 2) {
        const other = [...fingers].find(([id]) => id !== e.pointerId)![1];
        const [was, is] = [Math.hypot(before.x - other.x, before.y - other.y), Math.hypot(p.x - other.x, p.y - other.y)];
        see.x += (p.x - before.x) / 2;
        see.y += (p.y - before.y) / 2;
        zoom(is / Math.max(1, was), (p.x + other.x) / 2, (p.y + other.y) / 2);
      } else if (drag) {
        if (Math.hypot(p.x - drag.from.x, p.y - drag.from.y) > 6) drag.went = true;
        if (drag.went && drag.dot) {
          moved = true;
          drag.dot.fx = drag.dot.x = (p.x - w / 2 - see.x) / see.k;
          drag.dot.fy = drag.dot.y = (p.y - h / 2 - see.y) / see.k;
          if (!still) sim.alphaTarget(0.15).restart();
        } else if (drag.went) {
          moved = true;
          see.x += p.x - before.x;
          see.y += p.y - before.y;
        }
        ask();
      }
      fingers.set(e.pointerId, p);
    };
    const up = (e: PointerEvent) => {
      fingers.delete(e.pointerId);
      if (fingers.size || !drag) return;
      const { dot, went } = drag;
      drag = undefined;
      if (dot) dot.fx = dot.fy = undefined;
      sim.alphaTarget(0);
      if (went || e.type === "pointercancel") return;
      if (dot && now.current.picked === dot.n.id) now.current.onOpen(dot.n.id);
      else now.current.onPick(dot?.n.id);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = at(e);
      zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), p.x, p.y);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      keep();
      sim.stop();
      size.disconnect();
      cancelAnimationFrame(frame);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
    };
  }, [same]);
  useEffect(() => void redraw.current(), [picked, focus]);
  return (
    <div ref={box} className="relative min-h-0 flex-1">
      <canvas ref={canvas} data-graph={graph.nodes.length} role="img" aria-label={`Graph of ${graph.nodes.length} notes. Show as list has the same links as text.`} className="absolute inset-0 h-full w-full touch-none overflow-auto" />
    </div>
  );
}

const field = (e: Entry, k: string) => {
  const v = e.fields[k];
  return (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined && x !== "").map((x) => (/^\[\[/.test(String(x)) ? linkTarget(String(x).slice(2, -2)).note : String(x)));
};
const FILTERS: [key: string, name: string, of: (e: Entry) => string[]][] = [
  ["type", "Type", (e) => [e.type || "note"]],
  ["tag", "Tag", (e) => e.tags],
  ["maker", "Maker", (e) => field(e, "maker")],
  ["daw", "DAW", (e) => [...field(e, "daw"), ...field(e, "works_in")]],
  ["status", "Status", (e) => field(e, "status")],
];
/** Stays as it was when you come back to the graph. */
const kept = { filters: {} as Record<string, string>, alone: true, missing: true, steps: 1, list: false, open: false };

/** The whole vault, or only what's near one note. */
export function GraphScreen({ path }: { path?: string }) {
  const ui = useUI();
  const act = useActions();
  const vault = useVault();
  const [set, setSet] = useState(kept);
  const change = (p: Partial<typeof kept>) => setSet((s) => Object.assign(kept, { ...s, ...p }) && { ...s, ...p });
  const [picked, setPicked] = useState<string>();
  const handle = useRef<{ zoom: (by: number) => void; fit: () => void }>(null);
  const local = path !== undefined && vault.entries.has(path) ? path : undefined;
  const { graph } = vault;
  const g = useMemo(() => {
    if (local) return near(graph, local, set.steps);
    const want = FILTERS.filter(([k]) => set.filters[k]);
    const fits = (n: GraphNode) => (n.entry ? want.every(([k, , of]) => of(n.entry!).some((v) => v.toLowerCase() === set.filters[k]!.toLowerCase())) && (set.alone || n.links > 0) : set.missing && !want.length);
    const nodes = graph.nodes.filter(fits);
    const ids = new Set(nodes.map((n) => n.id));
    return { nodes, edges: graph.edges.filter(([a, b]) => ids.has(a) && ids.has(b)) };
  }, [graph, local, set]);
  const choices = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [k, , of] of FILTERS) {
      const seen = new Map<string, string>();
      for (const n of graph.nodes) for (const v of n.entry ? of(n.entry) : []) if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
      out[k] = [...seen.values()].sort((a, b) => a.localeCompare(b));
    }
    return out;
  }, [graph]);
  const on = g.nodes.find((n) => n.id === picked);
  const open = (id: string) => {
    const n = g.nodes.find((x) => x.id === id);
    if (n?.entry) ui.go(noteRoute(n.id));
    else if (n) ui.follow(n.title);
  };
  const filtered = Object.values(set.filters).filter(Boolean).length + Number(!set.alone) + Number(!set.missing);
  const empty = graph.edges.length === 0;

  return (
    <section aria-label="Graph" className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <h1 className="sr-only">Graph</h1>
        {local ? (
          <>
            <span className="min-w-0 flex-1 basis-40 truncate">
              Near <span className="text-gold">{titleOf(local)}</span>
            </span>
            <label className="flex min-h-12 items-center gap-2 text-quiet pc:min-h-10">
              Steps
              <input type="range" aria-label="Steps" min={1} max={5} value={set.steps} aria-valuetext={`${set.steps} ${set.steps === 1 ? "link" : "links"} away`} onChange={(e) => change({ steps: Number(e.target.value) })} className="w-24 accent-teal" />
              <span className="w-3 text-main">{set.steps}</span>
            </label>
            <BoxButton className="pc:min-h-10" onClick={() => ui.go(graphRoute())}>
              Whole vault
            </BoxButton>
          </>
        ) : (
          <BoxButton className="pc:min-h-10" aria-expanded={set.open} onClick={() => change({ open: !set.open })}>
            Filters{filtered ? ` (${filtered})` : ""} {set.open ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          </BoxButton>
        )}
        <BoxButton className="pc:min-h-10" aria-pressed={set.list} onClick={() => change({ list: !set.list })}>
          {set.list ? <Waypoints size={18} aria-hidden /> : <List size={18} aria-hidden />} {set.list ? "Show as graph" : "Show as list"}
        </BoxButton>
      </div>
      {!local && set.open && (
        <div className="grid max-h-[45%] shrink-0 grid-cols-2 gap-3 overflow-y-auto border-b border-line bg-panel p-3 pc:grid-cols-5">
          {FILTERS.map(([k, name]) => (
            <label key={k} className="flex min-w-0 flex-col gap-1 text-quiet">
              {name}
              <select aria-label={name} className={`${inputClass} text-main`} value={set.filters[k] ?? ""} onChange={(e) => change({ filters: { ...set.filters, [k]: e.target.value } })}>
                <option value="">All</option>
                {choices[k]!.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
          <label className="flex min-h-12 items-center gap-3">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-teal" checked={set.alone} onChange={(e) => change({ alone: e.target.checked })} /> Notes with no links
          </label>
          <label className="flex min-h-12 items-center gap-3">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-teal" checked={set.missing} onChange={(e) => change({ missing: e.target.checked })} /> Not made yet
          </label>
          {filtered > 0 && <BoxButton onClick={() => change({ filters: {}, alone: true, missing: true })}>Clear filters</BoxButton>}
        </div>
      )}
      {empty && <p className="px-4 py-3 text-quiet">Link two notes to see them here. Type [[ in a note to link it to another.</p>}
      {set.list ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <p role="status" className="px-1 text-quiet">
            {g.nodes.length} {g.nodes.length === 1 ? "note" : "notes"}, {g.edges.length} {g.edges.length === 1 ? "link" : "links"}
          </p>
          <ul>
            {[...g.nodes].sort((a, b) => b.links - a.links || a.title.localeCompare(b.title)).map((n) => (
              <li key={n.id} className="border-b border-line py-1">
                <RowButton onClick={() => open(n.id)}>
                  <Mark kind={kindOf(n)} />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words">{n.title}</span>
                    <span className="block text-sm text-quiet">
                      {n.entry ? n.entry.type || "note" : "not made yet"}
                      {g.edges.some((e) => e.includes(n.id)) && `, linked with ${g.edges.filter((e) => e.includes(n.id)).map(([a, b]) => g.nodes.find((x) => x.id === (a === n.id ? b : a))!.title).join(", ")}`}
                    </span>
                  </span>
                </RowButton>
              </li>
            ))}
          </ul>
        </div>
      ) : g.nodes.length === 0 ? (
        <p className="p-4 text-quiet">No notes fit these filters.</p>
      ) : (
        <>
          <div className="relative flex min-h-0 flex-1 flex-col">
          <Canvas graph={g} focus={local} picked={on?.id} onPick={setPicked} onOpen={open} handle={handle} />
          <div className="absolute right-2 bottom-2 flex flex-col rounded-lg border border-line bg-panel">
            <IconButton label="Zoom in" onClick={() => handle.current?.zoom(1.3)}>
              <Plus size={20} aria-hidden />
            </IconButton>
            <IconButton label="Zoom out" onClick={() => handle.current?.zoom(1 / 1.3)}>
              <Minus size={20} aria-hidden />
            </IconButton>
            <IconButton label="Fit everything" onClick={() => handle.current?.fit()}>
              <Scan size={20} aria-hidden />
            </IconButton>
          </div>
          {/* On top of the graph, so the dot stays where it is for the second tap. */}
          {on && (
            <div role="status" className="absolute bottom-2 left-2 flex max-w-lg items-center gap-3 rounded-lg border border-line bg-card px-3 py-2" style={{ right: 68 }}>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{on.title}</p>
                <p className="truncate text-sm text-quiet">
                  {on.entry ? `${on.entry.type || "note"}, ${folderOf(on.id) || "Vault"}` : "Not made yet"}, {on.links} {on.links === 1 ? "link" : "links"}
                </p>
              </div>
              {on.entry && !local && (
                <BoxButton className="!px-3" onClick={() => ui.go(graphRoute(on.id))}>
                  Near it
                </BoxButton>
              )}
              <GoldButton onClick={() => (on.entry ? open(on.id) : void act.createNamed(on.title))}>{on.entry ? "Open" : "Make note"}</GoldButton>
            </div>
          )}
          </div>
          <ul aria-label="What the shapes mean" className="flex shrink-0 flex-wrap gap-x-4 border-t border-line px-3 py-1.5 text-sm text-quiet">
            {KEY.filter(([k]) => g.nodes.some((n) => kindOf(n) === k)).map(([k, name]) => (
              <li key={k} className="flex items-center gap-1.5">
                <Mark kind={k} /> {name}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The small graph next to a note's properties on the PC. */
export function LocalCard({ path }: { path: string }) {
  const ui = useUI();
  const vault = useVault();
  const [on, setOn] = useState<boolean>();
  const [picked, setPicked] = useState<string>();
  useEffect(() => void storage.getSetting<boolean>("local-graph").then((v) => setOn(v ?? true)), []);
  const g = useMemo(() => near(vault.graph, path, 1), [vault.graph, path]);
  if (on === undefined) return null;
  const flip = () => (setOn(!on), void storage.setSetting("local-graph", !on));
  if (!on)
    return (
      <IconButton label="Show the small graph" onClick={flip}>
        <Waypoints size={18} aria-hidden />
      </IconButton>
    );
  return (
    <aside aria-label="Small graph" className="flex h-44 w-64 shrink-0 flex-col overflow-hidden rounded-lg border border-line bg-panel">
      <div className="flex shrink-0 items-center border-b border-line pl-3 text-sm text-quiet">
        <span className="flex-1">Graph</span>
        <IconButton label="Open the graph" onClick={() => ui.go(graphRoute(path))}>
          <Maximize2 size={15} aria-hidden />
        </IconButton>
        <IconButton label="Hide the small graph" onClick={flip}>
          <Minus size={15} aria-hidden />
        </IconButton>
      </div>
      {g.edges.length ? (
        <Canvas
          small
          graph={g}
          focus={path}
          picked={picked}
          onPick={setPicked}
          onOpen={(id) => {
            const n = g.nodes.find((x) => x.id === id);
            if (n?.entry) ui.go(noteRoute(id));
            else if (n) ui.follow(n.title);
          }}
        />
      ) : (
        <p className="p-3 text-sm text-quiet">No links yet. Type [[ to link this note to another.</p>
      )}
    </aside>
  );
}
