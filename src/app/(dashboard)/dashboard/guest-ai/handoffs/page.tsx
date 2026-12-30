import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ChatHead, Filter, GuestCell, photosOf } from "@/components/guest-ai/chat-parts";
import { askSaid, askState, isOpen } from "@/components/guest-ai/words";
import { countHandoffsByStatus, listHandoffs } from "@/features/guest-ai-concierge/handoff-services";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Guests who asked for us" };
export const dynamic = "force-dynamic";

const SHOW = [
  { key: "", label: "Open" },
  { key: "urgent", label: "Urgent" },
  { key: "done", label: "Done" },
  { key: "all", label: "Everything" },
];

export default async function HandoffsListPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const asked = (await searchParams).show ?? "";
  const show = SHOW.find((s) => s.key === asked) ?? SHOW[0];
  const [counts, all] = await Promise.all([countHandoffsByStatus(), listHandoffs({ limit: 200 })]);
  const rows = all.filter((h) => (show.key === "all" ? true : show.key === "done" ? !isOpen(h.status) : isOpen(h.status) && (show.key !== "urgent" || h.priority === "urgent")));
  const photos = await photosOf(rows);
  const waiting = counts.created + counts.linked;

  return (
    <div className="work">
      <ChatHead on="/dashboard/guest-ai/handoffs" title="Asked for us" lead="The assistant passes a guest to your team when a person is needed. Answer here, the guest reads it on the stay page." />
      {all.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No guest has asked for us yet">
          When a guest asks for a person or reports a problem in the chat, the request appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Wait for our answer", value: String(waiting), sub: waiting ? "take them one by one" : "everybody has an answer" }}
            rest={[
              { label: "Urgent", value: String(counts.urgent), sub: counts.urgent ? "still open" : "nothing burns", tone: counts.urgent ? "danger" : undefined },
              { label: "We are on it", value: String(counts.acknowledged), sub: "the guest knows" },
              { label: "Done", value: String(counts.resolved), sub: "in all time" },
            ]}
          />
          <WorkCard title={show.key ? show.label : "Open requests"} count={rows.length} aside={<Filter options={SHOW} now={show.key} label="Which requests" />}>
            {rows.length === 0 ? (
              <p className="case-none">{show.key === "" || show.key === "urgent" ? "Nobody waits for an answer." : "Nothing here yet."}</p>
            ) : (
              <ul className="stays alarms offers">
                {rows.map((h) => {
                  const state = askState(h);
                  return (
                    <li key={h.id}>
                      <GuestCell row={h} href={`/dashboard/guest-ai/handoffs/${h.id}`} photos={photos} />
                      <div className="said">
                        <span>{h.guestSummary}</span>
                        <small>{askSaid(h.handoffType)}</small>
                      </div>
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                      <span className="acts at">{stayMoment(h.createdAt)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
