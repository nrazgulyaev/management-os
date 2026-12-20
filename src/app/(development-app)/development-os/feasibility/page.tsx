import type { Metadata } from "next";
import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { NewModelForm } from "@/components/development/feasibility/feasibility-client";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { listFeasibilityProjects, listModels } from "@/lib/development/server/feasibility/feasibility";
import { computeFeasibility, fmtPct, fmtUsd, validateInputs } from "@/lib/development/feasibility/feasibility-pure";
import { formatDate } from "@/lib/utils";
import { MarketSignalCard } from "@/components/market-signal/market-signal-card";
import { getLatestAreaSignal, listOrgProjectAreas, marketSignalUrl } from "@/lib/market-signal/server/market-signal";

/**
 * Project feasibility models: land + build + sales → profit, IRR, max land
 * bid, scenarios. A project's baseline model can be shared with its investors.
 */
export const metadata: Metadata = { title: "Feasibility · Development OS" };
export const dynamic = "force-dynamic";

export default async function FeasibilityPage() {
  const orgId = await requireOrgId();
  const [models, projects] = await Promise.all([
    safeQuery("feasibility.models", listModels(orgId), []),
    safeQuery("feasibility.projects", listFeasibilityProjects(orgId), []),
  ]);

  const signalEnabled = marketSignalUrl() !== null;
  const areaGroups = await safeQuery("feasibility.market-areas", listOrgProjectAreas(orgId), []);
  const areaSignals = await Promise.all(
    areaGroups.map(async (g) => ({ ...g, signal: signalEnabled ? await getLatestAreaSignal(g.area) : null })),
  );

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <span>Feasibility</span>
          </div>
          <h1>Feasibility</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Model a project before you commit: land, construction and sales in, profit, IRR, peak funding and the highest
            land price that still meets your targets out. Compare Base, Downside and Upside, and share the project&apos;s
            baseline with its investors.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        <NewModelForm projects={projects} />

        <section className="card p-0 overflow-x-auto">
          {models.length === 0 ? (
            <div className="p-6 text-[13px] text-ink-3">
              No models yet. Pick a project above to start from its land, budget, units and prices — or model a land
              opportunity from scratch.
            </div>
          ) : (
            <table className="data w-full text-[13px]">
              <thead>
                <tr>
                  <th className="text-left">Model</th>
                  <th className="text-left">Project</th>
                  <th className="text-right">GDV</th>
                  <th className="text-right">Profit</th>
                  <th className="text-right">Profit on cost</th>
                  <th className="text-right">IRR</th>
                  <th className="text-left">Status</th>
                  <th className="text-right">Updated</th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => {
                  const ok = validateInputs(m.inputs).length === 0;
                  const r = ok ? computeFeasibility(m.inputs) : null;
                  return (
                    <tr key={m.id}>
                      <td className="row-title">
                        <Link href={`/development-os/feasibility/${m.id}`} className="hover:underline">
                          {m.name}
                        </Link>
                      </td>
                      <td>{m.projectName ?? <span className="text-ink-3">Land opportunity</span>}</td>
                      <td className="num text-right">{r ? fmtUsd(r.gdv) : "—"}</td>
                      <td className={`num text-right ${r && r.profit < 0 ? "text-danger" : ""}`}>{r ? fmtUsd(r.profit) : "—"}</td>
                      <td className="num text-right">{r ? fmtPct(r.profitOnCost) : "—"}</td>
                      <td className="num text-right">{r ? (r.irr === null ? (r.profit > 0 ? "Self-funded" : "—") : fmtPct(r.irr)) : "—"}</td>
                      <td>
                        <div className="flex gap-1 flex-wrap">
                          {!ok && <HandoffBadge tone="warn">Incomplete</HandoffBadge>}
                          {m.isBaseline && <HandoffBadge tone="gold">Baseline</HandoffBadge>}
                          {m.sharedAt && <HandoffBadge tone="ok">Shared with investors</HandoffBadge>}
                        </div>
                      </td>
                      <td className="num text-right">{formatDate(m.updatedAt, "short")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {areaSignals.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2">
            {areaSignals.map((g) => (
              <MarketSignalCard
                key={g.area}
                area={g.area}
                enabled={signalEnabled}
                signal={g.signal}
                context={`Your projects here: ${g.projects.slice(0, 4).join(", ")}`}
              />
            ))}
          </div>
        )}
      </div>
    </DevelopmentShell>
  );
}
