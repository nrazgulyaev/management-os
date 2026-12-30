import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { listAdminSnapshots } from "@/features/direct-booking/guest-messages";
import { staysOfHolds } from "@/features/direct-booking/services";
import { stageSaid } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";
import { CRUMB, Groups, HOME, StayRow, stayWhen } from "../_rows";

export const metadata = { title: "What guests see" };
export const dynamic = "force-dynamic";

const GOOD = ["deposit_confirmed", "approved", "confirmed", "in_house"];
const OVER = ["completed", "expired", "cancelled", "rejected"];

export default async function GuestStatusOverviewPage() {
  const organizationId = await requireOrgId();
  const pages = await listAdminSnapshots();
  const stays = await staysOfHolds(organizationId, pages.map((p) => p.holdId));
  const photos = await getVillaHeroUrls([...new Set([...stays.values()].map((s) => s.villaId))]).catch((): Record<string, string> => ({}));
  const inStage = (stages: string[]) => pages.filter((p) => stages.includes(p.publicStage));
  const wait = pages.filter((p) => !GOOD.includes(p.publicStage) && !OVER.includes(p.publicStage));

  const line = (list: typeof pages) =>
    list.map((p) => {
      const s = stays.get(p.holdId);
      return (
        <StayRow
          key={p.id}
          photo={s && photos[s.villaId]}
          code={s?.code ?? null}
          href={`${HOME}/guest-status/${p.id}`}
          title={s?.guest ?? p.villaLabel ?? "Guest without a name"}
          sub={[s?.guest && s.villa, s && stayWhen(s)].filter(Boolean).join(", ")}
          main={p.headline}
          mainSub={`Changed ${stayMoment(p.updatedAt)}`}
          said={stageSaid(p.publicStage)}
          past={OVER.includes(p.publicStage)}
        />
      );
    });

  return (
    <div className="work">
      <WorkHead crumb={CRUMB} title="What guests see" lead="Every guest with a direct booking has a page of the stay. Here is what it says now." />
      {pages.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No guest pages yet">
          The page is made when a guest holds dates. It shows the state of the booking and the payment.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Pages open", value: pages.length - inStage(OVER).length, sub: `${pages.length} in all` }}
            rest={[
              { label: "Confirmed", value: inStage(["confirmed", "in_house"]).length, sub: "The guest is coming" },
              { label: "Payment needed", value: inStage(["deposit_required"]).length, sub: "The guest has to pay" },
              { label: "Waiting for you", value: inStage(["request_submitted", "under_review", "deposit_pending_confirmation"]).length, sub: "Answer or check the payment" },
              { label: "Failed", value: inStage(["failed"]).length, sub: "Look at these first", tone: inStage(["failed"]).length > 0 ? "danger" : undefined },
            ]}
          />
          <WorkCard title="Pages" count={pages.length} note={pages.length === 200 ? "The newest 200 are shown." : undefined}>
            <Groups
              groups={[
                { title: "In progress", rows: line(wait) },
                { title: "Agreed", rows: line(inStage(GOOD)) },
                { title: "Over", rows: line(inStage(OVER)), folded: true },
              ]}
            />
          </WorkCard>
        </>
      )}
    </div>
  );
}
