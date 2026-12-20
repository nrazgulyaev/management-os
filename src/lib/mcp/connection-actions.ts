"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { revokeOrgConnection } from "./oauth";

/** Disconnect a claude.ai (OAuth) connection of THIS org. */
export async function revokeClaudeConnection(grantId: string) {
  let actorId: string | null = null;
  try {
    actorId = (await requirePermission("integrations.write")).appUser?.id ?? null;
  } catch {
    return { ok: false as const, error: "Only an admin with integrations access can disconnect Claude." };
  }
  if (!z.string().uuid().safeParse(grantId).success) return { ok: false as const, error: "Not found" };
  const organizationId = await requireOrgId();
  const ok = await revokeOrgConnection({ organizationId, grantId, by: actorId });
  if (!ok) return { ok: false as const, error: "Not found" };
  await recordAuditEvent({
    organizationId,
    actorUserId: actorId,
    action: "integrations.claude_connector.revoked",
    entityType: "oauth_grant",
    entityId: grantId,
  }).catch(() => undefined);
  revalidatePath("/dashboard/settings/claude-connector");
  revalidatePath("/development-os/settings/api-keys");
  return { ok: true as const };
}
