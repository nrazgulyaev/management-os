"use client";

/**
 * Activity timeline with a working source filter. The server pre-formats the
 * timestamp (avoids a tz hydration mismatch) and tags each event with a
 * `kind`; this component owns the filter state and narrows the list.
 */

import { humanize } from "@/lib/display";
import * as React from "react";
import { WorkCard } from "@/components/dashboard/work-page";

export type ActivityKind = "system" | "automated" | "manual";

export interface ActivityItem {
  id: string;
  title: string;
  detail: string | null;
  whenLabel: string;
  source: string;
  kind: ActivityKind;
  dot: string;
}

const KIND_LABEL: Record<ActivityKind, string> = {
  manual: "Manual",
  automated: "Automated",
  system: "System",
};

export function BookingActivity({ items }: { items: ActivityItem[] }) {
  const [filter, setFilter] = React.useState<"all" | ActivityKind>("all");

  // Only offer filter options for the kinds actually present.
  const kinds = React.useMemo(
    () => Array.from(new Set(items.map((i) => i.kind))),
    [items],
  );
  const shown = filter === "all" ? items : items.filter((i) => i.kind === filter);

  return (
    <WorkCard
      title="History"
      count={shown.length}
      aside={
        <select
          className="select select-sm"
          aria-label="Who made the change"
          value={filter}
          onChange={(e) => setFilter(e.target.value as "all" | ActivityKind)}
        >
          <option value="all">Everyone</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      }
    >
      {items.length === 0 ? (
        <p className="case-none">No activity recorded yet.</p>
      ) : shown.length === 0 ? (
        <p className="case-none">No activity from this source.</p>
      ) : (
        <ol className="flex flex-col">
          {shown.map((t) => (
            <li
              key={t.id}
              className="grid grid-cols-[16px_1fr] gap-3 py-3 border-b border-line-soft last:border-0"
            >
              <span
                className="w-2 h-2 rounded-full mt-1.5"
                style={{ background: t.dot }}
                aria-hidden
              />
              <div className="min-w-0">
                <div className="text-[15px] text-ink">{t.title}</div>
                {t.detail && (
                  <div className="text-[14px] text-ink-secondary mt-0.5">{t.detail}</div>
                )}
                <div className="text-[13.5px] text-ink-tertiary mt-1">
                  {t.whenLabel} · {humanize(t.source)}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </WorkCard>
  );
}
