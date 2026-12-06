"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  assignThread as svcAssignThread,
  markThreadRead as svcMarkThreadRead,
  updateThreadStatus as svcUpdateThreadStatus,
  createMessageTemplate as svcCreateMessageTemplate,
  archiveMessageTemplate as svcArchiveMessageTemplate,
  createAutoResponseRule as svcCreateAutoResponseRule,
  setRuleActive as svcSetRuleActive,
} from "./credentials-store";
import {
  sendOutboundMessage as svcSendOutbound,
} from "./service";
import { requireDb } from "@/lib/db/client";
import { conversationThreads, type MessagingChannel } from "@/lib/db/schema/messaging";
import { and, eq } from "drizzle-orm";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { loadOrgMessagingCredentials } from "./org-credentials";

/**
 * Stage 6.P2.F — Server actions wired to the inbox UI.
 *
 * Thin wrappers over `credentials-store` + `service` exports so the
 * client-side `<form action={…}>` calls have a single, named entry
 * point per UI affordance. Keeps `revalidatePath` calls colocated
 * with the action that mutates state.
 */

export async function markThreadReadAction(threadId: string): Promise<void> {
  await svcMarkThreadRead(threadId);
  revalidatePath("/development-os/inbox");
  revalidatePath(`/development-os/inbox/${threadId}`);
}

export async function assignThreadAction(
  threadId: string,
  userId: string | null,
): Promise<void> {
  await svcAssignThread({ threadId, userId });
  revalidatePath(`/development-os/inbox/${threadId}`);
}

export async function updateThreadStatusAction(
  threadId: string,
  status: "active" | "archived" | "spam" | "pending_assignment",
): Promise<void> {
  await svcUpdateThreadStatus({ threadId, status });
  revalidatePath("/development-os/inbox");
  revalidatePath(`/development-os/inbox/${threadId}`);
}

const sendReplySchema = z.object({
  threadId: z.string().uuid(),
  channel: z.enum([
    "whatsapp",
    "telegram",
    "instagram",
    "facebook_messenger",
    "email",
    "sms",
  ]),
  recipientExternalId: z.string().min(1),
  text: z.string().min(1).max(4000),
  subject: z.string().max(200).optional(),
});

export async function sendReplyAction(formData: FormData): Promise<void> {
  const parsed = sendReplySchema.safeParse({
    threadId: formData.get("threadId"),
    channel: formData.get("channel"),
    recipientExternalId: formData.get("recipientExternalId"),
    text: formData.get("text"),
    subject: formData.get("subject") ?? undefined,
  });
  if (!parsed.success) {
    console.error("sendReplyAction validation:", parsed.error.issues[0]?.message);
    return;
  }
  await requireInternalUser();
  const orgId = await requireOrgId();

  // PROD-7: the caller's OWN org connection (never a global env blob).
  const credentials = await loadOrgMessagingCredentials(
    orgId,
    parsed.data.channel as MessagingChannel,
  );

  const result = await svcSendOutbound({
    organizationId: orgId,
    threadId: parsed.data.threadId,
    channel: parsed.data.channel as MessagingChannel,
    credentials,
    recipientExternalId: parsed.data.recipientExternalId,
    text: parsed.data.text,
    subject: parsed.data.subject,
  });
  revalidatePath(`/development-os/inbox/${parsed.data.threadId}`);
  if (!result.ok) {
    console.error("sendReplyAction send failed:", result.error);
  }
}

// Re-export template + rule actions under the inbox namespace so the
// /development-os/inbox/* pages can import a single module.

const createTemplateFormSchema = z.object({
  // Normalised before validation ("Welcome Inquiry" → "welcome_inquiry"):
  // an upper-case code used to be rejected SILENTLY (PROD-7).
  code: z
    .string()
    .transform((v) => v.trim().toLowerCase().replace(/[\s-]+/g, "_"))
    .pipe(
      z
        .string()
        .min(2, "Code must be at least 2 characters")
        .max(64)
        .regex(/^[a-z0-9_]+$/, "Code: letters, digits and underscore only"),
    ),
  name: z.string().min(1, "Name is required").max(120),
  description: z.string().max(500).optional(),
  supportedChannels: z.string().min(1, "Pick at least one channel"),
  contentPerChannel: z.string().min(1, "Content is required"),
  variables: z.string().optional(),
  whatsappTemplateName: z.string().optional(),
});

export type CreateTemplateFormState =
  | { ok: true; templateId: string }
  | { ok: false; error: string }
  | null;

