import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { InstallStandardSetupButton } from "@/components/development/install-standard-setup-button";
import {
  SchemeEditor,
  SetupActiveToggle,
  TemplateEditor,
  type SchemeEditorValue,
  type TemplateEditorValue,
} from "@/components/development/sales/contract-setup-editors";
import { getDb } from "@/lib/db/client";
import { safeQuery } from "@/lib/development/safe-query";
import { getContractTemplates, getSalesSchemes } from "@/lib/development/server/contracts";
import { getDevelopmentProjects } from "@/lib/development/server/projects";
import {
  COMPONENT_TYPE_LABEL,
  TRIGGER_LABEL,
  type ComponentType,
  type TriggerType,
} from "@/lib/development/contract-setup-pure";

export const metadata: Metadata = { title: "Contract templates & payment schemes · Development OS" };
export const dynamic = "force-dynamic";

const BEARER: Record<string, string> = { buyer: "buyer", seller: "seller", split: "split" };

export default async function ContractSetupPage() {
  const db = getDb();
  const [templates, schemes, projects] = db
    ? await Promise.all([
        safeQuery("getContractTemplates", getContractTemplates({ includeInactive: true }), [], 4000),
        safeQuery("getSalesSchemes", getSalesSchemes(null, { includeInactive: true }), [], 4000),
        safeQuery("getDevelopmentProjects", getDevelopmentProjects(), [], 4000),
      ])
    : [[], [], []];
  const projectOptions = projects
    .filter((p) => p.realProjectId)
    .map((p) => ({ id: p.realProjectId as string, name: p.name }));
  const projectName = new Map(projectOptions.map((p) => [p.id, p.name]));

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/contracts">Contracts</Link> /{" "}
            <span>Templates &amp; payment schemes</span>
          </div>
          <h1>Contract templates &amp; payment schemes</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            A <strong>template</strong> splits the sale price into separate contracts (e.g.
            leasehold + construction management + service fee), each with its own tax. A{" "}
            <strong>payment scheme</strong> says when the buyer pays which share. Both are
            chosen when a reservation is converted into a contract; the contract keeps its own
            copy, so later edits never change signed deals.
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/contracts" className="btn btn-secondary">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Contracts
          </Link>
        </div>
      </div>

      {templates.length === 0 && schemes.length === 0 ? (
        <EmptyState
          title="No templates or payment schemes yet"
          description="Start with the standard Bali set — off-plan three-part (10% leasehold / 60% construction / service fee), completed leasehold, scheme 30/40/25/5 and full payment on signing — then adjust or add your own."
          action={<InstallStandardSetupButton variant="primary" label="Install standard set" />}
        />
      ) : null}

      <section className="mt-6">
        <div className="flex items-center justify-between mb-3">
          <span className="label">Contract templates</span>
          <TemplateEditor />
        </div>
        {templates.length === 0 ? (
          <p className="text-sm text-ink-3">No templates.</p>
        ) : (
          <div className="space-y-3">
            {templates.map((t) => {
              const editorValue: TemplateEditorValue = {
                id: t.id,
                name: t.name,
                description: t.description,
                applicableTo: t.applicableTo,
                components: t.components.map((c) => ({
                  componentName: c.componentName,
                  componentType: c.componentType as ComponentType,
                  defaultPercentValue: c.defaultPercentValue,
                  defaultAmountFormula: c.defaultAmountFormula,
                  defaultTaxRate: c.defaultTaxRate,
                  defaultTaxBearer: c.defaultTaxBearer,
                  defaultSplitPercent: c.defaultSplitPercent,
                })),
              };
              return (
                <div key={t.id} className="rounded-lg border border-line-soft bg-surface" data-testid="contract-template-card">
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium">{t.name}</div>
                      {t.description ? <div className="text-xs text-ink-3">{t.description}</div> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <HandoffBadge tone="soft">{t.applicableTo.replace("_", " ")}</HandoffBadge>
                      {!t.isActive ? <HandoffBadge tone="warn">Archived</HandoffBadge> : null}
                      {t.isActive ? <TemplateEditor initial={editorValue} /> : null}
                      <SetupActiveToggle kind="template" id={t.id} isActive={t.isActive} />
                    </div>
                  </div>
                  <div className="border-t border-line-soft px-4 py-2 overflow-x-auto">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Contract</th>
                          <th>Type</th>
                          <th className="num">Share of price</th>
                          <th className="num">Tax</th>
                          <th>Tax paid by</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.components.map((c) => (
                          <tr key={c.id}>
                            <td className="mono text-xs">{c.sequence}</td>
                            <td>{c.componentName}</td>
                            <td className="text-xs">{COMPONENT_TYPE_LABEL[c.componentType as ComponentType] ?? c.componentType}</td>
                            <td className="num">
                              {c.defaultAmountFormula === "computed_remainder"
                                ? "remainder"
                                : c.defaultPercentValue !== null
                                  ? `${c.defaultPercentValue}%`
                                  : "—"}
                            </td>
                            <td className="num">{c.defaultTaxRate}%</td>
                            <td className="text-xs">
                              {BEARER[c.defaultTaxBearer] ?? c.defaultTaxBearer}
                              {c.defaultTaxBearer === "split" && c.defaultSplitPercent !== null
                                ? ` (seller ${c.defaultSplitPercent}%)`
                                : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <span className="label">Payment schemes</span>
          <SchemeEditor projects={projectOptions} />
        </div>
        {schemes.length === 0 ? (
          <p className="text-sm text-ink-3">No payment schemes.</p>
        ) : (
          <div className="space-y-3">
            {schemes.map((s) => {
              const editorValue: SchemeEditorValue = {
                id: s.id,
                name: s.name,
                description: s.description,
                projectId: s.projectId,
                milestones: s.milestones.map((m) => ({
                  name: m.name,
                  triggerType: m.triggerType as TriggerType,
                  triggerValue: m.triggerValue,
                  collectionPercent: m.collectionPercent,
                  preInvoiceDaysBeforeTrigger: m.preInvoiceDaysBeforeTrigger,
                  dueDaysAfterInvoice: m.dueDaysAfterInvoice,
                })),
              };
              return (
                <div key={s.id} className="rounded-lg border border-line-soft bg-surface" data-testid="sales-scheme-card">
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-medium">{s.name}</div>
                      {s.description ? <div className="text-xs text-ink-3">{s.description}</div> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <HandoffBadge tone="soft">
                        {s.projectId ? projectName.get(s.projectId) ?? "project" : "all projects"}
                      </HandoffBadge>
                      {!s.isActive ? <HandoffBadge tone="warn">Archived</HandoffBadge> : null}
                      {s.isActive ? <SchemeEditor initial={editorValue} projects={projectOptions} /> : null}
                      <SetupActiveToggle kind="scheme" id={s.id} isActive={s.isActive} />
                    </div>
                  </div>
                  <div className="border-t border-line-soft px-4 py-2 overflow-x-auto">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Payment</th>
                          <th>Due</th>
                          <th className="num">Share</th>
                          <th className="num">Invoice / pay within</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.milestones.map((m) => (
                          <tr key={m.id}>
                            <td className="mono text-xs">{m.sequence}</td>
                            <td>{m.name}</td>
                            <td className="text-xs">
                              {TRIGGER_LABEL[m.triggerType as TriggerType] ?? m.triggerType}
                              {m.triggerValue !== null ? ` · ${m.triggerValue}` : ""}
                            </td>
                            <td className="num">{m.collectionPercent}%</td>
                            <td className="num text-xs">
                              {m.preInvoiceDaysBeforeTrigger}d before / {m.dueDaysAfterInvoice}d
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </DevelopmentShell>
  );
}
