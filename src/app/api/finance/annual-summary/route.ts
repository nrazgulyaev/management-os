import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { currentUserIsStaff } from "@/features/auth/products-access";
import { getOwnerAnnualSummary } from "@/features/finance/annual-summary-queries";
import { renderAnnualSummaryPdf } from "@/features/finance/annual-summary-pdf";

/** Staff: per-owner annual summary PDF. GET ?ownerId=<uuid>&year=2026 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  if (!(await currentUserIsStaff())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(await getCurrentUserContext(), "owner_statement.read")) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const orgId = await requireOrgId();
  const ownerId = req.nextUrl.searchParams.get("ownerId") ?? "";
  const year = Number(req.nextUrl.searchParams.get("year"));
  if (!UUID.test(ownerId) || !Number.isInteger(year)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const data = await getOwnerAnnualSummary(orgId, ownerId, year);
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const db = getDb();
  const org = db
    ? rowsOf<{ name: string }>(await db.execute(sql`SELECT name FROM organizations WHERE id = ${orgId}::uuid`))[0]
    : null;
  const buffer = await renderAnnualSummaryPdf({
    organizationName: org?.name ?? "Arconique",
    organizationId: orgId,
    ownerName: data.ownerName,
    summary: data.summary,
  });
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="annual-summary-${year}.pdf"`,
      "cache-control": "no-store",
    },
  });
}
