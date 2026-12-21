/**
 * White-label branding — Management OS settings.
 * External surfaces only (owner/buyer portals, guest stay app, emails, PDFs).
 * Edit access: super_admin / director (`branding.manage`), enforced again in the actions.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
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
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/settings">Settings</Link> / <span>Branding</span>
          </div>
          <h1>White-label branding</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Make the surfaces your owners, buyers and guests see carry your name, logo and colour. Without
            changes, they keep the default Arconique look.
          </p>
        </div>
      </div>
      <Card padding="default">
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
      </Card>
    </div>
  );
}
