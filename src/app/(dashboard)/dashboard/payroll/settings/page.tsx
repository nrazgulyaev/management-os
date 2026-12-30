import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { getOrgPayrollSettings } from "@/features/payroll/services";
import { DEFAULT_STATUTORY_SETTINGS } from "@/features/payroll/statutory";
import { updateOrgPayrollSettingsAction } from "@/features/payroll/actions";
import { OrgPayrollSettingsForm, type OrgPayrollSettingsDefaults } from "./settings-form";

export const metadata = { title: "BPJS and tax" };
export const dynamic = "force-dynamic";

export default async function PayrollSettingsPage() {
  const row = await getOrgPayrollSettings();
  // Pre-fill from the org's saved row, else the researched 2026 defaults.
  const defaults: OrgPayrollSettingsDefaults = row
    ? {
        statutoryEnabled: row.statutoryEnabled,
        jhtEmployerPct: Number(row.jhtEmployerPct),
        jhtEmployeePct: Number(row.jhtEmployeePct),
        jkkEmployerPct: Number(row.jkkEmployerPct),
        jkmEmployerPct: Number(row.jkmEmployerPct),
        jpEmployerPct: Number(row.jpEmployerPct),
        jpEmployeePct: Number(row.jpEmployeePct),
        jpCapMinor: row.jpCapMinor,
        kesehatanEmployerPct: Number(row.kesehatanEmployerPct),
        kesehatanEmployeePct: Number(row.kesehatanEmployeePct),
        kesehatanCapMinor: row.kesehatanCapMinor,
        kesehatanFloorMinor: row.kesehatanFloorMinor,
        pph21Enabled: row.pph21Enabled,
        noNpwpSurchargePct: Number(row.noNpwpSurchargePct),
        currency: row.currency,
      }
    : {
        statutoryEnabled: DEFAULT_STATUTORY_SETTINGS.statutoryEnabled,
        jhtEmployerPct: DEFAULT_STATUTORY_SETTINGS.jhtEmployerPct,
        jhtEmployeePct: DEFAULT_STATUTORY_SETTINGS.jhtEmployeePct,
        jkkEmployerPct: DEFAULT_STATUTORY_SETTINGS.jkkEmployerPct,
        jkmEmployerPct: DEFAULT_STATUTORY_SETTINGS.jkmEmployerPct,
        jpEmployerPct: DEFAULT_STATUTORY_SETTINGS.jpEmployerPct,
        jpEmployeePct: DEFAULT_STATUTORY_SETTINGS.jpEmployeePct,
        jpCapMinor: DEFAULT_STATUTORY_SETTINGS.jpCapMinor,
        kesehatanEmployerPct: DEFAULT_STATUTORY_SETTINGS.kesehatanEmployerPct,
        kesehatanEmployeePct: DEFAULT_STATUTORY_SETTINGS.kesehatanEmployeePct,
        kesehatanCapMinor: DEFAULT_STATUTORY_SETTINGS.kesehatanCapMinor,
        kesehatanFloorMinor: DEFAULT_STATUTORY_SETTINGS.kesehatanFloorMinor,
        pph21Enabled: DEFAULT_STATUTORY_SETTINGS.pph21Enabled,
        noNpwpSurchargePct: DEFAULT_STATUTORY_SETTINGS.noNpwpSurchargePct,
        currency: "IDR",
      };

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payroll", label: "Payroll" }} title="BPJS and tax" lead="How much is added and withheld for every person. The numbers follow the 2026 rules, change them when the law does." />
      <DbStatusNotice />
      <OrgPayrollSettingsForm action={updateOrgPayrollSettingsAction} defaults={defaults} />
    </div>
  );
}
