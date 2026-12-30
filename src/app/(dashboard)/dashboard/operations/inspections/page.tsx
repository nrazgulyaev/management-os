import Link from "next/link";
import { DateTile, FigureStrip, StateDot, VillaThumb, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { StartInspectionButton } from "@/components/operations/inspections/start-inspection-button";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { awaitingInspection, listInspections, listTemplates, orgVillaOptions, passStats, type PassStat } from "@/features/operations/inspection-queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Villa checks" };
export const dynamic = "force-dynamic";

function Passed({ title, rows }: { title: string; rows: PassStat[] }) {
  return (
    <WorkCard title={title} note="Last 90 days">
      <ul className="peers">
        {rows.map((r) => (
          <li key={r.key}>
            <span>
              {r.label}
              <small>
                {r.inspections} {r.inspections === 1 ? "check" : "checks"}
              </small>
            </span>
            <i aria-hidden>
              <u style={{ width: `${r.passRatePct ?? 0}%` }} />
            </i>
            <b>{r.passRatePct === null ? "None" : `${r.passRatePct}%`}</b>
          </li>
        ))}
      </ul>
    </WorkCard>
  );
}

export default async function InspectionsPage() {
  await requirePermission("operations.read");
  const org = await requireOrgId();
  const [rows, awaiting, stats, villas, templates] = await Promise.all([
    listInspections(org, { limit: 100 }),
    awaitingInspection(org),
    passStats(org),
    orgVillaOptions(org),
    listTemplates(org),
  ]);
  const photos = await getVillaHeroUrls([...new Set([...rows, ...awaiting].map((r) => r.villaId))]).catch((): Record<string, string> => ({}));
  const open = rows.filter((r) => r.status === "in_progress");
  const done = rows.filter((r) => r.status !== "in_progress");
  const finished = rows.filter((r) => r.status === "completed");
  const passed = finished.filter((r) => r.result === "passed").length;

  const row = (r: (typeof rows)[number]) => {
    const live = r.status === "in_progress";
    const ok = r.result === "passed";
    return (
      <li key={r.id} data-past={r.status === "cancelled" || undefined}>
        <VillaThumb url={photos[r.villaId]} code={r.villaCode} />
        <div className="who">
          <Link href={`/dashboard/operations/inspections/${r.id}`}>{r.villaCode}</Link>
          <small>{[r.kind === "turnover" ? "After cleaning" : "Extra check", r.inspectorName].filter(Boolean).join(", ")}</small>
        </div>
        <div className="when">
          <b>{r.scorePct !== null ? `${r.scorePct}%${r.itemsFailed > 0 ? `, ${r.itemsFailed} wrong` : ""}` : `${r.itemsTotal} points`}</b>
          <small>{stayMoment(r.startedAt)}</small>
        </div>
        <StateDot tone={live ? "warn" : r.status === "cancelled" ? "quiet" : ok ? "ok" : "danger"}>{live ? "Going on" : r.status === "cancelled" ? "Cancelled" : ok ? "Passed" : "Not passed"}</StateDot>
        {r.status === "completed" && !ok && (
          <div className="menu">
            <StartInspectionButton reinspectOf={r.id} label="Check again" quiet />
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Villa checks"
        lead="Walk through a villa by a list before the next guest. A fault becomes a repair in one tap."
        actions={
          <Link href="/dashboard/operations/inspections/templates" className="btn btn-secondary">
            Lists of points
          </Link>
        }
      />
      <FigureStrip
        lead={{ label: "Villas to check", value: awaiting.length, sub: awaiting.length > 0 ? "Cleaned and waiting" : "Nobody is waiting" }}
        rest={[
          { label: "Going on", value: open.length, sub: "Started, not finished" },
          { label: "Passed", value: finished.length > 0 ? `${Math.round((passed / finished.length) * 100)}%` : "None", sub: finished.length > 0 ? `${passed} of the last ${finished.length}` : "No finished checks yet" },
          { label: "Lists of points", value: templates.length, sub: templates.length > 0 ? "Ready to use" : "Add one to start", tone: templates.length === 0 ? "warn" : undefined },
        ]}
      />
      {awaiting.length > 0 && (
        <WorkCard title="Waiting for a check" count={awaiting.length} note="When a villa passes, its cleaning is marked done.">
          <ul className="stays waits">
            {awaiting.map((a) => (
              <li key={a.turnoverId}>
                <DateTile iso={a.turnoverDate} />
                <div className="who">
                  <b>{a.villaCode}</b>
                  <small>Cleaned, guest change on {stayDay(a.turnoverDate)}</small>
                </div>
                {a.openInspectionId ? (
                  <Link className="btn btn-primary" href={`/dashboard/operations/inspections/${a.openInspectionId}`}>
                    Continue
                  </Link>
                ) : (
                  <StartInspectionButton turnoverId={a.turnoverId} label="Start the check" />
                )}
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
      <WorkCard title="Check a villa now" note="For any villa, without a cleaning.">
        {templates.length === 0 ? (
          <p className="case-none">
            First add a list of points to walk through. <Link href="/dashboard/operations/inspections/templates">Add a list</Link>
          </p>
        ) : (
          <StartInspectionButton villas={villas} templates={templates} label="Start the check" />
        )}
      </WorkCard>
      {finished.length > 0 && (
        <div className="work-pair">
          <Passed title="Passed by villa" rows={stats.byVilla} />
          <Passed title="Passed by person" rows={stats.byInspector} />
        </div>
      )}
      {rows.length > 0 && (
        <WorkCard title="All checks" count={rows.length}>
          {[
            { title: "Going on", rows: open },
            { title: "Finished", rows: done },
          ]
            .filter((g) => g.rows.length > 0)
            .map((g) => (
              <section key={g.title} className="work-group">
                <h3>
                  {g.title} <span>{g.rows.length}</span>
                </h3>
                <ul className="stays repairs direct">{g.rows.map(row)}</ul>
              </section>
            ))}
        </WorkCard>
      )}
    </div>
  );
}
