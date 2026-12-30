import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ReconcilePendingButton } from "@/components/direct-booking/reconcile-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getReconciliationMetrics, listDirectBookingFinanceLinks } from "@/features/direct-booking/finance-reconciliation";
import { staysOfHolds } from "@/features/direct-booking/services";
import { incomeSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";
import { CRUMB, Groups, HOME, LinkBack, StayRow } from "../_rows";

export const metadata = { title: "Income of direct bookings" };
export const dynamic = "force-dynamic";

const STATES = ["pending", "posted", "skipped_no_booking", "skipped_locked_period", "failed", "reversed"] as const;
type State = (typeof STATES)[number];

export default async function ReconciliationHub({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const asked = (await searchParams)?.status;
  const status = STATES.includes(asked as State) ? (asked as State) : undefined;
  const organizationId = await requireOrgId();
  const [ctx, m, rows] = await Promise.all([getCurrentUserContext(), getReconciliationMetrics(organizationId), listDirectBookingFinanceLinks(organizationId, { status, limit: 200 })]);
  const canWrite = hasPermission(ctx, "direct_booking.reconcile.write");
  const stays = await staysOfHolds(organizationId, rows.map((r) => r.link.holdId));
  const photos = await getVillaHeroUrls([...new Set([...stays.values()].map((s) => s.villaId))]).catch((): Record<string, string> => ({}));

  const line = (states: string[]) =>
    rows
      .filter((r) => states.includes(r.link.status))
      .map(({ link: l, bookingCode }) => {
        const s = l.holdId ? stays.get(l.holdId) : undefined;
        return (
          <StayRow
            key={l.id}
            photo={s && photos[s.villaId]}
            code={s?.code ?? null}
            href={`${HOME}/reconciliation/${l.id}`}
            title={s?.guest ?? s?.villa ?? l.linkCode}
            sub={[s?.guest && s.villa, bookingCode && `booking ${bookingCode}`].filter(Boolean).join(", ")}
            main={sum(l.grossAmountMinor, l.currency)}
            mainSub={l.balanceDueMinor > 0n ? `${sum(l.balanceDueMinor, l.currency)} still to pay` : l.postedAt ? `Added ${stayMoment(l.postedAt)}` : "Paid in full"}
            said={incomeSaid(l.status)}
            past={l.status === "reversed"}
          />
        );
      });

  return (
    <div className="work">
      <WorkHead crumb={CRUMB} title="Income in statements" lead="Paid direct bookings go into the owner's monthly statement by themselves. Here you see what got there and what did not." actions={canWrite && <ReconcilePendingButton />} />
      {status && <LinkBack href={`${HOME}/reconciliation`}>Show everything</LinkBack>}
      {rows.length === 0 && m.unposted === 0 ? (
        <WorkEmpty photo="villa-courtyard" title={status ? "Nothing here" : "No income to show yet"}>
          When a request becomes a booking and the payment arrives, its income appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Not added yet", value: m.unposted, sub: m.unposted > 0 ? "Booked, but not in a statement" : "No booked stay is missing" }}
            rest={[
              { label: "In statements", value: m.posted, sub: "Bookings" },
              { label: "Month is closed", value: m.skippedLocked, sub: "Open the month to add them", tone: m.skippedLocked > 0 ? "warn" : undefined },
              { label: "Did not work", value: m.failed, sub: m.failed > 0 ? "Open them to see why" : "No errors", tone: m.failed > 0 ? "danger" : undefined },
              { label: "Guests still owe", value: <span className="figs-words">{sum(m.totalBalanceDueMinor, m.currency)}</span>, sub: "For the added bookings" },
            ]}
          />
          <WorkCard title="Income" count={rows.length || undefined} aside={<Link href="/dashboard/owner-intelligence/bookings">Bookings as owners see them</Link>}>
            {rows.length === 0 ? (
              <p className="case-none">Nothing was added yet.</p>
            ) : (
              <Groups
                groups={[
                  { title: "Look at these", rows: line(["failed", "skipped_locked_period"]) },
                  { title: "Waiting", rows: line(["pending", "skipped_no_booking"]) },
                  { title: "In the statement", rows: line(["posted"]) },
                  { title: "Taken back", rows: line(["reversed"]), folded: !status },
                ]}
              />
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
