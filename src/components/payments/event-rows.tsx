import { StateDot } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import type { listPaymentWebhookEvents } from "@/features/direct-booking/deposits";
import { EVENT_STATE, provider, whatHappened } from "./words";

export function EventRows({ events }: { events: Awaited<ReturnType<typeof listPaymentWebhookEvents>> }) {
  return (
    <ul className="stays runs">
      {events.map((e) => {
        const state = EVENT_STATE[e.status] ?? EVENT_STATE.received!;
        return (
          <li key={e.id}>
            <div className="who">
              <b>{whatHappened(e.eventType)}</b>
              <small>{provider(e.providerKey)}</small>
            </div>
            <div className="said">{e.status === "failed" && e.error ? e.error : e.externalEventId && <small>{`Number ${e.externalEventId}`}</small>}</div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            <span className="at">{moment(new Date(e.createdAt).toISOString())}</span>
          </li>
        );
      })}
    </ul>
  );
}
