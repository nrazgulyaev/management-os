import "server-only";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, rowsOf, type DB } from "@/lib/db/client";
import { operationTasks } from "@/lib/db/schema/operations";
import { freeVillaIds } from "@/features/availability/occupancy";
import { recordAuditEvent } from "@/features/audit/services";
import { baliInstant } from "@/features/guest-journey/rules-pure";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { queueNotification } from "@/features/notifications/services";
import { baliDate } from "@/lib/stay-dates";
import { attachCheckoutChecklist } from "./cleaning-checklist";
import { buildOpsCodeRandom, TASK_CODE_PREFIX } from "./codes";
import { getTurnoverPolicy } from "./turnover-policy";
import { loadDaysOff, loadWorkNorms } from "./work-norms";
import { bySize, DEFAULT_NORMS, isOff, stayCleaningDue, wayBetween, workMinutes, type WorkNorms } from "./workday-pure";
import { nextStep, planCleaning, usualMinutes, type Cleaner, type CleaningTask, type DayClock, type NextStep, type Slot, type VillaDay } from "./cleaning-plan-pure";

/** A villa with a guest inside is not cleaned before this hour. */
export const NOT_BEFORE_GUESTS_WAKE = "09:00";
/** A planned time that moved less than this is left alone. */
const SAME_TIME_MS = 5 * 60_000;

export interface VillaPlan extends VillaDay {
  step: NextStep;
  guests: number;
  /** The guest who stays on is due a cleaning this day and nobody has made it yet. */
  stayCleaning: DueCleaning | null;
  /** The hour the guest or the owner chose for this day, HH:MM. */
  chosenFrom: string | null;
}

/** Whose stay a cleaning is for: a guest's booking or an owner's own stay. */
export type StayRef = { bookingId: string } | { ownerStayId: string };
export type DueCleaning = StayRef & { afterStay: boolean };

/** A cleaning made for somebody who stays on, not for a check-out. */
export const STAY_CLEANING = "Mid-stay clean";
/** An owner has left: the booking rules know nothing about it. */
const AFTER_OWNER = "Checkout cleaning";

export interface CleaningPlan {
  day: string;
  clock: DayClock;
  villas: VillaPlan[];
  slots: Slot[];
  tasks: PlanTask[];
  /** Cleanings already finished that day. */
  finished: Finished[];
  /** Everybody with a line in the plan. */
  cleaners: Cleaner[];
  /** Those the plan gives villas to. */
  roster: Cleaner[];
  /** Minutes a cleaning of each villa takes by the norm. */
  norm: Map<string, { checkout: number; stay: number }>;
  /** The villas as the planner saw them, to ask it "what if". */
  input: VillaDay[];
}

export interface Finished {
  taskId: string;
  villaId: string;
  cleanerId: string | null;
  start: Date;
  end: Date;
}

export interface PlanTask extends CleaningTask {
  source: string;
  status: string;
  /** Finish time written on the task. */
  dueAt: Date | null;
  ownMinutes: number | null;
  hasChecklist: boolean;
  bookingId: string | null;
  /** Made by the plan for somebody who stays, or after an owner. */
  forStay: boolean;
}

const at = (v: string | Date | null) => (v ? new Date(v) : null);
const STATE: Record<string, CleaningTask["state"]> = { in_progress: "doing", needs_review: "check", blocked: "blocked" };

const guestName = (name: string | null) => {
  const [first, ...rest] = (name ?? "").trim().split(/\s+/);
  return first ? [first, rest.length > 0 ? `${rest[rest.length - 1][0]}.` : ""].filter(Boolean).join(" ") : "Guest";
};

