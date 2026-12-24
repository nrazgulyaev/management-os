"use server";

/** Reconciliation of platform payouts. Nothing here posts into finance or changes a booking. */

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { getWorkTools } from "@/features/workspace/tools";
import { bookings } from "@/lib/db/schema/bookings";
import { payoutExpectedWaivers, payoutMatchingSettings, payoutReports, platformPayoutLines, platformPayouts } from "@/lib/db/schema/payout-matching";
import { FIELDS, LIMITS, PLATFORM_KEYS, parseAmount, type Field } from "./pure";
import { dropEmptyPayouts, findBookings, importReport, locked, matchLines, type ImportResult, type Tx } from "./service";

type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string) => ({ ok: false as const, error });
const id = z.string().uuid();
const note = z.string().trim().min(3).max(500);
const PATH = "/dashboard/finance/payout-matching";

async function writer() {
  const ctx = await requirePermission("finance.write");
  const organizationId = await requireOrgId();
  const on = (await getWorkTools(organizationId)).payoutMatching;
  return { organizationId, userId: ctx.appUser?.id ?? null, on };
}

const audit = (who: { organizationId: string; userId: string | null }, action: string, entityType: string, entityId: string, after: Record<string, unknown>, tx?: Tx) =>
  recordAuditEvent({ organizationId: who.organizationId, actorUserId: who.userId, action, entityType, entityId, after }, tx ? { tx } : undefined);

const OFF = "Payout matching is switched off for your company.";

const importSchema = z.object({
  platform: z.enum(PLATFORM_KEYS),
  fileName: z.string().trim().min(1).max(200),
  table: z.array(z.array(z.string().max(LIMITS.cell)).max(LIMITS.columns + 1)).min(2).max(LIMITS.rows + 15),
  mapping: z.object({
    columns: z.object(Object.fromEntries(FIELDS.map((f) => [f.key, z.string().max(LIMITS.cell).optional()])) as Record<Field, z.ZodOptional<z.ZodString>>),
    currency: z.string().regex(/^[A-Z]{3}$/),
    dateOrder: z.enum(["dmy", "mdy"]).nullable(),
    skipTypes: z.array(z.string().max(80)).max(50),
  }),
});

export async function importPayoutReportAction(input: z.input<typeof importSchema>): Promise<ImportResult> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return fail("The file or the column choice is not valid. Choose the file again.");
  if (JSON.stringify(parsed.data.table).length > LIMITS.totalChars * 2) return fail("The file is too large. Export a shorter period.");
  let result: ImportResult;
  try {
    result = await importReport({ organizationId: who.organizationId, userId: who.userId, ...parsed.data });
  } catch {
    // The error text of the database can carry row values; it is not passed on.
    return fail("The report could not be saved. Nothing was changed. Try again.");
  }
  if (result.ok && !result.alreadyUploaded) {
    await audit(who, "payout_matching.report.upload", "payout_report", result.reportId, { platform: parsed.data.platform, added: result.added, repeated: result.repeated });
    revalidatePath(PATH);
  }
  return result;
}

