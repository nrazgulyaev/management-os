import { NextResponse, type NextRequest } from "next/server";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { registrationExport } from "@/features/stay-tax/stay-tax";
import { periodOf } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { toCsv } from "@/lib/export/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Guests who arrive in a period, with full document numbers. Every download is audited. */
export async function GET(request: NextRequest) {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "guests.write")) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).stayTax) return NextResponse.json({ error: "Switched off." }, { status: 404 });
  const period = periodOf(request.nextUrl.searchParams.get("from") ?? "", request.nextUrl.searchParams.get("to") ?? "");
  if (!period) return NextResponse.json({ error: "Choose a period of at most a year." }, { status: 400 });
  const rows = await registrationExport(organizationId, period.from, period.to);
  // Audited before the file leaves: no record, no file.
  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "guest_registration.export", entityType: "organization", entityId: organizationId, metadata: { ...period, rows: rows.length } });
  const csv = toCsv(
    ["booking", "villa", "check_in", "check_out", "full_name", "adult_or_child", "nationality", "document_type", "document_number", "date_of_birth", "arrival", "departure", "note"],
    rows.map((r) => [
      r.code, r.villa, r.check_in, r.check_out, r.full_name, r.kind, r.nationality, r.id_type, r.idNumber, r.dob, r.arrival, r.departure,
      r.full_name === null ? "no guest recorded" : r.purged ? "number and birth date removed after the retention period" : "",
    ]),
  );
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="guests-${period.from}-${period.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
