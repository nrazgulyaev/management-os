import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ActButton } from "@/components/direct-booking/act-button";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { acknowledgeRiskEventAction, resolveRiskEventAction } from "@/features/maintenance-intelligence/actions";
import { scanMaintenanceRisksServerAction } from "@/features/maintenance-intelligence/risk-actions";
import { listMaintenanceRiskEvents } from "@/features/maintenance-intelligence/services";
import { loadUtilities } from "@/features/utilities/overview";
import { kindName, RISKS, UTILITY_RISKS } from "@/features/utilities/words";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Utility warnings" };
export const dynamic = "force-dynamic";

export default async function UtilityWarnings() {
  const [events, { accounts, photos }, me] = await Promise.all([
    listMaintenanceRiskEvents({ status: ["open", "acknowledged"], limit: 500 }),
    loadUtilities(1),
    getCurrentUserContext(),
  ]);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const rows = events.filter((r) => UTILITY_RISKS.includes(r.riskType));
  const canManage = hasPermission(me, "maintenance_risk.manage");
  const groups = [
    { title: "New", list: rows.filter((r) => r.status === "open") },
    { title: "Somebody is on it", list: rows.filter((r) => r.status === "acknowledged") },
  ];

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/utilities", label: "Utilities" }}
        title="Warnings"
        lead="Meters that run low or were not read. A warning closes by itself after a good reading."
        actions={canManage && <ActButton action={scanMaintenanceRisksServerAction} values={{}} label="Check now" look="btn-primary" />}
      />
      {rows.length === 0 && (
        <WorkEmpty photo="villa-courtyard" title="No warnings">
          Every prepaid meter has enough money on it, and all meters were read this month.
        </WorkEmpty>
      )}
      {groups.map(
        ({ title, list }) =>
          list.length > 0 && (
            <WorkCard key={title} title={title} count={list.length}>
              <ul className="stays repairs svc-jobs ut-warn">
                {list.map((r) => {
                  const say = RISKS[r.riskType]!;
                  const a = r.sourceId ? byId.get(r.sourceId) : undefined;
                  const left = a?.tokenMeter && a.balanceMinor !== null && r.riskType !== "no_recent_reading" ? `${formatMoneyMinor(a.balanceMinor, a.currency)} left` : null;
                  return (
                    <li key={r.id}>
                      <VillaThumb url={r.villaId ? photos[r.villaId] : undefined} code={r.villaCode ?? "All"} />
                      <div className="who">
                        {a ? <Link href={`/dashboard/utilities/accounts/${a.id}`}>{`${kindName(a.utilityType)}, ${a.place}`}</Link> : <b>{r.title}</b>}
                        <small>{say.why}</small>
                      </div>
                      <div className="when">
                        <b>{left ?? `Since ${stayDay(baliDate(new Date(r.createdAt)))}`}</b>
                        {left && <small>Since {stayDay(baliDate(new Date(r.createdAt)))}</small>}
                      </div>
                      <StateDot tone={say.tone}>{say.label}</StateDot>
                      {canManage && (
                        <div className="row-acts">
                          {r.status === "open" && <ActButton action={acknowledgeRiskEventAction} values={{ id: r.id }} label="I am on it" />}
                          <ActButton action={resolveRiskEventAction} values={{ id: r.id }} label="Done" look="btn-ghost" />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          ),
      )}
    </div>
  );
}
