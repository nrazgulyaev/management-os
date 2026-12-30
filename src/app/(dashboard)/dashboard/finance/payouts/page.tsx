import Link from "next/link";
import { showDate } from "@/lib/display";
import { DbStatusNotice } from "@/components/admin/db-status";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { listPayoutBatches, listPayoutLines, type PayoutBatchRow, type PayoutLineRow } from "@/features/finance/services";
import { showTotals } from "@/features/finance/totals";
import { availableMinor } from "@/features/owner-balance/balance-pure";
import { listOwnerBalances, type OwnerBalanceRow } from "@/features/owner-balance/queries";
import { listOwners } from "@/features/owners/services";
import { PayoutBatchAddButton } from "@/components/finance/payout-batch-add-button";
import { PayoutLineAddButton } from "@/components/finance/payout-line-add-button";
import { PayoutLineStatusButtons } from "@/components/finance/payout-line-status-buttons";
import { PayoutBatchStatusButtons } from "@/components/finance/payout-batch-status-buttons";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Payouts" };
export const dynamic = "force-dynamic";

const BATCH_STATE: Record<string, { tone: Tone; words: string }> = {
  draft: { tone: "warn", words: "To approve" },
  approved: { tone: "danger", words: "To pay" },
  paid: { tone: "ok", words: "Paid" },
  cancelled: { tone: "quiet", words: "Cancelled" },
};

const LINE_STATE: Record<string, { tone: Tone; words: string }> = {
  pending: { tone: "warn", words: "To approve" },
  approved: { tone: "danger", words: "To pay" },
  failed: { tone: "danger", words: "Did not go through" },
  paid: { tone: "ok", words: "Paid" },
  cancelled: { tone: "quiet", words: "Cancelled" },
};

/** What stays on the balance once everything approved and asked for is paid. */
function leftWords(line: PayoutLineRow, owner: OwnerBalanceRow | undefined): { words: string; short: boolean } | null {
  const balance = owner?.balances.find((b) => b.currency === line.currency);
  if (!line.onBalance || !balance) return null;
  const left = availableMinor(balance);
  const bills = owner?.bills.find((b) => b.currency === line.currency)?.billsMinor;
  const stays = left > 0n ? `${formatMoneyMinor(left, line.currency)} stays on the balance` : "Nothing stays on the balance";
  if (bills && left < bills) return { words: `${stays}, next month's bills are about ${formatMoneyMinor(bills, line.currency, { compact: true })}`, short: true };
  return { words: stays, short: false };
}

