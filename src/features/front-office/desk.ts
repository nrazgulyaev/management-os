import "server-only";

import { safeQuery } from "@/lib/development/safe-query";
import { mapPoolAll } from "@/lib/db/map-pool";
import { baliDate } from "@/features/availability/villa-availability";
import { collectAttentionItems } from "@/features/attention/attention-signals";
import { rankItems } from "@/features/attention/attention-pure";
import { listChannelConflicts } from "@/features/channels/delivery-queries";
import { listBookingConflicts } from "@/features/integrations/calendar-sync/services";
import { listInbox } from "@/features/inbox/inbox-queries";
import type { InboxKind } from "@/features/inbox/inbox-pure";
import { getCleanerWorkloads } from "@/features/operations/turnover-queries";
import { getTurnoverPolicy } from "@/features/operations/turnover-policy";
import { collectTurnoverSlaFlags } from "@/features/operations/turnover-sla-queries";
import type { TurnoverSlaState } from "@/features/operations/turnover-sla-pure";
import { listArrivals, listDepartures } from "./services";
import { listVillaCleaning, type VillaCleaning } from "./readiness-services";
import { notReady } from "./desk-pure";
import { listGuestTips } from "./guest-tips";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";

/**
 * The manager's morning round on /dashboard. Composes the existing readers; a
 * reader that fails or times out marks its section `failed`, never empty.
 * The front-office and conflict readers take the company from the session,
 * which must be the same as `organizationId`.
 */

export interface DeskAccess {
  bookings: boolean;
  /** Check in / check out. */
  checkin: boolean;
  cleaning: boolean;
  assign: boolean;
  complete: boolean;
  /** See amounts owed. */
  money: boolean;
  channels: boolean;
  /** Online payments that wait for a person. */
  payments: boolean;
  inbox: InboxKind[];
}

const LATE_WORDS: Record<TurnoverSlaState, string> = {
  past_checkin: "arrival time has passed",
  not_started: "should have started by now",
  inspection_pending: "inspection is due",
  failed_inspection: "failed inspection, clean again",
  at_risk: "running late",
  stale_unfinished: "left unfinished",
};

