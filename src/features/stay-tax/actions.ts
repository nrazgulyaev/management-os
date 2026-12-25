"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { bookingGuests } from "@/lib/db/schema/booking-detail";
import { bookings } from "@/lib/db/schema/bookings";
import { guestIdDocuments } from "@/lib/db/schema/guest-stays";
import { orgWorkTools } from "@/lib/db/schema/live-calendar";
import { orgStayTax, stayTaxRules } from "@/lib/db/schema/tax";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { openDocumentNumber } from "@/features/checkins/document-number";
import { encryptForStorage } from "@/features/security-baseline/crypto";
import { getWorkTools } from "@/features/workspace/tools";
import { parseMajorToMinor } from "@/lib/development/construction-money/cost-control-pure";
import { GUEST_FIELD_KEYS, percentScaled } from "./stay-tax-pure";
import { orgVillas } from "./stay-tax";

type Result = { ok: true } | { ok: false; error: string };
const no = (error: string): Result => ({ ok: false, error });
const OFF = "Stay taxes and guest registration are switched off.";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Enter a real date.");
const optionalDay = z.union([day, z.literal("")]).default("");

async function actor(permission: string) {
  const ctx = await requirePermission(permission);
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}

const refresh = () => {
  revalidatePath("/dashboard/finance/taxes/stay");
  revalidatePath("/dashboard/front-office/registration");
};

const switchSchema = z.object({ on: z.boolean(), confirmed: z.boolean().default(false), name: z.string().trim().max(120).default(""), date: optionalDay });

/** On only with the name and date of the adviser's confirmation; off any time. */
export async function setStayTaxSwitchAction(input: z.input<typeof switchSchema>): Promise<Result> {
  const { organizationId, by } = await actor("finance.close_period");
  const p = switchSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const { on, confirmed, name, date } = p.data;
  if (on && (!confirmed || name.length < 3 || !date)) return no("Tick the box and say which adviser confirmed the rules, and on what date.");
  if (on && date > baliDate()) return no("The confirmation date cannot be in the future.");
  await requireDb().transaction(async (tx) => {
    if (on) {
      const values = { confirmedByName: name, confirmedOn: date, confirmedByUser: by, confirmedAt: new Date(), updatedAt: new Date() };
      await tx.insert(orgStayTax).values({ organizationId, ...values }).onConflictDoUpdate({ target: orgStayTax.organizationId, set: values });
    }
    await tx.insert(orgWorkTools).values({ organizationId, stayTax: on, updatedBy: by }).onConflictDoUpdate({ target: orgWorkTools.organizationId, set: { stayTax: on, updatedBy: by, updatedAt: new Date() } });
  });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "stay_tax.switch", entityType: "organization", entityId: organizationId, after: on ? { on, adviser: name, confirmedOn: date } : { on } });
  refresh();
  return { ok: true };
}

const settingsSchema = z.object({ periodBy: z.enum(["check_in", "check_out"]), requiredFields: z.array(z.enum(GUEST_FIELD_KEYS as [string, ...string[]])) });

export async function saveStayTaxSettingsAction(input: z.input<typeof settingsSchema>): Promise<Result> {
  const { organizationId, by } = await actor("finance.write");
  if (!(await getWorkTools(organizationId)).stayTax) return no(OFF);
  const p = settingsSchema.safeParse(input);
  if (!p.success) return no("Check the form.");
  const values = { periodBy: p.data.periodBy, requiredFields: p.data.requiredFields, updatedAt: new Date() };
  await requireDb().insert(orgStayTax).values({ organizationId, ...values }).onConflictDoUpdate({ target: orgStayTax.organizationId, set: values });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "stay_tax.settings", entityType: "organization", entityId: organizationId, after: p.data });
  refresh();
  return { ok: true };
}

const ruleSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Name the tax.").max(80),
  calc: z.enum(["percent", "per_night", "per_person", "per_person_night"]),
  percent: z.string().trim().max(12).default(""),
  amount: z.string().trim().max(20).default(""),
  currency: z.enum(["IDR", "USD", ""]).default(""),
  base: z.enum(["accommodation", "accommodation_fees"]).default("accommodation"),
  included: z.enum(["yes", "no"], { message: "Say whether it is inside the price or on top." }),
  countChildren: z.boolean().default(true),
  validFrom: day,
  validTo: optionalDay,
  /** Empty = every villa. */
  villaIds: z.array(z.string().uuid()).max(500).default([]),
});

