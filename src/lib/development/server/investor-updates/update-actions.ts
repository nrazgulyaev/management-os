"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { aiExecute } from "@/lib/ai/execute";
import { env, isAiConfigured, isAiDryRun } from "@/lib/env";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { sendDevOsEmail } from "@/lib/development/server/email";
import {
  UPDATE_LANGS,
  canApprove,
  canEdit,
  canSend,
  emailBodyToHtml,
  quarterPeriod,
  renderAll,
  renderUpdate,
  unknownNumbers,
  validateBodies,
  type UpdateFacts,
  type UpdateLang,
  type UpdateStatus,
  type UpdateText,
} from "@/lib/development/investor-updates/update-pure";
import { collectFacts, listRecipients } from "./updates";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Quarterly investor update writes. Org + actor come from the session; the
 * project id and update id are re-checked against the org on every call.
 * Only an APPROVED update can be sent, and sending freezes a snapshot —
 * investors read the snapshot, never the editable draft.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const BASE = "/development-os/investor-updates";
const uuid = z.string().uuid();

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
    entityType: "investor_update",
    entityId,
    metadata,
  });
}

interface Own {
  id: string;
  project_id: string;
  status: UpdateStatus;
  facts: UpdateFacts;
  bodies: Record<UpdateLang, UpdateText>;
  period_year: number;
  period_quarter: number;
}

async function own(c: Ctx, id: string): Promise<Own | null> {
  const [r] = rowsOf<Own>(
    await c.db.execute(sql`
      SELECT id, project_id, status, facts, bodies, period_year, period_quarter
        FROM investor_updates WHERE id = ${id} AND organization_id = ${c.organizationId}`),
  );
  return r ?? null;
}

function revalidate(id?: string) {
  revalidatePath(BASE);
  if (id) revalidatePath(`${BASE}/${id}`);
  revalidatePath("/investor-portal/updates");
}

