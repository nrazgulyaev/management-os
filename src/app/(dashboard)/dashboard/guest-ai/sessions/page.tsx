import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ChatHead, Filter, GuestCell, photosOf } from "@/components/guest-ai/chat-parts";
import { countSessionsByStatus, listAdminSessions } from "@/features/guest-ai-concierge/services";
import { isAiConfigured, isAiDryRun } from "@/lib/env";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "All guest chats" };
export const dynamic = "force-dynamic";

const SHOW = [
  { key: "", label: "Everything" },
  { key: "active", label: "Going on" },
  { key: "archived", label: "Archive" },
];

export default async function SessionsPage({ searchParams }: { searchParams: Promise<{ show?: string; status?: string }> }) {
  const sp = await searchParams;
  const show = SHOW.find((s) => s.key === (sp.show ?? sp.status ?? "")) ?? SHOW[0];
  const [counts, rows] = await Promise.all([countSessionsByStatus(), listAdminSessions({ status: (show.key || undefined) as "active" | "archived" | undefined, limit: 200 })]);
  const photos = await photosOf(rows);
  const live = isAiConfigured() && !isAiDryRun();

  return (
    <div className="work">
      <ChatHead on="/dashboard/guest-ai/sessions" title="All chats" lead="Every conversation of a guest with the assistant, word for word." />
      {counts.active + counts.archived === 0 ? (
        <WorkEmpty photo="villa-pool" title="No chats yet">
          A chat starts when a guest writes on the stay page.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Going on now", value: String(counts.active), sub: "the guest can write any minute" }}
            rest={[
              { label: "Archive", value: String(counts.archived), sub: "finished chats" },
              { label: "Did not answer", value: String(counts.refused), sub: "door codes, private details and the like" },
              { label: "Who answers", value: live ? "Assistant" : "Villa guide", sub: live ? "it writes the answers itself" : "ready answers, the assistant is off" },
            ]}
          />
          <WorkCard title={show.key ? show.label : "Chats"} count={rows.length} aside={<Filter options={SHOW} now={show.key} label="Which chats" />}>
            {rows.length === 0 ? (
              <p className="case-none">Nothing here yet.</p>
            ) : (
              <ul className="stays alarms offers">
                {rows.map((s) => (
                  <li key={s.id}>
                    <GuestCell row={s} href={`/dashboard/guest-ai/sessions/${s.id}`} photos={photos} />
                    <div className="said">
                      <span className="one-line">{s.lastText ?? "Nothing written yet"}</span>
                      <small>
                        {s.messageCount} {s.messageCount === 1 ? "message" : "messages"}
                      </small>
                    </div>
                    <StateDot tone={s.status === "active" ? "ok" : "quiet"}>{s.status === "active" ? "Going on" : "In the archive"}</StateDot>
                    <span className="acts at">{stayMoment(s.lastMessageAt ?? s.startedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
