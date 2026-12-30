import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { autoRepliesOn } from "@/features/guest-replies/auto-reply";
import { TOPICS } from "@/features/guest-replies/topics-pure";
import { automaticAnswerVillas, autoReplyJournal, missingFact, teamLanguage } from "@/features/inbox/guest-queries";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { stayMoment } from "@/lib/stay-dates";
import { readsStayTimes } from "@/features/stay-times/store";
import { aiReady } from "@/features/inbox/translate";
import { MasterSwitch, StayTimesSwitch, TeamLanguage, TopicSwitch } from "./_switches";

export const metadata = { title: "Answers by themselves" };
export const dynamic = "force-dynamic";

const SHORT: Record<(typeof TOPICS)[number], string> = { wifi: "Wi-Fi", address: "Address", times: "Arrival and departure hours", parking: "Parking" };

function Villas({ villas }: { villas: Awaited<ReturnType<typeof automaticAnswerVillas>> }) {
  return (
    <ul className="stays topics">
      {villas.map((v) => (
        <li key={v.villaId}>
          <div className="who">
            <b>{v.name}</b>
            {!v.messagesOn && <Link href={`/dashboard/channels/connect/${v.villaId}`}>Turn on its letters first</Link>}
          </div>
          {TOPICS.map((t) => (
            <TopicSwitch key={t} villaId={v.villaId} villaName={v.name} topic={t} label={SHORT[t]} on={v.topics[t].on} fact={v.topics[t].fact} missing={missingFact(t)} />
          ))}
        </li>
      ))}
    </ul>
  );
}

export default async function AutomaticAnswersPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "channels.write") || (ctx.mode !== "demo" && !ctx.isInternal)) {
    return <Forbidden title="Closed for your role" reason="A director or an operations manager sets this up." homeHref="/dashboard/inbox" homeLabel="Inbox" />;
  }
  const org = await requireOrgId();
  if (!(await safeQuery("inbox.tools", getWorkTools(org), NO_TOOLS)).guestInbox) notFound();
  const [on, language, villas, journal, readTimes] = await Promise.all([
    safeQuery("inbox.auto.switch", autoRepliesOn(org), null),
    safeQuery("inbox.auto.language", teamLanguage(org), "en"),
    safeQuery("inbox.auto.villas", automaticAnswerVillas(org), null, 8000),
    safeQuery("inbox.auto.journal", autoReplyJournal(org), null),
    safeQuery("inbox.auto.stayTimes", readsStayTimes(org), null),
  ]);
  const ready = (villas ?? []).filter((v) => v.messagesOn);
  const waiting = (villas ?? []).filter((v) => !v.messagesOn);
  const failed = (what: string) => (
    <p role="alert" className="case-none text-danger">
      {what} could not be read. Reload the page.
    </p>
  );
  const answered = (journal ?? []).filter((d) => d.decision === "answered").length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inbox", label: "Inbox" }} title="Answers by themselves" lead="Simple questions from the booking platforms get an answer at once. Everything else waits for a person." />
      <FigureStrip
        lead={{ label: "Now", value: on ? "On" : on === null ? "Not known" : "Off", sub: on ? "guests get the answer at once" : "your team answers everything" }}
        rest={[
          { label: "Villas that can answer", value: villas === null ? "Not known" : `${ready.filter((v) => TOPICS.some((t) => v.topics[t].on && v.topics[t].fact)).length} of ${villas.length}` },
          { label: "Answered", value: answered, sub: `of the last ${journal?.length ?? 0} letters` },
          { label: "Left to a person", value: (journal?.length ?? 0) - answered },
        ]}
      />
      <WorkCard title="Answer simple questions">
        {on === null ? (
          failed("The switch")
        ) : (
          <div className="ask">
            <p className="case-text">
              A guest who asks only about the Wi-Fi, the address, the hours or the parking gets a ready sentence from our records. No assistant writes it. Complaints, money, changes, door codes and a second question about the same thing always wait for a
              person.
            </p>
            <MasterSwitch on={on} />
          </div>
        )}
      </WorkCard>
      <WorkCard title="Read the hours of arrival and departure">
        {readTimes === null ? (
          failed("The switch")
        ) : (
          <div className="ask">
            <p className="case-text">
              The assistant finds the hour that a guest names and puts it next to the booking, with the words of the guest. It writes to nobody.
              {!aiReady() && " The assistant is not connected yet, so nothing is read."} To ask guests about it, turn on both questions in <Link href="/dashboard/guest-journey/rules">the steps for guests</Link>.
            </p>
            <StayTimesSwitch on={readTimes} />
          </div>
        )}
      </WorkCard>
      <WorkCard title="Language of your team">
        <div className="ask">
          <p className="case-text">Letters from guests are translated into it.</p>
          <TeamLanguage value={language} />
        </div>
      </WorkCard>
      <WorkCard title="What each villa may answer" count={villas?.length || undefined}>
        {villas === null ? (
          failed("The villas")
        ) : villas.length === 0 ? (
          <p className="case-none">No villas yet. Add a villa first.</p>
        ) : (
          <>
            {ready.length > 0 ? <Villas villas={ready} /> : <p className="case-none">No villa takes letters from the platforms yet. Turn them on where the villa is connected.</p>}
            {waiting.length > 0 && (
              <details className="chat-tech" open={ready.length === 0 && waiting.length <= 10}>
                <summary>{`Villas without letters from the platforms, ${waiting.length}`}</summary>
                <Villas villas={waiting} />
              </details>
            )}
          </>
        )}
      </WorkCard>
      <WorkCard title="What was decided" count={journal?.length || undefined}>
        {journal === null ? (
          failed("The list")
        ) : journal.length === 0 ? (
          <p className="case-none">Nothing yet. Each letter we look at appears here, with what was decided and why.</p>
        ) : (
          <ul className="stays runs">
            {journal.map((d) => (
              <li key={d.id}>
                <div className="who">
                  <Link href={`/dashboard/inbox?status=all&c=thread:${d.threadId}`}>{d.guest ?? "Open the letter"}</Link>
                  <small>{d.villa}</small>
                </div>
                <div className="said">{d.reason}</div>
                <StateDot tone={d.decision === "answered" ? "ok" : "quiet"}>{d.decision === "answered" ? "Answered" : "Left to a person"}</StateDot>
                <span className="at">{stayMoment(d.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
