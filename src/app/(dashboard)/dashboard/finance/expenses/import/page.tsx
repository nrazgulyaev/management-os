import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { savedSheets, sheetProjects, sheetVillas } from "@/features/expenses/queries";
import { stayMoment } from "@/lib/stay-dates";
import { SheetImport } from "./_client";

export const metadata = { title: "Load expenses" };
export const dynamic = "force-dynamic";

export default async function ImportExpensesPage() {
  const organizationId = await requireOrgId();
  const [sheets, villas, projects] = await Promise.all([savedSheets(organizationId), sheetVillas(organizationId), sheetProjects(organizationId)]);
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance/expenses", label: "Expenses" }}
        title="Load expenses"
        lead="From a Google Sheet or a file. You check the rows first. Loading the same sheet again adds only what is new."
      />
      <DbStatusNotice />
      <SheetImport
        villas={villas.map((v) => ({ id: v.id, label: [v.code, v.name].filter(Boolean).join(" · ") }))}
        projects={projects}
        saved={sheets.map((s) => ({ id: s.id, sheetId: s.sheetId, gid: s.gid, settings: s.settings, lines: s.lines, read: stayMoment(s.lastReadAt) }))}
      />
    </div>
  );
}
