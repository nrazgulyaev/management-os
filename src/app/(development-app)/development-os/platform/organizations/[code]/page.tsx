import { redirect } from "next/navigation";

/**
 * PROD-9 — the Dev OS "Platform" section duplicated Platform OS and crashed
 * (usage) or misled (organizations: "apply migration 0071") for anyone who is
 * not a platform admin. The cross-tenant views live in Platform OS only,
 * behind its PLATFORM_ADMIN_EMAILS gate.
 */
export default async function DevOsOrganizationRedirect({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  redirect(`/platform/${encodeURIComponent(code)}`);
}