/** The plan as it stands now. Reads only. */
export async function loadCleaningPlan(organizationId: string, day = baliDate(), now = new Date()): Promise<CleaningPlan> {
  const db = getDb();
  const [policy, norms, daysOff] = db
    ? await Promise.all([getTurnoverPolicy(organizationId), loadWorkNorms(db, organizationId), loadDaysOff(db, organizationId)])
    : [await getTurnoverPolicy(organizationId), DEFAULT_NORMS, new Map()];
  const clock: DayClock = {
    now,
    opens: baliInstant(day, norms.opens),
    closes: baliInstant(day, norms.closes),
    rules: { minutes: workMinutes(norms), visits: norms.cleaningsPerDay, way: wayBetween(norms) },
  };
  if (!db) return { day, clock, villas: [], slots: [], tasks: [], finished: [], cleaners: [], roster: [], norm: new Map(), input: [] };

  // The guest's own time beats the villa's house rules, which beat the company's.
  const villaRows = rowsOf<{
    villa_id: string; villa_code: string; bedrooms: number; place: string; cleaned_on: string | null; stay_id: string | null; stay_in: string | null; stay_out: string | null; stay_made: boolean; stay_owner: boolean; own_out_id: string | null; chosen_from: string | null; closed: boolean; cleaned: boolean; staying: boolean;
    out_id: string | null; out_status: string | null; out_day: string | null; out_guest: string | null; out_at: string | null; out_clock: string | null;
    in_id: string | null; in_status: string | null; in_guest: string | null; in_guests: number | null; in_at: string | null; in_clock: string | null;
  }>(
    await db.execute(sql`
      SELECT v.id::text AS villa_id, v.unit_code AS villa_code, v.bedrooms, v.project_id::text AS place,
             (SELECT min(d.scheduled_for)::text FROM operation_tasks d WHERE d.villa_id = v.id AND d.organization_id = ${organizationId} AND d.category = 'housekeeping'
                AND d.booking_id = o.id AND d.scheduled_for > ${day}::date AND d.status IN ('open', 'scheduled')) AS cleaned_on,
             st.id::text AS stay_id, st.check_in::text AS stay_in, st.check_out::text AS stay_out, coalesce(st.owner, false) AS stay_owner,
             ow.id::text AS own_out_id, to_char(sc.from_time, 'HH24:MI') AS chosen_from,
             -- Not wanted, or made already: a cancelled or moved one does not come back.
             (coalesce(sc.skipped OR sc.task_id IS NOT NULL, false)
               OR EXISTS (SELECT 1 FROM operation_tasks d WHERE d.villa_id = v.id AND d.organization_id = ${organizationId} AND d.category = 'housekeeping'
                    AND d.scheduled_for = ${day}::date AND d.status <> 'cancelled')) AS stay_made,
             EXISTS (SELECT 1 FROM villa_readiness_states r WHERE r.villa_id = v.id AND r.effective_to IS NULL
                      AND r.readiness_status IN ('out_of_order', 'maintenance_block')) AS closed,
             (EXISTS (SELECT 1 FROM turnovers t WHERE t.villa_id = v.id AND t.turnover_date = ${day}::date AND t.status = 'done')
               OR EXISTS (SELECT 1 FROM operation_tasks d WHERE d.villa_id = v.id AND d.organization_id = ${organizationId}
                    AND d.category = 'housekeeping' AND d.status IN ('completed', 'approved') AND d.scheduled_for = ${day}::date)) AS cleaned,
             st.id IS NOT NULL AS staying,
             o.id::text AS out_id, o.status AS out_status, o.check_out::text AS out_day, og.full_name AS out_guest,
             coalesce(
               (SELECT e.event_at FROM booking_stay_events e WHERE e.booking_id = o.id AND e.organization_id = ${organizationId}
                 AND e.event_type = 'expected_checkout_updated' ORDER BY e.created_at DESC LIMIT 1),
               (SELECT q.requested_time FROM checkin_checkout_requests q WHERE q.booking_id = o.id AND q.organization_id = ${organizationId}
                 AND q.request_type = 'late_checkout' AND q.status = 'approved' ORDER BY q.created_at DESC LIMIT 1)) AS out_at,
             l.check_out_until::text AS out_clock,
             i.id::text AS in_id, i.status AS in_status, ig.full_name AS in_guest, (coalesce(i.adults, 0) + coalesce(i.children, 0))::int AS in_guests,
             coalesce(
               (SELECT e.event_at FROM booking_stay_events e WHERE e.booking_id = i.id AND e.organization_id = ${organizationId}
                 AND e.event_type = 'expected_arrival_updated' ORDER BY e.created_at DESC LIMIT 1),
               (SELECT q.requested_time FROM checkin_checkout_requests q WHERE q.booking_id = i.id AND q.organization_id = ${organizationId}
                 AND q.request_type = 'early_checkin' AND q.status = 'approved' ORDER BY q.created_at DESC LIMIT 1)) AS in_at,
             l.check_in_from::text AS in_clock
        FROM villas v
        JOIN projects p ON p.id = v.project_id AND p.organization_id = ${organizationId}
        LEFT JOIN villa_listing_profiles l ON l.villa_id = v.id AND l.organization_id = ${organizationId}
        LEFT JOIN LATERAL (
          SELECT s.id, s.check_in, s.check_out, false AS owner FROM bookings s WHERE s.villa_id = v.id AND s.organization_id = ${organizationId}
             AND s.status IN ('confirmed', 'checked_in') AND s.check_in < ${day}::date AND s.check_out > ${day}::date
          UNION ALL
          SELECT s.id, s.requested_start, s.requested_end, true FROM owner_stay_requests s WHERE s.villa_id = v.id AND s.organization_id = ${organizationId}
             AND s.status IN ('approved', 'completed') AND s.requested_start < ${day}::date AND s.requested_end > ${day}::date
           ORDER BY owner, check_in LIMIT 1) st ON true
        LEFT JOIN LATERAL (
          SELECT s.id FROM owner_stay_requests s WHERE s.villa_id = v.id AND s.organization_id = ${organizationId}
             AND s.status IN ('approved', 'completed') AND s.requested_end = ${day}::date LIMIT 1) ow ON true
        LEFT JOIN LATERAL (
          SELECT c.skipped, c.from_time, c.task_id FROM stay_cleanings c
           WHERE c.organization_id = ${organizationId} AND c.day = ${day}::date AND (c.booking_id = st.id OR c.owner_stay_id = coalesce(st.id, ow.id)) LIMIT 1) sc ON true
        LEFT JOIN LATERAL (
          SELECT * FROM bookings b WHERE b.villa_id = v.id AND b.organization_id = ${organizationId}
             AND ((b.check_out = ${day}::date AND b.status IN ('confirmed', 'checked_in', 'checked_out'))
               OR (b.check_out < ${day}::date AND b.status = 'checked_in')
               -- Left some days ago and nobody has written down a cleaning since.
               OR (b.check_out BETWEEN ${day}::date - 7 AND ${day}::date - 1 AND b.status = 'checked_out'
                   AND NOT EXISTS (SELECT 1 FROM turnovers t WHERE t.villa_id = v.id AND t.turnover_date >= b.check_out AND t.status = 'done')
                   AND NOT EXISTS (SELECT 1 FROM operation_tasks d WHERE d.villa_id = v.id AND d.organization_id = ${organizationId}
                         AND d.category = 'housekeeping' AND d.status IN ('completed', 'approved') AND d.scheduled_for >= b.check_out)
                   AND NOT EXISTS (SELECT 1 FROM villa_readiness_states r WHERE r.villa_id = v.id AND r.effective_to IS NULL
                         AND r.readiness_status = 'ready' AND r.effective_from::date >= b.check_out)
                   AND NOT EXISTS (SELECT 1 FROM bookings n WHERE n.villa_id = v.id AND n.id <> b.id AND n.check_in >= b.check_out
                         AND n.check_in < ${day}::date AND n.status IN ('checked_in', 'checked_out'))))
           ORDER BY (b.status = 'checked_in') DESC, b.check_out DESC LIMIT 1) o ON true
        LEFT JOIN guests og ON og.id = o.guest_id
        LEFT JOIN LATERAL (
          SELECT * FROM bookings b WHERE b.villa_id = v.id AND b.organization_id = ${organizationId}
             AND b.check_in = ${day}::date AND b.status IN ('confirmed', 'tentative', 'checked_in')
           ORDER BY (b.status = 'tentative'), b.created_at LIMIT 1) i ON true
        LEFT JOIN guests ig ON ig.id = i.guest_id
       WHERE v.status <> 'archived'
       ORDER BY v.unit_code`),
  );

  const villas = villaRows.map((r): Omit<VillaPlan, "step"> => {
    const ownerLeaves = r.own_out_id && !r.out_id ? baliInstant(day, policy.checkoutTime.slice(0, 5)) : null;
    const leavesAt = r.out_id ? sameDay(at(r.out_at), r.out_day!) ?? baliInstant(r.out_day!, (r.out_clock ?? policy.checkoutTime).slice(0, 5)) : null;
    const arrivesAt = r.in_id ? sameDay(at(r.in_at), day) ?? baliInstant(day, (r.in_clock ?? policy.checkinTime).slice(0, 5)) : null;
    return {
      villaId: r.villa_id,
      villaCode: r.villa_code,
      bedrooms: r.bedrooms,
      place: r.place,
      cleanedOn: r.cleaned_on,
      stayCleaning: r.stay_made || r.closed ? null : dueCleaning(r, norms, day),
      chosenFrom: r.chosen_from,
      closed: r.closed,
      cleaned: r.cleaned,
      staying: r.staying,
      leaving: r.out_id
        ? { bookingId: r.out_id, guest: guestName(r.out_guest), at: leavesAt!, state: r.out_status === "checked_out" ? "left" : r.out_status === "checked_in" ? "inside" : "expected" }
        : ownerLeaves
          ? { bookingId: "", guest: "The owner", at: ownerLeaves, state: now >= ownerLeaves ? "left" : "expected" }
          : null,
      arriving: r.in_id ? { bookingId: r.in_id, guest: guestName(r.in_guest), at: arrivesAt!, here: r.in_status === "checked_in" } : null,
      guests: r.in_guests ?? 0,
    };
  });

  const [taskRows, cleanerRows] = await Promise.all([
    db.execute(sql`
      SELECT o.id::text, o.villa_id::text, o.title, o.status, o.source, o.assigned_to::text, o.started_at, coalesce(o.completed_at, o.approved_at) AS ended_at, o.due_at, o.estimated_minutes, o.booking_id::text, o.priority,
             u.full_name AS assignee, EXISTS (SELECT 1 FROM task_checklists c WHERE c.task_id = o.id) AS has_checklist,
             EXISTS (SELECT 1 FROM stay_cleanings c WHERE c.task_id = o.id) AS for_stay,
             ARRAY(SELECT round(extract(epoch FROM coalesce(x.completed_at, x.approved_at) - x.started_at) / 60)::int FROM operation_tasks x
                    WHERE x.villa_id = o.villa_id AND x.organization_id = ${organizationId} AND x.category = 'housekeeping' AND x.source = 'booking'
                      AND x.status IN ('completed', 'approved') AND x.started_at IS NOT NULL AND coalesce(x.completed_at, x.approved_at) IS NOT NULL
                    ORDER BY x.started_at DESC LIMIT 5) AS measured
        FROM operation_tasks o
        LEFT JOIN bookings b ON b.id = o.booking_id
        LEFT JOIN app_users u ON u.id = o.assigned_to AND u.organization_id = ${organizationId}
       WHERE o.organization_id = ${organizationId} AND o.category = 'housekeeping' AND o.villa_id IS NOT NULL
         AND o.status <> 'cancelled'
         AND coalesce(b.status, '') NOT IN ('cancelled', 'no_show')
         AND (o.scheduled_for = ${day}::date
              OR (o.status NOT IN ('completed', 'approved') AND (${day === baliDate(now)} AND o.scheduled_for BETWEEN ${day}::date - 7 AND ${day}::date - 1)))
       ORDER BY o.created_at, o.id`),
    db.execute(sql`
      SELECT u.id::text, u.full_name AS name, bool_or(r.key = 'housekeeper') AS cleans
        FROM app_users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE u.organization_id = ${organizationId} AND u.status = 'active' AND r.key IN ('housekeeper', 'housekeeping_supervisor')
       GROUP BY u.id ORDER BY u.full_name, u.id`),
  ]);
  const all = rowsOf<{
    id: string; villa_id: string; title: string; status: string; source: string; assigned_to: string | null; assignee: string | null;
    started_at: string | null; ended_at: string | null; due_at: string | null; estimated_minutes: number | null; booking_id: string | null; priority: string; has_checklist: boolean; for_stay: boolean; measured: number[] | null;
  }>(taskRows);
  const isDone = (t: { status: string }) => t.status === "completed" || t.status === "approved";
  const raw = all.filter((t) => !isDone(t));
  const finished = all.flatMap((t): Finished[] => {
    const end = at(t.ended_at);
    if (!isDone(t) || !end) return [];
    const start = at(t.started_at);
    return [{ taskId: t.id, villaId: t.villa_id, cleanerId: t.assigned_to, start: start && start < end ? start : new Date(end.getTime() - (t.estimated_minutes ?? 60) * 60_000), end }];
  });
  const norm = new Map(villas.map((v) => [v.villaId, { checkout: bySize(norms.checkoutMinutes, v.bedrooms ?? 0), stay: bySize(norms.stayMinutes, v.bedrooms ?? 0) }]));
  const stays = new Set(villas.filter((v) => livedIn(v, day)).map((v) => v.villaId));
  const usual = (villaId: string, measured: number[]) => (stays.has(villaId) ? norm.get(villaId)!.stay : usualMinutes(measured, norm.get(villaId)?.checkout ?? policy.minTurnoverMinutes));
  const tasks = raw.map(
    (t): PlanTask => ({
      id: t.id,
      villaId: t.villa_id,
      title: t.title,
      minutes: t.estimated_minutes ?? usual(t.villa_id, t.measured ?? []),
      ownMinutes: t.estimated_minutes,
      state: STATE[t.status] ?? "todo",
      status: t.status,
      source: t.source,
      cleanerId: t.assigned_to,
      urgent: t.priority === "urgent",
      startedAt: at(t.started_at),
      dueAt: at(t.due_at),
      hasChecklist: t.has_checklist,
      bookingId: t.booking_id,
      forStay: t.for_stay,
    }),
  );

  const staff = rowsOf<{ id: string; name: string; cleans: boolean }>(cleanerRows);
  // The senior cleaner gets villas only where there is nobody else.
  const roster = (staff.some((s) => s.cleans) ? staff.filter((s) => s.cleans) : staff).map((s): Cleaner => ({ id: s.id, name: s.name, off: isOff(daysOff.get(s.id), day) }));
  const input = quietMorning(villas, day);
  const slots = planCleaning(input, tasks, roster, clock);
  const named = new Map<string, Cleaner>(roster.map((c) => [c.id, c]));
  for (const t of all) if (t.assigned_to && !named.has(t.assigned_to)) named.set(t.assigned_to, { id: t.assigned_to, name: t.assignee ?? "Someone else" });

  return {
    day,
    clock,
    tasks,
    slots,
    finished,
    input,
    cleaners: [...named.values()],
    roster,
    norm,
    villas: villas.map((v) => ({ ...v, step: nextStep(v, tasks, slots, now) })),
  };
}

