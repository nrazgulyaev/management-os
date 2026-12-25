import type { Desk } from "./desk";
import type { DeskSectionId } from "@/features/workspace/role-home";

/** Today's figure for each list and what it is made of. Pure. */

export interface DayCard {
  id: DeskSectionId;
  label: string;
  total: number;
  failed: boolean;
  parts: { text: string; n: number; tone: "danger" | "warn" | "ok" }[];
}

const LONG_WAIT_MS = 4 * 3_600_000;

export function dayCard(id: DeskSectionId, d: Desk): DayCard {
  const card = (label: string, total: number, failed: boolean, parts: DayCard["parts"]): DayCard => ({
    id, label, total, failed, parts: parts.filter((p) => p.n > 0),
  });
  const of = <T,>(rows: readonly T[], test: (row: T) => boolean) => rows.filter(test).length;

  switch (id) {
    case "arrivals": {
      const r = d.arrivals.rows;
      return card("Arrivals", r.length, d.arrivals.failed, [
        { text: "villa not ready", n: of(r, (a) => a.notReady), tone: "danger" },
        { text: "to check in", n: of(r, (a) => !a.inHouse && !a.notReady), tone: "warn" },
        { text: "checked in", n: of(r, (a) => a.inHouse), tone: "ok" },
      ]);
    }
    case "departures": {
      const r = d.departures.rows;
      const out = (s: string) => s === "checked_out";
      return card("Departures", r.length, d.departures.failed, [
        { text: "should have left earlier", n: of(r, (x) => x.overdue && !out(x.bookingStatus)), tone: "danger" },
        { text: "to check out", n: of(r, (x) => !x.overdue && !out(x.bookingStatus)), tone: "warn" },
        { text: "checked out", n: of(r, (x) => out(x.bookingStatus)), tone: "ok" },
      ]);
    }
    case "cleaning": {
      const r = d.cleaning.rows;
      const arriving = of(r, (c) => c.arrivalToday) + d.cleaning.underArrivals;
      return card("To clean", r.length + d.cleaning.underArrivals, d.cleaning.failed, [
        { text: "before today's guests", n: arriving, tone: "danger" },
        { text: "after check-out or later", n: of(r, (c) => !c.arrivalToday), tone: "warn" },
      ]);
    }
    case "guests": {
      const r = d.guests.rows;
      const long = of(r, (g) => (g.slaAgeMs ?? 0) >= LONG_WAIT_MS);
      return card("Waiting for an answer", r.length, d.guests.failed, [
        { text: "over 4 hours", n: long, tone: "danger" },
        { text: "under 4 hours", n: r.length - long, tone: "warn" },
      ]);
    }
    case "channels": {
      const r = d.channels.rows;
      const urgent = of(r, (i) => i.severity === "critical");
      return card("Channel problems", r.length, d.channels.failed, [
        { text: "urgent", n: urgent, tone: "danger" },
        { text: "to look at", n: r.length - urgent, tone: "warn" },
      ]);
    }
    case "conflicts":
      return card("Double bookings", d.conflicts.platform.length + d.conflicts.calendar.length, d.conflicts.failed, [
        { text: "on booking platforms", n: d.conflicts.platform.length, tone: "danger" },
        { text: "in calendar links", n: d.conflicts.calendar.length, tone: "danger" },
      ]);
    case "payments":
      return card("Payments", d.payments.rows.length, d.payments.failed, [
        { text: "need a person", n: d.payments.rows.length, tone: "danger" },
      ]);
    case "unpaid": {
      const checkIn = d.unpaid.rows.map((i) => i.fingerprint.split("|")[1] ?? d.today);
      return card("Unpaid", checkIn.length, d.unpaid.failed, [
        { text: "already staying", n: of(checkIn, (c) => c < d.today), tone: "danger" },
        { text: "arriving today", n: of(checkIn, (c) => c === d.today), tone: "danger" },
        { text: "arriving later", n: of(checkIn, (c) => c > d.today), tone: "warn" },
      ]);
    }
  }
}
