import Link from "next/link";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import { ConflictActions } from "@/components/integrations/conflict-actions";
import type { BookingConflictRow } from "@/features/integrations/calendar-sync/services";
import { humanize } from "@/lib/display";
import { baliDate, stayDay } from "@/lib/stay-dates";

const KIND: Record<string, string> = {
  overlap: "Two stays overlap",
  duplicate: "The same stay twice",
  missing_checkout: "No departure date",
  blocked_date: "Stay on closed dates",
  channel_mismatch: "Different channels",
};

const STATE: Record<string, { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "danger" },
  acknowledged: { label: "Seen", tone: "warn" },
  resolved: { label: "Settled", tone: "ok" },
  ignored: { label: "Left as is", tone: "quiet" },
};

export function ConflictRow({ conflict: c }: { conflict: BookingConflictRow }) {
  const state = STATE[c.status] ?? { label: humanize(c.status), tone: "quiet" as Tone };
  return (
    <li data-past={["resolved", "ignored"].includes(c.status) || undefined}>
      <div className="who">
        <b>{KIND[c.conflictType] ?? humanize(c.conflictType)}</b>
        <small>
          {c.villaCode ?? "Villa not set"}, found {stayDay(baliDate(new Date(c.createdAt)))}
        </small>
      </div>
      <div className="when">
        <small>{c.description}</small>
        {c.bookingId && c.bookingCode && (
          <Link href={`/dashboard/bookings/${c.bookingId}`}>Booking {c.bookingCode}</Link>
        )}
      </div>
      <StateDot tone={state.tone}>{state.label}</StateDot>
      <div className="quiet-acts">
        <ConflictActions id={c.id} status={c.status} />
      </div>
    </li>
  );
}
