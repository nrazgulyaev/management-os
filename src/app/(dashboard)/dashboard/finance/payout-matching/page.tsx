import { ChannelMark } from "@/components/channels/channel-mark";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { DateTile, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import Link from "next/link";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { decimalText, money, platformName } from "@/features/payout-matching/pure";
import { getColumnMaps, getSettings, listNotPaid, listPayouts, listUploads, listWaived } from "@/features/payout-matching/service";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { showDate } from "@/lib/display";
import { stayDay } from "@/lib/stay-dates";
import { MatchingSettingsButton, RunButton, UploadReportButton, WaiveButton } from "./_client";
import { TotalsStrip } from "./_totals";

export const metadata = { title: "Platform payouts" };
export const dynamic = "force-dynamic";

const TITLE = "Platform payouts";
const FINANCE = { href: "/dashboard/finance", label: "Finance" };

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
      <div className="work">
        <WorkHead crumb={FINANCE} title={TITLE} />
        <WorkEmpty
          photo="bali-coast"
          title="Check what the platforms paid you"
          actions={canSwitch && <ToolSwitch tool="payoutMatching" on main label="Switch on for the company" />}
        >
          Upload the payout report of Airbnb, Booking.com or Agoda, and every line is compared with your bookings.{canSwitch ? "" : " Your administrator can switch it on."}
        </WorkEmpty>
      </div>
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

  const upload = write && <UploadReportButton saved={maps} />;

  return (
    <div className="work">
      <WorkHead
        crumb={FINANCE}
        title={TITLE}
        lead="Upload what a platform paid and see which lines do not agree with your bookings. This is a check only: nothing goes into the accounts."
        actions={
          write && (
            <>
              {settings && (
                <MatchingSettingsButton
                  lateAfterDays={settings.lateAfterDays}
                  toleranceIdr={decimalText(settings.toleranceFor("IDR"))}
                  toleranceUsd={decimalText(settings.toleranceFor("USD"))}
                />
              )}
              {data && data.payouts.length > 0 && upload}
            </>
          )
        }
      />

      {!data ? (
        <p className="fin-problem" role="alert">The payouts could not be read. Reload the page.</p>
      ) : data.payouts.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No payout reports yet" actions={upload}>
          {write ? "Download the payout or transaction report from the platform as CSV or XLSX and upload it here." : "Someone in finance can upload one."}
        </WorkEmpty>
      ) : (
        <>
          {data.currencies.map(([currency, totals]) => (
            <TotalsStrip key={currency} currency={currency} totals={totals} />
          ))}
          <WorkCard title="Payouts" count={data.payouts.length}>
            <ul className="stays from-plat">
              {data.payouts.map((p) => (
                <li key={p.id}>
                  <ChannelMark channel={p.platform} />
                  <div className="who">
                    <Link href={`/dashboard/finance/payout-matching/${p.id}`}>{platformName(p.platform)}</Link>
                    <small>{[p.paidOn && `Paid on ${stayDay(p.paidOn)}`, p.reference].filter(Boolean).join(", ") || "No payout reference"}</small>
                  </div>
                  {p.status === "closed" ? (
                    <StateDot tone="quiet">Closed</StateDot>
                  ) : p.totals.open ? (
                    <StateDot tone="warn">{p.totals.open} to check</StateDot>
                  ) : (
                    <StateDot tone="ok">Ready to close</StateDot>
                  )}
                  <span className="sum">{money(p.totals.total, p.currency)}</span>
                </li>
              ))}
            </ul>
          </WorkCard>
          <WorkCard
            title="Not paid yet"
            count={notPaid?.length || undefined}
            note={`Guests left more than ${settings?.lateAfterDays ?? 14} days ago, and no uploaded payout has the stay. Upload the newest report before you ask the platform.`}
          >
            {!notPaid ? (
              <p className="fin-problem" role="alert">This list could not be read. Reload the page.</p>
            ) : notPaid.length === 0 ? (
              <p className="case-none">Nothing is late.</p>
            ) : (
              <ul className="stays from-plat late">
                {notPaid.map((n) => (
                  <li key={n.booking_id}>
                    <DateTile iso={n.check_out} />
                    <div className="who">
                      <Link href={`/dashboard/bookings/${n.booking_id}`}>{n.villa_name}</Link>
                      <small>
                        {stayDay(n.check_in)} to {stayDay(n.check_out)}, {platformName(n.platform)}, {n.booking_code}
                      </small>
                    </div>
                    <span className="sum">{money(BigInt(n.expected_minor), n.currency)}</span>
                    {write && (
                      <span className="do">
                        <WaiveButton bookingId={n.booking_id} bookingCode={n.booking_code} />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {notPaid?.length === 200 && <p className="work-more">The oldest 200 are shown.</p>}
          </WorkCard>
        </>
      )}

      {waived.length > 0 && (
        <details className="work-group">
          <summary>
            No payout expected <span>{waived.length}</span>
          </summary>
          <ul className="money-lines">
            {waived.map((w) => (
              <li key={w.bookingId}>
                <div>
                  <b>{w.bookingCode}</b>
                  <small>{w.reason}</small>
                </div>
                {write && <RunButton kind="restore" id={w.bookingId} label="Put back" />}
              </li>
            ))}
          </ul>
        </details>
      )}

      {uploads.length > 0 && (
        <details className="work-group">
          <summary>
            Uploaded files <span>{uploads.length}</span>
          </summary>
          <ul className="money-lines">
            {uploads.map((u) => (
              <li key={u.id}>
                <div>
                  <b>{u.fileName}</b>
                  <small>
                    {platformName(u.platform)}, {showDate(u.uploadedAt)}. {u.linesAdded === 1 ? "1 line" : `${u.linesAdded} lines`} added{u.linesRepeated ? `, ${u.linesRepeated} already there` : ""}
                  </small>
                </div>
                {write && <RunButton kind="remove" id={u.id} label="Take back" sure={`Take back ${u.fileName}? Its lines and what you decided about them go away. You can upload the file again.`} />}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canSwitch && tools && (
        <div className="fin-off">
          <ToolSwitch tool="payoutMatching" on={false} label="Switch this page off" />
        </div>
      )}
    </div>
  );
}
