import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FigureStrip, StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { SystemHead } from "@/components/system/system-head";
import { AREA, gateName, MODE, SETTING } from "@/components/system/words";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getProductionGateReport } from "@/lib/deployment/production-gates";
import { getEnvReadinessReport, type EnvReportItem } from "@/lib/env/validation";

export const metadata = { title: "Before a release" };
export const dynamic = "force-dynamic";

const inDir = (path: string, keep: (f: string) => boolean) => {
  const dir = join(process.cwd(), path);
  return existsSync(dir) ? readdirSync(dir).filter(keep).sort() : [];
};

function Settings({ items }: { items: EnvReportItem[] }) {
  return (
    <ul className="stays runs">
      {items.map((i) => {
        const state = SETTING[i.status] ?? SETTING.warning!;
        return (
          <li key={i.key}>
            <div className="who">
              <b className="setting-key">{i.key}</b>
              <small>{AREA[i.category]}</small>
            </div>
            <div className="said">{i.message}</div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            <span className="at">{i.redactedValue}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default async function DeploymentReadinessPage() {
  const { allowed } = await requireCabinetAccess("system");
  if (!allowed) return <CabinetGate cabinet="System" />;
  const env = getEnvReadinessReport();
  const gates = getProductionGateReport();
  const migrations = inDir("drizzle", (f) => f.endsWith(".sql") && f !== "seed.sql");
  const jobs = inDir("src/app/api/cron", (f) => existsSync(join(process.cwd(), "src/app/api/cron", f, "route.ts"))).length;
  const go = gates.ok && env.fatalCount === 0;
  const passed = gates.results.filter((g) => g.ok).length;
  const look = env.items.filter((i) => ["fatal", "missing", "warning"].includes(i.status)).sort((a, b) => Number(b.status === "fatal") - Number(a.status === "fatal"));
  const fine = env.items.filter((i) => !look.includes(i));

  return (
    <div className="work">
      <SystemHead on="/dashboard/system/deployment" title={go ? "Ready for a release" : "Not ready for a release"} lead={go ? "Go for staging: all checks passed. Look through the launch list by hand before the live site." : "No-go for now: first fix what is marked in red below."} />
      <FigureStrip
        lead={{ label: "Checks passed", value: `${passed} of ${gates.results.length}`, share: passed / gates.results.length, sub: MODE[env.mode] }}
        rest={[
          { label: "Must be fixed", value: env.fatalCount, sub: "settings", tone: env.fatalCount ? "danger" : undefined },
          { label: "Worth a look", value: env.warningCount, sub: "settings", tone: env.warningCount ? "warn" : undefined },
          ...(migrations.length ? [{ label: "Database changes", value: migrations.length, sub: `the last is ${migrations.at(-1)!.slice(0, 4)}` }] : []),
          ...(jobs ? [{ label: "Background jobs", value: jobs }] : []),
        ]}
      />
      <WorkCard title="Checks">
        <ul className="stays runs">
          {[...gates.results]
            .sort((a, b) => Number(a.ok) - Number(b.ok))
            .map((g) => (
              <li key={g.key}>
                <div className="who">
                  <b>{gateName(g.key)}</b>
                </div>
                <div className="said">{!g.ok ? g.message : /^Skipped/.test(g.message) ? <small>Checked only on the test and the live site</small> : null}</div>
                <StateDot tone={g.ok ? "ok" : g.severity === "critical" ? "danger" : "warn"}>{g.ok ? "Passed" : g.severity === "critical" ? "Must be fixed" : "Worth a look"}</StateDot>
                <span className="at" />
              </li>
            ))}
        </ul>
      </WorkCard>
      {look.length > 0 && (
        <WorkCard title="Settings to look at" count={look.length}>
          <Settings items={look} />
        </WorkCard>
      )}
      <WorkCard title="Settings in order" count={fine.length} note="Secret values are hidden">
        <Settings items={fine} />
      </WorkCard>
    </div>
  );
}
