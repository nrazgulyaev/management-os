import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { CheckinCheckoutRequestAddButton } from "@/components/front-office/checkin-checkout-request-add-button";
import { CheckinCheckoutRequestRowActions } from "@/components/front-office/request-row-actions";
import { listBookings } from "@/features/bookings/services";
import { listCheckinCheckoutRequests } from "@/features/front-office/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Early and late stays" };
export const dynamic = "force-dynamic";

const ASKS: Record<string, string> = {
  early_checkin: "Wants to come earlier",
  late_checkout: "Wants to leave later",
  expected_checkout_time: "Says when they leave",
  early_checkout_notice: "Leaves before the last day",
};

const STATE: Record<string, { label: string; tone: Tone }> = {
  requested: { label: "Waits for you", tone: "danger" },
  reviewing: { label: "Being checked", tone: "warn" },
  approved: { label: "Agreed", tone: "ok" },
  rejected: { label: "Said no", tone: "quiet" },
  cancelled: { label: "Withdrawn", tone: "quiet" },
  completed: { label: "Done", tone: "quiet" },
};

type Request = Awaited<ReturnType<typeof listCheckinCheckoutRequests>>[number];

function Rows({ rows, photos }: { rows: Request[]; photos: Record<string, string> }) {
  return (
    <ul className="stays alarms visits">
      {rows.map((r) => {
        const state = STATE[r.status] ?? STATE.requested!;
        return (
          <li key={r.id}>
            <VillaThumb url={r.villaId ? photos[r.villaId] : undefined} code={r.villaCode} />
            <div className="who">
              <Link href={`/dashboard/bookings/${r.bookingId}`}>{r.guestName ?? r.bookingCode ?? "Guest"}</Link>
              <small>{[r.villaCode, r.checkIn && r.checkOut && `${stayDay(r.checkIn)} to ${stayDay(r.checkOut)}`].filter(Boolean).join(", ")}</small>
            </div>
            <div className="said">
              {ASKS[r.requestType] ?? "Asks for a change"}
              {r.requestedTime && `, ${stayMoment(r.requestedTime)}`}
              <small>{[r.feeAmountMinor ? formatMoneyMinor(r.feeAmountMinor, r.currency ?? "USD") : "No charge", r.guestMessage].filter(Boolean).join(". ")}</small>
            </div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            <div className="acts">
              <CheckinCheckoutRequestRowActions id={r.id} status={r.status} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default async function RequestsPage() {
  const [rows, bookings] = await Promise.all([listCheckinCheckoutRequests({ limit: 200 }), listBookings()]);
  const photos = await getVillaHeroUrls([...new Set(rows.flatMap((r) => r.villaId ?? []))]).catch(() => ({}) as Record<string, string>);
  const today = baliDate();
  const options = bookings
    .filter((b) => b.checkOut >= today && b.status !== "cancelled" && b.status !== "no_show")
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .map((b) => ({ id: b.id, label: `${b.guestName || b.bookingCode}, ${b.villaCode}, ${stayDay(b.checkIn)} to ${stayDay(b.checkOut)}`, villaId: b.villaId }));
  const waiting = rows.filter((r) => r.status === "requested" || r.status === "reviewing");
  const agreed = rows.filter((r) => r.status === "approved");
  const past = rows.filter((r) => !waiting.includes(r) && !agreed.includes(r));
  const add = <CheckinCheckoutRequestAddButton bookings={options} />;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/front-office", label: "Front desk" }} title="Early and late stays" lead="Guests who want to come earlier or leave later. Check that the villa is free and clean, then answer." actions={rows.length > 0 && add} />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nobody has asked yet" actions={add}>
          When a guest wants to come earlier or leave later, write it down here so that cleaning knows too.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Wait for your answer", value: waiting.length, sub: waiting.length ? "the guest does not know yet" : "everybody has an answer" }}
            rest={[
              { label: "Agreed", value: agreed.length, sub: "not finished yet" },
              { label: "Finished", value: rows.filter((r) => r.status === "completed").length },
            ]}
          />
          <WorkCard title="Wait for you" count={waiting.length || undefined}>
            {waiting.length ? <Rows rows={waiting} photos={photos} /> : <p className="case-none">Nobody waits for an answer.</p>}
          </WorkCard>
          {agreed.length > 0 && (
            <WorkCard title="Agreed" count={agreed.length} note="Press Done after the guest has come or left">
              <Rows rows={agreed} photos={photos} />
            </WorkCard>
          )}
          {past.length > 0 && (
            <WorkCard title="Earlier" count={past.length}>
              <Rows rows={past} photos={photos} />
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
