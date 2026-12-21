import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { buildExport, isExportSystem, isIsoDate } from "@/lib/development/accounting-export/gl-export";

export const dynamic = "force-dynamic";

/** CSV download of posted journals (no external calls). Org from the session. */
export async function GET(req: Request) {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const u = new URL(req.url);
  const system = u.searchParams.get("system");
  const from = u.searchParams.get("from");
  const to = u.searchParams.get("to");
  const currency = (u.searchParams.get("currency") ?? "USD").toUpperCase();
  const db = getDb();
  if (!db) return new NextResponse("Database not configured", { status: 503 });
  if (!isExportSystem(system) || !isIsoDate(from) || !isIsoDate(to) || !/^[A-Z]{3}$/.test(currency) || from > to) {
    return new NextResponse("Invalid system, date range or currency.", { status: 400 });
  }
  const r = await buildExport(db, organizationId, { system, from, to, currency });
  if (!r.ok && r.reason === "no_entries") return new NextResponse("No posted journals in that range and currency.", { status: 404 });
  if (!r.ok) {
    const list = r.unmapped.map((a) => `${a.code} ${a.name}`).join("\n");
    return new NextResponse(`Export blocked: map these accounts first.\n${list}`, { status: 422 });
  }
  return new NextResponse(r.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="journals-${system}-${from}_${to}-${currency}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
