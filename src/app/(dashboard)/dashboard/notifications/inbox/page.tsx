import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkEmpty, WorkLinks } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { InboxButtons } from "@/components/notifications/message-buttons";
import { NoteHead } from "@/components/notifications/note-head";
import { countUnreadForCurrentUser, listInAppNotificationsForCurrentUser } from "@/features/notifications/services";

export const metadata = { title: "Messages for you" };
export const dynamic = "force-dynamic";

const SHOW = { "": "All", unread: "New", archived: "Put away" } as const;
type Show = keyof typeof SHOW;

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const asked = (await searchParams).status ?? "";
  const show: Show = asked in SHOW ? (asked as Show) : "";
  const [rows, unread] = await Promise.all([listInAppNotificationsForCurrentUser({ status: show || undefined, limit: 200 }), countUnreadForCurrentUser()]);
  const list = show === "" ? rows.filter((r) => r.status !== "archived") : rows;

  return (
    <div className="work">
      <NoteHead on="/dashboard/notifications/inbox" title="Messages for you" lead={unread ? `${unread} ${unread === 1 ? "is" : "are"} new.` : "You have read everything."} />
      <DbStatusNotice />
      {rows.length === 0 && !show ? (
        <WorkEmpty photo="villa-pool" title="Nothing for you yet">
          The system writes here when something needs you: a guest asks for a person, a villa may be late, stock runs out.
        </WorkEmpty>
      ) : (
        <WorkCard
          title={show === "archived" ? "Put away" : "Messages"}
          count={list.length || undefined}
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
          {list.length === 0 ? (
            <p className="case-none">Nothing here.</p>
          ) : (
            <ul className="notes-in">
              {list.map((r) => (
                <li key={r.id} data-new={r.status === "unread" || undefined} data-hot={r.priority === "urgent" || r.priority === "high" || undefined}>
                  <div>
                    <b>
                      {r.title}
                      {r.status === "unread" && <span className="sr-only"> (new)</span>}
                    </b>
                    <p>{r.body}</p>
                  </div>
                  <time dateTime={r.createdAt}>{moment(r.createdAt)}</time>
                  <div className="acts">
                    <InboxButtons id={r.id} status={r.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      )}
      <WorkLinks label="Next to it" links={[{ href: "/dashboard/digests", label: "Letters about each day" }]} />
    </div>
  );
}
