import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { DamageReportForm } from "@/components/operations/damage-form";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "New damage" };
export const dynamic = "force-dynamic";

export default async function NewDamageReportPage({
  searchParams,
}: {
  searchParams: Promise<{ villaId?: string; taskId?: string }>;
}) {
  const sp = await searchParams;
  const villas = await listVillas();
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations/damage-reports", label: "Damage" }} title="New damage" lead="What was broken, how much it may cost and who pays." />
      <DbStatusNotice />
      <DamageReportForm
        villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))}
        defaultVillaId={sp.villaId}
        defaultTaskId={sp.taskId}
        cancelHref="/dashboard/operations/damage-reports"
      />
    </div>
  );
}
