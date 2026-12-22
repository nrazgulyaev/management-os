"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  devNotificationRules,
} from "@/lib/db/schema/sales";
import { DEVELOPMENT_APP_PATH } from "@/lib/development/constants";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { sendDevOsEmail } from "./email";
import {
  getWhatsAppProviderForOrg,
  loadOrgWhatsAppCredentials,
} from "@/lib/whatsapp/org-credentials";
import {
  getNotificationTemplateByName,
  interpolateTemplate,
} from "./notifications";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

const upsertRuleSchema = z.object({
  id: z.string().uuid().optional(),
  ruleName: z.string().min(2).max(120),
  description: z.string().max(2000).optional(),
  triggerEvent: z.enum([
    "milestone_pre_invoice_due",
    "milestone_invoice_due",
    "milestone_overdue",
    "milestone_overdue_critical",
    "reservation_expiring",
    "contract_pending_signature",
    "late_fee_accrued",
    "discount_pending_approval",
    "system_event",
  ]),
  triggerOffsetDays: z.coerce.number().int().min(-365).max(365).default(0),
  recipientType: z.enum([
    "buyer",
    "sales_manager",
    "project_manager",
    "admin",
    "specific_role",
    "specific_user",
  ]),
  recipientRoleKey: z.string().max(80).optional(),
  recipientUserId: z.string().uuid().optional(),
  channel: z.enum(["email", "whatsapp", "sms", "in_app"]),
  templateName: z.string().min(1).max(120),
  isActive: z.coerce.boolean().default(true),
  createdBy: z.string().uuid().optional(),
});

