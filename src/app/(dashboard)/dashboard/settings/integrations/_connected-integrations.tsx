/**
 * settings-honest-connect (P1) — Honest connect hub.
 *
 * The integrations page used to be a read-only status grid driven only
 * by env-var presence. This server section makes it HONEST for the three
 * per-org, DB-backed integration families that already have real
 * connect/disconnect/test wiring over in /development-os:
 *
 *   - Channel managers   (Booking.com / Airbnb / Agoda / Expedia / …)
 *   - Banking sync       (Revolut / Wise / Mandiri / BCA / manual)
 *   - Marketing          (GA4 / Google Ads / Meta / TikTok / Mailchimp / …)
 *
 * For each live connection it renders the REAL trust-tier badge sourced
 * from the connection's own status FSM (active = live, dry_run = stubbed,
 * error = needs attention, paused / archived = ignored) plus inline
 * Test-connection / Sync / Disconnect buttons by reusing the EXISTING
 * client action components — no false-green, no new backend.
 *
 * pixel-mgmt-integrations-deep — re-skinned from the LEGACY ui `<Table>` /
 * `<Section>` / `<Badge tone>` surface tokens to the management-lineage
 * chrome from cabinets/mgmt-p3/Integrations.html: `<SectionHeading>`,
 * `<Card overflowHidden>` + `table.data` (mono th, `td.mono`/`.num`),
 * chrome `.badge` trust pills and `.btn` actions. Every fetch + action +
 * prop is preserved.
 */

import { humanize } from "@/lib/display";
import "server-only";

import Link from "next/link";
import { Banknote, TrendingUp } from "lucide-react";
import { StateDot, WorkCard, type Tone } from "@/components/dashboard/work-page";
import { ChannelMark } from "@/components/channels/channel-mark";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { getDb } from "@/lib/db/client";
import { safeQuery } from "@/lib/development/safe-query";
import { listBankConnectionsForUi } from "@/lib/banking/queries";
import { listConnectionsForUi as listMarketingConnectionsForUi } from "@/lib/marketing/queries";
import { listChannelConnections } from "@/lib/channel-manager/queries";
import type { ChannelConnectionStatus } from "@/lib/db/schema/channel-manager";
import { BankConnectionActions } from "@/components/banking/connection-actions-buttons";
import { MarketingConnectionActions } from "@/components/marketing/connection-actions-buttons";
import { ConnectionActions as ChannelConnectionActions } from "@/components/development/channels/connection-actions";

/**
 * Trust-tier semantics, derived from the connection's own status FSM so
 * the badge can NEVER be falsely green:
 *   - active  → "Live"     (real upstream feed verified)
 *   - dry_run → "Dry-run"  (stub provider; no real API wired)
 *   - error   → "Error"    (last test/sync failed)
 *   - paused / connecting / pending → "Paused"
 *   - archived / disconnected → "Ignored"
 */
type TrustTier = "live" | "dry_run" | "error" | "paused" | "ignored";

function trustTier(status: string): TrustTier {
  switch (status) {
    case "active":
      return "live";
    case "dry_run":
      return "dry_run";
    case "error":
      return "error";
    case "paused":
    case "connecting":
    case "pending":
      return "paused";
    case "archived":
    case "disconnected":
      return "ignored";
    default:
      return "paused";
  }
}

const TIER: Record<TrustTier, { label: string; tone: Tone }> = {
  live: { label: "Works", tone: "ok" },
  dry_run: { label: "Not sending yet", tone: "warn" },
  error: { label: "Broken", tone: "danger" },
  paused: { label: "Paused", tone: "quiet" },
  ignored: { label: "Switched off", tone: "quiet" },
};

const platform = (key: string) => (key === "booking_com" ? "Booking.com" : key === "trip_com" ? "Trip.com" : key === "hotels_com" ? "Hotels.com" : humanize(key));

/** Day in Bali. */
function fmtWhen(d: Date | string | null): string {
  if (!d) return "No data yet";
  return `Last data ${stayDay(baliDate(typeof d === "string" ? new Date(d) : d))}`;
}

