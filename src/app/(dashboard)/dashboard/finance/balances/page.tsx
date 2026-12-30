import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { BalanceBar } from "@/components/finance/balance-parts";
import { RecordBalanceButton } from "@/components/finance/record-balance-button";
import { listOwnerBalances, type OwnerBalanceRow } from "@/features/owner-balance/queries";
import { availableMinor } from "@/features/owner-balance/balance-pure";
import { showTotals } from "@/features/finance/totals";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { requirePermission } from "@/features/auth/permissions";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Owner balances" };
export const dynamic = "force-dynamic";

function stateOf(o: OwnerBalanceRow): { tone: Tone; words: string } {
  if (o.balances.some((b) => b.balanceMinor < 0n)) return { tone: "danger", words: "Needs a top-up" };
  if (o.asked > 0) return { tone: "warn", words: "Asks to withdraw" };
  const low = o.bills.some((bill) => {
    const b = o.balances.find((x) => x.currency === bill.currency);
    return b && availableMinor(b) < bill.billsMinor;
  });
  if (low) return { tone: "warn", words: "Too little for next bills" };
  return o.balances.length > 0 ? { tone: "ok", words: "Enough" } : { tone: "quiet", words: "Nothing yet" };
}

const RANK: Record<Tone, number> = { danger: 0, warn: 1, ok: 2, quiet: 3 };

export default async function OwnerBalancesPage() {
  await requirePermission("finance.read");
  const rows = (await listOwnerBalances())
    .map((o) => ({ ...o, state: stateOf(o) }))
    .sort((a, b) => RANK[a.state.tone] - RANK[b.state.tone]);
  const photos = await getVillaHeroUrls(rows.flatMap((o) => o.villas.slice(0, 1).map((v) => v.id))).catch((): Record<string, string> => ({}));
  const all = rows.flatMap((o) => o.balances);
  const plus = all.filter((b) => b.balanceMinor > 0n);
  const below = all.filter((b) => b.balanceMinor < 0n);
  const reserved = all.filter((b) => b.reservedMinor > 0n);
  const asked = rows.reduce((n, o) => n + o.asked, 0);
  const record = <RecordBalanceButton owners={rows.map((o) => ({ id: o.ownerId, label: o.ownerName }))} today={baliDate()} />;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Owner balances"
        lead="A sent statement adds its net to the owner's balance, or takes it off when the bills were higher than the income. The owner asks for a withdrawal in the cabinet."
        actions={
          <>
            <Link href="/dashboard/finance/payouts" className="btn btn-secondary btn-sm">Payouts</Link>
            {rows.length > 0 && record}
          </>
        }
      />
      <DbStatusNotice />
      {rows.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No owners yet" actions={<Link href="/dashboard/owners" className="btn btn-primary">Owners</Link>}>
          Add an owner and send the first statement. Its net will appear here as the owner&rsquo;s balance.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Owners' money with us",
              value: showTotals(plus.map((b) => ({ amountMinor: b.balanceMinor, currency: b.currency }))).replace(/^IDR\s/, ""),
              sub: plus.length > 0 && plus.every((b) => b.currency === "IDR") ? "IDR, all balances above zero" : "all balances above zero",
            }}
            rest={[
              {
                label: "Being withdrawn",
                value: showTotals(reserved.map((b) => ({ amountMinor: b.reservedMinor, currency: b.currency }))),
                sub: asked > 0 ? `${asked} ${asked === 1 ? "request waits" : "requests wait"} for your answer` : "no requests to answer",
                tone: asked > 0 ? "danger" : undefined,
              },
              {
                label: "Owners owe",
                value: showTotals(below.map((b) => ({ amountMinor: -b.balanceMinor, currency: b.currency }))),
                sub: below.length > 0 ? `${below.length} ${below.length === 1 ? "balance" : "balances"} below zero` : "no balance below zero",
                tone: below.length > 0 ? "danger" : undefined,
              },
            ]}
          />
          <WorkCard title="Owners" count={rows.length} note="The dark part of the bar is what next month's bills usually take.">
            <ul className="stays bals">
              {rows.map((o) => (
                <li key={o.ownerId}>
                  <VillaThumb url={o.villas[0] ? photos[o.villas[0].id] : undefined} code={o.villas[0]?.code ?? null} />
                  <div className="who">
                    <Link href={`/dashboard/finance/balances/${o.ownerId}`}>{o.ownerName}</Link>
                    <small>{o.villas.map((v) => v.code).join(", ") || "No villa"}</small>
                  </div>
                  <div className="bars">
                    {o.balances.length === 0 && <span className="said">The balance starts with the next sent statement.</span>}
                    {o.balances.map((b) =>
                      b.balanceMinor < 0n ? (
                        <span key={b.currency} className="said">Bills were higher than the income. The owner sees how much to top up.</span>
                      ) : (
                        <BalanceBar key={b.currency} short balance={b} billsMinor={o.bills.find((x) => x.currency === b.currency)?.billsMinor} />
                      ),
                    )}
                  </div>
                  <StateDot tone={o.state.tone}>{o.state.words}</StateDot>
                  <span className="sum">
                    {o.balances.map((b) => (
                      <span key={b.currency} data-below={b.balanceMinor < 0n ? "" : undefined}>{formatMoneyMinor(b.balanceMinor, b.currency)}</span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
