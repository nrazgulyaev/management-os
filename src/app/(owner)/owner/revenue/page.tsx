import Link from "next/link";
import { SectionHeading, Card, Kpi } from "@/components/dashboard/primitives";
import { NoItemsYet } from "@/components/ui/primitives";
import {
  getOwnerRevenueMetrics,
  listOwnerRevenueSourceMonthly,
} from "@/features/owner-bookings/services";
import { listOwnerIdsForCurrentUser } from "@/features/notifications/services";
import {
  summarizeOwnerRevenueSourceMix,
  totalNetOwnerEffectMinor,
  revenueSourceBucketLabel,
  type RevenueSourceMonthlyRow,
} from "@/features/owner-bookings/revenue-pure";
import { formatMoneyMinor, calculateAdrMinor } from "@/lib/money";

export const metadata = { title: "Revenue" };
export const dynamic = "force-dynamic";

export default async function OwnerRevenuePage() {
  const ownerIds = await listOwnerIdsForCurrentUser();
  if (ownerIds.length === 0) {
    return (
      <SectionHeading
        title="Revenue"
        subtitle="No villas linked to your account yet."
      />
    );
  }
  let monthly: RevenueSourceMonthlyRow[] = [];
  let metricsCurrency: string | null = null;
  let totalGross = 0n;
  let totalNet = 0n;
  let bookingCount = 0;
  let occupiedNights = 0;
  for (const ownerId of ownerIds) {
    const rows = await listOwnerRevenueSourceMonthly(ownerId);
    monthly = monthly.concat(rows);
    const m = await getOwnerRevenueMetrics(ownerId);
    if (!metricsCurrency) metricsCurrency = m.currency;
    totalGross += m.totalGrossMinor;
    totalNet += m.totalNetEffectMinor;
    bookingCount += m.bookingCount;
    occupiedNights += m.occupiedNights;
  }
  const currency = metricsCurrency ?? "USD";
  const sourceMix = summarizeOwnerRevenueSourceMix(monthly, currency);
  const adr =
    occupiedNights > 0 ? calculateAdrMinor(totalGross, occupiedNights) : 0n;

  return (
    <>
      <SectionHeading
        title="Revenue"
        subtitle="Where the money from your villas comes from: direct bookings, booking sites and guest services."
      />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 18 }}>
        <Kpi label="Gross revenue" value={formatMoneyMinor(totalGross, currency)} />
        <Kpi label="Net to you" value={formatMoneyMinor(totalNet, currency)} tone="success" />
        <Kpi label="Bookings" value={String(bookingCount)} />
        <Kpi label="Occupied nights" value={String(occupiedNights)} />
      </div>

      <h2 className="section-title">
        By source
      </h2>
      <p style={{ color: "var(--ink-3)", fontSize: 13, marginBottom: 14, marginTop: 0 }}>
        Direct bookings carry no booking site commission. Payment and management fees
        may still appear on your statement.
      </p>
      {sourceMix.length === 0 ? (
        <Card style={{ padding: 24, marginBottom: 24 }}>
          <NoItemsYet
            entityLabel="revenue"
            description="The split between direct bookings and booking sites appears after the first settled stay."
          />
        </Card>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 24 }}>
          {sourceMix.map((s) => (
            <Card key={s.bucket} style={{ padding: 20 }}>
              <div className="label">{s.label}</div>
              <div className="display" style={{ fontSize: 24, fontWeight: 500, fontVariantNumeric: "tabular-nums", marginTop: 6 }}>
                {formatMoneyMinor(s.netOwnerEffectMinor, currency)}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 6 }}>
                {s.bookingCount} booking{s.bookingCount === 1 ? "" : "s"} ·{" "}
                {s.occupiedNights} night{s.occupiedNights === 1 ? "" : "s"}
              </div>
              <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 4 }}>
                ADR{" "}
                {s.occupiedNights > 0
                  ? formatMoneyMinor(s.averageRevenuePerNightMinor, currency)
                  : "—"}
              </div>
            </Card>
          ))}
        </div>
      )}

      <h2 className="section-title">
        By month
      </h2>
      <p style={{ color: "var(--ink-3)", fontSize: 13, marginBottom: 14, marginTop: 0 }}>
        A stay counts in the month of its check-in.
      </p>
      {monthly.length === 0 ? (
        <Card style={{ padding: 24 }}>
          <NoItemsYet
            entityLabel="monthly figures"
            description="Figures appear here after the first stay at your villa is settled."
          />
        </Card>
      ) : (
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <table className="data">
            <thead>
              <tr>
                <th>Month</th>
                <th>Source</th>
                <th className="num">Gross</th>
                <th className="num">Net effect</th>
                <th className="num">Nights</th>
              </tr>
            </thead>
            <tbody>
              {monthly.map((r, i) => (
                <tr key={`${r.periodMonth}-${r.sourceType}-${i}`}>
                  <td>
                    {r.periodMonth.slice(0, 7)}
                  </td>
                  <td>{revenueSourceBucketLabel(r.sourceType)}</td>
                  <td className="num">{formatMoneyMinor(r.grossRevenueMinor, r.currency)}</td>
                  <td className="num">{formatMoneyMinor(r.netOwnerEffectMinor, r.currency)}</td>
                  <td className="num">{r.occupiedNights}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 12 }}>
        Net to you in total:{" "}
        {formatMoneyMinor(totalNetOwnerEffectMinor(monthly, currency), currency)}.
        Average nightly rate:{" "}
        {occupiedNights > 0 ? formatMoneyMinor(adr, currency) : "—"}.
      </p>
      <p style={{ fontSize: 14, color: "var(--ink-3)", marginTop: 16 }}>
        These figures show where the money came from. What you are paid is always in{" "}
        <Link href="/owner/statements" style={{ textDecoration: "underline" }}>
          your statements
        </Link>
        . Amounts stay in the currency of the booking.
      </p>
    </>
  );
}
