import type { Tone } from "@/components/dashboard/work-page";
import type { RadarEntry } from "@/lib/compliance/compliance-pure";

export const FROM: Record<RadarEntry["source"], string> = { register: "Written here", document: "From documents", permit: "From permits of the project", lease: "Land lease of the project", ownership: "Share of an owner", staff: "From the team" };

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

export function runsOut(e: Pick<RadarEntry, "days" | "status">): { label: string; tone: Tone } {
  if (e.days === null) return { label: "No date", tone: "quiet" };
  const late = e.days < 0;
  const label = late ? `Ran out ${days(-e.days)} ago` : e.days === 0 ? "Runs out today" : e.days <= 90 ? `${days(e.days)} left` : "In order";
  return { label, tone: late || e.days <= 7 ? "danger" : e.days <= 60 ? "warn" : "ok" };
}
