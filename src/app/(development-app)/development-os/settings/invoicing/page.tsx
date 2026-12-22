import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getCurrentUserContext, hasPermission, requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { INVOICE_SETTINGS_PERMISSION, missingForSending } from "@/lib/development/invoice-settings-pure";
import { getInvoiceSettings } from "@/lib/development/server/invoice-settings";
import { InvoiceSettingsForm } from "./_form";

export const metadata: Metadata = { title: "Invoicing · Settings · Development OS" };
export const dynamic = "force-dynamic";

export default async function InvoicingSettingsPage() {
  await requireInternalUser();
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const canEdit = hasPermission(ctx, INVOICE_SETTINGS_PERMISSION);
  const settings = await getInvoiceSettings(orgId);
  const missing = missingForSending(settings);
  // Bank details are only shown to the people who may change them.
  const initial = canEdit ? settings : null;
  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/settings">Settings</Link> / <span>Invoicing</span>
          </div>
          <h1>Invoice details</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            The seller and bank account printed on buyer invoices. Empty fields are left off the PDF.
          </p>
        </div>
      </div>
      {missing.length > 0 && (
        <p role="status" className="text-sm text-danger mb-4">
          Invoices cannot be sent yet. Missing: {missing.join(" and ")}.
        </p>
      )}
      <Card padding="default">
        {canEdit ? (
          <InvoiceSettingsForm initial={initial} />
        ) : (
          <p className="text-sm text-ink-3">
            Only company admins, directors and finance managers can view or change invoice details.
          </p>
        )}
      </Card>
    </DevelopmentShell>
  );
}
