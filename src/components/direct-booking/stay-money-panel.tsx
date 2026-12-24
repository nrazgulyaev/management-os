import { humanize } from "@/lib/display";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { formatMinor } from "@/features/direct-booking/detail-pure";
import type { StayMoney } from "@/features/direct-booking/stay-money";
import { ATTENTION_HELP, REFUND_STATE } from "@/features/direct-booking/stay-money-pure";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { RefundButton, RefundNextStep } from "./refund-controls";

const when = (d: Date) => d.toLocaleString("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5">
      <dt className="text-ink-tertiary">{k}</dt>
      <dd className="m-0 text-ink text-right min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** The money of a direct booking: what was paid, what went back, what a person must do. */
export function StayMoneyPanel({ money: m, canRefund, showLink = false }: { money: StayMoney; canRefund: boolean; showLink?: boolean }) {
  const help = m.attention ? ATTENTION_HELP[m.attention] : null;
  return (
    <Card padding="default">
      <section aria-label="Online payment" className="flex flex-col gap-3 text-[13px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-medium m-0">Payment {m.depositCode}</h2>
          <HandoffBadge tone={m.state.tone}>{m.state.label}</HandoffBadge>
        </div>

        {help && (
          <div role="alert" className="rounded-md border border-danger/40 bg-danger/5 p-3">
            <p className="m-0 font-medium text-ink">{help.title}</p>
            <p className="m-0 mt-1 text-ink-2">{help.whatToDo}</p>
          </div>
        )}

        <dl className="m-0 flex flex-col gap-1.5">
          <Line k="Booking money">{formatMinor(m.amountMinor, m.currency)}</Line>
          {m.charge && (
            <Line k="Charged to the guest">
              {formatMinor(m.charge.amountMinor, m.charge.currency)}
              {m.charge.fxRate ? ` at ${Number(m.charge.fxRate)} IDR per ${m.currency}` : ""}
            </Line>
          )}
          {m.method && <Line k="Method">{humanize(m.method)}</Line>}
          {m.paidAt && <Line k="Paid">{when(m.paidAt)}</Line>}
        </dl>

        {m.refunds.length > 0 && (
          <div>
            <h3 className="text-[13px] font-medium m-0 mb-1">Money returned</h3>
            <ul className="m-0 p-0 list-none">
              {m.refunds.map((r) => {
                const s = REFUND_STATE[r.status] ?? { label: r.status, tone: "soft" as const, help: "" };
                return (
                  <li key={r.id} className="py-2 border-t border-line-soft flex flex-col gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-ink">
                        {formatMinor(r.amountMinor, r.currency)}
                        {r.chargeCurrency !== r.currency ? ` (${formatMinor(r.chargeAmountMinor, r.chargeCurrency)})` : ""}
                        {r.second ? " · second payment" : ""}
                      </span>
                      <HandoffBadge tone={s.tone}>{s.label}</HandoffBadge>
                    </div>
                    <span className="text-ink-2 break-words">
                      {when(r.createdAt)} · {r.reason}
                    </span>
                    {r.status !== "succeeded" && (r.error || s.help) && <span className="text-ink-tertiary break-words">{r.error ?? s.help}</span>}
                    {r.proofNote && <span className="text-ink-tertiary break-words">Sent: {r.proofNote}</span>}
                    {canRefund && <RefundNextStep refundId={r.id} status={r.status} />}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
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
            <Link href={`/dashboard/direct-bookings/deposits/${m.depositId}`} className="inline-flex items-center min-h-[44px] text-accent underline">
              Payment history
            </Link>
          )}
        </div>
      </section>
    </Card>
  );
}
