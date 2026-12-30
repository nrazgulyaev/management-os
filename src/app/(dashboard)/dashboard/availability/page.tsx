import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { CalendarBlockAddButton } from "@/components/availability/block-add-button";
import { ConflictNotice } from "@/components/availability/conflict-notice";
import { taken } from "@/components/availability/words";
import { FigureStrip, VillaThumb, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { CONFLICT_HREF } from "@/features/availability/calendar";
import { listChannelConflicts, listVillaCalendarBlocks, type CalendarBlockRow } from "@/features/availability/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { safeQuery } from "@/lib/development/safe-query";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Availability" };
export const dynamic = "force-dynamic";

const DAYS = 14;
const DAY = 86_400_000;
const LEGEND = [
  ["guest", "Guests"],
  ["owner", "Owner or kept by us"],
  ["work", "Repairs and cleaning"],
  ["closed", "Out of order"],
] as const;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const weekday = (day: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** "Free until 4 Jan", "Taken until 2 Jan": days that follow each other count as one. */
function untilWhen(blocks: CalendarBlockRow[], today: string, last: string): string {
  let day = today;
  for (;;) {
    const cover = blocks.find((b) => b.startsAt.slice(0, 10) <= day && b.endsAt.slice(0, 10) > day);
    if (!cover) break;
    day = cover.endsAt.slice(0, 10);
  }
  if (day > today) return day > last ? `Taken after ${stayDay(last)}` : `Taken until ${stayDay(day)}`;
  const next = blocks
    .map((b) => b.startsAt.slice(0, 10))
    .filter((d) => d > today)
    .sort()[0];
  return next ? `Free until ${stayDay(next)}` : `Free for ${DAYS} days`;
}

export default async function AvailabilityPage() {
  const today = baliDate();
  const start = Date.parse(`${today}T00:00:00Z`);
  const days = Array.from({ length: DAYS }, (_, i) => iso(start + i * DAY));
  const end = iso(start + DAYS * DAY);
  const organizationId = await requireOrgId();

  const [blocks, allVillas, conflicts] = await Promise.all([
    listVillaCalendarBlocks({ rangeStart: new Date(start), rangeEnd: new Date(start + DAYS * DAY), status: "active", limit: 1000 }),
    listVillas(),
    safeQuery("availability.conflicts", listChannelConflicts(organizationId, today, end), []),
  ]);
  const villas = allVillas.filter((v) => v.status !== "archived");
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch(() => ({}) as Record<string, string>);
  const byVilla = new Map(villas.map((v) => [v.id, blocks.filter((b) => b.villaId === v.id).sort((a, b) => a.startsAt.localeCompare(b.startsAt))]));

  const free = villas.filter((v) => !byVilla.get(v.id)!.some((b) => b.startsAt.slice(0, 10) <= today && b.endsAt.slice(0, 10) > today)).length;
  // A night is taken when any block covers it, however many do.
  const nights = villas.reduce((n, v) => n + days.filter((d) => byVilla.get(v.id)!.some((b) => b.startsAt.slice(0, 10) <= d && b.endsAt.slice(0, 10) > d)).length, 0);
  const closed = new Set(blocks.filter((b) => ["work", "closed"].includes(taken(b.blockType).kind)).map((b) => b.villaId)).size;
  const add = <CalendarBlockAddButton villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName ?? ""}` }))} />;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/bookings", label: "Bookings" }} title="Availability" lead="Which villas are free in the next two weeks, and what takes the others." actions={villas.length > 0 && add} />
      <DbStatusNotice />
      <ConflictNotice conflicts={conflicts} villaLabels={new Map(villas.map((v) => [v.id, v.unitCode]))} />
      {villas.length === 0 ? (
        <WorkEmpty
          photo="project-aerial"
          title="No villas yet"
          actions={
            <Link className="btn btn-primary" href="/dashboard/villas/new">
              Add a villa
            </Link>
          }
        >
          Add the first villa, and its free and taken days appear here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Free tonight", value: `${free} of ${villas.length}`, share: free / villas.length, sub: free ? "nobody sleeps there tonight" : "every villa is taken" }}
            rest={[
              { label: "Nights taken", value: `${Math.round((nights / (villas.length * DAYS)) * 100)}%`, sub: `${nights} of ${villas.length * DAYS} in two weeks` },
              { label: "Closed for work", value: closed, sub: closed === 1 ? "villa" : "villas", tone: closed ? "warn" : undefined },
              { label: "Double bookings", value: conflicts.length, sub: conflicts.length ? "two guests, the same nights" : "none", tone: conflicts.length ? "danger" : undefined },
            ]}
          />
          <WorkCard
            title="Two weeks"
            aside={
              <ul className="two-key" aria-label="Colours">
                {LEGEND.map(([k, label]) => (
                  <li key={k} data-kind={k}>
                    {label}
                  </li>
                ))}
              </ul>
            }
          >
            <div className="two-weeks" role="region" aria-label="Villas by day" tabIndex={0}>
              <div className="days" aria-hidden>
                <span />
                {days.map((d) => (
                  <span key={d} data-off={["Sat", "Sun"].includes(weekday(d)) || undefined}>
                    {weekday(d)}
                    <b>{Number(d.slice(8))}</b>
                  </span>
                ))}
              </div>
              <ul>
                {villas.map((v) => {
                  const own = byVilla.get(v.id)!;
                  const clashes = conflicts.filter((c) => c.villaId === v.id);
                  return (
                    <li key={v.id}>
                      <div className="villa">
                        <VillaThumb url={photos[v.id]} code={v.unitCode} />
                        <div>
                          <Link href={`/dashboard/villas/${v.id}/availability`}>{v.unitCode}</Link>
                          <small>{untilWhen(own, today, days[DAYS - 1]!)}</small>
                        </div>
                      </div>
                      {own.map((b) => {
                        const from = b.startsAt.slice(0, 10);
                        const to = b.endsAt.slice(0, 10);
                        const a = Math.max(0, days.indexOf(from));
                        const z = to >= end ? DAYS : Math.max(a + 1, days.indexOf(to));
                        const text = `${taken(b.blockType).label}, ${stayDay(from)} to ${stayDay(to)}`;
                        return (
                          <span key={b.id} className="taken" data-kind={taken(b.blockType).kind} data-from={from < today || undefined} data-on={to > end || undefined} title={`${b.title}. ${text}`} style={{ gridColumn: `${a + 2} / ${z + 2}` }}>
                            <span>{z - a > 1 ? b.title || taken(b.blockType).label : ""}</span>
                            <span className="sr-only">{text}</span>
                          </span>
                        );
                      })}
                      {clashes.map((c) => {
                        const a = Math.max(0, days.indexOf(c.checkIn));
                        const z = c.checkOut >= end ? DAYS : Math.max(a + 1, days.indexOf(c.checkOut));
                        return (
                          <Link key={c.id} href={CONFLICT_HREF} className="taken" data-kind="clash" style={{ gridColumn: `${a + 2} / ${z + 2}` }}>
                            <span>Double booking</span>
                          </Link>
                        );
                      })}
                    </li>
                  );
                })}
              </ul>
            </div>
          </WorkCard>
        </>
      )}
      <WorkLinks
        label="Next to it"
        links={[
          { href: "/dashboard/availability/blocks", label: "All closed days" },
          { href: "/dashboard/bookings/calendar", label: "Calendar of bookings" },
          { href: "/dashboard/integrations/calendar-feeds", label: "Calendar links" },
        ]}
      />
    </div>
  );
}
