/**
 * White-label branding — Development OS settings.
 * External surfaces only (investor + buyer portals, emails, PDFs). Same data as the
 * Management OS page: one org_branding row per organization.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { BrandingForm } from "@/components/branding/branding-form";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getOrgBrandingRaw } from "@/lib/branding/branding-queries";

export const metadata: Metadata = { title: "Branding · Settings · Development OS" };
export const dynamic = "force-dynamic";

export default async function DevOsBrandingPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const canEdit = hasPermission(ctx, "branding.manage");
  const row = await getOrgBrandingRaw(orgId);
  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/settings">Settings</Link> / <span>Branding</span>
          </div>
          <h1>White-label branding</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Investors and buyers see your name, logo and colour on their portal, emails and PDF statements.
            Without changes they keep the default Arconique look.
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
    </DevelopmentShell>
  );
}
