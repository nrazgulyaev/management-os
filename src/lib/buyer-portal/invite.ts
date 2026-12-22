import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { buyers } from "@/lib/db/schema/buyers";
import { appUsers } from "@/lib/db/schema/identity";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { authEmailLinkOrigin } from "@/lib/auth/email-link-origin";
import { getRecipientBrand } from "@/lib/branding/recipient-brand";
import { sendDevOsEmail } from "@/lib/development/server/email";
import {
  buildBuyerInviteLink,
  checkInviteConflict,
  normalizeInviteEmail,
} from "./invite-pure";

/**
 * Buyer-portal invitation.
 *
 * Staff press "Invite to portal" on a buyer in Development OS. This:
 *   1. checks the buyer belongs to the caller's organisation;
 *   2. creates (or finds) the buyer's Supabase login for the email;
 *   3. links the login to the buyer and turns portal access on;
 *   4. generates a one-time "set your password" link;
 *   5. emails it (only actually sent when Resend is configured; otherwise
 *      the delivery is logged as dry-run) and ALWAYS returns the link so
 *      staff can copy it into WhatsApp.
 *
 * Server-only (not "use server"): the "use server" adapter in
 * development-os/buyers/[code]/_actions.ts is the only RPC entry point.
 */

const inviteSchema = z.object({
  buyerId: z.string().uuid(),
  email: z.string().email().max(256),
});

export interface BuyerInviteResult {
  /** One-time link that lets the buyer set a password. Expires (Supabase
   *  email-OTP expiry, 1 hour by default) and works once. */
  link: string;
  emailSent: boolean;
  email: string;
}

const CONFLICT_MESSAGES = {
  staff_or_investor_account:
    "This email already belongs to a staff or investor account. Use a different email for the buyer's portal login.",
  linked_to_other_buyer:
    "This email is already the portal login of another buyer. Use a different email.",
} as const;

async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Supabase listUsers failed: ${error.message}`);
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 1000) return null;
  }
  return null;
}

export async function inviteBuyerToPortal(
  input: z.input<typeof inviteSchema>,
): Promise<BuyerInviteResult> {
  const parsed = inviteSchema.parse(input);
  const email = normalizeInviteEmail(parsed.email);

  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();

  // TENANCY — only a buyer of the caller's organisation can be invited.
  const [buyer] = await db
    .select({
      id: buyers.id,
      displayName: buyers.displayName,
      primaryEmail: buyers.primaryEmail,
    })
    .from(buyers)
    .where(and(eq(buyers.id, parsed.buyerId), eq(buyers.organizationId, organizationId)))
    .limit(1);
  if (!buyer) throw new Error("Buyer not found.");

  const admin = getSupabaseAdmin();
  if (!admin) {
    throw new Error(
      "Portal invitations need SUPABASE_SERVICE_ROLE_KEY on the server. Ask the administrator to configure it.",
    );
  }

  const [staffOrInvestor] = await db
    .select({ id: appUsers.id })
    .from(appUsers)
    .where(sql`lower(${appUsers.email}) = ${email}`)
    .limit(1);
  if (staffOrInvestor) throw new Error(CONFLICT_MESSAGES.staff_or_investor_account);

  // Create the login, or reuse the existing one for this email.
  let authUserId: string | null = null;
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { buyer_id: buyer.id, portal: "buyer" },
  });
  if (created.data.user) {
    authUserId = created.data.user.id;
  } else {
    authUserId = await findAuthUserIdByEmail(email);
    if (!authUserId) {
      throw new Error(
        `Could not create the portal login: ${created.error?.message ?? "unknown error"}`,
      );
    }
  }

  const linked = await db
    .select({ id: buyers.id })
    .from(buyers)
    .where(eq(buyers.supabaseUserId, authUserId));
  const conflict = checkInviteConflict({
    hasAppUser: false,
    otherBuyerIdsForAuthUser: linked.map((r) => r.id),
    buyerId: buyer.id,
  });
  if (!conflict.ok) throw new Error(CONFLICT_MESSAGES[conflict.reason]);

  await db
    .update(buyers)
    .set({
      supabaseUserId: authUserId,
      portalAccessEnabled: true,
      portalInvitedAt: new Date(),
      primaryEmail: buyer.primaryEmail ?? email,
      updatedAt: new Date(),
    })
    .where(and(eq(buyers.id, buyer.id), eq(buyers.organizationId, organizationId)));

  // One-time "set your password" link. We build our own URL from the
  // hashed token so it lands on /auth/confirm (server-side verifyOtp) and
  // works on any device, independent of the Supabase email templates.
  const generated = await admin.auth.admin.generateLink({ type: "recovery", email });
  const hashedToken = generated.data?.properties?.hashed_token;
  if (!hashedToken) {
    throw new Error(
      `Access is enabled, but the sign-in link could not be created: ${generated.error?.message ?? "unknown error"}. Try "Invite to portal" again.`,
    );
  }
  const link = buildBuyerInviteLink(await authEmailLinkOrigin(), hashedToken);

  const brand = await getRecipientBrand(organizationId, email);
  const text = [
    `Hello ${buyer.displayName},`,
    ``,
    `${brand.displayName} has opened your Buyer Portal: construction progress of your villa, your payment schedule and your documents in one place.`,
    ``,
    `Open this link to set your password (it works once and expires in about an hour):`,
    link,
    ``,
    `Afterwards, sign in any time at ${(await authEmailLinkOrigin()).replace(/\/+$/, "")}/buyer-portal/login with ${email}.`,
    ``,
    `The ${brand.displayName} team`,
  ].join("\n");
  const esc = (v: string) =>
    v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const html = `<div style="font-family:-apple-system,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px">${text
    .split("\n")
    .map((l) =>
      l === link
        ? `<p><a href="${esc(link)}">Set your password</a></p>`
        : l
          ? `<p style="margin:0 0 8px">${esc(l)}</p>`
          : "<br>",
    )
    .join("")}</div>`;
  const mail = await sendDevOsEmail({
    to: email,
    toName: buyer.displayName,
    brand,
    subject: `Your ${brand.displayName} Buyer Portal access`,
    bodyText: text,
    bodyHtml: html,
    metadata: {
      triggerEntityType: "buyer_portal_access",
      triggerEntityId: buyer.id,
      templateName: "buyer_portal_invite",
      organizationId,
    },
  });

  return { link, emailSent: mail.status === "sent", email };
}

const disableSchema = z.object({ buyerId: z.string().uuid() });

/** Turn the buyer's portal access off (the login stays; it just no longer
 *  resolves to a buyer session). Org-scoped. */
export async function disableBuyerPortalAccess(
  input: z.input<typeof disableSchema>,
): Promise<void> {
  const parsed = disableSchema.parse(input);
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const rows = await db
    .update(buyers)
    .set({ portalAccessEnabled: false, updatedAt: new Date() })
    .where(and(eq(buyers.id, parsed.buyerId), eq(buyers.organizationId, organizationId)))
    .returning({ id: buyers.id });
  if (rows.length === 0) throw new Error("Buyer not found.");
}
