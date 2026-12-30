import Link from "next/link";
import { StateDot, VillaThumb } from "@/components/dashboard/work-page";
import { accountsSaid, fulfilmentSaid } from "@/features/service-fulfilment/fulfilment-words";
import type { FulfilmentRow } from "@/features/service-fulfilment/services";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay, stayMoment } from "@/lib/stay-dates";

/** Jobs, one row each. `money` shows our part and where the sums are instead of the work. */
export function JobRows({
  jobs,
  photos,
  names,
  people,
  money = false,
  action,
}: {
  jobs: FulfilmentRow[];
  photos: Record<string, string>;
  names: Map<string, string | null>;
  people: Map<string, string>;
  money?: boolean;
  action?: (j: FulfilmentRow) => React.ReactNode;
}) {
  return (
    <ul className={money ? "stays repairs svc-jobs svc-sums" : "stays repairs svc-jobs"}>
      {jobs.map((j) => {
        const { fulfilment: f, order, service, vendor, villa } = j;
        const state = money ? accountsSaid(j.income) : fulfilmentSaid(f.status);
        const sum = (n: bigint | null) => (n === null ? "not known" : formatMoneyMinor(n, f.currency));
        return (
          <li key={f.id} data-past={(!money && ["completed", "cancelled", "no_show"].includes(f.status)) || undefined}>
            <VillaThumb url={villa ? photos[villa.id] : undefined} code={villa?.unitCode ?? null} />
            <div className="who">
              <Link href={`/dashboard/service-fulfilment/fulfilments/${f.id}`}>{service?.name ?? "Service"}</Link>
              <small>
                {[(villa && names.get(villa.id)) || villa?.unitCode || "No villa", vendor?.displayName ?? (f.assignedToAppUserId && people.get(f.assignedToAppUserId)) ?? "nobody yet"].filter(Boolean).join(", ")}
              </small>
            </div>
            <div className="when">
              {money ? (
                <>
                  <b>{f.marginMinor === null ? "Sums missing" : `${sum(f.marginMinor)} ours`}</b>
                  <small>
                    Guest {sum(f.guestPriceMinor)}, costs {sum(f.internalCostMinor)}
                  </small>
                </>
              ) : (
                <>
                  <b>{f.scheduledFor ? stayMoment(f.scheduledFor) : order?.requestedDate ? `${stayDay(order.requestedDate)}${order.requestedTime ? `, ${order.requestedTime}` : ""}` : "No time yet"}</b>
                  <small>{f.scheduledFor ? (f.etaAt ? `Arrives ${stayMoment(f.etaAt)}` : "Planned") : order?.requestedDate ? "The guest asks for this" : `Asked ${stayMoment(f.createdAt)}`}</small>
                </>
              )}
            </div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            {action && <div className="menu">{action(j)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
