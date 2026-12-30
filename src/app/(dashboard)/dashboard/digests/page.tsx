import Link from "next/link";
import { redirect } from "next/navigation";
import { digestExcerpt } from "@/components/digests/digest-excerpt";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { countDigestsForCurrentUser, listDigestsForCurrentUser } from "@/features/digests/queries";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Letters about the day" };
export const dynamic = "force-dynamic";

/** Management OS letters only: Development OS has its own page. */
export default async function MgmtDigestsListPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const me = await getCurrentAppUser();
  if (!me) redirect("/login?next=/dashboard/digests");
  const unreadOnly = (await searchParams).filter === "unread";
  const [digests, total, unread] = await Promise.all([
    listDigestsForCurrentUser({ product: "management", limit: 50, unreadOnly }),
    countDigestsForCurrentUser({ product: "management" }),
    countDigestsForCurrentUser({ product: "management", unreadOnly: true }),
  ]);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/ai", label: "Assistants" }} title="Letters about the day" lead="Every morning the assistant writes what happened the day before." />
      {total === 0 ? (
        <WorkEmpty photo="bali-coast" title="No letters yet">
          The first one comes tomorrow morning, if the assistant is switched on.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Not read", value: unread, sub: unread ? "the newest is on top" : "you have read them all" }}
            rest={[
              { label: "All letters", value: total },
              ...(digests[0] ? [{ label: "The last one", value: stayMoment(digests[0].createdAt) }] : []),
            ]}
          />
          <nav className="work-seg site-seg" aria-label="Which letters">
            <Link href="/dashboard/digests" aria-current={unreadOnly ? undefined : "page"}>
              All
            </Link>
            <Link href="/dashboard/digests?filter=unread" aria-current={unreadOnly ? "page" : undefined}>
              Not read
            </Link>
          </nav>
          <WorkCard title={unreadOnly ? "Not read" : "All letters"} count={digests.length}>
            {digests.length === 0 ? (
              <p className="case-none">You have read them all.</p>
            ) : (
              <ul className="notes-in day-letters">
                {digests.map((d) => (
                  <li key={d.id} data-new={d.readAt ? undefined : ""} data-hot={d.type === "alert" ? "" : undefined}>
                    <div>
                      <b>
                        <Link href={`/dashboard/digests/${d.id}`}>{d.title}</Link>
                      </b>
                      <p>{digestExcerpt(d.bodyPreview)}</p>
                    </div>
                    <time dateTime={d.createdAt}>{stayMoment(d.createdAt)}</time>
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
