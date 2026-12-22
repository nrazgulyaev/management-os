"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { createCommitment } from "@/lib/development/server/commitment-actions";
import { createInvestor } from "@/lib/development/server/investor-actions";
import {
  DEFAULT_PROBABILITY,
  fmtUsdMinor,
  parseUsdToMinor,
  STAGE_LABEL,
  STAGES,
  type Stage,
} from "@/lib/development/capital-raise/capital-raise-pure";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * Capital-raise writes. Org + actor come from the session only. Every
 * client-supplied id (project, prospect, investor, owner) is re-verified
 * against the org. Converting a prospect reuses createCommitment /
 * createInvestor — no money logic is duplicated here.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const BASE = "/development-os/investors/raise";
const uuid = z.string().uuid();
const usd = z.string().trim().min(1).max(24);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}
type Ctx = Awaited<ReturnType<typeof ctx>>;

async function audit(c: Ctx, action: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await recordAuditEvent({
    organizationId: c.organizationId,
    actorUserId: c.userId,
    action,
    entityType: "capital_raise",
    entityId,
    metadata,
  });
}

async function log(c: Ctx, prospectId: string, kind: string, body: string | null) {
  await c.db.execute(sql`
    INSERT INTO capital_raise_activity (organization_id, prospect_id, kind, body, actor_user_id)
    VALUES (${c.organizationId}, ${prospectId}, ${kind}, ${body}, ${c.userId})`);
}

async function ownProject(c: Ctx, projectId: string): Promise<boolean> {
  const [r] = rowsOf<{ id: string }>(
    await c.db.execute(sql`SELECT id FROM projects WHERE id = ${projectId} AND organization_id = ${c.organizationId}`),
  );
  return !!r;
}
async function ownInvestor(c: Ctx, id: string) {
  const [r] = rowsOf<{ id: string; legal_name: string; contact_email: string | null; contact_phone: string | null }>(
    await c.db.execute(sql`
      SELECT id, legal_name, contact_email, contact_phone FROM investors
       WHERE id = ${id} AND organization_id = ${c.organizationId}`),
  );
  return r ?? null;
}
async function ownUser(c: Ctx, id: string): Promise<boolean> {
  const [r] = rowsOf<{ id: string }>(
    await c.db.execute(sql`SELECT id FROM app_users WHERE id = ${id} AND organization_id = ${c.organizationId}`),
  );
  return !!r;
}

interface OwnProspect {
  id: string;
  project_id: string;
  investor_id: string | null;
  prospect_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  amount: string;
  stage: string;
  converted_at: string | null;
}
async function ownProspect(c: Ctx, id: string): Promise<OwnProspect | null> {
  const [r] = rowsOf<OwnProspect>(
    await c.db.execute(sql`
      SELECT id, project_id, investor_id, prospect_name, contact_email, contact_phone,
             amount_usd_minor::text AS amount, stage, converted_at::text
        FROM capital_raise_prospects
       WHERE id = ${id} AND organization_id = ${c.organizationId}`),
  );
  return r ?? null;
}

// ---------------------------------------------------------------------------
const targetSchema = z.object({
  projectId: uuid,
  targetUsd: usd,
  targetCloseDate: isoDate.nullable(),
  notes: z.string().max(4000).nullable(),
});