/**
 * The day with the cleanings that are not made yet but will be: departures of
 * the coming days and cleanings during a stay.
 */
export function withComingCleanings(plan: CleaningPlan): { tasks: CleaningTask[]; slots: Slot[] } {
  const coming = plan.villas.flatMap((v): CleaningTask[] => {
    const minutes = v.stayCleaning && !v.stayCleaning.afterStay ? plan.norm.get(v.villaId)!.stay : v.step.kind === "not_planned" ? plan.norm.get(v.villaId)!.checkout : 0;
    return minutes ? [{ id: `coming:${v.villaId}`, villaId: v.villaId, title: "", minutes, state: "todo", cleanerId: null, startedAt: null }] : [];
  });
  if (coming.length === 0) return { tasks: plan.tasks, slots: plan.slots };
  const tasks = [...plan.tasks, ...coming];
  return { tasks, slots: planCleaning(plan.input, tasks, plan.roster, plan.clock) };
}

function dueCleaning(r: { stay_id: string | null; stay_in: string | null; stay_out: string | null; stay_owner: boolean; own_out_id: string | null; out_id: string | null }, norms: WorkNorms, day: string): DueCleaning | null {
  // An earlier guest nobody checked out does not cost the one who lives there now their cleaning.
  if (r.out_id && !r.stay_id) return null;
  if (r.own_out_id) return { ownerStayId: r.own_out_id, afterStay: true };
  const every = r.stay_owner ? norms.ownerStayEveryDays : norms.stayEveryDays;
  if (!r.stay_id || !stayCleaningDue(every, r.stay_in!, r.stay_out!, day)) return null;
  return { ...(r.stay_owner ? { ownerStayId: r.stay_id } : { bookingId: r.stay_id }), afterStay: false };
}

