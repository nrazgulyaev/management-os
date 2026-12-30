import { WorkHead } from "@/components/dashboard/work-page";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { CreateRatePlanForm } from "@/components/pricing/create-rate-plan-form";

export const metadata = { title: "New rate plan" };
export const dynamic = "force-dynamic";

export default async function NewRatePlanPage() {
  const [villas, projects] = await Promise.all([listVillas(), listProjects()]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/bookings/rates", label: "Rate plans" }} title="New rate plan" lead="The usual price of a night. Seasons and single dates are added after." />
      <CreateRatePlanForm villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName ?? "no project"}` }))} projects={projects.map((p) => ({ id: p.id, label: p.name }))} />
    </div>
  );
}
