import Link from "next/link";
import {
  Kpi,
  SectionHeading,
  Card,
  HandoffBadge,
} from "@/components/dashboard/primitives";
import type { DigestListRow } from "@/features/digests/queries";
import { digestExcerpt } from "./digest-excerpt";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * DAILY-DIGEST-SPRINT-1 P4.2 — shared digest list view.
 *
 * Used by the digest lists of both systems. Each page provides the
 * shell, its own digests and the link prefix (`basePath`).
 */

export interface DigestListViewProps {
  digests: DigestListRow[];
  totalCount: number;
  unreadCount: number;
  /**
   * Active filter — controls the tab highlight + applies to the URL.
   * `null` = "All", `"unread"` = unread only.
   */
  filter: "all" | "unread";
  /** OS-specific URL prefix, e.g. "/dashboard/digests". Used to build
   *  detail-page links + the filter tab URLs. */
  basePath: string;
}

const TYPE_TONE: Record<string, "ok" | "warn" | "danger" | "ink"> = {
  digest: "ok",
  alert: "warn",
  info: "ink",
};

const digestDay = (iso: string, part: Intl.DateTimeFormatOptions) =>
  new Date(iso).toLocaleDateString("en-GB", { ...part, timeZone: APP_TIME_ZONE });

export function DigestListView({
  digests,
  totalCount,
  unreadCount,
  filter,
  basePath,
}: DigestListViewProps) {
  return (
    <>
      <SectionHeading
        eyebrow="AI assistants"
        title="Daily digests"
        subtitle="A short summary of the day before, newest first."
        actions={
          <div className="flex items-center gap-2">
            <Link
              href={basePath}
              className={`chip${filter === "all" ? " chip-active" : ""}`}
            >
              All
            </Link>
            <Link
              href={`${basePath}?filter=unread`}
              className={`chip${filter === "unread" ? " chip-active" : ""}`}
            >
              Unread
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 mb-[18px]">
        <Kpi
          label="Unread"
          value={String(unreadCount)}
          sub="to look at"
          tone={unreadCount > 0 ? "accent" : undefined}
        />
        <Kpi label="Total" value={String(totalCount)} sub="digests" />
      </div>

      {digests.length === 0 ? (
        <Card padding="lg" className="text-center">
          <p className="text-[13px] text-ink-3 m-0">
            {filter === "unread"
              ? "Nothing unread."
              : "Your daily digest will appear here each morning."}
          </p>
        </Card>
      ) : (
        <section className="soft-card">
          <ul className="soft-list">
            {digests.map((d) => (
              <li key={d.id}>
                <Link href={`${basePath}/${d.id}`}>
                  <span className="tile date" data-tone={d.readAt ? undefined : "new"} aria-hidden>
                    <b>{digestDay(d.createdAt, { day: "numeric" })}</b>
                    <i>{digestDay(d.createdAt, { month: "short" })}</i>
                  </span>
                  <span className="t">
                    <b>{d.title}</b>
                    <small>{digestExcerpt(d.bodyPreview)}</small>
                  </span>
                  {!d.readAt && <HandoffBadge tone={TYPE_TONE[d.type] ?? "ink"}>New</HandoffBadge>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