/** The plan and a guest's choice never work on the same stays at once. */
export const lockStayCleanings = (tx: Pick<DB, "execute">, organizationId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"stay-cleaning:" + organizationId}, 0))`);

/** Makes the cleanings of those who stay on, and after an owner; once a day each. */
async function makeStayCleanings(db: DB, organizationId: string, day: string, villas: VillaPlan[]): Promise<number> {
  const due = villas.filter((v) => v.stayCleaning);
  if (due.length === 0) return 0;
  return db.transaction(async (tx) => {
    await lockStayCleanings(tx, organizationId);
    let made = 0;
    for (const v of due) {
      const stay = v.stayCleaning!;
      const [booking, owner] = "bookingId" in stay ? [stay.bookingId, null] : [null, stay.ownerStayId];
      const mine = sql`c.organization_id = ${organizationId}::uuid AND (c.booking_id = ${booking}::uuid OR c.owner_stay_id = ${owner}::uuid)`;
      const [task] = rowsOf<{ id: string }>(
        await tx.execute(sql`
          INSERT INTO operation_tasks (organization_id, task_code, title, category, source, villa_id, project_id, booking_id, scheduled_for)
          SELECT ${organizationId}::uuid, ${buildOpsCodeRandom(TASK_CODE_PREFIX)}, ${stay.afterStay ? AFTER_OWNER : STAY_CLEANING}, 'housekeeping', 'preventive', ${v.villaId}::uuid, ${v.place!}::uuid, ${booking}::uuid, ${day}::date
           WHERE NOT EXISTS (SELECT 1 FROM operation_tasks d WHERE d.villa_id = ${v.villaId}::uuid AND d.organization_id = ${organizationId} AND d.category = 'housekeeping' AND d.scheduled_for = ${day}::date AND d.status <> 'cancelled')
             AND NOT EXISTS (SELECT 1 FROM stay_cleanings c WHERE ${mine} AND c.day = ${day}::date AND (c.skipped OR c.task_id IS NOT NULL))
          RETURNING id::text`),
      );
      if (!task) continue;
      const target = booking ? sql`(booking_id, day) WHERE booking_id IS NOT NULL` : sql`(owner_stay_id, day) WHERE owner_stay_id IS NOT NULL`;
      await tx.execute(sql`
        INSERT INTO stay_cleanings (organization_id, villa_id, booking_id, owner_stay_id, day, after_stay, task_id)
        VALUES (${organizationId}::uuid, ${v.villaId}::uuid, ${booking}::uuid, ${owner}::uuid, ${day}::date, ${stay.afterStay}, ${task.id}::uuid)
        ON CONFLICT ${target} DO UPDATE SET task_id = excluded.task_id, villa_id = excluded.villa_id, after_stay = excluded.after_stay`);
      // One nobody got to on an earlier day is not owed on top of this one.
      await tx.execute(sql`
        UPDATE operation_tasks o SET status = 'cancelled', cancelled_at = now(), updated_at = now()
          FROM stay_cleanings c WHERE c.task_id = o.id AND ${mine} AND o.id <> ${task.id}::uuid AND o.scheduled_for < ${day}::date AND o.scheduled_for < ${baliDate()}::date AND o.status IN ('open', 'scheduled')`);
      made++;
    }
    return made;
  });
}

/** Cleanings the plan made itself may be given out and moved without asking. */
const isAuto = (t: PlanTask) => t.source === "booking" || t.forStay;

/** A time typed for another day is an old one. */
const sameDay = (t: Date | null, day: string) => (t && baliDate(t) === day ? t : null);

/** Somebody lives there all day, whatever became of an earlier guest nobody checked out. */
const livedIn = (v: VillaDay, day: string) => v.staying && (!v.leaving || baliDate(v.leaving.at) < day);

/** A guest who stays on is not woken up: the villa counts as free from the late morning, or from the hour they chose. */
function quietMorning(villas: (VillaDay & { chosenFrom: string | null })[], day: string): VillaDay[] {
  return villas.map((v) => (livedIn(v, day) ? { ...v, leaving: { bookingId: "", guest: "", at: baliInstant(day, v.chosenFrom ?? NOT_BEFORE_GUESTS_WAKE), state: "expected" as const } } : v));
}

export interface PlanResult {
  given: number;
  moved: number;
  cancelled: number;
}

/**
 * Brings the tasks of a day in line with the bookings and gives them out.
 * Only cleanings made from bookings are touched, and nobody's task is taken
 * away. `handmade`: what a person who pressed a button allows for cleanings
 * added by hand; `also`: one more task to give out.
 */
export async function applyCleaningPlan(
  organizationId: string,
  day = baliDate(),
  opts: { now?: Date; handmade?: "give" | "retime"; also?: string; actorUserId?: string | null } = {},
): Promise<PlanResult> {
  const db = getDb();
  if (!db) return { given: 0, moved: 0, cancelled: 0 };
  const now = opts.now ?? new Date();
  const cancelled = await followBookings(db, organizationId, day);

  // A cleaner picked on the turnover board gets the task too.
  await db.execute(sql`
    UPDATE operation_tasks o SET assigned_to = t.assignee_user_id, status = 'scheduled', updated_at = now()
      FROM turnovers t JOIN app_users u ON u.id = t.assignee_user_id AND u.organization_id = ${organizationId}
     WHERE t.villa_id = o.villa_id AND t.turnover_date = o.scheduled_for AND o.organization_id = ${organizationId} AND o.source = 'booking'
       AND o.category = 'housekeeping' AND o.scheduled_for = ${day}::date AND o.assigned_to IS NULL AND o.status IN ('open', 'scheduled')`);

  let plan = await loadCleaningPlan(organizationId, day, now);
  // Older departures are left to a person: the villa may have been cleaned without anyone writing it down.
  const missing = plan.villas.filter((v) => v.leaving?.bookingId && baliDate(v.leaving.at) === day && v.step.kind === "not_planned");
  for (const v of missing) await runBookingAutomationForBooking(v.leaving!.bookingId);
  const stays = await makeStayCleanings(db, organizationId, day, plan.villas);
  if (missing.length > 0 || stays > 0) plan = await loadCleaningPlan(organizationId, day, now);

  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  const codes = new Map(plan.villas.map((v) => [v.villaId, v.villaCode]));
  for (const t of plan.tasks) {
    if (!t.hasChecklist && (t.source === "booking" || (t.forStay && t.title === AFTER_OWNER)) && t.state === "todo") await attachCheckoutChecklist(db, organizationId, t.id);
  }

  let given = 0;
  let moved = 0;
  for (const s of plan.slots) {
    const t = byId.get(s.taskId)!;
    if (s.kind === "doing" || !s.cleanerId || t.state !== "todo") continue;
    const auto = isAuto(t);
    const times = { dueAt: s.end, estimatedMinutes: t.ownMinutes ?? t.minutes, updatedAt: new Date() };
    if (s.kind === "proposed") {
      if (!auto && opts.handmade !== "give" && opts.also !== s.taskId) continue;
      const [row] = await db
        .update(operationTasks)
        .set({ assignedTo: s.cleanerId, status: "scheduled", ...times })
        // Somebody may have taken it since it was read.
        .where(and(eq(operationTasks.id, s.taskId), eq(operationTasks.organizationId, organizationId), isNull(operationTasks.assignedTo), inArray(operationTasks.status, ["open", "scheduled"])))
        .returning({ id: operationTasks.id });
      if (!row) continue;
      given++;
      await syncBoardAssignee(db, s.villaId, day, s.cleanerId);
      await recordAuditEvent({
        organizationId,
        actorUserId: opts.actorUserId ?? null,
        action: "operations.task.assign",
        entityType: "operation_task",
        entityId: s.taskId,
        before: { assignedTo: null },
        after: { assignedTo: s.cleanerId, by: "cleaning_plan" },
      });
      await tellCleaner({ organizationId, taskId: s.taskId, cleanerId: s.cleanerId, villa: codes.get(s.villaId) ?? "Villa", day, start: s.start, end: s.end });
    } else if ((auto || opts.handmade) && Math.abs((t.dueAt?.getTime() ?? 0) - s.end.getTime()) >= SAME_TIME_MS) {
      await db
        .update(operationTasks)
        .set(times)
        .where(and(eq(operationTasks.id, s.taskId), eq(operationTasks.organizationId, organizationId), inArray(operationTasks.status, ["open", "scheduled"])));
      moved++;
    }
  }
  return { given, moved, cancelled };
}

/** The plan again after a guest's times or status changed. Never fails the change itself. */
export async function refreshCleaningPlan(organizationId: string): Promise<void> {
  try {
    await applyCleaningPlan(organizationId);
  } catch (e) {
    console.warn("[cleaning-plan] refresh failed", e);
  }
}

/** Cleanings nobody started follow their booking: gone with a cancelled one, moved with a longer or shorter stay. */
async function followBookings(db: DB, organizationId: string, day: string): Promise<number> {
  const gone = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE operation_tasks o SET status = 'cancelled', cancelled_at = now(), updated_at = now()
        FROM bookings b
       WHERE b.id = o.booking_id AND b.organization_id = ${organizationId} AND b.status = 'cancelled'
         AND o.organization_id = ${organizationId} AND o.source = 'booking' AND o.category = 'housekeeping'
         AND o.status IN ('open', 'scheduled') AND o.scheduled_for >= ${day}::date
      RETURNING o.id::text`),
  );
  for (const t of gone) {
    await recordAuditEvent({ organizationId, actorUserId: null, action: "operations.task.status", entityType: "operation_task", entityId: t.id, after: { status: "cancelled", by: "booking_cancelled" } });
  }
  // Cleanings of a stay that is over, moved or called off.
  await db.execute(sql`
    UPDATE operation_tasks o SET status = 'cancelled', cancelled_at = now(), updated_at = now()
      FROM stay_cleanings c
      LEFT JOIN bookings b ON b.id = c.booking_id AND b.status IN ('confirmed', 'checked_in')
      LEFT JOIN owner_stay_requests w ON w.id = c.owner_stay_id AND w.status IN ('approved', 'completed')
     WHERE c.task_id = o.id AND c.organization_id = ${organizationId} AND o.organization_id = ${organizationId}
       AND o.status IN ('open', 'scheduled') AND o.scheduled_for >= ${day}::date - 7
       AND NOT CASE WHEN c.after_stay THEN coalesce(w.villa_id = c.villa_id AND w.requested_end = c.day, false)
                    ELSE coalesce(coalesce(b.villa_id, w.villa_id) = c.villa_id AND coalesce(b.check_in, w.requested_start) < c.day
                                  AND coalesce(b.check_out, w.requested_end) > greatest(o.scheduled_for, ${baliDate()}::date), false) END`);
  // A day a manager chose stays, unless a guest is inside then or the next one has come by then.
  await db.execute(sql`
    UPDATE operation_tasks o
       SET scheduled_for = b.check_out, due_at = o.due_at + (b.check_out - o.scheduled_for) * interval '1 day', updated_at = now()
      FROM bookings b
     WHERE b.id = o.booking_id AND b.organization_id = ${organizationId} AND b.status IN ('confirmed', 'checked_in')
       AND o.organization_id = ${organizationId} AND o.source = 'booking' AND o.category = 'housekeeping' AND o.villa_id = b.villa_id
       AND o.status IN ('open', 'scheduled') AND b.check_out >= ${day}::date
       -- A cleaning that a rule counts from the arrival has nothing to do with the check-out.
       AND NOT EXISTS (SELECT 1 FROM booking_automation_runs r JOIN booking_automation_rules u ON u.id = r.rule_id
                        WHERE r.task_id = o.id AND r.run_status = 'created' AND u.trigger_event = 'checkin_due')
       AND (o.scheduled_for < b.check_out
            OR (o.scheduled_for > b.check_out AND EXISTS (
                  SELECT 1 FROM bookings n WHERE n.villa_id = b.villa_id AND n.organization_id = ${organizationId} AND n.id <> b.id
                     AND n.status IN ('confirmed', 'checked_in') AND n.check_in >= b.check_out AND n.check_in < o.scheduled_for)))`);
  return gone.length;
}

