import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { DamageAddButton } from "@/components/operations/damage-add-button";
import { DamageStatusActions } from "@/components/operations/damage-status-actions";
import { damageSaid, paysSaid, severitySaid } from "@/features/operations/ops-words";
import { listDamageReports } from "@/features/operations/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Damage" };
export const dynamic = "force-dynamic";

const DECIDE = ["open", "under_review"];
const SETTLE = ["approved", "repaired", "charged"];

export default async function DamageReportsPage() {
  const [reports, villas] = await Promise.all([listDamageReports({ limit: 200 }), listVillas()]);
  const nameOf = new Map(villas.map((v) => [v.id, v.name]));
  const photos = await getVillaHeroUrls([...new Set(reports.flatMap((r) => (r.villaId ? [r.villaId] : [])))]).catch((): Record<string, string> => ({}));
  const add = <DamageAddButton villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))} />;
  const decide = reports.filter((r) => DECIDE.includes(r.status));
  const settle = reports.filter((r) => SETTLE.includes(r.status));
  const over = reports.filter((r) => !DECIDE.includes(r.status) && !SETTLE.includes(r.status));
  const live = [...decide, ...settle];

  const row = (r: (typeof reports)[number]) => {
    const state = damageSaid(r.status);
    const cost = r.actualCostMinor ?? r.estimatedCostMinor;
    return (
      <li key={r.id} data-past={over.includes(r) || undefined}>
        <VillaThumb url={r.villaId ? photos[r.villaId] : undefined} code={r.villaCode} />
        <div className="who">
          <b>{r.title}</b>
          <small>{[(r.villaId && nameOf.get(r.villaId)) || r.villaCode, severitySaid(r.severity), paysSaid(r), stayDay(r.createdAt.slice(0, 10))].filter(Boolean).join(", ")}</small>
        </div>
        <div className="when">
          <b>{cost !== null && r.currency ? formatMoneyMinor(cost, r.currency) : "No sum yet"}</b>
          <small>
            {r.recoveryPosted ? (
              <Link href="/dashboard/finance/revenue">Charged to the guest</Link>
            ) : r.expensePosted ? (
              <Link href="/dashboard/finance/expenses">In the expenses</Link>
            ) : cost === null ? (
              "Add it when you know"
            ) : r.actualCostMinor !== null ? (
              "Final cost"
            ) : (
              "Estimate"
            )}
          </small>
        </div>
        <StateDot tone={state.tone}>{state.label}</StateDot>
        <div className="menu">
          <OperationsRowActions
            kind="damage"
            row={{
              id: r.id,
              displayName: r.title,
              values: {
                title: r.title,
                description: r.description ?? "",
                villaId: r.villaId ?? "",
                severity: r.severity,
                estimatedCostMinor: r.estimatedCostMinor != null ? String(r.estimatedCostMinor) : "",
                currency: r.currency ?? "",
                ownerChargeable: r.ownerChargeable,
                guestChargeable: r.guestChargeable,
              },
            }}
          />
        </div>
        <DamageStatusActions id={r.id} status={r.status} currency={r.currency} />
      </li>
    );
  };
  const groups = [
    { title: "Decide who pays", rows: decide },
    { title: "Agreed, not closed", rows: settle },
  ];

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations", label: "Operations" }} title="Damage" lead="What was broken during a stay or found by a cleaner, and who pays for it." actions={reports.length > 0 && add} />
      {reports.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No damage" actions={add}>
          When a cleaner or an inspection finds something broken, it appears here with the cost and who pays.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Waiting for a decision", value: decide.length, sub: decide.length > 0 ? "Decide who pays" : "Everything is decided" }}
            rest={[
              { label: "Agreed, not closed", value: settle.length, sub: "Repair or charge, then close" },
              { label: "The guest pays", value: live.filter((r) => r.guestChargeable).length, sub: "Of those not closed" },
              { label: "The owner pays", value: live.filter((r) => r.ownerChargeable).length, sub: "Goes into the statement" },
            ]}
          />
          <WorkCard title="All damage" count={reports.length}>
            {groups
              .filter((g) => g.rows.length > 0)
              .map((g) => (
                <section key={g.title} className="work-group">
                  <h3>
                    {g.title} <span>{g.rows.length}</span>
                  </h3>
                  <ul className="stays repairs acted">{g.rows.map(row)}</ul>
                </section>
              ))}
            {over.length > 0 && (
              <details className="work-group" open={live.length === 0}>
                <summary>
                  Closed <span>{over.length}</span>
                </summary>
                <ul className="stays repairs acted">{over.map(row)}</ul>
              </details>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
