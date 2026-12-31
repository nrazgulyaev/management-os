"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb, type DB } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { ownerAgreements, ownerAgreementVillas } from "@/lib/db/schema/owner-agreements";
import { ownerCommissionRates } from "@/lib/db/schema/owner-commission-rates";
import { ownerStayPolicies } from "@/lib/db/schema/owner-stays";
import { owners, ownershipShares } from "@/lib/db/schema/ownership";
import { projects, villas } from "@/lib/db/schema/projects";
import { ownerInOrg } from "@/lib/tenancy/ownership";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { baliDate } from "@/lib/stay-dates";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { queueNotification } from "@/features/notifications/services";
import { commissionAsOf } from "@/features/owners/commission-pure";
import { loadOwnerCommission } from "@/features/owners/commission-rates";
import { requireOwnerWrite } from "@/features/owner-portal/require-owner-write";
import { isUnlimited, pickApplicablePolicy } from "@/features/owner-stays/policy";
import { logger } from "@/lib/observability/logger";
import { deleteDocument, uploadDocument } from "@/features/storage/storage-service";
import { FILE_MAX, fileKind, firstOfMonth, missingForAgreement, periodsOverlap, readPercent } from "./pure";
import { currentTerms, hashTerms, type AgreementRow } from "./queries";

type Result = { ok: true } | { ok: false; error: string };
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
/** Thrown inside a transaction to undo it and tell the person why. */
class Refused extends Error {}

async function staff() {
  const ctx = await requirePermission("owners.write");
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}
function refresh(ownerId: string) {
  revalidatePath("/dashboard/owners", "layout");
  revalidatePath(`/dashboard/owners/${ownerId}`);
  revalidatePath("/owner", "layout");
}
/** Runs the work in one transaction; a refusal or a rule of the database comes back as words. */
async function together(work: (tx: Tx) => Promise<void>): Promise<Result> {
  try {
    await requireDb().transaction(work);
    return { ok: true };
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
}
async function locked(tx: Tx, organizationId: string, id: string): Promise<AgreementRow> {
  const [a] = z.string().uuid().safeParse(id).success
    ? await tx.select().from(ownerAgreements).where(and(eq(ownerAgreements.id, id), eq(ownerAgreements.organizationId, organizationId))).for("update")
    : [];
  if (!a) throw new Refused("Agreement not found.");
  return a;
}

// ── the draft ────────────────────────────────────────────────────────────────

const day = z.string().date("Enter a date.");
const count = (max: number, what: string) =>
  z.string().trim().default("").refine((v) => v === "" || (/^\d+$/.test(v) && Number(v) <= max), `${what}: enter a whole number up to ${max}.`).transform((v) => (v === "" ? null : Number(v)));
const long = z.string().trim().max(6000, "Keep each text under 6,000 characters.").default("");
const draftSchema = z.object({
  id: z.string().uuid().or(z.literal("")).default(""),
  ownerId: z.string().uuid("Choose the owner."),
  startsOn: day,
  endsOn: day.or(z.literal("")).default(""),
  noticeDays: count(730, "Notice"),
  fee: z.string().refine((v) => readPercent(v) !== null, "Enter our fee as a number from 0 to 100."),
  freeNights: count(366, "Free nights"),
  included: long,
  special: long,
  villaIds: z.array(z.string().uuid()).min(1, "Choose at least one villa."),
});

async function readFile(form: FormData): Promise<{ bytes: Uint8Array; mime: string; name: string } | null> {
  const f = form.get("file");
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > FILE_MAX) throw new Refused("The file is larger than 4 MB. Save the scan in a lower quality and try again.");
  const bytes = new Uint8Array(await f.arrayBuffer());
  const mime = fileKind(bytes);
  if (!mime) throw new Refused("Add the agreement as a PDF, JPG or PNG.");
  return { bytes, mime, name: f.name.slice(0, 160) };
}

