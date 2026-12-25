import { showDate } from "@/lib/display";
import Link from "next/link";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { StartInspectionButton } from "@/components/operations/inspections/start-inspection-button";
import { awaitingInspection, listInspections, listTemplates, orgVillaOptions, passStats, type PassStat } from "@/features/operations/inspection-queries";

export const metadata = { title: "Operations · Inspections" };
export const dynamic = "force-dynamic";

function StatTable({ title, rows }: { title: string; rows: PassStat[] }) {
  return (
    <Card padding="none" overflowHidden>
      <div className="p-4 text-[13px] font-semibold text-ink">{title} <span className="text-ink-3 font-normal">· last 90 days</span></div>
      {rows.length === 0 ? <div className="px-4 pb-4 text-[13px] text-ink-3">No completed inspections yet.</div> : (
        <table className="data w-full">
          <thead><tr><th className="text-left">Name</th><th className="num">Inspections</th><th className="num">Pass rate</th><th className="num">Avg score</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key}><td className="row-title">{r.label}</td><td className="num">{r.inspections}</td>
              <td className="num">{r.passRatePct === null ? "—" : `${r.passRatePct}%`}</td><td className="num">{r.avgScorePct === null ? "—" : `${r.avgScorePct}%`}</td></tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

export default async function InspectionsPage() {
  await requirePermission("operations.read");
  const org = await requireOrgId();
  const [rows, awaiting, stats, villas, templates] = await Promise.all([
    listInspections(org, { limit: 100 }), awaitingInspection(org), passStats(org), orgVillaOptions(org), listTemplates(org),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb"><Link href="/dashboard/operations">Operations</Link> / <span>Inspections</span></div>
          <h1>Inspections</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Walk a villa against a checklist before the next guest. Failed items can raise a maintenance ticket or damage report in one tap; passing a turnover inspection marks the turnover done.
          </p>
        </div>
        <div className="actions"><Link href="/dashboard/operations/inspections/templates" className="btn btn-secondary btn-sm">Templates ({templates.length})</Link></div>
      </div>

      <Card padding="default">
        <div className="text-[13px] font-semibold text-ink mb-3">Start an ad-hoc inspection</div>
        <StartInspectionButton villas={villas} templates={templates} />
      </Card>

      <Card padding="none" overflowHidden>
        <div className="p-4 text-[13px] font-semibold text-ink">Waiting for inspection (turnovers)</div>
        {awaiting.length === 0 ? <div className="px-4 pb-4 text-[13px] text-ink-3">No turnovers are in the Inspection column.</div> : (
          <ul className="divide-y divide-line-soft">
            {awaiting.map((a) => (
              <li key={a.turnoverId} className="p-4 flex items-center justify-between gap-3">
                <div className="text-[14px] text-ink">{a.villaCode} <span className="text-ink-3">· {showDate(a.turnoverDate)}</span></div>
                {a.openInspectionId
                  ? <Link className="btn btn-secondary btn-sm" href={`/dashboard/operations/inspections/${a.openInspectionId}`}>Continue</Link>
                  : <StartInspectionButton turnoverId={a.turnoverId} />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <StatTable title="Pass rate by villa" rows={stats.byVilla} />
        <StatTable title="Pass rate by inspector" rows={stats.byInspector} />
      </div>

      <Card padding="none" overflowHidden>
        <div className="p-4 text-[13px] font-semibold text-ink">Recent inspections</div>
        {rows.length === 0 ? <div className="px-4 pb-4 text-[13px] text-ink-3">No inspections yet.</div> : (
          <table className="data w-full">
            <thead><tr><th className="text-left">Villa</th><th className="text-left">Inspector</th><th className="text-left">Started</th><th className="text-left">Status</th><th className="num">Score</th><th className="num">Failed</th><th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="row-title"><Link href={`/dashboard/operations/inspections/${r.id}`}>{r.villaCode}</Link> <span className="text-ink-3 text-[12px]">{r.kind === "turnover" ? "turnover" : "ad-hoc"}</span></td>
                <td>{r.inspectorName ?? "—"}</td>
                <td>{r.startedAt.slice(0, 16).replace("T", " ")}</td>
                <td>{r.status === "completed" ? <HandoffBadge tone={r.result === "passed" ? "ok" : "danger"}>{r.result === "passed" ? "Passed" : "Failed"}</HandoffBadge> : <HandoffBadge tone="soft">{r.status.replace("_", " ")}</HandoffBadge>}</td>
                <td className="num">{r.scorePct === null ? "—" : `${r.scorePct}%`}</td>
                <td className="num">{r.status === "completed" ? r.itemsFailed : "—"}</td>
                <td className="text-right">{r.status === "completed" && <StartInspectionButton reinspectOf={r.id} label="Re-inspect" />}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
