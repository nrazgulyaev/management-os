import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { StatementForm } from "@/components/finance/statement-add-button";
import { statementChoices } from "@/features/finance/statement-choices";

export const metadata = { title: "New owner statement" };
export const dynamic = "force-dynamic";

export default async function NewStatementPage() {
  return (
    <div className="work sheet-form">
      <WorkHead
        crumb={{ href: "/dashboard/finance/statements", label: "Owner statements" }}
        title="New owner statement"
        lead="Income, fees, costs and taxes of the month, split by the owner's share. You check it before the owner sees it."
      />
      <WorkCard title="Who and when">
        <StatementForm {...await statementChoices()} />
      </WorkCard>
    </div>
  );
}
