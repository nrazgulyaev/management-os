/** One conversation with the Arconique team. A thread of another company answers "not found". */

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { appUsers } from "@/lib/db/schema/identity";
import { supportThreads, supportMessages } from "@/lib/db/schema/support";
import { showDate, showMoment } from "@/lib/display";
import { PRIORITY_WORDS, THREAD_STATE } from "../words";
import { ReplyForm } from "./reply-form";

export const metadata: Metadata = { title: "Question · Settings" };
export const dynamic = "force-dynamic";

const crumb = { href: "/dashboard/settings/support", label: "Help from Arconique" };

export default async function SupportThreadPage({
  params,
}: {
  params: Promise<{ threadId: string }>;
}) {
  const { threadId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(threadId)) notFound();

  const db = getDb();
  if (!db) {
    return (
      <div className="work">
        <WorkHead crumb={crumb} title="Question" />
        <EmptyState title="Help cannot be opened now" description="The database is not connected yet." />
      </div>
    );
  }

  const organizationId = await requireOrgId();

  const [thread] = await db
    .select()
    .from(supportThreads)
    .where(
      and(
        eq(supportThreads.id, threadId),
        eq(supportThreads.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!thread) notFound();

  const messages = await db
    .select({
      id: supportMessages.id,
      authorSide: supportMessages.authorSide,
      body: supportMessages.body,
      createdAt: supportMessages.createdAt,
      authorName: appUsers.fullName,
    })
    .from(supportMessages)
    .leftJoin(appUsers, eq(appUsers.id, supportMessages.authorUserId))
    .where(eq(supportMessages.threadId, thread.id))
    .orderBy(asc(supportMessages.createdAt));

  const state = THREAD_STATE[thread.status] ?? THREAD_STATE.open!;
  return (
    <div className="work">
      <WorkHead crumb={crumb} title={thread.subject} />
      <div className="case-cols">
        <main>
          <WorkCard title="Conversation" count={messages.length}>
            <ol className="talk">
              {messages.map((m) => {
                const us = m.authorSide === "platform";
                return (
                  <li key={m.id} data-them={us || undefined}>
                    <small>
                      <b>{us ? `Arconique${m.authorName ? `, ${m.authorName}` : ""}` : (m.authorName ?? "Your team")}</b> {showMoment(m.createdAt)}
                    </small>
                    <p>{m.body}</p>
                  </li>
                );
              })}
            </ol>
            {thread.status === "closed" ? (
              <p className="case-none">
                This conversation is finished. <Link href="/dashboard/settings/support">Ask a new question</Link>
              </p>
            ) : (
              <ReplyForm threadId={thread.id} />
            )}
          </WorkCard>
        </main>
        <aside className="case-rail">
          <WorkCard title="Now">
            <dl className="case-facts">
              <div>
                <dt>State</dt>
                <dd>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                </dd>
              </div>
              <div>
                <dt>Urgency</dt>
                <dd>{PRIORITY_WORDS[thread.priority] ?? thread.priority}</dd>
              </div>
              <div>
                <dt>{thread.closedAt ? "Asked and finished" : "Asked"}</dt>
                <dd>
                  {showDate(thread.createdAt)}
                  {thread.closedAt ? ` to ${showDate(thread.closedAt)}` : ""}
                </dd>
              </div>
            </dl>
          </WorkCard>
        </aside>
      </div>
    </div>
  );
}