export async function removePayoutReportAction(input: { reportId: string }): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  if (!id.safeParse(input.reportId).success) return fail("Upload not found.");
  const result = await locked(who.organizationId, async (tx): Promise<Result> => {
    const own = and(eq(payoutReports.organizationId, who.organizationId), eq(payoutReports.id, input.reportId));
    const [report] = await tx.select().from(payoutReports).where(own);
    if (!report) return fail("Upload not found.");
    const lines = await tx
      .select({ id: platformPayoutLines.id, state: platformPayoutLines.state, byPerson: platformPayoutLines.linkedByPerson, bookingId: platformPayoutLines.bookingId, status: platformPayouts.status })
      .from(platformPayoutLines)
      .innerJoin(platformPayouts, eq(platformPayouts.id, platformPayoutLines.payoutId))
      .where(and(eq(platformPayoutLines.organizationId, who.organizationId), eq(platformPayoutLines.reportId, report.id)));
    if (lines.some((l) => l.state === "accepted" || l.state === "ignored" || l.byPerson || l.status === "closed")) {
      return fail("Someone already worked on lines of this upload. Reopen those lines first.");
    }
    await tx.delete(payoutReports).where(own);
    await dropEmptyPayouts(tx, who.organizationId);
    const affected = [...new Set(lines.flatMap((l) => l.bookingId ?? []))];
    await matchLines(tx, who.organizationId, [], affected);
    await audit(who, "payout_matching.report.remove", "payout_report", report.id, { platform: report.platform, lines: lines.length }, tx);
    return { ok: true };
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

async function lineOf(tx: Tx, organizationId: string, lineId: string) {
  const [row] = await tx
    .select({ line: platformPayoutLines, payoutStatus: platformPayouts.status })
    .from(platformPayoutLines)
    .innerJoin(platformPayouts, eq(platformPayouts.id, platformPayoutLines.payoutId))
    .where(and(eq(platformPayoutLines.organizationId, organizationId), eq(platformPayoutLines.id, lineId)));
  return row ?? null;
}

const decideSchema = z.object({ lineId: id, decision: z.enum(["accept", "ignore", "reopen"]), note: z.string().max(500).optional() });

/** Accept a difference with a note, set a line aside with a reason, or open it again. */
export async function decidePayoutLineAction(input: z.input<typeof decideSchema>): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return fail("That choice is not valid.");
  const { lineId, decision } = parsed.data;
  const text = note.safeParse(parsed.data.note);
  if (decision !== "reopen" && !text.success) return fail("Write a short note: why is this fine?");
  const result = await locked(who.organizationId, async (tx): Promise<Result> => {
    const found = await lineOf(tx, who.organizationId, lineId);
    if (!found) return fail("Line not found.");
    const { line, payoutStatus } = found;
    const where = and(eq(platformPayoutLines.organizationId, who.organizationId), eq(platformPayoutLines.id, lineId));
    if (decision === "reopen") {
      if (line.state === "open") return { ok: true };
      await tx.update(platformPayouts).set({ status: "open", closedAt: null, closedBy: null }).where(and(eq(platformPayouts.organizationId, who.organizationId), eq(platformPayouts.id, line.payoutId)));
      await tx.update(platformPayoutLines).set({ state: "open", note: null, decidedBy: null, decidedAt: null }).where(where);
      await matchLines(tx, who.organizationId, [lineId]);
    } else {
      if (payoutStatus === "closed" || line.state !== "open") return fail("This line is already settled. Reload the page.");
      await tx
        .update(platformPayoutLines)
        .set({ state: decision === "accept" ? "accepted" : "ignored", note: text.data, decidedBy: who.userId, decidedAt: new Date() })
        .where(where);
      // The booking's other payments are counted again without (or with) this line.
      if (line.bookingId) await matchLines(tx, who.organizationId, [], [line.bookingId]);
    }
    await audit(who, `payout_matching.line.${decision}`, "platform_payout_line", lineId, { note: decision === "reopen" ? null : text.data, amountMinor: line.amountMinor.toString(), currency: line.currency }, tx);
    return { ok: true };
  });
  if (result.ok) revalidatePath(PATH, "layout");
  return result;
}

/** Point a line at a booking chosen by a person, or take that choice back (empty code). */
export async function linkPayoutLineAction(input: { lineId: string; bookingCode: string }): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  const parsed = z.object({ lineId: id, bookingCode: z.string().trim().max(80) }).safeParse(input);
  if (!parsed.success) return fail("That booking code is not valid.");
  const { lineId, bookingCode } = parsed.data;
  const result = await locked(who.organizationId, async (tx): Promise<Result> => {
    const found = await lineOf(tx, who.organizationId, lineId);
    if (!found) return fail("Line not found.");
    if (found.payoutStatus === "closed" || (found.line.state !== "open" && found.line.state !== "ok")) return fail("Reopen the line first.");
    let bookingId: string | null = null;
    if (bookingCode) {
      const ids = await findBookings(tx, who.organizationId, bookingCode);
      if (ids.length !== 1) return fail(ids.length ? "Several bookings have this code. Use our booking code." : "No booking of your company has this code.");
      bookingId = ids[0];
    }
    await tx
      .update(platformPayoutLines)
      .set({ linkedByPerson: !!bookingId, ...(bookingId ? { bookingId } : {}) })
      .where(and(eq(platformPayoutLines.organizationId, who.organizationId), eq(platformPayoutLines.id, lineId)));
    // Judged for the new booking, and the previous one is counted again without this line.
    const previous = found.line.bookingId ? [found.line.bookingId] : [];
    await matchLines(tx, who.organizationId, [lineId], previous);
    await audit(who, "payout_matching.line.link", "platform_payout_line", lineId, { bookingId, previousBookingId: found.line.bookingId }, tx);
    return { ok: true };
  });
  if (result.ok) revalidatePath(PATH, "layout");
  return result;
}

