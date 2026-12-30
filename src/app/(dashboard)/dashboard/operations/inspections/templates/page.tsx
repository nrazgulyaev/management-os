import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { SeedDefaultTemplateButton } from "@/components/operations/inspections/seed-default-button";
import { TemplateEditor } from "@/components/operations/inspections/template-editor";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getTemplate, listTemplates } from "@/features/operations/inspection-queries";

export const metadata = { title: "Lists for villa checks" };
export const dynamic = "force-dynamic";

const HERE = "/dashboard/operations/inspections/templates";

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  await requirePermission("operations.read");
  const org = await requireOrgId();
  const { edit } = await searchParams;
  const templates = await listTemplates(org);
  const editing = edit && /^[0-9a-f-]{36}$/i.test(edit) ? await getTemplate(org, edit) : null;
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations/inspections", label: "Villa checks" }}
        title="Lists of points"
        lead="What to look at in each room. A change here does not touch checks that have already started."
        actions={
          templates.length > 0 && (
            <Link className="btn btn-primary" href={`${HERE}?edit=new`}>
              New list
            </Link>
          )
        }
      />
      {templates.length === 0 && edit !== "new" && (
        <WorkEmpty
          photo="villa-courtyard"
          title="No lists yet"
          actions={
            <>
              <SeedDefaultTemplateButton />
              <Link className="btn btn-secondary" href={`${HERE}?edit=new`}>
                Write my own
              </Link>
            </>
          }
        >
          Start with our ready list for a villa and change it, or write your own.
        </WorkEmpty>
      )}
      {edit === "new" && <TemplateEditor name="" description={null} isDefault={templates.length === 0} items={[{ area: "", label: "", severity: "major", photoRequired: false }]} />}
      {editing && <TemplateEditor key={editing.id} id={editing.id} name={editing.name} description={editing.description} isDefault={editing.isDefault} items={editing.items} />}
      {templates.length > 0 && (
        <WorkCard title="Lists" count={templates.length}>
          <ul className="stays lists">
            {templates.map((t) => (
              <li key={t.id}>
                <div className="who">
                  <Link href={`${HERE}?edit=${t.id}`}>{t.name}</Link>
                  <small>
                    {t.itemCount} {t.itemCount === 1 ? "point" : "points"}
                  </small>
                </div>
                <div className="when">{t.isDefault && <StateDot tone="ok">Used when no list is chosen</StateDot>}</div>
                <div className="quiet-acts">{editing?.id === t.id ? "Open above" : "Change"}</div>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
