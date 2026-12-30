import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { listRatePlans } from "@/features/pricing/services";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { RatePlanAddButton } from "@/components/pricing/rate-plan-add-button";
import { formatMoneyMinor } from "@/lib/money";
import { planScope } from "./words";

export const metadata = { title: "Rate plans" };
export const dynamic = "force-dynamic";

export default async function RatePlansPage() {
  const [plans, villas, projects] = await Promise.all([listRatePlans(), listVillas(), listProjects()]);
  const add = <RatePlanAddButton villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName ?? "no project"}` }))} projects={projects.map((p) => ({ id: p.id, label: p.name }))} />;
  const active = plans.filter((p) => p.status === "active");
  const away = plans.filter((p) => p.status !== "active");
  const open = villas.filter((v) => v.status !== "archived");
  // The same choice as the price engine: the villa's own plan, then its project's.
  const without = open.filter((v) => !active.some((p) => p.villaId === v.id || (!p.villaId && p.projectId === (v.projectId || null))));
  const own = active.filter((p) => p.villaId).length;

  const list = (rows: typeof plans) => (
    <ul className="stays entries">
      {rows.map((p) => (
        <li key={p.id}>
          <div className="when">
            <Link href={`/dashboard/bookings/rates/${p.id}`}>{p.name}</Link>
            <small>{planScope(p)}</small>
          </div>
          <b className="sum">
            {formatMoneyMinor(p.baseNightlyRateMinor, p.baseCurrency)} <small>a night</small>
          </b>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Rate plans"
        lead="The usual price of a night, with seasons and single dates. Used for owner stays and price requests from your website."
        actions={
          <>
            <Link href="/dashboard/bookings/rates/quote" className="btn btn-secondary">
              Check a price
            </Link>
            {add}
          </>
        }
      />
      {plans.length === 0 ? (
        <WorkEmpty title="No rate plans yet" actions={add}>
          Give a project or a villa its usual price. Then add high season, holidays and closed dates.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Villas with a plan", value: `${open.length - without.length} of ${open.length}`, share: open.length ? (open.length - without.length) / open.length : 0, sub: without.length ? `No plan: ${without.slice(0, 4).map((v) => v.unitCode).join(", ")}${without.length > 4 ? ` and ${without.length - 4} more` : ""}` : "Every villa has a price" }}
            rest={[
              { label: "Plans in use", value: active.length, sub: away.length ? `${away.length} put away` : "None put away" },
              { label: "For one villa", value: own, sub: "They win over the project plan" },
            ]}
          />
          {active.length > 0 && (
            <WorkCard title="In use" count={active.length}>
              {list(active)}
            </WorkCard>
          )}
          {away.length > 0 && (
            <WorkCard title="Put away" count={away.length} note={<StateDot tone="quiet">They set no prices</StateDot>}>
              {list(away)}
            </WorkCard>
          )}
        </>
      )}
      <p className="set-side">
        Prices for Airbnb, Booking.com and other platforms come from <Link href="/dashboard/pricing/rule-sets">price rules</Link>, not from here.
      </p>
    </div>
  );
}
