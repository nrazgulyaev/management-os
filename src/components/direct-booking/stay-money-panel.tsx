import Link from "next/link";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import type { StayMoney } from "@/features/direct-booking/stay-money";
import { ATTENTION_HELP, REFUND_STATE } from "@/features/direct-booking/stay-money-pure";
import { dot, sum } from "@/features/direct-booking/words";
import { humanize } from "@/lib/display";
import { stayMoment } from "@/lib/stay-dates";
import { RefundButton, RefundNextStep } from "./refund-controls";

/** The money of a direct booking: what was paid, what went back, what a person must do. */
export function StayMoneyPanel({ money: m, canRefund, showLink = false }: { money: StayMoney; canRefund: boolean; showLink?: boolean }) {
  const help = m.attention ? ATTENTION_HELP[m.attention] : null;
  const giveBack = canRefund && (m.extra || m.remainingMinor > 0n);
  return (
    <WorkCard title="Payment" note={m.depositCode} aside={<StateDot tone={dot(m.state.tone)}>{m.state.label}</StateDot>}>
      {help && (
        <div role="alert" className="pay-help">
          <b>{help.title}</b>
          <p>{help.whatToDo}</p>
        </div>
      )}
      <ul className="money-lines">
        <li>
          <div>
            <b>{m.paidAt ? "Paid by the guest" : "To pay"}</b>
            <small>{[m.method && humanize(m.method), m.paidAt && stayMoment(m.paidAt)].filter(Boolean).join(", ")}</small>
          </div>
          <span>{sum(m.amountMinor, m.currency)}</span>
        </li>
        {m.charge && (
          <li data-muted>
            <div>
              <b>Taken from the card</b>
              {m.charge.fxRate && (
                <small>
                  {Number(m.charge.fxRate).toLocaleString("en-US")} IDR for 1 {m.currency}
                </small>
              )}
            </div>
            <span>{sum(m.charge.amountMinor, m.charge.currency)}</span>
          </li>
        )}
        {m.refunds.map((r) => {
          const s = REFUND_STATE[r.status] ?? { label: r.status, tone: "soft" as const, help: "" };
          return (
            <li key={r.id} data-muted={r.status === "failed" || undefined} data-struck={r.status === "failed" || undefined}>
              <div>
                <b>{r.second ? "Second payment returned" : "Returned"}</b>
                <small>{[stayMoment(r.createdAt), r.reason].join(", ")}</small>
                <small>
                  <StateDot tone={dot(s.tone)}>{s.label}</StateDot>
                </small>
                {r.status !== "succeeded" && (r.error || s.help) && <small>{r.error ?? s.help}</small>}
                {r.proofNote && <small>Sent: {r.proofNote}</small>}
                {canRefund && <RefundNextStep refundId={r.id} status={r.status} />}
              </div>
              <span>
                {sum(-r.amountMinor, r.currency)}
                {r.chargeCurrency !== r.currency && <small>{sum(-r.chargeAmountMinor, r.chargeCurrency)}</small>}
              </span>
            </li>
          );
        })}
      </ul>
      {(giveBack || showLink) && (
        <div className="set-go">
          {canRefund && m.extra && (
            <RefundButton
              depositId={m.depositId}
              bookingId={m.bookingId}
              currency={m.extra.currency}
              maxMinor={m.extra.amountMinor.toString()}
              providerReturns={m.extra.providerReturns}
              extraIntentId={m.extra.intentId}
            />
          )}
          {canRefund && m.remainingMinor > 0n && (
            <RefundButton depositId={m.depositId} bookingId={m.bookingId} currency={m.currency} maxMinor={m.remainingMinor.toString()} providerReturns={m.providerReturns} />
          )}
          {showLink && (
            <Link href={`/dashboard/direct-bookings/deposits/${m.depositId}`} className="btn btn-secondary">
              Payment history
            </Link>
          )}
        </div>
      )}
    </WorkCard>
  );
}
