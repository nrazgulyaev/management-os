import { humanize, showDate } from "@/lib/display";
import { notFound } from "next/navigation";
import Link from "next/link";
import { DateTile, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { SourceBadge } from "@/components/ui/source-badge";
import { ArchiveButton } from "@/components/admin/archive-button";
import { getVillaById, listVillaStays, shownState, villasWithGuests } from "@/features/villas/services";
import { listVillaPhotos } from "@/features/villas/get-villa-photos";
import { VILLA_STATE } from "@/features/villas/state-words";
import { poolsOfVillas } from "@/features/villa-pools/of-villas";
import { acOfVillas } from "@/features/villas/ac";
import { acText } from "@/features/villas/ac-pure";
import { getDb } from "@/lib/db/client";
import { baliDate } from "@/lib/stay-dates";
import { archiveVillaAction, unarchiveVillaAction } from "@/features/villas/actions";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { requireOrgId } from "@/features/auth/require-org";
import { MarketSignalCard } from "@/components/market-signal/market-signal-card";
import { getLatestAreaSignal, getVillaArea, marketSignalUrl } from "@/lib/market-signal/server/market-signal";
import {
  formatCoordinates,
  googleDirectionsUrl,
  googleMapsUrl,
  osmEmbedUrl,
} from "@/features/villas/geo";

export const metadata = { title: "Villa" };
export const dynamic = "force-dynamic";

export default async function VillaDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const villa = await getVillaById(id);
  if (!villa) notFound();

  // External rental-demand signal for the villa's area (org-scoped lookup).
  let signalArea: Awaited<ReturnType<typeof getVillaArea>> = null;
  let signal: Awaited<ReturnType<typeof getLatestAreaSignal>> = null;
  const signalEnabled = marketSignalUrl() !== null;
  if (villa.source === "db") {
    try {
      signalArea = await getVillaArea(await requireOrgId(), villa.id);
      signal = signalEnabled && signalArea ? await getLatestAreaSignal(signalArea) : null;
    } catch {
      signalArea = null;
    }
  }

  const name = villa.name ?? villa.unitCode;
  const real = villa.source === "db";
  const [photos, near, withGuests] = real
    ? await Promise.all([listVillaPhotos(villa.id).catch(() => []), listVillaStays(villa.id).catch(() => []), villasWithGuests()])
    : [[], [], new Set<string>()];
  const db = getDb();
  const ac = (db && real ? (await acOfVillas(db, [villa.id])).get(villa.id) : undefined) ?? [];
  const pool = real ? (await poolsOfVillas([villa.id])).get(villa.id) : null;
  const state = VILLA_STATE[shownState(villa, withGuests)];
  const today = baliDate();
  const path = `/dashboard/villas/${villa.id}`;
  const area = (n: number | null) => (n ? `${n} m²` : "Not filled in");

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/villas", label: "Villas" }}
        title={name}
        lead={`${name !== villa.unitCode ? `${villa.unitCode}, ` : ""}${villa.projectName}`}
        actions={
          <>
            <SourceBadge source={villa.source} />
            {real && <ArchiveButton id={villa.id} action={villa.status === "archived" ? unarchiveVillaAction : archiveVillaAction} archived={villa.status === "archived"} entityName={name} />}
            <Link href={`${path}/edit`} className="btn btn-secondary">
              Edit
            </Link>
            <Link href={`${path}/availability`} className="btn btn-primary">
              Calendar
            </Link>
          </>
        }
      />

      <section className="villa-top" data-photos={Math.min(photos.length, 3)}>
        <div className="pics">
          {photos.slice(0, 3).map((p) => (
            <div key={p.id} style={{ backgroundImage: `url(${JSON.stringify(p.url)})` }} role="img" aria-label={p.caption ?? `${name}, photo`} />
          ))}
          {photos.length === 0 && (
            <div className="none">
              <p>No photos yet</p>
              {real && <Link href={`${path}/listing`}>Add photos</Link>}
            </div>
          )}
        </div>
        <div className="say">
          <StateDot tone={state?.tone ?? "quiet"}>{state?.label ?? villa.status}</StateDot>
          <strong>{villa.currentNightlyRateUsd !== null ? `$${villa.currentNightlyRateUsd.toLocaleString("en-US")}` : "No price"}</strong>
          <p>{villa.currentNightlyRateUsd !== null ? "starting price a night" : "Add it any time in Edit, or set prices in Prices."}</p>
          <dl>
            <div>
              <dt>Bedrooms</dt>
              <dd>{villa.bedrooms}</dd>
            </div>
            <div>
              <dt>Bathrooms</dt>
              <dd>{villa.bathrooms ?? "Not set"}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="Stays" note="Now and next" aside={<Link href={`/dashboard/bookings?villa=${villa.id}`}>All bookings</Link>}>
            {near.length === 0 ? (
              <p className="case-none">No stays ahead.</p>
            ) : (
              <ul className="stays talks">
                {near.map((b) => (
                  <li key={b.id}>
                    <DateTile iso={b.checkIn} />
                    <div className="who">
                      <Link href={`/dashboard/bookings/${b.id}`}>{b.guest ?? "Guest without a name"}</Link>
                      <small>
                        until {showDate(b.checkOut)}, {b.nights} {b.nights === 1 ? "night" : "nights"}
                      </small>
                    </div>
                    <StateDot tone={b.checkIn <= today ? "ok" : "quiet"}>{b.checkIn < today ? "Staying" : b.checkIn === today ? "Arrives today" : "Booked"}</StateDot>
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>

          <WorkCard
            title="Where it is"
            note={villa.coordinates ? formatCoordinates(villa.coordinates) : undefined}
            aside={
              villa.coordinates ? (
                <>
                  <a href={googleMapsUrl(villa.coordinates)} target="_blank" rel="noopener noreferrer">
                    Google Maps
                  </a>
                  <a href={googleDirectionsUrl(villa.coordinates)} target="_blank" rel="noopener noreferrer">
                    Route
                  </a>
                </>
              ) : undefined
            }
          >
            {villa.coordinates ? (
              <iframe title={`Map, ${name}`} src={osmEmbedUrl(villa.coordinates)} className="villa-map" loading="lazy" referrerPolicy="no-referrer" />
            ) : (
              <p className="case-none">
                No place on the map yet. Staff get a route, and the field app can check that photos are taken at the villa. <Link href={`${path}/edit`}>Add the place</Link>
              </p>
            )}
          </WorkCard>

          {signalEnabled && real && <MarketSignalCard area={signalArea} enabled={signalEnabled} signal={signal} />}
        </main>
        <aside className="case-rail">
          {real && (
            <WorkCard title="Prepare for guests">
              <ul className="villa-ways">
                <li>
                  <Link href={`${path}/launch`}>What is left before launch</Link>
                </li>
                <li>
                  <Link href={`${path}/listing`}>Photos and text for the site</Link>
                </li>
                <li>
                  <Link href="/dashboard/villa-guides">House guides</Link>
                </li>
                <li>
                  <Link href={`/dashboard/projects/${villa.projectSlug}`}>{villa.projectName}</Link>
                </li>
              </ul>
            </WorkCard>
          )}
          <WorkCard title="Details">
            <dl className="case-facts">
              {(
                [
                  ["House", area(villa.builtAreaSqm)],
                  ["Air conditioners", acText(ac) ?? "Not counted"],
                  ["Land", area(villa.landAreaSqm)],
                  ["Pool", area(villa.poolAreaSqm)],
                  ["View", villa.viewType ? humanize(villa.viewType) : "Not filled in"],
                  ["Income", pool ? `Shared in the pool ${pool.name}` : "Stays with its owner"],
                  ["Owner's cabinet", villa.ownerVisible ? "Shown" : "Hidden"],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </WorkCard>
        </aside>
      </div>
    </div>
  );
}
