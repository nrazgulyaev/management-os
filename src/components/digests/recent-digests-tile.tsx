import Link from "next/link";
import { listRecentDigestsForTile } from "@/features/digests/queries";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * DAILY-DIGEST-SPRINT-1 P4.4 — "Recent digests" tile for both OS
 * dashboards. Server component; renders the user's last 3 digests
 * + "View all" link to the per-OS digest list.
 */
export async function RecentDigestsTile({
  basePath,
}: {
  basePath: string;
}) {
  const digests = await listRecentDigestsForTile(3);

  return (
    <section className="soft-card">
      <div className="soft-head">
        <div>
          <h2>Recent digests</h2>
          <p>A short summary every morning</p>
        </div>
        <Link href={basePath}>View all</Link>
      </div>
      {digests.length === 0 ? (
        <p className="soft-none">Your first digest will appear here tomorrow morning.</p>
      ) : (
        <ul className="soft-list">
          {digests.map((d) => {
            const at = new Date(d.createdAt);
            return (
              <li key={d.id}>
                <Link href={`${basePath}/${d.id}`}>
                  <span className="tile date" data-tone={d.readAt ? undefined : "new"} aria-hidden>
                    <b>{at.toLocaleDateString("en-GB", { day: "numeric", timeZone: APP_TIME_ZONE })}</b>
                    <i>{at.toLocaleDateString("en-GB", { month: "short", timeZone: APP_TIME_ZONE })}</i>
                  </span>
                  <span className="t">
                    <b>{d.title}</b>
                    <small>{d.readAt ? "Read" : "New"}</small>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