export async function createTemplateAction(
  _prev: CreateTemplateFormState,
  formData: FormData,
): Promise<CreateTemplateFormState> {
  await requireInternalUser();
  const str = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" && v.trim() !== "" ? v : undefined;
  };
  const parsed = createTemplateFormSchema.safeParse({
    code: str("code") ?? "",
    name: str("name") ?? "",
    description: str("description"),
    supportedChannels: str("supportedChannels") ?? "",
    contentPerChannel: str("contentPerChannel") ?? "",
    variables: str("variables") ?? "",
    whatsappTemplateName: str("whatsappTemplateName"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  let contentPerChannel: Record<string, string>;
  try {
    const raw: unknown = JSON.parse(parsed.data.contentPerChannel);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not an object");
    contentPerChannel = raw as Record<string, string>;
  } catch {
    return {
      ok: false,
      error: 'Content per channel must be a JSON object, e.g. {"whatsapp":"Hi {{guest_name}}"}',
    };
  }
  const supportedChannels = parsed.data.supportedChannels
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean) as MessagingChannel[];
  const variables = (parsed.data.variables ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const r = await svcCreateMessageTemplate({
    code: parsed.data.code,
    name: parsed.data.name,
    description: parsed.data.description,
    supportedChannels,
    contentPerChannel,
    variables,
    whatsappTemplateName: parsed.data.whatsappTemplateName,
  });
  revalidatePath("/development-os/inbox/templates");
  if (!r.ok || !r.templateId) {
    return { ok: false, error: r.error ?? "Could not create the template" };
  }
  return { ok: true, templateId: r.templateId };
}

export async function archiveTemplateAction(templateId: string): Promise<void> {
  await svcArchiveMessageTemplate(templateId);
  revalidatePath("/development-os/inbox/templates");
}

const createRuleFormSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  channels: z.string().min(1),
  triggerType: z.enum([
    "keyword",
    "first_message",
    "after_hours",
    "no_response_timeout",
  ]),
  triggerConfig: z.string().min(1),
  actionType: z.enum([
    "send_template",
    "send_text",
    "assign_to_user",
    "add_tag",
  ]),
  actionConfig: z.string().min(1),
  throttleWindowMinutes: z.coerce.number().int().min(0).default(60),
  priority: z.coerce.number().int().default(100),
});

export async function createAutoResponseRuleAction(
  formData: FormData,
): Promise<void> {
  const parsed = createRuleFormSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description") ?? undefined,
    channels: formData.get("channels"),
    triggerType: formData.get("triggerType"),
    triggerConfig: formData.get("triggerConfig"),
    actionType: formData.get("actionType"),
    actionConfig: formData.get("actionConfig"),
    throttleWindowMinutes: formData.get("throttleWindowMinutes") ?? 60,
    priority: formData.get("priority") ?? 100,
  });
  if (!parsed.success) {
    console.error(
      "createAutoResponseRuleAction validation:",
      parsed.error.issues[0]?.message,
    );
    return;
  }
  let triggerConfig: Record<string, unknown>;
  let actionConfig: Record<string, unknown>;
  try {
    triggerConfig = JSON.parse(parsed.data.triggerConfig) as Record<
      string,
      unknown
    >;
    actionConfig = JSON.parse(parsed.data.actionConfig) as Record<
      string,
      unknown
    >;
  } catch {
    console.error(
      "createAutoResponseRuleAction: triggerConfig + actionConfig must be JSON",
    );
    return;
  }
  const channels = parsed.data.channels
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean) as MessagingChannel[];
  const r = await svcCreateAutoResponseRule({
    name: parsed.data.name,
    description: parsed.data.description,
    channels,
    triggerType: parsed.data.triggerType,
    triggerConfig,
    actionType: parsed.data.actionType,
    actionConfig,
    throttleWindowMinutes: parsed.data.throttleWindowMinutes,
    priority: parsed.data.priority,
  });
  revalidatePath("/development-os/inbox/auto-responses");
  if (!r.ok) console.error("createAutoResponseRuleAction:", r.error);
}

export async function setRuleActiveAction(
  ruleId: string,
  isActive: boolean,
): Promise<void> {
  await svcSetRuleActive(ruleId, isActive);
  revalidatePath("/development-os/inbox/auto-responses");
}

/**
 * Lightweight thread-touch helper — kept here so the thread detail page
 * can call a single import for "load + mark read" semantics.
 */
export async function touchThreadAsRead(threadId: string) {
  // TENANCY: this is an exported "use server" action — a direct endpoint
  // reachable with a client-supplied threadId. Authenticate, then scope the
  // UPDATE by org so a caller can only clear the unread count on a thread in
  // their own organization. conversation_threads.organization_id is NOT NULL.
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  await db
    .update(conversationThreads)
    .set({ unreadCount: 0, updatedAt: new Date() })
    .where(
      and(
        eq(conversationThreads.id, threadId),
        eq(conversationThreads.organizationId, organizationId),
      ),
    );
}
