import { NextResponse, type NextRequest } from "next/server";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listPunchItems } from "@/lib/development/server/punch-list/punch-queries";
import { toCsv, isOverdue } from "@/lib/development/punch-list/punch-pure";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** CSV of the filtered punch list (org-scoped). */
export async function GET(request: NextRequest) {
  try {
    await requireInternalUser();
    const orgId = await requireOrgId();
    const q = request.nextUrl.searchParams;
    const rows = await listPunchItems(orgId, {
      projectId: q.get("project") ?? undefined,
      villaId: q.get("unit") ?? undefined,
      status: q.get("status") ?? undefined,
      trade: q.get("trade") ?? undefined,
      vendorId: q.get("vendor") ?? undefined,
      overdue: q.get("overdue") === "1",
    }, 5000);
    const today = new Date().toISOString().slice(0, 10);
    const csv = toCsv(
      ["Code", "Project", "Unit", "Location", "Trade", "Description", "Priority", "Status", "Contractor", "Assignee", "Due", "Overdue", "Rejected times", "Created"],
      rows.map((r) => [r.code, r.project_name, r.unit_label, r.location, r.trade, r.description, r.priority, r.status, r.vendor_name, r.assignee_name, r.due_date, isOverdue(r.due_date, r.status, today) ? "yes" : "", r.rejected_count, r.created_at.slice(0, 10)]),
    );
    return new NextResponse(csv, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="punch-list-${today}.csv"` },
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Failed" }, { status: 400 });
  }
}
