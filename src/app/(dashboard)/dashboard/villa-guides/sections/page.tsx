import { MarkdownBlock } from "@/components/stay/markdown-block";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { PageButton, RemoveButton } from "@/components/villa-guides/guide-forms";
import { PAGES, wordOf } from "@/components/villa-guides/kinds";
import { listGuideSectionsAdmin } from "@/features/villa-guides/services";
import { stayMoment } from "@/lib/stay-dates";
import { GuideHead, byPlace, loadGuidePlaces } from "../_parts";

export const metadata = { title: "Pages of the villa guide" };
export const dynamic = "force-dynamic";

const ORDER = Object.keys(PAGES);

export default async function GuidePagesPage({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const [{ add }, { places, canWrite }, all] = await Promise.all([searchParams, loadGuidePlaces(), listGuideSectionsAdmin()]);
  const rows = all.filter((r) => r.status === "active").sort((a, b) => a.sortOrder - b.sortOrder || ORDER.indexOf(a.sectionKey) - ORDER.indexOf(b.sectionKey));
  return (
    <div className="work">
      <GuideHead on="/sections" title="Pages of the guide" lead="Write once for the whole complex. If one villa is different, write its own page and guests of that villa read it instead." actions={canWrite && <PageButton places={places} startOpen={add === "1"} />} />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nothing is written yet">
          Start with how to arrive and the house rules. These two are what guests open first.
        </WorkEmpty>
      ) : (
        byPlace(rows, places).map((g) => (
          <WorkCard key={g.key} title={g.title} count={g.rows.length} note={g.note}>
            <ul className="guide-pages">
              {g.rows.map((r) => (
                <li key={r.id} data-off={!r.guestVisible || undefined}>
                  <small>{wordOf(PAGES, r.sectionKey)}</small>
                  <h3>{r.title}</h3>
                  <div className="text">{r.bodyMd ? <MarkdownBlock source={r.bodyMd} /> : <p>No text yet.</p>}</div>
                  <footer>
                    {r.guestVisible ? <span>Changed {stayMoment(r.updatedAt)}</span> : <StateDot tone="quiet">Hidden from guests</StateDot>}
                    {canWrite && (
                      <span className="acts">
                        <PageButton places={places} page={r} />
                        <RemoveButton kind="page" id={r.id} name={r.title} />
                      </span>
                    )}
                  </footer>
                </li>
              ))}
            </ul>
          </WorkCard>
        ))
      )}
    </div>
  );
}
