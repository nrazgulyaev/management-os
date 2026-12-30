import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { RatingList } from "@/components/service-fulfilment/rating-list";
import { listGuestServiceRatings } from "@/features/service-fulfilment/services";

export const metadata = { title: "What guests say about services" };
export const dynamic = "force-dynamic";

export default async function RatingsPage() {
  const rows = await listGuestServiceRatings({ limit: 200 });
  const counted = rows.filter((r) => r.rating.status === "published");
  const average = counted.length > 0 ? counted.reduce((n, r) => n + r.rating.rating, 0) / counted.length : null;
  const low = counted.filter((r) => r.rating.rating <= 3);
  const look = rows.filter((r) => r.rating.status === "flagged");
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/service-fulfilment", label: "Who does the work" }} title="What guests say" lead="After a service is done, the guest can rate it on their stay page." />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No ratings yet">
          Mark jobs as done. The guest then sees five stars and a line for a few words.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "On average", value: average === null ? "None" : `${average.toFixed(1)} of 5`, sub: `${counted.length} ${counted.length === 1 ? "rating counts" : "ratings count"}`, share: average === null ? undefined : average / 5 }}
            rest={[
              { label: "Three stars or less", value: low.length, sub: low.length > 0 ? "Worth a call to the guest" : "Nobody is unhappy", tone: low.length > 0 ? "warn" : undefined },
              { label: "To look into", value: look.length, sub: look.length > 0 ? "Marked by the team" : "Nothing is marked" },
            ]}
          />
          {look.length > 0 && (
            <WorkCard title="To look into" count={look.length}>
              <RatingList rows={look} acts />
            </WorkCard>
          )}
          <WorkCard title="All ratings" count={rows.length - look.length}>
            <RatingList rows={rows.filter((r) => r.rating.status !== "flagged")} acts />
          </WorkCard>
        </>
      )}
    </div>
  );
}
