/**
 * Pure helpers for the procurement approval matrix. Extracted from the
 * server module so tests can import without `server-only`.
 *
 * The approval matrix is operator-configurable (rows in
 * `approval_thresholds`). This helper picks the matching row for a
 * given (threshold_type, amount) tuple and returns the required
 * approver role. Currency conversion is the caller's responsibility —
 * we work in the threshold's native currency.
 */

import { toUsdMinor } from "./po-money-pure";

export type ApprovalRole =
  | "auto_approved"
  | "procurement_manager"
  | "project_manager"
  | "finance_manager"
  | "director"
  | "investor_approval"
  | "reserved_matter";

export type ThresholdType =
  | "purchase_request"
  | "change_order"
  | "budget_overrun"
  | "discount"
  | "distribution"
  | "capital_call"
  | "custom";

export interface ApprovalThresholdRow {
  thresholdType: ThresholdType | string;
  amountMinorMin: bigint;
  amountMinorMax: bigint | null;
  currency: string;
  requiredRole: ApprovalRole | string;
  requiredApproverCount: number;
  isActive: boolean;
}

export interface ApprovalLookupResult {
  requiredRole: ApprovalRole | string;
  requiredApproverCount: number;
  matchedRow: ApprovalThresholdRow | null;
}

/**
 * Find the threshold row that applies to (type, amount, currency).
 * Returns the row whose `[min, max]` envelope contains the amount.
 * `max=null` means no upper bound. When multiple rows match (caller
 * should prevent this via DB constraints), picks the one with the
 * narrowest envelope.
 *
 * If no row matches at all, returns the conservative default —
 * 'director' approval. This is intentional: a missing threshold
 * config should NOT auto-approve.
 */
export function lookupRequiredApproval(args: {
  thresholdType: ThresholdType | string;
  amountMinor: bigint;
  currency: string;
  thresholds: ApprovalThresholdRow[];
}): ApprovalLookupResult {
  const candidates = args.thresholds.filter(
    (t) =>
      t.isActive &&
      t.thresholdType === args.thresholdType &&
      t.currency === args.currency &&
      args.amountMinor >= t.amountMinorMin &&
      (t.amountMinorMax === null || args.amountMinor <= t.amountMinorMax),
  );
  if (candidates.length === 0) {
    return {
      requiredRole: "director",
      requiredApproverCount: 1,
      matchedRow: null,
    };
  }
  // Pick the narrowest envelope. A row with a defined max wins over
  // an open-ended row covering the same range.
  candidates.sort((a, b) => {
    const aSpan =
      a.amountMinorMax === null
        ? Number.MAX_SAFE_INTEGER
        : Number(a.amountMinorMax - a.amountMinorMin);
    const bSpan =
      b.amountMinorMax === null
        ? Number.MAX_SAFE_INTEGER
        : Number(b.amountMinorMax - b.amountMinorMin);
    return aSpan - bSpan;
  });
  const winner = candidates[0];
  return {
    requiredRole: winner.requiredRole,
    requiredApproverCount: winner.requiredApproverCount,
    matchedRow: winner,
  };
}

/**
 * Whether the actor's role satisfies the required role for the given
 * threshold result. Higher roles satisfy lower roles via this fixed
 * hierarchy (auto_approved < project_manager < procurement_manager <
 * finance_manager < director < investor_approval < reserved_matter).
 * Nobody holds the last two as a role: only the company's administrator
 * (super_admin) stands above them, so only the administrator approves there.
 */
const ROLE_RANK: Record<string, number> = {
  auto_approved: 0,
  project_manager: 1,
  procurement_manager: 2,
  finance_manager: 3,
  director: 4,
  investor_approval: 5,
  reserved_matter: 6,
  super_admin: 7,
};

export function isRoleSufficient(
  actorRole: string,
  requiredRole: string,
): boolean {
  const actor = ROLE_RANK[actorRole];
  const required = ROLE_RANK[requiredRole];
  if (actor === undefined || required === undefined) return false;
  return actor >= required;
}

/** May someone with these roles approve what needs `required`? */
export function canApprove(actorRoles: readonly string[], required: string): boolean {
  return required === "auto_approved" || actorRoles.some((r) => isRoleSufficient(r, required));
}

/** Does an approval given at `given` also cover what needs `required`? */
export function approvalCovers(given: string, required: string): boolean {
  return (ROLE_RANK[given] ?? -1) >= (ROLE_RANK[required] ?? Number.MAX_SAFE_INTEGER);
}

const NEEDS: Record<string, string> = {
  project_manager: "a project, procurement or finance manager, a director or the administrator",
  procurement_manager: "a procurement or finance manager, a director or the administrator",
  finance_manager: "a finance manager, a director or the administrator",
  director: "a director or the administrator",
  investor_approval: "the administrator",
  reserved_matter: "the administrator",
};

export const whoApproves = (required: string): string => NEEDS[required] ?? "the administrator";

export const approvalRefusal = (required: string): string =>
  `This amount needs approval by ${whoApproves(required)}. Limits: Settings, Approval thresholds.`;

/**
 * The role an amount needs. Limits in the amount's own currency win; otherwise
 * the amount is converted to USD (`fx` = currency per 1 USD).
 *   - the amount is not known: a director;
 *   - there is no rate to convert with: the strictest role of this type.
 */
export function requiredRoleFor(args: {
  thresholds: ApprovalThresholdRow[];
  type: ThresholdType;
  amountMinor: bigint | null;
  currency: string;
  fx: number | null;
}): string {
  if (args.amountMinor === null) return "director";
  const amount = args.amountMinor < 0n ? -args.amountMinor : args.amountMinor;
  const tiers = args.thresholds.filter((t) => t.isActive && t.thresholdType === args.type);
  const look = (amountMinor: bigint, currency: string) =>
    lookupRequiredApproval({ thresholdType: args.type, amountMinor, currency, thresholds: tiers }).requiredRole;
  if (args.currency === "USD" || tiers.some((t) => t.currency === args.currency)) return look(amount, args.currency);
  if (args.fx && args.fx > 0) return look(toUsdMinor(amount, args.currency, args.fx), "USD");
  return tiers.reduce((top, t) => (approvalCovers(top, t.requiredRole) ? top : t.requiredRole), "director" as string);
}
