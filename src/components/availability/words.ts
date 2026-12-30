import type { Tone } from "@/components/dashboard/work-page";

/** Why the days of a villa are taken. `kind` picks the colour on the board. */
export const TAKEN: Record<string, { label: string; kind: "guest" | "owner" | "work" | "closed"; tone: Tone }> = {
  guest_booking: { label: "Guest", kind: "guest", tone: "ok" },
  channel_hold: { label: "Held on a platform", kind: "guest", tone: "warn" },
  owner_stay: { label: "The owner stays", kind: "owner", tone: "ok" },
  internal_hold: { label: "Kept by us", kind: "owner", tone: "warn" },
  maintenance_block: { label: "Repairs", kind: "work", tone: "warn" },
  deep_cleaning: { label: "Big cleaning", kind: "work", tone: "warn" },
  inspection: { label: "Check of the villa", kind: "work", tone: "warn" },
  out_of_order: { label: "Out of order", kind: "closed", tone: "danger" },
};
export const taken = (type: string) => TAKEN[type] ?? { label: "Taken", kind: "owner" as const, tone: "quiet" as const };

export const NOW: Record<string, { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "ok" },
  occupied: { label: "Guests inside", tone: "ok" },
  cleaning: { label: "Being cleaned", tone: "warn" },
  inspection: { label: "Being checked", tone: "warn" },
  dirty: { label: "Not cleaned", tone: "danger" },
  out_of_order: { label: "Out of order", tone: "danger" },
  maintenance_block: { label: "Closed for repairs", tone: "danger" },
};
