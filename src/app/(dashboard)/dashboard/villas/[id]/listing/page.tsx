import Link from "next/link";
import { notFound } from "next/navigation";
import { ChannelMark } from "@/components/channels/channel-mark";
import { StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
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

export const metadata = { title: "Text for the platforms" };
export const dynamic = "force-dynamic";

const STATE: Record<CopyField["state"], { tone: Tone; label: string }> = {
  same: { tone: "ok", label: "The same there" },
  differs: { tone: "warn", label: "Different there" },
  unknown: { tone: "quiet", label: "Check it there" },
  empty: { tone: "quiet", label: "Empty here" },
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
      <div className="work">
        <WorkHead crumb={{ href: `/dashboard/villas/${id}`, label: "Villa" }} title="Text for the platforms" />
        <p role="alert" className="case-none">
          The text did not load. Reload the page.
        </p>
      </div>
    );
  }

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: `/dashboard/villas/${id}`, label: view.villaName }}
        title="Text for the platforms"
        lead="One description of the villa lives here. The platforms do not get it by themselves: copy each part there."
        actions={
          <Link className="btn" href={`/dashboard/villas/${id}/launch`}>
            Before the first sale
          </Link>
        }
      />
      {!photos ? (
        <p role="alert" className="case-none">
          The photos did not load. Reload the page.
        </p>
      ) : (
        canEdit && <VillaPhotoUploader villaId={id} photos={photos} />
      )}
      {canEdit && (
        <div className="sheet-form">
          <WorkCard title="Description">
            <ListingCardForm villaId={id} card={view.card} />
          </WorkCard>
        </div>
      )}
      {view.platforms.length === 0 ? (
        <WorkCard title="Copy to the platforms">
          <p className="case-text">
            This villa is not on any platform yet. <Link href="/dashboard/channels">Connect a platform</Link>, and its fields appear here.
          </p>
        </WorkCard>
      ) : (
        view.platforms.map((p) => (
          <WorkCard
            key={p.channel}
            title={
              <span className="on-platform">
                <ChannelMark channel={p.channel} name={p.name} />
                {p.name}
              </span>
            }
            note={p.live ? "Guests can book there" : "Not on sale there yet"}
            aside={
              p.cabinetUrl && (
                <a className="btn" href={p.cabinetUrl} target="_blank" rel="noopener noreferrer">
                  Open {p.name}
                </a>
              )
            }
          >
            <ul className="stays launch copies">
              {p.fields.map((f) => (
                <li key={f.key}>
                  <div className="who">
                    <b>{f.label}</b>
                  </div>
                  <div className="said">
                    {f.value.trim() || "Nothing written yet"}
                    {f.platform !== null && <small>{`${p.name} showed: ${f.platform}`}</small>}
                  </div>
                  <StateDot tone={STATE[f.state].tone}>{STATE[f.state].label}</StateDot>
                  <div className="acts">{f.value.trim() && <CopyFieldButton label={f.label} value={f.value} />}</div>
                </li>
              ))}
            </ul>
          </WorkCard>
        ))
      )}
    </div>
  );
}
