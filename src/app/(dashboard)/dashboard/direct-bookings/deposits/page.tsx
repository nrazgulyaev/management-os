import { AccessForbidden } from "@/components/auth/access-forbidden";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ExpireDepositNowButton } from "@/components/direct-booking/reconcile-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDepositMetrics, listDirectBookingDeposits } from "@/features/direct-booking/deposits";
import { staysOfHolds } from "@/features/direct-booking/services";
import { ATTENTION_HELP, moneyState, type AttentionReason } from "@/features/direct-booking/stay-money-pure";
import { dot, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { safeQuery } from "@/lib/development/safe-query";
import { stayMoment } from "@/lib/stay-dates";
import { CRUMB, Groups, HOME, LinkBack, StayRow } from "../_rows";

export const metadata = { title: "Payments of direct bookings" };
export const dynamic = "force-dynamic";

const STATES = ["draft", "pending", "requires_action", "paid", "manually_marked_paid", "failed", "expired", "cancelled", "refunded"] as const;
type State = (typeof STATES)[number];
const OPEN = ["draft", "pending", "requires_action"];
const PAID = ["paid", "manually_marked_paid"];

export default async function DepositsPage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const asked = (await searchParams)?.status;
  const status = STATES.includes(asked as State) ? (asked as State) : undefined;
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.deposit.read")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const canClose = hasPermission(ctx, "direct_booking.deposit.expire");
  const organizationId = await requireOrgId();
  const [found, m] = await Promise.all([
    safeQuery("deposits.list", listDirectBookingDeposits({ status, limit: 200, organizationId }), null, 8000),
    safeQuery("deposits.sums", getDepositMetrics(organizationId), null, 8000),
  ]);
  const rows = found ?? [];
  const stays = await staysOfHolds(organizationId, rows.map((r) => r.deposit.holdId)).catch(() => new Map() as Awaited<ReturnType<typeof staysOfHolds>>);
  const photos = await getVillaHeroUrls([...new Set([...stays.values()].map((s) => s.villaId))]).catch((): Record<string, string> => ({}));

  const line = (keep: (d: (typeof rows)[number]["deposit"]) => boolean) =>
    rows
      .filter((r) => keep(r.deposit))
      .map(({ deposit: d, returnedMinor }) => {
        const s = d.holdId ? stays.get(d.holdId) : undefined;
        const lab = moneyState({ status: d.status, attention: d.attention, returnedMinor });
        const open = OPEN.includes(d.status);
        const late = open && !!d.expiresAt && d.expiresAt.getTime() <= Date.now();
        return (
          <StayRow
            key={d.id}
            photo={s && photos[s.villaId]}
            code={s?.code ?? null}
            href={`${HOME}/deposits/${d.id}`}
            title={s?.guest ?? s?.villa ?? d.depositCode}
            sub={d.attention ? ATTENTION_HELP[d.attention as AttentionReason]?.title : [s?.guest && s.villa, d.depositCode].filter(Boolean).join(", ")}
            main={sum(d.amountMinor, d.currency)}
            mainSub={
              returnedMinor > 0n
                ? `${sum(returnedMinor, d.currency)} returned`
                : d.paidAt
                  ? `Paid ${stayMoment(d.paidAt)}`
                  : open && d.expiresAt
                    ? `${late ? "Time ran out" : "Pay until"} ${stayMoment(d.expiresAt)}`
                    : `Opened ${stayMoment(d.createdAt)}`
            }
            late={!!d.attention}
            said={{ label: lab.label, tone: dot(lab.tone) }}
            past={["expired", "cancelled", "refunded", "failed"].includes(d.status) && !d.attention}
            menu={open && canClose ? <ExpireDepositNowButton id={d.id} /> : undefined}
          />
        );
      });

  const help = rows.filter((r) => r.deposit.attention).length;
  return (
    <div className="work">
      <WorkHead crumb={CRUMB} title="Payments" lead="What guests paid for direct bookings, online or marked by the team, and what went back." />
      {status && <LinkBack href={`${HOME}/deposits`}>Show all payments</LinkBack>}
      {found === null ? (
        <p role="alert" className="work-card case-none">
          The list could not be loaded. Reload the page.
        </p>
      ) : rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title={status ? "Nothing here" : "No payments yet"}>
          A payment opens when a guest sends a request, or when you make a payment link on the request.
        </WorkEmpty>
      ) : (
        <>
          {m && (
            <FigureStrip
              lead={{
                label: "Received",
                value: <span className="figs-words">{m.collected[0] ? sum(m.collected[0].minor, m.collected[0].currency) : "Nothing yet"}</span>,
                sub: m.collected.length > 1 ? `and ${m.collected.slice(1).map((c) => sum(c.minor, c.currency)).join(", ")}` : "Without what was returned",
              }}
              rest={[
                { label: "Need a person", value: help, sub: help > 0 ? "Paid, but no booking" : "Nothing to sort out", tone: help > 0 ? "danger" : undefined },
                { label: "Not paid yet", value: m.pending, sub: "Links are open" },
                { label: "Paid", value: m.paid + m.manuallyMarkedPaid, sub: `${m.paid} online, ${m.manuallyMarkedPaid} marked by the team` },
                { label: "Did not go through", value: m.failed, sub: "Failed or ran out of time" },
              ]}
            />
          )}
          <WorkCard title="Payments" count={rows.length} note={rows.length === 200 ? "The newest 200 are shown." : undefined}>
            <Groups
              groups={[
                { title: "Need a person", rows: line((d) => !!d.attention) },
                { title: "Not paid yet", rows: line((d) => !d.attention && OPEN.includes(d.status)) },
                { title: "Paid", rows: line((d) => !d.attention && PAID.includes(d.status)) },
                { title: "Closed without money", rows: line((d) => !d.attention && !OPEN.includes(d.status) && !PAID.includes(d.status)), folded: !status },
              ]}
            />
          </WorkCard>
        </>
      )}
    </div>
  );
}