/** Uploads first and links after, so a failed upload leaves the agreement as it was. */
async function attach(organizationId: string, by: string | null, a: Pick<AgreementRow, "ownerId" | "number">, file: NonNullable<Awaited<ReturnType<typeof readFile>>>, ownerSees: boolean) {
  const up = await uploadDocument({
    organizationId, entityType: "owner", entityId: a.ownerId, documentType: "contract", title: `Management agreement ${a.number}`,
    fileName: file.name, mimeType: file.mime, bytes: file.bytes, visibility: ownerSees ? "owner_visible" : "operator_only", uploadedBy: by,
  });
  if (!up.ok || !up.documentId) {
    logger.error("agreement file not stored", { area: "owner-agreements", error: up.error });
    throw new Refused("The file could not be stored. Try again.");
  }
  return { documentId: up.documentId, documentSha256: createHash("sha256").update(file.bytes).digest("hex") };
}

/** Creates a draft or changes one. */
export async function saveAgreementAction(form: FormData): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const { organizationId, by } = await staff();
  const p = draftSchema.safeParse({ ...Object.fromEntries([...form.entries()].filter(([k, v]) => k !== "file" && typeof v === "string")), villaIds: form.getAll("villaIds") });
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const d = p.data;
  if (d.endsOn && d.endsOn < d.startsOn) return no("The agreement ends before it starts.");
  const db = requireDb();
  if (!(await ownerInOrg(db, d.ownerId, organizationId))) return no("Owner not found.");
  const mine = await db
    .selectDistinct({ id: villas.id })
    .from(ownershipShares)
    .innerJoin(villas, eq(villas.id, ownershipShares.villaId))
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(ownershipShares.ownerId, d.ownerId), eq(ownershipShares.status, "active"), eq(projects.organizationId, organizationId), inArray(villas.id, d.villaIds)));
  if (mine.length !== new Set(d.villaIds).size) return no("Choose villas that belong to this owner.");

  const values = {
    startsOn: d.startsOn, endsOn: d.endsOn || null, noticeDays: d.noticeDays, feePct: (readPercent(d.fee)! / 100).toFixed(4), freeNights: d.freeNights,
    included: d.included || null, special: d.special || null, updatedAt: new Date(),
  };
  let id = d.id;
  let old: string | null = null;
  let fresh: string | null = null;
  const done = await together(async (tx) => {
    const file = await readFile(form);
    let number: string;
    if (id) {
      const a = await locked(tx, organizationId, id);
      if (a.status !== "draft") throw new Refused("This agreement has already been sent. Take it back first to change it.");
      if (a.ownerId !== d.ownerId) throw new Refused("The owner of an agreement cannot be changed. Make a new one.");
      await tx.update(ownerAgreements).set(values).where(eq(ownerAgreements.id, id));
      await tx.delete(ownerAgreementVillas).where(eq(ownerAgreementVillas.agreementId, id));
      number = a.number;
      if (file) old = a.documentId;
    } else {
      // One number at a time per company.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`owner-agreement:${organizationId}`}))`);
      const year = baliDate().slice(0, 4);
      const [last] = await tx
        .select({ n: sql<number | null>`max(substring(${ownerAgreements.number} from 9)::int)` })
        .from(ownerAgreements)
        .where(and(eq(ownerAgreements.organizationId, organizationId), sql`${ownerAgreements.number} like ${`MA-${year}-%`}`));
      number = `MA-${year}-${String((last?.n ?? 0) + 1).padStart(3, "0")}`;
      const [row] = await tx.insert(ownerAgreements).values({ organizationId, ownerId: d.ownerId, number, createdBy: by, ...values }).returning({ id: ownerAgreements.id });
      id = row.id;
    }
    await tx.insert(ownerAgreementVillas).values(d.villaIds.map((villaId) => ({ agreementId: id, villaId })));
    await recordAuditEvent({ organizationId, actorUserId: by, action: d.id ? "owner.agreement.edit" : "owner.agreement.create", entityType: "owner", entityId: d.ownerId, after: { agreement: number, ...values, villaIds: d.villaIds, fileChanged: Boolean(file) } }, { tx });
    if (file) {
      const linked = await attach(organizationId, by, { ownerId: d.ownerId, number }, file, false);
      fresh = linked.documentId;
      await tx.update(ownerAgreements).set(linked).where(eq(ownerAgreements.id, id));
    }
  }).catch(async (e) => {
    if (fresh) await deleteDocument(fresh, organizationId).catch(() => null);
    throw e;
  });
  if (!done.ok) return done;
  if (old) await deleteDocument(old, organizationId).catch(() => null);
  refresh(d.ownerId);
  return { ok: true, id };
}

