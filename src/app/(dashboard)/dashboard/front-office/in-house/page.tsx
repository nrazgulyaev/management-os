import { showDate } from "@/lib/display";
import Link from "next/link";
import { Card, HandoffBadge, Kpi } from "@/components/dashboard/primitives";
import { listInHouseGuests } from "@/features/front-office/services";

export const metadata = { title: "In-house" };
export const dynamic = "force-dynamic";

export default async function InHousePage() {
  const rows = await listInHouseGuests(new Date());

  // KPI roll-ups — derived from the rows already fetched above.
  const villasOccupied = new Set(rows.map((r) => r.villaId)).size;
  const openSr = rows.reduce((n, r) => n + r.openServiceRequests, 0);
  // Maintenance is per-villa (fanned out to each booking in the villa), so sum
  // it once per distinct villa to avoid double-counting villas with >1 stay.
  const mtByVilla = new Map<string, number>();
  for (const r of rows) {
    if (!mtByVilla.has(r.villaId)) mtByVilla.set(r.villaId, r.openMaintenanceTickets);
  }
  const openMt = Array.from(mtByVilla.values()).reduce((n, v) => n + v, 0);

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/front-office">Front office</Link> / <span>In-house</span>
          </div>
          <h1>In-house guests</h1>
        </div>
      </div>

      <p className="mt-3 mb-7 text-[15px] text-ink-3 max-w-[680px]">
        Stays currently in progress. Counts of open service requests and
        maintenance tickets help the front desk spot stays at risk.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
        <Kpi label="Stays in progress" value={String(rows.length)} sub="right now" />
        <Kpi
          label="Villas occupied"
          value={String(villasOccupied)}
          sub={villasOccupied === 1 ? "villa with guests" : "villas with guests"}
        />
        <Kpi
          label="Open service requests"
          value={String(openSr)}
          sub="across in-house stays"
          tone={openSr > 0 ? "gold" : undefined}
        />
        <Kpi
          label="Open maintenance"
          value={String(openMt)}
          sub="tickets on occupied villas"
          tone={openMt > 0 ? "danger" : "success"}
        />
      </div>

      <div className="section-heading">
        <div className="eyebrow label">Right now</div>
        <h2>{rows.length} stays</h2>
      </div>

      {rows.length === 0 ? (
        <p className="empty m-0 text-sm text-ink-3">No in-house stays.</p>
      ) : (
        <Card padding="none" overflowHidden>
          <table className="data">
            <thead>
              <tr>
                <th>Booking</th>
                <th>Villa</th>
                <th>Guest</th>
                <th>Stay</th>
                <th className="num">Open SR</th>
                <th className="num">Open MT</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.bookingId}>
                  <td className="row-title">{r.bookingCode}</td>
                  <td className="text-ink-2">{r.villaCode ?? "—"}</td>
                  <td className="text-ink-2">{r.guestDisplay}</td>
                  <td className="num text-ink-3">
                    {showDate(r.checkInDate)} → {showDate(r.checkOutDate)}
                  </td>
                  <td className="num">
                    {r.openServiceRequests > 0 ? (
                      <HandoffBadge tone="warn">{r.openServiceRequests}</HandoffBadge>
                    ) : (
                      <span className="text-ink-3">0</span>
                    )}
                  </td>
                  <td className="num">
                    {r.openMaintenanceTickets > 0 ? (
                      <HandoffBadge tone="danger">
                        {r.openMaintenanceTickets}
                      </HandoffBadge>
                    ) : (
                      <span className="text-ink-3">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
