import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, SectionHeading } from "@/components/dashboard/primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyFieldButton } from "@/components/villas/copy-field-button";
import { ListingCardForm } from "@/components/villas/listing-card-form";
import { VillaPhotoUploader } from "@/components/villas/villa-photo-uploader";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listVillaPhotos } from "@/features/villas/get-villa-photos";
import { getListingCardView } from "@/features/villas/listing-card";
import type { CopyField } from "@/features/villas/listing-card-pure";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Listing card" };
export const dynamic = "force-dynamic";

const STATE: Record<CopyField["state"], { tone: "success" | "warning" | "neutral"; label: string }> = {
  same: { tone: "success", label: "Same" },
  differs: { tone: "warning", label: "Different" },
  unknown: { tone: "neutral", label: "Check on the platform" },
  empty: { tone: "neutral", label: "Not filled in here" },
};

export default async function VillaListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const [view, photos, canEdit] = await Promise.all([
    safeQuery("villa.listing", getListingCardView(organizationId, id), undefined),
    safeQuery("villa.listing.photos", listVillaPhotos(id), undefined),
    canManageEntity("villa"),
  ]);
  if (view === null) notFound();
  if (!view) {
    return (
      <Card padding="default">
        <p role="alert" className="m-0 text-sm text-ink">
          We could not load the listing card. Reload the page to try again.
        </p>
      </Card>
    );
  }

  return (
    <div className="max-w-[860px] min-w-0">
      <SectionHeading
        eyebrow={`Villas · ${view.villaName}`}
        title="Listing card"
        subtitle="One description of the villa, kept here. Platforms don't receive it automatically: copy each field into the platform yourself."
        actions={
          <>
            <Button asChild variant="secondary" className="h-11">
              <Link href={`/dashboard/villas/${id}/launch`}>Launch checklist</Link>
            </Button>
            <Button asChild variant="secondary" className="h-11">
              <Link href={`/dashboard/villas/${id}`}>Back to villa</Link>
            </Button>
          </>
        }
      />

      <section className="mb-6">
        {!photos ? (
          <Card padding="default">
            <p role="alert" className="m-0 text-sm text-ink">We could not load the photos. Reload the page to try again.</p>
          </Card>
        ) : canEdit ? (
          <VillaPhotoUploader villaId={id} photos={photos} />
        ) : (
          <Card padding="default">
            <p className="m-0 text-sm text-ink-secondary">{photos.length} photos.</p>
          </Card>
        )}
      </section>

      <Card padding="default" className="mb-6">
        {canEdit ? (
          <ListingCardForm villaId={id} card={view.card} />
        ) : (
          <p className="m-0 text-sm text-ink-secondary">You can read the listing card below. Changing it needs permission to edit villas.</p>
        )}
      </Card>

      <h2 className="display mb-3 text-[22px] font-normal">Copy to the platforms</h2>
      {view.platforms.length === 0 ? (
        <Card padding="default">
          <p className="m-0 text-sm text-ink-secondary">
            No platform listing is connected to this villa yet.{" "}
            <Link href="/dashboard/channels" className="underline">Connect a channel</Link> and its fields appear here.
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {view.platforms.map((p) => (
            <Card key={p.channel} padding="default">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="m-0 text-[15px] font-medium text-ink">{p.name}</h3>
                  <Badge tone={p.live ? "success" : "neutral"}>{p.live ? "Live" : "Not live yet"}</Badge>
                </div>
                {p.cabinetUrl && (
                  <Button asChild variant="secondary" className="h-11">
                    <a href={p.cabinetUrl} target="_blank" rel="noopener noreferrer">Open {p.name} ↗</a>
                  </Button>
                )}
              </div>
              <ul className="m-0 mt-3 list-none divide-y divide-line-soft p-0">
                {p.fields.map((f) => (
                  <li key={f.key} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1 basis-[220px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-label">{f.label}</span>
                        <Badge tone={STATE[f.state].tone}>{STATE[f.state].label}</Badge>
                      </div>
                      {f.value.trim() && (
                        <p className="mb-0 mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap text-sm text-ink [overflow-wrap:anywhere]">{f.value}</p>
                      )}
                      {f.platform !== null && (
                        <p className="mb-0 mt-1 text-xs text-ink-secondary [overflow-wrap:anywhere]">
                          {p.name} showed this title when the listing was chosen: “{f.platform}”
                        </p>
                      )}
                    </div>
                    {f.value.trim() && <CopyFieldButton label={f.label} value={f.value} />}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
