import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ChecklistTemplateAddButton } from "@/components/operations/checklist-template-add-button";
import { ChecklistTemplateRowActions } from "@/components/operations/checklist-template-row-actions";
import { listChecklistTemplates } from "@/features/operations/services";
import { humanize } from "@/lib/display";

export const metadata = { title: "Checklists" };
export const dynamic = "force-dynamic";

export default async function ChecklistsPage() {
  const templates = await listChecklistTemplates();
  const kinds = [...new Set(templates.map((t) => t.category))].sort();
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Checklists"
        lead="Ready lists of steps for cleaning, checks and repairs. Add one to a task and the worker ticks it off on the phone."
        actions={templates.length > 0 && <ChecklistTemplateAddButton />}
      />
      {templates.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No checklists yet" actions={<ChecklistTemplateAddButton />}>
          Write the steps once, and every cleaner and technician works the same way.
        </WorkEmpty>
      ) : (
        kinds.map((kind) => {
          const rows = templates.filter((t) => t.category === kind);
          return (
            <WorkCard key={kind} title={humanize(kind)} count={rows.length}>
              <ul className="stays lists">
                {rows.map((t) => {
                  const parts = [...new Set(t.items.map((i) => i.section))];
                  return (
                    <li key={t.id}>
                      <div className="who">
                        <b>{t.name}</b>
                        <small>{[t.villaType && humanize(t.villaType), t.description].filter(Boolean).join(". ")}</small>
                      </div>
                      <div className="when">
                        <b>
                          {t.itemCount} {t.itemCount === 1 ? "step" : "steps"}
                        </b>
                        <small>{parts.slice(0, 5).join(", ") + (parts.length > 5 ? " and more" : "")}</small>
                      </div>
                      <ChecklistTemplateRowActions id={t.id} name={t.name} category={t.category} description={t.description} villaType={t.villaType} items={t.items} />
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          );
        })
      )}
    </div>
  );
}
