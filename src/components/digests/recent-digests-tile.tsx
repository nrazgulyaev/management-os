import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { listRecentDigestsForTile, type DigestProduct } from "@/features/digests/queries";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { digestExcerpt } from "./digest-excerpt";

const day = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...options, timeZone: APP_TIME_ZONE });

function whenLabel(at: Date): string {
  const key = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: APP_TIME_ZONE });
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: APP_TIME_ZONE });
  return `${key(at) === key(new Date()) ? "Today" : day(at, { weekday: "long", day: "numeric", month: "long" })}, ${time}`;
}

/**
 * DAILY-DIGEST-SPRINT-1 P4.4 — "Recent digests" for both OS dashboards.
 * Server component; the newest digest opens on a photo with its first
 * lines, the two before it are short rows, "View all" goes to the list.
 */
export async function RecentDigestsTile({
  product,
  basePath,
  photo = "/os/bali-coast.jpg",
}: {
  product: DigestProduct;
  basePath: string;
  photo?: string;
}) {
  const [latest, ...earlier] = await listRecentDigestsForTile(product);

  return (
    <section className="soft-card digest">
      <div className="soft-head">
        <div>
          <h2>Morning <em>digest</em></h2>
          <p>What happened and what to do first</p>
        </div>
        <Link href={basePath}>View all</Link>
      </div>
      {!latest ? (
        <p className="soft-none">Your first digest will appear here tomorrow morning.</p>
      ) : (
        <>
          <Link href={`${basePath}/${latest.id}`} className="lead" style={{ "--shot": `url(${photo})` } as React.CSSProperties}>
            <span className="when">
              {whenLabel(new Date(latest.createdAt))}
              {!latest.readAt && <i>New</i>}
            </span>
            <span className="note">
              <b>{latest.title}</b>
              <span className="x">{digestExcerpt(latest.bodyPreview)}</span>
              <span className="go">Read the digest <ArrowRight width={16} height={16} aria-hidden /></span>
            </span>
          </Link>
          {earlier.length > 0 && (
            <ul className="soft-list">
              {earlier.map((d) => {
                const at = new Date(d.createdAt);
                return (
                  <li key={d.id}>
                    <Link href={`${basePath}/${d.id}`}>
                      <span className="tile date" data-tone={d.readAt ? undefined : "new"} aria-hidden>
                        <b>{day(at, { day: "numeric" })}</b>
                        <i>{day(at, { month: "short" })}</i>
                      </span>
                      <span className="t">
                        <b>{d.title}</b>
                        <small>{digestExcerpt(d.bodyPreview)}</small>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
