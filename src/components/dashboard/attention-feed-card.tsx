import Link from "next/link";
import { CalendarHeart, Check, CircleAlert, FileText, Landmark, RadioTower, type LucideIcon } from "lucide-react";
import type { AttentionFeed, AttentionItem, AttentionSource } from "@/features/dashboard/attention-feed";

const SOURCE: Record<AttentionSource, { icon: LucideIcon; label: string }> = {
  statement: { icon: FileText, label: "Finance" },
  sla_breach: { icon: CircleAlert, label: "Operations" },
  owner_stay: { icon: CalendarHeart, label: "Owner stays" },
  channel_conflict: { icon: RadioTower, label: "Channels" },
  capital_call: { icon: Landmark, label: "Capital" },
};
const SHOWN = 4;

const Row = ({ item }: { item: AttentionItem }) => {
  const { icon: Icon, label } = SOURCE[item.source];
  return (
    <li>
      <Link href={item.href}>
        <span className="tile" data-tone={item.severity === "critical" ? "danger" : "warn"} aria-hidden><Icon width={17} height={17} /></span>
        <span className="t">
          <b>{item.title}</b>
          <small>{label}. {item.detail}</small>
        </span>
      </Link>
    </li>
  );
};

/** What waits for a decision across all sections, most urgent first. */
export function AttentionFeedCard({ feed }: { feed: AttentionFeed }) {
  const { items, counts, total } = feed;
  return (
    <section className="soft-card h-full" aria-label="Needs attention">
      <div className="soft-head">
        <div>
          <h2>Needs <em>attention</em></h2>
          <p>{total === 0 ? "All clear" : `${total} open${counts.critical > 0 ? `, ${counts.critical} urgent` : ""}`}</p>
        </div>
      </div>
      {items.length === 0 ? (
        <div className="soft-clear">
          <span className="tile" data-tone="ok" aria-hidden><Check width={18} height={18} /></span>
          <p>No disputes, late tasks, stay requests, channel conflicts or unpaid capital calls.</p>
        </div>
      ) : (
        <>
          <ul className="soft-list">{items.slice(0, SHOWN).map((i) => <Row key={i.key} item={i} />)}</ul>
          {items.length > SHOWN && (
            <details className="soft-more">
              <summary>Show {items.length - SHOWN} more</summary>
              <ul className="soft-list">{items.slice(SHOWN).map((i) => <Row key={i.key} item={i} />)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
