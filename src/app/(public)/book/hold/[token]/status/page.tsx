import { notFound } from "next/navigation";
import Link from "next/link";
import { Card, Heading, HoldShell, Row } from "@/components/booking-site/hold-shell";
import { holdPage } from "@/features/booking-site/hold-page";
import { formatDay, formatMoment, formatMoney } from "@/features/booking-site/pure";
import {
  getGuestMessagePreviewByHoldToken,
  getGuestStatusSnapshotByHoldToken,
  listGuestNotificationsByHoldToken,
  rebuildGuestStatusSnapshotForHold,
  resolveGuestChainByToken,
} from "@/features/direct-booking/guest-status-services";
import { buildGuestTimeline, type PublicGuestStage } from "@/features/direct-booking/guest-status-pure";
import { getStayPayment } from "@/features/direct-booking/stay-payments";
import { GuestMessageComposer } from "@/components/direct-booking/guest-message-composer";
import { GuestNotificationDismissButton } from "@/components/direct-booking/guest-notification-dismiss-button";

export const metadata = { title: "Booking status", robots: { index: false } };
export const dynamic = "force-dynamic";

const CLOSED: PublicGuestStage[] = ["expired", "cancelled", "rejected", "completed", "failed"];

export default async function HoldStatusPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const chain = await resolveGuestChainByToken(token);
  if (!chain) notFound();
  // Always rebuild on read so the public page never lags behind a
  // recent admin action.  Best-effort.
  try {
    await rebuildGuestStatusSnapshotForHold(chain.hold.id, token);
  } catch (err) {
    console.error("[guest-status] rebuild on read failed", err);
  }
  const [snapshot, notifications, messagePreview, ctx, payment] = await Promise.all([
    getGuestStatusSnapshotByHoldToken(token),
    listGuestNotificationsByHoldToken(token),
    getGuestMessagePreviewByHoldToken(token),
    holdPage(token, (await searchParams).lang),
    getStayPayment(token),
  ]);
  if (!snapshot) notFound();
  const { t, lang } = ctx;
  const stage = snapshot.publicStage as PublicGuestStage;
  const visible = notifications.filter((n) => n.status !== "archived");
  const timeline = buildGuestTimeline(
    stage,
    visible.map((n) => ({ notificationKey: n.notificationKey, createdAt: new Date(n.createdAt).toISOString() })),
  );
  const payable = payment?.state === "ready_to_pay" || payment?.state === "waiting" || payment?.state === "paid_needs_person";
  // Money that waits for a person must not read as confirmed.
  const [badge, title, body, action] =
    payment?.state === "paid_needs_person" ? ["", t.pay.needsPerson.title, t.pay.needsPerson.body, t.status.pay] : t.status.stage[stage];
  const actionHref = payable ? `/book/hold/${token}/payment` : snapshot.nextActionHref;
  const money = (v: bigint | null) => (v && snapshot.currency ? formatMoney(v.toString(), snapshot.currency, lang) : null);
  const [total, deposit, balance] = [money(snapshot.totalAmountMinor), money(snapshot.depositAmountMinor), money(snapshot.balanceDueMinor)];

  return (
    <HoldShell ctx={ctx} token={token} path="/status">
      <div className="flex flex-col gap-5">
        <Heading eyebrow={[t.status.eyebrow, badge].filter(Boolean).join(" · ")} title={title} body={body} />
        <p className="text-xs text-ink-tertiary">{payable ? "" : `${CLOSED.includes(stage) || stage === "confirmed" || stage === "in_house" ? "" : `${t.status.reviewing} `}${t.status.noPayment}`}</p>
        {action && actionHref && (
          <Link href={`${actionHref}?lang=${lang}`} className="btn btn-accent btn-lg justify-center">
            {payable ? t.status.pay : action}
          </Link>
        )}
        {snapshot.holdExpiresAt && !CLOSED.includes(stage) && stage !== "confirmed" && (
          <p className="text-xs text-ink-tertiary">{t.status.holdUntil(formatMoment(snapshot.holdExpiresAt, lang))}</p>
        )}

        <Card title={t.status.summary}>
          <dl className="flex flex-col gap-2">
            <Row label={t.pay.villa} value={snapshot.villaLabel ?? "—"} />
            <Row
              label={t.pay.dates}
              value={snapshot.checkIn && snapshot.checkOut ? `${formatDay(snapshot.checkIn, lang)} → ${formatDay(snapshot.checkOut, lang)}` : "—"}
            />
            <Row label={t.pay.nights} value={snapshot.nights ?? "—"} />
            <Row label={t.pay.guests} value={snapshot.guestCount ?? "—"} />
            {total && <Row strong label={t.status.total} value={total} />}
            {deposit && <Row label={payment?.paidMinor ? t.pay.confirmed.paid : t.status.deposit} value={deposit} />}
            {balance && <Row label={t.status.balance} value={balance} />}
          </dl>
        </Card>

        <Card title={t.status.timeline}>
          <ul className="flex flex-col divide-y divide-line-soft">
            {timeline.map((step) => (
              <li key={step.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className={step.state === "pending" ? "text-ink-tertiary" : ""}>{t.status.timelineSteps[step.key]}</span>
                <span className="text-xs text-ink-tertiary">
                  {step.state === "complete" ? t.status.done : step.state === "active" ? t.status.now : step.state === "warning" ? "—" : t.status.pending}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        {visible.length > 0 && (
          <Card title={t.status.updates}>
            <ul className="flex flex-col divide-y divide-line-soft">
              {visible.map((n) => (
                <li key={n.id} className="flex flex-col gap-1 py-2">
                  <span className="text-sm">{t.status.notes[n.notificationKey] ?? n.publicTitle}</span>
                  <span className="text-xs text-ink-tertiary">{formatMoment(n.createdAt, lang)}</span>
                  <GuestNotificationDismissButton token={token} notificationId={n.id} lang={lang} />
                </li>
              ))}
            </ul>
          </Card>
        )}

        <p className="text-sm text-ink-secondary">{t.pay.keepLink}</p>
        <Card title={t.status.help}>
          <p className="text-sm text-ink-secondary">{t.status.helpBody}</p>
          {messagePreview.totalCount > 0 && messagePreview.lastBody && (
            <div className="rounded-xl bg-muted p-3 text-sm">
              <span className="text-xs text-ink-tertiary">
                {t.status.latest} {messagePreview.lastAuthor === "guest" ? t.messages.you : t.messages.staff}
              </span>
              <p className="break-words">{messagePreview.lastBody}</p>
            </div>
          )}
          <GuestMessageComposer
            token={token}
            lang={lang}
            disabled={CLOSED.includes(stage)}
            disabledReason={CLOSED.includes(stage) ? t.messages.closed : null}
          />
          <Link href={`/book/hold/${token}/messages?lang=${lang}`} className="self-start text-sm underline">
            {t.messages.title}
          </Link>
        </Card>
      </div>
    </HoldShell>
  );
}
