import { NextRequest, NextResponse } from "next/server";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { dateKey, resolveRange } from "@/lib/development/server/investor-statements/statement-pure";
import { resolveInvestorId } from "@/lib/development/server/investor-statements/statement-queries";
import { renderInvestorStatementPdf } from "@/lib/development/server/investor-statements/render-statement-pdf";

/**
 * GET /api/development/investors/[code]/statement?year=2026 (or ?from=&to=)
 * GP view: capital-account statement + withholding summary PDF for one
 * investor of the caller's organisation.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    await requireInternalUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const orgId = await requireOrgId();
  const { code } = await params;
  const q = req.nextUrl.searchParams;
  const range = resolveRange({ year: q.get("year"), from: q.get("from"), to: q.get("to") }, dateKey(new Date()));
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 });
  const investorId = await resolveInvestorId(orgId, decodeURIComponent(code));
  if (!investorId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const out = await renderInvestorStatementPdf(orgId, investorId, range.from, range.to);
  if (!out) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return new Response(new Uint8Array(out.buffer), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${out.filename}"`,
      "cache-control": "no-store",
    },
  });
}