export async function syncBoardAssignee(db: DB, villaId: string, day: string, cleanerId: string) {
  await db.execute(sql`
    UPDATE turnovers SET assignee_user_id = ${cleanerId}::uuid, assignment_rationale = 'Same cleaner as the task', updated_at = now()
     WHERE villa_id = ${villaId}::uuid AND turnover_date = ${day}::date AND assignee_user_id IS DISTINCT FROM ${cleanerId}::uuid AND status <> 'done'`);
}

const clockOf = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);

/** A message in the cleaner's app: which villa and when. Never stops the work it reports. */
export async function tellCleaner(i: { organizationId: string; taskId: string; cleanerId: string; villa: string; day: string; start: Date; end: Date }) {
  try {
    await queueNotification({
      organizationId: i.organizationId,
      channel: "in_app",
      templateKey: "cleaning_assigned",
      title: `Cleaning ${i.villa}`,
      body: `${i.day}, ${clockOf(i.start)} to ${clockOf(i.end)}.`,
      priority: "normal",
      recipientType: "internal_user",
      recipientId: i.cleanerId,
      payload: { taskId: i.taskId, href: `/field/tasks/${i.taskId}` },
      dedupeKey: `cleaning:${i.taskId}:${i.cleanerId}`,
    });
  } catch (e) {
    console.warn("[cleaning-plan] notification failed", e);
  }
}

