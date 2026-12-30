import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { CheckNowButton, OnItButton, SolvedButton } from "@/components/maintenance-intelligence/service-buttons";
import { WARNINGS } from "@/components/maintenance-intelligence/words";
import { listMaintenanceRiskEvents } from "@/features/maintenance-intelligence/services";
import { UTILITY_RISKS } from "@/features/utilities/words";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { HOME, ServiceHead, loadService } from "../_parts";

export const metadata = { title: "Villa warnings" };
export const dynamic = "force-dynamic";

type Event = Awaited<ReturnType<typeof listMaintenanceRiskEvents>>[number];
const ORDER = Object.keys(WARNINGS);

/** Where the cause can be put right. */
function door(e: Event): { href: string; label: string } | null {
  if (e.riskType === "repeated_ticket") return { href: "/dashboard/operations/maintenance", label: "Repairs" };
  if (e.riskType === "upcoming_guest_conflict") return { href: "/dashboard/bookings/calendar", label: "Calendar" };
  if (!e.sourceId) return null;
  if (e.riskType === "overdue_maintenance") return { href: `${HOME}/plans/${e.sourceId}`, label: "Plan" };
  if (e.riskType === "arrival_not_ready") return { href: `/dashboard/bookings/${e.sourceId}`, label: "Booking" };
  return null;
}

export default async function VillaWarningsPage() {
  const [open, closed, { photos, nameOf, canSolve }] = await Promise.all([
    listMaintenanceRiskEvents({ status: ["open", "acknowledged"], limit: 500 }),
    listMaintenanceRiskEvents({ status: ["resolved", "dismissed"], limit: 60 }),
    loadService(),
  ]);
  const mine = open.filter((e) => WARNINGS[e.riskType]).sort((a, b) => ORDER.indexOf(a.riskType) - ORDER.indexOf(b.riskType));
  const meters = open.filter((e) => UTILITY_RISKS.includes(e.riskType)).length;
  const solved = closed.filter((e) => WARNINGS[e.riskType]).slice(0, 12);
  const about = (e: Event) => (e.riskType === "overdue_maintenance" ? e.title.replace(/^Overdue maintenance: /, "") : null);

  const row = (e: Event, done = false) => {
    const say = WARNINGS[e.riskType]!;
    const to = door(e);
    return (
      <li key={e.id} data-past={done || undefined}>
        <VillaThumb url={e.villaId ? photos[e.villaId] : undefined} code={e.villaCode ?? "All"} />
        <div className="who">
          {to ? <Link href={to.href}>{say.label}</Link> : <b>{say.label}</b>}
          <small>{[nameOf(e.villaId, e.villaCode), about(e)].filter(Boolean).join(", ")}</small>
        </div>
        <p className="said">{done ? "" : say.why}</p>
        <StateDot tone={done ? "quiet" : say.tone}>{done && e.resolvedAt ? `Solved ${stayDay(baliDate(new Date(e.resolvedAt)))}` : `Since ${stayDay(baliDate(new Date(e.createdAt)))}`}</StateDot>
        <div className="acts">
          {canSolve && !done && (
            <>
              {e.status === "open" && <OnItButton id={e.id} />}
              <SolvedButton id={e.id} />
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="work">
      <ServiceHead on="/risks" title="Warnings" lead="What can go wrong in a villa before a guest notices it: late service, guests coming to a villa that is not ready, repairs that repeat." actions={canSolve && <CheckNowButton />} />
      {meters > 0 && (
        <p className="guide-alert">
          <span>
            {meters} more {meters === 1 ? "warning is" : "warnings are"} about electricity and water.
          </span>
          <Link href="/dashboard/utilities/risks" className="btn btn-sm">
            Open meters
          </Link>
        </p>
      )}
      {mine.length === 0 && (
        <WorkEmpty photo="villa-hillside" title="No warnings">
          Service is on time, and every villa with guests today is ready.
        </WorkEmpty>
      )}
      {[
        { title: "New", rows: mine.filter((e) => e.status === "open") },
        { title: "Somebody is on it", rows: mine.filter((e) => e.status === "acknowledged") },
      ].map(
        (g) =>
          g.rows.length > 0 && (
            <WorkCard key={g.title} title={g.title} count={g.rows.length}>
              <ul className="stays alarms">{g.rows.map((e) => row(e))}</ul>
            </WorkCard>
          ),
      )}
      {solved.length > 0 && (
        <WorkCard title="Solved" count={solved.length}>
          <ul className="stays alarms">{solved.map((e) => row(e, true))}</ul>
        </WorkCard>
      )}
    </div>
  );
}