/** Only a draft can be thrown away. */
export async function deleteDraftAction(id: string): Promise<Result> {
  const { organizationId, by } = await staff();
  let gone: AgreementRow | null = null;
  const done = await together(async (tx) => {
    const a = await locked(tx, organizationId, id);
    if (a.status !== "draft") throw new Refused("Only a draft can be deleted.");
    await tx.delete(ownerAgreements).where(eq(ownerAgreements.id, id));
    await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.agreement.delete_draft", entityType: "owner", entityId: a.ownerId, before: { agreement: a.number } }, { tx });
    gone = a;
  });
  if (!done.ok) return done;
  const a = gone as unknown as AgreementRow;
  if (a.documentId) await deleteDocument(a.documentId, organizationId).catch(() => null);
  refresh(a.ownerId);
  return done;
}

// ── sending and confirming ───────────────────────────────────────────────────

/** What would make two promises contradict each other. */
async function refuseClash(tx: Tx, a: AgreementRow) {
  const [others, mine, rates] = await Promise.all([
    tx
      .select({ a: ownerAgreements, villaId: ownerAgreementVillas.villaId, code: villas.unitCode })
      .from(ownerAgreements)
      .innerJoin(ownerAgreementVillas, eq(ownerAgreementVillas.agreementId, ownerAgreements.id))
      .innerJoin(villas, eq(villas.id, ownerAgreementVillas.villaId))
      .where(and(eq(ownerAgreements.ownerId, a.ownerId), ne(ownerAgreements.id, a.id), ne(ownerAgreements.status, "draft"))),
    tx.select({ villaId: ownerAgreementVillas.villaId }).from(ownerAgreementVillas).where(eq(ownerAgreementVillas.agreementId, a.id)),
    tx.select({ pct: ownerCommissionRates.commissionPct, from: ownerCommissionRates.effectiveFrom }).from(ownerCommissionRates).where(and(eq(ownerCommissionRates.ownerId, a.ownerId), eq(ownerCommissionRates.organizationId, a.organizationId), gt(ownerCommissionRates.effectiveFrom, a.startsOn))),
  ]);
  const at = { startsOn: a.startsOn, endsOn: a.endsOn, terminatedOn: a.terminatedOn };
  for (const o of others) {
    if (!periodsOverlap(at, o.a)) continue;
    if (mine.some((v) => v.villaId === o.villaId)) throw new Refused(`${o.code} is already in agreement ${o.a.number} for these dates. End that one first.`);
    if (Number(o.a.feePct) !== Number(a.feePct)) throw new Refused(`Our fee is one per owner, and agreement ${o.a.number} says ${Number(o.a.feePct) * 100}%. Use the same fee.`);
  }
  const later = rates.find((r) => Number(r.pct) !== Number(a.feePct));
  if (later) throw new Refused(`A fee of ${Number(later.pct) * 100}% is already set for this owner from ${later.from}. Change it on the owner's page first.`);
}

async function freeze(tx: Tx, a: AgreementRow) {
  const terms = await currentTerms(tx, a);
  const missing = missingForAgreement(terms);
  if (missing.length) throw new Refused(`Still missing: ${missing.join("; ")}.`);
  return { terms, termsHash: hashTerms(terms) };
}

