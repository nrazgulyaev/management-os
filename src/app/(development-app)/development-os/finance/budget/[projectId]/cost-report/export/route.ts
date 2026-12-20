import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { getProjectCostReport } from "@/lib/development/server/construction-money/cost-report";
import { costReportToCsv } from "@/lib/development/construction-money/cost-control-pure";

export const dynamic = "force-dynamic";

/** CSV export of the project cost report. Org comes from the session; the project must belong to it. */
export async function GET(_req: Request, ctx: { params: Promise<{ projectId: string }> }) {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const { projectId } = await ctx.params;
  const db = getDb();
  if (!db || !/^[0-9a-f-]{36}$/i.test(projectId)) return new NextResponse("Not found", { status: 404 });
  const [project] = await db
    .select({ id: projects.id, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!project) return new NextResponse("Not found", { status: 404 });
  const report = await getProjectCostReport(db, organizationId, project.id);
  if (!report) return new NextResponse("Not found", { status: 404 });
  const csv = costReportToCsv(report);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="cost-report-${project.slug}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