/** Compare again after bookings were corrected. Decisions people made stay. */
export async function recheckPayoutAction(input: { payoutId: string }): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  if (!id.safeParse(input.payoutId).success) return fail("Payout not found.");
  const result = await locked(who.organizationId, async (tx): Promise<Result> => {
    const lines = await tx
      .select({ id: platformPayoutLines.id })
      .from(platformPayoutLines)
      .where(and(eq(platformPayoutLines.organizationId, who.organizationId), eq(platformPayoutLines.payoutId, input.payoutId)));
    if (!lines.length) return fail("Payout not found.");
    await matchLines(tx, who.organizationId, lines.map((l) => l.id));
    await audit(who, "payout_matching.payout.recheck", "platform_payout", input.payoutId, { lines: lines.length }, tx);
    return { ok: true };
  });
  if (result.ok) revalidatePath(PATH, "layout");
  return result;
}

export async function closePayoutAction(input: { payoutId: string }): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  if (!id.safeParse(input.payoutId).success) return fail("Payout not found.");
  const result = await locked(who.organizationId, async (tx): Promise<Result> => {
    const closed = await tx
      .update(platformPayouts)
      .set({ status: "closed", closedBy: who.userId, closedAt: new Date() })
      .where(
        and(
          eq(platformPayouts.organizationId, who.organizationId),
          eq(platformPayouts.id, input.payoutId),
          eq(platformPayouts.status, "open"),
          sql`not exists (select 1 from platform_payout_lines l where l.payout_id = ${platformPayouts.id} and l.state = 'open')`,
        ),
      )
      .returning({ id: platformPayouts.id });
    if (!closed.length) return fail("This payout still has open lines, or it is already closed.");
    await audit(who, "payout_matching.payout.close", "platform_payout", input.payoutId, { status: "closed" }, tx);
    return { ok: true };
  });
  if (result.ok) revalidatePath(PATH, "layout");
  return result;
}

/** "The platform will not pay this stay" with a reason, or take that back (empty reason). */
export async function waiveExpectedPayoutAction(input: { bookingId: string; reason: string }): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  if (!id.safeParse(input.bookingId).success) return fail("Booking not found.");
  const reason = input.reason.trim();
  if (reason && !note.safeParse(reason).success) return fail("Write a short reason.");
  const result = await locked(who.organizationId, async (tx): Promise<Result> => {
    const [booking] = await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.organizationId, who.organizationId), eq(bookings.id, input.bookingId)));
    if (!booking) return fail("Booking not found.");
    if (reason) {
      await tx.insert(payoutExpectedWaivers).values({ bookingId: booking.id, organizationId: who.organizationId, reason, createdBy: who.userId }).onConflictDoNothing();
    } else {
      await tx.delete(payoutExpectedWaivers).where(and(eq(payoutExpectedWaivers.organizationId, who.organizationId), eq(payoutExpectedWaivers.bookingId, booking.id)));
    }
    await audit(who, reason ? "payout_matching.expected.waive" : "payout_matching.expected.restore", "booking", booking.id, { reason: reason || null }, tx);
    return { ok: true };
  });
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function savePayoutSettingsAction(input: { lateAfterDays: number; toleranceIdr: string; toleranceUsd: string }): Promise<Result> {
  const who = await writer();
  if (!who.on) return fail(OFF);
  const days = z.number().int().min(0).max(180).safeParse(input.lateAfterDays);
  if (!days.success) return fail("Days must be a whole number from 0 to 180.");
  const tolerance: Record<string, string> = {};
  for (const [currency, value, most] of [["IDR", input.toleranceIdr, 10_000_000n], ["USD", input.toleranceUsd, 10_000n]] as const) {
    const minor = String(value).trim() ? parseAmount(String(value)) : 0n;
    if (minor === null || minor < 0n || minor > most) return fail(`The ${currency} tolerance must be from 0 to ${most / 100n}.`);
    tolerance[currency] = minor.toString();
  }
  const values = { organizationId: who.organizationId, tolerance, lateAfterDays: days.data, updatedBy: who.userId, updatedAt: new Date() };
  await locked(who.organizationId, async (tx) => {
    await tx.insert(payoutMatchingSettings).values(values).onConflictDoUpdate({ target: payoutMatchingSettings.organizationId, set: values });
    // Open lines are compared again with the new tolerance.
    const lines = await tx
      .select({ id: platformPayoutLines.id })
      .from(platformPayoutLines)
      .where(and(eq(platformPayoutLines.organizationId, who.organizationId), sql`${platformPayoutLines.state} in ('ok', 'open')`));
    await matchLines(tx, who.organizationId, lines.map((l) => l.id));
    await audit(who, "payout_matching.settings.save", "organization", who.organizationId, { tolerance, lateAfterDays: days.data }, tx);
  });
  revalidatePath(PATH, "layout");
  return { ok: true };
}