/** A card moved on the turnover board: the villa's cleaning task from the booking says the same. Never fails the caller. */
export async function followBoard(organizationId: string, villaId: string, day: string, change: { status: string } | { assigneeId: string | null }): Promise<void> {
  const db = getDb();
  if (!db) return;
  const mine = sql`o.organization_id = ${organizationId}::uuid AND o.villa_id = ${villaId}::uuid AND o.scheduled_for = ${day}::date AND o.category = 'housekeeping' AND o.source = 'booking'`;
  try {
    if ("assigneeId" in change) {
      const given = rowsOf<{ id: string; code: string; due_at: string | null; minutes: number | null }>(
        await db.execute(sql`
          UPDATE operation_tasks o SET assigned_to = ${change.assigneeId}::uuid, status = ${change.assigneeId ? "scheduled" : "open"}, updated_at = now()
            FROM villas v WHERE v.id = o.villa_id AND ${mine} AND o.status IN ('open', 'scheduled') AND o.assigned_to IS DISTINCT FROM ${change.assigneeId}::uuid
          RETURNING o.id::text, v.unit_code AS code, o.due_at, o.estimated_minutes AS minutes`),
      );
      if (!change.assigneeId || given.length === 0) return;
      await applyCleaningPlan(organizationId, day);
      const plan = await loadCleaningPlan(organizationId, day);
      for (const t of given) {
        const slot = plan.slots.find((s) => s.taskId === t.id);
        if (slot) await tellCleaner({ organizationId, taskId: t.id, cleanerId: change.assigneeId, villa: t.code, day, start: slot.start, end: slot.end });
      }
    } else if (change.status === "in-progress") {
      await db.execute(sql`UPDATE operation_tasks o SET status = 'in_progress', started_at = coalesce(o.started_at, now()), updated_at = now() WHERE ${mine} AND o.status IN ('open', 'scheduled')`);
    } else if (change.status === "inspection") {
      await db.execute(sql`UPDATE operation_tasks o SET status = 'needs_review', updated_at = now() WHERE ${mine} AND o.status = 'in_progress'`);
    } else if (change.status === "done") {
      const done = rowsOf<{ id: string }>(
        await db.execute(sql`
          UPDATE operation_tasks o SET status = 'completed', completed_at = coalesce(o.completed_at, now()), updated_at = now()
           WHERE ${mine} AND o.status IN ('open', 'scheduled', 'in_progress', 'needs_review') RETURNING o.id::text`),
      );
      for (const t of done) await afterCleaningChange(organizationId, t.id);
    }
  } catch (e) {
    console.warn("[cleaning-plan] task sync failed", e);
  }
}

