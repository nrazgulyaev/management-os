import Link from "next/link";
import { redirect } from "next/navigation";
import { WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { OwnerStayCalendar } from "@/components/owner-portal/stay-calendar";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getStayCalendar } from "@/features/owner-portal/stay-calendar";
import { nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Calendar" };
export const dynamic = "force-dynamic";

const WORD = { guest: "", mine: "Approved", asked: "Waiting for an answer", closed: "" } as const;

/** Every villa of the owner night by night, and the owner's own dates. */
export default async function OwnerCalendarPage({ searchParams }: { searchParams: Promise<{ villa?: string }> }) {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const [{ villa }, { today, villas }] = await Promise.all([searchParams, getStayCalendar(owner.ownerId)]);
  const coming = villas
    .flatMap((v) => v.ranges.filter((r) => r.to > today && r.label !== "Cleaning").map((r) => ({ ...r, villa: v.name ?? v.code, villaId: v.id })))
    .sort((a, b) => a.from.localeCompare(b.from))
    .slice(0, 8);

  return (
    <div className="work">
      <header className="page-header">
        <div className="left">
          <h1>Calendar</h1>
          <p>{villas.length > 1 ? "Who stays in your villas, and free dates for your own visit." : "Who stays in your villa, and free dates for your own visit."}</p>
        </div>
        <div className="actions">
          <Link href="/owner/stays" className="btn btn-ghost">
            My stays
          </Link>
        </div>
      </header>
      {villas.length === 0 ? (
        <WorkEmpty title="No villa here yet">Your villas appear here once the team adds them to your account.</WorkEmpty>
      ) : (
        <>
          <OwnerStayCalendar today={today} villas={villas} initialVilla={villa} />
          <WorkCard title="Coming up">
            {coming.length === 0 ? (
              <p className="case-text">Nothing is booked yet.</p>
            ) : (
              <ul className="own-next">
                {coming.map((r) => (
                  <li key={`${r.villaId}${r.kind}${r.from}${r.to}`} data-kind={r.kind}>
                    <b>
                      {stayDay(r.from)} to {stayDay(r.to)}
                    </b>
                    <span>{r.villa}</span>
                    <span>{r.requestId ? <Link href={`/owner/stays/${r.requestId}`}>{r.label}</Link> : r.label}</span>
                    <span>{WORD[r.kind] || `${nightsBetween(r.from, r.to)} ${nightsBetween(r.from, r.to) === 1 ? "night" : "nights"}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