export async function saveRaiseTargetAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const p = targetSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Check the target amount and date." };
  const c = await ctx();
  const minor = parseUsdToMinor(p.data.targetUsd);
  if (minor === null || minor <= 0n) return { ok: false, error: "Enter the raise target in USD, e.g. 2,500,000." };
  if (!(await ownProject(c, p.data.projectId))) return { ok: false, error: "Project not found." };
  await c.db.execute(sql`
    INSERT INTO capital_raise_targets (organization_id, project_id, target_usd_minor, target_close_date, notes, updated_by)
    VALUES (${c.organizationId}, ${p.data.projectId}, ${minor.toString()}::bigint, ${p.data.targetCloseDate}, ${p.data.notes}, ${c.userId})
    ON CONFLICT (organization_id, project_id) DO UPDATE
      SET target_usd_minor = EXCLUDED.target_usd_minor, target_close_date = EXCLUDED.target_close_date,
          notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  await audit(c, "dev.capital_raise.target_saved", p.data.projectId, { targetUsdMinor: minor.toString() });
  revalidatePath(BASE);
  return { ok: true };
});
}

// ---------------------------------------------------------------------------
const prospectFields = {
  name: z.string().trim().min(1).max(200),
  investorId: uuid.nullable(),
  contactEmail: z.string().trim().email().max(200).nullable(),
  contactPhone: z.string().trim().max(64).nullable(),
  amountUsd: usd,
  probabilityPct: z.number().int().min(0).max(100),
  stage: z.enum(STAGES),
  expectedCloseDate: isoDate.nullable(),
  ownerUserId: uuid.nullable(),
  notes: z.string().max(4000).nullable(),
};
const createSchema = z.object({ projectId: uuid, ...prospectFields });

export async function createProspectAction(input: unknown): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const p = createSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Check the prospect details (name, amount, email, probability)." };
  const c = await ctx();
  const d = p.data;
  const minor = parseUsdToMinor(d.amountUsd);
  if (minor === null || minor <= 0n) return { ok: false, error: "Enter the amount in USD, e.g. 250,000." };
  if (!(await ownProject(c, d.projectId))) return { ok: false, error: "Project not found." };
  let name = d.name;
  let email = d.contactEmail;
  let phone = d.contactPhone;
  if (d.investorId) {
    const inv = await ownInvestor(c, d.investorId);
    if (!inv) return { ok: false, error: "Investor not found." };
    name = inv.legal_name;
    email = email ?? inv.contact_email;
    phone = phone ?? inv.contact_phone;
  }
  if (d.ownerUserId && !(await ownUser(c, d.ownerUserId))) return { ok: false, error: "Owner not found." };
  const owner = d.ownerUserId ?? c.userId;
  const [row] = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      INSERT INTO capital_raise_prospects
        (organization_id, project_id, investor_id, prospect_name, contact_email, contact_phone, amount_usd_minor,
         probability_pct, stage, expected_close_date, owner_user_id, notes, created_by)
      VALUES (${c.organizationId}, ${d.projectId}, ${d.investorId}, ${name}, ${email}, ${phone}, ${minor.toString()}::bigint,
              ${d.probabilityPct}, ${d.stage}, ${d.expectedCloseDate}, ${owner}, ${d.notes}, ${c.userId})
      RETURNING id`),
  );
  await log(c, row.id, "created", `${STAGE_LABEL[d.stage]} · ${fmtUsdMinor(minor)} · ${d.probabilityPct}%`);
  await audit(c, "dev.capital_raise.prospect_created", row.id, { projectId: d.projectId, amountUsdMinor: minor.toString() });
  revalidatePath(BASE);
  return { ok: true, id: row.id };
});
}

const updateSchema = z.object({ id: uuid, ...prospectFields });

export async function updateProspectAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const p = updateSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Check the prospect details." };
  const c = await ctx();
  const d = p.data;
  const cur = await ownProspect(c, d.id);
  if (!cur) return { ok: false, error: "Prospect not found." };
  if (cur.converted_at) return { ok: false, error: "This prospect was converted to a commitment; edit the commitment instead." };
  const minor = parseUsdToMinor(d.amountUsd);
  if (minor === null || minor <= 0n) return { ok: false, error: "Enter the amount in USD." };
  if (d.investorId && !(await ownInvestor(c, d.investorId))) return { ok: false, error: "Investor not found." };
  if (d.ownerUserId && !(await ownUser(c, d.ownerUserId))) return { ok: false, error: "Owner not found." };
  await c.db.execute(sql`
    UPDATE capital_raise_prospects
       SET prospect_name = ${d.name}, investor_id = ${d.investorId}, contact_email = ${d.contactEmail},
           contact_phone = ${d.contactPhone}, amount_usd_minor = ${minor.toString()}::bigint,
           probability_pct = ${d.probabilityPct}, stage = ${d.stage}, expected_close_date = ${d.expectedCloseDate},
           owner_user_id = ${d.ownerUserId}, notes = ${d.notes}, updated_at = now()
     WHERE id = ${d.id} AND organization_id = ${c.organizationId} AND converted_at IS NULL`);
  if (cur.stage !== d.stage) await log(c, d.id, "stage_changed", `${STAGE_LABEL[cur.stage as Stage] ?? cur.stage} → ${STAGE_LABEL[d.stage]}`);
  if (cur.amount !== minor.toString()) await log(c, d.id, "amount_changed", `${fmtUsdMinor(BigInt(cur.amount))} → ${fmtUsdMinor(minor)}`);
  await log(c, d.id, "edited", null);
  await audit(c, "dev.capital_raise.prospect_updated", d.id);
  revalidatePath(BASE);
  return { ok: true };
});
}

const moveSchema = z.object({ id: uuid, stage: z.enum(STAGES), probabilityPct: z.number().int().min(0).max(100).optional() });

export async function moveProspectStageAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const p = moveSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid stage." };
  const c = await ctx();
  const cur = await ownProspect(c, p.data.id);
  if (!cur) return { ok: false, error: "Prospect not found." };
  if (cur.converted_at) return { ok: false, error: "This prospect was already converted to a commitment." };
  if (cur.stage === p.data.stage) return { ok: true };
  const prob = p.data.probabilityPct ?? DEFAULT_PROBABILITY[p.data.stage];
  await c.db.execute(sql`
    UPDATE capital_raise_prospects SET stage = ${p.data.stage}, probability_pct = ${prob}, updated_at = now()
     WHERE id = ${p.data.id} AND organization_id = ${c.organizationId} AND converted_at IS NULL`);
  await log(c, p.data.id, "stage_changed", `${STAGE_LABEL[cur.stage as Stage] ?? cur.stage} → ${STAGE_LABEL[p.data.stage]} (${prob}%)`);
  await audit(c, "dev.capital_raise.stage_changed", p.data.id, { from: cur.stage, to: p.data.stage });
  revalidatePath(BASE);
  return { ok: true };
});
}

