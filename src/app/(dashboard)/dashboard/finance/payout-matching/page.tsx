import { ChannelName } from "@/components/channels/channel-mark";
import { showDate } from "@/lib/display";
import Link from "next/link";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { Badge } from "@/components/ui/badge";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { decimalText, money, platformName } from "@/features/payout-matching/pure";
import { getColumnMaps, getSettings, listNotPaid, listPayouts, listUploads, listWaived } from "@/features/payout-matching/service";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { MatchingSettingsButton, RunButton, UploadReportButton, WaiveButton } from "./_client";
import { TotalsRow } from "./_totals";

export const metadata = { title: "Platform payouts" };
export const dynamic = "force-dynamic";

const Head = () => (
  <div className="left">
    <div className="crumb">
      <Link href="/dashboard/finance">Finance</Link> / <span>Platform payouts</span>
    </div>
    <h1>Platform payouts</h1>
    <p className="text-[13.5px] text-ink-3 mt-2 max-w-[600px]">
      Upload what Airbnb, Booking.com, Agoda or another platform paid, and see which lines do not agree with your bookings. Nothing is posted into
      finance and owner statements do not change.
    </p>
  </div>
);

export default async function PayoutMatchingPage() {
  const ctx = await getCurrentUserContext();
  const demo = ctx.mode === "demo";
  if (!demo && !hasPermission(ctx, "finance.read")) return <CabinetGate cabinet="Finance" />;
  const organizationId = await requireOrgId();
  const canWrite = demo || hasPermission(ctx, "finance.write");
  const canSwitch = demo || hasPermission(ctx, "channels.write");
  const tools = await safeQuery("payouts.tools", getWorkTools(organizationId), null);

  if (tools && !tools.payoutMatching) {
    return (
      <>
        <div className="page-header">
          <Head />
        </div>
        <div className="card card-pad max-w-[640px]">
          <p className="text-[14px] mb-3">This screen is switched off for your company. Switching it on adds it for everyone who sees finance.</p>
          {canSwitch ? <ToolSwitch tool="payoutMatching" on label="Switch on platform payouts" /> : <p className="text-[13px] text-ink-3">Ask your administrator to switch it on.</p>}
        </div>
      </>
    );
  }

  const [data, notPaid, uploads, waived, settings, maps] = await Promise.all([
    safeQuery("payouts.list", listPayouts(organizationId), null),
    safeQuery("payouts.notPaid", listNotPaid(organizationId), null),
    safeQuery("payouts.uploads", listUploads(organizationId), []),
    safeQuery("payouts.waived", listWaived(organizationId), []),
    safeQuery("payouts.settings", getSettings(organizationId), null),
    safeQuery("payouts.maps", getColumnMaps(organizationId), {}),
  ]);
  const write = canWrite && !!tools;

  return (
    <>
      <div className="page-header">
        <Head />
        <div className="actions">
          {write && settings && (
            <MatchingSettingsButton
              lateAfterDays={settings.lateAfterDays}
              toleranceIdr={decimalText(settings.toleranceFor("IDR"))}
              toleranceUsd={decimalText(settings.toleranceFor("USD"))}
            />
          )}
          {write && <UploadReportButton saved={maps} />}
        </div>
      </div>

      {!data ? (
        <div className="card card-pad" role="alert">The payouts could not be read. Reload the page.</div>
      ) : data.payouts.length === 0 ? (
        <div className="card card-pad">
          <p className="text-[14px]">
            <strong>No payout reports yet.</strong>{" "}
            {write ? "Download the payout or transaction report from the platform as CSV or XLSX and upload it here." : "Someone in finance can upload one."}
          </p>
        </div>
      ) : (
        <>
          {data.currencies.map(([currency, totals]) => (
            <section key={currency} className="mb-4">
              <h2 className="text-[13px] text-ink-3 mb-1">All payouts in {currency}</h2>
              <TotalsRow currency={currency} totals={totals} />
            </section>
          ))}
          <section aria-labelledby="payouts-h" className="mt-5">
            <h2 id="payouts-h" className="mb-2">Payouts</h2>
            <ul className="card p-0 divide-y divide-line-soft">
              {data.payouts.map((p) => (
                <li key={p.id}>
                  <Link href={`/dashboard/finance/payout-matching/${p.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                    <span className="flex-1 min-w-[200px] [overflow-wrap:anywhere]">
                      <strong><ChannelName channel={p.platform} name={platformName(p.platform)} /></strong> · {p.reference ?? (p.paidOn ? "Payout" : "No payout reference")}
                      {p.paidOn && <span className="text-ink-3"> · {showDate(p.paidOn)}</span>}
                    </span>
                    <span className="mono">{money(p.totals.total, p.currency)}</span>
                    {p.status === "closed" ? (
                      <Badge tone="neutral">Closed</Badge>
                    ) : p.totals.open ? (
                      <Badge tone="warning">{p.totals.open} to check</Badge>
                    ) : (
                      <Badge tone="success">Ready to close</Badge>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {data && data.payouts.length > 0 && (
        <section aria-labelledby="notpaid-h" className="mt-6">
          <h2 id="notpaid-h" className="mb-1">Not paid by the platform yet</h2>
          <p className="text-[12.5px] text-ink-3 mb-2">
            Stays that ended more than {settings?.lateAfterDays ?? 14} days ago and are in no uploaded payout. Upload the newest report before you chase one.
          </p>
          {!notPaid ? (
            <div className="card card-pad" role="alert">This list could not be read. Reload the page.</div>
          ) : notPaid.length === 0 ? (
            <div className="card card-pad text-[13.5px] text-ink-3">Nothing is late.</div>
          ) : (
            <ul className="card p-0 divide-y divide-line-soft">
              {notPaid.map((n) => (
                <li key={n.booking_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <span className="flex-1 min-w-[200px] [overflow-wrap:anywhere]">
                    <Link href={`/dashboard/bookings/${n.booking_id}`} className="underline">{n.booking_code}</Link> · {platformName(n.platform)} · {n.villa_name}
                    <span className="text-ink-3"> · {n.check_in} to {n.check_out}</span>
                  </span>
                  <span className="mono">{money(BigInt(n.expected_minor), n.currency)}</span>
                  {write && <WaiveButton bookingId={n.booking_id} bookingCode={n.booking_code} />}
                </li>
              ))}
            </ul>
          )}
          {notPaid?.length === 200 && <p className="text-[12px] text-ink-3 mt-1">Showing the oldest 200.</p>}
        </section>
      )}

      {waived.length > 0 && (
        <details className="mt-4">
          <summary className="text-[13px] text-ink-3 cursor-pointer">No payout expected ({waived.length})</summary>
          <ul className="card p-0 divide-y divide-line-soft mt-2">
            {waived.map((w) => (
              <li key={w.bookingId} className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px]">
                <span className="flex-1 min-w-[200px] [overflow-wrap:anywhere]">{w.bookingCode} · {w.reason}</span>
                {write && <RunButton kind="restore" id={w.bookingId} label="Put back" />}
              </li>
            ))}
          </ul>
        </details>
      )}

      {uploads.length > 0 && (
        <details className="mt-4">
          <summary className="text-[13px] text-ink-3 cursor-pointer">Uploaded files ({uploads.length})</summary>
          <ul className="card p-0 divide-y divide-line-soft mt-2">
            {uploads.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px]">
                <span className="flex-1 min-w-[200px] [overflow-wrap:anywhere]">
                  <ChannelName channel={u.platform} name={platformName(u.platform)} /> · {u.fileName} · {showDate(u.uploadedAt)}
                  <span className="text-ink-3"> · {u.linesAdded} lines added{u.linesRepeated ? `, ${u.linesRepeated} already there` : ""}</span>
                </span>
                {write && <RunButton kind="remove" id={u.id} label="Remove upload" />}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canSwitch && tools && (
        <div className="mt-6">
          <ToolSwitch tool="payoutMatching" on={false} label="Switch off platform payouts" />
        </div>
      )}
    </>
  );
}
