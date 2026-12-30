import type { Tone } from "@/components/dashboard/work-page";
import type { VillaStatus } from "@/components/ui/status-pill";

/** The villa's state in plain words, with the colour of its dot. */
export const VILLA_STATE: Record<VillaStatus, { label: string; tone: Tone }> = {
  available: { label: "Free", tone: "ok" },
  ready: { label: "Ready for guests", tone: "ok" },
  occupied: { label: "Guests inside", tone: "ok" },
  owner_stay: { label: "Owner inside", tone: "ok" },
  checkout_pending: { label: "Leaving today", tone: "warn" },
  cleaning: { label: "Being cleaned", tone: "warn" },
  inspection: { label: "Being checked", tone: "warn" },
  maintenance_blocked: { label: "Closed for repairs", tone: "danger" },
  out_of_service: { label: "Not for rent", tone: "danger" },
  archived: { label: "Archived", tone: "quiet" },
};

export const NOT_FOR_RENT = new Set<VillaStatus>(["maintenance_blocked", "out_of_service", "archived"]);

export const MODEL_WORDS: Record<string, string> = { individual: "One owner's income", pooled: "Shared income pool", hybrid: "Own and shared income" };

/** Words for what a project is at now. */
export const PROJECT_STATE: Record<string, { label: string; tone: Tone }> = {
  planning: { label: "Being planned", tone: "quiet" },
  under_construction: { label: "Being built", tone: "warn" },
  active: { label: "Open", tone: "ok" },
  managed: { label: "We manage it", tone: "ok" },
  archived: { label: "Archived", tone: "quiet" },
};
