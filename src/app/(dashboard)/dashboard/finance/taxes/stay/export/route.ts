import { NextResponse, type NextRequest } from "next/server";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { stayTaxMonth } from "@/features/stay-tax/stay-tax";
import { getWorkTools } from "@/features/workspace/tools";
import { minorToDecimal } from "@/lib/development/construction-money/cost-control-pure";
import { toCsv } from "@/lib/export/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The month's stay taxes, by villa or by booking. No guest names. */
export async function GET(request: NextRequest) {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "finance.read")) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).stayTax) return NextResponse.json({ error: "Switched off." }, { status: 404 });
  const month = request.nextUrl.searchParams.get("month") ?? "";
  const report = await stayTaxMonth(organizationId, month);
  if (!report) return NextResponse.json({ error: "Choose a month." }, { status: 400 });
  const byBooking = request.nextUrl.searchParams.get("detail") === "booking";
  const rate = new Map(report.rules.map((r) => [r.id, r.calc === "percent" ? `${r.percent}%` : `${minorToDecimal(r.amountMinor ?? 0n)} ${r.calc}`]));
  const dec = (m: bigint | null) => (m === null ? "" : minorToDecimal(m));

  const csv = byBooking
    ? toCsv(
        ["month", "booking", "villa", "check_in", "check_out", "nights", "adults", "children", "currency", "price", "cleaning_fee", "tax", "rate", "in_price", "tax_base", "tax_amount"],
        report.bookings.flatMap((b) =>
          (b.lines.length ? b.lines : [null]).map((l) => [
            month, b.bookingCode, b.villaName, b.checkIn, b.checkOut, b.nights, b.adults, b.children, b.currency, dec(b.priceMinor), dec(b.cleaningMinor),
            l?.name ?? "", l ? rate.get(l.ruleId) : "", l ? (l.included ? "yes" : "no") : "", l ? dec(l.baseMinor) : "", l ? dec(l.taxMinor) : "",
          ]),
        ),
      )
    : toCsv(
        ["month", "villa", "currency", "stays", "nights", "price_of_stays", "cleaning_fees", "tax", "rate", "in_price", "taxed_stays", "tax_base", "tax_amount"],
        report.villas.flatMap((v) =>
          (v.taxes.length ? v.taxes : [null]).map((t) => [
            month, v.villaName, v.currency, v.stays, v.nights, dec(v.priceMinor), dec(v.cleaningMinor),
            t?.name ?? "", t ? rate.get(t.ruleId) : "", t ? (t.included ? "yes" : "no") : "", t?.stays ?? "", t ? dec(t.baseMinor) : "", t ? dec(t.taxMinor) : "",
          ]),
        ),
      );

  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "stay_tax.export", entityType: "organization", entityId: organizationId, metadata: { month, byBooking } });
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stay-taxes-${month}${byBooking ? "-bookings" : ""}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
