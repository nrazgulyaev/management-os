import "server-only";

import { and, eq } from "drizzle-orm";
import type { requireDb } from "@/lib/db/client";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "@/lib/development/constants/investor-constants";
import { getFXAtDate } from "../fx";
import { companyThresholds } from "./approval-thresholds-store";
import { approvalRefusal, canApprove, requiredRoleFor, type ApprovalThresholdRow, type ThresholdType } from "./approval-helpers";

/**
 * The approval limits, enforced. Limits are kept in USD, most amounts are in
 * rupiah, so an amount in a currency without limits of its own is converted at
 * the latest rate. Nothing here trusts a role or an amount sent by the browser.
 */

type Db = ReturnType<typeof requireDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Who has to approve this amount in this company. NULL = the amount is not known. */
export async function requiredApproval(
  db: Db | Tx,
  organizationId: string,
  type: ThresholdType,
  amountMinor: bigint | null,
  currency: string,
): Promise<string> {
  const thresholds = (await companyThresholds(db, organizationId)) as ApprovalThresholdRow[];
  const known = (SUPPORTED_CURRENCIES as readonly string[]).includes(currency);
  const fx = known ? await getFXAtDate(currency as SupportedCurrency, new Date().toISOString().slice(0, 10)) : null;
  return requiredRoleFor({ thresholds, type, amountMinor, currency, fx });
}

export async function assertMayApprove(
  db: Db | Tx,
  input: { organizationId: string; actorRoles: readonly string[]; type: ThresholdType; amountMinor: bigint | null; currency: string },
): Promise<void> {
  const required = await requiredApproval(db, input.organizationId, input.type, input.amountMinor, input.currency);
  if (!canApprove(input.actorRoles, required)) throw new Error(approvalRefusal(required));
}

/** Roles of a colleague who approved earlier. Someone from another company has none. */
export async function rolesOfColleague(db: Db | Tx, organizationId: string, userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = await db
    .select({ key: roles.key })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(appUsers, eq(appUsers.id, userRoles.userId))
    .where(and(eq(userRoles.userId, userId), eq(appUsers.organizationId, organizationId)));
  return rows.map((r) => r.key);
}