export async function saveStayTaxRuleAction(input: z.input<typeof ruleSchema>): Promise<Result> {
  const { organizationId, by } = await actor("finance.write");
  if (!(await getWorkTools(organizationId)).stayTax) return no(OFF);
  const p = ruleSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const r = p.data;
  const isPercent = r.calc === "percent";
  if (isPercent && percentScaled(r.percent) === null) return no("Enter a percent above 0 and up to 100.");
  let amountMinor: bigint | null = null;
  if (!isPercent) {
    if (!r.currency) return no("Choose the currency of the amount.");
    try {
      amountMinor = parseMajorToMinor(r.amount, r.currency);
    } catch {
      return no("Enter the amount as a number.");
    }
    if (amountMinor <= 0n || amountMinor > 10n ** 15n) return no("Enter an amount above zero.");
  }
  if (r.validTo && r.validTo < r.validFrom) return no("The last day cannot be before the first.");
  if (r.villaIds.length) {
    const ours = new Set((await orgVillas(organizationId)).map((v) => v.id));
    if (r.villaIds.some((v) => !ours.has(v))) return no("One of the villas was not found.");
  }
  const values = {
    name: r.name,
    calc: r.calc,
    percent: isPercent ? r.percent : null,
    amountMinor,
    currency: isPercent ? null : r.currency,
    base: isPercent ? r.base : "accommodation",
    included: r.included === "yes",
    countChildren: r.countChildren,
    validFrom: r.validFrom,
    validTo: r.validTo || null,
    villaIds: r.villaIds.length ? r.villaIds : null,
    updatedAt: new Date(),
  };
  const db = requireDb();
  const [row] = r.id
    ? await db.update(stayTaxRules).set(values).where(and(eq(stayTaxRules.id, r.id), eq(stayTaxRules.organizationId, organizationId), isNull(stayTaxRules.archivedAt))).returning({ id: stayTaxRules.id })
    : await db.insert(stayTaxRules).values({ ...values, organizationId, createdBy: by }).returning({ id: stayTaxRules.id });
  if (!row) return no("This tax was not found. Reload the page.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: r.id ? "stay_tax.rule.update" : "stay_tax.rule.create", entityType: "stay_tax_rule", entityId: row.id, after: { ...values, updatedAt: undefined } });
  refresh();
  return { ok: true };
}

export async function removeStayTaxRuleAction(input: { id: string }): Promise<Result> {
  const { organizationId, by } = await actor("finance.write");
  if (!(await getWorkTools(organizationId)).stayTax) return no(OFF);
  const id = z.string().uuid().safeParse(input?.id);
  if (!id.success) return no("This tax was not found.");
  const [row] = await requireDb().update(stayTaxRules).set({ archivedAt: new Date() }).where(and(eq(stayTaxRules.id, id.data), eq(stayTaxRules.organizationId, organizationId), isNull(stayTaxRules.archivedAt))).returning({ id: stayTaxRules.id });
  if (!row) return no("This tax was not found. Reload the page.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: "stay_tax.rule.remove", entityType: "stay_tax_rule", entityId: row.id });
  refresh();
  return { ok: true };
}

const guestSchema = z.object({
  bookingId: z.string().uuid(),
  guestId: z.string().uuid().optional(),
  isPrimary: z.boolean().default(false),
  kind: z.enum(["adult", "child"]).default("adult"),
  fullName: z.string().trim().min(2, "Enter the guest's full name.").max(120),
  nationality: z.string().trim().max(60).default(""),
  idType: z.enum(["passport", "kitas", "ktp", ""]).default(""),
  /** Blank keeps the number on file. */
  idNumber: z.string().trim().max(40).default(""),
  useScannedNumber: z.boolean().default(false),
  dateOfBirth: optionalDay,
  arrivalDate: optionalDay,
  departureDate: optionalDay,
});

export async function saveGuestRegistrationAction(input: z.input<typeof guestSchema>): Promise<Result> {
  const { organizationId, by } = await actor("bookings.write");
  if (!(await getWorkTools(organizationId)).stayTax) return no(OFF);
  const p = guestSchema.safeParse(input);
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const g = p.data;
  if (g.dateOfBirth && g.dateOfBirth > baliDate()) return no("The date of birth cannot be in the future.");
  if (g.arrivalDate && g.departureDate && g.departureDate < g.arrivalDate) return no("Departure cannot be before arrival.");
  const db = requireDb();
  const [b] = await db.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.id, g.bookingId), eq(bookings.organizationId, organizationId))).limit(1);
  if (!b) return no("Booking not found.");
  let number = g.idNumber.replace(/\s+/g, "");
  if (!number && g.useScannedNumber) {
    const [scan] = await db.select({ documentNumber: guestIdDocuments.documentNumber, documentNumberEncrypted: guestIdDocuments.documentNumberEncrypted }).from(guestIdDocuments).where(eq(guestIdDocuments.bookingId, b.id)).limit(1);
    try {
      number = scan ? openDocumentNumber(scan) : "";
    } catch {
      return no("The scanned number could not be read. Type it in.");
    }
  }
  if (number && number.length < 4) return no("The document number is too short.");
  const now = new Date();
  const values = {
    fullName: g.fullName,
    kind: g.kind,
    nationality: g.nationality || null,
    idType: g.idType || null,
    dateOfBirth: g.dateOfBirth || null,
    arrivalDate: g.arrivalDate || null,
    departureDate: g.departureDate || null,
    registeredAt: now,
    registeredBy: by,
    registrationPurgedAt: null,
    updatedAt: now,
    ...(number ? { idNumberEncrypted: encryptForStorage(number).ciphertext, idLast4: number.slice(-4) } : {}),
  };
  let id = g.guestId;
  if (id) {
    const [row] = await db.update(bookingGuests).set(values).where(and(eq(bookingGuests.id, id), eq(bookingGuests.bookingId, b.id), eq(bookingGuests.organizationId, organizationId))).returning({ id: bookingGuests.id });
    if (!row) return no("This guest was not found. Reload the page.");
  } else {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(bookingGuests).where(and(eq(bookingGuests.bookingId, b.id), eq(bookingGuests.organizationId, organizationId)));
    if (n >= 50) return no("This booking already has 50 guests.");
    const [row] = await db
      .insert(bookingGuests)
      .values({ ...values, bookingId: b.id, organizationId, role: g.isPrimary ? "primary" : g.kind === "child" ? "child" : "accompanying", isLeadBooker: g.isPrimary, sortOrder: n })
      .returning({ id: bookingGuests.id });
    id = row.id;
  }
  // Which fields, never their values.
  await recordAuditEvent({ organizationId, actorUserId: by, action: "guest_registration.save", entityType: "booking", entityId: b.id, metadata: { guestRowId: id, numberChanged: !!number } });
  revalidatePath(`/dashboard/bookings/${b.id}`);
  revalidatePath(`/dashboard/bookings/${b.id}/registration`);
  refresh();
  return { ok: true };
}
