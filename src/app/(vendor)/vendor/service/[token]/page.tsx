import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import { getDb } from "@/lib/db/client";
import {
  guestServiceOrders,
  guestServices,
  guestServiceOptions,
} from "@/lib/db/schema/guest-services";
import { villas } from "@/lib/db/schema/projects";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { serviceVendors } from "@/lib/db/schema/service-fulfilment";
import { getFulfilmentByVendorToken } from "@/features/service-fulfilment/services";
import { buildVendorSafeFulfilmentView } from "@/features/service-fulfilment/vendor-safe-projection";
import { VendorSteps } from "@/components/vendor/portal-actions";
import { baliField } from "@/features/service-fulfilment/fulfilment-words";
import { stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Job for a supplier" };
export const dynamic = "force-dynamic";

export default async function VendorPortalPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const ctx = await getFulfilmentByVendorToken(token);
  if (!ctx) notFound();
  const db = getDb();
  if (!db) notFound();

  // Hydrate the order, service, villa, and guest first-name only.
  const [pair] = await db
    .select({
      order: guestServiceOrders,
      service: guestServices,
      option: guestServiceOptions,
      villa: villas,
      booking: bookings,
      guestFullName: guests.fullName,
      guestPhone: guests.phone,
    })
    .from(guestServiceOrders)
    .leftJoin(
      guestServices,
      eq(guestServices.id, guestServiceOrders.serviceId),
    )
    .leftJoin(
      guestServiceOptions,
      eq(guestServiceOptions.id, guestServiceOrders.selectedOptionId),
    )
    .leftJoin(villas, eq(villas.id, guestServiceOrders.villaId))
    .leftJoin(bookings, eq(bookings.id, guestServiceOrders.bookingId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(eq(guestServiceOrders.id, ctx.fulfilment.orderId))
    .limit(1);
  if (!pair) notFound();
  const vendor = ctx.fulfilment.vendorId
    ? (
        await db
          .select()
          .from(serviceVendors)
          .where(eq(serviceVendors.id, ctx.fulfilment.vendorId))
          .limit(1)
      )[0] ?? null
    : null;

  const view = buildVendorSafeFulfilmentView({
    fulfilment: {
      id: ctx.fulfilment.id,
      fulfilmentCode: ctx.fulfilment.fulfilmentCode,
      status: ctx.fulfilment.status as Parameters<
        typeof buildVendorSafeFulfilmentView
      >[0]["fulfilment"]["status"],
      fulfilmentType: ctx.fulfilment.fulfilmentType as
        | "internal"
        | "vendor"
        | "hybrid",
      scheduledFor: ctx.fulfilment.scheduledFor,
      etaAt: ctx.fulfilment.etaAt,
      startedAt: ctx.fulfilment.startedAt,
      completedAt: ctx.fulfilment.completedAt,
      requiresGuestConfirmation: ctx.fulfilment.requiresGuestConfirmation,
      guestConfirmedAt: ctx.fulfilment.guestConfirmedAt,
      vendorReference: ctx.fulfilment.vendorReference,
      vendorNotes: ctx.fulfilment.vendorNotes,
    },
    order: {
      quantity: pair.order.quantity ?? null,
      selectedOptionLabel: pair.option?.label ?? null,
      requestedDate: pair.order.requestedDate ?? null,
      requestedTime: pair.order.requestedTime ?? null,
      guestNote: pair.order.guestNote ?? null,
    },
    service: {
      name: pair.service?.name ?? "Service",
      serviceType: pair.service?.serviceType ?? null,
    },
    villa: {
      label: pair.villa?.unitCode ?? null,
      serviceArea: vendor?.serviceArea ?? null,
    },
    guest: {
      fullName: pair.guestFullName ?? null,
      phone: pair.guestPhone ?? null,
      // We default `allowGuestContact` to false. To opt in for a
      // specific fulfilment, an admin would flip the flag in the
      // notes / payload — kept off here to keep the demo strict.
      allowGuestContact: false,
    },
  });

  const now = ctx.fulfilment.status;
  const over = ["completed", "cancelled", "failed", "no_show"].includes(now);
  const working = ["vendor_confirmed", "guest_confirmed", "scheduled"].includes(now);
  const when = view.schedule.scheduledFor
    ? stayMoment(view.schedule.scheduledFor)
    : view.schedule.requestedDate
      ? `${stayDay(view.schedule.requestedDate)}${view.schedule.requestedTime ? `, ${view.schedule.requestedTime}` : ""}`
      : "We will agree on the time";

  return (
    <main className="svc-job">
      <header>
        <p>{vendor ? `For ${vendor.displayName}` : "A job for you"}</p>
        <h1>{view.service.name}</h1>
        <StateDot tone={SAID[now]?.tone ?? "quiet"}>{SAID[now]?.label ?? view.status.label}</StateDot>
      </header>

      <dl>
        <div>
          <dt>When</dt>
          <dd>{when}</dd>
          {view.schedule.etaAt && <small>You said you arrive {stayMoment(view.schedule.etaAt)}</small>}
        </div>
        <div>
          <dt>Where</dt>
          <dd>{view.villa.label ? `Villa ${view.villa.label}` : "We will tell you"}</dd>
          {view.villa.area && <small>{view.villa.area}</small>}
        </div>
        <div>
          <dt>Guest</dt>
          <dd>{view.guest.label}</dd>
          <small>{[pair.order.guestCount && `${pair.order.guestCount} ${pair.order.guestCount === 1 ? "person" : "people"}`, view.options.selected, view.guest.quantity && view.guest.quantity > 1 && `${view.guest.quantity} pieces`].filter(Boolean).join(", ")}</small>
        </div>
      </dl>
      {view.guest.note && <blockquote>{view.guest.note}</blockquote>}

      {!over && <VendorSteps token={token} waiting={view.status.awaitingVendor} working={working} started={now === "in_progress"} arrives={baliField(ctx.fulfilment.etaAt ?? ctx.fulfilment.scheduledFor)} />}
      {now !== "cancelled" && now !== "failed" && !view.status.awaitingVendor && (
        <p className="bill">
          <Link href={`/vendor/service/${token}/invoice`} className="btn btn-secondary">
            Send us the bill
          </Link>
        </p>
      )}

      <footer>Privacy: guest contact details are hidden. Need to reach the guest? Write to us and we pass it on. Times are Bali time.</footer>
    </main>
  );
}

/** The same states, said to the supplier. */
const SAID: Record<string, { label: string; tone: Tone }> = {
  new: { label: "We are preparing it", tone: "quiet" },
  triage: { label: "We are preparing it", tone: "quiet" },
  awaiting_vendor: { label: "Can you do it?", tone: "warn" },
  vendor_confirmed: { label: "You agreed", tone: "ok" },
  guest_confirmed: { label: "The guest agreed", tone: "ok" },
  scheduled: { label: "Planned", tone: "ok" },
  in_progress: { label: "In work", tone: "ok" },
  completed: { label: "Done, thank you", tone: "ok" },
  cancelled: { label: "Cancelled", tone: "quiet" },
  failed: { label: "Closed", tone: "quiet" },
  no_show: { label: "The guest did not come", tone: "quiet" },
};
