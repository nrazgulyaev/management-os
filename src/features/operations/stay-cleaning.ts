import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { recordAuditEvent } from "@/features/audit/services";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { applyCleaningPlan, lockStayCleanings, NOT_BEFORE_GUESTS_WAKE, type StayRef } from "./cleaning-plan";
import { loadWorkNorms } from "./work-norms";
import { bySize, clockOf, minutesOf, stayCleaningDue, workMinutes } from "./workday-pure";

/** What somebody who lives in the villa sees about their next cleanings, and what they may choose. */

export interface StayCleaningDay {
  day: string;
  state: "planned" | "skipped" | "doing" | "done";
  /** The hour they chose, HH:MM; null = any time. */
  from: string | null;
  /** When the cleaner comes, once it is given to somebody. */
  start: string | null;
  end: string | null;
  /** Hours they may still choose; empty = nothing can be changed. */
  hours: string[];
}

/** The caller has already proved that the stay belongs to the person who asks. */
export interface Stay {
  ref: StayRef;
  organizationId: string;
  villaId: string;
  checkIn: string;
  checkOut: string;
}

/** How many cleanings ahead are shown. */
const SHOWN = 2;
const hhmm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);
const ofStay = (ref: StayRef) => ("bookingId" in ref ? sql`c.booking_id = ${ref.bookingId}::uuid` : sql`c.owner_stay_id = ${ref.ownerStayId}::uuid`);

export async function loadStayCleanings(stay: Stay, now = new Date()): Promise<StayCleaningDay[]> {
  const db = getDb();
  if (!db) return [];
  const today = baliDate(now);
  // Before the arrival day there is nothing to choose yet.
  if (today < stay.checkIn || today >= stay.checkOut) return [];
  const norms = await loadWorkNorms(db, stay.organizationId);
  const every = "bookingId" in stay.ref ? norms.stayEveryDays : norms.ownerStayEveryDays;
  if (every === null || workMinutes(norms) === 0) return [];
  const days: string[] = [];
  for (let d = today; d < stay.checkOut && days.length <= SHOWN; d = addDaysIso(d, 1)) if (stayCleaningDue(every, stay.checkIn, stay.checkOut, d)) days.push(d);
  if (days.length === 0) return [];
  const [rows, size] = await Promise.all([
    db.execute(sql`
      SELECT c.day::text, c.skipped, to_char(c.from_time, 'HH24:MI') AS from_time, o.status, o.assigned_to IS NOT NULL AS given, o.due_at, o.estimated_minutes AS minutes, o.scheduled_for::text AS on_day,
             EXISTS (SELECT 1 FROM cleaning_progress g WHERE g.task_id = o.id AND g.user_id = o.assigned_to AND g.on_way_at IS NOT NULL) AS on_way
        FROM stay_cleanings c LEFT JOIN operation_tasks o ON o.id = c.task_id
       WHERE c.organization_id = ${stay.organizationId}::uuid AND ${ofStay(stay.ref)} AND c.day >= ${today}::date`),
    db.execute(sql`SELECT bedrooms FROM villas WHERE id = ${stay.villaId}::uuid`),
  ]);
  const byDay = new Map(rowsOf<{ day: string; skipped: boolean; from_time: string | null; status: string | null; given: boolean; due_at: string | null; minutes: number | null; on_day: string | null; on_way: boolean }>(rows).map((r) => [r.day, r]));
  const length = bySize(norms.stayMinutes, rowsOf<{ bedrooms: number }>(size)[0]?.bedrooms ?? 0);
  const last = minutesOf(norms.closes) - length;
  const nowClock = minutesOf(hhmm(now));

  return days
    .flatMap((day): StayCleaningDay[] => {
      const r = byDay.get(day);
      const status = r?.status ?? null;
      // The team called this one off, or moved it to another day.
      if (status === "cancelled" || (r?.on_day && r.on_day !== day)) return [];
      const state = r?.skipped ? "skipped" : status === "in_progress" || r?.on_way ? "doing" : status && ["completed", "approved", "needs_review"].includes(status) ? "done" : "planned";
      const hours: string[] = [];
      const first = Math.max(minutesOf(norms.opens), minutesOf(NOT_BEFORE_GUESTS_WAKE));
      for (let m = first; m <= last; m += 60) if (day > today || m > nowClock) hours.push(clockOf(m));
      const end = r?.given && r.due_at && r.minutes ? new Date(r.due_at) : null;
      // Too late for today, and nobody was told to come.
      if (day === today && state === "planned" && !end && hours.length === 0) return [];
      return [
        {
          day,
          state,
          from: r?.from_time ?? null,
          start: end && !r!.skipped ? hhmm(new Date(end.getTime() - r!.minutes! * 60_000)) : null,
          end: end && !r!.skipped ? hhmm(end) : null,
          hours: state === "planned" || state === "skipped" ? hours : [],
        },
      ];
    })
    .slice(0, SHOWN);
}

