"use server";

import { revalidatePath } from "next/cache";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  attachInboxPhotoToPunchItem,
  attachInboxPhotoToSiteReport,
  discardInboxPhoto,
  registerDevPhotoUpload,
  requestDevPhotoUpload,
  type RequestUploadInput,
} from "./dev-photos";

/**
 * Public RPCs. Org and actor always come from the session; the client only
 * supplies ids, which dev-photos.ts re-checks against that org.
 */
async function ctx() {
  const user = await requireInternalUser();
  const orgId = await requireOrgId();
  return { orgId, userId: user.appUser?.id ?? null };
}

export async function requestDevPhotoUploadAction(input: RequestUploadInput) {
  const { orgId, userId } = await ctx();
  return requestDevPhotoUpload(orgId, userId, input);
}

export async function registerDevPhotoUploadAction(input: { uploadId: string }) {
  const { orgId, userId } = await ctx();
  const r = await registerDevPhotoUpload(orgId, userId, input?.uploadId);
  if (r.ok) revalidatePath("/development-os/site-reports/photo-inbox");
  return r;
}

export async function attachInboxPhotoToSiteReportAction(input: { id: string; siteReportId: string }) {
  const { orgId, userId } = await ctx();
  const r = await attachInboxPhotoToSiteReport(orgId, userId, input?.id, input?.siteReportId);
  if (r.ok) { revalidatePath("/development-os/site-reports/photo-inbox"); revalidatePath(`/development-os/site-reports/${input.siteReportId}`); }
  return r;
}

export async function attachInboxPhotoToPunchItemAction(input: { id: string; punchItemId: string; kind?: "before" | "after" }) {
  const { orgId, userId } = await ctx();
  const r = await attachInboxPhotoToPunchItem(orgId, userId, input?.id, input?.punchItemId, input?.kind === "after" ? "after" : "before");
  if (r.ok) revalidatePath("/development-os/site-reports/photo-inbox");
  return r;
}

export async function discardInboxPhotoAction(input: { id: string }) {
  const { orgId, userId } = await ctx();
  const r = await discardInboxPhoto(orgId, userId, input?.id);
  if (r.ok) revalidatePath("/development-os/site-reports/photo-inbox");
  return r;
}
