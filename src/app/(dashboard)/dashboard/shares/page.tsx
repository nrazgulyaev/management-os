import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { OwnersRowActions } from "@/components/dashboard/owners/owners-row-actions";
import { FigureStrip, VillaThumb, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { ShareAddButton } from "@/components/shares/share-add-button";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listOwners, listOwnershipShares, type OwnershipShareRow } from "@/features/owners/services";
import { listProjects } from "@/features/projects/services";
import { computeShareTotals } from "@/features/shares/totals";
import { listVillas } from "@/features/villas/services";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Shares in the villas" };
export const dynamic = "force-dynamic";

const percent = (n: number) => `${Number(n.toFixed(2))}%`;
const keyOf = (s: OwnershipShareRow) => (s.villaId ? `villa:${s.villaId}` : `pool:${s.projectId}`);
const day = (iso: string) => `${stayDay(iso)} ${iso.slice(0, 4)}`;

export default async function SharesPage() {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Ownership shares" />;
  const [shares, owners, projects, villas] = await Promise.all([listOwnershipShares(), listOwners(), listProjects(), listVillas()]);
  const totals = computeShareTotals(shares);
  const totalOf = new Map(totals.map((t) => [`${t.scope}:${t.scopeId}`, t]));
  const wrong = totals.filter((t) => t.exceedsHundred || t.underAllocated).length;
  const groups = [...new Set(shares.map(keyOf))]
    .map((key) => {
      const rows = shares.filter((s) => keyOf(s) === key).sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || b.sharePercent - a.sharePercent);
      const villa = villas.find((v) => v.id === rows[0]!.villaId);
      return { key, rows, villa, total: totalOf.get(key), name: villa ? villa.name || villa.unitCode : (rows[0]!.villaCode ?? rows[0]!.projectName ?? "Pool") };
    })
    .sort((a, b) => Number(Boolean(b.total && (b.total.exceedsHundred || b.total.underAllocated))) - Number(Boolean(a.total && (a.total.exceedsHundred || a.total.underAllocated))) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const photos = await getVillaHeroUrls(groups.flatMap((g) => g.villa?.id ?? [])).catch(() => ({}) as Record<string, string>);
  const without = villas.filter((v) => v.status !== "archived" && !shares.some((s) => s.status === "active" && (s.villaId === v.id || (!s.villaId && s.projectId === v.projectId)))).length;
  const add = (
    <ShareAddButton owners={owners.map((o) => ({ id: o.id, label: o.displayName }))} projects={projects.map((p) => ({ id: p.id, label: p.name }))} villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))} />
  );

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/owners", label: "Owners" }} title="Shares in the villas" lead="Who owns which part. All shares of one villa together make 100%, and statements divide the income by them." actions={shares.length > 0 && add} />
      <DbStatusNotice />
      {shares.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No shares yet" actions={add}>
          Write down who owns each villa. Without it we cannot divide the income between the owners.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Villas divided in full", value: `${totals.length - wrong} of ${totals.length}`, share: totals.length ? (totals.length - wrong) / totals.length : 0, sub: wrong ? "the rest do not make 100%" : "every one makes 100%" }}
            rest={[
              { label: "Need a look", value: wrong, sub: wrong ? "fix before the next statement" : "nothing to fix", tone: wrong ? "danger" : undefined },
              { label: "Villas without an owner", value: without, sub: without ? "add who owns them" : "none", tone: without ? "warn" : undefined },
              { label: "Owners with a share", value: new Set(shares.filter((s) => s.status === "active").map((s) => s.ownerId)).size },
            ]}
          />
          <ul className="shares">
            {groups.map((g) => {
              const total = g.total?.totalPercent ?? 0;
              const bad = g.total?.exceedsHundred || g.total?.underAllocated || undefined;
              return (
                <li key={g.key} className="work-card">
                  <header>
                    <VillaThumb url={g.villa ? photos[g.villa.id] : undefined} code={g.villa?.unitCode ?? null} />
                    <div>
                      <h2>{g.name}</h2>
                      <small>{g.villa ? g.villa.projectName : "Shared pool of the project"}</small>
                    </div>
                    <b data-wrong={bad}>{percent(total)}</b>
                  </header>
                  <div className="split" data-wrong={bad} aria-hidden>
                    {g.rows
                      .filter((s) => s.status === "active")
                      .map((s) => (
                        <i key={s.id} style={{ width: `${(s.sharePercent / Math.max(100, total)) * 100}%` }} />
                      ))}
                  </div>
                  {g.total?.exceedsHundred && <p className="say">{percent(total - 100)} too much. Make one of the shares smaller.</p>}
                  {g.total?.underAllocated && <p className="say">{percent(100 - total)} belongs to nobody. Is an owner missing?</p>}
                  <dl>
                    {g.rows.map((s) => (
                      <div key={s.id}>
                        <dt>
                          <Link href={`/dashboard/owners/${s.ownerId}`}>{s.ownerName}</Link>
                          <small>{s.status === "active" ? `Since ${day(s.startsOn)}` : s.status === "scheduled" ? `Starts ${day(s.startsOn)}` : `Ended${s.endsOn ? ` ${day(s.endsOn)}` : ""}`}</small>
                        </dt>
                        <dd>{percent(s.sharePercent)}</dd>
                        <OwnersRowActions
                          kind="share"
                          row={{
                            id: s.id,
                            displayName: `${s.ownerName}, ${g.name}`,
                            values: { ownerId: s.ownerId, villaId: s.villaId ?? "", projectId: s.projectId ?? "", sharePercent: s.sharePercent, model: s.model, startsOn: s.startsOn, endsOn: s.endsOn ?? "", status: s.status },
                          }}
                        />
                      </div>
                    ))}
                  </dl>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
