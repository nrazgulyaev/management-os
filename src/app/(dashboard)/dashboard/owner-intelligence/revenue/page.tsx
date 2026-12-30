import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { monthWord } from "@/components/owner-intelligence/condition";
import { UpdateCabinetsButton } from "@/components/owner-intelligence/insight-buttons";
import { ValueLine } from "@/components/portal/portal-blocks";
import { requireCabinetAccess } from "@/features/keystone/access";
import { summarizeOwnerRevenueSourceMix, totalNetOwnerEffectMinor, type RevenueSourceBucket } from "@/features/owner-bookings/revenue-pure";
import { listOwnerRevenueSourceMonthlyForOrg } from "@/features/owner-bookings/services";
import { listOwners } from "@/features/owners/services";
import { formatWholeMoney } from "@/lib/money";

export const metadata = { title: "Where the money comes from" };
export const dynamic = "force-dynamic";

const NAME: Record<RevenueSourceBucket, string> = {
  direct_booking: "Direct bookings",
  ota: "Airbnb, Booking.com and other platforms",
  owner_stay: "Owners' own stays",
  service_upsell: "Guest services",
  manual: "Added by hand",
  other: "Everything else",
};
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export default async function OwnerIncomePage({ searchParams }: { searchParams: Promise<{ currency?: string }> }) {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const { currency: asked } = await searchParams;
  const [rows, owners] = await Promise.all([listOwnerRevenueSourceMonthlyForOrg(), listOwners()]);
  // The currency with the most records comes first. Different money is never added up.
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.currency, (count.get(r.currency) ?? 0) + 1);
  const currencies = [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const currency = currencies.find((c) => c === asked) ?? currencies[0] ?? "IDR";
  const mine = rows.filter((r) => r.currency === currency);
  const money = (minor: bigint) => formatWholeMoney(Number(minor), currency);

  const mix = summarizeOwnerRevenueSourceMix(mine, currency).filter((s) => s.netOwnerEffectMinor !== 0n || s.bookingCount > 0).sort((a, b) => (b.netOwnerEffectMinor > a.netOwnerEffectMinor ? 1 : -1));
  const net = totalNetOwnerEffectMinor(mine, currency);
  const nights = mix.reduce((n, s) => n + s.occupiedNights, 0);
  const bookings = mix.reduce((n, s) => n + s.bookingCount, 0);
  const most = mix.reduce((n, s) => (s.netOwnerEffectMinor > n ? s.netOwnerEffectMinor : n), 1n);
  const byMonth = new Map<string, bigint>();
  const byOwner = new Map<string, bigint>();
  for (const r of mine) {
    const ym = String(r.periodMonth).slice(0, 7);
    byMonth.set(ym, (byMonth.get(ym) ?? 0n) + r.netOwnerEffectMinor);
    byOwner.set(r.ownerId, (byOwner.get(r.ownerId) ?? 0n) + r.netOwnerEffectMinor);
  }
  const months = [...byMonth].sort(([a], [b]) => a.localeCompare(b)).slice(-12);
  const people = [...byOwner].filter(([, v]) => v > 0n).sort((a, b) => (b[1] > a[1] ? 1 : -1));
  const nameOf = new Map(owners.map((o) => [o.id, o.displayName]));
  const width = (v: bigint, of: bigint) => `${v > 0n ? Math.max(1, (Number(v) / Number(of)) * 100) : 0}%`;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owner-intelligence", label: "Owner insights" }}
        title="Where the money comes from"
        lead="What guests paid for villas that belong to owners, by kind of booking. This is before our fees and costs. Each owner sees only their own part."
        actions={<UpdateCabinetsButton />}
      />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="Nothing to show yet">
          Link villas to their owners, then press &ldquo;Update what owners see&rdquo;. The money from their bookings appears here and in the owner&rsquo;s cabinet.
        </WorkEmpty>
      ) : (
        <>
          {currencies.length > 1 && (
            <nav className="fin-chips" aria-label="Currency">
              {currencies.map((c) => (
                <Link key={c} href={`?currency=${c}`} aria-current={c === currency ? "page" : undefined}>
                  {c}
                </Link>
              ))}
            </nav>
          )}
          <FigureStrip
            lead={{ label: "All villas of owners", value: money(net), sub: "before our fees and costs" }}
            rest={[
              { label: "Best source", value: mix[0] ? `${net > 0n ? Math.round((Number(mix[0].netOwnerEffectMinor) / Number(net)) * 100) : 0}%` : "None", sub: mix[0] ? NAME[mix[0].bucket] : undefined },
              { label: "Bookings", value: String(bookings), sub: many(nights, "night") },
              { label: "One night brings", value: nights > 0 ? money(net / BigInt(nights)) : "No nights", sub: "on average" },
            ]}
          />
          {months.length > 1 && (
            <WorkCard title="By month">
              <ValueLine label="Money by month" points={months.map(([m, v]) => ({ label: monthWord(m), value: Number(v), display: money(v) }))} />
            </WorkCard>
          )}
          <div className="work-pair" data-single={people.length < 2 || undefined}>
            <WorkCard title="By kind of booking">
              <ul className="cost-bars tall">
                {mix.map((s) => (
                  <li key={s.bucket}>
                    <div>
                      <u style={{ width: width(s.netOwnerEffectMinor, most) }} aria-hidden />
                      <span>
                        {NAME[s.bucket]}
                        <small>{[many(s.bookingCount, "booking"), many(s.occupiedNights, "night"), s.occupiedNights > 0 && `${money(s.averageRevenuePerNightMinor)} a night`].filter(Boolean).join(", ")}</small>
                      </span>
                      <b>{money(s.netOwnerEffectMinor)}</b>
                    </div>
                  </li>
                ))}
              </ul>
            </WorkCard>
            {people.length > 1 && (
              <WorkCard title="By owner">
                <ul className="cost-bars tall">
                  {people.slice(0, 8).map(([ownerId, v]) => (
                    <li key={ownerId}>
                      <Link href={`/dashboard/owners/${ownerId}`}>
                        <u style={{ width: width(v, people[0]![1]) }} aria-hidden />
                        <span>{nameOf.get(ownerId) ?? "Owner"}</span>
                        <b>{money(v)}</b>
                      </Link>
                    </li>
                  ))}
                </ul>
              </WorkCard>
            )}
          </div>
        </>
      )}
    </div>
  );
}
