"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { ownerTaxRules, ownerTaxTerms, taxDues, taxPayments } from "@/lib/db/schema/owner-taxes";
import { ownerInOrg, villaInOrg } from "@/lib/tenancy/ownership";
import { baliDate } from "@/lib/stay-dates";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { parseAmount } from "@/features/payout-matching/pure";
import { decryptFromStorage, encryptForStorage } from "@/features/security-baseline/crypto";
import { dueDate, readNpwp } from "./pure";
import { taxesOfStatements } from "./queries";

type Result = { ok: true } | { ok: false; error: string };
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function actor() {
  const ctx = await requirePermission("finance.write");
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}
const refresh = () => revalidatePath("/dashboard/finance", "layout");
const first = (e: z.ZodError) => e.issues[0]?.message ?? "Check the form.";

const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Choose a month.");
const day = z.string().date("Enter a date.");
const text = (max: number) => z.string().trim().max(max).default("");

// ── owner terms ──────────────────────────────────────────────────────────────

const termsSchema = z.object({
  ownerId: z.string().uuid(),
  origin: z.enum(["local", "foreign", ""]),
  taxResident: z.enum(["yes", "no", ""]),
  holding: z.enum(["personal", "local_company", "foreign_owned_company", "company_abroad", ""]),
  companyName: text(160),
  hasNpwp: z.enum(["yes", "no", ""]),
  /** Empty keeps the number that is stored. */
  npwp: text(40),
  taxPaidBy: z.enum(["owner", "company", ""]),
  selfPayConfirmedOn: z.union([day, z.literal("")]).default(""),
  selfPayProof: text(300),
  notes: text(2000),
  confirmedByName: text(120),
  confirmedOn: z.union([day, z.literal("")]).default(""),
});

export async function saveOwnerTermsAction(input: z.input<typeof termsSchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = termsSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const d = p.data;
  const db = requireDb();
  if (!(await ownerInOrg(db, d.ownerId, organizationId))) return no("Owner not found.");
  if (Boolean(d.confirmedByName) !== Boolean(d.confirmedOn)) return no("Fill in both the adviser's name and the date, or neither.");
  if (d.confirmedOn > baliDate()) return no("The confirmation date cannot be in the future.");
  if (d.selfPayConfirmedOn > baliDate()) return no("The date of the owner's confirmation cannot be in the future.");
  if (d.taxPaidBy === "owner" && d.selfPayConfirmedOn && !d.selfPayProof) return no("Write where the owner's confirmation is kept: a contract clause, a letter or an email.");
  const npwp = d.npwp ? readNpwp(d.npwp) : null;
  if (d.hasNpwp === "yes" && d.npwp && !npwp) return no("An NPWP has 15 or 16 digits, or 22 with the branch code.");

  const flag = (v: "yes" | "no" | "") => (v === "" ? null : v === "yes");
  const values = {
    origin: d.origin || null,
    // An Indonesian owner is not asked: the question is about foreigners.
    taxResident: d.origin === "foreign" ? flag(d.taxResident) : null,
    holding: d.holding || null,
    companyName: d.holding && d.holding !== "personal" ? d.companyName || null : null,
    hasNpwp: flag(d.hasNpwp),
    taxPaidBy: d.taxPaidBy || null,
    selfPayConfirmedOn: d.taxPaidBy === "owner" ? d.selfPayConfirmedOn || null : null,
    selfPayProof: d.taxPaidBy === "owner" ? d.selfPayProof || null : null,
    notes: d.notes || null,
    confirmedByName: d.confirmedByName || null,
    confirmedOn: d.confirmedOn || null,
    updatedBy: by,
    updatedAt: new Date(),
    ...(d.hasNpwp !== "yes" ? { npwpEncrypted: null, npwpLast4: null } : npwp ? { npwpEncrypted: encryptForStorage(npwp).ciphertext, npwpLast4: npwp.slice(-4) } : {}),
  };
  await db.insert(ownerTaxTerms).values({ ownerId: d.ownerId, organizationId, ...values }).onConflictDoUpdate({ target: ownerTaxTerms.ownerId, set: values });
  await recordAuditEvent({
    organizationId, actorUserId: by, action: "owner.tax_terms.save", entityType: "owner", entityId: d.ownerId,
    after: { origin: values.origin, taxResident: values.taxResident, holding: values.holding, hasNpwp: values.hasNpwp, npwpChanged: Boolean(npwp), taxPaidBy: values.taxPaidBy, selfPayConfirmedOn: values.selfPayConfirmedOn, selfPayProof: values.selfPayProof, confirmedOn: values.confirmedOn },
  });
  refresh();
  revalidatePath(`/dashboard/owners/${d.ownerId}`);
  return { ok: true };
}

