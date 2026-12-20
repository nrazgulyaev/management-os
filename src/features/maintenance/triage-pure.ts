/**
 * W6 — maintenance triage (pure, deterministic, rule-based).
 *
 * Suggests one of four urgency levels from the issue category + keywords in
 * the title/description (English + Indonesian) + whether a guest is staying
 * at the villa right now. The level maps 1:1 onto the existing ticket
 * severity / SLA priority (p0..p3), so the existing SLA targets apply:
 *   emergency -> p0 (2h)   today -> p1 (8h)
 *   this_week -> p2 (48h)  whenever -> p3 (14d)
 * A human always confirms or overrides; this never writes anything itself.
 */
import type { TicketPriority } from "./sla";

export type TriageLevel = "emergency" | "today" | "this_week" | "whenever";

export const TRIAGE_LEVELS: TriageLevel[] = ["emergency", "today", "this_week", "whenever"];

export const TRIAGE_LABEL: Record<TriageLevel, string> = {
  emergency: "Emergency",
  today: "Today",
  this_week: "This week",
  whenever: "Whenever",
};

export const TRIAGE_TO_PRIORITY: Record<TriageLevel, TicketPriority> = {
  emergency: "p0",
  today: "p1",
  this_week: "p2",
  whenever: "p3",
};

export const PRIORITY_TO_TRIAGE: Record<TicketPriority, TriageLevel> = {
  p0: "emergency",
  p1: "today",
  p2: "this_week",
  p3: "whenever",
};

export function isTriageLevel(v: unknown): v is TriageLevel {
  return typeof v === "string" && (TRIAGE_LEVELS as string[]).includes(v);
}

const RANK: Record<TriageLevel, number> = { emergency: 0, today: 1, this_week: 2, whenever: 3 };

export interface TriageInput {
  category: string;
  title?: string | null;
  description?: string | null;
  guestInHouse: boolean;
}

export interface TriageSuggestion {
  level: TriageLevel;
  reason: string;
  matched: string[];
}

interface Rule {
  id: string;
  label: string;
  patterns: RegExp[];
  /** Level when no guest is in the villa. */
  base: TriageLevel;
  /** Level when a guest is in the villa. */
  inHouse: TriageLevel;
}

