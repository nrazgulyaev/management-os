import Link from "next/link";
import { StateDot, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { SourceBadge } from "@/components/ui/source-badge";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { PROJECT_STATE } from "@/features/villas/state-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { ProjectAddButton } from "@/components/projects/project-add-button";

export const metadata = { title: "Projects" };
export const dynamic = "force-dynamic";

/** Complexes and their villas. */
export default async function ProjectsPage() {
  const [projects, villas] = await Promise.all([listProjects(), listVillas()]);
  const live = villas.filter((v) => v.status !== "archived");
  const photos = projects[0]?.source === "db" ? await getVillaHeroUrls(live.map((v) => v.id)).catch((): Record<string, string> => ({})) : {};
  const actions = (
    <>
      <Link href="/dashboard/projects/new-complex" className="btn btn-secondary">
        New complex with villas
      </Link>
      <ProjectAddButton />
    </>
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/villas", label: "Villas" }}
        title="Projects"
        lead="A project is one complex: its villas, owners and reserve money together."
        actions={
          projects.length > 0 ? (
            <>
              <SourceBadge source={projects[0]!.source} />
              {actions}
            </>
          ) : undefined
        }
      />
      <DbStatusNotice />
      {projects.length === 0 ? (
        <WorkEmpty photo="project-aerial" title="Add your first complex" actions={actions}>
          Villas, owners and reports are grouped by it.
        </WorkEmpty>
      ) : (
        <ul className="villa-cards" data-wide>
          {projects.map((p) => {
            const own = live.filter((v) => v.projectId === p.id);
            const photo = own.map((v) => photos[v.id]).find(Boolean) ?? "/os/bands/project-aerial.webp";
            const state = PROJECT_STATE[p.status];
            const text = p.concept ?? p.description;
            return (
              <li key={p.id}>
                <div className="pic" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }} aria-hidden />
                <div className="txt">
                  <h2>
                    <Link href={`/dashboard/projects/${p.slug}`}>{p.name}</Link>
                  </h2>
                  <p>{p.area ?? p.location}</p>
                  {text && <p className="more">{text}</p>}
                </div>
                <div className="foot">
                  <span>
                    <b>{own.length}</b> {own.length === 1 ? "villa" : "villas"} here
                    {p.totalVillas && p.totalVillas !== own.length ? `, ${p.totalVillas} planned` : ""}
                  </span>
                  <StateDot tone={state?.tone ?? "quiet"}>{state?.label ?? p.status}</StateDot>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
