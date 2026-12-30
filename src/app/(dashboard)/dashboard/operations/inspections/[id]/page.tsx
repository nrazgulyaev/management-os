import { notFound } from "next/navigation";
import { WorkHead } from "@/components/dashboard/work-page";
import { ServiceWorkerRegister } from "@/components/development/pwa/service-worker-register";
import { InspectionRunner } from "@/components/operations/inspections/inspection-runner";
import { StartInspectionButton } from "@/components/operations/inspections/start-inspection-button";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getInspection } from "@/features/operations/inspection-queries";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Villa check" };
export const dynamic = "force-dynamic";

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("operations.read");
  const { id } = await params;
  notFoundUnlessUuid(id);
  const insp = await getInspection(await requireOrgId(), id);
  const viewer = await getCurrentAppUser();
  if (!insp) notFound();
  return (
    <div className="work check-page">
      <WorkHead
        crumb={{ href: "/dashboard/operations/inspections", label: "Villa checks" }}
        title={`Check of ${insp.villaCode}`}
        lead={[insp.templateName, insp.kind === "turnover" ? "after cleaning" : "extra check", insp.inspectorName, `started ${stayMoment(insp.startedAt)}`].filter(Boolean).join(", ")}
        actions={insp.status === "completed" && <StartInspectionButton reinspectOf={insp.id} label="Check again" />}
      />
      {/* Lets this page be reopened without a signal. */}
      <ServiceWorkerRegister />
      <InspectionRunner inspection={insp} viewerId={viewer?.id ?? ""} />
    </div>
  );
}
