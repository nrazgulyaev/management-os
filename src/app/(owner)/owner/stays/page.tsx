import Link from "next/link";
import { redirect } from "next/navigation";
import { DateTile, StateDot, WorkCard, WorkEmpty, type Tone } from "@/components/dashboard/work-page";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getStayCalendar } from "@/features/owner-portal/stay-calendar";
import { addMonths, freeLeft, noLimit } from "@/features/owner-portal/stay-pure";
import { listOwnerStayRequestsForCurrentOwner } from "@/features/owner-stays/services";
import { nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "My stays" };
export const dynamic = "force-dynamic";

const STATE: Record<string, [string, Tone]> = {
  requested: ["Waiting for an answer", "warn"],
  availability_check: ["Waiting for an answer", "warn"],
  requires_relocation: ["Waiting for an answer", "warn"],
  pending_admin_approval: ["Waiting for an answer", "warn"],
  approved: ["Approved", "ok"],
  confirmed: ["Approved", "ok"],
  completed: ["Finished", "quiet"],
  rejected: ["Not approved", "danger"],
  cancelled: ["Cancelled", "quiet"],
};

export default async function OwnerStaysPage() {
  const owner = await getCurrentOwnerContext().catch(() => null);
  if (!owner) redirect("/dashboard");
  const [rows, { today, villas }] = await Promise.all([listOwnerStayRequestsForCurrentOwner(), getStayCalendar(owner.ownerId)]);
  // In December the owner is already planning the next year.
  const year = addMonths(today.slice(0, 7), 1).slice(0, 4);
  const open = villas.filter(noLimit).map((v) => v.name ?? v.code);
  const agreed = villas.filter((v) => v.freeNights !== null && !noLimit(v));
  const said = [
    open.length > 0 && `There is no limit of nights in ${open.join(" and ")}: you pay only the monthly service charge.`,
    agreed.length > 0 && `Free nights left in ${year}: ${agreed.map((v) => `${freeLeft(v, year)} of ${v.freeNights} in ${v.name ?? v.code}`).join(", ")}.`,
  ].filter(Boolean);

  return (
    <div className="work">
      <header className="page-header">
        <div className="left">
          <h1>My stays</h1>
          <p>
            {said.join(" ") || "Your requests and the answers of the team."}
          </p>
        </div>
        <div className="actions">
          <Link href="/owner/calendar" className="btn btn-primary">
            Choose dates
          </Link>
        </div>
      </header>
      {rows.length === 0 ? (
        <WorkEmpty title="No stays yet" actions={<Link href="/owner/calendar" className="btn btn-primary">Open the calendar</Link>}>
          Choose free dates on the calendar and send them to the team. Their answer appears here.
        </WorkEmpty>
      ) : (
        <WorkCard title="Your dates" count={rows.length}>
          <ul className="my-stays">
            {rows.map((r) => {
              const [word, tone] = STATE[r.status] ?? [r.status.replace(/_/g, " "), "quiet"];
              const n = nightsBetween(r.requestedStart, r.requestedEnd);
              return (
                <li key={r.id}>
                  <DateTile iso={r.requestedStart} tone={tone} />
                  <div>
                    <Link href={`/owner/stays/${r.id}`}>
                      {stayDay(r.requestedStart)} to {stayDay(r.requestedEnd)}
                    </Link>
                    <span>
                      {r.villaCode ?? "Villa"}, {n} {n === 1 ? "night" : "nights"}
                      {r.allowanceNightsApplied > 0 && `, ${r.allowanceNightsApplied} from your free nights`}
                    </span>
                  </div>
                  <StateDot tone={tone}>{word}</StateDot>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
