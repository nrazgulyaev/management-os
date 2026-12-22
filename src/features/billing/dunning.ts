import "server-only";

import { defaultBrand } from "@/lib/branding/branding-pure";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  billingDunningReminders,
  orgSubscriptions,
} from "@/lib/db/schema/subscriptions";
import { organizations } from "@/lib/db/schema/saas";
import { transitionSubscription } from "@/lib/billing/lifecycle";
import {
  DUNNING_SUSPEND_DAY,
  dueReminderDays,
  dunningMessage,
  shouldSuspendForDunning,
  type SubscriptionStatus,
} from "@/lib/billing/lifecycle-pure";
import { queueNotification } from "@/features/notifications/services";
import { sendDevOsEmail } from "@/lib/development/server/email";

/**
 * Wave 7 — daily dunning sweep for SaaS subscriptions (Stripe-billed tenants).
 *
 * For every org subscription that is past due (`status = 'grace'` with a
 * `past_due_since`) and is NOT an internal/comp org:
 *   - day 0 / 3 / 7  → reminder to the org's admins (in-app + email)
 *   - day >= DUNNING_SUSPEND_DAY → transition to `suspended` (the existing
 *     lockout: access-pure treats `suspended` as locked) + a final notice.
 *
 * Idempotent: each (subscription, past-due episode, stage) is claimed by an
 * INSERT into billing_dunning_reminders (unique index) before anything is
 * sent, so re-running the job — or running it twice a day — never repeats a
 * stage. The clock is injectable (`now`) so the timeline is testable.
 *
 * Honesty: email goes through the app's email sender, which is DRY-RUN unless
 * Resend is configured; the delivery status is stored on the reminder row and
 * in-app notifications are always created.
 */

const ADMIN_ROLE_KEYS = ["super_admin", "director"];

export interface DunningMetrics {
  examined: number;
  reminders: number;
  suspended: number;
  skippedComp: number;
  emailsSent: number;
  emailsDryRun: number;
  emailsFailed: number;
}

/** Active admins (super_admin/director) of ONE organization. */
export async function listOrgAdmins(
  organizationId: string,
): Promise<Array<{ id: string; email: string; fullName: string | null }>> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ id: string; email: string; full_name: string | null }>(
    await db.execute(sql`
      select distinct u.id, u.email, u.full_name
      from app_users u
      join user_roles ur on ur.user_id = u.id
      join roles r on r.id = ur.role_id
      where u.organization_id = ${organizationId}
        and r.key in (${sql.join(ADMIN_ROLE_KEYS.map((k) => sql`${k}`), sql`, `)})
        and u.status = 'active'
    `),
  );
  return rows.map((r) => ({ id: r.id, email: r.email, fullName: r.full_name }));
}

async function sendStage(opts: {
  organizationId: string;
  subscriptionId: string;
  orgName: string;
  stageDay: number;
  pastDueSince: Date;
  suspended: boolean;
}): Promise<{ recipients: number; emailStatus: string }> {
  const msg = dunningMessage(opts.stageDay, opts.orgName, opts.pastDueSince);
  const admins = await listOrgAdmins(opts.organizationId);
  const key = `dunning:${opts.subscriptionId}:${opts.pastDueSince.getTime()}:${opts.stageDay}`;
  let sent = 0;
  let failed = 0;
  for (const a of admins) {
    await queueNotification({
      organizationId: opts.organizationId,
      recipientType: "internal_user",
      recipientId: a.id,
      channel: "in_app",
      templateKey: "billing_dunning",
      title: msg.title,
      body: msg.body,
      priority: msg.priority,
      payload: { href: "/dashboard/billing", stageDay: opts.stageDay },
      dedupeKey: `${key}:${a.id}`,
    });
    if (!a.email) continue;
    try {
      const res = await sendDevOsEmail({
        to: a.email,
        toName: a.fullName ?? undefined,
        subject: msg.title,
        // Arconique billing its own customer: never the customer's white-label.
        brand: defaultBrand(),
        bodyText: `${msg.body}\n\nManage billing: /dashboard/billing`,
        bodyHtml: `<p>${msg.body}</p><p><a href="/dashboard/billing">Open billing</a></p>`,
        metadata: {
          triggerEntityType: "org_subscription",
          triggerEntityId: opts.subscriptionId,
          templateName: "billing_dunning",
          recipientUserId: a.id,
          organizationId: opts.organizationId,
        },
      });
      if (res.status === "sent") sent++;
      else if (res.status !== "dry_run") failed++;
    } catch {
      failed++;
    }
  }
  const emailStatus =
    admins.length === 0
      ? "no_recipients"
      : failed > 0
        ? "failed"
        : sent > 0
          ? "sent"
          : "dry_run";
  return { recipients: admins.length, emailStatus };
}

