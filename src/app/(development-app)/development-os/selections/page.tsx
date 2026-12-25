import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { CategoryCard, NewCategoryForm, ReviewButtons, VariationActions } from "@/components/development/selections/selections-client";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import {
  getCatalog,
  listProjectUnitsWithSelections,
  listSelectionProjects,
  listSelectionsForReview,
  listUnitTypes,
  listVariations,
  projectInOrg,
} from "@/lib/development/server/selections/selections";
import { formatDelta, formatUsdMinor, isCategoryLocked, usdMinorToInput } from "@/lib/development/selections/selections-pure";
import { formatDate } from "@/lib/utils";

/**
 * Buyer selections / upgrades: the per-project catalog (categories with a buyer
 * deadline, options with a USD price delta), the review queue, and the contract
 * variations that approvals create. A variation is only a pending record: contract
 * totals, payment schedules and invoices are never changed from this page.
 */
export const metadata: Metadata = { title: "Buyer selections · Development OS" };
export const dynamic = "force-dynamic";

type SP = { project?: string };

export default async function SelectionsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const orgId = await requireOrgId();
  const projects = await safeQuery("selections.projects", listSelectionProjects(orgId), []);
  const requested = sp.project && (await projectInOrg(orgId, sp.project)) ? sp.project : null;
  const projectId = requested ?? projects[0]?.id ?? null;
  const project = projects.find((p) => p.id === projectId) ?? null;

  const [catalog, unitTypes, submitted, decided, variations, units] = projectId
    ? await Promise.all([
        safeQuery("selections.catalog", getCatalog(orgId, projectId), []),
        safeQuery("selections.unit-types", listUnitTypes(orgId, projectId), []),
        safeQuery("selections.submitted", listSelectionsForReview(orgId, projectId, ["submitted"]), []),
        safeQuery("selections.decided", listSelectionsForReview(orgId, projectId, ["approved", "rejected"]), []),
        safeQuery("selections.variations", listVariations(orgId, projectId), []),
        safeQuery("selections.units", listProjectUnitsWithSelections(orgId, projectId), []),
      ])
    : [[], [], [], [], [], []];

  const pendingVariations = variations.filter((v) => v.status === "pending_amendment");
  const pendingTotal = pendingVariations.reduce((s, v) => s + v.priceDeltaUsdMinor, 0n);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <span>Buyer selections</span>
          </div>
          <h1>Buyer selections</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            Set up what buyers can choose (flooring, kitchen, pool tiles…) and by when. Buyers pick in their portal, you approve or reject each
            choice. An approved upgrade creates a <strong>variation pending contract amendment</strong>: nothing is added to the contract,
            the payment schedule or any invoice automatically.
          </p>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="card p-6 text-[13px] text-ink-3">No projects yet. Create a project first.</div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap gap-2">
            {projects.map((p) => (
              <Link key={p.id} href={`/development-os/selections?project=${p.id}`} className={"badge " + (p.id === projectId ? "badge-ink" : "badge-soft")}>
                {p.name}
                {p.pending > 0 ? ` · ${p.pending} to review` : ""}
              </Link>
            ))}
          </div>

          {projectId && (
            <>
              <section className="flex flex-col gap-3">
                <h2 className="label">To review ({submitted.length})</h2>
                <div className="card p-0 overflow-x-auto">
                  {submitted.length === 0 ? (
                    <div className="p-6 text-[13px] text-ink-3">Nothing waiting. Submitted buyer choices appear here.</div>
                  ) : (
                    <table className="data w-full text-[13px]">
                      <thead>
                        <tr>
                          <th>Unit</th>
                          <th>Buyer</th>
                          <th>Category</th>
                          <th>Choice</th>
                          <th className="text-right">Price delta</th>
                          <th>Submitted</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {submitted.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <Link href={`/development-os/selections/unit/${r.villaId}`} className="row-title">
                                {r.unitCode}
                              </Link>
                            </td>
                            <td>{r.buyerName}</td>
                            <td>{r.categoryName}</td>
                            <td>{r.optionName}</td>
                            <td className="num text-right">{formatDelta(r.priceDeltaUsdMinor)}</td>
                            <td>{r.submittedAt ? formatDate(r.submittedAt, "short") : "—"}</td>
                            <td>
                              <ReviewButtons selectionId={r.id} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>

              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="label">Contract variations ({variations.length})</h2>
                  {pendingVariations.length > 0 && (
                    <HandoffBadge tone="warn">
                      {pendingVariations.length} pending contract amendment · {formatUsdMinor(pendingTotal)}
                    </HandoffBadge>
                  )}
                </div>
                <div className="card p-0 overflow-x-auto">
                  {variations.length === 0 ? (
                    <div className="p-6 text-[13px] text-ink-3">No variations yet. Approving a priced upgrade creates one.</div>
                  ) : (
                    <table className="data w-full text-[13px]">
                      <thead>
                        <tr>
                          <th>Unit</th>
                          <th>Variation</th>
                          <th className="text-right">Price delta (USD)</th>
                          <th>Status</th>
                          <th>Contract</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {variations.map((v) => (
                          <tr key={v.id}>
                            <td>{v.unitCode}</td>
                            <td>
                              {v.title}
                              {v.resolutionNote && <div className="text-[11px] text-ink-3">{v.resolutionNote}</div>}
                            </td>
                            <td className="num text-right">{formatDelta(v.priceDeltaUsdMinor)}</td>
                            <td>
                              {v.status === "pending_amendment" ? (
                                <HandoffBadge tone="warn">Variation pending contract amendment</HandoffBadge>
                              ) : v.status === "amended" ? (
                                <HandoffBadge tone="ok">Amended</HandoffBadge>
                              ) : (
                                <HandoffBadge tone="soft">Cancelled</HandoffBadge>
                              )}
                            </td>
                            <td>
                              {v.contractGroupId ? (
                                <Link href={`/development-os/contracts/${v.contractGroupId}`} className="underline">
                                  Open contract
                                </Link>
                              ) : (
                                <span className="text-ink-3">No contract yet</span>
                              )}
                              {v.changeOrderId && <div className="text-[11px] text-ink-3">Change order drafted</div>}
                            </td>
                            <td>
                              <VariationActions variationId={v.id} pending={v.status === "pending_amendment"} hasChangeOrder={!!v.changeOrderId} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                <p className="text-[12px] text-ink-3">
                  Amend the contract manually (and issue any invoice yourself), then record the outcome here. Recording an outcome only updates this
                  list. &quot;Draft change order&quot; opens a requested (not approved) construction change order for the cost side.
                </p>
              </section>

              <section className="flex flex-col gap-3">
                <h2 className="label">Catalog ({catalog.length} categor{catalog.length === 1 ? "y" : "ies"})</h2>
                <NewCategoryForm projectId={projectId} />
                {catalog.length === 0 && <div className="card p-6 text-[13px] text-ink-3">No categories yet. Add one above, then its options.</div>}
                {catalog.map((c) => (
                  <CategoryCard
                    key={c.id}
                    unitTypes={unitTypes}
                    category={{
                      id: c.id,
                      name: c.name,
                      description: c.description,
                      deadline: c.deadline,
                      deadlineLabel: c.deadline ? formatDate(c.deadline, "short") : "",
                      locked: isCategoryLocked(c.deadline),
                      options: c.options.map((o) => ({
                        id: o.id,
                        name: o.name,
                        description: o.description,
                        imageUrl: o.imageUrl,
                        priceUsd: usdMinorToInput(o.priceDeltaUsdMinor),
                        priceLabel: formatDelta(o.priceDeltaUsdMinor),
                        costEstimateUsd: o.costEstimateUsdMinor == null ? null : usdMinorToInput(o.costEstimateUsdMinor),
                        leadTimeDays: o.leadTimeDays,
                        unitTypeIds: o.unitTypeIds,
                      })),
                    }}
                  />
                ))}
              </section>

              <section className="flex flex-col gap-3">
                <h2 className="label">Units — what to build</h2>
                <div className="card p-0 overflow-x-auto">
                  <table className="data w-full text-[13px]">
                    <thead>
                      <tr>
                        <th>Unit</th>
                        <th>Choices made</th>
                        <th>Approved</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {units.length === 0 && (
                        <tr>
                          <td colSpan={4} className="p-4 text-ink-3">
                            No units in {project?.name ?? "this project"}.
                          </td>
                        </tr>
                      )}
                      {units.map((u) => (
                        <tr key={u.id}>
                          <td>
                            <span className="row-title">{u.unit_code}</span> {u.name ?? ""}
                          </td>
                          <td className="num">{u.picks}</td>
                          <td className="num">{u.approved}</td>
                          <td>
                            <Link href={`/development-os/selections/unit/${u.id}`} className="underline">
                              Site summary
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {decided.length > 0 && (
                <section className="flex flex-col gap-3">
                  <h2 className="label">Decided ({decided.length})</h2>
                  <div className="card p-0 overflow-x-auto">
                    <table className="data w-full text-[13px]">
                      <tbody>
                        {decided.map((r) => (
                          <tr key={r.id}>
                            <td>{r.unitCode}</td>
                            <td>{r.categoryName}</td>
                            <td>{r.optionName}</td>
                            <td className="num text-right">{formatDelta(r.priceDeltaUsdMinor)}</td>
                            <td>
                              <HandoffBadge tone={r.status === "approved" ? "ok" : "danger"}>{humanize(r.status)}</HandoffBadge>
                              {r.reviewNote && <div className="text-[11px] text-ink-3">{r.reviewNote}</div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </DevelopmentShell>
  );
}