// Patterns run against lowercased text (title + description + category).
const RULES: Rule[] = [
  {
    id: "gas",
    label: "gas leak / smell",
    patterns: [/\bgas\b.*(leak|smell|bau|bocor)/, /(leak|smell|bau|bocor).*\bgas\b/, /\bbau gas\b/, /\bgas (bocor|leak)/, /\blpg\b.*(leak|bocor|bau)/],
    base: "emergency",
    inHouse: "emergency",
  },
  {
    id: "fire-spark",
    label: "sparks / smoke / fire / short circuit",
    patterns: [/\bspark/, /\bsmok(e|ing)\b/, /\bburning smell\b/, /\bfire\b/, /\bshort[- ]?circuit/, /korsleting/, /percikan api/, /kebakaran/, /terbakar/, /bau gosong/, /\belectric(al)? shock\b/, /kesetrum/, /tersengat/],
    base: "emergency",
    inHouse: "emergency",
  },
  {
    id: "flood",
    label: "flooding / burst pipe",
    patterns: [/flood/, /banjir/, /burst (pipe|hose)/, /pipa pecah/, /gushing/, /water everywhere/, /air meluap/, /kebanjiran/],
    base: "emergency",
    inHouse: "emergency",
  },
  {
    id: "no-power",
    label: "no power",
    patterns: [/no power/, /power (out|outage|cut|failure)/, /blackout/, /mati listrik/, /listrik mati/, /tidak ada listrik/, /\bmcb\b.*(trip|jeglek|turun)/, /breaker.*(trip|keeps)/, /listrik padam/, /\bpadam\b/],
    base: "today",
    inHouse: "emergency",
  },
  {
    id: "security",
    label: "lock / security",
    patterns: [/(broken|jammed|stuck|faulty|won'?t) .*\block\b/, /\block\b.*(broken|jammed|stuck|faulty|won'?t)/, /can'?t (lock|secure)/, /door (won'?t|does not|doesn'?t) (lock|close)/, /kunci\b.{0,20}(rusak|macet|patah|hilang)/, /pintu (tidak|ga|gak) (bisa )?(terkunci|dikunci|tutup)/, /\bgate\b.*(broken|stuck|open)/, /pagar.*(rusak|jebol)/, /\bcctv\b.*(down|off|mati|rusak)/, /\balarm\b.*(broken|fault|rusak)/, /break[- ]?in/, /burglar|robbery|pencuri|maling/, /safe(ty)? (box )?(locked|won'?t|stuck)/, /brankas (macet|rusak)/],
    base: "today",
    inHouse: "emergency",
  },
  {
    id: "leak",
    label: "water leak",
    patterns: [/\bleak(s|ing|ed)?\b/, /\bdrip(s|ping)?\b/, /bocor/, /\bmenetes\b/, /rembes/, /water damage/, /ceiling.*(wet|stain|water)/, /sewage|septic|\bseptik\b|got (mampet|tersumbat)/],
    base: "today",
    inHouse: "today",
  },
  {
    id: "no-water",
    label: "no water / no hot water",
    patterns: [/no (running )?water/, /no hot water/, /air (mati|tidak mengalir)/, /tidak ada air/, /water heater.*(broken|not|rusak|mati)/, /air panas (mati|tidak)/, /pompa air.*(mati|rusak)/, /water pump.*(broken|not|dead)/, /toilet.*(blocked|clogged|overflow|mampet|tersumbat)/, /(blocked|clogged) toilet/],
    base: "today",
    inHouse: "emergency",
  },
  {
    id: "ac",
    label: "AC not working",
    patterns: [/\bac\b.*(not|broken|dead|off|leak|warm|hot|mati|rusak|panas|tidak dingin)/, /air ?con(ditioner|ditioning)?.*(not|broken|dead|warm)/, /(no|not) cool(ing)?/, /\bac\b (mati|rusak|bocor|tidak dingin)/],
    base: "this_week",
    inHouse: "today",
  },
  {
    id: "pool",
    label: "pool pump / pool problem",
    patterns: [/pool.*(pump|filter|green|algae|dirty|cloudy|leak)/, /pompa kolam/, /kolam.*(hijau|keruh|kotor|bocor|rusak)/, /(pump|filter).*pool/],
    base: "this_week",
    inHouse: "today",
  },
  {
    id: "internet",
    label: "internet / wifi down",
    patterns: [/wi-?fi.*(down|not|slow|broken|mati)/, /no (internet|wi-?fi)/, /internet.*(down|mati|lemot|not working)/, /router/],
    base: "this_week",
    inHouse: "today",
  },
  {
    id: "appliance",
    label: "appliance not working",
    patterns: [/(fridge|refrigerator|kulkas|oven|stove|kompor|washing machine|mesin cuci|tv|television|dryer).*(not|broken|dead|mati|rusak|error)/],
    base: "this_week",
    inHouse: "today",
  },
  {
    id: "pest",
    label: "pests",
    patterns: [/\bant(s)?\b|cockroach|rat\b|rats\b|mice|termite|snake|ular|kecoa|tikus|semut|rayap|wasp|tawon|bed ?bug/],
    base: "this_week",
    inHouse: "today",
  },
  {
    id: "cosmetic",
    label: "cosmetic / minor",
    patterns: [/\bpaint(ing)?\b|\bcat\b.*(dinding|tembok)|scratch|lecet|chip(ped)?|cosmetic|loose (handle|knob)|wobbl|goyang|squeak|berdecit|garden|taman|trim|prune|pangkas|weeds|rumput|touch[- ]?up/],
    base: "whenever",
    inHouse: "whenever",
  },
];