const showFile = (tx: Tx, a: AgreementRow, visible: boolean) =>
  a.documentId ? tx.update(documents).set({ visibility: visible ? "owner_visible" : "operator_only", visibleToOwner: visible, updatedAt: new Date() }).where(eq(documents.id, a.documentId)) : null;

/** The owner now sees it in the cabinet and can confirm it. No email goes out. */
export async function sendAgreementAction(id: string): Promise<Result> {
  const { organizationId, by } = await staff();
  let ownerId = "";
  const done = await together(async (tx) => {
    const a = await locked(tx, organizationId, id);
    if (a.status !== "draft") throw new Refused("This agreement has already been sent.");
    await refuseClash(tx, a);
    const frozen = await freeze(tx, a);
    await tx.update(ownerAgreements).set({ status: "sent", ...frozen, sentAt: new Date(), sentBy: by, updatedAt: new Date() }).where(eq(ownerAgreements.id, id));
    await showFile(tx, a, true);
    await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.agreement.send", entityType: "owner", entityId: a.ownerId, after: { agreement: a.number, termsHash: frozen.termsHash } }, { tx });
    ownerId = a.ownerId;
  });
  if (done.ok) refresh(ownerId);
  return done;
}

export async function takeBackAgreementAction(id: string): Promise<Result> {
  const { organizationId, by } = await staff();
  let ownerId = "";
  const done = await together(async (tx) => {
    const a = await locked(tx, organizationId, id);
    if (a.status !== "sent") throw new Refused(a.status === "draft" ? "It is a draft already." : "The owner has already confirmed this agreement. End it and make a new one.");
    await tx.update(ownerAgreements).set({ status: "draft", terms: null, termsHash: null, sentAt: null, sentBy: null, updatedAt: new Date() }).where(eq(ownerAgreements.id, id));
    await showFile(tx, a, false);
    await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.agreement.take_back", entityType: "owner", entityId: a.ownerId, before: { agreement: a.number, termsHash: a.termsHash } }, { tx });
    ownerId = a.ownerId;
  });
  if (done.ok) refresh(ownerId);
  return done;
}

/** From here on the agreement works: the fee, the free nights and the owner's status follow it. */
async function putInForce(tx: Tx, a: AgreementRow, by: string | null) {
  const { rates, legacy } = await loadOwnerCommission(tx as unknown as DB, a.organizationId, a.ownerId);
  // A statement takes the rate of its first day, so a first agreement that starts mid-month covers that month too.
  const from = commissionAsOf(rates, a.startsOn, legacy) === null ? firstOfMonth(a.startsOn) : a.startsOn;
  const rate = { commissionPct: a.feePct, reason: `Agreement ${a.number}`, createdByAppUserId: by };
  await tx
    .insert(ownerCommissionRates)
    .values({ organizationId: a.organizationId, ownerId: a.ownerId, effectiveFrom: from, ...rate })
    .onConflictDoUpdate({ target: [ownerCommissionRates.ownerId, ownerCommissionRates.effectiveFrom], set: rate });
  const now = commissionAsOf([...rates.filter((r) => r.effectiveFrom !== from), { commissionPct: Number(a.feePct), effectiveFrom: from }], baliDate(), legacy);
  await tx
    .update(owners)
    .set({ commissionPct: now === null ? null : now.toFixed(4), status: sql`case when ${owners.status} = 'onboarding' then 'active' else ${owners.status} end`, updatedAt: new Date() })
    .where(eq(owners.id, a.ownerId));

  if (a.freeNights === null) return;
  // Without a limit the owner pays only the service charge, which already has cleaning and utilities.
  const nights = { freeNightsPerYear: a.freeNights, ...(isUnlimited(a.freeNights) ? { operationalCostModel: "none", fixedOperationalCostMinor: null } : {}) };
  const homes = await tx.select({ id: villas.id, code: villas.unitCode, projectId: villas.projectId }).from(ownerAgreementVillas).innerJoin(villas, eq(villas.id, ownerAgreementVillas.villaId)).where(eq(ownerAgreementVillas.agreementId, a.id));
  const policies = await tx.select().from(ownerStayPolicies).where(and(eq(ownerStayPolicies.organizationId, a.organizationId), eq(ownerStayPolicies.status, "active")));
  for (const v of homes) {
    const current = pickApplicablePolicy(policies, v.id, v.projectId);
    const row = policies.find((x) => x.id === current?.id);
    if (row?.villaId === v.id) {
      await tx.update(ownerStayPolicies).set({ ...nights, updatedAt: new Date() }).where(eq(ownerStayPolicies.id, row.id));
    } else {
      // The villa follows a wider rule: keep everything in it except the number of nights.
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = row ?? ({} as Partial<NonNullable<typeof row>>);
      await tx.insert(ownerStayPolicies).values({ ...rest, organizationId: a.organizationId, projectId: v.projectId, villaId: v.id, policyName: `${v.code}, agreement ${a.number}`, ...nights, status: "active" });
    }
  }
}

