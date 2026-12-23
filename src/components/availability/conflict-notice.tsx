import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import type { ChannelConflictRow } from "@/features/availability/services";

/** Where a person decides which of two colliding bookings stays. */
export const CONFLICT_HREF = "/dashboard/channels/manager";

/** Channel bookings that collide with ours, each with the way to resolve it. */
export function ConflictNotice({
  conflicts,
  villaLabels,
}: {
  conflicts: ChannelConflictRow[];
  /** Villa id → code; leave out on a single villa's page. */
  villaLabels?: Map<string, string>;
}) {
  if (conflicts.length === 0) return null;
  return (
    <div role="alert" className="mb-[18px] rounded-md border border-danger bg-danger-weak p-4">
      <p className="m-0 flex items-center gap-2 text-sm font-medium text-danger">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
        {conflicts.length === 1 ? "Double booking" : `${conflicts.length} double bookings`}: two guests for the same nights.
      </p>
      <ul className="m-0 mt-2 list-none p-0">
        {conflicts.map((c) => (
          <li key={c.id}>
            <Link href={CONFLICT_HREF} className="flex min-h-11 flex-wrap items-center gap-x-2 text-sm text-ink underline">
              {villaLabels?.get(c.villaId) && <span className="font-mono">{villaLabels.get(c.villaId)}</span>}
              <span>
                {c.channelName} booking, {c.checkIn} to {c.checkOut}
              </span>
              <span>Resolve →</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
