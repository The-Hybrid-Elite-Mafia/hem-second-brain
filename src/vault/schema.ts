// The fields and choices from section 8 of the plan. One name has one type across the whole vault.
export type Kind = "text" | "version" | "number" | "checkbox" | "choice" | "list" | "links" | "link" | "date" | "datetime";
export interface Field {
  kind: Kind;
  choices?: readonly string[];
  /** Choices are only suggestions; other values are fine. */
  open?: boolean;
}

const text: Field = { kind: "text" };
const version: Field = { kind: "version" };
const number: Field = { kind: "number" };
const checkbox: Field = { kind: "checkbox" };
const date: Field = { kind: "date" };
const datetime: Field = { kind: "datetime" };
const link: Field = { kind: "link" };
const links: Field = { kind: "links" };
const choice = (...choices: string[]): Field => ({ kind: "choice", choices });
const list = (...choices: string[]): Field => ({ kind: "list", choices, open: choices.length === 0 });

const FORMATS = ["vst3", "vst2", "au", "aax", "clap", "standalone"];
const PLATFORMS = ["windows", "macos", "linux"];

export const COMMON: Record<string, Field> = {
  id: text,
  type: choice("plugin", "problem", "workflow", "daw", "rig", "research", "thread", "note"),
  schema: number,
  aliases: list(),
  tags: list(),
  created: datetime,
  updated: datetime,
  proof: choice("guess", "sourced", "tested"),
  ai_access: choice("allow", "never"),
  source_urls: list(),
  from_thread: link,
};

export const BY_TYPE: Record<string, Record<string, Field>> = {
  plugin: {
    maker: text,
    category: choice("eq", "compressor", "limiter", "saturation", "reverb", "delay", "modulation", "pitch", "de-esser", "noise-reduction", "metering", "channel-strip", "synth", "sampler", "drum", "utility", "other"),
    kind: choice("effect", "instrument", "midi", "analyzer"),
    formats: list(...FORMATS),
    platforms: list(...PLATFORMS),
    version_installed: version,
    version_latest: version,
    version_checked: date,
    owned: checkbox,
    installed: checkbox,
    format_used: choice(...FORMATS),
    license_type: choice("free", "perpetual", "subscription", "rent-to-own", "trial", "unknown"),
    copy_protection: text,
    latency_samples: number,
    latency_sample_rate_hz: number,
    latency_mode: text,
    latency_from: choice("maker", "daw-readout", "measured", "forum"),
    oversampling: list(),
    sidechain: choice("yes", "no", "unknown"),
    mid_side: choice("yes", "no", "unknown"),
    daws_tested: links,
    known_issues: links,
    similar_to: links,
    manual_url: text,
    product_url: text,
    rating: number,
  },
  problem: {
    status: choice("open", "testing", "workaround", "solved", "gave-up"),
    severity: choice("annoying", "slows-me-down", "stops-work"),
    problem_kind: choice("crash", "crackle", "no-sound", "not-found", "latency", "license", "display", "automation", "midi", "export", "project-load", "performance", "other"),
    symptom: text,
    error_text: text,
    plugin: link,
    plugin_version: version,
    plugin_format: choice(...FORMATS),
    daw: link,
    daw_version: version,
    os: text,
    audio_device: text,
    driver: text,
    sample_rate_hz: number,
    buffer_samples: number,
    repeatable: choice("always", "sometimes", "once", "unknown"),
    started_after: text,
    root_cause: text,
    fix: text,
    date_opened: date,
    date_solved: date,
    same_as: links,
  },
  workflow: {
    goal: text,
    daw: link,
    daw_version: version,
    stage: choice("setup", "writing", "recording", "editing", "sound-design", "mixing", "mastering", "export", "repair"),
    source_material: list("vocal", "drums", "bass", "full-mix", "ai-stems"),
    genre: list(),
    plugins: links,
    sample_rate_hz: number,
    bpm: number,
    musical_key: text,
    target_lufs: number,
    target_true_peak_db: number,
    daw_template_path: text,
    minutes: number,
    last_used: date,
  },
  daw: {
    maker: text,
    version_installed: version,
    version_latest: version,
    version_checked: date,
    formats_supported: list(...FORMATS),
    platforms: list(...PLATFORMS),
    log_folder: text,
    plugin_scan_steps: text,
    safe_mode_steps: text,
  },
  rig: {
    computer: text,
    cpu: text,
    ram_gb: number,
    gpu: text,
    os: text,
    os_build: version,
    audio_device: text,
    driver: text,
    driver_version: version,
    main_daw: link,
    daw_version: version,
    default_sample_rate_hz: number,
    default_buffer_samples: number,
    vst3_folders: list(),
    phone: text,
  },
  research: {},
  thread: { about: links, turns: number, last_mode: choice("quick", "deep") },
  note: {},
};

const ALL: Record<string, Field> = Object.assign({}, ...Object.values(BY_TYPE), COMMON);

/** The app fills these in. They are shown but not typed by hand. */
export const APP_OWNED = new Set(["id", "schema", "created", "updated"]);

export function fieldsFor(type: unknown): Record<string, Field> {
  return { ...(BY_TYPE[String(type)] ?? {}), ...COMMON };
}

export function fieldOf(key: string, value: unknown): Field {
  if (ALL[key]) return ALL[key];
  if (Array.isArray(value)) return value.length && value.every((v) => /^\[\[.+\]\]$/.test(String(v))) ? links : list();
  if (typeof value === "boolean") return checkbox;
  if (typeof value === "number") return number;
  if (typeof value === "string") {
    if (/^\d{4}-\d\d-\d\d$/.test(value)) return date;
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return datetime;
    if (/^\[\[[^[\]]+\]\]$/.test(value)) return link;
  }
  return text;
}

/** Tags the app adds by itself, from one field each. */
export const AUTO_TAGS: Record<string, string> = { category: "plugin", problem_kind: "problem", stage: "workflow" };

const SPELLED: Record<string, string> = { daw: "DAW", daws: "DAWs", os: "OS", ai: "AI", url: "link", urls: "links", hz: "Hz", cpu: "CPU", gpu: "GPU", ram: "RAM", gb: "GB", id: "ID", from: "from" };
/** latency_sample_rate_hz → Latency sample rate Hz */
export const label = (key: string) => {
  const s = key.split("_").map((w) => SPELLED[w] ?? w).join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
