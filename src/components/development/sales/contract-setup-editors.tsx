"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { EntityModal } from "@/components/forms/entity-modal";
import {
  APPLICABLE_TO,
  COMPONENT_TYPES,
  COMPONENT_TYPE_LABEL,
  TRIGGER_LABEL,
  TRIGGER_TYPES,
  TRIGGER_VALUE,
  validateScheme,
  validateTemplate,
  type ApplicableTo,
  type ComponentType,
  type TaxBearer,
  type TriggerType,
} from "@/lib/development/contract-setup-pure";
import {
  saveContractTemplateAction,
  saveSalesSchemeAction,
  setContractSetupActiveAction,
} from "@/lib/development/server/contract-setup-actions";

const APPLICABLE_LABEL: Record<ApplicableTo, string> = {
  off_plan: "Off-plan sales",
  completed_villa: "Completed villas",
  both: "Both",
};

type PartRow = {
  name: string;
  componentType: ComponentType;
  remainder: boolean;
  percent: string;
  taxRate: string;
  taxBearer: TaxBearer;
  splitPercent: string;
};

export type TemplateEditorValue = {
  id: string;
  name: string;
  description: string | null;
  applicableTo: ApplicableTo;
  components: {
    componentName: string;
    componentType: ComponentType;
    defaultPercentValue: number | null;
    defaultAmountFormula: string;
    defaultTaxRate: number;
    defaultTaxBearer: TaxBearer;
    defaultSplitPercent: number | null;
  }[];
};

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));

function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink" role="alert">
      {error}
    </div>
  );
}

