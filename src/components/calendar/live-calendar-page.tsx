import Link from "next/link";
import { headers } from "next/headers";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { loadCalendarBoard } from "@/features/calendar/board";
import { lastChange } from "@/features/calendar/changes";
import { listBookingChannels } from "@/features/channels/services";
import { listSavedViews } from "@/features/crm/saved-views/services";
import { safeQuery } from "@/lib/development/safe-query";
import { CalendarBoard } from "./calendar-board";
import { ToolSwitch } from "./tool-switch";

/** The working calendar. `/dashboard/bookings/calendar` shows it when the company has switched it on. */
export async function LiveCalendarPage({ organizationId, ctx }: { organizationId: string; ctx: CurrentUserContext }) {
  const from = addDaysIso(baliDate(), -14);
  const [initial, views, undo, channels, agent] = await Promise.all([
    safeQuery("calendar.board", loadCalendarBoard({ organizationId, from, to: addDaysIso(from, 90) }), null),
    safeQuery("calendar.views", listSavedViews("calendar"), []),
    safeQuery("calendar.undo", lastChange({ organizationId, userId: ctx.appUser?.id ?? null }), null),
    safeQuery("calendar.channels", listBookingChannels(), []),
    headers().then((h) => h.get("user-agent") ?? ""),
  ]);
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/bookings">Bookings</Link> / <span>Calendar</span>
          </div>
          <h1>Calendar</h1>
        </div>
        <div className="actions">
          {hasPermission(ctx, "channels.write") && <ToolSwitch tool="liveCalendar" on={false} label="Use the previous calendar" />}
          <Link href="/dashboard/bookings" className="btn btn-secondary btn-sm">
            Booking list
          </Link>
          {hasPermission(ctx, "bookings.write") && (
            <Link href="/dashboard/bookings/new" className="btn btn-primary btn-sm">
              New booking
            </Link>
          )}
        </div>
      </div>
      {initial ? (
        <CalendarBoard
          initial={initial}
          views={views}
          lastUndo={undo}
          phoneGuess={/iPhone|Android.+Mobile/.test(agent)}
          channels={channels.map((c) => ({ key: c.key, name: c.name }))}
          can={{
            price: hasPermission(ctx, "dynamic_pricing.write"),
            block: hasPermission(ctx, "availability.write"),
            book: hasPermission(ctx, "bookings.write"),
          }}
        />
      ) : (
        <div className="lc-empty">
          <p>The calendar could not be loaded. Nothing has changed in your bookings or prices.</p>
          <Link href="/dashboard/bookings/calendar" className="btn btn-secondary">
            Try again
          </Link>
        </div>
      )}
    </>
  );
}
