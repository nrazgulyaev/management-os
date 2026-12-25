import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { NotifyPaidButton } from "@/components/book/notify-paid-button";
import { Card, Heading, HoldShell, Row, StaySummary } from "@/components/booking-site/hold-shell";
import { PayButton, WaitingForPayment } from "@/components/booking-site/pay-button";
import { ActionBar } from "@/components/booking-site/site-shell";
import { holdPage } from "@/features/booking-site/hold-page";
import { formatDay, formatMoment, formatMoney } from "@/features/booking-site/pure";
import { handleGetDepositForHold } from "@/features/direct-booking/public-api";
import { getStayPayment } from "@/features/direct-booking/stay-payments";
import type { StayPaymentState } from "@/features/direct-booking/stay-payment-types";

export const metadata = { title: "Payment", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function HoldPaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const ctx = await holdPage(token, (await searchParams).lang);
  const view = await getStayPayment(token);
  if (!view) notFound();
  if (view.state === "details_needed") redirect(`/book/hold/${token}?lang=${ctx.lang}`);
  if (view.state === "by_manager") return <ByManager token={token} ctx={ctx} villa={view.villaName} />;

  const { t, lang } = ctx;
  const money = (m: string, currency = view.currency) => formatMoney(m, currency, lang);
  const titles: Record<Exclude<StayPaymentState, "details_needed" | "by_manager">, { title: string; body?: string }> = {
    ready_to_pay: t.pay.ready,
    waiting: t.pay.waiting,
    confirmed: t.pay.confirmed,
    paid_needs_person: t.pay.needsPerson,
    refunded: t.pay.refunded,
    expired: t.pay.expired,
    cancelled: t.pay.cancelled,
  };
  const head = titles[view.state];
  const open = view.state === "ready_to_pay" || view.state === "waiting";
  const pay = view.state === "ready_to_pay" ? <PayButton token={token} lang={lang} label={t.pay.button(money(view.dueNowMinor))} /> : null;
  const resume =
    view.state === "waiting" && view.checkoutUrl ? (
      <a href={view.checkoutUrl} className="btn btn-accent btn-lg w-full justify-center">
        {t.pay.waiting.open}
      </a>
    ) : null;

  return (
    <HoldShell ctx={ctx} token={token} path="/payment">
      <div className="flex flex-col gap-5">
        <Heading eyebrow={t.pay.eyebrow} title={head.title} body={head.body} />
        {view.state === "confirmed" && view.bookingCode && (
          <Card>
            <p className="text-sm text-ink-tertiary">{t.pay.confirmed.code}</p>
            <p className="font-mono text-2xl break-all">{view.bookingCode}</p>
            {view.paidMinor && (
              <dl>
                <Row label={t.pay.confirmed.paid} value={money(view.paidMinor)} />
              </dl>
            )}
          </Card>
        )}
        {view.state === "waiting" && <WaitingForPayment lang={lang} />}
        <StaySummary lang={lang} villa={view.villaName} stay={view} price={ctx.price} terms={ctx.terms} />
        {open && (
          <Card>
            <dl className="flex flex-col gap-2">
              <Row label={t.pay.now} value={money(view.dueNowMinor)} />
              {view.laterMinor !== "0" && <Row label={ctx.terms?.balanceDueOn ? t.villa.payLaterBy(formatDay(ctx.terms.balanceDueOn, lang)) : t.pay.later} value={money(view.laterMinor)} />}
            </dl>
            {view.charge && view.currency !== view.charge.currency && (
              <p className="text-xs text-ink-tertiary">{t.pay.charged(money(view.charge.amountMinor, view.charge.currency), view.charge.fxRate)}</p>
            )}
            {view.payUntil && <p className="text-sm text-ink-secondary">{t.pay.until(formatMoment(view.payUntil, lang))}</p>}
            {pay}
            {resume}
          </Card>
        )}
        {(view.state === "expired" || view.state === "cancelled") && ctx.siteHref && (
          <Link href={ctx.siteHref} className="btn btn-accent btn-lg justify-center">
            {t.pay.again}
          </Link>
        )}
        <p className="text-sm text-ink-secondary">{t.pay.keepLink}</p>
        <Link href={`/book/hold/${token}/status?lang=${lang}`} className="self-start text-sm underline">
          {t.pay.status}
        </Link>
      </div>
      {(pay || resume) && <ActionBar>{pay ?? resume}</ActionBar>}
    </HoldShell>
  );
}

/** No online payment: a person sends instructions and checks the money, as before. */
async function ByManager({ token, ctx, villa }: { token: string; ctx: Awaited<ReturnType<typeof holdPage>>; villa: string }) {
  const out = await handleGetDepositForHold(token);
  if (out.status !== 200) notFound();
  const deposit = out.body as Extract<typeof out.body, { depositCode: string }>;
  const payable = ["pending", "draft", "requires_action"].includes(deposit.status);
  const { t, lang } = ctx;
  return (
    <HoldShell ctx={ctx} token={token} path="/payment">
      <div className="flex flex-col gap-5">
        <Heading eyebrow={t.manual.eyebrow} title={t.manual.title(villa)} />
        <Card>
          <dl className="flex flex-col gap-2">
            {ctx.hold && <Row label={t.manual.hold} value={ctx.hold.holdCode} />}
            <Row label={t.manual.deposit} value={deposit.depositCode} />
            <Row strong label={t.manual.amount} value={formatMoney(deposit.amountMinor, deposit.currency, lang)} />
          </dl>
          <p className="text-sm text-ink-tertiary">{t.manual.body}</p>
        </Card>
        {payable && (
          <Card title={t.manual.sent}>
            <p className="text-sm text-ink-secondary">{t.manual.sentBody}</p>
            <NotifyPaidButton token={token} lang={lang} />
          </Card>
        )}
        <Link href={`/book/hold/${token}/status?lang=${lang}`} className="self-start text-sm underline">
          {t.pay.status}
        </Link>
      </div>
    </HoldShell>
  );
}
