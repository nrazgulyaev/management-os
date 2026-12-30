import type { ConfigurableAgentKey } from "./agent-config-keys";

/** What each assistant is called and does, in words a villa manager would use. */
export type AssistantGroup = "day" | "money" | "build";

export const ASSISTANT_GROUPS: { key: AssistantGroup; title: string; note: string }[] = [
  { key: "day", title: "Everyday work", note: "Arrivals, cleaning, guests, messages" },
  { key: "money", title: "Money and owners", note: "Reports, taxes, marketing" },
  { key: "build", title: "Construction projects", note: "Work inside Development OS" },
];

export const ASSISTANT_WORDS: Record<ConfigurableAgentKey, { name: string; does: string; group: AssistantGroup }> = {
  daily_digest: { name: "Daily summary", does: "Arrivals, departures, open repairs and anything unusual today", group: "day" },
  weekly_plan: { name: "Weekly plan", does: "Work planned for the week, expected income, busy days", group: "day" },
  front_office_copilot: { name: "Front desk helper", does: "What needs attention among arrivals, guests in the villas and requests", group: "day" },
  housekeeping_scheduler: { name: "Cleaning planner", does: "Who cleans which villa tomorrow, with driving time", group: "day" },
  concierge_handoff: { name: "Guest requests helper", does: "Which guest conversations need a person first", group: "day" },
  security_copilot: { name: "Night security brief", does: "What happened overnight: sign-ins, patrols, cameras", group: "day" },
  inbox: { name: "Reply drafts", does: "Drafts of replies to guests and owners, waiting for your yes", group: "day" },
  memory: { name: "Memory", does: "Facts about your villas that the other assistants use", group: "day" },
  executive_business: { name: "Business summary", does: "Income, projects and the main decision of the week", group: "money" },
  investor_copilot: { name: "Investor letters helper", does: "Explains calls, payouts and changes in value in plain words", group: "money" },
  tax_assistant: { name: "Tax helper", does: "Operations that matter for tax and filing dates coming up", group: "money" },
  marketing_assistant: { name: "Marketing helper", does: "Campaigns, where requests come from, channels that work poorly", group: "money" },
  qs_cost_analyst: { name: "Building cost analyst", does: "Where a construction project may go over budget", group: "build" },
  procurement_analyst: { name: "Supplier price analyst", does: "Compares quotes and warns when prices drift apart", group: "build" },
};

/** Work done by the system's own assistants, outside the list a company can switch. */
const OTHER_NAMES: Record<string, string> = {
  operations_copilot: "Day briefing",
  cleaning_notes: "Cleaning notes",
  cleaning_photo_check: "Cleaning photo check",
  concierge_commitments: "Promises to guests",
  statement_anomaly_detector: "Statement check",
  owner_concierge: "Owner messages helper",
};

/** The name people know, whatever key the work was saved under. */
export function assistantName(key: string): string {
  const k = key.replace(/-/g, "_");
  if (k in ASSISTANT_WORDS) return ASSISTANT_WORDS[k as ConfigurableAgentKey].name;
  if (OTHER_NAMES[k]) return OTHER_NAMES[k];
  const plain = k.replace(/_/g, " ");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}