/** A cleaner's problem reaches everybody who can solve it. Never stops the report itself. */
export async function tellManagers(i: { organizationId: string; taskId?: string; key: string; title: string; body: string; href?: string }) {
  for (const role of ["housekeeping_supervisor", "operations_manager", "property_manager"]) {
    try {
      await queueNotification({
        organizationId: i.organizationId,
        channel: "in_app",
        templateKey: "cleaning_problem",
        title: i.title,
        body: i.body,
        priority: "high",
        recipientType: "role",
        payload: { recipientRole: role, taskId: i.taskId, href: i.href ?? `/dashboard/operations/housekeeping/${i.taskId}` },
        dedupeKey: `cleaning-problem:${i.taskId ?? "site"}:${i.key}:${role}`,
      });
    } catch (e) {
      console.warn("[cleaning-plan] notification failed", e);
    }
  }
}

/** After a cleaning task changed: the turnover board shows the same, and a finished villa is no longer marked dirty. Never fails the caller. */
export async function afterCleaningChange(organizationId: string, taskId: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  try {
    const task = sql`(SELECT o.* FROM operation_tasks o WHERE o.id = ${taskId}::uuid AND o.organization_id = ${organizationId}::uuid
                         AND o.category = 'housekeeping' AND o.villa_id IS NOT NULL)`;
    const open = sql`EXISTS (SELECT 1 FROM operation_tasks x WHERE x.villa_id = k.villa_id AND x.organization_id = ${organizationId}::uuid AND x.category = 'housekeeping'
                        AND x.status NOT IN ('completed', 'approved', 'cancelled') AND x.scheduled_for <= k.scheduled_for)`;
    await db.execute(sql`
      UPDATE turnovers t
         SET status = CASE WHEN k.status = 'in_progress' THEN 'in-progress' WHEN k.status = 'needs_review' THEN 'inspection'
                           WHEN k.status IN ('completed', 'approved') AND NOT ${open} THEN 'done' ELSE t.status END,
             started_at = coalesce(t.started_at, k.started_at),
             completed_at = CASE WHEN k.status IN ('completed', 'approved') AND NOT ${open} THEN coalesce(t.completed_at, now()) ELSE t.completed_at END,
             assignee_user_id = coalesce(k.assigned_to, t.assignee_user_id), updated_at = now()
        FROM ${task} k
       WHERE t.villa_id = k.villa_id AND t.turnover_date = k.scheduled_for AND t.status <> 'done'`);
    const [done] = rowsOf<{ villa_id: string }>(
      await db.execute(sql`
        SELECT k.villa_id::text FROM ${task} k
          JOIN villa_readiness_states r ON r.villa_id = k.villa_id AND r.effective_to IS NULL AND r.readiness_status IN ('dirty', 'cleaning', 'inspection')
         WHERE k.status IN ('completed', 'approved') AND k.scheduled_for <= ${baliDate()}::date AND NOT ${open}`),
    );
    if (done) {
      const { setVillaReadiness } = await import("@/features/readiness/services");
      await setVillaReadiness({ villaId: done.villa_id, readinessStatus: "ready", relatedTaskId: taskId, expectedOrgId: organizationId });
    }
  } catch (e) {
    console.warn("[cleaning-plan] board sync failed", e);
  }
}