const noteSchema = z.object({ id: uuid, body: z.string().trim().min(1).max(2000) });

export async function addProspectNoteAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const p = noteSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "Write a note first." };
  const c = await ctx();
  if (!(await ownProspect(c, p.data.id))) return { ok: false, error: "Prospect not found." };
  await log(c, p.data.id, "note", p.data.body);
  revalidatePath(BASE);
  return { ok: true };
});
}

// ---------------------------------------------------------------------------
const convertSchema = z.object({
  id: uuid,
  profitSharePercent: z.string().trim().regex(/^\d{1,3}(\.\d{1,4})?$/),
  capitalReturnPriority: z.number().int().min(1).max(20).default(1),
  /** Used only when the prospect is not yet an investor. */
  investorType: z.enum(["gp", "lp_private", "lp_institutional", "landowner_jv"]).default("lp_private"),
});

/**
 * Converts a prospect to a real commitment (unsigned offer; KYC gates signing
 * later). Goes through createCommitment (+ createInvestor when the prospect is
 * not yet an investor). The prospect is claimed atomically first so a double
 * click cannot create two commitments.
 */
export async function convertProspectAction(input: unknown): Promise<Result<{ commitmentId: string; commitmentCode: string }>> {
  return userFacing(async () => {
  const p = convertSchema.safeParse(input);
  if (!p.success || Number(p.data.profitSharePercent) > 100) {
    return { ok: false, error: "Enter the profit share as a percentage between 0 and 100." };
  }
  const c = await ctx();
  const cur = await ownProspect(c, p.data.id);
  if (!cur) return { ok: false, error: "Prospect not found." };
  if (cur.converted_at) return { ok: false, error: "Already converted." };
  if (cur.stage === "declined") return { ok: false, error: "A declined prospect cannot be converted." };
  if (!(await ownProject(c, cur.project_id))) return { ok: false, error: "Project not found." };

  // Re-verify an existing investor link still belongs to this org.
  let investorId = cur.investor_id;
  if (investorId && !(await ownInvestor(c, investorId))) return { ok: false, error: "Investor not found." };

  const claimed = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      UPDATE capital_raise_prospects SET converted_at = now(), updated_at = now()
       WHERE id = ${cur.id} AND organization_id = ${c.organizationId} AND converted_at IS NULL AND stage <> 'declined'
       RETURNING id`),
  );
  if (claimed.length !== 1) return { ok: false, error: "Already converted." };

  const release = () =>
    c.db.execute(sql`
      UPDATE capital_raise_prospects SET converted_at = NULL, updated_at = now()
       WHERE id = ${cur.id} AND organization_id = ${c.organizationId} AND commitment_id IS NULL`);

  try {
    if (!investorId) {
      const inv = await createInvestor({
        investorCode: `INV-${randomBytes(4).toString("hex").toUpperCase()}`,
        investorType: p.data.investorType,
        legalName: cur.prospect_name,
        primaryCurrency: "USD",
        reportingLanguage: "en",
        contactEmail: cur.contact_email,
        contactPhone: cur.contact_phone,
        notes: "Created from the capital-raise pipeline.",
      } as Parameters<typeof createInvestor>[0]);
      investorId = inv.id;
      await c.db.execute(sql`
        UPDATE capital_raise_prospects SET investor_id = ${investorId}
         WHERE id = ${cur.id} AND organization_id = ${c.organizationId}`);
    }
    const cm = await createCommitment({
      investorId,
      projectId: cur.project_id,
      commitmentCode: `CR-${randomBytes(5).toString("hex").toUpperCase()}`,
      committedAmountMinor: cur.amount,
      committedCurrency: "USD",
      fxRateAtCommitment: "1",
      profitSharePercent: p.data.profitSharePercent,
      capitalReturnPriority: p.data.capitalReturnPriority,
      notes: "Converted from a capital-raise prospect.",
    });
    await c.db.execute(sql`
      UPDATE capital_raise_prospects SET commitment_id = ${cm.id}, stage = 'committed', probability_pct = 100, updated_at = now()
       WHERE id = ${cur.id} AND organization_id = ${c.organizationId}`);
    await log(c, cur.id, "converted", `Commitment ${cm.commitmentCode} created for ${fmtUsdMinor(BigInt(cur.amount))}`);
    await audit(c, "dev.capital_raise.converted", cur.id, { commitmentId: cm.id, amountUsdMinor: cur.amount });
    revalidatePath(BASE);
    revalidatePath("/development-os/commitments");
    return { ok: true, commitmentId: cm.id, commitmentCode: cm.commitmentCode };
  } catch (e) {
    await release();
    return { ok: false, error: errorText(e, "Could not create the commitment.") };
  }
});
}
