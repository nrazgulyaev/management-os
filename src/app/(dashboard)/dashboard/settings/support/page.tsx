/** Conversations of the company with the Arconique team. The other side of /platform/support. */

import type { Metadata } from "next";
import Link from "next/link";
import { count, desc, eq, inArray } from "drizzle-orm";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { supportThreads, supportMessages } from "@/lib/db/schema/support";
import { baliDate } from "@/lib/stay-dates";
import { DateTile } from "@/components/dashboard/work-page";
import { NewThreadForm } from "./new-thread-form";
import { PRIORITY_WORDS, THREAD_STATE } from "./words";

export const metadata: Metadata = { title: "Help from Arconique · Settings" };
export const dynamic = "force-dynamic";

const head = <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Help from Arconique" lead="Write to the people who build this system. The answer comes to this page." />;

export default async function SupportSettingsPage() {
  const db = getDb();
  if (!db) {
    return (
      <div className="work">
        {head}
        <EmptyState title="Help cannot be opened now" description="The database is not connected yet." />
      </div>
    );
  }
  const organizationId = await requireOrgId();
  const threads = await db.select().from(supportThreads).where(eq(supportThreads.organizationId, organizationId)).orderBy(desc(supportThreads.updatedAt));
  const sizes = new Map<string, number>();
  if (threads.length > 0) {
    const rows = await db
      .select({ threadId: supportMessages.threadId, n: count() })
      .from(supportMessages)
      .where(inArray(supportMessages.threadId, threads.map((t) => t.id)))
      .groupBy(supportMessages.threadId);
    for (const c of rows) sizes.set(c.threadId, Number(c.n));
  }
  // An answer that waits for you comes first, finished conversations last.
  const order = { pending: 0, open: 1, closed: 2 } as Record<string, number>;
  const list = [...threads].sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1));
  const answered = threads.filter((t) => t.status === "pending").length;

  return (
    <div className="work">
      {head}
      <div className="stock-cols cols-top">
        <WorkCard title="Your questions" count={threads.length || undefined} note={answered > 0 ? `${answered} ${answered === 1 ? "answer waits" : "answers wait"} for you` : undefined}>
          {threads.length === 0 ? (
            <p className="case-none">You have not written yet. Say what happened, since when, and what you were doing.</p>
          ) : (
            <ul className="stays talks">
              {list.map((t) => {
                const state = THREAD_STATE[t.status] ?? THREAD_STATE.open!;
                const n = sizes.get(t.id) ?? 0;
                return (
                  <li key={t.id} data-past={t.status === "closed" ? true : undefined}>
                    <DateTile iso={baliDate(t.updatedAt)} />
                    <div className="who">
                      <Link href={`/dashboard/settings/support/${t.id}`}>{t.subject}</Link>
                      <small>
                        {n} {n === 1 ? "message" : "messages"}
                        {t.priority !== "normal" && t.status !== "closed" ? `, ${PRIORITY_WORDS[t.priority]?.toLowerCase() ?? t.priority}` : ""}
                      </small>
                    </div>
                    <StateDot tone={state.tone}>{state.label}</StateDot>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
        <WorkCard title="Ask a question">
          <NewThreadForm />
        </WorkCard>
      </div>
    </div>
  );
}