function Row({ mark, href, name, account, status, at, children }: { mark: React.ReactNode; href: string; name: string; account: React.ReactNode; status: string; at: Date | string | null; children: React.ReactNode }) {
  const tier = TIER[trustTier(status)];
  return (
    <li>
      {mark}
      <div className="who">
        <Link href={href}>{name}</Link>
        <small>{account}</small>
      </div>
      <div className="when">
        <StateDot tone={tier.tone}>{tier.label}</StateDot>
        <small>{fmtWhen(at)}</small>
      </div>
      <div className="quiet-acts">{children}</div>
    </li>
  );
}

export async function ConnectedIntegrations() {
  const db = getDb();
  if (!db) return null;

  const [channels, banks, marketing] = await Promise.all([
    safeQuery(
      "settings-integrations.channels",
      listChannelConnections(),
      [] as Awaited<ReturnType<typeof listChannelConnections>>,
    ),
    safeQuery(
      "settings-integrations.banks",
      listBankConnectionsForUi(),
      [] as Awaited<ReturnType<typeof listBankConnectionsForUi>>,
    ),
    safeQuery(
      "settings-integrations.marketing",
      listMarketingConnectionsForUi(),
      [] as Awaited<ReturnType<typeof listMarketingConnectionsForUi>>,
    ),
  ]);

  // Nothing connected: the list of services below is enough.
  if (channels.length + banks.length + marketing.length === 0) return null;

  return (
    <>
      {channels.length > 0 && (
        <Family title="Villas on booking platforms" count={channels.length} addHref="/development-os/channels" addLabel="All channels">
          {channels.map((c) => (
            <Row
              key={c.id}
              mark={
                <span className="app" aria-hidden>
                  <ChannelMark channel={c.channel} name={platform(c.channel)} />
                </span>
              }
              href={`/development-os/channels/${c.id}`}
              name={platform(c.channel)}
              account={c.villaName ?? c.villaCode ?? c.externalPropertyId}
              status={c.status}
              at={c.lastReservationSyncAt ?? c.lastInventorySyncAt}
            >
              <ChannelConnectionActions connectionId={c.id} status={c.status as ChannelConnectionStatus} />
            </Row>
          ))}
        </Family>
      )}
      {banks.length > 0 && (
        <Family title="Banks" count={banks.length} addHref="/development-os/banking/new" addLabel="Add a bank">
          {banks.map((b) => (
            <Row
              key={b.id}
              mark={
                <span className="face" aria-hidden>
                  <Banknote className="h-6 w-6" strokeWidth={1.75} />
                </span>
              }
              href={`/development-os/banking/${b.id}`}
              name={humanize(b.provider)}
              account={`${b.accountName ?? b.externalAccountId}, ${b.currency}`}
              status={b.status}
              at={b.lastSyncedAt}
            >
              <BankConnectionActions connectionId={b.id} status={b.status} provider={b.provider} />
            </Row>
          ))}
        </Family>
      )}
      {marketing.length > 0 && (
        <Family title="Advertising and analytics" count={marketing.length} addHref="/development-os/marketing/connections/new" addLabel="Add a service">
          {marketing.map((m) => (
            <Row
              key={m.id}
              mark={
                <span className="face" aria-hidden>
                  <TrendingUp className="h-6 w-6" strokeWidth={1.75} />
                </span>
              }
              href={`/development-os/marketing/connections/${m.id}`}
              name={humanize(m.provider)}
              account={m.accountName ?? m.externalAccountId}
              status={m.status}
              at={m.lastSyncedAt}
            >
              <MarketingConnectionActions connectionId={m.id} status={m.status} />
            </Row>
          ))}
        </Family>
      )}
    </>
  );
}

function Family({ title, count, addHref, addLabel, children }: { title: string; count: number; addHref: string; addLabel: string; children: React.ReactNode }) {
  return (
    <WorkCard
      title={title}
      count={count}
      aside={
        // Another subdomain in production, so a plain link and no prefetch.
        <a href={addHref} className="btn btn-ghost btn-sm">
          {addLabel}
        </a>
      }
    >
      <ul className="stays services">{children}</ul>
    </WorkCard>
  );
}