export function TemplateEditor({ initial }: { initial?: TemplateEditorValue }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [applicableTo, setApplicableTo] = useState<ApplicableTo>(initial?.applicableTo ?? "off_plan");
  const [parts, setParts] = useState<PartRow[]>(
    initial?.components.map((c) => ({
      name: c.componentName,
      componentType: c.componentType,
      remainder: c.defaultAmountFormula === "computed_remainder",
      percent: c.defaultPercentValue === null ? "" : String(c.defaultPercentValue),
      taxRate: String(c.defaultTaxRate),
      taxBearer: c.defaultTaxBearer,
      splitPercent: c.defaultSplitPercent === null ? "" : String(c.defaultSplitPercent),
    })) ?? [
      { name: "Leasehold agreement", componentType: "leasehold_agreement", remainder: false, percent: "", taxRate: "10", taxBearer: "buyer", splitPercent: "" },
    ],
  );

  const fixedSum = parts.reduce((s, p) => (p.remainder ? s : s + (Number(p.percent) || 0)), 0);
  const hasRemainder = parts.some((p) => p.remainder);
  const set = (i: number, patch: Partial<PartRow>) =>
    setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  function input() {
    return {
      name,
      description,
      applicableTo,
      components: parts.map((p) => ({
        name: p.name,
        componentType: p.componentType,
        percent: p.remainder ? null : num(p.percent),
        taxRate: num(p.taxRate),
        taxBearer: p.taxBearer,
        splitPercent: p.taxBearer === "split" ? num(p.splitPercent) : null,
      })),
    };
  }

  function submit() {
    setError(null);
    const v = validateTemplate(input());
    if (!v.ok) return setError(v.error);
    start(async () => {
      const res = await saveContractTemplateAction(initial?.id ?? null, input());
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      {initial ? (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid="template-edit">
          <Pencil className="w-3.5 h-3.5" /> <span className="ml-1">Edit</span>
        </Button>
      ) : (
        <Button size="sm" onClick={() => setOpen(true)} data-testid="template-new">
          <Plus className="w-4 h-4" /> <span className="ml-1">New template</span>
        </Button>
      )}
      <EntityModal
        open={open}
        onClose={() => setOpen(false)}
        title={initial ? "Edit contract template" : "New contract template"}
        description="How the sale price is split into separate contracts. Each part can carry its own tax."
        size="xl"
      >
        <div className="px-5 md:px-6 py-5 flex flex-col gap-5">
          <ErrorBox error={error} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Field label="Name" required>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </Field>
            <Field label="Used for" required>
              <select className={selectCls} value={applicableTo} onChange={(e) => setApplicableTo(e.target.value as ApplicableTo)}>
                {APPLICABLE_TO.map((a) => (
                  <option key={a} value={a}>{APPLICABLE_LABEL[a]}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Description">
            <textarea className={textareaCls} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>

          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <span className="label">Contract parts</span>
              <span className={`text-[12px] ${!hasRemainder && Math.abs(fixedSum - 100) > 1e-6 ? "text-danger" : "text-ink-3"}`}>
                Fixed shares: {Math.round(fixedSum * 100) / 100}%
                {hasRemainder ? ` · remainder gets ${Math.max(0, Math.round((100 - fixedSum) * 100) / 100)}%` : " (must be 100%)"}
              </span>
            </div>
            {parts.map((p, i) => (
              <div key={i} className="rounded-md border border-line-soft p-3 grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
                <Field label={`Part ${i + 1} name`}>
                  <input className={inputCls} value={p.name} onChange={(e) => set(i, { name: e.target.value })} />
                </Field>
                <Field label="Type">
                  <select className={selectCls} value={p.componentType} onChange={(e) => set(i, { componentType: e.target.value as ComponentType })}>
                    {COMPONENT_TYPES.map((t) => (
                      <option key={t} value={t}>{COMPONENT_TYPE_LABEL[t]}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Share of price %" hint="or tick Remainder">
                  <div className="flex items-center gap-2">
                    <input
                      className={inputCls + " w-full"}
                      type="number" step="0.01" min="0" max="100" inputMode="decimal"
                      disabled={p.remainder}
                      value={p.remainder ? "" : p.percent}
                      placeholder={p.remainder ? "rest" : ""}
                      onChange={(e) => set(i, { percent: e.target.value })}
                    />
                    <label className="flex items-center gap-1 text-[12px] whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={p.remainder}
                        onChange={(e) =>
                          setParts((ps) => ps.map((x, j) => ({ ...x, remainder: j === i ? e.target.checked : e.target.checked ? false : x.remainder })))
                        }
                      />
                      Remainder
                    </label>
                  </div>
                </Field>
                <Field label="Tax %">
                  <input className={inputCls} type="number" step="0.01" min="0" max="100" inputMode="decimal" value={p.taxRate} onChange={(e) => set(i, { taxRate: e.target.value })} />
                </Field>
                <Field label="Tax paid by">
                  <select className={selectCls} value={p.taxBearer} onChange={(e) => set(i, { taxBearer: e.target.value as TaxBearer })}>
                    <option value="buyer">Buyer</option>
                    <option value="seller">Seller</option>
                    <option value="split">Split</option>
                  </select>
                </Field>
                <div className="flex items-end gap-2">
                  {p.taxBearer === "split" ? (
                    <Field label="Seller pays %">
                      <input className={inputCls} type="number" step="1" min="0" max="100" value={p.splitPercent} onChange={(e) => set(i, { splitPercent: e.target.value })} />
                    </Field>
                  ) : null}
                  {parts.length > 1 ? (
                    <Button type="button" size="sm" variant="ghost" aria-label={`Remove part ${i + 1}`} onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
            {parts.length < 6 ? (
              <div>
                <Button
                  type="button" size="sm" variant="secondary"
                  onClick={() => setParts((ps) => [...ps, { name: "", componentType: "service_fee", remainder: false, percent: "", taxRate: "0", taxBearer: "buyer", splitPercent: "" }])}
                >
                  <Plus className="w-4 h-4" /> <span className="ml-1">Add part</span>
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-line-soft -mx-5 md:-mx-6 px-5 md:px-6 pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button type="button" onClick={submit} disabled={pending} data-testid="template-save">
              {pending ? "Saving…" : "Save template"}
            </Button>
          </div>
        </div>
      </EntityModal>
    </>
  );
}

type PaymentRow = {
  name: string;
  triggerType: TriggerType;
  triggerValue: string;
  percent: string;
  preInvoiceDays: string;
  dueDays: string;
};

export type SchemeEditorValue = {
  id: string;
  name: string;
  description: string | null;
  projectId: string | null;
  milestones: {
    name: string;
    triggerType: TriggerType;
    triggerValue: number | null;
    collectionPercent: number;
    preInvoiceDaysBeforeTrigger: number;
    dueDaysAfterInvoice: number;
  }[];
};

export function SchemeEditor({
  initial,
  projects,
}: {
  initial?: SchemeEditorValue;
  projects: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [projectId, setProjectId] = useState(initial?.projectId ?? "");
  const [rows, setRows] = useState<PaymentRow[]>(
    initial?.milestones.map((m) => ({
      name: m.name,
      triggerType: m.triggerType,
      triggerValue: m.triggerValue === null ? "" : String(m.triggerValue),
      percent: String(m.collectionPercent),
      preInvoiceDays: String(m.preInvoiceDaysBeforeTrigger),
      dueDays: String(m.dueDaysAfterInvoice),
    })) ?? [{ name: "On signing", triggerType: "on_signing", triggerValue: "", percent: "", preInvoiceDays: "7", dueDays: "14" }],
  );
  const sum = rows.reduce((s, r) => s + (Number(r.percent) || 0), 0);
  const set = (i: number, patch: Partial<PaymentRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function input() {
    return {
      name,
      description,
      projectId: projectId || null,
      milestones: rows.map((r) => ({
        name: r.name,
        triggerType: r.triggerType,
        triggerValue: TRIGGER_VALUE[r.triggerType] ? num(r.triggerValue) : null,
        percent: num(r.percent),
        preInvoiceDays: Number.isNaN(num(r.preInvoiceDays)) ? 7 : num(r.preInvoiceDays),
        dueDays: Number.isNaN(num(r.dueDays)) ? 14 : num(r.dueDays),
      })),
    };
  }

  function submit() {
    setError(null);
    const v = validateScheme(input());
    if (!v.ok) return setError(v.error);
    start(async () => {
      const res = await saveSalesSchemeAction(initial?.id ?? null, input());
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      {initial ? (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid="scheme-edit">
          <Pencil className="w-3.5 h-3.5" /> <span className="ml-1">Edit</span>
        </Button>
      ) : (
        <Button size="sm" onClick={() => setOpen(true)} data-testid="scheme-new">
          <Plus className="w-4 h-4" /> <span className="ml-1">New payment scheme</span>
        </Button>
      )}
      <EntityModal
        open={open}
        onClose={() => setOpen(false)}
        title={initial ? "Edit payment scheme" : "New payment scheme"}
        description="When the buyer pays which share of the price. Invoices go out the set number of days before each payment."
        size="xl"
      >
        <div className="px-5 md:px-6 py-5 flex flex-col gap-5">
          <ErrorBox error={error} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Field label="Name" required>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </Field>
            <Field label="Project" hint="Leave empty to use it for all projects">
              <select className={selectCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Description">
            <textarea className={textareaCls} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>

          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <span className="label">Payments</span>
              <span className={`text-[12px] ${Math.abs(sum - 100) > 1e-6 ? "text-danger" : "text-ink-3"}`}>
                Total: {Math.round(sum * 100) / 100}% (must be 100%)
              </span>
            </div>
            {rows.map((r, i) => {
              const rule = TRIGGER_VALUE[r.triggerType];
              return (
                <div key={i} className="rounded-md border border-line-soft p-3 grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
                  <Field label={`Payment ${i + 1}`}>
                    <input className={inputCls} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
                  </Field>
                  <Field label="Due">
                    <select className={selectCls} value={r.triggerType} onChange={(e) => set(i, { triggerType: e.target.value as TriggerType })}>
                      {TRIGGER_TYPES.map((t) => (
                        <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={rule ? rule.label : "—"}>
                    <input className={inputCls} type="number" step="1" disabled={!rule} value={rule ? r.triggerValue : ""} onChange={(e) => set(i, { triggerValue: e.target.value })} />
                  </Field>
                  <Field label="Share %">
                    <input className={inputCls} type="number" step="0.01" min="0" max="100" inputMode="decimal" value={r.percent} onChange={(e) => set(i, { percent: e.target.value })} />
                  </Field>
                  <Field label="Invoice days before">
                    <input className={inputCls} type="number" step="1" min="0" max="365" value={r.preInvoiceDays} onChange={(e) => set(i, { preInvoiceDays: e.target.value })} />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Field label="Pay within days">
                      <input className={inputCls} type="number" step="1" min="0" max="365" value={r.dueDays} onChange={(e) => set(i, { dueDays: e.target.value })} />
                    </Field>
                    {rows.length > 1 ? (
                      <Button type="button" size="sm" variant="ghost" aria-label={`Remove payment ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
            {rows.length < 24 ? (
              <div>
                <Button
                  type="button" size="sm" variant="secondary"
                  onClick={() => setRows((rs) => [...rs, { name: "", triggerType: "days_after_previous", triggerValue: "90", percent: "", preInvoiceDays: "7", dueDays: "14" }])}
                >
                  <Plus className="w-4 h-4" /> <span className="ml-1">Add payment</span>
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-line-soft -mx-5 md:-mx-6 px-5 md:px-6 pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button type="button" onClick={submit} disabled={pending} data-testid="scheme-save">
              {pending ? "Saving…" : "Save scheme"}
            </Button>
          </div>
        </div>
      </EntityModal>
    </>
  );
}

export function SetupActiveToggle({
  kind,
  id,
  isActive,
}: {
  kind: "template" | "scheme";
  id: string;
  isActive: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        type="button" size="sm" variant="ghost" disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await setContractSetupActiveAction(kind, id, !isActive);
            if (!res.ok) setError(res.error);
            else router.refresh();
          })
        }
      >
        {isActive ? <Archive className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
        <span className="ml-1">{isActive ? "Archive" : "Restore"}</span>
      </Button>
      {error ? <span className="text-[11px] text-danger">{error}</span> : null}
    </span>
  );
}