/** The whole number, for a tax form. Every look is written to the audit log. */
export async function showNpwpAction(ownerId: string): Promise<{ ok: true; npwp: string } | { ok: false; error: string }> {
  const { organizationId, by } = await actor();
  if (!z.string().uuid().safeParse(ownerId).success) return no("Owner not found.");
  const [row] = await requireDb().select({ npwp: ownerTaxTerms.npwpEncrypted }).from(ownerTaxTerms).where(and(eq(ownerTaxTerms.ownerId, ownerId), eq(ownerTaxTerms.organizationId, organizationId))).limit(1);
  if (!row?.npwp) return no("No NPWP is stored for this owner.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.npwp.view", entityType: "owner", entityId: ownerId });
  try {
    return { ok: true, npwp: decryptFromStorage(row.npwp) };
  } catch {
    return no("The number could not be read. Enter it again.");
  }
}

const ruleSchema = z.object({
  ownerId: z.string().uuid(),
  name: z.string().trim().min(2, "Name the tax.").max(80),
  percent: z.string().trim().regex(/^\d{1,3}([.,]\d{1,3})?$/, "Enter the rate as a number, for example 10 or 2.5."),
  base: z.enum(["gross", "net"]),
  paidBy: z.enum(["company", "owner"]),
  fromMonth: month,
  dueDay: z.union([z.literal(""), z.coerce.number().int().min(1).max(31)]).default(""),
});

export async function addOwnerRuleAction(input: z.input<typeof ruleSchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = ruleSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const { dueDay, percent, fromMonth, ...d } = p.data;
  const rate = Number(percent.replace(",", "."));
  if (!(rate > 0 && rate <= 100)) return no("Enter a rate above 0 and up to 100.");
  const db = requireDb();
  if (!(await ownerInOrg(db, d.ownerId, organizationId))) return no("Owner not found.");
  const [row] = await db.insert(ownerTaxRules).values({ ...d, organizationId, percent: String(rate), fromMonth: `${fromMonth}-01`, dueDay: dueDay === "" ? null : dueDay, createdBy: by }).returning({ id: ownerTaxRules.id });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.tax_rule.add", entityType: "owner", entityId: d.ownerId, after: { ...p.data, ruleId: row!.id } });
  refresh();
  return { ok: true };
}

/** Stops from this month on; months before keep the tax. One that has not started is removed. */
export async function endOwnerRuleAction(id: string): Promise<Result> {
  const { organizationId, by } = await actor();
  if (!z.string().uuid().safeParse(id).success) return no("Tax not found.");
  const db = requireDb();
  const mine = and(eq(ownerTaxRules.id, id), eq(ownerTaxRules.organizationId, organizationId));
  const [rule] = await db.select().from(ownerTaxRules).where(mine).limit(1);
  if (!rule) return no("Tax not found.");
  const now = `${baliDate().slice(0, 7)}-01`;
  if (rule.fromMonth >= now) await db.update(ownerTaxRules).set({ archivedAt: new Date() }).where(mine);
  else await db.update(ownerTaxRules).set({ toMonth: sql`(${now}::date - interval '1 month')::date` }).where(mine);
  await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.tax_rule.end", entityType: "owner", entityId: rule.ownerId, before: { ruleId: id, name: rule.name, percent: rule.percent } });
  refresh();
  return { ok: true };
}

// ── taxes to pay ─────────────────────────────────────────────────────────────

const amount = (raw: string) => {
  const minor = parseAmount(raw);
  return minor !== null && minor > 0n && minor <= 10n ** 16n ? minor : null;
};

const dueSchema = z.object({
  name: z.string().trim().min(2, "Name the tax.").max(120),
  month,
  amount: z.string().max(40),
  currency: z.enum(["IDR", "USD"]),
  dueOn: z.union([day, z.literal("")]).default(""),
  ownerId: z.union([z.string().uuid(), z.literal("")]).default(""),
  villaId: z.union([z.string().uuid(), z.literal("")]).default(""),
  paidBy: z.enum(["company", "owner"]),
  note: text(500),
});

export async function addTaxDueAction(input: z.input<typeof dueSchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = dueSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const d = p.data;
  const amountMinor = amount(d.amount);
  if (!amountMinor) return no("Enter an amount above zero.");
  if (d.paidBy === "owner" && !d.ownerId) return no("Choose the owner who pays it.");
  const db = requireDb();
  if (!(await ownerInOrg(db, d.ownerId || null, organizationId)) || !(await villaInOrg(db, d.villaId || null, organizationId))) return no("Owner or villa not found.");
  const [row] = await db
    .insert(taxDues)
    .values({ organizationId, name: d.name, periodMonth: `${d.month}-01`, amountMinor, currency: d.currency, dueOn: d.dueOn || null, ownerId: d.ownerId || null, villaId: d.villaId || null, paidBy: d.paidBy, note: d.note || null, createdBy: by })
    .returning({ id: taxDues.id });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "tax_due.add", entityType: "tax_due", entityId: row!.id, after: { ...d, amountMinor: amountMinor.toString() } });
  refresh();
  return { ok: true };
}

const takeSchema = z.object({ month, dueOn: z.union([day, z.literal("")]).default("") });

/**
 * Brings the list in line with the month's approved statements: new taxes are added, changed
 * amounts corrected, and ones no statement has any more dropped unless something was paid.
 */
