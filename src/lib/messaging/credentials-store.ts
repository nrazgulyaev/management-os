"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { appUsers } from "@/lib/db/schema/identity";
import {
  conversationThreads,
  messageTemplates,
  autoResponseRules,
  MESSAGING_CHANNELS,
  type MessagingChannel,
} from "@/lib/db/schema/messaging";

/**
 * Stage 6.P2.F — Messaging credentials store + write actions for
 * threads, templates, and auto-response rules.
 *
 * Mirrors the channel-manager actions pattern from P1.E. Per-org
 * scope via the `ARCONIQUE_DEFAULT` org bootstrap; full multi-tenant
 * routing lands when org-switcher cookie work continues in P5/P6.
 *
 * Credentials live in `oauth_connections` (introduced by migration
 * 0075). Per-channel + per-user grants — operators can connect a
 * personal Gmail OAuth or a shared WhatsApp Meta number; both are
 * keyed by channel + user_id.
 */

// PROD-7: the credential encrypt/decrypt helpers that lived here were
// exported from this "use server" module, i.e. callable as RPCs —
// decryptMessagingCredentials turned any stolen envelope into plaintext
// secrets for an anonymous caller. Credential handling now lives in the
// server-only ./org-credentials module.

// ---------------------------------------------------------------------------
// Thread management
// ---------------------------------------------------------------------------

const updateThreadStatusSchema = z.object({
  threadId: z.string().uuid(),
  status: z.enum(["active", "archived", "spam", "pending_assignment"]),
});

export async function updateThreadStatus(
  input: z.input<typeof updateThreadStatusSchema>,
): Promise<{ ok: boolean; error?: string }> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = updateThreadStatusSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }
  const db = requireDb();
  // TENANCY: scope by org so an internal user in org A cannot mutate org B's
  // thread. conversation_threads.organization_id is NOT NULL (+ indexed).
  const updated = await db
    .update(conversationThreads)
    .set({ status: parsed.data.status, updatedAt: new Date() })
    .where(
      and(
        eq(conversationThreads.id, parsed.data.threadId),
        eq(conversationThreads.organizationId, organizationId),
      ),
    )
    .returning({ id: conversationThreads.id });
  if (updated.length === 0) {
    return { ok: false, error: "Thread not found in your organization" };
  }
  return { ok: true };
}

const assignThreadSchema = z.object({
  threadId: z.string().uuid(),
  userId: z.string().uuid().nullable(),
});

export async function assignThread(
  input: z.input<typeof assignThreadSchema>,
): Promise<{ ok: boolean; error?: string }> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = assignThreadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }
  const db = requireDb();
  // Validate the assignee belongs to the caller's org — `userId` is an
  // arbitrary client-supplied id. app_users.organization_id is NOT NULL.
  if (parsed.data.userId) {
    const [assignee] = await db
      .select({ id: appUsers.id })
      .from(appUsers)
      .where(
        and(
          eq(appUsers.id, parsed.data.userId),
          eq(appUsers.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!assignee) {
      return { ok: false, error: "Assignee not found in your organization" };
    }
  }
  // TENANCY: scope the thread UPDATE by org so the assign cannot cross tenants.
  const updated = await db
    .update(conversationThreads)
    .set({
      assignedToUserId: parsed.data.userId,
      assignedAt: parsed.data.userId ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversationThreads.id, parsed.data.threadId),
        eq(conversationThreads.organizationId, organizationId),
      ),
    )
    .returning({ id: conversationThreads.id });
  if (updated.length === 0) {
    return { ok: false, error: "Thread not found in your organization" };
  }
  return { ok: true };
}

export async function markThreadRead(
  threadId: string,
): Promise<{ ok: boolean; error?: string }> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  // TENANCY: scope by org so a caller can only clear the unread count on a
  // thread that belongs to their organization.
  const updated = await db
    .update(conversationThreads)
    .set({ unreadCount: 0, updatedAt: new Date() })
    .where(
      and(
        eq(conversationThreads.id, threadId),
        eq(conversationThreads.organizationId, organizationId),
      ),
    )
    .returning({ id: conversationThreads.id });
  if (updated.length === 0) {
    return { ok: false, error: "Thread not found in your organization" };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

const createTemplateSchema = z.object({
  code: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9_]+$/, "lowercase letters, digits, underscore only"),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  supportedChannels: z
    .array(
      z.enum(MESSAGING_CHANNELS as unknown as [MessagingChannel, ...MessagingChannel[]]),
    )
    .min(1),
  contentPerChannel: z.record(z.string(), z.string()),
  variables: z.array(z.string()).default([]),
  whatsappTemplateName: z.string().optional(),
});

