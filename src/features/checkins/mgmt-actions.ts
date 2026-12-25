"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { checkins } from "@/lib/db/schema/guest-stays";
import { bookings } from "@/lib/db/schema/bookings";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canApprove, type CheckinStatus } from "./state-machine";
import { issueDoorKey } from "./door-key";

export type ApproveResult = { ok: boolean; error?: string };

/**
 * Operator approves a submitted online check-in, on the arrival day or days
 * ahead. The code is issued here, but the guest sees it only on the arrival day
 * and once the villa is ready (see key-gate.ts). The booking stays "confirmed":
 * the guest is not in the villa yet. It becomes "checked in" at the desk or
 * when the guest says so in the cabinet.
 */
export async function approveStayCheckinAction(bookingId: string): Promise<ApproveResult> {
  if (!(await canManageEntity("booking"))) return { ok: false, error: "Not authorised." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const user = await getCurrentAppUser();
  const organizationId = await requireOrgId();

  // Tenant scope: a foreign bookingId reads as "no check-in" before any code is issued.
  const [row] = await db
    .select({ bookingStatus: bookings.status, status: checkins.status })
    .from(bookings)
    .innerJoin(checkins, eq(checkins.bookingId, bookings.id))
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)))
    .limit(1);
  if (!row) return { ok: false, error: "No check-in has been submitted for this booking." };
  if (!["confirmed", "checked_in"].includes(row.bookingStatus)) {
    return { ok: false, error: "Confirm the booking first." };
  }
  const from = row.status as CheckinStatus;
  if (from === "code_issued") return { ok: true };
  if (!canApprove(from)) return { ok: false, error: "The guest has not sent the check-in yet." };

  await issueDoorKey(db, organizationId, bookingId, user?.id ?? null);
  revalidatePath(`/dashboard/front-office/checkin/${bookingId}`);
  return { ok: true };
}
