import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { CHATS, ChatHead, GuestCell, photosOf } from "@/components/guest-ai/chat-parts";
import { ANSWERS, askSaid, askState } from "@/components/guest-ai/words";
import { getConciergeKpis, listConciergeHandoffsForCabinet, listConciergeSessionsForCabinet, listSafetyEventsForCabinet } from "@/features/guest-ai-concierge/concierge-cabinet-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { stayMoment } from "@/lib/stay-dates";
import { ConciergeWorkspace } from "./_concierge-workspace";

export const metadata = { title: "Concierge" };
export const dynamic = "force-dynamic";

export default async function ConciergePage() {
  const [kpis, sessions, asks, unanswered] = await Promise.all([
    safeQuery("concierge.kpis", getConciergeKpis(), { activeSessions: 0, messagesToday: 0, handoffsOpen: 0, refusalsToday: 0 }),
    safeQuery("concierge.sessions", listConciergeSessionsForCabinet(12), []),
    safeQuery("concierge.handoffs", listConciergeHandoffsForCabinet(5), []),
    safeQuery("concierge.safety", listSafetyEventsForCabinet(5), []),
  ]);
  const photos = await photosOf([...sessions, ...asks]);

  return (
    <div className="work">
      <ChatHead on={CHATS} title="Concierge" lead="The assistant answers guests in their language and calls you when a person is needed." />
      {sessions.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No guest has written yet">
          A conversation starts when a guest writes on the stay page. You read it here and can answer yourself at any moment.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Asked for us", value: String(kpis.handoffsOpen), sub: kpis.handoffsOpen ? "still open" : "nobody waits" }}
            rest={[
              { label: "Chats going on", value: String(kpis.activeSessions) },
              { label: "Messages today", value: String(kpis.messagesToday) },
              { label: "Did not answer today", value: String(kpis.refusalsToday), sub: "door codes, private details and the like" },
            ]}
          />
          <ConciergeWorkspace sessions={sessions} photos={photos} />
          {asks.length > 0 && (
            <WorkCard title="Asked for us" count={kpis.handoffsOpen} aside={<Link href="/dashboard/guest-ai/handoffs">All requests</Link>}>
              <ul className="stays alarms offers">
                {asks.map((h) => {
                  const state = askState(h);
                  return (
                    <li key={h.id}>
                      <GuestCell row={h} href={`/dashboard/guest-ai/handoffs/${h.id}`} photos={photos} />
                      <div className="said">
                        <span>{h.summary}</span>
                        <small>{askSaid(h.handoffType)}</small>
                      </div>
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                      <span className="acts at">{stayMoment(h.createdAt)}</span>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
          {unanswered.length > 0 && (
            <WorkCard title="The assistant held back" note="In the last 24 hours">
              <ul className="money-lines">
                {unanswered.map((e) => (
                  <li key={e.id}>
                    <div>
                      <b>
                        <Link href={`/dashboard/guest-ai/sessions/${e.sessionId}`}>{ANSWERS[e.eventLabel] ?? "Look at this answer"}</Link>
                      </b>
                      <small>{e.note}</small>
                    </div>
                    <span>
                      {e.villaCode}
                      <small>{stayMoment(e.occurredAt)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
