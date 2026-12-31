import type { Metadata } from "next";
import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { CreateTypeButton, EditTypeButton, EndTypeButton, type TypePoolOption } from "@/components/channels/sales-type-forms";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { Badge } from "@/components/ui/badge";
import { Forbidden } from "@/components/ui/state";
import { canManageEntity, getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listTypeOverviews, SHOWN_NIGHTS, type TypeOverview } from "@/features/sales-types/overview";
import { typeMembers } from "@/features/sales-types/calendar";
import { listPools, poolableVillas } from "@/features/villa-pools/queries";
import { requireDb } from "@/lib/db/client";
import { safeQuery } from "@/lib/development/safe-query";
import { stayDay } from "@/lib/stay-dates";
import { ChannelSectionNav } from "../_section-nav";

export const metadata: Metadata = { title: "Pools" };
export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const KIND = { moves: "may still change villa", stays: "stays in this villa", closed: "not for sale" } as const;

/** Each villa's next month, and under them what platforms may sell. */
function Nights({ t }: { t: TypeOverview }) {
  const first = t.nights[0]!.date;
  const at = (day: string) => Math.min(SHOWN_NIGHTS, Math.max(0, between(first, day)));
  return (
    <figure className="type-month" style={{ "--nights": SHOWN_NIGHTS } as React.CSSProperties}>
      <div className="type-scroll" tabIndex={0} role="group" aria-label="Next nights by villa">
      <div className="type-days" aria-hidden>
        <span />
        <div>
          {t.nights.map((n, i) => (i % 5 === 0 ? <i key={n.date} style={{ left: `${(i / SHOWN_NIGHTS) * 100}%` }}>{stayDay(n.date)}</i> : null))}
        </div>
      </div>
      <ul>
        {t.villas.map((v) => (
          <li key={v.id}>
            <b>
              {v.code}
              {v.id === t.leadVillaId && <small>main</small>}
            </b>
            <div>
              {v.stays.map((s) => (
                <i
                  key={`${s.kind}${s.from}`}
                  data-kind={s.kind}
                  title={`${stayDay(s.from)} to ${stayDay(s.to)}, ${KIND[s.kind]}`}
                  style={{ left: `${(at(s.from) / SHOWN_NIGHTS) * 100}%`, width: `${((at(s.to) - at(s.from)) / SHOWN_NIGHTS) * 100}%` }}
                />
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="type-count">
        <b>For sale</b>
        <ol>
          {t.nights.map((n) => (
            <li key={n.date} data-none={n.units === 0 || undefined} data-held={n.held || undefined} title={n.held ? `${stayDay(n.date)}: held back` : `${stayDay(n.date)}: ${n.units} for sale`}>
              {n.units}
            </li>
          ))}
        </ol>
      </div>
      </div>
      <figcaption>
        <span className="k-moves">May still change villa</span>
        <span className="k-stays">Stays in this villa</span>
        {t.villas.some((v) => v.stays.some((s) => s.kind === "closed")) && <span className="k-closed">Closed or not in the pool</span>}
        {t.nights.some((n) => n.held) && <span className="k-held">Held back: a villa is free, but a longer stay over this night would have to change villa</span>}
      </figcaption>
    </figure>
  );
}

const CHANNELS = { live: ["success", "Platforms sell it"], observing: ["info", "Connected, nothing is sent yet"] } as const;

export default async function VillaTypesPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "channels.read")) return <Forbidden title="Channels are closed for your role" reason="Ask an administrator to open them." />;
  const organizationId = await requireOrgId();
  const [types, villas, pools, canWrite] = await Promise.all([
    safeQuery<TypeOverview[] | null>("sales-types.list", listTypeOverviews(organizationId), null, 15_000),
    safeQuery("sales-types.villas", poolableVillas(organizationId), []),
    safeQuery("sales-types.pools", listPools(organizationId), []),
    canManageEntity("channel"),
  ]);
  const inPools = await safeQuery("sales-types.pool-villas", typeMembers(requireDb(), pools.map((p) => ({ id: p.id, villaPoolId: p.id }))), []);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const busy = (except?: string) => Object.fromEntries((types ?? []).filter((t) => t.id !== except).flatMap((t) => t.villas.map((v) => [v.id, t.name])));
  const taken = busy();
  const free: TypePoolOption[] = pools
    .map((p) => ({ id: p.id, name: p.name, projectName: p.projectName, villaIds: [...new Set(inPools.filter((m) => m.salesTypeId === p.id).map((m) => m.villaId))] }))
    .filter((p) => p.villaIds.length > 1 && !p.villaIds.some((id) => taken[id]));
  const codes = (ids: string[]) => villas.filter((v) => ids.includes(v.id)).map((v) => v.code).join(", ");
  const create = canWrite && types && villas.length > 1 && <CreateTypeButton label="Sell a pool" villas={villas} pools={free} busy={taken} />;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/channels", label: "Channels" }}
        title="Pools"
        lead="Identical villas sold as one listing, like rooms in a hotel. The guest books the pool, the system picks one villa for the whole stay."
        actions={types && types.length > 0 && create}
      />
      <ChannelSectionNav current="types" />
      <DbStatusNotice />
      {!types ? (
        <p className="case-none text-danger" role="alert">
          The pools could not be read. Reload the page.
        </p>
      ) : types.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No pool is on sale yet" actions={create}>
          Until then every villa is its own listing. Put a pool on sale, and platforms get one listing with the number of villas free on each night.
        </WorkEmpty>
      ) : (
        <ul className="pools">
          {types.map((t) => {
            const [tone, text] = t.channels ? CHANNELS[t.channels] : (["neutral", "Not on platforms yet"] as const);
            const photo = photos[t.leadVillaId];
            return (
              <li key={t.id} className="work-card">
                <header>
                  <span className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined} aria-hidden />
                  <div className="who">
                    <h2>{t.name}</h2>
                    <p>
                      {t.project}, {t.villas.length} {t.villas.length === 1 ? "villa" : "villas"} {t.poolName ? `from the pool ${t.poolName}` : "chosen by hand"}
                      {t.startsOn && `, on sale from ${stayDay(t.startsOn)}`}
                    </p>
                  </div>
                  <Badge tone={tone}>{text}</Badge>
                  {canWrite && (
                    <div className="acts">
                      {t.channels && (
                        <Link href={`/dashboard/channels/connect/${t.id}`} className="btn btn-secondary">
                          Compare with platforms
                        </Link>
                      )}
                      <EditTypeButton
                        id={t.id}
                        fromPool={t.poolName !== null}
                        start={{ name: t.name, villaIds: t.villas.map((v) => v.id), leadVillaId: t.leadVillaId, settleDays: t.settleDays }}
                        choices={t.poolName !== null ? villas.filter((v) => t.villas.some((x) => x.id === v.id)) : villas.filter((v) => v.projectName === t.project)}
                        busy={busy(t.id)}
                      />
                    </div>
                  )}
                </header>
                {t.villas.length > 0 && <Nights t={t} />}
                <footer className="type-foot">
                  <p>
                    {t.settleDays === 0 ? "The villa may change until the day of arrival." : `The villa is final ${t.settleDays} ${t.settleDays === 1 ? "day" : "days"} before arrival.`} Until then bookings may move between these villas to fit one more guest.
                    {t.poolName && hasPermission(ctx, "finance.read") && (
                      <>
                        {" "}
                        Villas are added and taken out in <Link href="/dashboard/finance/pools" className="underline">Rental pools</Link>.
                      </>
                    )}
                  </p>
                  {canWrite && t.channels !== "live" && <EndTypeButton id={t.id} name={t.name} />}
                </footer>
              </li>
            );
          })}
        </ul>
      )}
      {canWrite && types && free.length > 0 && (
        <WorkCard title="Pools you could sell as one listing">
          <ul className="pool-ideas">
            {free.map((p) => (
              <li key={p.id}>
                <span className="shots" aria-hidden>
                  {p.villaIds.slice(0, 3).map((id) => (
                    <i key={id} style={photos[id] ? { backgroundImage: `url(${JSON.stringify(photos[id])})` } : undefined} />
                  ))}
                </span>
                <span className="who">
                  <b>{p.name}</b>
                  <small>
                    {p.projectName}: {codes(p.villaIds)}
                  </small>
                </span>
                <CreateTypeButton label="Sell as one listing" className="btn btn-secondary" villas={villas} pools={free} busy={taken} start={{ poolId: p.id }} />
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