const nameSchema = z.string().trim().min(3, "Write your full name.").max(160);

/** The owner says yes, signed in to their own cabinet. */
export async function confirmAgreementAction(input: { id: string; name: string; termsHash: string; agreed: boolean }): Promise<Result> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return no(auth.error);
  const name = nameSchema.safeParse(input.name);
  if (!name.success) return no(name.error.issues[0].message);
  if (input.agreed !== true) return no("Tick that you have read the agreement and accept it.");
  if (!z.string().uuid().safeParse(input.id).success) return no("Agreement not found.");
  const { ip, userAgent } = await readRequestCtx();
  let sent: AgreementRow | null = null;
  const done = await together(async (tx) => {
    const [a] = await tx.select().from(ownerAgreements).where(and(eq(ownerAgreements.id, input.id), eq(ownerAgreements.ownerId, auth.ownerId))).for("update");
    if (!a || a.status === "draft") throw new Refused("This agreement was taken back to be changed. You will see the new version here.");
    if (a.status === "confirmed") throw new Refused("This agreement is confirmed already.");
    if (a.termsHash !== input.termsHash) throw new Refused("The agreement has changed since you opened it. Reload the page and read it again.");
    await refuseClash(tx, a);
    await tx
      .update(ownerAgreements)
      .set({ status: "confirmed", confirmedAt: new Date(), confirmedVia: "cabinet", confirmedName: name.data, confirmedBy: auth.appUserId, signedOn: baliDate(), confirmedIp: ip, confirmedUserAgent: userAgent, updatedAt: new Date() })
      .where(eq(ownerAgreements.id, a.id));
    if (a.documentId) await tx.update(documents).set({ signedAt: new Date() }).where(eq(documents.id, a.documentId));
    await putInForce(tx, a, auth.appUserId);
    await recordAuditEvent({ organizationId: a.organizationId, actorUserId: auth.appUserId, action: "owner.agreement.confirm", entityType: "owner", entityId: a.ownerId, after: { agreement: a.number, via: "cabinet", name: name.data, termsHash: a.termsHash } }, { tx });
    sent = a;
  });
  if (!done.ok) return done;
  const a = sent as unknown as AgreementRow;
  await queueNotification({
    recipientType: "role", organizationId: a.organizationId, channel: "in_app", templateKey: "owner_agreement.confirmed", title: `Agreement ${a.number} is confirmed`, body: `${name.data} confirmed the management agreement in the owner cabinet.`,
    payload: { role: "director", recipientRole: "director", agreementId: a.id }, priority: "normal", dedupeKey: `owner_agreement.confirmed:${a.id}`,
  }).catch(() => null);
  refresh(a.ownerId);
  return done;
}

