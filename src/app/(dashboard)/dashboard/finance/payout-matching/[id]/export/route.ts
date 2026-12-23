import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { differencesCsv } from "@/features/payout-matching/pure";
import { getPayout } from "@/features/payout-matching/service";
import { isUuid } from "@/lib/route-params";

export const dynamic = "force-dynamic";

/** The lines of one payout that did not simply match, as a spreadsheet. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCurrentUserContext();
  // A route handler has no layout above it: the finance gate is checked here.
  if (ctx.mode !== "demo" && (!hasPermission(ctx, "finance.read") || !(await requireCabinetAccess("finance")).allowed)) {
    return new NextResponse("Not allowed", { status: 403 });
  }
  const { id } = await params;
  const data = isUuid(id) ? await getPayout(await requireOrgId(), id) : null;
  if (!data) return new NextResponse("Not found", { status: 404 });
  const reason = request.nextUrl.searchParams.get("reason") ?? "";
  const rows = data.lines
    .filter((l) => l.status !== "matched" && (!reason || (reason === "open" ? l.state === "open" : l.reasons.includes(reason))))
    .map((l) => ({
      platform: data.payout.platform,
      payout: data.payout.reference ?? "",
      paidOn: data.payout.paidOn,
      code: l.code,
      bookingCode: l.booking_code,
      reasons: l.reasons,
      currency: l.currency,
      amountMinor: BigInt(l.amount_minor),
      expectedMinor: l.expected_minor === null ? null : BigInt(l.expected_minor),
      differenceMinor: l.difference_minor === null ? null : BigInt(l.difference_minor),
      state: l.state,
      note: l.note,
    }));
  return new NextResponse("\ufeff" + differencesCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="payout-differences-${data.payout.paidOn ?? id.slice(0, 8)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