// ---------------------------------------------------------------------------
export async function createUpdateAction(input: unknown): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const parsed = z.object({ projectId: uuid, year: z.coerce.number().int(), quarter: z.coerce.number().int() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick a project, year and quarter." };
  let period;
  try {
    period = quarterPeriod(parsed.data.year, parsed.data.quarter);
  } catch {
    return { ok: false, error: "Invalid period." };
  }
  const c = await ctx();
  const facts = await collectFacts(c.organizationId, parsed.data.projectId, period);
  if (!facts) return { ok: false, error: "Project not found." };
  const bodies = renderAll(facts, (await getOrgBranding(c.organizationId)).displayName);
  const [row] = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      INSERT INTO investor_updates
        (organization_id, project_id, period_year, period_quarter, period_start, period_end, facts, bodies, created_by, updated_by)
      VALUES (${c.organizationId}, ${parsed.data.projectId}, ${period.year}, ${period.quarter}, ${period.start}::date, ${period.end}::date,
              ${JSON.stringify(facts)}::jsonb, ${JSON.stringify(bodies)}::jsonb, ${c.userId}, ${c.userId})
      ON CONFLICT (organization_id, project_id, period_year, period_quarter) DO NOTHING
      RETURNING id`),
  );
  if (!row) return { ok: false, error: `An update for ${period.label} already exists for this project.` };
  await audit(c, "dev.investor_update.created", row.id, { projectId: parsed.data.projectId, period: period.label });
  revalidate(row.id);
  return { ok: true, id: row.id };
});
}

const textSchema = z.object({ title: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(20000) });
const saveSchema = z.object({ id: uuid, bodies: z.object({ en: textSchema, ru: textSchema, id: textSchema }) });

export async function saveUpdateAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Every language needs a title (max 200) and a body (max 20,000 characters)." };
  const c = await ctx();
  const u = await own(c, parsed.data.id);
  if (!u) return { ok: false, error: "Update not found." };
  if (!canEdit(u.status)) return { ok: false, error: "A sent update can't be edited." };
  const next = parsed.data.bodies;
  const changed = UPDATE_LANGS.some((l) => u.bodies[l]?.title !== next[l].title || u.bodies[l]?.body !== next[l].body);
  if (!changed) return { ok: true };
  // Any text change invalidates a previous approval.
  await c.db.execute(sql`
    UPDATE investor_updates
       SET bodies = ${JSON.stringify(next)}::jsonb, status = 'edited',
           approved_by = NULL, approved_at = NULL, updated_by = ${c.userId}, updated_at = now()
     WHERE id = ${u.id} AND organization_id = ${c.organizationId} AND status <> 'sent'`);
  await audit(c, "dev.investor_update.edited", u.id, { wasApproved: u.status === "approved" });
  revalidate(u.id);
  return { ok: true };
});
}

export async function rebuildDraftAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid update." };
  const c = await ctx();
  const u = await own(c, parsed.data.id);
  if (!u) return { ok: false, error: "Update not found." };
  if (!canEdit(u.status)) return { ok: false, error: "A sent update can't be rebuilt." };
  const period = quarterPeriod(u.period_year, u.period_quarter);
  const facts = await collectFacts(c.organizationId, u.project_id, period);
  if (!facts) return { ok: false, error: "Project not found." };
  await c.db.execute(sql`
    UPDATE investor_updates
       SET facts = ${JSON.stringify(facts)}::jsonb, facts_generated_at = now(), bodies = ${JSON.stringify(renderAll(facts, (await getOrgBranding(c.organizationId)).displayName))}::jsonb,
           draft_mode = 'template', ai_note = NULL, status = 'draft', approved_by = NULL, approved_at = NULL,
           updated_by = ${c.userId}, updated_at = now()
     WHERE id = ${u.id} AND organization_id = ${c.organizationId} AND status <> 'sent'`);
  await audit(c, "dev.investor_update.rebuilt", u.id);
  revalidate(u.id);
  return { ok: true };
});
}

export async function deleteDraftAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid update." };
  const c = await ctx();
  const u = await own(c, parsed.data.id);
  if (!u) return { ok: false, error: "Update not found." };
  if (u.status === "sent") return { ok: false, error: "A sent update can't be deleted." };
  await c.db.execute(sql`DELETE FROM investor_updates WHERE id = ${u.id} AND organization_id = ${c.organizationId} AND status <> 'sent'`);
  await audit(c, "dev.investor_update.deleted", u.id);
  revalidate();
  return { ok: true };
});
}

export async function polishWithAiAction(input: unknown): Promise<Result<{ note: string }>> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid, lang: z.enum(["en", "ru", "id"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const c = await ctx();
  const u = await own(c, parsed.data.id);
  if (!u) return { ok: false, error: "Update not found." };
  if (!canEdit(u.status)) return { ok: false, error: "A sent update can't be edited." };
  if (!isAiConfigured() || isAiDryRun()) return { ok: false, error: "AI is not configured — the template draft is kept." };

  const lang = parsed.data.lang;
  const template = renderUpdate(u.facts, lang, (await getOrgBranding(c.organizationId)).displayName);
  const langName = { en: "English", ru: "Russian", id: "Indonesian" }[lang];
  const exec = await aiExecute({
    organizationId: c.organizationId,
    assistantKey: "investor_update_polish",
    triggeredByUserId: c.userId,
    inputSummary: `Investor update polish · ${u.facts.projectName} · ${u.facts.period.label} · ${lang}`,
    messages: [
      {
        role: "system",
        content:
          `You edit a quarterly investor update for a villa-development project. Rewrite the draft in clear, professional ${langName}. ` +
          "Keep every section, keep every number, date and name EXACTLY as written, and never add numbers, dates, claims or facts that are not in the draft. " +
          "Do not use numbered lists. Return only the message body, no title.",
      },
      { role: "user", content: template.body },
    ],
    maxTokens: 1500,
    temperature: 0.2,
    timeoutMs: 40_000,
  });
  if (!exec.ok) return { ok: false, error: `AI unavailable (${exec.message}) — the template draft is kept.` };
  const text = exec.response.content.trim();
  if (!text) return { ok: false, error: "AI returned an empty draft — the template draft is kept." };
  const bad = unknownNumbers(text, template.body + "\n" + template.title);
  if (bad.length) return { ok: false, error: `AI draft rejected: it contains numbers that are not in the data (${bad.slice(0, 5).join(", ")}). The current text is kept.` };

  const bodies = { ...u.bodies, [lang]: { title: u.bodies[lang].title, body: text } };
  const note = `AI-polished (${lang}) — every number checked against the facts.`;
  await c.db.execute(sql`
    UPDATE investor_updates
       SET bodies = ${JSON.stringify(bodies)}::jsonb, draft_mode = 'ai_polish', ai_note = ${note}, status = 'edited',
           approved_by = NULL, approved_at = NULL, updated_by = ${c.userId}, updated_at = now()
     WHERE id = ${u.id} AND organization_id = ${c.organizationId} AND status <> 'sent'`);
  await audit(c, "dev.investor_update.ai_polished", u.id, { lang });
  revalidate(u.id);
  return { ok: true, note };
});
}

export async function approveUpdateAction(input: unknown): Promise<Result> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid update." };
  const c = await ctx();
  if (!c.userId) return { ok: false, error: "Only a signed-in team member can approve." };
  const u = await own(c, parsed.data.id);
  if (!u) return { ok: false, error: "Update not found." };
  if (!canApprove(u.status)) return { ok: false, error: u.status === "sent" ? "Already sent." : "Already approved." };
  if (!validateBodies(u.bodies) || UPDATE_LANGS.some((l) => !u.bodies[l].body.trim() || !u.bodies[l].title.trim())) {
    return { ok: false, error: "Every language needs a title and body before approval." };
  }
  const claimed = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      UPDATE investor_updates SET status = 'approved', approved_by = ${c.userId}, approved_at = now(), updated_by = ${c.userId}, updated_at = now()
       WHERE id = ${u.id} AND organization_id = ${c.organizationId} AND status IN ('draft','edited') RETURNING id`),
  );
  if (!claimed[0]) return { ok: false, error: "The update changed — reload and try again." };
  await audit(c, "dev.investor_update.approved", u.id);
  revalidate(u.id);
  return { ok: true };
});
}

