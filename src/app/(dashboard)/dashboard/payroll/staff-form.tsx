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
import type { Charge, Payer } from "@/features/payroll/payer-pure";
import { AssignmentEditor, type AssignmentDraft, type TargetOption } from "./assignment-editor";

type CompMode = "salaried" | "per_villa_fixed" | "per_service";

type PtkpStatus = "TK/0" | "TK/1" | "TK/2" | "TK/3" | "K/0" | "K/1" | "K/2" | "K/3";

export interface StaffFormDefaults {
  id?: string;
  fullName?: string;
  roleLabel?: string;
  compMode?: CompMode;
  payer?: Payer;
  charges?: Charge[];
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
  /** Complexes with villas: their Service Charge can pay for a person. */
  complexes: { id: string; name: string; setUp: boolean }[];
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
  payer: Payer;
}
const ROLE_PRESETS: RolePreset[] = [
  { role: "Villa/estate manager (dedicated)", compMode: "salaried", payer: "owner" },
  { role: "Portfolio/operations manager (multi-complex)", compMode: "salaried", payer: "management" },
  { role: "Housekeeper / cleaner", compMode: "salaried", payer: "service_charge" },
  { role: "Pool technician", compMode: "per_villa_fixed", payer: "service_charge" },
  { role: "Gardener / landscaper", compMode: "per_villa_fixed", payer: "service_charge" },
  { role: "Security guard (villa)", compMode: "salaried", payer: "owner" },
  { role: "Security (complex)", compMode: "salaried", payer: "service_charge" },
  { role: "Maintenance technician / handyman", compMode: "per_service", payer: "owner" },
  { role: "MEP engineer (oversight)", compMode: "salaried", payer: "management" },
  { role: "Front-office / concierge", compMode: "salaried", payer: "service_charge" },
  { role: "Driver (dedicated)", compMode: "salaried", payer: "owner" },
  { role: "Laundry", compMode: "per_service", payer: "owner" },
  { role: "Chef / cook (dedicated)", compMode: "salaried", payer: "owner" },
  { role: "Accountant / bookkeeper", compMode: "salaried", payer: "management" },
  { role: "IT / network", compMode: "per_service", payer: "management" },
];

const COMP_MODES: { value: CompMode; label: string; hint: string }[] = [
  { value: "salaried", label: "Monthly salary", hint: "The same amount every month" },
  { value: "per_villa_fixed", label: "By villa", hint: "A fixed amount for each villa they look after" },
  { value: "per_service", label: "By job", hint: "Paid for each job, not in the monthly payroll" },
];
const PAYER_CHOICES: { value: Payer; label: string; hint: string }[] = [
  { value: "service_charge", label: "Service Charge of a complex", hint: "The owners of the complex pay together, in their monthly bill" },
  { value: "management", label: "Our company", hint: "Our own expense, owners do not see it" },
  { value: "owner", label: "One villa's owner", hint: "For someone who works for one villa only, in its statement" },
];
const TOGETHER: (typeof PAYER_CHOICES)[number] = { value: "shared_pool", label: "All owners, in statements", hint: "The old way: equal parts in each statement, without a Service Charge" };

/** Which complexes pay for the person, and how much of the pay each one takes. */
function ChargePicker({ complexes, initial }: { complexes: StaffFormProps["complexes"]; initial: Charge[] }) {
  const [parts, setParts] = useState<Record<string, string>>(
    Object.fromEntries(initial.length > 0 ? initial.map((c) => [c.projectId, String(c.percent)]) : complexes.length === 1 ? [[complexes[0]!.id, "100"]] : []),
  );
  const chosen = complexes.filter((c) => parts[c.id] !== undefined);
  const number = (text: string) => Number(text.replace(",", ".")) || 0;
  const total = Math.round(chosen.reduce((s, c) => s + number(parts[c.id]!), 0) * 1000) / 1000;
  const toggle = (id: string, on: boolean) =>
    setParts(({ [id]: _, ...rest }) => (on ? { ...rest, [id]: String(Math.max(0, 100 - Object.values(rest).reduce((s, v) => s + number(v), 0))) } : rest));
  const fresh = chosen.filter((c) => !c.setUp).map((c) => c.name);
  return (
    <fieldset className="charge-pick">
      <legend>Which complex</legend>
      <input type="hidden" name="charges" value={JSON.stringify(chosen.map((c) => ({ projectId: c.id, percent: number(parts[c.id]!) })))} />
      {complexes.length === 0 && <p className="sheet-note">Add a complex with villas first.</p>}
      <ul>
        {complexes.map((c) => (
          <li key={c.id}>
            <label>
              <input type="checkbox" checked={parts[c.id] !== undefined} onChange={(e) => toggle(c.id, e.target.checked)} />
              {c.name}
            </label>
            {parts[c.id] !== undefined && (
              <label className="part">
                pays
                <input inputMode="decimal" aria-label={`Part of the pay ${c.name} carries, percent`} value={parts[c.id]} onChange={(e) => setParts({ ...parts, [c.id]: e.target.value })} />
                % of the pay
              </label>
            )}
          </li>
        ))}
      </ul>
      {chosen.length > 0 && (
        <p className="sheet-note">
          {total > 100
            ? `Together it is ${total}%. It cannot be over 100%.`
            : `${total < 100 ? `Our company pays the other ${Math.round((100 - total) * 1000) / 1000}%. ` : ""}Owners see the job in the list and one total for all salaries, never the pay of one person.`}
          {fresh.length > 0 && ` ${fresh.join(" and ")} ${fresh.length === 1 ? "has" : "have"} no Service Charge yet. It is set up when you save, and nothing is billed until you issue the bills.`}
        </p>
      )}
    </fieldset>
  );
}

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
  complexes,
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
  const [payer, setPayer] = useState<Payer>(defaults?.payer ?? "management");
  const [statutoryEnabled, setStatutoryEnabled] = useState<boolean>(
    defaults?.statutoryEnabled ?? false,
  );
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};

  /** A villa's owner can only pay when the villa is known; the company's own cost needs none. */
  function choosePayer(next: Payer) {
    setPayer(next);
    if (next === "owner" && scope === "company") setScope("villa");
    if (next === "management" && scope === "villa" && !defaults?.villaId) setScope("company");
  }

  function applyPreset(role: string) {
    const preset = ROLE_PRESETS.find((p) => p.role === role);
    if (preset) {
      setCompMode(preset.compMode);
      choosePayer(preset.payer);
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
      </WorkCard>

      <WorkCard title="Who pays for them">
        <Choice name="payer" legend="The pay with BPJS and THR is carried by" value={payer} options={defaults?.payer === "shared_pool" ? [...PAYER_CHOICES, TOGETHER] : PAYER_CHOICES} onChange={choosePayer} />
        {payer === "service_charge" && <ChargePicker complexes={complexes} initial={defaults?.charges ?? []} />}
        {(errs.payer ?? errs.charges)?.[0] && <p className="sheet-problem">{(errs.payer ?? errs.charges)![0]}</p>}
      </WorkCard>

      <WorkCard title="Where they work" note={compMode === "per_villa_fixed" ? "Add every villa they are paid for" : payer === "owner" ? "The first villa pays" : "It does not change who pays"}>
        <AssignmentEditor villas={villas} projects={projects} initial={defaults?.assignments ?? []} weightRelevant={compMode === "per_villa_fixed"} empty={payer === "service_charge" ? "Nothing chosen yet. You can leave it empty." : "Nothing chosen yet, so the cost goes where the field below says."} />
        {payer === "service_charge" ? (
          <input type="hidden" name="allocationScope" value="company" />
        ) : (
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
        )}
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
