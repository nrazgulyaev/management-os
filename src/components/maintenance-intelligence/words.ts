import type { Tone } from "@/components/dashboard/work-page";
import type { VillaMaintenancePlanRow } from "@/features/maintenance-intelligence/services";

/** Words for villa service. Shared by the pages and the forms. */
export const KINDS: Record<string, string> = {
  ac: "AC",
  pool: "Pool",
  pest_control: "Pest control",
  garden: "Garden",
  pump: "Pumps",
  water_system: "Water",
  electrical: "Electricity",
  smart_lock: "Door locks",
  wifi: "Wi-Fi",
  roof: "Roof",
  drainage: "Drains",
  fire_safety: "Fire safety",
  general: "Other",
};
export const kindName = (category: string | null) => (category && KINDS[category]) || "Other";

type Rules = Pick<VillaMaintenancePlanRow, "canBeDoneWhileOccupied" | "guestDisruptionLevel" | "requiresVillaEmpty">;
/** The same rule the search for a free time uses. */
export const needsEmpty = (p: Rules) => p.requiresVillaEmpty || !p.canBeDoneWhileOccupied || ["medium", "high"].includes(p.guestDisruptionLevel);
export const guestsWord = (p: Rules) => (needsEmpty(p) ? "Only in an empty villa" : "Fine with guests inside");

export function lasts(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 && `${h} h`, m > 0 && `${m} min`].filter(Boolean).join(" ");
}

export const inDays = (left: number) =>
  left < 0 ? `${-left} ${left === -1 ? "day" : "days"} late` : left === 0 ? "Today" : left === 1 ? "Tomorrow" : `In ${left} days`;

/** Why a time was offered. The records keep it as short codes. */
export function whyTime(reason: string | null): string {
  const parts = (reason ?? "").split("; ").map((r) => {
    if (r === "villa free") return "nobody is in the villa";
    if (r.startsWith("during guest stay")) return "guests are inside, this work does not disturb them";
    if (r === "preferred weekday") return "a good weekday";
    const others = /^(\d+) other villa/.exec(r);
    if (others) return Number(others[1]) === 1 ? "one more villa has service that day" : `${others[1]} more villas have service that day`;
    return null;
  });
  const said = parts.filter(Boolean).join(", ");
  return said ? said[0]!.toUpperCase() + said.slice(1) : "No bookings in the way";
}

export const WARNINGS: Record<string, { label: string; tone: Tone; why: string }> = {
  arrival_not_ready: { label: "Guests come today", tone: "danger", why: "The villa is not marked as ready. Check the cleaning." },
  upcoming_guest_conflict: { label: "Work during a stay", tone: "danger", why: "Service is planned on days when a guest is booked. Move the work." },
  repeated_ticket: { label: "Breaks again and again", tone: "warn", why: "Several repairs are open at once. Look for one cause." },
  overdue_maintenance: { label: "Service is late", tone: "warn", why: "The day has passed and nobody has a task for it." },
};
