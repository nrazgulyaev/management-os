import Link from "next/link";
import { ChannelName } from "@/components/channels/channel-mark";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { listChannelPushEvents, listPricingRuleSets } from "@/features/dynamic-pricing/services";
import { humanize } from "@/lib/display";
import { stayDay, stayMoment } from "@/lib/stay-dates";
import { SimulatePushFormDs } from "./_simulate-form";
import { PUSH_CHANNELS, PUSH_KINDS } from "./_labels";

export const metadata = { title: "Channel preview" };
export const dynamic = "force-dynamic";

/** Kept inside the preview, so an archived set still has its name here. */
function ruleSetName(payload: unknown): string | null {
  const name = payload && typeof payload === "object" ? (payload as { ruleSetName?: unknown }).ruleSetName : null;
  return typeof name === "string" ? name : null;
}

export default async function ChannelPushPage() {
  const [sets, events] = await Promise.all([listPricingRuleSets({ status: "active" }), listChannelPushEvents({ limit: 100 })]);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/pricing", label: "Prices" }}
        title="Channel preview"
        lead="Works out the prices and dates a channel would get from your price rules. Nothing is sent from this page."
        actions={
          <Link href="/dashboard/channels" className="btn btn-secondary">
            Open channels
          </Link>
        }
      />
      {sets.length === 0 ? (
        <WorkEmpty
          photo="bali-coast"
          title="No price rules in use"
          actions={
            <Link href="/dashboard/pricing/rule-sets" className="btn btn-accent">
              Open price rules
            </Link>
          }
        >
          A preview is made from price rules that are switched on. Make them first, then come back here.
        </WorkEmpty>
      ) : (
        <SimulatePushFormDs ruleSets={sets.map((s) => ({ id: s.id, name: s.name }))} />
      )}
      {(sets.length > 0 || events.length > 0) && (
        <WorkCard title="Previews" count={events.length} note={events.length > 0 ? "Newest first" : undefined}>
          {events.length === 0 ? (
            <p className="case-none">No previews yet. Choose the dates above to make the first one.</p>
          ) : (
            <ul className="stays ways">
              {events.map((e) => (
                <li key={e.id}>
                  <div className="who">
                    <b>{PUSH_KINDS[e.eventType] ?? humanize(e.eventType)}</b>
                    <small>{ruleSetName(e.payloadJson) ?? e.eventCode}</small>
                  </div>
                  <div className="when">
                    <ChannelName channel={e.channelKey} name={PUSH_CHANNELS[e.channelKey] ?? String(humanize(e.channelKey))} />
                  </div>
                  <div className="when">
                    <b>
                      {stayDay(e.dateStart)} to {stayDay(e.dateEnd)}
                    </b>
                    <small>made {stayMoment(e.createdAt)}</small>
                  </div>
                  <StateDot tone={e.status === "sent" ? "ok" : e.status === "failed" ? "danger" : "quiet"}>{e.status === "simulated" ? "Not sent" : humanize(e.status)}</StateDot>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
