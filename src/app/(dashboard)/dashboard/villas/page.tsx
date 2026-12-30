import Link from "next/link";
import { FigureStrip, StateDot, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { SourceBadge } from "@/components/ui/source-badge";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listVillas, shownState, villasWithGuests } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { NOT_FOR_RENT, VILLA_STATE } from "@/features/villas/state-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { VillaRowActions } from "@/components/villas/villa-row-actions";
import { VillaAddButton } from "@/components/villas/villa-add-button";

export const metadata = { title: "Villas" };
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";

/** Every villa as a card with its photo, state and price. ?project= and ?status= narrow the list. */
export default async function VillasPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = (await searchParams) ?? {};
  const project = first(params.project);
  const status = first(params.status);

  const [stored, projects, withGuests] = await Promise.all([listVillas(), listProjects(), villasWithGuests()]);
  const all = stored.map((v) => ({ ...v, state: shownState(v, withGuests) }));
  const inProject = project ? all.filter((v) => v.projectId === project) : all;
  const villas = inProject.filter((v) => (status ? v.state === status : v.status !== "archived"));
  const photos = all[0]?.source === "db" ? await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({})) : {};
  const projectOptions = projects.map((p) => ({ id: p.id, name: p.name }));

  const live = inProject.filter((v) => v.status !== "archived");
  const open = live.filter((v) => !NOT_FOR_RENT.has(v.status)).length;
  const rates = live.map((v) => v.currentNightlyRateUsd).filter((r): r is number => r !== null && r > 0);
  const average = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null;
  const hidden = live.filter((v) => !v.ownerVisible).length;
  const states = [...new Set(inProject.map((v) => v.state))];

  const to = (next: { project?: string; status?: string }) => {
    const q = new URLSearchParams();
    const p = next.project ?? project;
    const s = next.status ?? status;
    if (p) q.set("project", p);
    if (s) q.set("status", s);
    return `/dashboard/villas${q.size ? `?${q}` : ""}`;
  };

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard", label: "Home" }}
        title="Villas"
        lead="Open a villa to see its photos, place, calendar and settings."
        actions={
          <>
            <SourceBadge source={all[0]?.source ?? "db"} />
            <VillaAddButton projects={projectOptions} />
          </>
        }
      />
      <DbStatusNotice />

      {all.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="Add your first villa" actions={<VillaAddButton projects={projectOptions} />}>
          Bookings, cleaning, repairs and owner statements all start from a villa.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Can be rented", value: `${open} of ${live.length}`, share: live.length ? open / live.length : 0, sub: live.length - open > 0 ? `${live.length - open} closed now` : "None is closed" }}
            rest={[
              { label: "Usual price a night", value: average === null ? "Not set" : `$${average.toLocaleString("en-US")}`, sub: average === null ? "Set it on the villa" : "Average, before price rules" },
              { label: "Bedrooms", value: live.reduce((n, v) => n + v.bedrooms, 0), sub: "In all these villas" },
              { label: "Hidden from owners", value: hidden, sub: hidden > 0 ? "Owners do not see them" : "Owners see all of theirs" },
            ]}
          />

          {(projects.length > 1 || states.length > 1) && (
            <div className="villa-picks">
              {projects.length > 1 && (
                <nav className="work-seg" aria-label="Project">
                  <Link href={to({ project: "" })} aria-current={!project || undefined}>
                    All projects
                  </Link>
                  {projects.map((p) => (
                    <Link key={p.id} href={to({ project: p.id })} aria-current={project === p.id || undefined}>
                      {p.name}
                    </Link>
                  ))}
                </nav>
              )}
              {states.length > 1 && (
                <nav className="work-seg" aria-label="State">
                  <Link href={to({ status: "" })} aria-current={!status || undefined}>
                    Any state
                  </Link>
                  {states.map((s) => (
                    <Link key={s} href={to({ status: s })} aria-current={status === s || undefined}>
                      {VILLA_STATE[s]?.label ?? s}
                    </Link>
                  ))}
                </nav>
              )}
            </div>
          )}

          {villas.length === 0 ? (
            <p className="case-none">
              No villa fits. <Link href="/dashboard/villas">Show all villas</Link>
            </p>
          ) : (
            <ul className="villa-cards">
              {villas.map((v) => {
                const state = VILLA_STATE[v.state];
                const name = v.name ?? v.unitCode;
                return (
                  <li key={v.id}>
                    <div className="pic" style={photos[v.id] ? { backgroundImage: `url(${JSON.stringify(photos[v.id])})` } : undefined} aria-hidden>
                      {!photos[v.id] && v.unitCode}
                    </div>
                    <div className="txt">
                      <h2>
                        <Link href={`/dashboard/villas/${v.id}`}>{name}</Link>
                      </h2>
                      <p>
                        {name !== v.unitCode ? `${v.unitCode}, ` : ""}
                        {v.projectName}, {v.bedrooms} {v.bedrooms === 1 ? "bedroom" : "bedrooms"}
                      </p>
                      <StateDot tone={state?.tone ?? "quiet"}>{state?.label ?? v.state}</StateDot>
                    </div>
                    <div className="foot">
                      <span>{v.currentNightlyRateUsd !== null ? <><b>${v.currentNightlyRateUsd.toLocaleString("en-US")}</b> a night</> : "No price yet"}</span>
                      <VillaRowActions villa={v} projects={projectOptions} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
