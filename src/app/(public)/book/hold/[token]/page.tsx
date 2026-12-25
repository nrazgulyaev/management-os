import { notFound, redirect } from "next/navigation";
import { CheckoutForm } from "@/components/book/checkout-form";
import { Card, Heading, HoldShell, StaySummary } from "@/components/booking-site/hold-shell";
import { holdPage } from "@/features/booking-site/hold-page";
import { formatMoment } from "@/features/booking-site/pure";
import { getStayPayment, onlineCharge } from "@/features/direct-booking/stay-payments";

export const metadata = { title: "Confirm your stay" };
export const dynamic = "force-dynamic";

export default async function BookingHoldPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const ctx = await holdPage(token, (await searchParams).lang);
  const view = await getStayPayment(token);
  if (!view || !ctx.hold) notFound();
  if (view.state === "expired") redirect(`/book/hold/${token}/expired?lang=${ctx.lang}`);
  if (view.state === "cancelled") redirect(`/book/hold/${token}/cancelled?lang=${ctx.lang}`);
  // Details already sent: what happens next is on the payment or status page.
  if (view.state !== "details_needed") redirect(`/book/hold/${token}/${view.state === "by_manager" ? "status" : "payment"}?lang=${ctx.lang}`);
  const online = ctx.hold.organizationId ? await onlineCharge(ctx.hold.organizationId, ctx.hold.totalMinor, ctx.hold.currency) : null;
  const { t, lang } = ctx;

  return (
    <HoldShell ctx={ctx} token={token}>
      <div className="flex flex-col gap-5">
        <Heading eyebrow={t.details.eyebrow} title={t.details.title(view.villaName)} body={view.payUntil ? t.details.held(formatMoment(view.payUntil, lang)) : undefined} />
        <StaySummary lang={lang} villa={view.villaName} stay={{ ...view, totalMinor: view.totalMinor }} price={ctx.price} terms={ctx.terms} />
        <Card title={t.details.eyebrow}>
          <CheckoutForm lang={lang} online={online !== null} brandName={ctx.name} token={token} holdCode={ctx.hold.holdCode} defaultGuestCount={view.guests} />
        </Card>
      </div>
    </HoldShell>
  );
}
