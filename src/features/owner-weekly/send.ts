import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { ownerWeeklySummaries } from "@/lib/db/schema/owner-notification-prefs";
import { sendEmail } from "@/features/email/send";
import type { EmailTemplate, RenderedEmail, SendEmailResult } from "@/features/email/templates/types";
import { getWorkTools } from "@/features/workspace/tools";
import { baliDate } from "@/features/availability/villa-availability";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { getWhatsAppProviderForOrg, loadOrgWhatsAppCredentials } from "@/lib/whatsapp/org-credentials";
import { normalisePhone } from "@/lib/whatsapp/providers/types";
import { safeErrorText } from "@/lib/channel-manager/delivery/transport";
import { logger } from "@/lib/observability/logger";
import { orgOfOwner, ownedRow } from "@/lib/tenancy/row-owner";
import { weeklyContent } from "./figures";
import { languageOf, lastWeekStart, renderWeekly, whatsappTemplateCode, whatsappVariables, type Language, type WeeklyContent } from "./weekly-pure";

/**
 * One row per owner and week. Whoever creates the row sends it, so a repeated or a
 * second parallel run sends nothing. A send whose outcome we never learned is left
 * for a person.
 */

export type ChannelOutcome = { status: "sent" | "failed" | "off"; reason?: string };
export interface WhatsAppMessage {
  to: string;
  template: string;
  variables: Record<string, string>;
  language: Language;
}
export interface Senders {
  email(to: string, mail: RenderedEmail): Promise<SendEmailResult>;
  whatsapp(organizationId: string, message: WhatsAppMessage): Promise<ChannelOutcome>;
}

const template: EmailTemplate<RenderedEmail> = { key: "owner_weekly_summary", render: (mail) => mail };

export const liveSenders: Senders = {
  email: (to, mail) => sendEmail(to, template, mail),
  async whatsapp(organizationId, m) {
    const credentials = await loadOrgWhatsAppCredentials(organizationId);
    const provider = await getWhatsAppProviderForOrg(organizationId);
    if (!credentials || provider.name === "dry_run") return { status: "off", reason: "WhatsApp is not connected." };
    const res = await provider.sendTemplateMessage({ fromPhone: credentials.fromNumber, toPhone: m.to, templateKey: m.template, variables: m.variables, language: m.language });
    return res.status === "failed" ? { status: "failed", reason: res.errorReason ?? "WhatsApp refused the message." } : { status: "sent" };
  },
};

const UNKNOWN = "We cannot tell whether it was sent. Ask the owner before sending it again.";
const STUCK_MINUTES = 15;

interface Recipient {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  language: string | null;
  wanted: boolean;
}

/** Owners of this company who hold a villa or a share today. */
export async function weeklyRecipients(organizationId: string, today = baliDate()): Promise<Recipient[]> {
  return rowsOf<Recipient>(
    await requireDb().execute(sql`
      select o.id, o.display_name as name, o.email, o.phone, pr.language, coalesce(pr.weekly_summary, true) as wanted
        from owners o
        left join owner_notification_prefs pr on pr.owner_id = o.id
       where o.status = 'active' and ${ownedRow(sql`o.organization_id`, organizationId, orgOfOwner(sql`o.id`))}
         and exists (
           select 1 from ownership_shares s
             left join villas v on v.id = s.villa_id
             join projects p on p.id = coalesce(v.project_id, s.project_id)
            where s.owner_id = o.id and s.status = 'active' and p.organization_id = ${organizationId}::uuid
              and s.starts_on <= ${today}::date and (s.ends_on is null or s.ends_on >= ${today}::date))
       order by o.display_name`),
  );
}

async function templateFor(organizationId: string, lang: Language): Promise<string | null> {
  const [t] = rowsOf<{ name: string }>(
    await requireDb().execute(sql`
      select whatsapp_template_name as name from message_templates
       where organization_id = ${organizationId} and code = ${whatsappTemplateCode(lang)} and status = 'active'
         and whatsapp_template_status = 'approved' and whatsapp_template_name is not null limit 1`),
  );
  return t?.name ?? null;
}

