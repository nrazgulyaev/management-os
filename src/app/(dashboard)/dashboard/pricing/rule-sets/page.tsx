import { humanize } from "@/lib/display";
import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import {
  countPricingRulesPerSet,
  listPricingRuleSets,
} from "@/features/dynamic-pricing/services";
import { listVillas } from "@/features/villas/services";
import { rulePlaces } from "@/features/dynamic-pricing/rule-places";
import { RuleSetAddButton } from "@/components/dynamic-pricing/rule-set-add-button";

export const metadata = { title: "Price rules" };
export const dynamic = "force-dynamic";

export default async function RuleSetsPage() {
  const [sets, ruleCounts, villas] = await Promise.all([
    listPricingRuleSets(),
    countPricingRulesPerSet(),
    listVillas().catch(() => []),
  ]);
  const places = rulePlaces(villas);
  const active = sets.filter((rs) => rs.status === "active").length;

  /* ---- villas covered (scope-based; engine precedence is villa > project > global) ---- */
  function coverage(rs: (typeof sets)[number]): { main: string; sub?: string } {
    if (rs.scopeType === "villa") {
      const v = villas.find((x) => x.id === rs.villaId);
      return v
        ? { main: v.unitCode, sub: v.projectName }
        : { main: "1 villa", sub: undefined };
    }
    if (rs.scopeType === "project") {
      const inProject = villas.filter((x) => x.projectId === rs.projectId);
      return {
        main: `${inProject.length} villa${inProject.length === 1 ? "" : "s"}`,
        sub: inProject[0]?.projectName,
      };
    }
    return {
      main: `All ${villas.length} villas`,
      sub: "unless a villa or project has its own",
    };
  }

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/pricing", label: "Prices" }}
        title="Price rules"
        lead="A villa's own rules come first, then its project's, then the ones for all villas."
        actions={sets.length > 0 && <RuleSetAddButton {...places} />}
      />
      {sets.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No price rules yet" actions={<RuleSetAddButton {...places} />}>
          Set a base price once, then say how it changes: weekends, busy weeks, last days before arrival.
        </WorkEmpty>
      ) : (
        <WorkCard title="All rules" count={sets.length} note={`${active} in use`}>
          <ul className="stays ways">
            {sets.map((rs) => {
              const counts = ruleCounts.get(rs.id) ?? { total: 0, active: 0 };
              const cov = coverage(rs);
              return (
                <li key={rs.id} data-past={rs.status !== "active" || undefined}>
                  <div className="who">
                    <Link href={`/dashboard/pricing/rule-sets/${rs.id}`}>{rs.name}</Link>
                    <small>{rs.scopeType === "global" ? "For all villas" : rs.scopeType === "project" ? "For one project" : "For one villa"}</small>
                  </div>
                  <div className="when">
                    <b>{cov.main}</b>
                    {cov.sub && <small>{cov.sub}</small>}
                  </div>
                  <div className="when">
                    <b>
                      {counts.total} {counts.total === 1 ? "rule" : "rules"}
                    </b>
                    <small>{counts.active === counts.total ? "all switched on" : `${counts.active} switched on`}</small>
                  </div>
                  <StateDot tone={rs.status === "active" ? "ok" : rs.status === "paused" ? "warn" : "quiet"}>{rs.status === "active" ? "In use" : humanize(rs.status)}</StateDot>
                  <div className="sum">
                    {rs.currency} {(Number(rs.baseRateMinor) / 100).toLocaleString("en-GB")}
                  </div>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
