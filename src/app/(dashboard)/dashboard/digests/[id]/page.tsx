import { notFound, redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { markDigestAsReadAction } from "@/features/digests/actions";
import { requireDb, rowsOf } from "@/lib/db/client";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getDigestByIdForCurrentUser } from "@/features/digests/queries";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Letter about the day" };
export const dynamic = "force-dynamic";

export default async function MgmtDigestDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await getCurrentAppUser();
  if (!me) {
    redirect("/login?next=/dashboard/digests");
  }
  const { id } = await params;
  notFoundUnlessUuid(id);
  const digest = await getDigestByIdForCurrentUser(id, "management");
  if (!digest) notFound();

  // Super_admin gets a deep link to the source run. Resolve the
  // platform_agent_id via agent_runs → relatedRunId, but only if
  // we actually need it (skip the lookup for regular users).
  const ctx = await getCurrentUserContext();
  let platformAgentId: string | null = null;
  if (ctx.isSuperAdmin && digest.relatedRunId) {
    const db = requireDb();
    const r = rowsOf<{ agent_id: string }>(
      await db.execute(sql`
        SELECT agent_id::text AS agent_id FROM agent_runs
         WHERE id = ${digest.relatedRunId}::uuid LIMIT 1
      `),
    )[0];
    platformAgentId = r?.agent_id ?? null;
  }

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/digests", label: "Letters about the day" }}
        title={digest.title}
        lead={stayMoment(digest.createdAt)}
        actions={
          <>
            {platformAgentId && (
              <Link className="btn btn-ghost" href={`/platform/agents/${platformAgentId}?tab=runs#${digest.relatedRunId}`}>
                How it was written
              </Link>
            )}
            {!digest.readAt && (
              <form action={markDigestAsReadAction}>
                <input type="hidden" name="id" value={digest.id} />
                <button type="submit" className="btn btn-primary">
                  I have read it
                </button>
              </form>
            )}
          </>
        }
      />
      <section className="work-card day-letter">
        <MarkdownRenderer body={digest.body} />
      </section>
    </div>
  );
}
