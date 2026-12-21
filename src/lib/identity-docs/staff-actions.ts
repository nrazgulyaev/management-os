"use server";

/**
 * Staff-side identity-document actions (view / verify / reject / purge /
 * retention settings). Every export is a public RPC: internal user + org are
 * resolved server-side, the client only supplies a document id which is
 * re-verified against the caller's org inside core. Guest documents
 * additionally need the bookings.write permission.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { canManageEntity, requireInternalUser, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  getIdentityDocSubject,
  purgeIdentityDocCore,
  reviewIdentityDocCore,
  saveRetentionPolicy,
  viewIdentityDocCore,
  type IdentityActor,
} from "./core";
import { validateRetentionInput } from "./rules";

const idSchema = z.string().uuid();

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function staff(documentId: string): Promise<Result<{ organizationId: string; actor: IdentityActor }>> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  if (!idSchema.safeParse(documentId).success) return { ok: false, error: "Invalid document." };
  const subject = await getIdentityDocSubject(requireDb(), organizationId, documentId);
  if (!subject) return { ok: false, error: "Document not found." };
  if (subject.subjectType === "guest" && !(await canManageEntity("booking"))) {
    return { ok: false, error: "Not authorised." };
  }
  const h = await headers();
  return {
    ok: true,
    organizationId,
    actor: {
      userId: ctx.appUser?.id ?? null,
      channel: "staff",
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: h.get("user-agent") ?? null,
    },
  };
}

function refresh() {
  revalidatePath("/dashboard/bookings", "layout");
  revalidatePath("/development-os/buyers", "layout");
  revalidatePath("/development-os/investors", "layout");
  revalidatePath("/dashboard/front-office/arrivals");
}

/** Signed URL (60 s) for a staff member to open the file. The view is audited. */
export async function viewIdentityDocAction(
  documentId: string,
): Promise<Result<{ url: string; expiresInSeconds: number }>> {
  const s = await staff(documentId);
  if (!s.ok) return s;
  return viewIdentityDocCore(requireDb(), { organizationId: s.organizationId, documentId, actor: s.actor });
}

export async function reviewIdentityDocAction(
  documentId: string,
  decision: string,
  reason?: string,
): Promise<Result> {
  const s = await staff(documentId);
  if (!s.ok) return s;
  const res = await reviewIdentityDocCore(requireDb(), {
    organizationId: s.organizationId,
    documentId,
    decision: String(decision),
    reason: typeof reason === "string" ? reason : null,
    actor: s.actor,
  });
  refresh();
  return res;
}

export async function purgeIdentityDocAction(documentId: string, reason: string): Promise<Result> {
  const s = await staff(documentId);
  if (!s.ok) return s;
  const res = await purgeIdentityDocCore(requireDb(), {
    organizationId: s.organizationId,
    documentId,
    reason: typeof reason === "string" ? reason : "",
    actor: s.actor,
  });
  refresh();
  return res;
}

/** Per-org retention windows (guests default 30 days after checkout). */
export async function saveIdentityRetentionAction(
  _prev: Result | null,
  formData: FormData,
): Promise<Result> {
  const ctx = await requirePermission("users.write");
  const organizationId = await requireOrgId();
  const v = validateRetentionInput({
    guestDays: formData.get("guestDays"),
    buyerDays: formData.get("buyerDays"),
    investorDays: formData.get("investorDays"),
  });
  if (!v.ok) return v;
  await saveRetentionPolicy(requireDb(), {
    organizationId,
    policy: v.policy,
    actorUserId: ctx.appUser?.id ?? null,
  });
  revalidatePath("/dashboard/operations/identity-retention");
  return { ok: true };
}
