// What a finished piece of research looks like. The server makes it and the app shows it.

/** maker: the maker says so. measured: someone measured it. opinion: how someone feels about it. guess: anyone else's word. */
export type Mark = "maker" | "measured" | "guess" | "opinion";

export const TOPICS = ["what", "hardware", "flow", "inside", "latency", "formats", "version", "price", "loved", "hated", "settings", "setup", "sidechain", "channels", "modes"] as const;
export type Topic = (typeof TOPICS)[number];

/** The exact words behind a fact, and where they are. */
export interface Proof {
  /** Number in the source list. */
  source: number;
  url: string;
  /** Such as "page 12". */
  place?: string;
  quote: string;
}
export interface Fact {
  topic: Topic;
  name: string;
  text: string;
  mark: Mark;
  proof: Proof;
}
export interface Control {
  name: string;
  kind: string;
  section: string;
  what: string;
  range: string;
  start: string;
  /** Fixed choices or step size, when a source gives them. */
  steps: string;
  unit: string;
  mark: Mark;
  proof: Proof;
}
export interface FieldGuess {
  name: string;
  value: string | string[] | number;
  mark: Mark;
  proof: Proof;
}
export interface SourceInfo {
  n: number;
  title: string;
  url: string;
  kind: "manual" | "maker" | "video" | "forum" | "site" | "note";
}
interface Finished {
  title: string;
  date: string;
  model: string;
  usd: number;
  sources: SourceInfo[];
  missing: string[];
}
export interface PluginReport extends Finished {
  type: "plugin";
  maker: string;
  manual?: SourceInfo;
  product?: string;
  controls: Control[];
  facts: Fact[];
  fields: FieldGuess[];
  videos: SourceInfo[];
}
export interface FixProof extends Proof {
  /** maker: the maker's own advice. worked: someone says it fixed it. says: advice nobody confirmed. */
  who: "maker" | "worked" | "says";
}
export interface Fix {
  title: string;
  steps: string[];
  why: string;
  risk: "safe" | "careful" | "risky";
  backup: string;
  proofs: FixProof[];
}
export interface ProblemReport extends Finished {
  type: "problem";
  causes: { text: string; mark: Mark; proof: Proof }[];
  fixes: Fix[];
}
/** What the HEM version does with one control of the original. */
export interface ControlPlan {
  hemStart: string;
  startWhy: string;
  build: string;
  test: string;
}
export interface BuildPart {
  name: string;
  /** Places in the plugin report's control list. */
  controls: number[];
  method: string;
  steps: string[];
  /** Empty when no published method was found, and then the part is a guess. */
  proofs: Proof[];
}
export interface SheetReport extends Finished {
  type: "sheet";
  plugin: PluginReport;
  /** One for every control, in the same order. */
  plans: ControlPlan[];
  /** `fact` is a place in the plugin report's facts. Without one, the step is a guess. */
  path: { text: string; fact?: number }[];
  parts: BuildPart[];
  assumed: { what: string; value: string; why: string; check: string }[];
  unknown: { what: string; check: string }[];
}
export type Report = PluginReport | ProblemReport | SheetReport;

export interface Ask {
  type: "plugin" | "problem" | "sheet";
  /** For a build sheet: the finished plugin research it is made from. */
  from?: string;
  text: string;
  /** Set once Steven has picked one of several plugins. */
  maker?: string;
  rig?: string;
  notes?: { title: string; text: string }[];
}
export interface JobView {
  id: string;
  type: Ask["type"];
  text: string;
  /** The research a build sheet belongs to. */
  from?: string;
  state: "waiting" | "working" | "pick" | "done" | "failed" | "stopped";
  step: string;
  created: number;
  usd: number;
  /** Plugins with a name like the one he typed. */
  options?: { name: string; maker: string; what: string }[];
  message?: string;
  report?: Report;
}
export interface Usage {
  model: string;
  month: { usd: number; cap: number; resets: string };
  day: { usd: number; cap: number; choices: number[] };
  searches: { used: number; cap: number; today: number; dayCap: number };
  /** What finished jobs have really cost, on average. */
  average: Record<Ask["type"], { usd: number; count: number }>;
  guess: Record<Ask["type"], string>;
}
