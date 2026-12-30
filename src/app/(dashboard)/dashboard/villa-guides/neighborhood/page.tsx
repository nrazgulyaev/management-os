import { MapPin } from "lucide-react";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { PlaceButton, RemoveButton } from "@/components/villa-guides/guide-forms";
import { PLACES, wordOf } from "@/components/villa-guides/kinds";
import { listNeighborhoodAdmin } from "@/features/villa-guides/services";
import { GuideHead, byPlace, loadGuidePlaces } from "../_parts";

export const metadata = { title: "Places nearby" };
export const dynamic = "force-dynamic";

const ORDER = Object.keys(PLACES);

export default async function GuideNearbyPage() {
  const [{ places, canWrite }, all] = await Promise.all([loadGuidePlaces(), listNeighborhoodAdmin()]);
  const rows = all.filter((r) => r.status === "active").sort((a, b) => a.sortOrder - b.sortOrder || ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  return (
    <div className="work">
      <GuideHead on="/neighborhood" title="Places nearby" lead="Where we send our own friends. Guests see the name, how far it is and a button to the map." actions={canWrite && <PlaceButton places={places} />} />
      {rows.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No places yet">
          Add a few restaurants, the nearest beach and a food shop. Five good places are better than fifty.
        </WorkEmpty>
      ) : (
        byPlace(rows, places).map((g) => (
          <WorkCard key={g.key} title={g.title} count={g.rows.length} note={g.note}>
            <ul className="near">
              {g.rows.map((r) => (
                <li key={r.id} data-off={!r.guestVisible || undefined}>
                  <div className="pic" style={r.imageUrl ? { backgroundImage: `url(${JSON.stringify(r.imageUrl)})` } : undefined}>
                    {!r.imageUrl && <MapPin aria-hidden />}
                    <span>{wordOf(PLACES, r.category)}</span>
                  </div>
                  <div className="txt">
                    <h3>{r.name}</h3>
                    <p className="far">{[r.distanceLabel, r.travelTimeLabel].filter(Boolean).join(", ") || r.address || "Distance is not set"}</p>
                    {r.descriptionMd && <p>{r.descriptionMd}</p>}
                    {!r.guestVisible && <StateDot tone="quiet">Hidden from guests</StateDot>}
                    <footer>
                      {r.googleMapsUrl ? (
                        <a href={r.googleMapsUrl} target="_blank" rel="noopener noreferrer">
                          On the map
                        </a>
                      ) : (
                        <span>No map link</span>
                      )}
                      {canWrite && (
                        <span className="acts">
                          <PlaceButton places={places} place={r} />
                          <RemoveButton kind="place" id={r.id} name={r.name} />
                        </span>
                      )}
                    </footer>
                  </div>
                </li>
              ))}
            </ul>
          </WorkCard>
        ))
      )}
    </div>
  );
}