/** "skip", "any", or an hour HH:MM. */
export type StayCleaningChoice = string;

export async function chooseStayCleaning(stay: Stay, day: string, choice: StayCleaningChoice, actorUserId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = getDb();
  if (!db) return { ok: false, error: "This does not work right now. Please write to us." };
  const late = { ok: false as const, error: "This cleaning can no longer be changed. Please write to us." };
  const offer = (await loadStayCleanings(stay)).find((d) => d.day === day);
  if (!offer || (offer.state !== "planned" && offer.state !== "skipped")) return late;
  const skip = choice === "skip";
  const from = skip || choice === "any" ? null : choice;
  if (!skip && offer.hours.length === 0) return late;
  if (from !== null && !offer.hours.includes(from)) return { ok: false, error: "Choose one of the hours." };

  const [booking, owner] = "bookingId" in stay.ref ? [stay.ref.bookingId, null] : [null, stay.ref.ownerStayId];
  const target = booking ? sql`(booking_id, day) WHERE booking_id IS NOT NULL` : sql`(owner_stay_id, day) WHERE owner_stay_id IS NOT NULL`;
  const done = await db.transaction(async (tx) => {
    await lockStayCleanings(tx, stay.organizationId);
    if (skip) {
      // The cleaner may have set off a moment ago.
      const [busy] = rowsOf(
        await tx.execute(sql`
          SELECT 1 FROM stay_cleanings c JOIN operation_tasks o ON o.id = c.task_id
           WHERE ${ofStay(stay.ref)} AND c.day = ${day}::date AND o.status NOT IN ('open', 'scheduled', 'cancelled')`),
      );
      if (busy) return false;
      await tx.execute(sql`
        UPDATE operation_tasks o SET status = 'cancelled', cancelled_at = now(), updated_at = now()
          FROM stay_cleanings c WHERE c.task_id = o.id AND ${ofStay(stay.ref)} AND c.day = ${day}::date AND o.organization_id = ${stay.organizationId}::uuid AND o.status IN ('open', 'scheduled')`);
    }
    await tx.execute(sql`
      INSERT INTO stay_cleanings (organization_id, villa_id, booking_id, owner_stay_id, day, skipped, from_time, chosen_at)
      VALUES (${stay.organizationId}::uuid, ${stay.villaId}::uuid, ${booking}::uuid, ${owner}::uuid, ${day}::date, ${skip}, ${from}::time, now())
      ON CONFLICT ${target} DO UPDATE SET skipped = excluded.skipped, from_time = excluded.from_time, chosen_at = now(),
             task_id = CASE WHEN excluded.skipped THEN NULL ELSE stay_cleanings.task_id END`);
    return true;
  });
  if (!done) return late;
  await recordAuditEvent({
    organizationId: stay.organizationId,
    actorUserId,
    action: "stay_cleaning.choose",
    entityType: booking ? "booking" : "owner_stay_request",
    entityId: booking ?? owner,
    after: { day, choice },
  });
  // Today and tomorrow are given out already; a later day is planned when its turn comes.
  if (day <= addDaysIso(baliDate(), 1)) {
    try {
      await applyCleaningPlan(stay.organizationId, day);
    } catch (e) {
      console.warn("[stay-cleaning] plan refresh failed", e);
    }
  }
  return { ok: true };
}
