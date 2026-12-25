import type { Metadata } from "next";
import Link from "next/link";
import { Kpi } from "@/components/dashboard/primitives";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import type { SendCounts, VillaStatusRow } from "@/features/channels/delivery-queries";
import { ConnectVillaWizardButton } from "../_connect-wizard";
import { loadChannelScreen } from "../_data";
import { DeliveryBanner } from "../_delivery-banner";
import { baliTime, SETTINGS_HREF } from "../_format";
import { ChannelSectionNav } from "../_section-nav";
import { OpenNightsButton, RetryButton, SendingSwitch } from "../_send-controls";
import { ChannelStateBadge, VillaStateBadge } from "../_state-badge";

export const metadata: Metadata = { title: "Channel status" };
export const dynamic = "force-dynamic";

const counts = (c: SendCounts) => (
  <>
    {c.sent} sent · {c.waiting} waiting · <span className={c.needsPerson > 0 ? "text-danger font-semibold" : undefined}>{c.needsPerson} need you</span>
  </>
);

export default async function ChannelStatusPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "channels.read")) {
    return <Forbidden title="Channel status is restricted" reason="Ask an administrator for the channels.read permission." />;
  }
  const { status, canWrite, wizardVillas, wizardChannels, direct } = await loadChannelScreen();
  const prepared = status?.villas.filter((v) => v.state !== "not_prepared") ?? [];
  // What needs a person comes first.
  prepared.sort((a, b) => Number(b.needsPerson > 0 || b.state === "stopped") - Number(a.needsPerson > 0 || a.state === "stopped"));
  const rest = (status?.villas.length ?? 0) - prepared.length;

  return (
    <div className="ch-screen">
      <div className="page-header mb-0">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/channels">Channels</Link> / <span>Status</span>
          </div>
          <h1>Channel status</h1>
          <p className="text-[13.5px] text-ink-3 mt-2 max-w-[560px]">
            What was sent to the platforms, what is waiting and what was refused. Times are Bali time.
          </p>
        </div>
        {status?.connected && canWrite && !status.companyStopped && (
          <div className="actions">
            <SendingSwitch scope="company" stopped={false} />
          </div>
        )}
      </div>

      <ChannelSectionNav current="status" />

      {!status ? (
        <div className="ch-banner is-warn" role="alert">
          <span>The status could not be read. Reload the page. If it keeps failing, check the platforms by hand.</span>
        </div>
      ) : !status.connected ? (
        <div className="card card-pad">
          <p className="text-[13.5px] text-ink-2">
            <strong>Not connected yet.</strong> Nothing is sent from here to any platform.{" "}
            {direct.isAdmin ? <Link href={SETTINGS_HREF} className="underline">Add the connection in settings.</Link> : "Ask your administrator."}
          </p>
        </div>
      ) : (
        <>
          <DeliveryBanner status={status} canWrite={canWrite} />

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-[18px]">
            <Kpi
              label="sent within a minute"
              value={status.speed ? `${status.speed.withinMinutePct}%` : "—"}
              sub={status.speed ? `typically ${status.speed.medianSeconds}s` : "nothing sent in 24 h"}
            />
            <Kpi label="errors · 24 h" value={status.speed ? `${status.speed.failedPct}%` : "—"} sub="of changes" tone={status.speed && status.speed.failedPct > 0 ? "warn" : undefined} />
            <Kpi label="waiting to go" value={String(status.queue)} sub="changes" />
            <Kpi label="bookings last read" value={status.lastBookingsReadAt ? baliTime(status.lastBookingsReadAt) : "never"} sub="every 15 min or sooner" />
          </div>

          <section className="mt-6" aria-labelledby="alerts-heading">
            <h2 id="alerts-heading" className="mb-2">
              Open problems{status.alerts.length > 0 ? ` · ${status.alerts.length}` : ""}
            </h2>
            {status.alerts.length === 0 ? (
              <p className="text-[13.5px] text-ink-3">No open problems.</p>
            ) : (
              <ul className="ch-list">
                {status.alerts.map((a) => (
                  <li key={a.id} className="card card-pad ch-alert">
                    <strong>{a.title}</strong>
                    <span className="ch-sub">
                      {[a.villaName, a.channelName, `since ${baliTime(a.openedAt)}`].filter(Boolean).join(" · ")}
                    </span>
                    {a.detail && <p>{a.detail}</p>}
                    {a.kind === "double_booking" && (
                      <Link href="/dashboard/channels/manager" className="underline">Resolve the two bookings</Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-6" aria-labelledby="villas-heading">
            <h2 id="villas-heading" className="mb-1">Villas</h2>
            <p className="ch-sub mb-2">Counts cover the last 24 hours. Free dates are one list for all platforms of a villa.</p>
            {prepared.length === 0 ? (
              <div className="card card-pad">
                <p className="text-[13.5px] text-ink-2">
                  No villa is connected yet. <Link href="/dashboard/channels" className="underline">Connect the first one in Channels.</Link>
                </p>
              </div>
            ) : (
              <ul className="ch-list">
                {prepared.map((v) => (
                  <VillaCard key={v.villaId} v={v} companyStopped={status.companyStopped} canWrite={canWrite} />
                ))}
              </ul>
            )}
            {rest > 0 && (
              <div className="ch-row mt-3">
                <span className="ch-sub">{rest} villa{rest === 1 ? " is" : "s are"} not connected directly.</span>
                {canWrite && (
                  <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} triggerClassName="btn btn-secondary btn-sm" triggerLabel="Connect villa" />
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function VillaCard({ v, companyStopped, canWrite }: { v: VillaStatusRow; companyStopped: boolean; canWrite: boolean }) {
  return (
    <li className={`card card-pad ch-villa${v.state === "stopped" || companyStopped ? " is-stopped" : ""}`}>
      <div className="ch-row">
        <div className="ch-label">
          <strong>{v.name}</strong>
          <span className="ch-sub">{v.project}</span>
        </div>
        <VillaStateBadge state={v.state} companyStopped={companyStopped} />
      </div>

      {v.state === "observing" ? (
        <p className="ch-sub">{v.observed24h} change(s) worked out in the last 24 hours. None was sent.</p>
      ) : (
        <dl className="ch-counts">
          <dt>Free dates</dt>
          <dd>{counts(v.dates)}</dd>
          <dt>Prices</dt>
          <dd>{counts(v.prices)}</dd>
          <dt>Last sent</dt>
          <dd>{baliTime(v.lastSentAt)}</dd>
          <dt>Daily check</dt>
          <dd>
            {v.lastCheckedAt ? `${baliTime(v.lastCheckedAt)}${v.lastDriftCount ? ` · ${v.lastDriftCount} night(s) differed, being corrected` : " · all matched"}` : "not yet"}
          </dd>
        </dl>
      )}

      {v.problems.length > 0 && (
        <ul className="ch-problems">
          {v.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      {v.leftovers.length > 0 && (
        <>
          <p className="ch-sub">Closed by the old calendar link, with no booking received for them. If nobody has booked them on the platform, open them.</p>
          <ul className="ch-channels">
            {v.leftovers.map((b) => (
              <li key={b.blockId} className="ch-row">
                <span className="ch-label">{b.from} to {b.to}</span>
                {canWrite && <OpenNightsButton blockId={b.blockId} dates={`${b.from} to ${b.to}`} villaName={v.name} />}
              </li>
            ))}
          </ul>
        </>
      )}

      <ul className="ch-channels">
        {v.channels.map((c) => (
          <li key={c.connectionId} className="ch-row">
            <div className="ch-label">
              <span>{c.name}</span>
              {c.listingTitle && <span className="ch-sub">{c.listingTitle}</span>}
            </div>
            <ChannelStateBadge channel={c} />
            {canWrite && (c.state === "live" || c.pricesStopped) && (
              <SendingSwitch scope="channel" targetId={c.connectionId} name={`${c.name} · ${v.name}`} stopped={c.pricesStopped} />
            )}
          </li>
        ))}
      </ul>

      <div className="ch-row ch-actions">
        {canWrite && (v.needsPerson > 0 || v.waiting > 0) && <RetryButton villaId={v.villaId} villaName={v.name} />}
        {canWrite && v.state !== "observing" && <SendingSwitch scope="villa" targetId={v.villaId} name={v.name} stopped={v.state === "stopped"} />}
        <Link href={`/dashboard/channels/connect/${v.villaId}`} className="btn btn-secondary btn-sm">
          {v.state === "observing" ? "Compare and go live" : "Compare with platforms"}
        </Link>
      </div>
    </li>
  );
}
