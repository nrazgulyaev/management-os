import { sql } from "drizzle-orm";
import { QuickPhotoClient } from "@/components/development/site-reports/quick-photo-client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb, rowsOf } from "@/lib/db/client";
import { listProjectOptions, listUnitOptions } from "@/lib/development/server/photos/photo-queries";

export const dynamic = "force-dynamic";

/**
 * Mobile quick-photo capture. Optional ?reportId= targets an open site report;
 * otherwise photos go to the project photo inbox.
 */
export default async function QuickPhotoPage({ searchParams }: { searchParams: Promise<{ reportId?: string }> }) {
  const viewerId = (await requireInternalUser()).appUser?.id;
  const orgId = await requireOrgId();
  const { reportId } = await searchParams;
  const [projects, units] = await Promise.all([listProjectOptions(orgId), listUnitOptions(orgId)]);

  let report: { id: string; projectId: string; label: string } | null = null;
  const db = getDb();
  if (db && reportId && /^[0-9a-f-]{36}$/i.test(reportId)) {
    const [r] = rowsOf<{ id: string; project_id: string; d: string; name: string }>(
      await db.execute(sql`SELECT sr.id, sr.project_id, sr.report_date::text AS d, p.name
                             FROM site_reports sr JOIN projects p ON p.id = sr.project_id AND p.organization_id = ${orgId}
                            WHERE sr.id = ${reportId} AND sr.organization_id = ${orgId} AND sr.status IN ('draft','submitted')`),
    );
    if (r) report = { id: r.id, projectId: r.project_id, label: `${r.name} · ${r.d}` };
  }

  return (
    <QuickPhotoClient
      viewerId={viewerId}
      projects={projects}
      units={units.map((u) => ({ id: u.id, projectId: u.projectId, name: u.name }))}
      report={report}
    />
  );
}