async function viaEmail(mail: RenderedEmail, to: string | null, senders: Senders): Promise<ChannelOutcome> {
  if (!to) return { status: "off", reason: "The owner has no email address." };
  const res = await senders.email(to, mail);
  if (!res.ok) return { status: "failed", reason: res.reason ?? "The email was not accepted." };
  return res.skipped ? { status: "off", reason: "Email sending is not set up." } : { status: "sent" };
}

async function viaWhatsApp(organizationId: string, content: WeeklyContent, lang: Language, phone: string | null, senders: Senders): Promise<ChannelOutcome> {
  const to = phone ? normalisePhone(phone) : "";
  if (to.length < 9) return { status: "off", reason: "The owner has no phone number." };
  const name = await templateFor(organizationId, lang);
  if (!name) return { status: "off", reason: `No approved WhatsApp template (${whatsappTemplateCode(lang)}).` };
  return senders.whatsapp(organizationId, { to, template: name, variables: whatsappVariables(content, lang), language: lang });
}

/** Send the channels of one row that are still `pending`. The caller owns the row. */
async function deliver(organizationId: string, summaryId: string, owner: Recipient, senders: Senders): Promise<void> {
  const db = requireDb();
  const mine = and(eq(ownerWeeklySummaries.id, summaryId), eq(ownerWeeklySummaries.organizationId, organizationId));
  const [row] = await db.select().from(ownerWeeklySummaries).where(mine);
  const content = row.content as WeeklyContent;
  const lang = languageOf(row.language);
  const brand = (await getOrgBranding(organizationId)).displayName;
  const channels = [
    ["email", row.emailStatus, () => viaEmail(renderWeekly(content, lang, owner.name, brand), owner.email, senders)],
    ["whatsapp", row.whatsappStatus, () => viaWhatsApp(organizationId, content, lang, owner.phone, senders)],
  ] as const;
  for (const [channel, status, run] of channels) {
    if (status !== "pending") continue;
    let outcome: ChannelOutcome;
    try {
      outcome = await run();
    } catch (err) {
      logger.error("weekly summary not sent", { area: "owners.weekly", summaryId, channel, error: err instanceof Error ? err.name : "unknown" });
      outcome = { status: "failed", reason: UNKNOWN };
    }
    // Saved at once, so a stop between the two channels loses neither answer. The
    // reason is kept per channel: sending one again must not erase the other's.
    const reason = outcome.reason?.slice(0, 200) ?? null;
    await db.execute(sql`
      update owner_weekly_summaries
         set ${sql.raw(`${channel}_status`)} = ${outcome.status}, sent_at = now(), last_error = ${reason},
             content = content || jsonb_build_object('reasons', coalesce(content->'reasons', '{}'::jsonb) || jsonb_build_object(${channel}::text, ${reason}::text))
       where id = ${summaryId} and organization_id = ${organizationId}`);
  }
}

export interface WeeklyTotals {
  owners: number;
  sent: number;
  failed: number;
}

/** A run that died mid-send leaves `pending` behind: that is for a person. */
async function markStuck(organizationId: string): Promise<void> {
  await requireDb().execute(sql`
    update owner_weekly_summaries
       set email_status = case when email_status = 'pending' then 'failed' else email_status end,
           whatsapp_status = case when whatsapp_status = 'pending' then 'failed' else whatsapp_status end,
           last_error = ${UNKNOWN},
           content = content || jsonb_build_object('reasons', coalesce(content->'reasons', '{}'::jsonb)
             || case when email_status = 'pending' then jsonb_build_object('email', ${UNKNOWN}::text) else '{}'::jsonb end
             || case when whatsapp_status = 'pending' then jsonb_build_object('whatsapp', ${UNKNOWN}::text) else '{}'::jsonb end)
     where organization_id = ${organizationId} and (email_status = 'pending' or whatsapp_status = 'pending')
       and coalesce(sent_at, created_at) < now() - make_interval(mins => ${STUCK_MINUTES})`);
}

