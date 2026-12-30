import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import Link from "next/link";
import { DetailPageHero } from "@/components/ui/primitives";
import { StatusPill } from "@/components/ui/status-pill";
import { Badge } from "@/components/ui/badge";
import { SourceBadge } from "@/components/ui/source-badge";
import { Button } from "@/components/ui/button";
import { ArchiveButton } from "@/components/admin/archive-button";
import { Pencil, CalendarDays, ListChecks, Images } from "lucide-react";
import { acOfVillas } from "@/features/villas/ac";
import { acText } from "@/features/villas/ac-pure";
import { getDb } from "@/lib/db/client";
import { getVillaById } from "@/features/villas/services";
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
  const db = getDb();
  const ac = (db && villa.source === "db" ? (await acOfVillas(db, [villa.id])).get(villa.id) : undefined) ?? [];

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

  return (
    <div className="flex flex-col gap-10">
      <DetailPageHero
        breadcrumbs={[
          { label: "Portfolio", href: "/dashboard" },
          { label: "Villas", href: "/dashboard/villas" },
          { label: villa.name ?? villa.unitCode },
        ]}
        eyebrow={villa.projectName}
        title={villa.name ?? villa.unitCode}
        description={`${villa.unitCode} · ${villa.bedrooms} bedrooms · ${villa.managementModel}`}
        statusRow={
          <>
            <SourceBadge source={villa.source} />
            <StatusPill status={villa.status} />
          </>
        }
        actions={
          <>
            {villa.source === "db" && (
              <ArchiveButton
                id={villa.id}
                action={
                  villa.status === "archived" ? unarchiveVillaAction : archiveVillaAction
                }
                archived={villa.status === "archived"}
              />
            )}
            {villa.source === "db" && (
              <>
                <Button asChild variant="accent" className="h-11">
                  <Link href={`/dashboard/villas/${villa.id}/launch`}>
                    <ListChecks className="w-4 h-4" strokeWidth={1.75} />
                    Launch checklist
                  </Link>
                </Button>
                <Button asChild variant="secondary" className="h-11">
                  <Link href={`/dashboard/villas/${villa.id}/listing`}>
                    <Images className="w-4 h-4" strokeWidth={1.75} />
                    Listing card
                  </Link>
                </Button>
              </>
            )}
            <Button asChild variant="secondary">
              <Link href={`/dashboard/villas/${villa.id}/availability`}>
                <CalendarDays className="w-4 h-4" strokeWidth={1.75} />
                Availability
              </Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={`/dashboard/villas/${villa.id}/edit`}>
                <Pencil className="w-4 h-4" strokeWidth={1.75} />
                Edit
              </Link>
            </Button>
          </>
        }
        summaryStrip={[
          { label: "Bedrooms", value: villa.bedrooms.toString() },
          { label: "Bathrooms", value: villa.bathrooms?.toString() ?? "—" },
          {
            label: "Built area",
            value: villa.builtAreaSqm ? `${villa.builtAreaSqm} m²` : "—",
          },
          {
            label: "Nightly · USD",
            value:
              villa.currentNightlyRateUsd !== null
                ? `$${villa.currentNightlyRateUsd.toLocaleString()}`
                : "—",
          },
        ]}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Villa area" value={villa.builtAreaSqm ? `${villa.builtAreaSqm} m²` : "Not entered"} />
        <Stat label="Air conditioners" value={acText(ac) ?? "Not counted"} />
        <Stat label="Bathrooms" value={villa.bathrooms?.toString() ?? "—"} />
        <Stat label="Land area" value={villa.landAreaSqm ? `${villa.landAreaSqm} m²` : "—"} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Pool area" value={villa.poolAreaSqm ? `${villa.poolAreaSqm} m²` : "—"} />
        <Stat label="View" value={humanize(villa.viewType) ?? "—"} />
        <Stat
          label="Nightly · USD"
          value={
            villa.currentNightlyRateUsd !== null
              ? `$${villa.currentNightlyRateUsd.toLocaleString()}`
              : "—"
          }
        />
        <Stat
          label="Owner-visible"
          value={
            villa.ownerVisible ? (
              <Badge tone="success">Visible</Badge>
            ) : (
              <Badge tone="neutral">Hidden</Badge>
            )
          }
        />
      </div>

      {villa.source === "db" && (
        <MarketSignalCard area={signalArea} enabled={signalEnabled} signal={signal} />
      )}

      <div className="rounded-md border border-line-soft bg-surface p-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-label">Location</span>
          {villa.coordinates ? (
            <>
              <span className="text-xs text-ink-secondary tabular-nums">
                {formatCoordinates(villa.coordinates)}
              </span>
              <a
                className="text-xs underline text-ink hover:text-accent"
                href={googleMapsUrl(villa.coordinates)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open in Google Maps
              </a>
              <a
                className="text-xs underline text-ink hover:text-accent"
                href={googleDirectionsUrl(villa.coordinates)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Directions
              </a>
            </>
          ) : null}
        </div>
        {villa.coordinates ? (
          <iframe
            title={`Map · ${villa.name ?? villa.unitCode}`}
            src={osmEmbedUrl(villa.coordinates)}
            className="mt-3 w-full h-[320px] rounded-md border border-line-soft"
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        ) : (
          <p className="text-sm text-ink-secondary mt-1.5">
            No location yet.{" "}
            <Link
              className="underline text-ink hover:text-accent"
              href={`/dashboard/villas/${villa.id}/edit`}
            >
              Add coordinates
            </Link>{" "}
            to show a map, give staff directions, and let the field app check
            that photos and check-ins are taken on site.
          </p>
        )}
      </div>

      <div className="rounded-md border border-line-soft bg-muted/30 p-5">
        <span className="text-label">Related</span>
        <p className="text-sm text-ink-secondary mt-1.5 leading-relaxed">
          Jump to the operational surfaces that touch this villa — its bookings
          and availability, the owner statements and reserve ledger it rolls
          into, and the shared document library.
        </p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
          <Link
            className="text-xs underline text-ink hover:text-accent"
            href={`/dashboard/bookings?villa=${villa.id}`}
          >
            View bookings
          </Link>
          <Link
            className="text-xs underline text-ink hover:text-accent"
            href={`/dashboard/villas/${villa.id}/availability`}
          >
            View availability
          </Link>
          <Link
            className="text-xs underline text-ink hover:text-accent"
            href="/dashboard/finance/statements"
          >
            Owner statements
          </Link>
          <Link
            className="text-xs underline text-ink hover:text-accent"
            href="/dashboard/finance/reserves"
          >
            Reserve ledger
          </Link>
          <Link
            className="text-xs underline text-ink hover:text-accent"
            href="/dashboard/documents"
          >
            Document library
          </Link>
          <Link
            className="text-xs underline text-ink hover:text-accent"
            href={`/dashboard/projects/${villa.projectSlug}`}
          >
            Back to project
          </Link>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md border border-line-soft bg-surface p-4">
      <div className="text-label">{label}</div>
      <div className="mt-1.5 text-sm text-ink">{value}</div>
    </div>
  );
}
