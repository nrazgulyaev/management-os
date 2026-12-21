import Link from "next/link";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { getTemplate, listTemplates } from "@/features/operations/inspection-queries";
import { TemplateEditor } from "@/components/operations/inspections/template-editor";
import { SeedDefaultTemplateButton } from "@/components/operations/inspections/seed-default-button";

export const metadata = { title: "Operations · Inspection templates" };
export const dynamic = "force-dynamic";

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  await requirePermission("operations.read");
  const org = await requireOrgId();
  const { edit } = await searchParams;
  const templates = await listTemplates(org);
  const editing = edit && /^[0-9a-f-]{36}$/i.test(edit) ? await getTemplate(org, edit) : null;
  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb"><Link href="/dashboard/operations/inspections">Inspections</Link> / <span>Templates</span></div>
          <h1>Inspection templates</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">Areas and checks inspectors walk through. Editing a template does not change inspections already started.</p>
        </div>
        <div className="actions"><Link className="btn btn-secondary btn-sm" href="/dashboard/operations/inspections/templates?edit=new">New template</Link></div>
      </div>
      {templates.length === 0 && <Card padding="default"><p className="text-[13px] text-ink-3 mb-3">No templates yet.</p><SeedDefaultTemplateButton /></Card>}
      <Card padding="none" overflowHidden>
        <ul className="divide-y divide-line-soft">
          {templates.map((t) => (
            <li key={t.id} className="p-4 flex items-center justify-between gap-3">
              <div><div className="text-[14px] text-ink">{t.name} {t.isDefault && <HandoffBadge tone="ok">Default</HandoffBadge>}</div>
                <div className="text-[12px] text-ink-3">{t.itemCount} checks</div></div>
              <Link className="btn btn-secondary btn-sm" href={`/dashboard/operations/inspections/templates?edit=${t.id}`}>Edit</Link>
            </li>
          ))}
        </ul>
      </Card>
      {edit === "new" && <TemplateEditor name="" description={null} isDefault={templates.length === 0} items={[{ area: "", label: "", severity: "major", photoRequired: false }]} />}
      {editing && <TemplateEditor key={editing.id} id={editing.id} name={editing.name} description={editing.description} isDefault={editing.isDefault} items={editing.items} />}
    </div>
  );
}
