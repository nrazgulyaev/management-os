"use client";

import { useState } from "react";
import Link from "next/link";
import { Field } from "@/components/admin/form-shell";
import { WorkCard } from "@/components/dashboard/work-page";
import { SubmitButton } from "@/components/admin/submit-button";
import { MoneyInput } from "@/components/finance/money-input";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import type { ActionResult } from "@/features/projects/actions";

export interface OrgPayrollSettingsDefaults {
  statutoryEnabled: boolean;
  jhtEmployerPct: number;
  jhtEmployeePct: number;
  jkkEmployerPct: number;
  jkmEmployerPct: number;
  jpEmployerPct: number;
  jpEmployeePct: number;
  jpCapMinor: bigint;
  kesehatanEmployerPct: number;
  kesehatanEmployeePct: number;
  kesehatanCapMinor: bigint;
  kesehatanFloorMinor: bigint;
  pph21Enabled: boolean;
  noNpwpSurchargePct: number;
  currency: string;
}

type Pct = [name: string, value: number];

/** One programme: what the company adds and what is taken from the person. */
function Share({ title, note, employer, employee }: { title: string; note: string; employer: Pct; employee?: Pct }) {
  const input = ([name, value]: Pct, who: string) => (
    <label>
      <span>{who}</span>
      <input type="number" step="0.0001" min="0" max="100" name={name} defaultValue={value} aria-label={`${title}, ${who.toLowerCase()}, percent`} />
    </label>
  );
  return (
    <div className="share">
      <div>
        <b>{title}</b>
        <small>{note}</small>
      </div>
      {input(employer, "Company pays")}
      {employee ? input(employee, "Person pays") : <span className="none">Nothing</span>}
    </div>
  );
}

export function OrgPayrollSettingsForm({
  action,
  defaults,
}: {
  action: (prev: ActionResult | null, formData: FormData) => Promise<ActionResult>;
  defaults: OrgPayrollSettingsDefaults;
}) {
  const { state, submitAction } = useModalOrRouteForm<ActionResult>(action);
  const [statutoryEnabled, setStatutoryEnabled] = useState(defaults.statutoryEnabled);

  return (
    <form action={submitAction} className="sheet-form">
      <input type="hidden" name="currency" value={defaults.currency} />
      {state && (
        <p className={state.ok ? "sheet-note" : "sheet-problem"} role="status">
          {state.ok ? "Saved. The next payroll uses these numbers." : state.error}
        </p>
      )}

      <WorkCard title="Switched on for the company">
        <label className="sheet-switch">
          <input type="checkbox" name="statutoryEnabled" value="true" checked={statutoryEnabled} onChange={(e) => setStatutoryEnabled(e.target.checked)} />
          <span>
            <b>Count BPJS and income tax in the payroll</b>
            <small>While this is off, everyone is paid the full salary with nothing withheld, even people who have BPJS switched on.</small>
          </span>
        </label>
        <label className="sheet-switch">
          <input type="checkbox" name="pph21Enabled" value="true" defaultChecked={defaults.pph21Enabled} />
          <span>
            <b>Withhold income tax (PPh 21) every month</b>
            <small>By the monthly TER rates. The yearly recount in December is done by your accountant.</small>
          </span>
        </label>
      </WorkCard>

      <WorkCard title="Shares of the salary" note="Percent, set by law for 2026">
        <div className="shares" role="group" aria-label="Shares of the salary">
          <div className="shares-head" aria-hidden>
            <span>Programme</span>
            <span>Company pays</span>
            <span>Person pays</span>
          </div>
          <Share title="Old age (JHT)" note="No upper limit" employer={["jhtEmployerPct", defaults.jhtEmployerPct]} employee={["jhtEmployeePct", defaults.jhtEmployeePct]} />
          <Share title="Pension (JP)" note="Counted up to the limit below" employer={["jpEmployerPct", defaults.jpEmployerPct]} employee={["jpEmployeePct", defaults.jpEmployeePct]} />
          <Share title="Health (Kesehatan)" note="Counted between the limits below" employer={["kesehatanEmployerPct", defaults.kesehatanEmployerPct]} employee={["kesehatanEmployeePct", defaults.kesehatanEmployeePct]} />
          <Share title="Work accidents (JKK)" note="By risk: 0.24 lowest, 0.54, 0.89, 1.27, 1.74 highest" employer={["jkkEmployerPct", defaults.jkkEmployerPct]} />
          <Share title="Death (JKM)" note="Company only" employer={["jkmEmployerPct", defaults.jkmEmployerPct]} />
        </div>
      </WorkCard>

      <WorkCard title="Limits" note="Check them every year, usually in January and March">
        <div className="sheet-row">
          <MoneyInput label="Highest salary for pension" name="jpCapMinor" currency={defaults.currency} defaultValue={defaults.jpCapMinor} hint="Rp11,086,300 since March 2026. BPJS changes it every March." />
          <MoneyInput label="Highest salary for health" name="kesehatanCapMinor" currency={defaults.currency} defaultValue={defaults.kesehatanCapMinor} hint="Rp12,000,000." />
        </div>
        <div className="sheet-row">
          <MoneyInput
            label="Lowest salary for health (UMK)"
            name="kesehatanFloorMinor"
            currency={defaults.currency}
            defaultValue={defaults.kesehatanFloorMinor}
            hint="Minimum wage of your regency. Bali 2027: Badung 4,900,000, Denpasar 4,787,251, Gianyar 4,651,719.23, Tabanan 4,589,011.78, the rest 4,559,287. Enter 0 if a lower wage may be used."
          />
          <Field label="Extra income tax without a tax number (NPWP), %">
            <input type="number" step="0.0001" min="0" max="100" name="noNpwpSurchargePct" defaultValue={defaults.noNpwpSurchargePct} />
          </Field>
        </div>
      </WorkCard>

      <div className="sheet-foot">
        <Link href="/dashboard/payroll" className="btn btn-secondary">
          Back to payroll
        </Link>
        <SubmitButton variant="accent">Save settings</SubmitButton>
      </div>
    </form>
  );
}
