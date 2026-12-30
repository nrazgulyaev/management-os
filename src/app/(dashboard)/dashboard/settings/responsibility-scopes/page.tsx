import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { listResponsibilityScopes } from "@/features/responsibility-scopes/services";
import { scopeWord, taskWord } from "@/features/responsibility-scopes/words";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listAppUsers } from "@/features/auth/users-service";
import { requireOrgId } from "@/features/auth/require-org";
import { ResponsibilityScopeForm } from "@/components/responsibility-scopes/scope-form";
import { SettingsRowActions } from "@/components/dashboard/settings/settings-row-actions";
import { initials } from "@/lib/initials";

export const metadata = { title: "Who answers for what" };
export const dynamic = "force-dynamic";

/** People and the work, project or villa each of them answers for. */
export default async function ResponsibilityScopesPage() {
  const organizationId = await requireOrgId();
  const [scopes, villas, projects, users] = await Promise.all([
    listResponsibilityScopes({ organizationId, status: "active" }),
    listVillas(),
    listProjects(),
    listAppUsers(),
  ]);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/settings", label: "Settings" }}
        title="Who answers for what"
        lead="A list for your team: whom to ask about a villa or a kind of work. It does not open or close anything, roles do that."
      />
      <div className="stock-cols cols-top">
        <WorkCard title="People and their areas" count={scopes.length || undefined}>
          {scopes.length === 0 ? (
            <p className="case-none">Nobody is on the list yet. Choose a person, the work and, if needed, one villa.</p>
          ) : (
            <ul className="stays team">
              {scopes.map((s) => {
                const name = s.userFullName ?? "Someone who left";
                return (
                  <li key={s.id}>
                    <span className="face" aria-hidden>
                      {initials(name)}
                    </span>
                    <div className="who">
                      <b>{name}</b>
                      <small>{scopeWord(s.scopeType)}</small>
                    </div>
                    <div className="when">
                      <b>{s.villaCode ? `Villa ${s.villaCode}` : (s.projectName ?? "Every villa")}</b>
                      <small>{s.taskCategory ? `Only ${taskWord(s.taskCategory).toLowerCase()}` : "All tasks"}</small>
                    </div>
                    <div className="menu">
                      <SettingsRowActions
                        kind="scope"
                        row={{
                          id: s.id,
                          displayName: name,
                          values: { scopeType: s.scopeType, roleKey: s.roleKey ?? "", projectId: s.projectId ?? "", villaId: s.villaId ?? "", taskCategory: s.taskCategory ?? "" },
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
        <WorkCard title="Add to the list">
          <ResponsibilityScopeForm
            users={users.map((u) => ({ id: u.id, label: u.fullName ?? u.email }))}
            projects={projects.map((p) => ({ id: p.id, label: p.name }))}
            villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))}
          />
        </WorkCard>
      </div>
    </div>
  );
}
