import { ExpenseForm } from "@/components/finance/expense-form";
import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Add expense" };
export const dynamic = "force-dynamic";

export default async function NewExpensePage() {
  const [villas, projects] = await Promise.all([listVillas(), listProjects()]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/expenses", label: "Expenses" }} title="Add expense" lead="One cost at a time. A whole list is quicker to load from a sheet." />
      <DbStatusNotice />
      <ExpenseForm villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))} projects={projects.map((p) => ({ id: p.id, label: p.name }))} today={baliDate()} />
    </div>
  );
}
