import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ChatHead, GuestCell, photosOf } from "@/components/guest-ai/chat-parts";
import { askSaid, tookSaid } from "@/components/guest-ai/words";
import { getHandoffMetricsView } from "@/features/guest-ai-concierge/handoff-metrics";
import type { MetricBucket } from "@/features/guest-ai-concierge/replies-pure";

export const metadata = { title: "How fast we answer guests" };
export const dynamic = "force-dynamic";

export default async function HandoffMetricsPage() {
  const { sla, byVilla, byType, overdueOpen, unread, medianFirstStaffReadSec } = await getHandoffMetricsView({ limit: 1000 });
  const photos = await photosOf(overdueOpen);

  return (
    <div className="work">
      <ChatHead on="/dashboard/guest-ai/handoffs/metrics" title="How fast we answer" lead="From the moment a guest asks for a person. An urgent request is late after 30 minutes, any other after 2 hours." />
      {sla.total === 0 ? (
        <WorkEmpty photo="project-aerial" title="Nothing to measure yet">
          The times appear after the first guest asks for a person in the chat.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "First answer, usually in", value: tookSaid(sla.medianTimeToFirstResponseSec), sub: `${sla.total} ${sla.total === 1 ? "request" : "requests"} in all` }}
            rest={[
              { label: "Somebody takes it in", value: tookSaid(sla.medianTimeToAcknowledgeSec) },
              { label: "Done in", value: tookSaid(sla.medianTimeToResolveSec) },
              { label: "Late now", value: String(sla.overdue), sub: sla.overdue ? `of ${sla.open} open` : "nobody waits too long", tone: sla.overdue ? "danger" : undefined },
            ]}
          />
          {overdueOpen.length > 0 && (
            <WorkCard title="Wait too long" count={overdueOpen.length} note="The oldest first">
              <ul className="stays alarms offers">
                {overdueOpen.map((r) => (
                  <li key={r.id}>
                    <GuestCell row={r} href={`/dashboard/guest-ai/handoffs/${r.id}`} photos={photos} />
                    <div className="said">
                      <span>{r.guestSummary}</span>
                      <small>{askSaid(r.handoffType)}</small>
                    </div>
                    <StateDot tone={r.priority === "urgent" ? "danger" : "warn"}>{r.priority === "urgent" ? "Urgent" : "Late"}</StateDot>
                    <span className="acts at">{tookSaid(r.ageSec)}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          <div className="work-pair">
            <Buckets title="What guests ask about" rows={byType} name={askSaid} />
            <Buckets title="From which villas" rows={byVilla} name={(k) => (k === "unknown" ? "Villa not known" : k)} />
          </div>
          <WorkCard title="Reading">
            <dl className="case-facts chat-facts wide">
              <div>
                <dt>We open a guest&apos;s message in</dt>
                <dd>{tookSaid(medianFirstStaffReadSec)}</dd>
              </div>
              <div>
                <dt>Messages we have not read</dt>
                <dd>{unread.byStaff || "None"}</dd>
              </div>
              <div>
                <dt>Answers guests have not read</dt>
                <dd>{unread.byGuest || "None"}</dd>
              </div>
            </dl>
          </WorkCard>
        </>
      )}
    </div>
  );
}

function Buckets({ title, rows, name }: { title: string; rows: MetricBucket[]; name: (key: string) => string }) {
  return (
    <WorkCard title={title}>
      <ul className="money-lines">
        {rows.map((b) => (
          <li key={b.key}>
            <div>
              <b>{name(b.label)}</b>
              <small>{b.medianResolveSec === null ? "none done yet" : `done in ${tookSaid(b.medianResolveSec).toLowerCase()}`}</small>
            </div>
            <span>
              {b.total}
              <small>{b.open ? `${b.open} open` : "all closed"}</small>
            </span>
          </li>
        ))}
      </ul>
    </WorkCard>
  );
}
