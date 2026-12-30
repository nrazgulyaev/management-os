import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CHATS } from "@/components/guest-ai/chat-parts";
import { ArchiveSessionButton } from "@/components/guest-ai/handoff-actions-buttons";
import { ANSWERS, askSaid, askState } from "@/components/guest-ai/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listHandoffsForSession } from "@/features/guest-ai-concierge/handoff-services";
import { getAdminSessionDetail } from "@/features/guest-ai-concierge/services";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Guest chat" };
export const dynamic = "force-dynamic";

export default async function SessionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [detail, asks, ctx] = await Promise.all([getAdminSessionDetail(id), listHandoffsForSession(id), getCurrentUserContext()]);
  if (!detail.session) notFound();
  const { session, messages, runs } = detail;
  const live = session.status === "active";
  const name = session.guestName ?? "Guest without a name";
  const failed = runs.filter((r) => r.status === "failed").length;
  const used = messages.reduce((n, m) => n + (m.inputTokens ?? 0) + (m.outputTokens ?? 0), 0);

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href={CHATS}>Concierge</Link>
        <Link href="/dashboard/guest-ai/sessions">All chats</Link>
        <span>{name}</span>
      </nav>
      <section className="case">
        <div className="body">
          <div className="top">
            <div>
              <h1>{name}</h1>
              <p>
                <StateDot tone={live ? "ok" : "quiet"}>{live ? "Going on" : "In the archive"}</StateDot>
              </p>
            </div>
            <div className="sum">
              <b>
                {session.messageCount} {session.messageCount === 1 ? "message" : "messages"}
              </b>
              <span>{session.lastMessageAt ? `last ${stayMoment(session.lastMessageAt)}` : "nothing written yet"}</span>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>Villa</dt>
              <dd>{session.villaCode ?? "Not known"}</dd>
            </div>
            <div>
              <dt>Booking</dt>
              <dd>{session.bookingId ? <Link href={`/dashboard/bookings/${session.bookingId}`}>{session.bookingCode ?? "Open"}</Link> : "Not known"}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd>{stayMoment(session.startedAt)}</dd>
            </div>
            <div>
              <dt>Did not answer</dt>
              <dd>{messages.filter((m) => m.safetyStatus === "refused").length || "Answered everything"}</dd>
            </div>
          </dl>
          {live && hasPermission(ctx, "guest_ai.manage") && (
            <div className="acts">
              <ArchiveSessionButton id={session.id} />
            </div>
          )}
        </div>
      </section>

      <div className="chat-page">
        <WorkCard title="Conversation">
          {messages.length === 0 ? (
            <p className="case-none">Nothing written yet.</p>
          ) : (
            <ol className="talk">
              {messages.map((m) =>
                m.role === "system" ? (
                  <li key={m.id} data-note>
                    {m.content}
                  </li>
                ) : (
                  <li key={m.id} data-them={m.role === "user" || undefined}>
                    <small>
                      <b>{m.role === "user" ? name : m.model === "staff" ? "Our team" : "Assistant"}</b> {stayMoment(m.createdAt)}
                    </small>
                    <p>{m.content}</p>
                    {ANSWERS[m.safetyStatus] && <small className="after">{ANSWERS[m.safetyStatus]}</small>}
                  </li>
                ),
              )}
            </ol>
          )}
        </WorkCard>
        <div className="chat-side">
          <WorkCard title="Asked for us" count={asks.length || undefined}>
            {asks.length === 0 ? (
              <p className="case-none">The assistant managed by itself.</p>
            ) : (
              <ul className="chat-asks">
                {asks.map((h) => {
                  const state = askState(h);
                  return (
                    <li key={h.id}>
                      <Link href={`/dashboard/guest-ai/handoffs/${h.id}`}>{h.guestSummary}</Link>
                      <small>
                        {askSaid(h.handoffType)}, {stayMoment(h.createdAt)}
                      </small>
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkCard>
          {runs.length > 0 && (
            <WorkCard title="The assistant's work">
              <dl className="case-facts chat-facts">
                <div>
                  <dt>Answers written</dt>
                  <dd>{runs.length}</dd>
                </div>
                <div>
                  <dt>Did not come</dt>
                  <dd>{failed || "None"}</dd>
                </div>
                <div>
                  <dt>Tokens used</dt>
                  <dd>{used.toLocaleString("en-US")}</dd>
                </div>
              </dl>
            </WorkCard>
          )}
        </div>
      </div>
    </div>
  );
}
