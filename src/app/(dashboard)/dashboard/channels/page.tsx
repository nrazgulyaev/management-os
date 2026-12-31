import { ChannelMark, ChannelName } from "@/components/channels/channel-mark";
import { humanize } from "@/lib/display";
import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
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

const KIND: Record<string, string> = {
  ota: "Booking platform",
  direct: "Your own site",
  agent: "Agent",
  social: "Social media",
  corporate: "Company clients",
};

export default async function ChannelsPage() {
  const [{ status, channels, canWrite, wizardVillas, wizardChannels: baseChannels, direct }, coverage] = await Promise.all([
    loadChannelScreen(),
    getChannelVillaCoverage().catch(() => ({ villaCount: 0, channels: [] })),
  ]);
  const { villaCount, channels: links } = coverage;
  const linked = (id: string) => links.find((x) => x.id === id)?.connectedCount ?? 0;
  const wizardChannels = baseChannels.map((c) => ({ ...c, connectedCount: linked(c.id) }));
  const prepared = status?.villas.filter((v) => v.state !== "not_prepared") ?? [];
  const live = new Set(prepared.filter((v) => v.state === "live").flatMap((v) => v.typeVillaIds ?? [v.villaId])).size;

  const shown = [...channels].sort((a, b) => Number(b.status === "active") - Number(a.status === "active"));
  const active = channels.filter((c) => c.status === "active");
  const priced = active.filter((c) => c.type === "ota" && c.defaultCommissionPct !== null);
  const commission = priced.length ? priced.reduce((sum, c) => sum + (c.defaultCommissionPct ?? 0), 0) / priced.length : null;
  const withLinks = active.filter((c) => linked(c.id) > 0).length;

  const addChannel = <ChannelModalButton mode="create" triggerClassName="btn btn-secondary" triggerLabel="New channel" />;
  const connect = canWrite && (
    <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} triggerClassName="btn btn-accent" triggerLabel="Connect a villa" />
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Booking channels"
        lead="A direct connection sends dates and prices and receives bookings. A calendar link only copies taken dates."
        actions={
          <>
            {addChannel}
            {connect}
          </>
        }
      />
      <ChannelSectionNav current="channels" />
      {status && <DeliveryBanner status={status} canWrite={canWrite} />}
      <DbStatusNotice />

      {channels.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No channels yet" actions={addChannel}>
          Add the places guests book through: Airbnb, Booking.com, agents, your own site. Then every booking shows where it came from and what it cost you.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Villas sending dates and prices",
              value: villaCount > 0 ? `${live} of ${villaCount}` : "No villas",
              share: villaCount > 0 ? live / villaCount : 0,
              sub: live === 0 ? "Prices are kept by hand on each platform" : "The rest work through calendar links",
            }}
            rest={[
              { label: "Channels in use", value: active.length, sub: active.length < channels.length ? `${channels.length - active.length} put away` : "all switched on" },
              { label: "With calendar links", value: withLinks, sub: withLinks === 0 ? "no taken dates copied" : "taken dates are copied" },
              { label: "Average commission", value: commission !== null ? `${commission.toFixed(1)}%` : "Not set", sub: "booking platforms" },
            ]}
          />

          <WorkCard
            title="Channels"
            count={channels.length}
            aside={
              <Link className="btn btn-ghost btn-sm" href="/dashboard/integrations/calendar-feeds">
                Calendar links
              </Link>
            }
          >
            <ul className="stays apps">
              {shown.map((c) => {
                const n = linked(c.id);
                return (
                  <li key={c.id} data-past={c.status !== "active" || undefined}>
                    <span className="app">
                      <ChannelMark channel={c.key} name={c.name} />
                    </span>
                    <div className="who">
                      <b>{c.name}</b>
                      <small>{KIND[c.type] ?? humanize(c.type)}</small>
                    </div>
                    <div className="cover">
                      <span aria-hidden>
                        {Array.from({ length: Math.min(villaCount, 24) }, (_, i) => (
                          <i key={i} data-on={i < (villaCount > 24 ? Math.round((n / villaCount) * 24) : n) || undefined} />
                        ))}
                      </span>
                      <small>
                        {villaCount > 0 ? `${n} of ${villaCount} villas with a calendar link` : "no villas yet"}
                      </small>
                    </div>
                    <div className="when">
                      <b>{c.defaultCommissionPct !== null ? `${c.defaultCommissionPct.toFixed(c.defaultCommissionPct % 1 ? 2 : 0)}% commission` : "Commission not set"}</b>
                      <small>{c.commissionModel ? humanize(c.commissionModel) : "usual rate"}</small>
                    </div>
                    <StateDot tone={c.status === "active" ? "ok" : "quiet"}>{c.status === "active" ? "In use" : humanize(c.status)}</StateDot>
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
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        </>
      )}

      <WorkCard title="Direct connections" count={prepared.length > 0 ? prepared.length : undefined}>
        {!status ? (
          <p className="case-none" role="alert" data-tone="danger">
            The connection status could not be read. Reload the page.
          </p>
        ) : !status.connected ? (
          <div className="ask">
            <p className="case-text">
              Not connected yet. Until then only calendar links work, and prices have to be kept by hand on each platform.
              {!direct.isAdmin && " Ask your administrator to add the company's key."}
            </p>
            {direct.isAdmin && (
              <Link href={SETTINGS_HREF} className="btn btn-primary">
                Add the company&apos;s key
              </Link>
            )}
          </div>
        ) : prepared.length === 0 ? (
          <p className="case-text">
            No villa is connected yet. Press Connect a villa. A new villa starts in observation: nothing is sent until you press Go live.
          </p>
        ) : (
          <ul className="stays linked">
            {prepared.map((v) => (
              <li key={v.villaId}>
                <div className="who">
                  <Link href={`/dashboard/channels/connect/${v.villaId}`}>{v.name}</Link>
                  <small>{v.typeVillaIds ? `${v.project}, ${v.typeVillaIds.length} villas as one pool` : v.project}</small>
                </div>
                <div className="ch-chips">
                  {v.channels.length === 0 && <span className="case-none">No platform added yet</span>}
                  {v.channels.map((c) => (
                    <span key={c.connectionId} className="ch-chip">
                      <ChannelName name={c.name} /> <ChannelStateBadge channel={c} />
                    </span>
                  ))}
                </div>
                <VillaStateBadge state={v.state} companyStopped={status.companyStopped} />
                <span className="go">{v.state === "observing" ? "Compare and go live" : "Compare"}</span>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
