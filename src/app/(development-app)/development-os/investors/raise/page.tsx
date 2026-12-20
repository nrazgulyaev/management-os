import type { Metadata } from "next";
import Link from "next/link";
import { DevelopmentShell } from "@/components/development/development-shell";
import { RaiseClient, type RaiseData } from "@/components/development/capital-raise/raise-client";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { getRaiseView, listRaiseProjects } from "@/lib/development/server/capital-raise/capital-raise";

export const metadata: Metadata = { title: "Capital raise · Development OS" };
export const dynamic = "force-dynamic";

const s = (v: bigint | null) => (v === null ? null : v.toString());

export default async function CapitalRaisePage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const orgId = await requireOrgId();
  const { project } = await searchParams;
  const projects = await safeQuery("raise.projects", listRaiseProjects(orgId), []);
  const selected = projects.find((p) => p.id === project) ?? projects[0] ?? null;
  const view = selected ? await safeQuery("raise.view", getRaiseView(orgId, selected.id), null) : null;

  // Serialize bigint -> string for the client boundary.
  const data: RaiseData | null = view
    ? {
        project: view.project,
        target: view.target
          ? { targetMinor: s(view.target.targetMinor)!, targetCloseDate: view.target.targetCloseDate, notes: view.target.notes }
          : null,
        prospects: view.prospects.map((p) => ({ ...p, amountMinor: p.amountMinor.toString() })),
        activity: view.activity,
        users: view.users,
        investors: view.investors,
        committedMinor: s(view.committedMinor)!,
        receivedDrawdownsMinor: s(view.receivedDrawdownsMinor)!,
        receivedCallsMinor: s(view.receivedCallsMinor)!,
        pipeline: { unweightedMinor: s(view.pipeline.unweightedMinor)!, weightedMinor: s(view.pipeline.weightedMinor)!, count: view.pipeline.count },
        capacity: {
          uncommittedMinor: s(view.capacity.uncommittedMinor),
          uncoveredWeightedMinor: s(view.capacity.uncoveredWeightedMinor),
          uncoveredUnweightedMinor: s(view.capacity.uncoveredUnweightedMinor),
        },
        need: { source: view.need.source, minor: s(view.need.minor), label: view.need.label },
        gap: {
          needMinor: s(view.gap.needMinor),
          receivedMinor: s(view.gap.receivedMinor)!,
          committedUncalledMinor: s(view.gap.committedUncalledMinor)!,
          expectedMinor: s(view.gap.expectedMinor)!,
          gapMinor: s(view.gap.gapMinor),
          surplusMinor: s(view.gap.surplusMinor),
          coveragePct: view.gap.coveragePct,
        },
      }
    : null;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/investors">Investors</Link> /{" "}
            <span>Capital raise</span>
          </div>
          <h1>Capital raise</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Track prospective investors from first contact to a real commitment, and see how much of each project&apos;s
            funding need is received, committed, expected or still open.
          </p>
        </div>
      </div>
      {projects.length === 0 ? (
        <div className="card p-6 text-[13px] text-ink-3">No projects yet. Create a project first.</div>
      ) : (
        <RaiseClient projects={projects} selectedId={selected!.id} data={data} />
      )}
    </DevelopmentShell>
  );
}
