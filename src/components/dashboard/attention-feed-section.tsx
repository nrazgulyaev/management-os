import { AttentionFeedCard } from "@/components/dashboard/attention-feed-card";
import { getAttentionFeed } from "@/features/dashboard/attention-feed";

/**
 * Async server sub-component for the Overview attention feed.
 *
 * Lives behind a <Suspense> boundary on /dashboard (Layer 2 of the
 * "a hung source never blocks the page" guarantee — Layer 1 is the
 * per-source deadline inside getAttentionFeed). Because this is its own
 * async component, the page shell (KPIs, today, portfolio) streams
 * immediately and the feed streams in when ready; the feed's data fetch
 * is NOT part of the page's awaited render path, so it can never stall
 * the page or the post-login redirect to /dashboard.
 */
export async function AttentionFeedSection() {
  const feed = await getAttentionFeed();
  return <AttentionFeedCard feed={feed} />;
}

/** Shown while the feed streams. */
export function AttentionFeedSkeleton() {
  return (
    <section className="soft-card h-full" aria-label="Needs attention" aria-busy>
      <div className="soft-head">
        <div>
          <h2>Needs <em>attention</em></h2>
          <p>Loading…</p>
        </div>
      </div>
    </section>
  );
}
