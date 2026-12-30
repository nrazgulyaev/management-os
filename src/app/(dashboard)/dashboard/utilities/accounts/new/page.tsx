import { WorkHead } from "@/components/dashboard/work-page";
import { UtilityAccountForm } from "@/components/utilities/account-form";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "New utility account" };
export const dynamic = "force-dynamic";

export default async function NewAccountPage() {
  const [villas, projects] = await Promise.all([listVillas(), listProjects()]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/utilities/accounts", label: "Accounts" }} title="New account" lead="One account is one contract with one company." />
      <div className="sheet-form">
        <UtilityAccountForm
          villas={villas.map((v) => ({ id: v.id, label: v.name && v.name !== v.unitCode ? `${v.name}, ${v.unitCode}` : v.unitCode }))}
          projects={projects.map((p) => ({ id: p.id, label: p.name }))}
        />
      </div>
    </div>
  );
}
