import type { Tone } from "@/components/dashboard/work-page";
import type { VillaPlan } from "@/features/operations/cleaning-plan";
import { stayDay } from "@/lib/stay-dates";

/** Bali clock, "14:00". */
export const hhmm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);

export function minutesWords(n: number): string {
  if (n < 60) return `${n}\u00a0min`;
  const h = Math.floor(n / 60);
  return n % 60 === 0 ? `${h}\u00a0h` : `${h}\u00a0h ${n % 60}\u00a0min`;
}

export interface StepWords {
  tone: Tone;
  /** A few words for a card. */
  short: string;
  /** What is going on. */
  title: string;
  /** What to do about it. */
  advice: string;
}

/** What stands between a villa and its next guest, in words, and what to do. */
export function stepWords(v: VillaPlan, name: (cleanerId: string | null) => string, instead: string[] = []): StepWords {
  const s = v.step;
  const guest = v.arriving && !v.arriving.here ? v.arriving : null;
  switch (s.kind) {
    case "ready":
      return { tone: "ok", short: "Villa ready", title: "Ready", advice: guest ? `Clean and free for ${guest.guest}.` : "Clean and free." };
    case "closed":
      return {
        tone: "danger",
        short: "Villa closed",
        title: "Closed for repairs",
        advice: guest
          ? instead.length > 0
            ? `Move ${guest.guest} to another villa. Free for the whole stay: ${instead.join(", ")}.`
            : `No other villa is free for the whole stay of ${guest.guest}. Ask when the repair ends, or call the guest.`
          : "No cleaning is planned until it opens again.",
      };
    case "guest_inside":
      return {
        tone: "danger",
        short: "Guest still inside",
        title: `${v.leaving?.guest ?? "The guest"} is still inside`,
        advice: `They were to leave at ${hhmm(s.since)}. Ask when they go and check them out here; the cleaning moves by itself.`,
      };
    case "not_planned":
      return { tone: "danger", short: "No cleaning planned", title: "Nobody is told to clean it", advice: v.leaving ? `The last guest leaves at ${hhmm(v.leaving.at)}. Plan the cleaning and a free cleaner gets it.` : "Plan the cleaning." };
    case "no_cleaners":
      return { tone: "danger", short: "No cleaner", title: "There is no cleaner to send", advice: "Add a person with the role Housekeeper, and the plan gives them this villa." };
    case "no_room":
      return {
        tone: "danger",
        short: "Nobody has room today",
        title: "The cleaners' day is full",
        advice: "No guest arrives here today, so it can be moved to another day. Or give it to somebody on top of their day.",
      };
    case "later":
      return { tone: "ok", short: `Cleaning on ${stayDay(s.day)}`, title: `Cleaning on ${stayDay(s.day)}`, advice: "It was moved: no guest needs the villa before then." };
    case "stuck":
      return { tone: "danger", short: "Cleaning stopped", title: "The cleaning has stopped", advice: "The cleaner marked a problem. Open the task to see what it is." };
    case "give":
      return {
        tone: s.late > 0 ? "danger" : "warn",
        short: `Cleaning at ${hhmm(s.start)}`,
        title: s.late > 0 ? `Can be ready at ${hhmm(s.end)}, ${minutesWords(s.late)} after the guest` : `Can be ready at ${hhmm(s.end)}`,
        advice: `${name(s.cleanerId)} is free first, from ${hhmm(s.start)}. Give out the task.`,
      };
    case "swap":
      return {
        tone: "danger",
        short: `Late, ready ${hhmm(s.planned)}`,
        title: `Ready only at ${hhmm(s.planned)}`,
        advice: `${name(s.cleanerId)} would finish at ${hhmm(s.end)}. Give the villa to them instead.`,
      };
    case "late":
      return {
        tone: "danger",
        short: `Late, ready ${hhmm(s.end)}`,
        title: `Ready at ${hhmm(s.end)}, ${minutesWords(s.late)} after the guest`,
        advice: s.leaves
          ? `The last guest leaves at ${hhmm(s.leaves)}, so nobody can start sooner. Tell ${guest?.guest ?? "the guest"} the new time.`
          : s.doing ? `Cleaning is under way and nobody is faster. Tell ${guest?.guest ?? "the guest"} the new time.` : `Nobody is free sooner. Put this villa first, or tell ${guest?.guest ?? "the guest"} the new time.`,
      };
    case "check":
      return { tone: "warn", short: "Cleaned, to check", title: "Cleaned, waiting for a check", advice: "Look at the photos and confirm that the villa is ready." };
    case "on_time":
      return s.doing
        ? { tone: "ok", short: `Being cleaned, ready ${hhmm(s.end)}`, title: `Being cleaned, ready at ${hhmm(s.end)}`, advice: `${name(s.cleanerId)} is in the villa.` }
        : { tone: "ok", short: `Cleaning ${hhmm(s.start)} to ${hhmm(s.end)}`, title: `Ready at ${hhmm(s.end)}`, advice: `${name(s.cleanerId)} cleans it from ${hhmm(s.start)}.` };
  }
}
