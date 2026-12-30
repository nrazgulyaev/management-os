"use client";

import { useState } from "react";
import Link from "next/link";
import { Field } from "@/components/admin/form-shell";
import { WorkCard } from "@/components/dashboard/work-page";
import { SubmitButton } from "@/components/admin/submit-button";
import { MoneyInput } from "@/components/finance/money-input";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { THR_HOLIDAY_NAMES } from "@/features/payroll/thr-pure";
import { THR_HOLIDAYS } from "@/lib/db/schema/payroll";
import type { ActionResult } from "@/features/projects/actions";
import { AssignmentEditor, type AssignmentDraft, type TargetOption } from "./assignment-editor";

type CompMode = "salaried" | "per_villa_fixed" | "per_service";
type CostBearer = "owner" | "management" | "shared_pool";

type PtkpStatus = "TK/0" | "TK/1" | "TK/2" | "TK/3" | "K/0" | "K/1" | "K/2" | "K/3";

export interface StaffFormDefaults {
  id?: string;
  fullName?: string;
  roleLabel?: string;
  compMode?: CompMode;
  costBearer?: CostBearer;
  monthlyRateMinor?: bigint;
  perVillaRateMinor?: bigint | null;
  currency?: string;
  allocationScope?: "villa" | "project_pool" | "company";
  villaId?: string | null;
  projectId?: string | null;
  active?: boolean;
  notes?: string | null;
  assignments?: AssignmentDraft[];
  hiredOn?: string | null;
  endedOn?: string | null;
  rateEffectiveFrom?: string | null;
  statutoryEnabled?: boolean;
  ptkpStatus?: PtkpStatus | null;
  noNpwp?: boolean;
  bpjsHealth?: boolean;
  bpjsWork?: boolean;
  bpjsPension?: boolean;
  thrHoliday?: string | null;
}

export interface StaffFormProps {
  mode: "create" | "edit";
  action: (prev: ActionResult | null, formData: FormData) => Promise<ActionResult>;
  villas: TargetOption[];
  projects: TargetOption[];
  cancelHref: string;
  defaults?: StaffFormDefaults;
  /** Whether the org has enabled BPJS/PPh21 (drives the statutory section copy). */
  orgStatutoryEnabled?: boolean;
}

const PTKP_OPTIONS: { value: PtkpStatus; label: string }[] = [
  { value: "TK/0", label: "TK/0: single, no dependents" },
  { value: "TK/1", label: "TK/1: single, 1 dependent" },
  { value: "TK/2", label: "TK/2: single, 2 dependents" },
  { value: "TK/3", label: "TK/3: single, 3 dependents" },
  { value: "K/0", label: "K/0: married, no dependents" },
  { value: "K/1", label: "K/1: married, 1 dependent" },
  { value: "K/2", label: "K/2: married, 2 dependents" },
  { value: "K/3", label: "K/3: married, 3 dependents" },
];

/** Preset role list from STAFF-COST-MODEL.md with sensible default comp_mode + bearer. */
interface RolePreset {
  role: string;
  compMode: CompMode;
  costBearer: CostBearer;
}
const ROLE_PRESETS: RolePreset[] = [
  { role: "Villa/estate manager (dedicated)", compMode: "salaried", costBearer: "owner" },
  { role: "Portfolio/operations manager (multi-complex)", compMode: "salaried", costBearer: "management" },
  { role: "Housekeeper / cleaner", compMode: "salaried", costBearer: "owner" },
  { role: "Pool technician", compMode: "per_villa_fixed", costBearer: "owner" },
  { role: "Gardener / landscaper", compMode: "per_villa_fixed", costBearer: "owner" },
  { role: "Security guard (villa)", compMode: "salaried", costBearer: "owner" },
  { role: "Security (complex)", compMode: "salaried", costBearer: "shared_pool" },
  { role: "Maintenance technician / handyman", compMode: "per_service", costBearer: "owner" },
  { role: "MEP engineer (oversight)", compMode: "salaried", costBearer: "management" },
  { role: "Front-office / concierge", compMode: "salaried", costBearer: "management" },
  { role: "Driver (dedicated)", compMode: "salaried", costBearer: "owner" },
  { role: "Laundry", compMode: "per_service", costBearer: "owner" },
  { role: "Chef / cook (dedicated)", compMode: "salaried", costBearer: "owner" },
  { role: "Accountant / bookkeeper", compMode: "salaried", costBearer: "management" },
  { role: "IT / network", compMode: "per_service", costBearer: "management" },
];

