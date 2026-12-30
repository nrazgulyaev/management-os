import Link from "next/link";
import { CalendarBlockAddButton } from "@/components/availability/block-add-button";
import { CancelBlockButton } from "@/components/availability/cancel-block-button";
import { taken } from "@/components/availability/words";
import { StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { listVillaCalendarBlocks } from "@/features/availability/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Closed days" };
export const dynamic = "force-dynamic";

const LIMIT = 500;
const SHOW = { "": "From today", past: "Past", cancelled: "Opened again" } as const;
type Show = keyof typeof SHOW;

export default async function BlocksListPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const asked = (await searchParams).show ?? "";
  const show: Show = asked in SHOW ? (asked as Show) : "";
  const [all, villas] = await Promise.all([listVillaCalendarBlocks({ status: show === "cancelled" ? "cancelled" : "active", limit: LIMIT }), listVillas()]);
  const today = baliDate();
  const blocks = all
    .filter((b) => show === "cancelled" || (b.endsAt.slice(0, 10) >= today) === (show === ""))
    .sort((a, b) => (show === "" ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)));
  const photos = await getVillaHeroUrls([...new Set(blocks.map((b) => b.villaId))]).catch(() => ({}) as Record<string, string>);
  const add = <CalendarBlockAddButton villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName ?? ""}` }))} />;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/availability", label: "Availability" }} title="Closed days" lead="All days that guests cannot book, and why. Days of a booking open again when the booking is cancelled." actions={add} />
      {blocks.length === 0 && !show ? (
        <WorkEmpty photo="villa-pool-2" title="No closed days ahead">
          All villas are open for booking. Close days when you plan repairs or keep a villa for yourself.
        </WorkEmpty>
      ) : (
        <WorkCard
          title="Days"
          count={all.length < LIMIT ? blocks.length : undefined}
          aside={
            <nav className="work-seg" aria-label="Which days">
              {(Object.keys(SHOW) as Show[]).map((k) => (
                <Link key={k} href={k ? `?show=${k}` : "?"} scroll={false} aria-current={k === show ? "page" : undefined}>
                  {SHOW[k]}
                </Link>
              ))}
            </nav>
          }
        >
          {blocks.length === 0 ? (
            <p className="case-none">Nothing here.</p>
          ) : (
            <ul className="stays alarms">
              {blocks.map((b) => {
                const from = b.startsAt.slice(0, 10);
                const to = b.endsAt.slice(0, 10);
                const nights = nightsBetween(from, to);
                return (
                  <li key={b.id}>
                    <VillaThumb url={photos[b.villaId]} code={b.villaCode} />
                    <div className="who">
                      <Link href={`/dashboard/villas/${b.villaId}/availability`}>{b.villaCode ?? "Villa"}</Link>
                      <small>{b.projectName}</small>
                    </div>
                    <div className="said">
                      {from === to ? stayDay(from) : `${stayDay(from)} to ${stayDay(to)}`}
                      <small>{[nights > 0 && `${nights} ${nights === 1 ? "night" : "nights"}`, b.title].filter(Boolean).join(", ")}</small>
                    </div>
                    <StateDot tone={taken(b.blockType).tone}>{taken(b.blockType).label}</StateDot>
                    <div className="acts">{b.status === "active" && b.sourceType !== "booking" && <CancelBlockButton id={b.id} />}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
