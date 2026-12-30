import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { requireCabinetAccess } from "@/features/keystone/access";
import { classifyOwnerCalendarEvent, publicCalendarStatusLabel, type OwnerCalendarEvent } from "@/features/owner-intelligence/calendar-pure";
import { listOwnerCalendarRowsForOrg } from "@/features/owner-intelligence/calendar-services";
import { addMonths, barIn, daysIn, type NightKind } from "@/features/owner-portal/stay-pure";
import { listOwners } from "@/features/owners/services";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Calendar as owners see it" };
export const dynamic = "force-dynamic";

const PAGE = "/dashboard/owner-intelligence/calendar";
const LEGEND: [NightKind, string][] = [
  ["guest", "Guest"],
  ["mine", "Owner's stay"],
  ["closed", "Closed"],
];

function kindOf(e: OwnerCalendarEvent): NightKind | null {
  switch (classifyOwnerCalendarEvent(e.source)) {
    case "guest_stay":
      return "guest";
    case "owner_stay":
      return "mine";
    case "operations":
    case "review":
      return null;
    default:
      return "closed";
  }
}
const JOB: Partial<Record<OwnerCalendarEvent["source"], string>> = { housekeeping_task: "Cleaning", maintenance_ticket: "Repair", readiness: "Check of the villa", review: "Guest review" };
const wordOf = (e: OwnerCalendarEvent) => JOB[e.source] ?? (e.source === "internal_hold" ? "Held by us" : e.source === "maintenance_block" ? "Repairs" : publicCalendarStatusLabel(e));

export default async function CalendarOwnersSeePage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const { m } = await searchParams;
  const today = baliDate();
  const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(m ?? "") ? m! : today.slice(0, 7);
  const n = daysIn(month);
  const first = `${month}-01`;
  const last = `${month}-${n}`;
  const [rows, owners] = await Promise.all([listOwnerCalendarRowsForOrg({ from: first, to: last }), listOwners()]);
  const nameOf = new Map(owners.map((o) => [o.id, o.displayName]));
  const title = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${first}T00:00:00Z`));
  const jobs = rows
    .flatMap((r) => r.events.filter((e) => kindOf(e) === null).map((e) => ({ e, villa: r.villa })))
    .filter(({ e }) => e.startDate >= (month === today.slice(0, 7) ? today : first) && e.startDate <= last)
    .sort((a, b) => a.e.startDate.localeCompare(b.e.startDate));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owner-intelligence", label: "Owner insights" }}
        title="Calendar as owners see it"
        lead="Guest names are shortened and contacts are never shown. Each owner chooses what else to see."
        actions={
          <Link href="/dashboard/owner-intelligence/preferences" className="btn btn-primary">
            What each owner chose
          </Link>
        }
      />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No villa has an owner yet" actions={<Link href="/dashboard/owners" className="btn btn-primary">Open owners</Link>}>
          Link villas to their owners. Their stays then appear here month by month.
        </WorkEmpty>
      ) : (
        <>
          <section className="work-card" aria-label={title}>
            <div className="own-top">
              <h2>{title}</h2>
              <nav className="own-nav" aria-label="Month">
                <Link href={`${PAGE}?m=${addMonths(month, -1)}`} aria-label="Earlier month">
                  <ChevronLeft aria-hidden />
                </Link>
                <Link href={`${PAGE}?m=${addMonths(month, 1)}`} aria-label="Later month">
                  <ChevronRight aria-hidden />
                </Link>
              </nav>
              <ul className="own-key">
                {LEGEND.map(([kind, label]) => (
                  <li key={kind} data-kind={kind}>
                    {label}
                  </li>
                ))}
              </ul>
            </div>
            <div className="own-rows">
              <div className="own-days" aria-hidden>
                <span />
                <div style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
                  {Array.from({ length: n }, (_, i) => (
                    <i key={i} data-today={`${month}-${String(i + 1).padStart(2, "0")}` === today || undefined} data-few={i % 5 === 0 || undefined}>
                      {i + 1}
                    </i>
                  ))}
                </div>
              </div>
              {rows.map(({ villa, events }) => (
                <div key={villa.villaId} className="own-row">
                  <Link href={`/dashboard/villas/${villa.villaId}`} className="see-villa">
                    <b>{villa.villaName ?? villa.villaCode}</b>
                    <small>{nameOf.get(villa.ownerId)}</small>
                  </Link>
                  <ol style={{ gridTemplateColumns: `repeat(${n * 2}, minmax(0, 1fr))` }}>
                    {events.filter((e) => e.status !== "cancelled").map((e) => {
                      const kind = kindOf(e);
                      const bar = kind && barIn(month, { from: e.startDate, to: e.endDate });
                      if (!bar) return null;
                      const word = e.guestDisplayName ?? wordOf(e);
                      const dates = `${stayDay(e.startDate)} to ${stayDay(e.endDate)}`;
                      return (
                        <li key={e.id} data-kind={kind} style={{ gridColumn: `${bar.start + 1} / ${bar.end + 1}` }} title={[word, dates, e.channelLabel].filter(Boolean).join(", ")}>
                          <span>{word}</span>
                          <span className="sr-only">, {dates}</span>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ))}
            </div>
          </section>
          {jobs.length > 0 && (
            <WorkCard title="Work owners also see" count={jobs.length} note={month === today.slice(0, 7) ? "From today to the end of the month" : undefined}>
              <ul className="own-next">
                {jobs.slice(0, 30).map(({ e, villa }) => (
                  <li key={e.id} data-kind="closed">
                    <b>{wordOf(e)}</b>
                    <span>{villa.villaName ?? villa.villaCode}</span>
                    <span>{nameOf.get(villa.ownerId)}</span>
                    <span>
                      {stayDay(e.startDate)}
                      {nightsBetween(e.startDate, e.endDate) > 1 && ` to ${stayDay(e.endDate)}`}
                    </span>
                  </li>
                ))}
              </ul>
              {jobs.length > 30 && <p className="case-none">And {jobs.length - 30} more later this month.</p>}
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
