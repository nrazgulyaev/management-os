import { humanize } from "@/lib/display";
import Link from "next/link";
import { Card, HandoffBadge, Kpi } from "@/components/dashboard/primitives";
import { listArrivals } from "@/features/front-office/services";
import { listGuestTips } from "@/features/front-office/guest-tips";
import { GuestTip } from "@/components/front-office/guest-tip";
import { safeQuery } from "@/lib/development/safe-query";
import { CheckInButton } from "@/components/front-office/check-in-out-buttons";
import { CheckinApproveButton } from "@/components/front-office/checkin-approve-button";
import { getCheckinStatusMap, getGuestIdMap } from "@/features/checkins/queries";
import { readinessBlocksCheckin } from "@/features/checkins/readiness";
import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getWorkTools } from "@/features/workspace/tools";
import { guestIdReadinessForBookings } from "@/lib/identity-docs/core";
import { GuestIdReview } from "@/components/front-office/guest-id-review";

export const metadata = { title: "Arrivals" };
export const dynamic = "force-dynamic";

type FoTone = "ok" | "warn" | "danger" | "gold" | "info" | "ink" | "soft";

const READINESS_TONES: Record<string, FoTone> = {
  ready: "ok",
  occupied: "info",
  cleaning: "warn",
  inspection: "info",
  dirty: "warn",
  out_of_order: "danger",
  maintenance_block: "danger",
  unknown: "soft",
};

