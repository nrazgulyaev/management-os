import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { SourceBadge } from "@/components/ui/source-badge";
import { NOT_FOR_RENT, PROJECT_STATE, VILLA_STATE } from "@/features/villas/state-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { ArchiveButton } from "@/components/admin/archive-button";
import { getProjectBySlug } from "@/features/projects/services";
import { listVillas, shownState, villasWithGuests } from "@/features/villas/services";
import { listOwnershipShares } from "@/features/owners/services";
import { listReserveBalances } from "@/features/finance/reserve-balances";
import { archiveProjectAction, unarchiveProjectAction } from "@/features/projects/actions";
import { VillaFactsButton } from "@/components/villas/villa-facts";
import { canManageEntity } from "@/features/auth/permissions";
import { acOfVillas } from "@/features/villas/ac";
import { acText } from "@/features/villas/ac-pure";
import { getDb } from "@/lib/db/client";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Project" };
export const dynamic = "force-dynamic";

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await getProjectBySlug(slug);
  if (!project) notFound();

  const villas = project.source === "db"
    ? await listVillas({ projectId: project.id })
    : await listVillas();

  // Owners + reserve ledger for this project. Both services are org-scoped
  // (requireOrgId inside) and return rows tagged with projectId / villaId; we
  // narrow to entries that belong to THIS project — either anchored directly
  // on the project, or on one of its villas.
  const villaIds = new Set(villas.map((v) => v.id));
  const belongsToProject = (row: { projectId: string | null; villaId: string | null }) =>
    row.projectId === project.id || (!!row.villaId && villaIds.has(row.villaId));

  const [allShares, allReserves] =
    project.source === "db"
      ? await Promise.all([listOwnershipShares(), listReserveBalances()])
      : [[], []];

  const shares = allShares.filter(belongsToProject);
  const reserves = allReserves.filter(belongsToProject);
  const villaCodeById = new Map(villas.map((v) => [v.id, v.unitCode]));

  const live = villas.filter((v) => v.status !== "archived");
  const real = project.source === "db";
  const photos = real ? await getVillaHeroUrls(live.map((v) => v.id)).catch((): Record<string, string> => ({})) : {};
  const withGuests = await villasWithGuests();
  const db = getDb();
  const ac = db && real ? await acOfVillas(db, live.map((v) => v.id)) : new Map();
  const canEditVillas = real && live.length > 0 && (await canManageEntity("villa"));
  const state = PROJECT_STATE[project.status];
  const where = (r: { villaId: string | null }) => (r.villaId ? `Villa ${villaCodeById.get(r.villaId) ?? ""}`.trim() : "The whole project");
  const owners = new Set(shares.filter((s) => s.status === "active").map((s) => s.ownerName)).size;
  const text = project.description ?? project.concept;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/projects", label: "Projects" }}
        title={project.name}
        lead={project.location}
        actions={
          <>
            <SourceBadge source={project.source} />
            {real && (
              <ArchiveButton id={project.id} action={project.status === "archived" ? unarchiveProjectAction : archiveProjectAction} archived={project.status === "archived"} entityName={project.name} />
            )}
            <Link href={`/dashboard/projects/${project.slug}/edit`} className="btn btn-secondary">
              Edit
            </Link>
            <Link href={`/dashboard/villas/new?project=${project.id}`} className="btn btn-primary">
              Add villa
            </Link>
          </>
        }
      />
      <FigureStrip
        lead={{ label: "Villas here", value: project.totalVillas && project.totalVillas > live.length ? `${live.length} of ${project.totalVillas}` : live.length, sub: state?.label ?? project.status }}
        rest={[
          { label: "Can be rented", value: live.filter((v) => !NOT_FOR_RENT.has(v.status)).length, sub: "Not closed for repairs" },
          { label: "Bedrooms", value: live.reduce((n, v) => n + v.bedrooms, 0), sub: "In all villas" },
          { label: "Owners", value: owners, sub: owners > 0 ? "With a share now" : "No shares recorded" },
        ]}
      />
      {text && <p className="set-side">{text}</p>}

      <WorkCard
        title="Villas"
        count={live.length || undefined}
        note="House area and air conditioners are used to count the service charge."
        aside={
          canEditVillas && (
            <VillaFactsButton
              label="Fill in area and AC"
              className="btn btn-secondary"
              villas={live.map((v) => ({ id: v.id, code: v.unitCode, name: v.name, areaSqm: v.builtAreaSqm, ac: ac.get(v.id) ?? [] }))}
            />
          )
        }
      >
        {live.length === 0 ? (
          <p className="case-none">
            No villas here yet. <Link href={`/dashboard/villas/new?project=${project.id}`}>Add the first one</Link>
          </p>
        ) : (
          <ul className="stays talks villas">
            {live.map((v) => {
              const now = shownState(v, withGuests);
              return (
              <li key={v.id}>
                <VillaThumb url={photos[v.id]} code={v.unitCode} />
                <div className="who">
                  <Link href={`/dashboard/villas/${v.id}`}>{v.name ?? v.unitCode}</Link>
                  <small>
                    {v.unitCode}, {v.bedrooms} {v.bedrooms === 1 ? "bedroom" : "bedrooms"}
                    {v.currentNightlyRateUsd !== null ? `, $${v.currentNightlyRateUsd.toLocaleString("en-US")} a night` : ""}
                  </small>
                </div>
                <div className="has">
                  <b data-none={!v.builtAreaSqm || undefined}>{v.builtAreaSqm ? `${v.builtAreaSqm} m²` : "Area not entered"}</b>
                  <small data-none={!ac.get(v.id)?.length || undefined}>{acText(ac.get(v.id) ?? []) ?? "Air conditioners not counted"}</small>
                </div>
                <StateDot tone={VILLA_STATE[now]?.tone ?? "quiet"}>{VILLA_STATE[now]?.label ?? now}</StateDot>
              </li>
              );
            })}
          </ul>
        )}
      </WorkCard>

      <div className="set-pair">
        <WorkCard title="Owners" count={shares.length || undefined}>
          {shares.length === 0 ? (
            <p className="case-none">
              No shares recorded yet. <Link href="/dashboard/shares">Record one</Link>
            </p>
          ) : (
            <ul className="stays entries">
              {shares.map((s) => (
                <li key={s.id}>
                  <div className="when">
                    <b>{s.ownerName}</b>
                    <small>
                      {where(s)}
                      {s.status !== "active" ? `, ${humanize(s.status).toLowerCase()}` : ""}
                    </small>
                  </div>
                  <b className="sum">{s.sharePercent}%</b>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
        <WorkCard title="Reserve money" aside={<Link href="/dashboard/finance/reserves">All movements</Link>}>
          {reserves.length === 0 ? (
            <p className="case-none">Nothing is kept aside for repairs yet.</p>
          ) : (
            <ul className="stays entries">
              {reserves.map((r, i) => (
                <li key={`${r.villaId ?? r.projectId}-${r.reserveType}-${r.currency}-${i}`}>
                  <div className="when">
                    <b>{humanize(r.reserveType)}</b>
                    <small>
                      {where(r)}, in {formatMoneyMinor(r.contributionsMinor, r.currency)}, spent {formatMoneyMinor(r.releasesMinor, r.currency)}
                    </small>
                  </div>
                  <b className="sum">{formatMoneyMinor(r.balanceMinor, r.currency)}</b>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      </div>
    </div>
  );
}