export async function sendWeeklyForOrg(organizationId: string, opts: { today?: string; senders?: Senders } = {}): Promise<WeeklyTotals> {
  const totals: WeeklyTotals = { owners: 0, sent: 0, failed: 0 };
  if (!(await getWorkTools(organizationId)).ownerWeekly) return totals;
  const db = requireDb();
  const today = opts.today ?? baliDate();
  const weekStart = lastWeekStart(today);
  await markStuck(organizationId);
  const done = new Set(
    rowsOf<{ id: string }>(await db.execute(sql`select owner_id as id from owner_weekly_summaries where organization_id = ${organizationId} and week_start = ${weekStart}::date`)).map((r) => r.id),
  );
  for (const owner of await weeklyRecipients(organizationId, today)) {
    if (!owner.wanted || done.has(owner.id)) continue;
    try {
      const content = await weeklyContent(organizationId, owner.id, weekStart, today);
      const [row] = await db
        .insert(ownerWeeklySummaries)
        .values({ organizationId, ownerId: owner.id, weekStart, language: languageOf(owner.language), content })
        .onConflictDoNothing()
        .returning({ id: ownerWeeklySummaries.id });
      if (!row) continue;
      totals.owners++;
      await deliver(organizationId, row.id, owner, opts.senders ?? liveSenders);
      const [after] = await db.select().from(ownerWeeklySummaries).where(eq(ownerWeeklySummaries.id, row.id));
      const statuses = [after.emailStatus, after.whatsappStatus];
      totals.sent += statuses.filter((s) => s === "sent").length;
      totals.failed += statuses.filter((s) => s === "failed").length;
    } catch (err) {
      // No row, no claim: the next run tries this owner again.
      totals.failed++;
      logger.error("weekly summary not prepared", { area: "owners.weekly", organizationId, ownerId: owner.id, error: safeErrorText(err) });
    }
  }
  return totals;
}

export interface WeeklySend {
  id: string;
  owner: string;
  weekStart: string;
  email: string;
  whatsapp: string;
  reasons: string | null;
}

export async function listWeeklySends(organizationId: string): Promise<WeeklySend[]> {
  return rowsOf<WeeklySend>(
    await requireDb().execute(sql`
      select w.id, o.display_name as owner, w.week_start::text as "weekStart", w.email_status as email, w.whatsapp_status as whatsapp,
             nullif(concat_ws(' ', 'Email: ' || (w.content->'reasons'->>'email'), 'WhatsApp: ' || (w.content->'reasons'->>'whatsapp')), '') as reasons
        from owner_weekly_summaries w join owners o on o.id = w.owner_id
       where w.organization_id = ${organizationId}
       order by w.week_start desc, o.display_name limit 100`),
  );
}

/** A person asks to try a failed channel again. Claimed first, so two clicks send once. */
export async function retryWeekly(organizationId: string, summaryId: string, channel: "email" | "whatsapp", senders: Senders = liveSenders): Promise<{ ok: true; outcome: string } | { ok: false; error: string }> {
  const db = requireDb();
  const column = channel === "email" ? ownerWeeklySummaries.emailStatus : ownerWeeklySummaries.whatsappStatus;
  const [row] = await db
    .select({ ownerId: ownerWeeklySummaries.ownerId })
    .from(ownerWeeklySummaries)
    .where(and(eq(ownerWeeklySummaries.id, summaryId), eq(ownerWeeklySummaries.organizationId, organizationId)));
  const owner = row && (await weeklyRecipients(organizationId)).find((o) => o.id === row.ownerId);
  if (!owner) return { ok: false, error: "This owner no longer holds a villa with you." };
  if (!owner.wanted) return { ok: false, error: "Weekly summaries are off for this owner." };
  const claimed = await db
    .update(ownerWeeklySummaries)
    .set({ [channel === "email" ? "emailStatus" : "whatsappStatus"]: "pending", sentAt: new Date() })
    .where(and(eq(ownerWeeklySummaries.id, summaryId), eq(ownerWeeklySummaries.organizationId, organizationId), eq(column, "failed")))
    .returning({ id: ownerWeeklySummaries.id });
  if (claimed.length === 0) return { ok: false, error: "It is not waiting to be sent again." };
  await deliver(organizationId, summaryId, owner, senders);
  const [after] = await db.select().from(ownerWeeklySummaries).where(eq(ownerWeeklySummaries.id, summaryId));
  return { ok: true, outcome: channel === "email" ? after.emailStatus : after.whatsappStatus };
}