/** Claim a stage; true = this call owns it (send), false = already done. */
async function claimStage(
  organizationId: string,
  subscriptionId: string,
  pastDueSince: Date,
  stageDay: number,
  kind: "reminder" | "suspension",
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const rows = await db
    .insert(billingDunningReminders)
    .values({ organizationId, subscriptionId, pastDueSince, stageDay, kind })
    .onConflictDoNothing()
    .returning({ id: billingDunningReminders.id });
  return rows.length === 1;
}

/**
 * Run the sweep. `organizationIds` scopes it (a signed-in "run now" only
 * touches its own org; cron passes every active org).
 */
export async function runDunning(
  organizationIds: string[],
  now: Date = new Date(),
): Promise<DunningMetrics> {
  const m: DunningMetrics = {
    examined: 0,
    reminders: 0,
    suspended: 0,
    skippedComp: 0,
    emailsSent: 0,
    emailsDryRun: 0,
    emailsFailed: 0,
  };
  const db = getDb();
  if (!db || organizationIds.length === 0) return m;

  const subs = await db
    .select({
      id: orgSubscriptions.id,
      organizationId: orgSubscriptions.organizationId,
      status: orgSubscriptions.status,
      isInternalComp: orgSubscriptions.isInternalComp,
      pastDueSince: orgSubscriptions.pastDueSince,
      orgName: organizations.name,
    })
    .from(orgSubscriptions)
    .innerJoin(organizations, eq(organizations.id, orgSubscriptions.organizationId))
    .where(
      and(
        eq(orgSubscriptions.status, "grace"),
        inArray(orgSubscriptions.organizationId, organizationIds),
      ),
    );

  for (const s of subs) {
    if (s.isInternalComp) {
      m.skippedComp++;
      continue;
    }
    if (!s.pastDueSince) continue; // grace without a failed payment (trial/period expiry) — not dunning
    m.examined++;

    const done = await db
      .select({ stageDay: billingDunningReminders.stageDay })
      .from(billingDunningReminders)
      .where(
        and(
          eq(billingDunningReminders.subscriptionId, s.id),
          eq(billingDunningReminders.organizationId, s.organizationId),
          eq(billingDunningReminders.pastDueSince, s.pastDueSince),
        ),
      );
    const stages = dueReminderDays(
      s.pastDueSince,
      now,
      done.map((d) => d.stageDay),
    );
    for (const stageDay of stages) {
      if (!(await claimStage(s.organizationId, s.id, s.pastDueSince, stageDay, "reminder"))) continue;
      const r = await sendStage({
        organizationId: s.organizationId,
        subscriptionId: s.id,
        orgName: s.orgName,
        stageDay,
        pastDueSince: s.pastDueSince,
        suspended: false,
      });
      await recordResult(s.id, s.pastDueSince, stageDay, r, m);
      m.reminders++;
    }

    if (shouldSuspendForDunning(s.status as SubscriptionStatus, s.isInternalComp, s.pastDueSince, now)) {
      await transitionSubscription({
        organizationId: s.organizationId,
        subscriptionId: s.id,
        toStatus: "suspended",
        eventType: "suspended",
        actorKind: "cron",
        setColumns: { suspendedAt: now },
        payload: { reason: "dunning", pastDueSince: s.pastDueSince },
      });
      m.suspended++;
      if (await claimStage(s.organizationId, s.id, s.pastDueSince, DUNNING_SUSPEND_DAY, "suspension")) {
        const r = await sendStage({
          organizationId: s.organizationId,
          subscriptionId: s.id,
          orgName: s.orgName,
          stageDay: DUNNING_SUSPEND_DAY,
          pastDueSince: s.pastDueSince,
          suspended: true,
        });
        await recordResult(s.id, s.pastDueSince, DUNNING_SUSPEND_DAY, r, m);
      }
    }
  }
  return m;
}

async function recordResult(
  subscriptionId: string,
  pastDueSince: Date,
  stageDay: number,
  r: { recipients: number; emailStatus: string },
  m: DunningMetrics,
) {
  const db = getDb();
  if (!db) return;
  if (r.emailStatus === "sent") m.emailsSent++;
  else if (r.emailStatus === "dry_run") m.emailsDryRun++;
  else if (r.emailStatus === "failed") m.emailsFailed++;
  await db
    .update(billingDunningReminders)
    .set({ recipients: r.recipients, emailStatus: r.emailStatus })
    .where(
      and(
        eq(billingDunningReminders.subscriptionId, subscriptionId),
        eq(billingDunningReminders.pastDueSince, pastDueSince),
        eq(billingDunningReminders.stageDay, stageDay),
      ),
    );
}