export type UpsertRuleResult =
  | { ok: true; ruleId: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

export async function createNotificationRule(
  formData: FormData,
): Promise<UpsertRuleResult> {
  return userFacing(async () => {
  return upsertNotificationRule(formData, false);
});
}

export async function updateNotificationRule(
  formData: FormData,
): Promise<UpsertRuleResult> {
  return userFacing(async () => {
  return upsertNotificationRule(formData, true);
});
}

async function upsertNotificationRule(
  formData: FormData,
  requireId: boolean,
): Promise<UpsertRuleResult> {
  await requireInternalUser();
  const parsed = upsertRuleSchema.safeParse({
    id: formData.get("id") || undefined,
    ruleName: formData.get("ruleName"),
    description: formData.get("description") || undefined,
    triggerEvent: formData.get("triggerEvent"),
    triggerOffsetDays: formData.get("triggerOffsetDays") ?? 0,
    recipientType: formData.get("recipientType"),
    recipientRoleKey: formData.get("recipientRoleKey") || undefined,
    recipientUserId: formData.get("recipientUserId") || undefined,
    channel: formData.get("channel"),
    templateName: formData.get("templateName"),
    isActive: formData.get("isActive") ?? true,
    createdBy: formData.get("createdBy") || undefined,
  });
  if (!parsed.success) {
    return {
      ok: false,
      error: "Invalid input.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  if (requireId && !parsed.data.id) {
    return { ok: false, error: "Rule ID required for update." };
  }

  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();

  if (parsed.data.id) {
    await db
      .update(devNotificationRules)
      .set({
        ruleName: parsed.data.ruleName,
        description: parsed.data.description ?? null,
        triggerEvent: parsed.data.triggerEvent,
        triggerOffsetDays: parsed.data.triggerOffsetDays,
        recipientType: parsed.data.recipientType,
        recipientRoleKey: parsed.data.recipientRoleKey ?? null,
        recipientUserId: parsed.data.recipientUserId ?? null,
        channel: parsed.data.channel,
        templateName: parsed.data.templateName,
        isActive: parsed.data.isActive,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(devNotificationRules.id, parsed.data.id),
          eq(devNotificationRules.organizationId, organizationId),
        ),
      );
    revalidatePath(`${DEVELOPMENT_APP_PATH}/settings/notifications`);
    return { ok: true, ruleId: parsed.data.id };
  }

  const inserted = await db
    .insert(devNotificationRules)
    .values({
      organizationId,
      ruleName: parsed.data.ruleName,
      description: parsed.data.description ?? null,
      triggerEvent: parsed.data.triggerEvent,
      triggerOffsetDays: parsed.data.triggerOffsetDays,
      recipientType: parsed.data.recipientType,
      recipientRoleKey: parsed.data.recipientRoleKey ?? null,
      recipientUserId: parsed.data.recipientUserId ?? null,
      channel: parsed.data.channel,
      templateName: parsed.data.templateName,
      isActive: parsed.data.isActive,
      createdBy: parsed.data.createdBy ?? null,
    })
    .returning({ id: devNotificationRules.id });
  revalidatePath(`${DEVELOPMENT_APP_PATH}/settings/notifications`);
  return { ok: true, ruleId: inserted[0]?.id ?? "" };
}

export interface TestSendResult {
  ok: boolean;
  /** sent = handed to the provider; dry_run = provider not configured (logged, not sent). */
  status: "sent" | "dry_run" | "failed" | "preview";
  subject?: string;
  body?: string;
  error?: string;
}

const testSendSchema = z.object({
  ruleId: z.string().uuid(),
  /** Email address or WhatsApp number (E.164) depending on the rule channel. */
  to: z.string().trim().min(3).max(200),
});

/**
 * PROD-7 — "Test send" tab. Renders the rule's template with sample values
 * and sends it ONCE to an address the operator types (their own inbox/phone).
 * Replaces the never-called `dispatchNotification` RPC, which accepted an
 * arbitrary recipient with no internal-user check.
 */
export async function sendTestNotification(
  input: z.input<typeof testSendSchema>,
): Promise<TestSendResult> {
  return userFacing(async () => {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = testSendSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, status: "failed", error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const db = getDb();
  if (!db) return { ok: false, status: "failed", error: "Database is not configured." };

  const [rule] = await db
    .select()
    .from(devNotificationRules)
    .where(
      and(
        eq(devNotificationRules.id, parsed.data.ruleId),
        eq(devNotificationRules.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!rule) return { ok: false, status: "failed", error: "Rule not found." };

  const template = await getNotificationTemplateByName(rule.templateName, organizationId);
  if (!template) {
    return { ok: false, status: "failed", error: `Template not found: ${rule.templateName}` };
  }
  const subject = interpolateTemplate(template.subject, TEST_VARIABLES);
  const body = interpolateTemplate(template.bodyText, TEST_VARIABLES);
  const bodyHtml = interpolateTemplate(template.bodyHtml, TEST_VARIABLES);
  const to = parsed.data.to;

  if (rule.channel === "in_app") {
    return { ok: true, status: "preview", subject, body };
  }
  if (rule.channel === "sms") {
    return { ok: false, status: "failed", subject, body, error: "SMS delivery is not available yet." };
  }

  if (rule.channel === "whatsapp") {
    const creds = await loadOrgWhatsAppCredentials(organizationId);
    const provider = await getWhatsAppProviderForOrg(organizationId);
    if (!creds || provider.name === "dry_run") {
      return {
        ok: false,
        status: "dry_run",
        subject,
        body,
        error: "WhatsApp is not connected for this workspace (Settings → WhatsApp).",
      };
    }
    try {
      const sent = await provider.sendMessage({ fromPhone: creds.fromNumber, toPhone: to, body });
      return sent.status === "failed"
        ? { ok: false, status: "failed", subject, body, error: sent.errorReason ?? "WhatsApp send failed" }
        : { ok: true, status: "sent", subject, body };
    } catch (e) {
      return { ok: false, status: "failed", subject, body, error: errorText(e, "WhatsApp send failed") };
    }
  }

  if (!z.string().email().safeParse(to).success) {
    return { ok: false, status: "failed", error: "Enter a valid email address." };
  }
  const result = await sendDevOsEmail({
    to,
    subject: `[TEST] ${subject}`,
    bodyText: body,
    bodyHtml,
    metadata: {
      organizationId,
      triggerEntityType: "test_send",
      triggerEntityId: rule.id,
      ruleId: rule.id,
      templateName: template.templateName,
    },
  });
  revalidatePath(`${DEVELOPMENT_APP_PATH}/settings/notifications`);
  if (result.status === "sent") return { ok: true, status: "sent", subject, body };
  if (result.status === "dry_run") {
    return {
      ok: false,
      status: "dry_run",
      subject,
      body,
      error: "Email provider is not configured (or dry-run is on) — logged, not sent.",
    };
  }
  return { ok: false, status: "failed", subject, body, error: result.errorReason ?? "Email send failed" };
});
}

const TEST_VARIABLES: Record<string, string | number> = {
  milestoneName: "Milestone 2 — Structure",
  unitCode: "A-101",
  dueDate: new Date().toISOString().slice(0, 10),
  daysOverdue: 5,
  daysUntilDue: 3,
  amountFormatted: "USD 25,000",
  villaCode: "A-101",
  daysUntilExpiry: 3,
  expiryDate: new Date().toISOString().slice(0, 10),
};
