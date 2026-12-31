/**
 * Days and hours a visitor can ask for on the demo form. A wish, not a
 * reserved slot: the team confirms it by email. Pure, all in Bali time.
 */
export const DEMO_SLOTS = ["10:00–12:00", "13:00–15:00", "15:00–17:00", "17:00–19:00"] as const;

const BALI_OFFSET_MS = 8 * 3_600_000;
const FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** The next `count` working days (weekends and New Year's Day out) after today in Bali, e.g. { value: "2027-01-04", label: "Mon 4 Jan" }. */
export function demoDays(now: Date, count = 6): { value: string; label: string }[] {
  const days: { value: string; label: string }[] = [];
  const day = new Date(now.getTime() + BALI_OFFSET_MS);
  while (days.length < count) {
    day.setUTCDate(day.getUTCDate() + 1);
    const weekday = day.getUTCDay();
    const newYear = day.getUTCMonth() === 0 && day.getUTCDate() === 1;
    if (weekday === 0 || weekday === 6 || newYear) continue;
    days.push({ value: day.toISOString().slice(0, 10), label: FORMAT.format(day).replace(",", "") });
  }
  return days;
}

/** One line for the request list, from the day and hours picked; undefined when neither is. */
export function preferredTimeText(day: unknown, slot: unknown): string | undefined {
  const hours = DEMO_SLOTS.find((s) => s === slot);
  let date: string | undefined;
  if (typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const parsed = new Date(`${day}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) date = `${FORMAT.format(parsed).replace(",", "")} ${parsed.getUTCFullYear()}`;
  }
  if (!date && !hours) return undefined;
  return [date ?? "Any day", hours ? `${hours} Bali time` : "any time"].join(", ");
}