export async function createMessageTemplate(
  input: z.input<typeof createTemplateSchema>,
): Promise<{ ok: boolean; templateId?: string; error?: string }> {
  await requireInternalUser();
  const parsed = createTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }
  const db = requireDb();
  // TENANCY: stamp the caller's real org, not a hardcoded ARCONIQUE_DEFAULT,
  // so templates land in the authenticated tenant.
  const orgId = await requireOrgId();
  try {
    const [row] = await db
      .insert(messageTemplates)
      .values({
        organizationId: orgId,
        code: parsed.data.code,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        supportedChannels: parsed.data.supportedChannels,
        contentPerChannel: parsed.data.contentPerChannel as never,
        variables: parsed.data.variables,
        whatsappTemplateName: parsed.data.whatsappTemplateName ?? null,
        whatsappTemplateStatus: parsed.data.whatsappTemplateName
          ? "pending"
          : null,
        status: "active",
      })
      .returning({ id: messageTemplates.id });
    return { ok: true, templateId: row.id };
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { ok: false, error: `A template with code "${parsed.data.code}" already exists` };
    }
    console.error("createMessageTemplate failed:", dbErrorText(err));
    return { ok: false, error: "Could not save the template" };
  }
}

export async function archiveMessageTemplate(
  templateId: string,
): Promise<{ ok: boolean; error?: string }> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  // TENANCY: scope by org so an internal user in org A cannot archive org B's
  // template. message_templates.organization_id is NOT NULL (+ indexed).
  const updated = await db
    .update(messageTemplates)
    .set({ status: "archived", updatedAt: new Date() })
    .where(
      and(
        eq(messageTemplates.id, templateId),
        eq(messageTemplates.organizationId, organizationId),
      ),
    )
    .returning({ id: messageTemplates.id });
  if (updated.length === 0) {
    return { ok: false, error: "Template not found in your organization" };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Auto-response rules
// ---------------------------------------------------------------------------

const createRuleSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  channels: z
    .array(
      z.enum(MESSAGING_CHANNELS as unknown as [MessagingChannel, ...MessagingChannel[]]),
    )
    .min(1),
  triggerType: z.enum([
    "keyword",
    "first_message",
    "after_hours",
    "no_response_timeout",
  ]),
  triggerConfig: z.record(z.string(), z.unknown()),
  actionType: z.enum([
    "send_template",
    "send_text",
    "assign_to_user",
    "add_tag",
  ]),
  actionConfig: z.record(z.string(), z.unknown()),
  throttleWindowMinutes: z.number().int().min(0).default(60),
  priority: z.number().int().default(100),
});

export async function createAutoResponseRule(
  input: z.input<typeof createRuleSchema>,
): Promise<{ ok: boolean; ruleId?: string; error?: string }> {
  await requireInternalUser();
  const parsed = createRuleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }
  const db = requireDb();
  // TENANCY: stamp the caller's real org, not a hardcoded ARCONIQUE_DEFAULT,
  // so rules land in the authenticated tenant.
  const orgId = await requireOrgId();
  try {
    const [row] = await db
      .insert(autoResponseRules)
      .values({
        organizationId: orgId,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        channels: parsed.data.channels,
        triggerType: parsed.data.triggerType,
        triggerConfig: parsed.data.triggerConfig as never,
        actionType: parsed.data.actionType,
        actionConfig: parsed.data.actionConfig as never,
        throttleWindowMinutes: parsed.data.throttleWindowMinutes,
        priority: parsed.data.priority,
        isActive: true,
      })
      .returning({ id: autoResponseRules.id });
    return { ok: true, ruleId: row.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "insert failed",
    };
  }
}

export async function setRuleActive(
  ruleId: string,
  isActive: boolean,
): Promise<{ ok: boolean; error?: string }> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  // TENANCY: scope by org so an internal user in org A cannot toggle org B's
  // auto-response rule. auto_response_rules.organization_id is NOT NULL (+ idx).
  const updated = await db
    .update(autoResponseRules)
    .set({ isActive, updatedAt: new Date() })
    .where(
      and(
        eq(autoResponseRules.id, ruleId),
        eq(autoResponseRules.organizationId, organizationId),
      ),
    )
    .returning({ id: autoResponseRules.id });
  if (updated.length === 0) {
    return { ok: false, error: "Rule not found in your organization" };
  }
  return { ok: true };
}