function LineList({ lines, batches, balances }: { lines: PayoutLineRow[]; batches: Map<string, PayoutBatchRow>; balances: Map<string, OwnerBalanceRow> }) {
  return (
    <ul className="stays pays">
      {lines.map((l) => {
        const state = LINE_STATE[l.status] ?? { tone: "quiet" as const, words: l.status };
        const batch = l.payoutBatchId ? batches.get(l.payoutBatchId) : undefined;
        const day = l.scheduledFor ?? l.paidAt?.slice(0, 10) ?? l.requestedAt?.slice(0, 10);
        const left = ["pending", "approved", "failed"].includes(l.status) ? leftWords(l, balances.get(l.ownerId)) : null;
        return (
          <li key={l.id}>
            {day ? <DateTile iso={day} tone={l.status === "failed" ? "danger" : undefined} /> : <span className="desk-date">No date</span>}
            <div className="who">
              {l.onBalance ? <Link href={`/dashboard/finance/balances/${l.ownerId}`}>{l.ownerName}</Link> : <b>{l.ownerName}</b>}
              {l.requestedAt && <small>Asked by the owner on {stayDay(l.requestedAt.slice(0, 10))}{l.ownerNote ? `: “${l.ownerNote}”` : ""}</small>}
              {left && <small data-tone={left.short ? "danger" : undefined}>{left.words}</small>}
              {l.declineReason && l.status === "cancelled" && <small>Declined: {l.declineReason}</small>}
              {(l.reference || batch) && <small>{[l.reference, batch && `batch ${batch.batchCode}`].filter(Boolean).join(" · ")}</small>}
            </div>
            <StateDot tone={state.tone}>{state.words}</StateDot>
            <span className="sum">{formatMoneyMinor(l.amountMinor, l.currency)}</span>
            <div className="do">
              {/* An approved payout is paid with its batch. The batch can only be paid once every payout inside is approved. */}
              {l.status === "approved" && batch && !["paid", "cancelled"].includes(batch.status) ? (
                <small>Paid with {batch.batchCode}</small>
              ) : (
                l.status !== "paid" && (
                  <PayoutLineStatusButtons
                    lineId={l.id}
                    status={l.status}
                    asked={l.requestedAt ? { ownerName: l.ownerName, amount: formatMoneyMinor(l.amountMinor, l.currency) } : undefined}
                  />
                )
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default async function PayoutsPage() {
  const [batches, lines, owners, ownerBalances] = await Promise.all([
    listPayoutBatches(),
    listPayoutLines(),
    listOwners(),
    listOwnerBalances(),
  ]);

  const ownerOptions = owners
    .filter((o) => o.status !== "archived")
    .map((o) => ({ id: o.id, label: o.displayName }));
  const batchOptions = batches.map((b) => ({
    id: b.id,
    label: `${b.batchCode} · ${b.status} · ${b.currency}`,
    // Lets the line form lock its currency to the batch currency.
    currency: b.currency,
  }));


  const batchById = new Map(batches.map((b) => [b.id, b]));
  const byDay = (a: PayoutLineRow, b: PayoutLineRow) => (a.scheduledFor ?? "9999").localeCompare(b.scheduledFor ?? "9999");
  const isAsked = (l: PayoutLineRow) => l.status === "pending" && l.requestedAt !== null;
  const open = lines
    .filter((l) => ["pending", "approved", "failed"].includes(l.status))
    // The owners' own requests wait for an answer, so they come first.
    .sort((a, b) => Number(isAsked(b)) - Number(isAsked(a)) || byDay(a, b));
  const closed = lines.filter((l) => !open.includes(l)).sort((a, b) => byDay(b, a));
  const balanceByOwner = new Map(ownerBalances.map((o) => [o.ownerId, o]));
  const asked = open.filter(isAsked);
  const failed = open.filter((l) => l.status === "failed");
  const next = open.find((l) => l.status !== "failed" && l.scheduledFor);
  const year = baliDate().slice(0, 4);
  const paid = lines.filter((l) => l.status === "paid" && (l.paidAt ?? l.scheduledFor ?? "").startsWith(year));
  const batchesToDo = batches.filter((b) => b.status === "draft" || b.status === "approved").length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Payouts to owners"
        lead="Money that leaves the owners' balances, never more than what is there. Mark a payout as paid once the bank confirms it."
        actions={
          <>
            <Link href="/dashboard/finance/balances" className="btn btn-secondary btn-sm">Owner balances</Link>
            <PayoutLineAddButton owners={ownerOptions} batches={batchOptions} />
            <PayoutBatchAddButton month={baliDate().slice(0, 7)} />
          </>
        }
      />
      <DbStatusNotice />

      {lines.length === 0 && batches.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No payouts yet">
          Send an owner statement first: its net goes to the owner's balance. The owner asks to withdraw in the cabinet, or you add a payout here. Several payouts can go into one batch and be paid together.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Still to pay",
              value: showTotals(open).replace(/^IDR\s/, ""),
              sub: open.length === 0 ? "All owners are paid" : `${open.length} ${open.length === 1 ? "payout" : "payouts"}${next?.scheduledFor ? `, next on ${stayDay(next.scheduledFor)}` : ""}`,
            }}
            rest={[
              { label: "Did not go through", value: failed.length, sub: failed.length > 0 ? showTotals(failed) : "no problems", tone: failed.length > 0 ? "danger" : undefined },
              { label: "Asked by owners", value: asked.length, sub: asked.length > 0 ? showTotals(asked) : "no requests waiting", tone: asked.length > 0 ? "danger" : undefined },
              { label: `Paid in ${year}`, value: showTotals(paid), sub: `${paid.length} ${paid.length === 1 ? "payout" : "payouts"}` },
            ]}
          />
          <WorkCard title="Payouts" count={lines.length}>
            {open.length === 0 ? <p className="empty-note">Nothing to pay right now.</p> : <LineList lines={open} batches={batchById} balances={balanceByOwner} />}
            {closed.length > 0 && (
              <details className="work-group">
                <summary>
                  Paid and cancelled <span>{closed.length}</span>
                </summary>
                <LineList lines={closed} batches={batchById} balances={balanceByOwner} />
              </details>
            )}
          </WorkCard>
          {batches.length > 0 && (
            <WorkCard title="Batches" count={batches.length} note={`Payouts that go to the bank together.${batchesToDo > 0 ? ` ${batchesToDo} to finish.` : ""}`}>
              <ul className="batches">
                {batches.map((b) => {
                  const state = BATCH_STATE[b.status] ?? { tone: "quiet" as const, words: b.status };
                  const names = [...new Set(lines.filter((l) => l.payoutBatchId === b.id).map((l) => l.ownerName))];
                  return (
                    <li key={b.id} data-status={b.status}>
                      <div className="top">
                        <span>{b.batchCode}</span>
                        <StateDot tone={state.tone}>{state.words}</StateDot>
                      </div>
                      <strong>{formatMoneyMinor(b.totalAmountMinor, b.currency)}</strong>
                      <p>
                        {showDate(b.periodStart)} to {showDate(b.periodEnd)}
                        <br />
                        {names.length > 0 ? names.join(", ") : "No payouts inside yet"}
                      </p>
                      {(b.status === "draft" || b.status === "approved") && <PayoutBatchStatusButtons batchId={b.id} status={b.status} />}
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
