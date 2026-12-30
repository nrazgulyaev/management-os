import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { detectTurnoverRisks, detectVipPrep, detectVisaWatch } from "@/features/front-office/watch-agents";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Look at this today" };
export const dynamic = "force-dynamic";

const NOT_READY: Record<string, string> = {
  occupied: "The last guest is still inside",
  cleaning: "Being cleaned",
  inspection: "Being checked",
  dirty: "Not cleaned yet",
  out_of_order: "Out of order",
  maintenance_block: "Closed for repairs",
};

export default async function FrontDeskWatchPage() {
  const now = new Date();
  const [villas, documents, vips] = await Promise.all([detectTurnoverRisks(now), detectVisaWatch(now), detectVipPrep(now)]);
  const total = villas.length + documents.length + vips.length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/front-office", label: "Front desk" }} title="Look at this today" lead="Villas not ready for today's guests, documents that run out during a stay, and special guests." />
      {total === 0 ? (
        <WorkEmpty
          photo="villa-pool"
          title="Nothing needs you today"
          actions={
            <Link className="btn btn-primary" href="/dashboard/front-office/arrivals">
              Open arrivals
            </Link>
          }
        >
          Every villa with an arrival is ready, and no guest&apos;s document runs out during the stay.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Villas not ready today", value: villas.length, sub: villas.length ? "a guest arrives today" : "all villas with arrivals are ready" }}
            rest={[
              { label: "Documents run out", value: documents.length, sub: `${documents.filter((d) => d.severity === "expired").length} already ran out`, tone: documents.length ? "warn" : undefined },
              { label: "Special guests today", value: vips.length, sub: vips.length ? "prepare the welcome" : "nobody" },
            ]}
          />
          {villas.length > 0 && (
            <WorkCard title="Not ready for arrival" count={villas.length}>
              <ul className="stays runs">
                {villas.map((v) => (
                  <li key={v.bookingId}>
                    <div className="who">
                      <Link href={`/dashboard/bookings/${v.bookingId}`}>{v.villaCode ?? "Villa"}</Link>
                    </div>
                    <div className="said">{v.guestDisplay} arrives today</div>
                    <StateDot tone="danger">{NOT_READY[v.readinessStatus] ?? "Not ready"}</StateDot>
                    <Link className="at" href="/dashboard/operations/turnovers">
                      Cleaning
                    </Link>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          {documents.length > 0 && (
            <WorkCard title="Documents that run out" count={documents.length} note="Ask the guest for a new visa or passport">
              <ul className="stays runs">
                {documents.map((d) => (
                  <li key={d.bookingId}>
                    <div className="who">
                      <Link href={`/dashboard/bookings/${d.bookingId}`}>{d.guestName ?? "Guest"}</Link>
                      <small>{d.villaCode}</small>
                    </div>
                    <div className="said">
                      {d.expiresAt ? `The document is good until ${stayDay(d.expiresAt)}` : "No date on the document"}
                      <small>Leaves {stayDay(d.checkOut)}</small>
                    </div>
                    <StateDot tone={d.severity === "expired" ? "danger" : "warn"}>{d.severity === "expired" ? "Ran out" : "Ends in the stay"}</StateDot>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          {vips.length > 0 && (
            <WorkCard title="Special guests" count={vips.length}>
              <ul className="stays runs">
                {vips.map((v) => (
                  <li key={v.bookingId}>
                    <div className="who">
                      <Link href={`/dashboard/bookings/${v.bookingId}`}>{v.guestDisplay}</Link>
                      <small>{v.villaCode}</small>
                    </div>
                    <div className="said">{v.notes ?? "No wishes written down"}</div>
                    <StateDot tone="ok">Arrives {stayDay(v.checkIn)}</StateDot>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
