import Link from "next/link";
import { notFound } from "next/navigation";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { getInspection } from "@/features/operations/inspection-queries";
import { ServiceWorkerRegister } from "@/components/development/pwa/service-worker-register";
import { InspectionRunner } from "@/components/operations/inspections/inspection-runner";
import { StartInspectionButton } from "@/components/operations/inspections/start-inspection-button";

export const metadata = { title: "Operations · Inspection" };
export const dynamic = "force-dynamic";

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("operations.read");
  const { id } = await params;
  notFoundUnlessUuid(id);
  const insp = await getInspection(await requireOrgId(), id);
  const viewer = await getCurrentAppUser();
  if (!insp) notFound();
  return (
    <div className="flex flex-col gap-6 max-w-[860px]">
      <div className="page-header">
        <div className="left">
          <div className="crumb"><Link href="/dashboard/operations/inspections">Inspections</Link> / <span>{insp.villaCode}</span></div>
          <h1>{insp.villaCode} inspection</h1>
          <p className="text-[13px] text-ink-3 mt-2">
            {insp.templateName} · {insp.kind === "turnover" ? "turnover" : "ad-hoc"} · started {insp.startedAt.slice(0, 16).replace("T", " ")}
            {insp.inspectorName ? ` · ${insp.inspectorName}` : ""}
          </p>
        </div>
        {insp.status === "completed" && <div className="actions"><StartInspectionButton reinspectOf={insp.id} label="Re-inspect" /></div>}
      </div>
      {/* Lets this page be reopened without a signal. */}
      <ServiceWorkerRegister />
      <InspectionRunner inspection={insp} viewerId={viewer?.id ?? ""} />
    </div>
  );
}