const CATEGORY_DEFAULT: Record<string, { base: TriageLevel; inHouse: TriageLevel }> = {
  electrical: { base: "today", inHouse: "today" },
  plumbing: { base: "this_week", inHouse: "today" },
  ac: { base: "this_week", inHouse: "today" },
  pool: { base: "this_week", inHouse: "today" },
  internet: { base: "this_week", inHouse: "today" },
  appliance: { base: "this_week", inHouse: "today" },
  structural: { base: "this_week", inHouse: "this_week" },
  pest: { base: "this_week", inHouse: "today" },
  furniture: { base: "whenever", inHouse: "this_week" },
  landscaping: { base: "whenever", inHouse: "whenever" },
  other: { base: "this_week", inHouse: "this_week" },
};

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ");
}

export function suggestTriage(input: TriageInput): TriageSuggestion {
  const text = normalize(`${input.title ?? ""} . ${input.description ?? ""}`);
  const matched: { rule: Rule; level: TriageLevel }[] = [];
  for (const rule of RULES) {
    if (rule.patterns.some((p) => p.test(text))) {
      matched.push({ rule, level: input.guestInHouse ? rule.inHouse : rule.base });
    }
  }
  const cat = CATEGORY_DEFAULT[input.category] ?? CATEGORY_DEFAULT.other;
  const catLevel = input.guestInHouse ? cat.inHouse : cat.base;

  // Cosmetic only downgrades when nothing urgent matched.
  const urgent = matched.filter((m) => m.rule.id !== "cosmetic");
  let level: TriageLevel;
  let top: { rule: Rule; level: TriageLevel } | null = null;
  if (urgent.length > 0) {
    top = urgent.reduce((a, b) => (RANK[b.level] < RANK[a.level] ? b : a));
    level = top.level;
    // A category default never lowers an urgent keyword match.
    if (RANK[catLevel] < RANK[level]) level = catLevel;
  } else if (matched.length > 0) {
    top = matched[0];
    level = top.level;
  } else {
    level = catLevel;
  }

  const stay = input.guestInHouse ? "a guest is in the villa now" : "no guest in the villa now";
  const reason = top
    ? `${top.rule.label}; ${stay}`
    : `${input.category} issue, no urgent keywords; ${stay}`;
  return { level, reason, matched: matched.map((m) => m.rule.id) };
}

export interface TriageSortable {
  status: string;
  severity: string;
  reportedAt: string;
}

const CLOSED = new Set(["resolved", "closed", "cancelled"]);

/** Open tickets first, most urgent level, then least SLA time remaining. */
export function compareByUrgency(a: TriageSortable, b: TriageSortable, nowMs: number): number {
  const ac = CLOSED.has(a.status) ? 1 : 0;
  const bc = CLOSED.has(b.status) ? 1 : 0;
  if (ac !== bc) return ac - bc;
  const ar = RANK[PRIORITY_TO_TRIAGE[a.severity as TicketPriority] ?? "this_week"];
  const br = RANK[PRIORITY_TO_TRIAGE[b.severity as TicketPriority] ?? "this_week"];
  if (ar !== br) return ar - br;
  const rem = (t: TriageSortable) =>
    Date.parse(t.reportedAt) +
    (SLA_MS[t.severity as TicketPriority] ?? SLA_MS.p2) -
    nowMs;
  return rem(a) - rem(b);
}

// Mirrors SLA_TARGET_MS in ./sla (kept local so this module stays dependency-free).
const SLA_MS: Record<TicketPriority, number> = {
  p0: 2 * 3600_000,
  p1: 8 * 3600_000,
  p2: 48 * 3600_000,
  p3: 14 * 86_400_000,
};

export function formatSlaRemaining(remainingMs: number): string {
  const abs = Math.abs(remainingMs);
  const h = Math.floor(abs / 3600_000);
  const m = Math.floor((abs % 3600_000) / 60_000);
  const d = Math.floor(h / 24);
  const span = d >= 2 ? `${d}d` : h >= 1 ? `${h}h ${m}m` : `${m}m`;
  return remainingMs < 0 ? `${span} overdue` : `${span} left`;
}