export default async function ArrivalsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const sp = await searchParams;
  // Guard against a malformed ?date= query param: new Date("garbage") yields an
  // Invalid Date whose .toISOString() throws RangeError and crashes the render.
  const parsedDate = sp.date ? new Date(sp.date) : new Date();
  const date = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const rows = await listArrivals(date);
  const checkinMap = await getCheckinStatusMap(rows.map((r) => r.bookingId));
  const guestIdMap = await getGuestIdMap(rows.map((r) => r.bookingId));
  const idReadiness = await guestIdReadinessForBookings(
    requireDb(),
    await requireOrgId(),
    rows.map((r) => r.bookingId),
  );
  const tips = await safeQuery("arrivals.guestTips", requireOrgId().then((org) => listGuestTips(org, rows.map((r) => r.bookingId))), {} as Record<string, string[]>);
  const dateStr = date.toISOString().slice(0, 10);
  const registration = hasPermission(await getCurrentUserContext(), "bookings.write") && (await requireOrgId().then(getWorkTools).catch(() => null))?.stayTax;

  // KPI roll-ups — derived from the rows already fetched above.
  const readyCount = rows.filter((r) => r.readinessStatus === "ready").length;
  const blockedCount = rows.filter(
    (r) =>
      r.readinessStatus === "out_of_order" ||
      r.readinessStatus === "maintenance_block",
  ).length;
  const awaitingReview = rows.filter(
    (r) => checkinMap[r.bookingId] === "submitted",
  ).length;
  const openSrCount = rows.filter((r) => r.hasOpenServiceRequest).length;

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/front-office">Front office</Link> / <span>Arrivals</span>
          </div>
          <h1>Arrivals — {dateStr}</h1>
        </div>
        {registration && (
          <div className="actions">
            <Link href={`/dashboard/front-office/registration?from=${dateStr}&to=${dateStr}`} className="btn btn-secondary btn-sm">
              Guest registration
            </Link>
          </div>
        )}
      </div>

      <p className="mt-3 mb-7 text-[15px] text-ink-3 max-w-[680px]">
        Bookings due to check in. Readiness and any open service requests are
        surfaced inline so the front desk can clear blockers before the guest
        arrives.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-8">
        <Kpi label="Arriving" value={String(rows.length)} sub={dateStr} />
        <Kpi
          label="Villas ready"
          value={String(readyCount)}
          sub="cleared for check-in"
          tone={readyCount > 0 ? "success" : undefined}
        />
        <Kpi
          label="Blocked"
          value={String(blockedCount)}
          sub="OOO or maintenance block"
          tone={blockedCount > 0 ? "danger" : "success"}
        />
        <Kpi
          label="Awaiting review"
          value={String(awaitingReview)}
          sub="self check-in submitted"
          tone={awaitingReview > 0 ? "gold" : undefined}
        />
        <Kpi
          label="Open requests"
          value={String(openSrCount)}
          sub="service requests on arrivals"
          tone={openSrCount > 0 ? "warn" : undefined}
        />
      </div>

      <div className="section-heading">
        <div className="eyebrow label">Today</div>
        <h2>{rows.length} arriving</h2>
      </div>

      {rows.length === 0 ? (
        <p className="empty m-0 text-sm text-ink-3">No arrivals scheduled.</p>
      ) : (
        <Card padding="none" overflowHidden>
          <table className="data">
            <thead>
              <tr>
                <th>Booking</th>
                <th>Villa</th>
                <th>Guest</th>
                <th className="num">Pax</th>
                <th>Status</th>
                <th>Readiness</th>
                <th>Service</th>
                <th>Check-in</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cstatus = checkinMap[r.bookingId];
                const idDoc = guestIdMap[r.bookingId];
                return (
                  <tr key={r.bookingId}>
                    <td className="row-title">{r.bookingCode}</td>
                    <td className="text-ink-2">
                      {r.villaCode ?? "—"} · <span className="text-ink-3">{r.projectName ?? ""}</span>
                    </td>
                    <td className="text-ink-2">
                      {r.guestDisplay}
                      <GuestTip lines={tips[r.bookingId]} />
                    </td>
                    <td className="num text-ink-3">{r.guestsCount}</td>
                    <td>
                      <HandoffBadge tone={r.bookingStatus === "confirmed" ? "info" : "soft"}>
                        {humanize(r.bookingStatus)}
                      </HandoffBadge>
                    </td>
                    <td>
                      <HandoffBadge tone={READINESS_TONES[r.readinessStatus] ?? "soft"}>
                        {humanize(r.readinessStatus)}
                      </HandoffBadge>
                    </td>
                    <td>
                      {r.hasOpenServiceRequest ? (
                        <HandoffBadge tone="warn">open SR</HandoffBadge>
                      ) : (
                        <span className="text-ink-3 text-xs">—</span>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-col gap-1.5">
                        {cstatus === "submitted" ? (
                          <HandoffBadge tone="warn">awaiting review</HandoffBadge>
                        ) : cstatus === "code_issued" ? (
                          <HandoffBadge tone="ok">code issued</HandoffBadge>
                        ) : cstatus === "approved" ? (
                          <HandoffBadge tone="ok">approved</HandoffBadge>
                        ) : cstatus === "in_progress" ? (
                          <HandoffBadge tone="info">in progress</HandoffBadge>
                        ) : (
                          <span className="text-ink-3 text-xs">—</span>
                        )}
                        {idReadiness[r.bookingId] ? (
                          <HandoffBadge
                            tone={
                              idReadiness[r.bookingId].level === "verified"
                                ? "ok"
                                : idReadiness[r.bookingId].level === "none"
                                  ? "soft"
                                  : "warn"
                            }
                          >
                            {idReadiness[r.bookingId].label}
                          </HandoffBadge>
                        ) : null}
                        {(cstatus === "submitted" || idDoc) && (
                          <GuestIdReview bookingId={r.bookingId} idDoc={idDoc} />
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-col gap-1.5 items-start">
                        {cstatus === "submitted" ? (
                          <CheckinApproveButton
                            bookingId={r.bookingId}
                            disabled={readinessBlocksCheckin(r.readinessStatus)}
                            disabledReason={`villa ${r.readinessStatus}`}
                          />
                        ) : (
                          <CheckInButton bookingId={r.bookingId} bookingStatus={r.bookingStatus} />
                        )}
                        <Link
                          href={`/dashboard/front-office/checkin/${r.bookingId}`}
                          className="text-[11px] text-ink-3 hover:text-ink underline"
                        >
                          Guided check-in
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
