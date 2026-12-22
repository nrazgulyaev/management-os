"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { getDb } from "@/lib/db/client";
import { installStandardSetup } from "@/lib/development/server/standard-setup";
import { installStandardContractSet } from "@/lib/development/server/contract-setup";
import { userFacing } from "@/lib/errors/user-error-pure";

export type InstallStandardSetupResult =
  | {
      ok: true;
      categoriesAdded: number;
      assetTypesAdded: number;
      templatesAdded: number;
      schemesAdded: number;
    }
  | { ok: false; error: string };

/**
 * One-click starter setup for a new Development OS company: the standard
 * cost-category tree, asset types, contract templates and payment schemes. Only missing codes are added, so it is
 * safe to press twice. The company comes from the session, never the client.
 */
export async function installStandardSetupAction(): Promise<InstallStandardSetupResult> {
  return userFacing(async () => {
  let ctx;
  try {
    ctx = await requirePermission("finance.write");
  } catch {
    return { ok: false, error: "You don't have permission to change finance setup." };
  }
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const result = await db.transaction(async (tx) => ({
    ...(await installStandardSetup(tx, organizationId)),
    ...(await installStandardContractSet(tx, organizationId)),
  }));

  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: "devos.standard_setup.install",
    entityType: "organization",
    entityId: organizationId,
    after: result,
  });

  revalidatePath("/development-os/finance/categories");
  revalidatePath("/development-os/asset-types");
  revalidatePath("/development-os/assets");
  revalidatePath("/development-os/contracts/setup");
  revalidatePath("/development-os/reservations");
  return { ok: true, ...result };
});
}
