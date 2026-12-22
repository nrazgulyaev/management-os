import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { contractGroups, invoices } from "@/lib/db/schema/sales";
import { renderInvoicePdfFromInvoice } from "@/lib/development/pdf/render-invoice-pdf";

/**
 * GET /api/development/invoices/[id]/pdf — staff download of one invoice of the
 * caller's organisation. A draft without bank details says so on the page.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireInternalUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const orgId = await requireOrgId();
  const id = z.string().uuid().safeParse((await params).id);
  const db = getDb();
  if (!id.success || !db) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // invoices has no org column: the org is that of its contract group.
  const [own] = await db
    .select({ id: invoices.id })
    .from(invoices)
    .innerJoin(contractGroups, eq(contractGroups.id, invoices.contractGroupId))
    .where(and(eq(invoices.id, id.data), eq(contractGroups.organizationId, orgId)))
    .limit(1);
  const out = own ? await renderInvoicePdfFromInvoice(own.id) : null;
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
