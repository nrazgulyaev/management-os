import { NextResponse, type NextRequest } from "next/server";
import { recordAuditEvent } from "@/features/audit/services";
import { hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { reportCsv, reportWorkbook } from "@/features/finance-reports/files";
import { readPeriod } from "@/features/finance-reports/period-pure";
import { REPORTS, isReport, type ReportKey } from "@/features/finance-reports/reports";
import { requireCabinetAccess } from "@/features/keystone/access";
import { baliDate } from "@/lib/stay-dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One report as CSV, or `all` as an Excel file with a sheet for each. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  // The layout's gate covers pages only, so a route checks by itself.
  const { allowed, ctx } = await requireCabinetAccess("finance");
  if (!allowed || !hasPermission(ctx, "finance.read")) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { report } = await params;
  if (report !== "all" && !isReport(report)) return NextResponse.json({ error: "No such report." }, { status: 404 });
  const organizationId = await requireOrgId();
  const period = readPeriod(request.nextUrl.searchParams.get("period") ?? undefined, baliDate().slice(0, 7));

  let body: BodyInit;
  if (report === "all") {
    const keys = Object.keys(REPORTS) as ReportKey[];
    const built = await Promise.all(keys.map((k) => REPORTS[k].build(organizationId, period)));
    body = (await reportWorkbook(built.map((r, i) => ({ name: REPORTS[keys[i]!].title, ...r })))) as unknown as BodyInit;
  } else body = reportCsv(await REPORTS[report].build(organizationId, period));

  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "finance.report.export", entityType: "organization", entityId: organizationId, metadata: { report, period: period.key } });
  const xlsx = report === "all";
  return new NextResponse(body, {
    headers: {
      "Content-Type": xlsx ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${xlsx ? "finance" : `finance-${report}`}-${period.key}.${xlsx ? "xlsx" : "csv"}"`,
      "Cache-Control": "no-store",
    },
  });
}
