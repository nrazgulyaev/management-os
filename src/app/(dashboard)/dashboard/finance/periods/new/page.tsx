import { WorkHead } from "@/components/dashboard/work-page";
import { MonthForm } from "@/components/finance/month-forms";
import { listStatementPeriods } from "@/features/finance/services";
import { freeMonths } from "../_month";

export const metadata = { title: "Add a month" };
export const dynamic = "force-dynamic";

export default async function NewPeriodPage() {
  const free = freeMonths(await listStatementPeriods());
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/periods", label: "Months" }} title="Add a month" lead="A month for the statements of owners." />
      <div className="sheet-form">{free.months.length > 0 ? <MonthForm {...free} /> : <p className="sheet-note">Every month of the last year and the next half year is in the list already.</p>}</div>
    </div>
  );
}