const paperSchema = z.object({ id: z.string().uuid(), name: nameSchema, signedOn: day });

/** A paper copy was signed. The signed scan becomes the file of the agreement. */
export async function confirmOnPaperAction(form: FormData): Promise<Result> {
  const { organizationId, by } = await staff();
  const p = paperSchema.safeParse({ id: form.get("id"), name: form.get("name"), signedOn: form.get("signedOn") });
  if (!p.success) return no(p.error.issues[0]?.message ?? "Check the form.");
  const d = p.data;
  if (d.signedOn > baliDate()) return no("The date of signing cannot be in the future.");
  let ownerId = "";
  let old: string | null = null;
  let fresh: string | null = null;
  const done = await together(async (tx) => {
    const a = await locked(tx, organizationId, d.id);
    if (a.status === "confirmed") throw new Refused("This agreement is confirmed already.");
    const file = await readFile(form);
    if (!file) throw new Refused("Add the scan of the signed agreement.");
    await refuseClash(tx, a);
    const linked = await attach(organizationId, by, a, file, true);
    fresh = linked.documentId;
    old = a.documentId;
    const signed = { ...a, ...linked };
    const terms = a.terms ? { ...a.terms, file: { name: file.name, sha256: linked.documentSha256 } } : null;
    await tx.update(ownerAgreements).set(linked).where(eq(ownerAgreements.id, a.id));
    const frozen = terms ? { terms, termsHash: hashTerms(terms) } : await freeze(tx, signed);
    await tx.update(documents).set({ visibleToOwner: true, signedAt: new Date(`${d.signedOn}T00:00:00Z`) }).where(eq(documents.id, linked.documentId));
    await tx
      .update(ownerAgreements)
      .set({ ...frozen, status: "confirmed", confirmedAt: new Date(), confirmedVia: "paper", confirmedName: d.name, confirmedBy: by, signedOn: d.signedOn, updatedAt: new Date() })
      .where(eq(ownerAgreements.id, a.id));
    await putInForce(tx, a, by);
    await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.agreement.confirm", entityType: "owner", entityId: a.ownerId, after: { agreement: a.number, via: "paper", name: d.name, signedOn: d.signedOn, termsHash: frozen.termsHash } }, { tx });
    ownerId = a.ownerId;
  });
  if (!done.ok) {
    if (fresh) await deleteDocument(fresh, organizationId).catch(() => null);
    return done;
  }
  if (old) await deleteDocument(old, organizationId).catch(() => null);
  refresh(ownerId);
  return done;
}

export async function endAgreementAction(input: { id: string; lastDay: string; reason: string }): Promise<Result> {
  const { organizationId, by } = await staff();
  if (!day.safeParse(input.lastDay).success) return no("Enter the last day of the agreement.");
  const reason = String(input.reason ?? "").trim().slice(0, 1000);
  if (reason.length < 3) return no("Write why the agreement ends.");
  let ownerId = "";
  const done = await together(async (tx) => {
    const a = await locked(tx, organizationId, input.id);
    if (a.status !== "confirmed") throw new Refused("Only a confirmed agreement can be ended.");
    if (input.lastDay < a.startsOn) throw new Refused("The last day is before the agreement starts.");
    if (a.endsOn && input.lastDay > a.endsOn) throw new Refused(`This agreement runs out on ${a.endsOn} by itself.`);
    await tx.update(ownerAgreements).set({ terminatedOn: input.lastDay, terminationReason: reason, updatedAt: new Date() }).where(eq(ownerAgreements.id, a.id));
    await recordAuditEvent({ organizationId, actorUserId: by, action: "owner.agreement.end", entityType: "owner", entityId: a.ownerId, before: { terminatedOn: a.terminatedOn }, after: { agreement: a.number, terminatedOn: input.lastDay, reason } }, { tx });
    ownerId = a.ownerId;
  });
  if (done.ok) refresh(ownerId);
  return done;
}
