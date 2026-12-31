import { Suspense } from "react";
import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CommonAreasForm } from "@/components/villa-care/common-areas-form";
import { NormsForm } from "@/components/villa-care/norms-form";
import { TeamWeek } from "@/components/villa-care/team-week";
import { CareRulesForm } from "@/components/villa-care/care-rules-form";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getNext14NightsTimeline } from "@/features/bookings/bookings-cabinet-queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import type { CareRules } from "@/features/villa-care/actions";
import { listCommonAreas } from "@/features/villa-care/common-areas";
import { listCarePlans } from "@/features/villa-care/board";
import { CARE, CARE_KINDS } from "@/features/villa-care/care-plan";
import { daysOf } from "@/features/villa-care/rhythm";
import { listTeamDaysOff } from "@/features/operations/team-week";
import { DEFAULT_NORMS } from "@/features/operations/workday-pure";
import { loadWorkNorms } from "@/features/operations/work-norms";
import { getDb } from "@/lib/db/client";
import { baliDate } from "@/lib/stay-dates";

/** How often AC, pool and garden are looked after; the bookings calendar finds the days. */

export const metadata = { title: "Villa care" };
export const dynamic = "force-dynamic";

export default async function VillaCarePage() {
  const organizationId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const db = getDb();
  const [villas, plans, complexes, { saved: _saved, ...norms }, staff] = await Promise.all([getNext14NightsTimeline(baliDate(), 1), db ? listCarePlans(db, organizationId) : [], db ? listCommonAreas(db, organizationId) : [], db ? loadWorkNorms(db, organizationId) : { ...DEFAULT_NORMS, saved: false }, listTeamDaysOff(organizationId)]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.villaId)).catch((): Record<string, string> => ({}));

  const rules = Object.fromEntries(
    CARE_KINDS.map((kind) => {
      const mine = plans.filter((p) => p.kind === kind);
      const first = mine[0];
      return [
        kind,
        {
          everyDays: first ? daysOf(first) : CARE[kind].everyDays,
          minutes: first?.durationMinutes ?? CARE[kind].minutes,
          withGuests: first ? first.canBeDoneWhileOccupied && ["none", "low"].includes(first.guestDisruptionLevel) : CARE[kind].withGuests,
          // The first time every villa is ticked: it is quicker to take one off.
          villaIds: plans.length === 0 ? villas.map((v) => v.villaId) : mine.filter((p) => p.status === "active").map((p) => p.villaId),
        },
      ];
    }),
  ) as CareRules;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Villa care"
        lead="How often each villa is looked after and how much one person does in a day. The calendar finds the days: empty villas first, then the hours between two stays."
      />
      {villas.length === 0 ? (
        <WorkEmpty
          title="Care starts with a villa"
          actions={
            <Link href="/dashboard/villas" className="btn btn-primary">
              Add a villa
            </Link>
          }
        >
          Once a villa is here, choose how often its AC, pool and garden need work.
        </WorkEmpty>
      ) : hasPermission(ctx, "maintenance_intelligence.write") ? (
        <>
        <WorkCard title="The team in the next 7 days">
          <Suspense fallback={<p className="tw-none">Counting the days of the team…</p>}>
            <TeamWeek />
          </Suspense>
        </WorkCard>
        <WorkCard title="What one person does in a day" note="For cleaning, pools and gardens alike. When the work does not fit, the guest who arrives comes first and the managers are told ahead.">
          <NormsForm initial={norms} staff={staff} />
        </WorkCard>
        {complexes.length > 0 && (
          <WorkCard title="Common areas" note="The gardener gets a task on the phone for the start of the day, nothing on a day off. A visit nobody started moves to the next day.">
            <CommonAreasForm complexes={complexes.map((c) => ({ id: c.id, name: c.name, everyDays: c.everyDays ?? 1 }))} />
          </WorkCard>
        )}
        <WorkCard title="Rules for all villas" note="Take the tick off where a villa has no pool or garden.">
          <CareRulesForm initial={rules} villas={villas.map((v) => ({ id: v.villaId, code: v.villaCode, name: v.villaName, photo: photos[v.villaId] }))} />
        </WorkCard>
        </>
      ) : (
        <WorkEmpty title="Your role cannot change these rules">Ask the operations manager to change how often the villas are looked after.</WorkEmpty>
      )}
    </div>
  );
}
