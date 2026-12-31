import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelAlerts, type ChannelAlertKind } from "@/lib/db/schema/channel-delivery";
import { queueNotification } from "@/features/notifications/services";
import { getWhatsAppProviderForOrg, loadOrgWhatsAppCredentials } from "@/lib/whatsapp/org-credentials";
import { logger } from "@/lib/observability/logger";
import { safeErrorText } from "./transport";

/** One open alert per problem: raising it again only refreshes it. */
export interface AlertInput {
  organizationId: string;
  villaId?: string | null;
  /** Instead of a villa: the type of identical villas it is about. */
  salesTypeId?: string | null;
  channel?: string | null;
  kind: ChannelAlertKind;
  /** What the problem is about; the kind is added in front. */
  key: string;
  title: string;
  detail?: string | null;
}

export async function raiseAlert(a: AlertInput): Promise<void> {
  await requireDb()
    .insert(channelAlerts)
    .values({
      organizationId: a.organizationId,
      villaId: a.villaId ?? null,
      salesTypeId: a.salesTypeId ?? null,
      channel: a.channel ?? null,
      kind: a.kind,
      dedupeKey: `${a.kind}:${a.key}`,
      title: a.title,
      detail: a.detail ?? null,
    })
    .onConflictDoUpdate({
      target: [channelAlerts.organizationId, channelAlerts.dedupeKey],
      targetWhere: isNull(channelAlerts.resolvedAt),
      set: { title: a.title, detail: a.detail ?? null, lastSeenAt: new Date() },
    });
}

export async function resolveAlert(organizationId: string, kind: ChannelAlertKind, key: string): Promise<void> {
  await requireDb()
    .update(channelAlerts)
    .set({ resolvedAt: new Date() })
    .where(
      and(
        eq(channelAlerts.organizationId, organizationId),
        eq(channelAlerts.dedupeKey, `${kind}:${key}`),
        isNull(channelAlerts.resolvedAt),
      ),
    );
}

/** People who may change channels, in this company. */
async function peopleToTell(organizationId: string): Promise<Array<{ id: string; phone: string | null }>> {
  return rowsOf(
    await requireDb().execute(sql`
      select distinct u.id, coalesce(u.whatsapp_phone, u.phone) as phone
        from app_users u
        join user_roles ur on ur.user_id = u.id
        join roles r on r.id = ur.role_id
       where u.organization_id = ${organizationId} and u.status = 'active'
         and r.key in ('super_admin', 'director', 'operations_manager')`),
  );
}

/** Tell people about new alerts: in the app always, in WhatsApp when it is connected. */
export async function notifyNewAlerts(): Promise<number> {
  // Claimed first, so that two workers do not both tell.
  const fresh = await requireDb()
    .update(channelAlerts)
    .set({ notifiedAt: new Date() })
    .where(and(isNull(channelAlerts.notifiedAt), isNull(channelAlerts.resolvedAt)))
    .returning();
  for (const a of fresh) {
    try {
      const body = a.detail ?? "Open Channels to see what to do.";
      const people = await peopleToTell(a.organizationId);
      for (const p of people) {
        await queueNotification({
          organizationId: a.organizationId,
          recipientType: "internal_user",
          recipientId: p.id,
          channel: "in_app",
          templateKey: "channel_alert",
          title: a.title,
          body,
          payload: { href: "/dashboard/channels/status", alertId: a.id },
          priority: a.kind === "double_booking" ? "urgent" : "high",
          dedupeKey: `channel-alert:${a.id}:${p.id}`,
        });
      }
      const creds = await loadOrgWhatsAppCredentials(a.organizationId);
      if (!creds) continue;
      const provider = await getWhatsAppProviderForOrg(a.organizationId);
      for (const phone of new Set(people.flatMap((p) => p.phone ?? []))) {
        await provider.sendMessage({ fromPhone: creds.fromNumber, toPhone: phone, body: `${a.title}\n${body}` });
      }
    } catch (err) {
      logger.error("channel alert not delivered", {
        area: "channel.alerts",
        alertId: a.id,
        error: safeErrorText(err),
      });
    }
  }
  return fresh.length;
}
