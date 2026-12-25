import { ChannelName } from "@/components/channels/channel-mark";
import { humanize } from "@/lib/display";
import Link from "next/link";
import { Kpi } from "@/components/dashboard/primitives";
import { Table, THead, TBody, TR, TH, TD, TDNum } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { SourceBadge } from "@/components/ui/source-badge";
import { DbStatusNotice } from "@/components/admin/db-status";
import { getChannelVillaCoverage } from "@/features/channels/queries";
import { ChannelRowActions } from "./_channel-row-actions";
import { ChannelModalButton } from "./_channel-modal";
import { ConnectVillaWizardButton } from "./_connect-wizard";
import { loadChannelScreen } from "./_data";
import { DeliveryBanner } from "./_delivery-banner";
import { ChannelSectionNav } from "./_section-nav";
import { ChannelStateBadge, VillaStateBadge } from "./_state-badge";
import { SETTINGS_HREF } from "./_format";

export const metadata = { title: "Booking channels" };
export const dynamic = "force-dynamic";

const typeTone: Record<string, "accent" | "gold" | "info" | "neutral"> = {
  ota: "accent",
  direct: "info",
  agent: "gold",
  social: "neutral",
  corporate: "neutral",
};

export default async function ChannelsPage() {
  const [{ status, channels, canWrite, wizardVillas, wizardChannels: baseChannels, direct }, coverage] = await Promise.all([
    loadChannelScreen(),
    getChannelVillaCoverage().catch(() => ({ villaCount: 0, channels: [] })),
  ]);
  const source = channels[0]?.source ?? "mock";

  const connected = channels.filter((c) => c.status === "active").length;
  const otaChannels = channels.filter((c) => c.type === "ota");
  const otaWithPct = otaChannels.filter((c) => c.defaultCommissionPct !== null);
  const avgCommission = otaWithPct.length
    ? otaWithPct.reduce((s, c) => s + (c.defaultCommissionPct ?? 0), 0) / otaWithPct.length
    : null;

  const { villaCount, channels: cov } = coverage;

  const wizardChannels = baseChannels.map((c) => ({ ...c, connectedCount: cov.find((x) => x.id === c.id)?.connectedCount ?? 0 }));
  const prepared = status?.villas.filter((v) => v.state !== "not_prepared") ?? [];

  const buckets = [
    {
      cls: "matched",
      label: "Connected · all villas",
      rows: cov.filter((c) => villaCount > 0 && c.connectedCount >= villaCount),
    },
    {
      cls: "ambiguous",
      label: "Partial coverage",
      rows: cov.filter((c) => c.connectedCount > 0 && c.connectedCount < villaCount),
    },
    {
      cls: "unmatched",
      label: "Not connected",
      rows: cov.filter((c) => c.connectedCount === 0),
    },
  ];

  return (
    <>
      <div className="page-header mb-0">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/bookings">Bookings</Link> / <span>Channels</span>
          </div>
          <h1>Booking channels</h1>
          <p className="text-[13.5px] text-ink-3 mt-2 max-w-[540px]">
            Connect villas to booking platforms. A direct connection sends dates and prices
            and receives bookings; a calendar link only copies taken dates.
          </p>
        </div>
        <div className="actions">
          <SourceBadge source={source} />
          {canWrite && (
            <ConnectVillaWizardButton
              villas={wizardVillas}
              channels={wizardChannels}
              direct={direct}
              triggerClassName="btn btn-accent btn-sm"
              triggerLabel="Connect villa"
            />
          )}
          <ChannelModalButton
            mode="create"
            triggerClassName="btn btn-secondary btn-sm"
            triggerLabel="New channel"
          />
        </div>
      </div>

      <ChannelSectionNav current="channels" />

      {status && <DeliveryBanner status={status} canWrite={canWrite} />}

      <section className="ch-screen mt-[18px]" aria-labelledby="direct-heading">
        <h2 id="direct-heading" className="mb-2">Direct connections</h2>
        {!status ? (
          <div className="ch-banner is-warn" role="alert">
            <span>The connection status could not be read. Reload the page.</span>
          </div>
        ) : !status.connected ? (
          <div className="card card-pad">
            <p className="text-[13.5px] text-ink-2">
              <strong>Not connected yet.</strong>{" "}
              {direct.isAdmin ? (
                <>
                  Add your company&apos;s key in <Link href={SETTINGS_HREF} className="underline">Connection settings</Link>.
                </>
              ) : (
                "Ask your administrator."
              )}{" "}
              Until then, only calendar links work, and prices have to be kept by hand on each platform.
            </p>
          </div>
        ) : prepared.length === 0 ? (
          <div className="card card-pad">
            <p className="text-[13.5px] text-ink-2">
              No villa is connected yet. Press <strong>Connect villa</strong>. A new villa starts in observation: nothing is sent
              until you press Go live.
            </p>
          </div>
        ) : (
          <ul className="ch-list">
            {prepared.map((v) => (
              <li key={v.villaId} className="card card-pad">
                <div className="ch-row">
                  <div className="ch-label">
                    <strong>{v.name}</strong>
                    <span className="ch-sub">{v.project}</span>
                  </div>
                  <VillaStateBadge state={v.state} companyStopped={status.companyStopped} />
                  <Link href={`/dashboard/channels/connect/${v.villaId}`} className="btn btn-secondary btn-sm">
                    {v.state === "observing" ? "Compare and go live" : "Compare with platforms"}
                  </Link>
                </div>
                <div className="ch-chips">
                  {v.channels.length === 0 && <span className="ch-sub">No platform added yet.</span>}
                  {v.channels.map((c) => (
                    <span key={c.connectionId} className="ch-chip">
                      <ChannelName name={c.name} /> <ChannelStateBadge channel={c} />
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {channels.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-[18px] mb-[18px]">
          <Kpi label="connected" value={String(connected)} sub="active channels" tone={connected > 0 ? "success" : undefined} />
          <Kpi label="channels · total" value={String(channels.length)} sub="configured" />
          <Kpi
            label="OTA channels"
            value={String(otaChannels.length)}
            sub="commission-bearing"
            tone={otaChannels.length > 0 ? "accent" : undefined}
          />
          <Kpi
            label="avg OTA commission"
            value={avgCommission !== null ? `${avgCommission.toFixed(1)}%` : "—"}
            sub="default rate"
          />
        </div>
      )}

      <DbStatusNotice />

      <h2 className="display text-[22px] font-normal mt-6 mb-1">Commission by channel</h2>
      <div className="mt-[10px] overflow-x-auto">
        <Table>
          <THead>
            <TR>
              <TH>Channel</TH>
              <TH>Key</TH>
              <TH>Type</TH>
              <TH>Commission model</TH>
              <TH className="text-right">Default %</TH>
              <TH>Status</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {channels.length === 0 ? (
              <TR>
                <TD colSpan={7} className="text-ink-tertiary text-center py-8">
                  No channels yet.
                </TD>
              </TR>
            ) : (
              channels.map((c) => (
                <TR key={c.id}>
                  <TD className="text-ink font-medium"><ChannelName name={c.name} /></TD>
                  <TD className="font-mono text-xs text-ink-tertiary">{c.key}</TD>
                  <TD>
                    <Badge tone={typeTone[c.type] ?? "neutral"}>{humanize(c.type)}</Badge>
                  </TD>
                  <TD className="text-ink-secondary">{c.commissionModel ?? "—"}</TD>
                  <TDNum>
                    {c.defaultCommissionPct !== null
                      ? `${c.defaultCommissionPct.toFixed(2)}%`
                      : "—"}
                  </TDNum>
                  <TD>
                    <Badge tone={c.status === "active" ? "success" : "neutral"}>
                      {humanize(c.status)}
                    </Badge>
                  </TD>
                  <TD className="text-right">
                    <ChannelRowActions
                      channel={{
                        id: c.id,
                        key: c.key,
                        name: c.name,
                        type: c.type,
                        commissionModel: c.commissionModel,
                        defaultCommissionPct: c.defaultCommissionPct,
                        status: c.status,
                      }}
                    />
                  </TD>
                </TR>
              ))
            )}
          </TBody>
        </Table>
      </div>

      {/* Per-villa connection coverage (listing matcher) */}
      {channels.length > 0 && (
        <>
          <h2 className="display text-[22px] font-normal mt-8 mb-1">Calendar links by villa</h2>
          <p className="text-[13px] text-ink-3 mb-3.5 max-w-[760px]">
            Coverage across {villaCount} active villa{villaCount === 1 ? "" : "s"} — which
            channels have a calendar feed wired per villa.{" "}
            <Link
              href="/dashboard/integrations/calendar-feeds"
              className="underline hover:text-ink"
            >
              Manage feeds
            </Link>
          </p>
          <div className="listing-matcher mb-[18px]">
            {buckets.map((b) => (
              <div key={b.cls} className={`lm-bucket lm-${b.cls}`}>
                <div className="lm-bucket-head">
                  <span className="lm-bucket-label">{b.label}</span>
                  <span className="lm-bucket-count">{b.rows.length}</span>
                </div>
                {b.rows.length === 0 ? (
                  <div className="lm-row">
                    <span className="lm-listing-name text-ink-3">None</span>
                    <span />
                  </div>
                ) : (
                  b.rows.map((r) => (
                    <div key={r.id} className="lm-row">
                      <span className="lm-listing-name">
                        {r.name}{" "}
                        <span className="font-mono text-[11px] text-ink-4">· {r.key}</span>
                      </span>
                      <span className="lm-listing-id">
                        {r.connectedCount}/{villaCount} villas connected
                      </span>
                    </div>
                  ))
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