/** Up to three villas each of these bookings could move to: free for the whole stay and not waiting for a cleaning. */
export async function villasInstead(organizationId: string, bookingIds: string[]): Promise<Record<string, string[]>> {
  const db = getDb();
  if (!db || bookingIds.length === 0) return {};
  const [stays, clean] = await Promise.all([
    db.execute(sql`
      SELECT id::text, villa_id::text, greatest(check_in, ${baliDate()}::date)::text AS from_day, check_out::text AS to_day FROM bookings
       WHERE organization_id = ${organizationId} AND id IN (${sql.join(bookingIds.map((id) => sql`${id}::uuid`), sql`, `)})`),
    db.execute(sql`
      SELECT v.id::text, v.unit_code AS code FROM villas v JOIN projects p ON p.id = v.project_id AND p.organization_id = ${organizationId}
       WHERE v.status <> 'archived'
         AND NOT EXISTS (SELECT 1 FROM villa_readiness_states r WHERE r.villa_id = v.id AND r.effective_to IS NULL AND r.readiness_status IN ('out_of_order', 'maintenance_block', 'dirty'))
         AND NOT EXISTS (SELECT 1 FROM operation_tasks o WHERE o.villa_id = v.id AND o.category = 'housekeeping' AND o.scheduled_for BETWEEN ${baliDate()}::date - 7 AND ${baliDate()}::date
                            AND o.status NOT IN ('completed', 'approved', 'cancelled'))
       ORDER BY v.unit_code`),
  ]);
  const villas = rowsOf<{ id: string; code: string }>(clean);
  const out: Record<string, string[]> = {};
  for (const b of rowsOf<{ id: string; villa_id: string; from_day: string; to_day: string }>(stays)) {
    const others = villas.filter((v) => v.id !== b.villa_id);
    const free = others.length > 0 ? await freeVillaIds(db, others.map((v) => v.id), b.from_day, b.to_day) : new Set<string>();
    out[b.id] = others.filter((v) => free.has(v.id)).slice(0, 3).map((v) => v.code);
  }
  return out;
}
