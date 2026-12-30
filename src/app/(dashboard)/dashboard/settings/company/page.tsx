import { StateDot, WorkHead } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getInvoiceSettings } from "@/lib/development/server/invoice-settings";
import { INVOICE_SETTINGS_FIELDS, INVOICE_SETTINGS_PERMISSION, PARTY_FIELDS } from "@/lib/development/invoice-settings-pure";
import { CompanyForm } from "./form";

export const metadata = { title: "Our company" };
export const dynamic = "force-dynamic";

export default async function CompanyPage() {
  if (!hasPermission(await getCurrentUserContext(), INVOICE_SETTINGS_PERMISSION)) return <CabinetGate cabinet="Our company" />;
  const saved = await getInvoiceSettings(await requireOrgId());
  const initial = Object.fromEntries([...INVOICE_SETTINGS_FIELDS, ...PARTY_FIELDS].map((f) => [f, saved?.[f] ?? ""]));
  const ready = Boolean(saved?.legalName && saved.signatoryName);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Our company" lead="The Indonesian company that signs agreements with villa owners and receives their payments." />
      <p>
        <StateDot tone={ready ? "ok" : "warn"}>{ready ? "Ready to sign agreements" : "Agreements need the legal name and the person who signs"}</StateDot>
      </p>
      <CompanyForm initial={initial} />
    </div>
  );
}
