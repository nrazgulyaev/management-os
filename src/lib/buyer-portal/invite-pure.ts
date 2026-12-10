/**
 * Pure helpers for the buyer-portal invitation flow (no DB, no Supabase),
 * kept separate so they are unit-testable.
 */

/** Normalise an invite email: trimmed + lower-case. */
export function normalizeInviteEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * The link a buyer opens to set their password.
 *
 * `/auth/confirm` verifies the one-time `token_hash` (cross-device safe,
 * no PKCE cookie needed), signs the buyer in for the recovery session and
 * forwards to `/reset-password`, where they choose a password. After that
 * they sign in normally and the sign-in action routes portal-only buyers
 * to /buyer-portal/dashboard.
 */
export function buildBuyerInviteLink(origin: string, hashedToken: string): string {
  const base = origin.replace(/\/+$/, "");
  const qs = new URLSearchParams({
    token_hash: hashedToken,
    type: "recovery",
    next: "/reset-password",
  });
  return `${base}/auth/confirm?${qs.toString()}`;
}

export type InviteConflict =
  | { ok: true }
  | { ok: false; reason: "staff_or_investor_account" | "linked_to_other_buyer" };

/**
 * Whether the login for `email` may be attached to this buyer.
 *
 *  - An email that already has an app_users row is a staff or investor
 *    account; attaching it to a buyer would mix the two identities, so
 *    refuse and ask for another email.
 *  - An auth user that is already the login of a DIFFERENT buyer (in any
 *    organisation) must not be re-pointed: getBuyerSession resolves by
 *    supabase_user_id, so two buyers sharing one login would show one of
 *    them the other's data.
 */
export function checkInviteConflict(args: {
  hasAppUser: boolean;
  otherBuyerIdsForAuthUser: string[];
  buyerId: string;
}): InviteConflict {
  if (args.hasAppUser) return { ok: false, reason: "staff_or_investor_account" };
  if (args.otherBuyerIdsForAuthUser.some((id) => id !== args.buyerId)) {
    return { ok: false, reason: "linked_to_other_buyer" };
  }
  return { ok: true };
}
