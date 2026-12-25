import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { listInHouseGuests } from "@/features/front-office/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "In-house" };
export const dynamic = "force-dynamic";

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export default async function InHousePage() {
  const today = baliDate();
  const [stays, villas] = await Promise.all([listInHouseGuests(new Date()), listVillas().catch(() => [])]);
  // Who leaves first stands first.
  const rows = [...stays].sort((a, b) => a.checkOutDate.localeCompare(b.checkOutDate));
  const photos = await getVillaHeroUrls(rows.map((r) => r.villaId)).catch((): Record<string, string> => ({}));

  const occupied = new Set(rows.map((r) => r.villaId)).size;
  const requests = rows.reduce((sum, r) => sum + r.openServiceRequests, 0);
  // Repairs belong to the villa, so a villa with two stays counts once.
  const repairs = [...new Map(rows.map((r) => [r.villaId, r.openMaintenanceTickets])).values()].reduce((sum, v) => sum + v, 0);
  const soon = rows.filter((r) => nightsBetween(today, r.checkOutDate) <= 1).length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/front-office", label: "Front desk" }}
        title="Guests in the house"
        lead="Who stays now, how far the stay has gone and what is still open for them."
      />
      {rows.length === 0 ? (
        <WorkEmpty
          photo="villa-pool-2"
          title="No guests in the house"
          actions={
            <Link href="/dashboard/front-office/arrivals" className="btn btn-primary">
              See arrivals
            </Link>
          }
        >
          When a guest checks in, the stay appears here with its nights, open requests and repairs in the villa.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Villas with guests",
              value: occupied,
              share: villas.length > 0 ? occupied / villas.length : undefined,
              sub: villas.length > 0 ? `of ${villas.length} villas` : undefined,
            }}
            rest={[
              { label: "Leaving by tomorrow", value: soon, sub: soon === 1 ? "stay" : "stays" },
              { label: "Open requests", value: requests, sub: "from guests staying now", tone: requests > 0 ? "danger" : undefined },
              { label: "Open repairs", value: repairs, sub: "in occupied villas", tone: repairs > 0 ? "danger" : undefined },
            ]}
          />
          <WorkCard title="Stays" count={rows.length}>
            <ul className="stays runs">
              {rows.map((r) => {
                const total = Math.max(1, nightsBetween(r.checkInDate, r.checkOutDate));
                const night = Math.min(total, nightsBetween(r.checkInDate, today) + 1);
                return (
                  <li key={r.bookingId}>
                    <VillaThumb url={photos[r.villaId]} code={r.villaCode} />
                    <div className="who">
                      <Link href={`/dashboard/bookings/${r.bookingId}`}>{r.guestDisplay}</Link>
                      <small>
                        {[r.villaCode, r.bookingCode].filter(Boolean).join(" · ")}
                      </small>
                    </div>
                    <div className="nights">
                      <span>{stayDay(r.checkInDate)}</span>
                      <span className="mid">
                        night {night} of {total}
                      </span>
                      <span>{stayDay(r.checkOutDate)}</span>
                      <i aria-hidden>
                        {Array.from({ length: total }, (_, i) => (
                          <u key={i} data-on={i < night ? "" : undefined} />
                        ))}
                      </i>
                    </div>
                    <div className="open">
                      {r.openServiceRequests > 0 && <StateDot tone="warn">{n(r.openServiceRequests, "request", "requests")}</StateDot>}
                      {r.openMaintenanceTickets > 0 && <StateDot tone="danger">{n(r.openMaintenanceTickets, "repair", "repairs")}</StateDot>}
                      {r.openServiceRequests + r.openMaintenanceTickets === 0 && <StateDot tone="ok">Nothing open</StateDot>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
