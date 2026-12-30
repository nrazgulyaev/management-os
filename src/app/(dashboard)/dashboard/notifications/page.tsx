import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { MessageButtons, QueueButtons } from "@/components/notifications/message-buttons";
import { NoteHead } from "@/components/notifications/note-head";
import { CHANNEL, MESSAGE_STATE, TO, about } from "@/components/notifications/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listNotificationsWithAttempts } from "@/features/notifications/services";
import { isNotificationsDryRun, isResendConfigured, isTwilioConfigured } from "@/lib/env";

export const metadata = { title: "Sent by the system" };
export const dynamic = "force-dynamic";

const LIMIT = 200;
const SHOW = { "": "All", queued: "Wait", failed: "Not sent", sent: "Sent" } as const;
type Show = keyof typeof SHOW;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const asked = (await searchParams).status ?? "";
  const show: Show = asked in SHOW ? (asked as Show) : "";
  const [all, ctx] = await Promise.all([listNotificationsWithAttempts({ limit: LIMIT }), getCurrentUserContext()]);
  const rows = show ? await listNotificationsWithAttempts({ status: show, limit: LIMIT }) : all;
  const canManage = hasPermission(ctx, "notifications.manage");
  const canWrite = hasPermission(ctx, "notifications.write");
  const count = (s: string) => all.filter((r) => r.status === s).length;
  const [sent, waits, failed] = [count("sent"), count("queued"), count("failed")];
  const test = isNotificationsDryRun();
  const off = [!isResendConfigured() && "Email", !isTwilioConfigured() && "SMS and WhatsApp"].filter(Boolean).join(", ");

  return (
    <div className="work">
      <NoteHead on="/dashboard/notifications" title="Sent by the system" lead="Every message to guests, owners and the team. Nothing goes out twice." actions={canManage && <QueueButtons waiting={waits > 0} />} />
      <DbStatusNotice />
      <FigureStrip
        lead={{ label: "Sent", value: sent, share: all.length ? sent / all.length : 0, sub: all.length === LIMIT ? `of the last ${LIMIT}` : `of ${all.length}` }}
        rest={[
          { label: "Wait to go out", value: waits, tone: waits ? "warn" : undefined },
          { label: "Not sent", value: failed, sub: failed ? "try them again" : "none", tone: failed ? "danger" : undefined },
          { label: test ? "Only a test" : "Not connected", value: test ? "On" : off || "Nothing", sub: test ? "nobody gets anything" : off ? "these messages stay here" : "all ways of writing work", tone: test || off ? "warn" : undefined },
        ]}
      />
      {all.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No messages yet">
          The first one appears when a guest books, an owner gets a statement, or a cleaner gets a villa.
        </WorkEmpty>
      ) : (
        <WorkCard
          title="Messages"
          count={rows.length < LIMIT ? rows.length : undefined}
          aside={
            <nav className="work-seg" aria-label="Which messages">
              {(Object.keys(SHOW) as Show[]).map((k) => (
                <Link key={k} href={k ? `?status=${k}` : "?"} scroll={false} aria-current={k === show ? "page" : undefined}>
                  {SHOW[k]}
                </Link>
              ))}
            </nav>
          }
        >
          {rows.length === 0 ? (
            <p className="case-none">Nothing here.</p>
          ) : (
            <ul className="stays launch letters-out">
              {rows.map((r) => {
                const state = MESSAGE_STATE[r.status] ?? MESSAGE_STATE.queued!;
                return (
                  <li key={r.id}>
                    <div className="who">
                      <b>{TO[r.recipientType] ?? "To someone"}</b>
                      <small>{[CHANNEL[r.channel] ?? r.channel, moment(r.sentAt ?? r.createdAt)].join(", ")}</small>
                    </div>
                    <div className="said">
                      {r.title || about(r.templateKey)}
                      <small className="one-line">{r.body}</small>
                      {r.status === "failed" && r.errorMessage && <small className="text-danger">{r.errorMessage}</small>}
                    </div>
                    <StateDot tone={state.tone}>{state.label}</StateDot>
                    <div className="acts">
                      <MessageButtons id={r.id} status={r.status} canManage={canManage} canWrite={canWrite} />
                      {(r.status === "failed" || r.status === "queued") && r.deliveryAttempts > 0 && (
                        <small className="tries">
                          {`Tried ${r.deliveryAttempts} ${r.deliveryAttempts === 1 ? "time" : "times"}${r.nextAttemptAt ? `, again ${moment(r.nextAttemptAt)}` : ""}`}
                        </small>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
