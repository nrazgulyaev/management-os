import Link from "next/link";
import { StateDot, VillaThumb } from "@/components/dashboard/work-page";
import type { OrderListRow } from "@/features/guest-services/services";
import { incomeSaid, orderSaid, orderSum } from "@/features/guest-services/service-words";
import { stayDay, stayMoment } from "@/lib/stay-dates";

/** Orders of guests, one row each. `income` shows where the money is instead of the state of the work. */
export function OrderRows({
  orders,
  photos,
  names,
  income = false,
  action,
}: {
  orders: OrderListRow[];
  photos: Record<string, string>;
  names: Map<string, string | null>;
  income?: boolean;
  action?: (o: OrderListRow) => React.ReactNode;
}) {
  return (
    <ul className={income ? "stays repairs svc-sums" : "stays repairs"}>
      {orders.map((o) => {
        const state = income ? incomeSaid(o.financeBridgeStatus) : orderSaid(o.status);
        const past = !income && ["fulfilled", "cancelled", "rejected"].includes(o.status);
        return (
          <li key={o.id} data-past={past || undefined}>
            <VillaThumb url={o.villaId ? photos[o.villaId] : undefined} code={o.villaCode} />
            <div className="who">
              <Link href={`/dashboard/guest-services/orders/${o.id}`}>{o.serviceName ?? "Service"}</Link>
              <small>
                {[
                  (o.villaId && names.get(o.villaId)) || o.villaCode || "No villa",
                  o.guestDisplay,
                  o.guestCount ? `${o.guestCount} ${o.guestCount === 1 ? "person" : "people"}` : null,
                  o.quantity > 1 ? `${o.quantity} pieces` : null,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </small>
            </div>
            <div className="when">
              <b>{orderSum(o)}</b>
              <small>
                {income
                  ? o.fulfilledAt
                    ? `Done ${stayMoment(o.fulfilledAt)}`
                    : "Done"
                  : o.requestedDate
                    ? `For ${stayDay(o.requestedDate)}${o.requestedTime ? `, ${o.requestedTime}` : ""}`
                    : `Asked ${stayMoment(o.createdAt)}`}
              </small>
            </div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            {action && <div className="menu">{action(o)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
