"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { ownerStayRequests } from "@/lib/db/schema/owner-stays";
import { ownershipShares } from "@/lib/db/schema/ownership";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { findVillaConflicts, unavailableMessage, unavailableReason, withVillaLock } from "@/features/availability/occupancy";
import { queueNotification } from "@/features/notifications/services";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { requireOwnerWrite } from "@/features/owner-portal/require-owner-write";
import { queueOwnerStayNotification } from "@/features/owner-stays/notifications";
import { isUnlimited } from "@/features/owner-stays/policy";
import { estimateOwnerStayRequest } from "@/features/owner-stays/services";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";
import { stayProblem } from "./stay-pure";
import { WAITING } from "./stay-calendar";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose both dates.").refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "Choose both dates.");
const datesSchema = z.object({ villaId: z.string().uuid("Choose a villa."), from: day, to: day });
const askSchema = datesSchema.extend({
  guests: z.coerce.number().int().min(1, "Say how many people will stay.").max(40, "That is too many people."),
  note: z.string().trim().max(500).default(""),
});

type No = { ok: false; error: string };
const no = (error: string): No => ({ ok: false, error });

async function ownVilla(ownerId: string, villaId: string) {
  const [v] = await requireDb()
    .select({ code: villas.unitCode, projectId: villas.projectId, organizationId: projects.organizationId })
    .from(ownershipShares)
    .innerJoin(villas, eq(villas.id, ownershipShares.villaId))
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(ownershipShares.ownerId, ownerId), eq(ownershipShares.villaId, villaId), eq(ownershipShares.status, "active")))
    .limit(1);
  return v ?? null;
}

export interface StayPreview {
  nights: number;
  free: number;
  paid: number;
  /** Null while nothing says what a stay costs. */
  charge: { minor: number; currency: string } | null;
  /** Cleaning, water and electricity are counted after the stay. */
  costsAfter: boolean;
  /** No limit of nights: only the monthly service charge is paid. */
  noLimit: boolean;
}

/** What the chosen dates would mean. Reads only, so a manager viewing as the owner sees it too. */
export async function previewStayAction(input: { villaId: string; from: string; to: string }): Promise<{ ok: true; preview: StayPreview } | No> {
  const p = datesSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0].message);
  const owner = await getCurrentOwnerContext();
  if (!owner || !(await ownVilla(owner.ownerId, p.data.villaId))) return no("Villa not found.");
  const wrong = stayProblem({ ranges: [], canMoveGuests: false }, p.data.from, p.data.to, baliDate());
  if (wrong) return no(wrong);
  const { estimate: e, policy } = await estimateOwnerStayRequest({ ownerId: owner.ownerId, villaId: p.data.villaId, requestedStart: p.data.from, requestedEnd: p.data.to });
  return {
    ok: true,
    preview: {
      nights: nightsBetween(p.data.from, p.data.to),
      free: e.allowanceNightsApplied,
      paid: e.billableNights,
      charge: policy ? { minor: e.estimatedTotalOwnerChargeMinor, currency: e.currency } : null,
      costsAfter: policy?.operationalCostModel === "actual_costs",
      noLimit: isUnlimited(policy?.freeNightsPerYear ?? null),
    },
  };
}

function tellTeam(organizationId: string, id: string, event: "asked" | "cancelled", title: string, body: string) {
  return Promise.all(
    ["director", "operations_manager"].map((role) =>
      queueNotification({
        recipientType: "role", organizationId, channel: "in_app", templateKey: `owner_stay.${event}`, title, body,
        payload: { role, recipientRole: role, ownerStayRequestId: id }, priority: "normal", dedupeKey: `owner_stay.${event}:${id}:${role}`,
      }),
    ),
  ).catch(() => null);
}

function refresh() {
  revalidatePath("/owner", "layout");
  revalidatePath("/dashboard/owner-stays", "layout");
}

class Refused extends Error {}

