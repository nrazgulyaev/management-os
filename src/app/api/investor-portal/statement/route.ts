import { NextRequest, NextResponse } from "next/server";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { resolveRange } from "@/lib/development/server/investor-statements/statement-pure";
import { orgIdOfSessionInvestor } from "@/lib/development/server/investor-statements/statement-queries";
import { renderInvestorStatementPdf } from "@/lib/development/server/investor-statements/render-statement-pdf";
import { dateKey } from "@/lib/development/server/investor-statements/statement-pure";

/**
 * GET /api/investor-portal/statement?year=2026  (or ?from=&to=)
 * The investor's OWN capital-account statement + withholding summary PDF.
 * Investor + org come from the portal session only; there is no id param.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = await getInvestorSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const range = resolveRange({ year: q.get("year"), from: q.get("from"), to: q.get("to") }, dateKey(new Date()));
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 });
  const orgId = await orgIdOfSessionInvestor(session.investorId);
  if (!orgId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const out = await renderInvestorStatementPdf(orgId, session.investorId, range.from, range.to);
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