const COMP_MODES: { value: CompMode; label: string; hint: string }[] = [
  { value: "salaried", label: "Monthly salary", hint: "The same amount every month" },
  { value: "per_villa_fixed", label: "By villa", hint: "A fixed amount for each villa they look after" },
  { value: "per_service", label: "By job", hint: "Paid for each job, not in the monthly payroll" },
];
const COST_BEARERS: { value: CostBearer; label: string; hint: string }[] = [
  { value: "owner", label: "Villa owner", hint: "Shown on the owner's statement at cost" },
  { value: "management", label: "Our company", hint: "Our own expense, owners do not see it" },
  { value: "shared_pool", label: "All owners together", hint: "Split between the owners of the complex" },
];

function Choice<T extends string>({ name, legend, value, options, onChange }: { name: string; legend: string; value: T; options: { value: T; label: string; hint: string }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="pick-one">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>
            <b>{o.label}</b>
            <small>{o.hint}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function StaffForm({
  mode,
  action,
  villas,
  projects,
  cancelHref,
  defaults,
  orgStatutoryEnabled = false,
}: StaffFormProps) {
  const { state, submitAction } = useModalOrRouteForm<ActionResult>(action);
  const [currency, setCurrency] = useState(defaults?.currency ?? "IDR");
  const [scope, setScope] = useState<"villa" | "project_pool" | "company">(
    defaults?.allocationScope ?? "company",
  );
  const [compMode, setCompMode] = useState<CompMode>(defaults?.compMode ?? "salaried");
  const [costBearer, setCostBearer] = useState<CostBearer>(defaults?.costBearer ?? "owner");
  const [statutoryEnabled, setStatutoryEnabled] = useState<boolean>(
    defaults?.statutoryEnabled ?? false,
  );
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};

  function applyPreset(role: string) {
    const preset = ROLE_PRESETS.find((p) => p.role === role);
    if (preset) {
      setCompMode(preset.compMode);
      setCostBearer(preset.costBearer);
    }
  }

  return (
    <form action={submitAction} className="sheet-form">
      {mode === "edit" && defaults?.id ? <input type="hidden" name="id" value={defaults.id} /> : null}
      {state && !state.ok && (
        <p className="sheet-problem" role="alert">
          {state.error}
        </p>
      )}

      <WorkCard title="Person">
        <div className="sheet-row">
          <Field label="Full name" required error={errs.fullName?.[0]}>
            <input name="fullName" required defaultValue={defaults?.fullName ?? ""} placeholder="Putu Adi" />
          </Field>
          <Field label="Role" required error={errs.roleLabel?.[0]} hint="Pick one from the list to fill in the usual way of paying.">
            <input name="roleLabel" required list="role-suggestions" defaultValue={defaults?.roleLabel ?? ""} onChange={(e) => applyPreset(e.target.value)} placeholder="Housekeeper / cleaner" />
            <datalist id="role-suggestions">
              {ROLE_PRESETS.map((p) => (
                <option key={p.role} value={p.role} />
              ))}
            </datalist>
          </Field>
        </div>
        <div className="sheet-row">
          <Field label="First day" error={errs.hiredOn?.[0]} hint="The first month is paid by days worked.">
            <input type="date" name="hiredOn" defaultValue={defaults?.hiredOn ?? ""} />
          </Field>
          <Field label="Last day" error={errs.endedOn?.[0]} hint="Leave empty while they work here.">
            <input type="date" name="endedOn" defaultValue={defaults?.endedOn ?? ""} />
          </Field>
          {mode === "edit" && (
            <Field label="In the payroll">
              <select name="active" defaultValue={defaults?.active === false ? "false" : "true"}>
                <option value="true">Yes, paid every month</option>
                <option value="false">No, skipped</option>
              </select>
            </Field>
          )}
        </div>
      </WorkCard>

      <WorkCard title="Pay">
        <Choice name="compMode" legend="How they are paid" value={compMode} options={COMP_MODES} onChange={setCompMode} />
        {errs.compMode?.[0] && <p className="sheet-problem">{errs.compMode[0]}</p>}
        <div className="sheet-row">
          {compMode === "per_villa_fixed" ? (
            <MoneyInput
              key="villa"
              label="For one villa, each month"
              name="perVillaRateMinor"
              currency={currency}
              defaultValue={defaults?.perVillaRateMinor ?? null}
              error={errs.perVillaRateMinor?.[0]}
              hint="Counted for every villa chosen below."
            />
          ) : (
            <MoneyInput
              key="month"
              label={compMode === "per_service" ? "Usual price (optional)" : "Salary a month, before deductions"}
              name="monthlyRateMinor"
              currency={currency}
              defaultValue={defaults?.monthlyRateMinor ?? null}
              error={errs.monthlyRateMinor?.[0]}
              hint={compMode === "per_service" ? "For reference only, it is not paid automatically." : undefined}
            />
          )}
          <Field label="Currency" required error={errs.currency?.[0]}>
            <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {["IDR", "USD", "EUR", "GBP", "AUD", "SGD"].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
          <Field label="This pay is valid from" error={errs.rateEffectiveFrom?.[0]} hint="A note for you, it does not change the payroll.">
            <input type="date" name="rateEffectiveFrom" defaultValue={defaults?.rateEffectiveFrom ?? ""} />
          </Field>
        </div>
        <Choice name="costBearer" legend="Who pays for them" value={costBearer} options={COST_BEARERS} onChange={setCostBearer} />
        {errs.costBearer?.[0] && <p className="sheet-problem">{errs.costBearer[0]}</p>}
      </WorkCard>

      <WorkCard title="Where they work" note={compMode === "per_villa_fixed" ? "Add every villa they are paid for" : "The first place carries the cost"}>
        <AssignmentEditor villas={villas} projects={projects} initial={defaults?.assignments ?? []} weightRelevant={compMode === "per_villa_fixed"} />
        <div className={scope === "company" ? "sheet-row one" : "sheet-row"}>
          <Field label="If no place is chosen, the cost goes to" required error={errs.allocationScope?.[0]}>
            <select name="allocationScope" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
              <option value="company">The company</option>
              <option value="villa">One villa</option>
              <option value="project_pool">A whole project</option>
            </select>
          </Field>
          {scope === "villa" && (
            <Field label="Villa" error={errs.villaId?.[0]}>
              <select name="villaId" defaultValue={defaults?.villaId ?? ""}>
                <option value="">Choose a villa</option>
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {scope === "project_pool" && (
            <Field label="Project" error={errs.projectId?.[0]}>
              <select name="projectId" defaultValue={defaults?.projectId ?? ""}>
                <option value="">Choose a project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      </WorkCard>

      {compMode !== "per_service" && (
        <WorkCard title="Insurance, tax and THR" note="BPJS and PPh 21">
          <label className="sheet-switch">
            <input type="checkbox" name="statutoryEnabled" value="true" checked={statutoryEnabled} onChange={(e) => setStatutoryEnabled(e.target.checked)} />
            <span>
              <b>Count BPJS and income tax for this person</b>
              <small>The payroll then takes the full cost with the company&apos;s BPJS share, and the payslip shows what is withheld.</small>
            </span>
          </label>
          {statutoryEnabled && !orgStatutoryEnabled && (
            <p className="sheet-note">
              BPJS and tax are switched off for the whole company, so nothing is counted yet. Switch them on in <Link href="/dashboard/payroll/settings">payroll settings</Link>.
            </p>
          )}
          {statutoryEnabled && (
            <>
              <fieldset className="pop-days">
                <legend>BPJS programmes</legend>
                {(
                  [
                    ["bpjsHealth", "Health", defaults?.bpjsHealth],
                    ["bpjsWork", "Work and old age", defaults?.bpjsWork],
                    ["bpjsPension", "Pension", defaults?.bpjsPension],
                  ] as const
                ).map(([name, label, on]) => (
                  <label key={name}>
                    <input type="checkbox" name={name} value="true" defaultChecked={on ?? true} />
                    {label}
                  </label>
                ))}
              </fieldset>
              <div className="sheet-row">
                <Field label="Family status (PTKP)" error={errs.ptkpStatus?.[0]} hint="On 1 January. It sets the income tax rate.">
                  <select name="ptkpStatus" defaultValue={defaults?.ptkpStatus ?? ""}>
                    <option value="">Not chosen</option>
                    {PTKP_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <label className="sheet-switch">
                  <input type="checkbox" name="noNpwp" value="true" defaultChecked={defaults?.noNpwp ?? false} />
                  <span>
                    <b>Has no tax number (NPWP)</b>
                    <small>Income tax is higher then.</small>
                  </span>
                </label>
              </div>
            </>
          )}
          <div className="sheet-row one">
            <Field label="Holiday allowance (THR) is paid for" error={errs.thrHoliday?.[0]} hint="The amount depends on the first day of work.">
              <select name="thrHoliday" defaultValue={defaults?.thrHoliday ?? ""}>
                <option value="">Not chosen</option>
                {THR_HOLIDAYS.map((h) => (
                  <option key={h} value={h}>
                    {THR_HOLIDAY_NAMES[h]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </WorkCard>
      )}

      <WorkCard title="Notes">
        <Field label="Anything worth remembering" error={errs.notes?.[0]}>
          <textarea name="notes" defaultValue={defaults?.notes ?? ""} rows={3} placeholder="Contract terms, schedule" />
        </Field>
      </WorkCard>

      <div className="sheet-foot">
        <Link href={cancelHref} className="btn btn-secondary">
          Cancel
        </Link>
        <SubmitButton variant="accent">{mode === "edit" ? "Save changes" : "Add person"}</SubmitButton>
      </div>
    </form>
  );
}
