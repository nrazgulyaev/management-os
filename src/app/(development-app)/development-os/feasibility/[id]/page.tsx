import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DevelopmentShell } from "@/components/development/development-shell";
import { FeasibilityEditor } from "@/components/development/feasibility/feasibility-client";
import { requireOrgId } from "@/features/auth/require-org";
import { getModel } from "@/lib/development/server/feasibility/feasibility";

export const metadata: Metadata = { title: "Feasibility model · Development OS" };
export const dynamic = "force-dynamic";

export default async function FeasibilityModelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const orgId = await requireOrgId();
  const model = await getModel(orgId, id);
  if (!model) notFound();

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/feasibility">Feasibility</Link> /{" "}
            <span>{model.name}</span>
          </div>
          <h1>{model.name}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            Unlevered project model — before bank finance and investor fees. Results update as you type; save to keep
            them. Investors only see the numbers you explicitly share.
          </p>
        </div>
      </div>
      <FeasibilityEditor
        model={{
          id: model.id,
          name: model.name,
          notes: model.notes,
          projectId: model.projectId,
          projectName: model.projectName,
          isBaseline: model.isBaseline,
          sharedAt: model.sharedAt,
          updatedAt: model.updatedAt,
          inputs: model.inputs,
          scenarios: model.scenarios,
          prefillSources: model.prefillSources,
          sharedByName: model.sharedByName,
        }}
      />
    </DevelopmentShell>
  );
}
