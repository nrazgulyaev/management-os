import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { autoRepliesOn } from "@/features/guest-replies/auto-reply";
import { TOPIC_LABEL, TOPICS } from "@/features/guest-replies/topics-pure";
import { automaticAnswerVillas, autoReplyJournal, missingFact, teamLanguage } from "@/features/inbox/guest-queries";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { readsStayTimes } from "@/features/stay-times/store";
import { aiReady } from "@/features/inbox/translate";
import { MasterSwitch, StayTimesSwitch, TeamLanguage, TopicSwitch } from "./_switches";

export const metadata = { title: "Automatic answers" };
export const dynamic = "force-dynamic";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function VillaTopics({ villas }: { villas: Awaited<ReturnType<typeof automaticAnswerVillas>> }) {
  return (
    <ul className="m-0 p-0 list-none flex flex-col gap-4">
      {villas.map((v) => (
        <li key={v.villaId} className="border-t border-line-soft pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{v.name}</strong>
            {!v.messagesOn && (
              <span className="text-xs text-ink-3">
                Platform messages are off, so nothing is answered. <Link href={`/dashboard/channels/connect/${v.villaId}`} className="underline">Channel screen</Link>
              </span>
            )}
          </div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {TOPICS.map((t) => (
              <div key={t} className="min-w-0">
                <TopicSwitch villaId={v.villaId} villaName={v.name} topic={t} label={TOPIC_LABEL[t]} on={v.topics[t].on} />
                <div className="text-xs break-words">
                  {v.topics[t].fact ? <span className="text-ink-2">{v.topics[t].fact}</span> : <span className="text-ink-3">Missing: {missingFact(t)}</span>}
                </div>
              </div>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function AutomaticAnswersPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "channels.write") || (ctx.mode !== "demo" && !ctx.isInternal)) {
    return <Forbidden title="Automatic answers are restricted" reason="Ask a director or operations manager to set them up." homeHref="/dashboard/inbox" homeLabel="Back to the inbox" />;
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
  const failed = (what: string) => <p role="alert" className="m-0 text-sm text-danger">{what} could not be read. Reload the page to try again.</p>;

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/inbox">Inbox</Link> / <span>Automatic answers</span>
          </div>
          <h1>Automatic answers</h1>
        </div>
      </div>

      <div className="flex flex-col gap-4">
      <Card padding="default">
        {on === null ? failed("The switch") : <MasterSwitch on={on} />}
        <p className="mt-2 mb-0 text-sm text-ink-2">
          When on, a guest on a booking platform who asks only about a topic you allowed for that villa gets a fixed sentence built from the stored fact, at once. No AI writes it.
          Anything else waits for a person: complaints, money, changes, door codes, or a second question about the same thing.
        </p>
        <TeamLanguage value={language} />
      </Card>

      <Card padding="default">
        <h2 className="mt-0">Arrival and departure times</h2>
        {readTimes === null ? failed("The switch") : <StayTimesSwitch on={readTimes} />}
        <p className="mt-2 mb-0 text-sm text-ink-2">
          When on, the AI reads new guest messages and puts the hour a guest names next to the booking, with the guest&apos;s own words. It writes to nobody.
          {!aiReady() && " The AI helper is not set up yet, so nothing is read."}
        </p>
        <p className="mt-2 mb-0 text-sm text-ink-2">
          To have guests asked automatically, switch on “Ask for the arrival time” and “Ask for the departure time and a car” in{" "}
          <Link href="/dashboard/guest-journey/rules" className="underline">Automations</Link>. Their answers are read either way, and a car becomes a request for your concierge.
        </p>
      </Card>

      <Card padding="default">
        <h2 className="mt-0">What may be answered, per villa</h2>
        {villas === null ? (
          failed("The villas")
        ) : villas.length === 0 ? (
          <p className="m-0 text-sm text-ink-3">No villas yet. Add a villa first.</p>
        ) : (
          <>
            {ready.length === 0 && <p className="m-0 text-sm text-ink-3">No villa has platform messages on yet. Switch them on from a villa&apos;s channel screen.</p>}
            <VillaTopics villas={ready} />
            {waiting.length > 0 && (
              <details className="mt-4 border-t border-line-soft pt-3" open={ready.length === 0 && waiting.length <= 10}>
                <summary className="cursor-pointer text-sm min-h-11 flex items-center">Villas without platform messages ({waiting.length})</summary>
                <VillaTopics villas={waiting} />
              </details>
            )}
          </>
        )}
      </Card>

      <Card padding="default">
        <h2 className="mt-0">Journal</h2>
        {journal === null ? (
          failed("The journal")
        ) : journal.length === 0 ? (
          <p className="m-0 text-sm text-ink-3">Nothing yet. Each guest message that is looked at appears here with what was decided and why.</p>
        ) : (
          <ul className="m-0 p-0 list-none">
            {journal.map((d) => (
              <li key={d.id} className="border-t border-line-soft py-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  <HandoffBadge tone={d.decision === "answered" ? "ok" : "soft"}>{d.decision === "answered" ? "Answered" : "Left to a person"}</HandoffBadge>
                  <span className="num">{when(d.at)}</span>
                  {d.villa && <span>{d.villa}</span>}
                  <Link href={`/dashboard/inbox?status=all&c=thread:${d.threadId}`} className="underline inline-flex items-center max-lg:min-h-11">
                    {d.guest ?? "Open conversation"}
                  </Link>
                </div>
                <div className="text-sm break-words">{d.reason}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      </div>
    </>
  );
}