export interface SendSummary {
  recipients: number;
  emailSent: number;
  emailDryRun: number;
  emailFailed: number;
  noEmail: number;
}

export async function sendUpdateAction(input: unknown): Promise<Result<{ summary: SendSummary }>> {
  return userFacing(async () => {
  const parsed = z.object({ id: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid update." };
  const c = await ctx();
  if (!c.userId) return { ok: false, error: "Only a signed-in team member can send." };
  const u = await own(c, parsed.data.id);
  if (!u) return { ok: false, error: "Update not found." };
  if (!canSend(u.status)) return { ok: false, error: "Only an approved update can be sent." };

  const recipients = await listRecipients(c.organizationId, u.project_id);
  if (recipients.length === 0) return { ok: false, error: "No investor has a commitment in this project, so there is nobody to send to." };

  // Atomic claim + frozen snapshot: a second click / retry cannot send twice.
  const snapshot = { bodies: u.bodies, facts: u.facts, frozenAt: new Date().toISOString() };
  const claimed = rowsOf<{ id: string }>(
    await c.db.execute(sql`
      UPDATE investor_updates
         SET status = 'sent', sent_by = ${c.userId}, sent_at = now(), sent_snapshot = ${JSON.stringify(snapshot)}::jsonb,
             updated_by = ${c.userId}, updated_at = now()
       WHERE id = ${u.id} AND organization_id = ${c.organizationId} AND status = 'approved' RETURNING id`),
  );
  if (!claimed[0]) return { ok: false, error: "The update changed or was already sent." };

  const summary: SendSummary = { recipients: recipients.length, emailSent: 0, emailDryRun: 0, emailFailed: 0, noEmail: 0 };
  const base = (env.server.APP_BASE_URL ?? "https://development.arconique.com").replace(/\/+$/, "");
  const link = `${base}/investor-portal/updates/${u.id}`;
  const linkLine: Record<UpdateLang, string> = {
    en: "Read the full update in your investor portal:",
    ru: "Полное обновление — в вашем инвестор-портале:",
    id: "Baca pembaruan lengkap di portal investor Anda:",
  };

  for (const r of recipients) {
    const text = u.bodies[r.lang] ?? u.bodies.en;
    let status: "sent" | "dry_run" | "failed" | "skipped_no_email" = "skipped_no_email";
    let detail: string | null = "No contact email on file — visible in the portal only.";
    if (r.email) {
      const bodyText = `${text.body}\n\n${linkLine[r.lang]} ${link}`;
      const res = await sendDevOsEmail({
        to: r.email,
        toName: r.name,
        subject: text.title,
        bodyText,
        bodyHtml: emailBodyToHtml(bodyText),
        metadata: { triggerEntityType: "investor_update", triggerEntityId: u.id, templateName: "investor_update", organizationId: c.organizationId },
      });
      if (res.status === "sent") { status = "sent"; detail = null; }
      else if (res.status === "dry_run") { status = "dry_run"; detail = "Email not sent: dry-run / email provider not configured."; }
      else { status = "failed"; detail = res.errorReason; }
    }
    if (status === "sent") summary.emailSent++;
    else if (status === "dry_run") summary.emailDryRun++;
    else if (status === "failed") summary.emailFailed++;
    else summary.noEmail++;
    await c.db.execute(sql`
      INSERT INTO investor_update_deliveries (update_id, organization_id, investor_id, language, email_to, email_status, email_detail)
      VALUES (${u.id}, ${c.organizationId}, ${r.id}, ${r.lang}, ${r.email}, ${status}, ${detail})
      ON CONFLICT (update_id, investor_id) DO NOTHING`);
  }

  await audit(c, "dev.investor_update.sent", u.id, { ...summary, projectId: u.project_id });
  revalidate(u.id);
  return { ok: true, summary };
});
}
