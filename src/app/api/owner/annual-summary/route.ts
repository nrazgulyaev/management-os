import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getOwnerAnnualSummary, getOwnerOrgId } from "@/features/finance/annual-summary-queries";
import { renderAnnualSummaryPdf } from "@/features/finance/annual-summary-pdf";

/** Owner portal: the signed-in owner's OWN annual summary PDF. GET ?year=2026 (no owner id accepted). */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const owner = await getCurrentOwnerContext();
  if (!owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const year = Number(req.nextUrl.searchParams.get("year"));
  if (!Number.isInteger(year)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const orgId = await getOwnerOrgId(owner.ownerId);
  if (!orgId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const data = await getOwnerAnnualSummary(orgId, owner.ownerId, year);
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
