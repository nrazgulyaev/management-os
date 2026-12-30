"use server";

/**
 * Stage 2 (product separation) — "Add employee", per product.
 *
 * One action for both Management OS and Development OS. The caller picks a
 * role from THEIR product's list (product-staff-roles.ts) and one of two
 * modes:
 *   - "password": the login is created immediately with a temporary password
 *     that is shown to the admin once; the employee must choose their own
 *     password at first sign-in. Works without any email provider.
 *   - "invite":   a one-time invitation link (7 days). Emailed when email is
 *     configured; otherwise the link is returned for the admin to share.
 *
 * Tenancy: the organisation is always the caller's own (never from input);
 * the product must be enabled for that organisation. An email that already
 * has a login (another company) gets a NEW membership row in this company
 * (migration 0199) — grants hang off that row, never the other company's.
 */

import { limitBlockMessage } from "@/lib/billing/entitlements";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb, rowsOf } from "@/lib/db/client";
import { teamInvitations } from "@/lib/db/schema/team-invitations";
import { organizations } from "@/lib/db/schema/saas";
import { appUsers } from "@/lib/db/schema/identity";
import { auditEvents } from "@/lib/db/schema/audit";
import { requirePermission } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { getProductsEnabledForOrg } from "@/features/auth/products-access";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { sendDevOsEmail } from "@/lib/development/server/email";
import { env } from "@/lib/env";
import { linkOrigin } from "@/lib/platform-hosts";
import { findStaffRole, formatTempPassword } from "./product-staff-roles";

const INVITE_EXPIRY_DAYS = 7;

const schema = z.object({
  product: z.enum(["mgmt", "dev"]),
  mode: z.enum(["password", "invite"]),
  email: z.string().trim().email().max(255),
  fullName: z.string().trim().min(1, "Enter the employee's name.").max(200),
  roleOption: z.string().min(1).max(64),
});

export type AddStaffResult =
  | {
      ok: true;
      mode: "password";
      email: string;
      temporaryPassword: string;
      loginUrl: string;
    }
  | {
      ok: true;
      mode: "invite";
      email: string;
      acceptUrl: string;
      emailDelivered: boolean;
    }
  | {
      ok: true;
      /** The email already had a login: added to this company, password untouched. */
      mode: "existing";
      email: string;
      loginUrl: string;
    }
  | { ok: false; error: string };

/** Staff sign in on the address of the system they are added to. */
function baseUrl(product: "mgmt" | "dev"): string {
  return linkOrigin(product === "dev" ? "development" : "management");
}

function emailReallyDelivered(status: string): boolean {
  if (status === "failed") return false;
  const flag = process.env.EMAIL_DRY_RUN;
  const dryRun = flag === undefined || flag === "1" || flag.toLowerCase() === "true";
  if (dryRun) return false;
  return Boolean(env.server.RESEND_API_KEY && env.server.RESEND_FROM_EMAIL);
}

async function findAuthUserId(email: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("auth admin unavailable");
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(error.message);
    const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 1000) return null;
  }
  return null;
}

async function provisionMembership(
  authUserId: string,
  email: string,
  fullName: string,
  orgId: string,
  internalRole: string | null,
  cabinetRole: string | null,
): Promise<string | undefined> {
  const db = requireDb();
  try {
    const res = await db.execute<{ provision_app_user: string }>(
      sql`SELECT public.provision_app_user(
        ${authUserId}::uuid,
        ${email}::text,
        ${fullName}::text,
        ${orgId}::uuid,
        ${internalRole}::text,
        ${cabinetRole}::text
      ) AS provision_app_user`,
    );
    return rowsOf<{ provision_app_user: string }>(res)[0]?.provision_app_user;
  } catch {
    return undefined;
  }
}

