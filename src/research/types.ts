// What a finished piece of research looks like. The server makes it and the app shows it.

/** maker: the maker says so. measured: someone measured it. opinion: how someone feels about it. mine: Steven's own note. guess: anyone else's word. */
export type Mark = "maker" | "measured" | "guess" | "opinion" | "mine";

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
  /** Set when this is one module of a bigger plugin. */
  module?: string;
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
  /** Its one name on our version. A normal name such as Threshold stays. Older sheets don't have one. */
  hemName?: string;
  /** The original's name was made up by its maker, so this one is ours. */
  special?: boolean;
  /** Our own names for the choices in a menu or mode, or empty when there are none. */
  hemChoices?: string;
  /** The usual range, for a shared control whose range nobody gives. */
  range?: string;
  /** The setting that changes the sound the least, for a control whose start isn't in the manual. */
  start?: string;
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
  /** Name ideas for the HEM plugin. Steven picks. */
  names?: string[];
  plugin: PluginReport;
  /** One for every control, in the same order. */
  plans: ControlPlan[];
  /** `fact` is a place in the plugin report's facts. Without one, the step is a guess. */
  path: { text: string; fact?: number; /** The controls that sit at this step. Each one sits at exactly one. Sheets from before 0.7 don't say. */ controls?: number[] }[];
  parts: BuildPart[];
  /** What nobody publishes. It gets no number, only a way to find one. */
  testing?: { what: string; check: string }[];
  unknown: { what: string; check: string }[];
  /** Contradictions the last check found and couldn't settle. */
  unsettled?: string[];
}
/** The answer to an everyday question. The first point is the short answer. */
export interface AnswerReport extends Finished {
  type: "question";
  points: { text: string; step: boolean; mark: Mark; proof: Proof }[];
}
/** One thing an app, website or game does. */
export interface Feature {
  area: string;
  name: string;
  what: string;
  mark: Mark;
  proof: Proof;
}
export const CLONE_KINDS = ["plugin", "app", "website", "game"] as const;
export type CloneKind = (typeof CLONE_KINDS)[number];
/** The study and the build sheet of an app, website or game in one. A plugin gets a plugin report and a sheet instead. */
export interface CloneReport extends Finished {
  type: "clone";
  kind: Exclude<CloneKind, "plugin">;
  maker: string;
  product?: string;
  features: Feature[];
  names: string[];
  /** `features` are places in the feature list. */
  screens: { name: string; shows: string; features: number[] }[];
  data: string[];
  tools: { part: string; use: string; why: string }[];
  steps: { title: string; build: string; test: string; features: number[] }[];
  unknown: { what: string; check: string }[];
}
export type Report = PluginReport | ProblemReport | SheetReport | AnswerReport | CloneReport;

export interface Ask {
  type: "plugin" | "problem" | "question" | "sheet" | "clone";
  /** Part of a clone: the build sheet follows the study by itself, and it all goes in the private folder. */
  clone?: boolean;
  kind?: CloneKind;
  /** For a build sheet: the finished plugin research it is made from. For one module: the bundle it was ticked in. */
  from?: string;
  text: string;
  /** The module of a bundle this job is about. */
  module?: string;
  /** Set once Steven has picked one of several plugins. */
  maker?: string;
  rig?: string;
  notes?: { title: string; text: string }[];
}
export interface JobView {
  id: string;
  type: Ask["type"];
  text: string;
  clone?: boolean;
  /** For a finished build sheet: false when it fails the check. */
  ready?: boolean;
  /** A clone that one of his devices has put in the private folder. */
  saved?: boolean;
  /** The research a build sheet belongs to. */
  from?: string;
  state: "waiting" | "working" | "pick" | "modules" | "done" | "failed" | "stopped";
  step: string;
  created: number;
  usd: number;
  /** Plugins with a name like the one he typed. */
  options?: { name: string; maker: string; what: string }[];
  /** The parts of a bundle, for ticking. `job` is there once one has been started. */
  modules?: { name: string; what: string; pages: number; job?: string }[];
  message?: string;
  report?: Report;
}
export interface Usage {
  model: string;
  month: { usd: number; cap: number; choices: number[]; resets: string };
  day: { usd: number; cap: number; choices: number[] };
  searches: { used: number; cap: number; today: number; dayCap: number };
  /** What finished jobs have really cost, on average. */
  average: Record<Ask["type"], { usd: number; count: number }>;
  guess: Record<Ask["type"], string>;
  /** The most one job may cost. */
  jobCap: number;
}
