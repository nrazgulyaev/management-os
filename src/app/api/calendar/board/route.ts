import { NextResponse } from "next/server";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { loadCalendarBoard } from "@/features/calendar/board";
import { MAX_BOARD_DAYS } from "@/features/calendar/board-types";
import { logger } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One stretch of the working calendar; the browser asks for more while scrolling. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  const channelKey = q.get("channel") ?? undefined;
  const days = DAY.test(from) && DAY.test(to) ? (Date.parse(to) - Date.parse(from)) / 86_400_000 : NaN;
  if (!(days >= 1 && days <= MAX_BOARD_DAYS) || (channelKey && !/^[a-z_]{2,40}$/.test(channelKey))) {
    return NextResponse.json({ error: "Wrong dates." }, { status: 400 });
  }
  try {
    await requirePermission("bookings.read");
    const board = await loadCalendarBoard({ organizationId: await requireOrgId(), from, to, channelKey });
    return NextResponse.json(board, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    if (err instanceof AuthorizationError) return NextResponse.json({ error: "No access." }, { status: 403 });
    logger.error("calendar not loaded", { area: "calendar.board", error: err instanceof Error ? err.message : "unknown" });
    return NextResponse.json({ error: "The calendar could not be loaded." }, { status: 500 });
  }
}