/** The owner asks for dates. Nothing is closed until the team approves; the nights must be free now. */
export async function askForStayAction(input: { villaId: string; from: string; to: string; guests: number; note: string }): Promise<{ ok: true; id: string } | No> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return no(auth.error);
  const p = askSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0].message);
  const { villaId, from, to, guests, note } = p.data;
  const villa = await ownVilla(auth.ownerId, villaId);
  if (!villa) return no("Villa not found.");
  const wrong = stayProblem({ ranges: [], canMoveGuests: false }, from, to, baliDate());
  if (wrong) return no(wrong);

  let id = "";
  try {
    // Outside the lock: the estimate reads through the pool.
    const { estimate: e, policy } = await estimateOwnerStayRequest({ ownerId: auth.ownerId, villaId, requestedStart: from, requestedEnd: to });
    id = await withVillaLock(villaId, async (tx) => {
      const taken = await findVillaConflicts(tx, { villaId, from, to });
      const canMove = Boolean(policy?.allowDisplacingGuestBookings && policy.relocationAllowed);
      const hard = taken.find((c) => !(canMove && c.reason === "guest_booking"));
      if (hard) throw new Refused(unavailableMessage(unavailableReason(hard)));
      const [again] = await tx
        .select({ id: ownerStayRequests.id })
        .from(ownerStayRequests)
        .where(and(eq(ownerStayRequests.villaId, villaId), eq(ownerStayRequests.ownerId, auth.ownerId), inArray(ownerStayRequests.status, WAITING), lt(ownerStayRequests.requestedStart, to), gt(ownerStayRequests.requestedEnd, from)))
        .limit(1);
      if (again) throw new Refused("You have already asked for some of these nights.");
      const move = taken.length > 0;
      const [row] = await tx
        .insert(ownerStayRequests)
        .values({
          organizationId: villa.organizationId, ownerId: auth.ownerId, requestedByAppUserId: auth.appUserId, villaId, projectId: villa.projectId,
          requestedStart: from, requestedEnd: to, guestsCount: guests, purpose: note || null,
          status: move ? "requires_relocation" : "pending_admin_approval", relocationRequired: move, relocationPossible: move ? null : true,
          estimatedGrossRevenueMinor: e.estimatedGrossRevenueMinor, estimatedManagementCompensationMinor: e.estimatedManagementCompensationMinor,
          estimatedOperationalCostMinor: e.estimatedOperationalCostMinor, estimatedTotalOwnerChargeMinor: e.estimatedTotalOwnerChargeMinor,
          currency: e.currency, allowanceYear: Number(from.slice(0, 4)), allowanceNightsApplied: e.allowanceNightsApplied, billableNights: e.billableNights,
        })
        .returning({ id: ownerStayRequests.id });
      return row.id;
    });
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
  await recordAuditEvent({ organizationId: villa.organizationId, actorUserId: auth.appUserId, action: "owner_portal.stay.ask", entityType: "owner_stay_request", entityId: id, after: { ownerId: auth.ownerId, villaId, from, to, guests } });
  await queueOwnerStayNotification(id, "owner_stay.request_received").catch(() => null);
  await tellTeam(villa.organizationId, id, "asked", `The owner asks for ${villa.code}`, `${stayDay(from)} to ${stayDay(to)}, ${guests} ${guests === 1 ? "person" : "people"}. Open Owner stays to answer.`);
  refresh();
  return { ok: true, id };
}

/** Takes back a request, or an approved stay that has not begun. The nights go back on sale. */
export async function cancelStayAction(id: string): Promise<{ ok: true } | No> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return no(auth.error);
  if (!z.string().uuid().safeParse(id).success) return no("Stay not found.");
  const mine = and(eq(ownerStayRequests.id, id), eq(ownerStayRequests.ownerId, auth.ownerId));
  const [found] = await requireDb().select({ villaId: ownerStayRequests.villaId }).from(ownerStayRequests).where(mine).limit(1);
  if (!found) return no("Stay not found.");
  let before: typeof ownerStayRequests.$inferSelect;
  try {
    before = await withVillaLock(found.villaId, async (tx) => {
      const [r] = await tx.select().from(ownerStayRequests).where(mine).for("update");
      const begun = r.status === "approved" && r.requestedStart <= baliDate();
      if (begun) throw new Refused("This stay has already begun. Write to the team to change it.");
      if (r.status !== "approved" && !WAITING.includes(r.status)) throw new Refused("This stay is closed already.");
      await tx.update(ownerStayRequests).set({ status: "cancelled", updatedAt: new Date() }).where(mine);
      if (r.createdCalendarBlockId) await tx.update(villaCalendarBlocks).set({ status: "cancelled", updatedAt: new Date() }).where(eq(villaCalendarBlocks.id, r.createdCalendarBlockId));
      return r;
    });
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
  await recordAuditEvent({ organizationId: before.organizationId, actorUserId: auth.appUserId, action: "owner_portal.stay.cancel", entityType: "owner_stay_request", entityId: id, before: { status: before.status }, after: { status: "cancelled" } });
  const villa = await ownVilla(auth.ownerId, before.villaId);
  await tellTeam(before.organizationId, id, "cancelled", `The owner will not stay in ${villa?.code ?? "the villa"}`, `${stayDay(before.requestedStart)} to ${stayDay(before.requestedEnd)} is cancelled by the owner.`);
  refresh();
  return { ok: true };
}