export async function takeStatementTaxesAction(input: z.input<typeof takeSchema>): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const { organizationId, by } = await actor();
  const p = takeSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const taxes = await taxesOfStatements(organizationId, p.data.month);
  const periodMonth = `${p.data.month}-01`;
  await requireDb().transaction(async (tx) => {
    for (const t of taxes) {
      const dueOn = t.dueDay ? dueDate(p.data.month, t.dueDay) : p.data.dueOn || null;
      const now = { name: t.name, amountMinor: t.amountMinor, cancelledAt: null, updatedAt: new Date() };
      await tx
        .insert(taxDues)
        .values({ organizationId, ownerId: t.ownerId, villaId: t.villaId, periodMonth, currency: t.currency, dueOn, paidBy: t.paidBy, sourceKey: t.key, createdBy: by, ...now })
        .onConflictDoUpdate({
          target: [taxDues.organizationId, taxDues.sourceKey],
          targetWhere: sql`source_key is not null`,
          set: { ...now, dueOn: sql`coalesce(${dueOn}::date, ${taxDues.dueOn})` },
        });
    }
    await tx
      .update(taxDues)
      .set({ cancelledAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(taxDues.organizationId, organizationId), eq(taxDues.periodMonth, periodMonth), isNull(taxDues.cancelledAt), sql`${taxDues.sourceKey} is not null`,
          taxes.length ? notInArray(taxDues.sourceKey, taxes.map((t) => t.key)) : undefined,
          sql`not exists (select 1 from tax_payments p where p.due_id = ${taxDues.id} and p.voided_at is null)`,
        ),
      );
  });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "tax_due.from_statements", entityType: "organization", entityId: organizationId, after: { month: p.data.month, taxes: taxes.length } });
  refresh();
  return { ok: true, count: taxes.length };
}

const paySchema = z.object({ dueId: z.string().uuid(), amount: z.string().max(40), paidOn: day, reference: text(80) });

export async function payTaxAction(input: z.input<typeof paySchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = paySchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const d = p.data;
  const amountMinor = amount(d.amount);
  if (!amountMinor) return no("Enter an amount above zero.");
  if (d.paidOn > baliDate()) return no("The payment date cannot be in the future.");
  const problem = await requireDb().transaction(async (tx) => {
    // The lock keeps two people from paying the same rest twice.
    const [due] = await tx.select().from(taxDues).where(and(eq(taxDues.id, d.dueId), eq(taxDues.organizationId, organizationId), isNull(taxDues.cancelledAt))).for("update");
    if (!due) return "Tax not found.";
    const paid = await tx.select({ amountMinor: taxPayments.amountMinor }).from(taxPayments).where(and(eq(taxPayments.dueId, due.id), isNull(taxPayments.voidedAt)));
    if (amountMinor > due.amountMinor - paid.reduce((s, x) => s + x.amountMinor, 0n)) return "This is more than is left to pay.";
    await tx.insert(taxPayments).values({ organizationId, dueId: due.id, amountMinor, paidOn: d.paidOn, reference: d.reference || null, createdBy: by });
    return null;
  });
  if (problem) return no(problem);
  await recordAuditEvent({ organizationId, actorUserId: by, action: "tax_due.pay", entityType: "tax_due", entityId: d.dueId, after: { amountMinor: amountMinor.toString(), paidOn: d.paidOn, reference: d.reference } });
  refresh();
  return { ok: true };
}

export async function undoTaxPaymentAction(id: string): Promise<Result> {
  const { organizationId, by } = await actor();
  if (!z.string().uuid().safeParse(id).success) return no("Payment not found.");
  const [row] = await requireDb().update(taxPayments).set({ voidedAt: new Date() }).where(and(eq(taxPayments.id, id), eq(taxPayments.organizationId, organizationId), isNull(taxPayments.voidedAt))).returning({ dueId: taxPayments.dueId });
  if (!row) return no("Payment not found.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: "tax_due.undo_payment", entityType: "tax_due", entityId: row.dueId, before: { paymentId: id } });
  refresh();
  return { ok: true };
}

/** A tax entered by mistake. One that something was paid for stays until the payment is undone. */
export async function removeTaxDueAction(id: string): Promise<Result> {
  const { organizationId, by } = await actor();
  if (!z.string().uuid().safeParse(id).success) return no("Tax not found.");
  const db = requireDb();
  const [paid] = await db.select({ id: taxPayments.id }).from(taxPayments).where(and(eq(taxPayments.dueId, id), eq(taxPayments.organizationId, organizationId), isNull(taxPayments.voidedAt))).limit(1);
  if (paid) return no("Undo its payments first.");
  const [row] = await db.update(taxDues).set({ cancelledAt: new Date(), updatedAt: new Date() }).where(and(eq(taxDues.id, id), eq(taxDues.organizationId, organizationId), isNull(taxDues.cancelledAt), isNull(taxDues.sourceKey))).returning({ id: taxDues.id });
  if (!row) return no("This tax follows a statement and cannot be removed here.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: "tax_due.remove", entityType: "tax_due", entityId: id });
  refresh();
  return { ok: true };
}
