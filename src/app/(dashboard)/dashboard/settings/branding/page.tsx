/**
 * White-label branding — Management OS settings.
 * External surfaces only (owner/buyer portals, guest stay app, emails, PDFs).
 * Edit access: super_admin / director (`branding.manage`), enforced again in the actions.
 */
import type { Metadata } from "next";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { BrandingForm } from "@/components/branding/branding-form";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getOrgBrandingRaw } from "@/lib/branding/branding-queries";

export const metadata: Metadata = { title: "Branding · Settings" };
export const dynamic = "force-dynamic";

export default async function BrandingSettingsPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const canEdit = hasPermission(ctx, "branding.manage");
  const row = await getOrgBrandingRaw(orgId);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Branding" lead="Your name, logo and colour for guests and owners. Until you fill it in, they see Arconique." />
      <WorkCard title="Your company">
        <BrandingForm
          canEdit={canEdit}
          initial={{
            displayName: row?.displayName ?? null,
            logoUrl: row?.logoUrl ?? null,
            logoMime: row?.logoMime ?? null,
            accentHex: row?.accentHex ?? null,
            supportEmail: row?.supportEmail ?? null,
            supportPhone: row?.supportPhone ?? null,
            legalName: row?.legalName ?? null,
            showPoweredBy: row?.showPoweredBy ?? true,
          }}
        />
      </WorkCard>
    </div>
  );
}