export async function loadDesk(organizationId: string, access: DeskAccess, now = new Date()) {
  const q = <T>(label: string, run: () => Promise<T>) => () => safeQuery<T | null>(`desk.${label}`, run(), null, 8000);
  const none = async () => null;
  const [arrivals, departures, cleaning, inbox, signals, conflicts, calendarConflicts, staff, flags, policy] = await mapPoolAll(
    [
      access.bookings ? q("arrivals", () => listArrivals(now, { includeCheckedIn: true })) : none,
      access.bookings ? q("departures", () => listDepartures(now, { desk: true })) : none,
      q("cleaning", () => listVillaCleaning(now)),
      q("inbox", () => listInbox(organizationId, access.inbox.filter((k) => k !== "owner"), now)),
      q("signals", () => collectAttentionItems(organizationId, { only: ["booking_unpaid", "channel_alert", ...(access.payments ? ["payment_needs_person" as const] : [])], now })),
      access.channels ? q("conflicts", () => listChannelConflicts()) : none,
      access.channels ? q("calendarConflicts", () => listBookingConflicts({ status: "open" })) : none,
      access.assign ? q("staff", () => getCleanerWorkloads(organizationId)) : none,
      q("flags", () => collectTurnoverSlaFlags(organizationId, now)),
      q("policy", () => getTurnoverPolicy(organizationId)),
    ] as const,
    3,
  );

  const coming = (arrivals ?? []).filter((a) => a.bookingStatus !== "checked_in").map((a) => a.bookingId);
  const villaIds = [...new Set([...(arrivals ?? []), ...(departures ?? []), ...(cleaning ?? [])].map((r) => r.villaId))];
  const [tipRows, photoRows] = await Promise.all([
    q("guestTips", () => listGuestTips(organizationId, coming))(),
    q("photos", () => getVillaHeroUrls(villaIds))(),
  ]);
  const tips = tipRows ?? {};

  const cleaningByVilla = new Map((cleaning ?? []).map((c) => [c.villaId, c]));
  const today = baliDate(now);
  const lateNote = new Map((flags ?? []).filter((f) => f.turnoverDate === today).map((f) => [f.villaId, LATE_WORDS[f.state]]));

  const arrivalRows = (arrivals ?? [])
    .map((a) => {
      const c: VillaCleaning | null = cleaningByVilla.get(a.villaId) ?? null;
      const inHouse = a.bookingStatus === "checked_in";
      return { ...a, tip: tips[a.bookingId], cleaning: c, late: lateNote.get(a.villaId) ?? null, inHouse, notReady: !inHouse && c !== null && notReady(c.state) };
    })
    .sort((a, b) => Number(b.notReady) - Number(a.notReady) || Number(a.inHouse) - Number(b.inHouse) || (a.villaCode ?? "").localeCompare(b.villaCode ?? ""));

  const departureOrder = (d: { bookingStatus: string; checkOutDate: string }) =>
    d.bookingStatus === "checked_out" ? 3 : d.checkOutDate < today ? 0 : d.bookingStatus === "checked_in" ? 1 : 2;
  const departureRows = (departures ?? [])
    .map((d) => ({ ...d, overdue: d.checkOutDate < today }))
    .sort((a, b) => departureOrder(a) - departureOrder(b) || (a.villaCode ?? "").localeCompare(b.villaCode ?? ""));

  // Villas already listed as "not ready" under arrivals carry their buttons there.
  const underArrivals = new Set(arrivalRows.filter((a) => a.notReady).map((a) => a.villaId));
  const toClean = (cleaning ?? []).filter((c) => (c.state === "blocked" ? c.arrivalToday || c.departureToday : notReady(c.state)));
  const cleaningRows = toClean
    .filter((c) => !underArrivals.has(c.villaId))
    .map((c) => ({ ...c, late: lateNote.get(c.villaId) ?? null }))
    .sort((a, b) => Number(b.arrivalToday) - Number(a.arrivalToday) || Number(b.departureToday) - Number(a.departureToday) || a.villaCode.localeCompare(b.villaCode));

  const waiting = (inbox?.items ?? [])
    .filter((i) => i.status === "open" && i.slaAgeMs !== null)
    .sort((a, b) => b.slaAgeMs! - a.slaAgeMs!);

  const items = rankItems(signals?.items ?? []);
  const signalFailed = (kind: string) => signals === null || signals.failedSources.includes(kind) || signals.failedSources.includes("database");

  return {
    today,
    /** Villa id to its main photo. A villa without one is absent. */
    photos: photoRows ?? {},
    checkinTime: policy?.checkinTime ?? null,
    staff: staff ?? [],
    staffFailed: access.assign && staff === null,
    arrivals: { rows: arrivalRows, failed: access.bookings && arrivals === null, cleaningFailed: cleaning === null },
    departures: { rows: departureRows, failed: access.bookings && departures === null },
    cleaning: { rows: cleaningRows, failed: cleaning === null, underArrivals: toClean.length - cleaningRows.length },
    guests: { rows: waiting, failed: inbox === null },
    channels: {
      // A double booking has its own section.
      rows: items.filter((i) => i.kind === "channel_alert" && !i.fingerprint.startsWith("double_booking|")),
      failed: signalFailed("channel_alert"),
    },
    conflicts: {
      platform: conflicts ?? [],
      calendar: (calendarConflicts ?? []).filter((c) => c.resolvedAt === null),
      failed: access.channels && (conflicts === null || calendarConflicts === null),
    },
    payments: {
      rows: items.filter((i) => i.kind === "payment_needs_person"),
      failed: access.payments && signalFailed("payment_needs_person"),
    },
    unpaid: {
      rows: items.filter((i) => i.kind === "booking_unpaid").sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
      failed: signalFailed("booking_unpaid"),
    },
  };
}

export type Desk = Awaited<ReturnType<typeof loadDesk>>;
