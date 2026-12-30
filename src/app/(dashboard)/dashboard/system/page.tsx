import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkCard, WorkLinks } from "@/components/dashboard/work-page";
import { RunRows } from "@/components/jobs/run-rows";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { SystemHead } from "@/components/system/system-head";
import { gateName, MODE, SETTING } from "@/components/system/words";
import { listJobRuns } from "@/features/jobs/services";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listBuckets } from "@/features/system/storage-overview";
import { getProductionGateReport } from "@/lib/deployment/production-gates";
import { getEnvReadinessReport } from "@/lib/env/validation";

export const metadata = { title: "System" };
export const dynamic = "force-dynamic";

export default async function SystemCabinetPage() {
  const { allowed } = await requireCabinetAccess("system");
  if (!allowed) return <CabinetGate cabinet="System" />;
  const runs = await listJobRuns({ limit: 100 }).catch(() => []);
  const gates = getProductionGateReport();
  const env = getEnvReadinessReport();

  const dayAgo = Date.now() - 86_400_000;
  const today = runs.filter((r) => new Date(r.startedAt).getTime() >= dayAgo);
  const failed = today.filter((r) => r.status === "failed" || r.status === "partial_success").length;
  const passed = gates.results.filter((g) => g.ok).length;
  const problems = [
    ...gates.results.filter((g) => !g.ok).map((g) => ({ key: g.key, name: gateName(g.key), text: g.message, tone: g.severity === "critical" ? ("danger" as const) : ("warn" as const), label: g.severity === "critical" ? "Must be fixed" : "Worth a look" })),
    ...env.items.filter((i) => i.status === "fatal").map((i) => ({ key: i.key, name: i.key, text: i.message, ...SETTING.fatal! })),
  ];

  return (
    <div className="work">
      <SystemHead on="/dashboard/system" title="System" lead="Is everything the platform stands on in order." />
      <DbStatusNotice />
      <FigureStrip
        lead={{ label: "Checks passed", value: `${passed} of ${gates.results.length}`, share: passed / gates.results.length, sub: MODE[gates.mode] }}
        rest={[
          { label: "Settings to fix", value: env.fatalCount, sub: `${env.warningCount} worth a look`, tone: env.fatalCount ? "danger" : undefined },
          { label: "Background jobs", value: today.length, sub: failed ? `${failed} with problems in 24 hours` : "in 24 hours, all well", tone: failed ? "warn" : undefined },
          { label: "Folders for files", value: listBuckets().length },
        ]}
      />
      <WorkCard title="What to fix" count={problems.length || undefined}>
        {problems.length === 0 ? (
          <p className="case-none">Nothing. All checks and settings are in order.</p>
        ) : (
          <ul className="stays launch">
            {problems.map((p) => (
              <li key={p.key}>
                <div className="who">
                  <b>{p.name}</b>
                </div>
                <div className="said">{p.text}</div>
                <StateDot tone={p.tone}>{p.label}</StateDot>
                <div className="acts">
                  <Link className="btn btn-sm btn-ghost" href="/dashboard/system/deployment">
                    All checks
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
      <WorkCard title="Last background work">{runs.length === 0 ? <p className="case-none">Nothing has run yet.</p> : <RunRows runs={runs.slice(0, 10)} />}</WorkCard>
      <WorkLinks
        label="More"
        links={[
          { href: "/dashboard/jobs", label: "Background jobs" },
          { href: "/dashboard/security/auth", label: "Who signs in" },
          { href: "/dashboard/audit", label: "Audit log" },
        ]}
      />
    </div>
  );
}