export async function addStaffMemberAction(
  input: z.input<typeof schema>,
): Promise<AddStaffResult> {
  const ctx = await requirePermission("users.write");
  const me = await getCurrentAppUser();
  if (!me?.organizationId) return { ok: false, error: "No organisation context." };
  const orgId = me.organizationId;

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const data = parsed.data;
  const email = data.email.toLowerCase();

  const option = findStaffRole(data.product, data.roleOption);
  if (!option) return { ok: false, error: "Unknown role for this product." };
  if (option.adminOnly && !(ctx.isOrgAdmin || ctx.isSuperAdmin)) {
    return { ok: false, error: "Only a company administrator can add another administrator." };
  }

  const products = await getProductsEnabledForOrg(orgId);
  if (!products?.includes(data.product)) {
    return { ok: false, error: "This product is not enabled for your company." };
  }

  const db = requireDb();
  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) return { ok: false, error: "Organisation not found." };

  // Already a member of THIS company → manage them in the list instead.
  const [existing] = await db
    .select({ id: appUsers.id })
    .from(appUsers)
    .where(and(sql`lower(${appUsers.email}) = ${email}`, eq(appUsers.organizationId, orgId)))
    .limit(1);
  if (existing) {
    return {
      ok: false,
      error: "This person is already in your team. Change their role in the list below.",
    };
  }

  const seatBlock = await limitBlockMessage(orgId, "limit.user_seats", {
    action: "addStaffMemberAction",
  });
  if (seatBlock) return { ok: false, error: seatBlock };

  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "Sign-in service is not configured." };
  let existingAuthId: string | null;
  try {
    existingAuthId = await findAuthUserId(email);
  } catch {
    return { ok: false, error: "Could not check the sign-in directory. Try again." };
  }

  // Stage 3 — the person already has an Arconique login (e.g. works for
  // another company too). Add a membership in THIS company to that same
  // login; their password is never touched. They pick the company in the
  // switcher at the top.
  if (existingAuthId) {
    const appUserId = await provisionMembership(
      existingAuthId,
      email,
      data.fullName,
      orgId,
      option.internalRole,
      option.cabinetRole,
    );
    if (!appUserId) {
      return { ok: false, error: "Could not add this person to your company. Try again." };
    }
    await db.insert(auditEvents).values({
      actorUserId: me.id,
      action: "team.member.added_existing_login",
      entityType: "app_user",
      entityId: appUserId,
      after: {
        email,
        product: data.product,
        role_option: option.key,
        internal_role_key: option.internalRole,
        role_key: option.cabinetRole,
        organization_id: orgId,
      },
    });
    revalidateTeamPages();
    return { ok: true, mode: "existing", email, loginUrl: `${baseUrl(data.product)}/login` };
  }

  if (data.mode === "invite") {
    const [pending] = await db
      .select({ id: teamInvitations.id })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.organizationId, orgId),
          eq(teamInvitations.email, email),
          eq(teamInvitations.status, "pending"),
        ),
      )
      .limit(1);
    if (pending) {
      return { ok: false, error: "An invitation for this email is already pending. Resend or revoke it first." };
    }
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    const [row] = await db
      .insert(teamInvitations)
      .values({
        organizationId: orgId,
        email,
        roleKey: option.cabinetRole,
        internalRoleKey: option.internalRole,
        scope: "company_wide",
        scopedProjectId: null,
        ownerId: null,
        invitedByUserId: me.id,
        token,
        status: "pending",
        expiresAt: new Date(now.getTime() + INVITE_EXPIRY_DAYS * 86400 * 1000),
        notes: `Name: ${data.fullName}`,
      })
      .returning({ id: teamInvitations.id });
    const acceptUrl = `${baseUrl(data.product)}/accept-invitation/${encodeURIComponent(token)}`;
    const bodyText =
      `Hi ${data.fullName},\n\n` +
      `You've been added to ${org.name} on Arconique as ${option.label}.\n\n` +
      `Set your password and sign in here:\n${acceptUrl}\n\n` +
      `This link expires in ${INVITE_EXPIRY_DAYS} days.\n\n— Arconique`;
    const sent = await sendDevOsEmail({
      to: email,
      subject: `You're invited to join ${org.name} on Arconique`,
      bodyText,
      bodyHtml: `<p>${bodyText.replace(/\n/g, "<br/>")}</p>`,
      metadata: {
        triggerEntityType: "team_invitation",
        triggerEntityId: row.id,
        templateName: "team_invitation_initial",
      },
    }).catch(() => ({ status: "failed" as const }));
    await db
      .update(teamInvitations)
      .set({ lastEmailSentAt: now, updatedAt: now })
      .where(eq(teamInvitations.id, row.id));
    await db.insert(auditEvents).values({
      actorUserId: me.id,
      action: "team.invitation.created",
      entityType: "team_invitation",
      entityId: row.id,
      after: {
        email,
        product: data.product,
        role_option: option.key,
        internal_role_key: option.internalRole,
        role_key: option.cabinetRole,
        organization_id: orgId,
      },
    });
    revalidateTeamPages();
    return {
      ok: true,
      mode: "invite",
      email,
      acceptUrl,
      emailDelivered: emailReallyDelivered(sent.status),
    };
  }

  // mode === "password": create the login now.
  const temporaryPassword = formatTempPassword(randomBytes(14));
  const created = await admin.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: { full_name: data.fullName },
    app_metadata: { must_change_password: true },
  });
  if (created.error || !created.data.user) {
    return { ok: false, error: "Could not create the login. Try again." };
  }
  const authUserId = created.data.user.id;

  const appUserId = await provisionMembership(
    authUserId,
    email,
    data.fullName,
    orgId,
    option.internalRole,
    option.cabinetRole,
  );
  if (!appUserId) {
    // Roll back the half-created login so the email can be retried.
    await admin.auth.admin.deleteUser(authUserId).catch(() => undefined);
    return { ok: false, error: "Could not set up the employee's access. Nothing was saved — try again." };
  }

  await db.insert(auditEvents).values({
    actorUserId: me.id,
    action: "team.member.created",
    entityType: "app_user",
    entityId: appUserId,
    after: {
      email,
      product: data.product,
      role_option: option.key,
      internal_role_key: option.internalRole,
      role_key: option.cabinetRole,
      organization_id: orgId,
      temporary_password: true,
    },
  });
  revalidateTeamPages();
  return {
    ok: true,
    mode: "password",
    email,
    temporaryPassword,
    loginUrl: `${baseUrl(data.product)}/login`,
  };
}

function revalidateTeamPages() {
  revalidatePath("/dashboard/settings/team");
  revalidatePath("/development-os/settings/users-and-roles");
}
