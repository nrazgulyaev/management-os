import type { Tone } from "@/components/dashboard/work-page";

/** In which state a villa is, in the order of work. */
export const READY: Record<string, { label: string; tone: Tone }> = {
  ready: { label: "Ready for guests", tone: "ok" },
  occupied: { label: "Guests are in", tone: "ok" },
  inspection: { label: "Being checked", tone: "warn" },
  cleaning: { label: "Being cleaned", tone: "warn" },
  dirty: { label: "Needs cleaning", tone: "warn" },
  maintenance_block: { label: "Under repair", tone: "danger" },
  out_of_order: { label: "Closed", tone: "danger" },
  unknown: { label: "Nobody said", tone: "quiet" },
};
export const readyState = (s: string) => READY[s] ?? READY.unknown!;
