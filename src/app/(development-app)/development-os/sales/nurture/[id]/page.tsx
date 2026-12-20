import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DevelopmentShell } from "@/components/development/development-shell";
import { EnrollPicker, EnrollmentsTable, SequenceSettings, StepsEditor } from "@/components/development/sales/nurture-client";
import { requireOrgId } from "@/features/auth/require-org";
import { listBoardProjects } from "@/lib/development/server/sales/unit-board";
import { getSequenceDetail, listEnrollableLeads } from "@/lib/development/server/sales/nurture";

export const metadata: Metadata = { title: "Follow-up sequence · Development OS" };
export const dynamic = "force-dynamic";

export default async function SequencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const orgId = await requireOrgId();
  const detail = await getSequenceDetail(orgId, id);
  if (!detail) notFound();
  const [leads, projects] = await Promise.all([listEnrollableLeads(orgId, id), listBoardProjects(orgId)]);
  const { sequence, steps, enrollments } = detail;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os/sales">Sales</Link> / <Link href="/development-os/sales/nurture">Follow-ups</Link> /{" "}
            <span>{sequence.name}</span>
          </div>
          <h1>{sequence.name}</h1>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        <SequenceSettings sequence={sequence} projects={projects.map((p) => ({ id: p.id, name: p.name }))} />

        <section className="flex flex-col gap-2">
          <span className="label">Steps</span>
          <StepsEditor sequenceId={sequence.id} steps={steps} />
        </section>

        <section className="flex flex-col gap-2">
          <span className="label">Add leads</span>
          <EnrollPicker sequenceId={sequence.id} leads={leads} />
        </section>

        <section className="flex flex-col gap-2">
          <span className="label">Leads in this sequence · {enrollments.length}</span>
          <EnrollmentsTable enrollments={enrollments} />
        </section>
      </div>
    </DevelopmentShell>
  );
}
