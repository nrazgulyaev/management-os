"use client";

import { askConfirm } from "@/components/ui/ask";
import { useDeferredValue, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, Copy, RefreshCw, Save, Send, Star, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  addMonths,
  breakeven,
  computeFeasibility,
  fmtPct,
  fmtUsd,
  maxLandBid,
  runScenarios,
  SCENARIO_LABEL,
  sensitivityGrid,
  validateInputs,
  type FeasibilityInputs,
  type FeasibilityResult,
  type GridMetric,
  type ScenarioAdjust,
  type ScenarioKey,
  type Scenarios,
} from "@/lib/development/feasibility/feasibility-pure";
import {
  archiveModelAction,
  createModelAction,
  duplicateModelAction,
  publishToInvestorsAction,
  refreshFromProjectAction,
  saveModelAction,
  setBaselineAction,
  unpublishAction,
} from "@/lib/development/server/feasibility/feasibility-actions";
import { formatDate } from "@/lib/utils";

type R = { ok: boolean; error?: string };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = <T extends R>(fn: () => Promise<T>, onOk?: (r: T) => void) => {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else onOk?.(r);
      router.refresh();
    });
  };
  return { pending, error, notice, setNotice, run, router };
}

// ---------------------------------------------------------------------------
// New model
// ---------------------------------------------------------------------------
export function NewModelForm({ projects }: { projects: { id: string; name: string }[] }) {
  const { pending, error, run, router } = useRun();
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState<string>("");
  return (
    <form
      className="card p-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => createModelAction({ name, projectId: projectId || null }),
          (r) => {
            if ("id" in r) router.push(`/development-os/feasibility/${r.id}`);
          },
        );
      }}
    >
      <span className="label">New model</span>
      <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
        <Field label="Name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 8 villas — base case" maxLength={120} required />
        </Field>
        <Field label="Project" hint="Pre-fills land, build cost, units and prices from the project.">
          <select className={selectCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">No project — a land opportunity</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Button type="submit" disabled={pending || !name.trim()}>
          {pending ? "Creating…" : "Create model"}
        </Button>
      </div>
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------
export interface EditorModel {
  id: string;
  name: string;
  notes: string | null;
  projectId: string | null;
  projectName: string | null;
  isBaseline: boolean;
  sharedAt: string | null;
  updatedAt: string;
  inputs: FeasibilityInputs;
  scenarios: Scenarios;
  prefillSources: { field: string; label: string }[];
  sharedByName: string | null;
}

function Num({
  label,
  value,
  onChange,
  suffix,
  step = 1,
  min = 0,
  hint,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  step?: number;
  min?: number;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <div className="relative">
        <input
          type="number"
          inputMode="decimal"
          className={`${inputCls} w-full ${suffix ? "pr-14" : ""} font-mono`}
          value={Number.isFinite(value) ? value : 0}
          step={step}
          min={min}
          onChange={(e) => {
            const v = e.target.value === "" ? 0 : Number(e.target.value);
            if (Number.isFinite(v)) onChange(v);
          }}
        />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-ink-3">{suffix}</span>}
      </div>
    </Field>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "ok" | "danger" }) {
  return (
    <div className="card px-4 py-3">
      <div className="label">{label}</div>
      <div className={`font-mono text-[20px] mt-1 ${tone === "danger" ? "text-danger" : tone === "ok" ? "text-ok" : "text-ink"}`}>{value}</div>
      {hint && <div className="text-[11px] text-ink-3 mt-0.5">{hint}</div>}
    </div>
  );
}

export function FeasibilityEditor({ model }: { model: EditorModel }) {
  const { pending, error, notice, setNotice, run, router } = useRun();
  const [name, setName] = useState(model.name);
  const [notes, setNotes] = useState(model.notes ?? "");
  const [inputs, setInputs] = useState<FeasibilityInputs>(model.inputs);
  const [scenarios, setScenarios] = useState<Scenarios>(model.scenarios);
  const [metric, setMetric] = useState<GridMetric>("irr");
  const dirty =
    name !== model.name ||
    notes !== (model.notes ?? "") ||
    JSON.stringify(inputs) !== JSON.stringify(model.inputs) ||
    JSON.stringify(scenarios) !== JSON.stringify(model.scenarios);

  const deferred = useDeferredValue(inputs);
  const deferredSc = useDeferredValue(scenarios);
  const problems = useMemo(() => validateInputs(deferred), [deferred]);
  const calc = useMemo(() => {
    if (problems.length) return null;
    return {
      base: computeFeasibility(deferred),
      be: breakeven(deferred),
      bid: maxLandBid(deferred),
      grid: sensitivityGrid(deferred),
      runs: runScenarios(deferred, deferredSc),
    };
  }, [deferred, deferredSc, problems.length]);

  const set = <K extends keyof FeasibilityInputs>(k: K, patch: Partial<FeasibilityInputs[K]>) =>
    setInputs((cur) => ({ ...cur, [k]: { ...(cur[k] as object), ...patch } }));
  const setSc = (key: ScenarioKey, patch: Partial<ScenarioAdjust>) =>
    setScenarios((cur) => ({ ...cur, [key]: { ...cur[key], ...patch } }));

  const save = () => run(() => saveModelAction({ id: model.id, name, notes: notes || null, inputs, scenarios }), () => setNotice("Saved."));
  const publishedStale = model.sharedAt && new Date(model.updatedAt).getTime() > new Date(model.sharedAt).getTime() + 1000;

  return (
    <div className="flex flex-col gap-6">
      {/* Toolbar */}
      <div className="card p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${inputCls} flex-1 min-w-[220px] font-medium`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Model name" />
          <Button onClick={save} disabled={pending || !dirty}>
            <Save className="w-4 h-4 mr-1.5" /> {dirty ? "Save" : "Saved"}
          </Button>
          {model.projectId && (
            <Button
              variant="secondary"
              disabled={pending || dirty}
              onClick={() =>
                run(
                  () => refreshFromProjectAction({ id: model.id }),
                  (r) => {
                    const x = r as unknown as { updated: string[]; missing: string[]; inputs: FeasibilityInputs };
                    setInputs(x.inputs);
                    setNotice(
                      `${x.updated.length ? `Updated from the project: ${x.updated.join(", ")}.` : "Nothing to update."}${x.missing.length ? ` Still missing in the project: ${x.missing.join(", ")}.` : ""}`,
                    );
                  },
                )
              }
              title={dirty ? "Save first." : "Re-read land, build cost, units and prices from the project. Your assumptions stay."}
            >
              <RefreshCw className="w-4 h-4 mr-1.5" /> Refresh from project
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() =>
              run(
                () => duplicateModelAction({ id: model.id }),
                (r) => {
                  if ("id" in r) router.push(`/development-os/feasibility/${(r as unknown as { id: string }).id}`);
                },
              )
            }
          >
            <Copy className="w-4 h-4 mr-1.5" /> Duplicate
          </Button>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={async () => {
              if (!(await askConfirm(model.sharedAt ? "Archive this model? Investors will stop seeing its forecast." : "Archive this model?", "Archive"))) return;
              run(() => archiveModelAction({ id: model.id }), () => router.push("/development-os/feasibility"));
            }}
          >
            <Archive className="w-4 h-4 mr-1.5" /> Archive
          </Button>
        </div>

        {/* Baseline + investor publishing */}
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {model.projectName ? (
            <span className="text-ink-3">Project: <span className="text-ink">{model.projectName}</span></span>
          ) : (
            <span className="text-ink-3">Not linked to a project — a land opportunity.</span>
          )}
          {model.isBaseline && <HandoffBadge tone="gold">Project baseline</HandoffBadge>}
          {model.sharedAt ? (
            <HandoffBadge tone="ok">
              Shared with investors {formatDate(model.sharedAt, "short")}
              {model.sharedByName ? ` by ${model.sharedByName}` : ""}
            </HandoffBadge>
          ) : (
            model.projectId && <HandoffBadge tone="soft">Not shared with investors</HandoffBadge>
          )}
          {publishedStale && <HandoffBadge tone="warn">Changed since it was shared — republish to update investors</HandoffBadge>}
          <span className="flex-1" />
          {model.projectId && (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() => run(() => setBaselineAction({ id: model.id, baseline: !model.isBaseline }))}
              >
                <Star className="w-3.5 h-3.5 mr-1" /> {model.isBaseline ? "Remove as baseline" : "Make project baseline"}
              </Button>
              <Button
                size="sm"
                variant="accent"
                disabled={pending || dirty || problems.length > 0}
                title={dirty ? "Save first — investors get the saved numbers." : undefined}
                onClick={async () => {
                  if (
                    !(await askConfirm("Share Base / Downside / Upside of this model with the project's investors? They'll see GDV, total cost, profit and project IRR (before financing and fees) in their portal. It becomes the project baseline.", "Share with investors"))
                  )
                    return;
                  run(() => publishToInvestorsAction({ id: model.id }), () => setNotice("Shared with investors."));
                }}
              >
                <Send className="w-3.5 h-3.5 mr-1" /> {model.sharedAt ? "Republish to investors" : "Share with investors"}
              </Button>
              {model.sharedAt && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={async () => {
                    if (!(await askConfirm("Stop showing this forecast to investors?", "Stop sharing"))) return;
                    run(() => unpublishAction({ id: model.id }), () => setNotice("No longer shared."));
                  }}
                >
                  <Undo2 className="w-3.5 h-3.5 mr-1" /> Stop sharing
                </Button>
              )}
            </>
          )}
        </div>
        {error && <p className="text-[12px] text-danger">{error}</p>}
        {notice && <p className="text-[12px] text-ok">{notice}</p>}
      </div>

      {problems.length > 0 && (
        <div className="card p-4 border-danger/40">
          <span className="label">Complete the model</span>
          <ul className="mt-2 text-[13px] text-ink-2 list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {calc && <Summary r={calc.base} be={calc.be} bid={calc.bid} inputs={deferred} />}

      <div className="grid grid-cols-1 xl:grid-cols-[420px_1fr] gap-6 items-start">
        {/* Inputs */}
        <div className="flex flex-col gap-4">
          <section className="card p-4 flex flex-col gap-3">
            <span className="label">Timing</span>
            <Field label="Model starts (month 0)">
              <input type="month" className={inputCls} value={inputs.startMonth} onChange={(e) => e.target.value && setInputs((c) => ({ ...c, startMonth: e.target.value }))} />
            </Field>
          </section>

          <section className="card p-4 flex flex-col gap-3">
            <span className="label">Land</span>
            <Num label="Land price" suffix="USD" value={inputs.land.price} onChange={(v) => set("land", { price: v })} step={1000} />
            <div className="grid grid-cols-2 gap-3">
              <Num label="Paid upfront" suffix="%" value={inputs.land.upfrontPct} onChange={(v) => set("land", { upfrontPct: v })} />
              <Num label="Balance in month" value={inputs.land.balanceMonth} onChange={(v) => set("land", { balanceMonth: Math.round(v) })} />
            </div>
            <Num label="Acquisition costs" suffix="% land" value={inputs.land.acquisitionCostsPct} onChange={(v) => set("land", { acquisitionCostsPct: v })} step={0.5} hint="Notary, BPHTB, due diligence, legal." />
          </section>

          <section className="card p-4 flex flex-col gap-3">
            <span className="label">Construction</span>
            <Num label="Build cost (hard)" suffix="USD" value={inputs.build.hardCost} onChange={(v) => set("build", { hardCost: v })} step={1000} />
            <div className="grid grid-cols-2 gap-3">
              <Num label="Soft costs" suffix="% build" value={inputs.build.softCostPct} onChange={(v) => set("build", { softCostPct: v })} step={0.5} hint="Design, PBG, supervision." />
              <Num label="Contingency" suffix="%" value={inputs.build.contingencyPct} onChange={(v) => set("build", { contingencyPct: v })} step={0.5} />
              <Num label="Build starts, month" value={inputs.build.startMonth} onChange={(v) => set("build", { startMonth: Math.round(v) })} />
              <Num label="Build duration" suffix="months" value={inputs.build.durationMonths} onChange={(v) => set("build", { durationMonths: Math.max(1, Math.round(v)) })} min={1} />
            </div>
            <Field label="Spend profile">
              <select className={selectCls} value={inputs.build.curve} onChange={(e) => set("build", { curve: e.target.value as "even" | "s_curve" })}>
                <option value="s_curve">S-curve (slow start, peak mid-build)</option>
                <option value="even">Even every month</option>
              </select>
            </Field>
          </section>

          <section className="card p-4 flex flex-col gap-3">
            <span className="label">Sales</span>
            <div className="grid grid-cols-2 gap-3">
              <Num label="Units" value={inputs.sales.units} onChange={(v) => set("sales", { units: v })} />
              <Num label="Average price" suffix="USD" value={inputs.sales.avgPrice} onChange={(v) => set("sales", { avgPrice: v })} step={1000} />
              <Num label="Sales start, month" value={inputs.sales.launchMonth} onChange={(v) => set("sales", { launchMonth: Math.round(v) })} />
              <Num label="Units sold / month" value={inputs.sales.unitsPerMonth} onChange={(v) => set("sales", { unitsPerMonth: v })} step={0.25} min={0.01} />
            </div>
            <span className="text-[11.5px] text-ink-3 -mb-1">Buyer payment plan</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Num label="At sale" suffix="%" value={inputs.sales.depositPct} onChange={(v) => set("sales", { depositPct: v })} />
              <Num label="During build" suffix="%" value={inputs.sales.duringBuildPct} onChange={(v) => set("sales", { duringBuildPct: v })} />
              <Field label="At handover">
                <div className={`${inputCls} flex items-center font-mono text-ink-3`}>
                  {Math.max(0, 100 - inputs.sales.depositPct - inputs.sales.duringBuildPct)}%
                </div>
              </Field>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Num label="Agent commission" suffix="%" value={inputs.sales.commissionPct} onChange={(v) => set("sales", { commissionPct: v })} step={0.5} />
              <Num label="Marketing" suffix="% GDV" value={inputs.sales.marketingPct} onChange={(v) => set("sales", { marketingPct: v })} step={0.5} />
              <Num label="Tax on sale" suffix="%" value={inputs.sales.saleTaxPct} onChange={(v) => set("sales", { saleTaxPct: v })} step={0.5} hint="PPh final 2.5%." />
            </div>
            <p className="text-[11.5px] text-ink-3">Prices are net of VAT (PPN is charged to the buyer on top).</p>
          </section>

          <section className="card p-4 flex flex-col gap-3">
            <span className="label">Targets</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Num label="Target IRR" suffix="%" value={inputs.targets.targetIrrPct} onChange={(v) => set("targets", { targetIrrPct: v })} />
              <Num label="Target profit on cost" suffix="%" value={inputs.targets.targetProfitOnCostPct} onChange={(v) => set("targets", { targetProfitOnCostPct: v })} />
              <Num label="Discount rate (NPV)" suffix="%" value={inputs.targets.discountRatePct} onChange={(v) => set("targets", { discountRatePct: v })} />
            </div>
          </section>

          {model.prefillSources.length > 0 && (
            <section className="card p-4 flex flex-col gap-2">
              <span className="label">Pre-filled from the project</span>
              <ul className="text-[12.5px] text-ink-2 flex flex-col gap-1">
                {model.prefillSources.map((s) => (
                  <li key={s.field}>
                    <span className="text-ink">{s.field}:</span> {s.label}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card p-4 flex flex-col gap-2">
            <span className="label">Notes</span>
            <textarea className={`${textareaCls} min-h-[90px]`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} placeholder="Assumptions, sources, open questions…" />
          </section>
        </div>

        {/* Results */}
        <div className="flex flex-col gap-6 min-w-0">
          {calc ? (
            <>
              <ScenariosTable runs={calc.runs} scenarios={scenarios} setSc={setSc} start={deferred.startMonth} />
              <Grid grid={calc.grid} metric={metric} setMetric={setMetric} />
              <CostTable r={calc.base} />
              <CashflowChart r={calc.base} />
            </>
          ) : (
            <div className="card p-6 text-[13px] text-ink-3">Results appear once the model has units, a price and a build duration.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Summary({
  r,
  be,
  bid,
  inputs,
}: {
  r: FeasibilityResult;
  be: ReturnType<typeof breakeven>;
  bid: ReturnType<typeof maxLandBid>;
  inputs: FeasibilityInputs;
}) {
  const irrTarget = inputs.targets.targetIrrPct / 100;
  const pocTarget = inputs.targets.targetProfitOnCostPct / 100;
  return (
    <section className="flex flex-col gap-3">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <Kpi label="GDV (sales value)" value={fmtUsd(r.gdv)} hint={`${inputs.sales.units} units`} />
        <Kpi label="Total cost" value={fmtUsd(r.costs.total)} />
        <Kpi label="Profit" value={fmtUsd(r.profit)} tone={r.profit < 0 ? "danger" : undefined} hint={`Margin ${fmtPct(r.margin)}`} />
        <Kpi
          label="Profit on cost"
          value={fmtPct(r.profitOnCost)}
          tone={r.profitOnCost !== null && r.profitOnCost >= pocTarget ? "ok" : "danger"}
          hint={`Target ${inputs.targets.targetProfitOnCostPct}%`}
        />
        <Kpi
          label="Project IRR"
          value={r.irr === null ? (r.profit > 0 ? "Self-funded" : "—") : fmtPct(r.irr)}
          tone={r.irr === null ? undefined : r.irr >= irrTarget ? "ok" : "danger"}
          hint="Before financing & fees"
        />
        <Kpi label="Peak funding need" value={fmtUsd(r.peakFunding)} hint={r.paybackMonth !== null ? `Cash positive from ${addMonths(inputs.startMonth, r.paybackMonth)}` : "Never cash positive"} />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="card px-4 py-3">
          <div className="label">Max land bid</div>
          <div className="font-mono text-[20px] text-ink mt-1">{bid.bid === null ? "Targets unreachable" : fmtUsd(bid.bid)}</div>
          <div className="text-[11.5px] text-ink-3 mt-1 leading-relaxed">
            Highest land price that still hits {inputs.targets.targetIrrPct}% IRR ({fmtUsd(bid.byIrr)}) and {inputs.targets.targetProfitOnCostPct}% profit on cost ({fmtUsd(bid.byProfitOnCost)})
            {bid.binding && <> — limited by {bid.binding === "irr" ? "IRR" : "profit on cost"}</>}. Acquisition costs scale with the price.
          </div>
        </div>
        <div className="card px-4 py-3">
          <div className="label">Breakeven</div>
          {be.priceDrop === null ? (
            <div className="text-[13px] text-danger mt-1">Loss-making at current assumptions.</div>
          ) : (
            <div className="text-[13px] text-ink-2 mt-1 leading-relaxed">
              Prices can fall <span className="font-mono text-ink">{fmtPct(be.priceDrop)}</span>
              {be.costOverrun !== null && (
                <>
                  {" "}or build cost rise <span className="font-mono text-ink">{be.costOverrun >= 20 ? "> 2000%" : fmtPct(be.costOverrun)}</span>
                </>
              )}{" "}
              before profit hits zero.
              {be.unitsToCover !== null && (
                <>
                  {" "}All costs are covered after <span className="font-mono text-ink">{Math.ceil(be.unitsToCover)}</span> of {inputs.sales.units} units.
                </>
              )}
            </div>
          )}
        </div>
        <div className="card px-4 py-3">
          <div className="label">Timeline</div>
          <div className="text-[13px] text-ink-2 mt-1 leading-relaxed">
            Handover <span className="font-mono text-ink">{addMonths(inputs.startMonth, r.handoverMonth)}</span>, last sale{" "}
            <span className="font-mono text-ink">{addMonths(inputs.startMonth, r.lastSaleMonth)}</span>. NPV at {inputs.targets.discountRatePct}%:{" "}
            <span className="font-mono text-ink">{fmtUsd(r.npv)}</span>.
          </div>
        </div>
      </div>
    </section>
  );
}

function ScenariosTable({
  runs,
  scenarios,
  setSc,
  start,
}: {
  runs: ReturnType<typeof runScenarios>;
  scenarios: Scenarios;
  setSc: (k: ScenarioKey, p: Partial<ScenarioAdjust>) => void;
  start: string;
}) {
  const cell = (k: ScenarioKey, f: keyof ScenarioAdjust, suffix: string) => (
    <div className="flex items-center gap-1 justify-end">
      <input
        type="number"
        className="w-16 h-8 px-2 rounded-sm border border-line-soft bg-canvas text-right font-mono text-[12.5px] disabled:opacity-50"
        value={scenarios[k][f]}
        disabled={k === "base"}
        step={f === "delayMonths" ? 1 : 5}
        onChange={(e) => {
          const v = e.target.value === "" ? 0 : Number(e.target.value);
          if (Number.isFinite(v)) setSc(k, { [f]: f === "delayMonths" ? Math.max(0, Math.round(v)) : v });
        }}
        aria-label={`${SCENARIO_LABEL[k]} ${f}`}
      />
      <span className="text-[11px] text-ink-3 w-4">{suffix}</span>
    </div>
  );
  return (
    <section className="card p-4 overflow-x-auto">
      <span className="label">Scenarios</span>
      <table className="data w-full mt-2 text-[13px]">
        <thead>
          <tr>
            <th className="text-left">Scenario</th>
            <th className="text-right">Price</th>
            <th className="text-right">Build cost</th>
            <th className="text-right">Sales pace</th>
            <th className="text-right">Delay</th>
            <th className="text-right">Profit</th>
            <th className="text-right">Profit on cost</th>
            <th className="text-right">IRR</th>
            <th className="text-right">Peak funding</th>
            <th className="text-right">Handover</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((s) => (
            <tr key={s.key}>
              <td className="row-title">{s.label}</td>
              <td>{cell(s.key, "pricePct", "%")}</td>
              <td>{cell(s.key, "costPct", "%")}</td>
              <td>{cell(s.key, "pacePct", "%")}</td>
              <td>{cell(s.key, "delayMonths", "m")}</td>
              <td className={`num text-right ${s.result.profit < 0 ? "text-danger" : ""}`}>{fmtUsd(s.result.profit)}</td>
              <td className="num text-right">{fmtPct(s.result.profitOnCost)}</td>
              <td className="num text-right">{s.result.irr === null ? (s.result.profit > 0 ? "Self-funded" : "—") : fmtPct(s.result.irr)}</td>
              <td className="num text-right">{fmtUsd(s.result.peakFunding)}</td>
              <td className="num text-right">{addMonths(start, s.result.handoverMonth)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[11.5px] text-ink-3 mt-2">Downside and Upside change price, build cost, sales pace and add build delay to the base. These three are what investors see when you share the model.</p>
    </section>
  );
}

function Grid({
  grid,
  metric,
  setMetric,
}: {
  grid: ReturnType<typeof sensitivityGrid>;
  metric: GridMetric;
  setMetric: (m: GridMetric) => void;
}) {
  const values = grid.cells.flat().map((c) => (metric === "profit" ? c.profit : c[metric]));
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const tone = (v: number | null) => {
    if (v === null) return "";
    if (metric === "profit" ? v < 0 : v < 0) return "bg-danger/15 text-danger";
    const t = max > min ? (v - min) / (max - min) : 0.5;
    return t > 0.66 ? "bg-ok/15" : t < 0.33 ? "bg-amber/15" : "";
  };
  const show = (v: number | null) => (metric === "profit" ? fmtUsd(v) : fmtPct(v));
  return (
    <section className="card p-4 overflow-x-auto">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="label">Sensitivity — sale price × build cost</span>
        <span className="flex-1" />
        {(["irr", "profitOnCost", "profit"] as GridMetric[]).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMetric(m)}
            className={`text-[12px] px-2.5 py-1 rounded-full border ${metric === m ? "border-line-strong text-ink bg-muted" : "border-line-soft text-ink-3"}`}
          >
            {m === "irr" ? "IRR" : m === "profitOnCost" ? "Profit on cost" : "Profit"}
          </button>
        ))}
      </div>
      <table className="data w-full mt-3 text-[13px]">
        <thead>
          <tr>
            <th className="text-left">Price ↓ / Cost →</th>
            {grid.costSteps.map((c) => (
              <th key={c} className="text-right">
                {c > 0 ? `+${c}` : c}%
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.priceSteps.map((p, pi) => (
            <tr key={p}>
              <td className="row-title">{p > 0 ? `+${p}` : p}%</td>
              {grid.cells[pi].map((c, ci) => {
                const v = metric === "profit" ? c.profit : c[metric];
                const isBase = p === 0 && grid.costSteps[ci] === 0;
                return (
                  <td key={ci} className={`num text-right ${tone(v)} ${isBase ? "font-semibold outline outline-1 outline-line-strong" : ""}`}>
                    {show(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function CostTable({ r }: { r: FeasibilityResult }) {
  const rows: [string, number][] = [
    ["Land", r.costs.land],
    ["Acquisition costs", r.costs.acquisition],
    ["Build (hard)", r.costs.hard],
    ["Soft costs", r.costs.soft],
    ["Contingency", r.costs.contingency],
    ["Agent commission", r.costs.commission],
    ["Marketing", r.costs.marketing],
    ["Tax on sale", r.costs.saleTax],
  ];
  return (
    <section className="card p-4">
      <span className="label">Cost breakdown</span>
      <table className="data w-full mt-2 text-[13px]">
        <tbody>
          {rows.map(([l, v]) => (
            <tr key={l}>
              <td>{l}</td>
              <td className="num text-right">{fmtUsd(v)}</td>
              <td className="num text-right text-ink-3 w-20">{r.costs.total > 0 ? `${((v / r.costs.total) * 100).toFixed(1)}%` : "—"}</td>
            </tr>
          ))}
          <tr>
            <td className="row-title">Total cost</td>
            <td className="num text-right font-semibold">{fmtUsd(r.costs.total)}</td>
            <td />
          </tr>
          <tr>
            <td className="row-title">GDV</td>
            <td className="num text-right font-semibold">{fmtUsd(r.gdv)}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function CashflowChart({ r }: { r: FeasibilityResult }) {
  // Quarterly buckets keep the chart readable for long projects.
  const quarters: { label: string; net: number; cumulative: number; inflow: number; outflow: number }[] = [];
  r.months.forEach((m, idx) => {
    const q = Math.floor(idx / 3);
    if (!quarters[q]) quarters[q] = { label: m.label, net: 0, cumulative: 0, inflow: 0, outflow: 0 };
    quarters[q].net += m.net;
    quarters[q].inflow += m.revenue;
    quarters[q].outflow += m.land + m.build + m.saleCosts;
    quarters[q].cumulative = m.cumulative;
  });
  const W = 720;
  const H = 220;
  const pad = 28;
  const maxAbs = Math.max(1, ...quarters.map((q) => Math.max(Math.abs(q.net), Math.abs(q.cumulative))));
  const y = (v: number) => H / 2 - (v / maxAbs) * (H / 2 - pad);
  const bw = (W - pad * 2) / Math.max(1, quarters.length);
  const line = quarters.map((q, i) => `${i === 0 ? "M" : "L"}${pad + bw * i + bw / 2},${y(q.cumulative)}`).join(" ");
  return (
    <section className="card p-4">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="label">Cashflow by quarter</span>
        <span className="flex-1" />
        <span className="text-[11.5px] text-ink-3 flex items-center gap-3">
          <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 bg-ok/70 rounded-sm" /> Net in</span>
          <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 bg-danger/60 rounded-sm" /> Net out</span>
          <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-accent" /> Cumulative</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto mt-2" role="img" aria-label="Quarterly net cashflow and cumulative cash position">
        <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} className="stroke-line-strong" strokeWidth={1} />
        {quarters.map((q, i) => {
          const top = Math.min(y(q.net), H / 2);
          const h = Math.abs(y(q.net) - H / 2);
          return (
            <g key={i}>
              <rect x={pad + bw * i + bw * 0.15} y={top} width={bw * 0.7} height={Math.max(0.5, h)} className={q.net >= 0 ? "fill-ok/70" : "fill-danger/60"}>
                <title>{`${q.label}: net ${fmtUsd(q.net)} · in ${fmtUsd(q.inflow)} · out ${fmtUsd(q.outflow)} · cumulative ${fmtUsd(q.cumulative)}`}</title>
              </rect>
              {(i % Math.ceil(quarters.length / 8) === 0 || i === quarters.length - 1) && (
                <text x={pad + bw * i + bw / 2} y={H - 6} textAnchor="middle" className="fill-ink-3" fontSize={10}>
                  {q.label}
                </text>
              )}
            </g>
          );
        })}
        <path d={line} fill="none" className="stroke-ink" strokeWidth={1.75} />
      </svg>
      <details className="mt-2">
        <summary className="text-[12px] text-ink-3 cursor-pointer">Quarterly table</summary>
        <table className="data w-full mt-2 text-[12.5px]">
          <thead>
            <tr>
              <th className="text-left">Quarter from</th>
              <th className="text-right">In</th>
              <th className="text-right">Out</th>
              <th className="text-right">Net</th>
              <th className="text-right">Cumulative</th>
            </tr>
          </thead>
          <tbody>
            {quarters.map((q) => (
              <tr key={q.label}>
                <td>{q.label}</td>
                <td className="num text-right">{fmtUsd(q.inflow)}</td>
                <td className="num text-right">{fmtUsd(q.outflow)}</td>
                <td className={`num text-right ${q.net < 0 ? "text-danger" : ""}`}>{fmtUsd(q.net)}</td>
                <td className={`num text-right ${q.cumulative < 0 ? "text-danger" : ""}`}>{fmtUsd(q.cumulative)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
