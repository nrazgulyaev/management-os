import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getGoLivePreview, getVillaMessages, type GoLivePreview } from "@/features/channels/delivery-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { formatMoneyMinor } from "@/lib/money";
import { ConnectVillaWizardButton } from "../../_connect-wizard";
import { ChannelName } from "@/components/channels/channel-mark";
import { loadChannelScreen } from "../../_data";
import { DeliveryBanner } from "../../_delivery-banner";
import { SETTINGS_HREF, shortDay } from "../../_format";
import { MessagesSwitch } from "../../_messages-switch";
import { GoLiveButton } from "../../_send-controls";
import { ChannelStateBadge, VillaStateBadge } from "../../_state-badge";

export const metadata: Metadata = { title: "Compare and go live" };
export const dynamic = "force-dynamic";

const money = (minor: string, currency: string) => formatMoneyMinor(BigInt(minor), currency);

export default async function GoLivePage({ params }: { params: Promise<{ villaId: string }> }) {
  const { villaId } = await params;
  if (!z.string().uuid().safeParse(villaId).success) notFound();
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "channels.read")) {
    return <Forbidden title="Channels are closed for your role" reason="Ask an administrator to open them." />;
  }
  const [screen, preview, messages] = await Promise.all([
    loadChannelScreen(),
    safeQuery<GoLivePreview | null | "failed">("channels.preview", getGoLivePreview(villaId), "failed", 20_000),
    safeQuery("channels.messages", getVillaMessages(villaId), null),
  ]);
  const { status, canWrite, wizardVillas, wizardChannels, direct } = screen;
  const villa = status?.villas.find((v) => v.villaId === villaId);
  if (status && !villa) notFound();

  const header = (
    <>
      <WorkHead
        crumb={{ href: "/dashboard/channels", label: "Channels" }}
        title={villa?.name ?? "Villa"}
        lead={
          villa?.state === "observing"
            ? "We work out what we would send and send nothing. The platforms stay as they are until you press Go live."
            : villa?.typeVillaIds
              ? `${villa.typeVillaIds.length} villas sold as one listing. The platforms get the number of free villas for every night.`
              : "What the platforms show now, and what we send them."
        }
        actions={
          canWrite &&
          villa &&
          villa.state !== "not_prepared" && (
            <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} triggerClassName="btn btn-ghost" triggerLabel="Add a platform" />
          )
        }
      />
      {villa && status && (
        <div>
          <VillaStateBadge state={villa.state} companyStopped={status.companyStopped} />
        </div>
      )}
    </>
  );

  if (!status || !villa || preview === "failed") {
    return (
      <div className="work">
        {header}
        <p className="case-none text-danger" role="alert">
          The comparison could not be read. Nothing was switched on. Reload the page.
        </p>
      </div>
    );
  }
  if (!preview) {
    return (
      <div className="work">
        {header}
        <WorkEmpty
          photo="villa-pool"
          title="No direct connection yet"
          actions={
            canWrite &&
            status.connected && <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} triggerClassName="btn btn-primary" triggerLabel="Connect the villa" />
          }
        >
          {status.connected ? "Connect the villa, and its dates and prices go to the platforms by themselves." : "Your company is not connected to the platforms yet. Ask your administrator."}
        </WorkEmpty>
      </div>
    );
  }

  const rows = preview.channels.map((c) => ({ ...c, row: villa.channels.find((x) => x.connectionId === c.connectionId) }));
  const toSwitch = rows.filter((c) => c.listingTitle && c.row && c.row.state !== "live");
  const waiting = toSwitch.length > 0;

  return (
    <div className="work ch-screen">
      {header}
      <DeliveryBanner status={status} canWrite={canWrite} />

      {preview.problems.length > 0 && waiting && (
        <WorkCard title="First finish this" count={preview.problems.length}>
          <ul className="stays to-finish">
            {preview.problems.map((p) => (
              <li key={p}>
                <span>{p}</span>
                <Fix problem={p} isAdmin={direct.isAdmin} villaId={villa.leadVillaId} />
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      {rows.length === 0 && <p className="case-none">No platform here yet. Press “Add a platform”.</p>}

      {rows.map((c) => (
        <WorkCard
          key={c.connectionId}
          title={<ChannelName name={c.name} />}
          note={c.listingTitle ?? "No listing is chosen yet"}
          aside={
            <span className="ch-row">
              {c.row && <ChannelStateBadge channel={c.row} />}
              {canWrite && c.row?.state === "choose" && (
                <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} preset={{ villaId, channel: c.channel }} triggerClassName="btn btn-primary btn-sm" triggerLabel="Choose the listing" />
              )}
            </span>
          }
        >
          <Compare channel={c} preview={preview} size={villa.typeVillaIds?.length ?? null} live={c.row?.state === "live"} />
        </WorkCard>
      ))}

      {waiting && canWrite && (
        <div className="ch-golive">
          <GoLiveButton villaId={villaId} villaName={villa.name} platforms={toSwitch.map((c) => c.name)} disabled={preview.problems.length > 0} />
          {preview.problems.length > 0 && <span className="case-none">Finish the list above first.</span>}
        </div>
      )}
      {waiting && !canWrite && <p className="case-none">Only people who may change channels can go live.</p>}

      {messages && direct.isAdmin && (
        <WorkCard title="Letters of guests">
          <div className="ask">
            <p className="case-text">{messages.on ? "Letters and reviews from the platforms come into the inbox." : "Letters stay on the platforms. Your team answers there."}</p>
            <MessagesSwitch villaId={villaId} villaName={villa.name} on={messages.on} />
          </div>
        </WorkCard>
      )}
    </div>
  );
}

function Fix({ problem, isAdmin, villaId }: { problem: string; isAdmin: boolean; villaId: string }) {
  const [href, label] = /price/i.test(problem)
    ? ["/dashboard/bookings/rates", "Open prices"]
    : /company's channel connection/i.test(problem)
      ? isAdmin ? [SETTINGS_HREF, "Open settings"] : ["", ""]
      : /stopped/i.test(problem)
        ? ["/dashboard/channels/status", "Open status"]
        : /listing on at least one platform|not prepared/i.test(problem)
          ? ["", ""]
          : [`/dashboard/villas/${villaId}/launch`, "Open launch checklist"];
  return href ? <Link href={href} className="btn btn-sm btn-ghost">{label}</Link> : null;
}

const nights = (n: number) => (n === 1 ? "1 night" : `${n} nights`);

/** "On the platform now" beside "after switching on", with what could not be read said plainly. */
function Compare({ channel: c, preview, size, live }: { channel: GoLivePreview["channels"][number]; preview: GoLivePreview; size: number | null; live: boolean }) {
  const after = preview.nights.map((n) => ({ date: n.date, free: n.free, units: n.units, ...n.after[c.channel] }));
  const open = after.filter((n) => n.free && !n.closed);
  const prices = open.flatMap((n) => (n.priceMinor === null ? [] : [BigInt(n.priceMinor)])).sort((a, b) => (a < b ? -1 : 1));
  const stays = open.map((n) => n.minStay);
  const range = <T,>(list: T[], show: (v: T) => string) =>
    list.length === 0 ? "Nothing is open" : show(list[0]) === show(list[list.length - 1]) ? show(list[0]) : `${show(list[0])} to ${show(list[list.length - 1])}`;
  const closedNow = new Set(c.closedNow ?? []);
  const opening = open.filter((n) => closedNow.has(n.date));
  const n = preview.nights.length;

  return (
    <>
      <dl className="versus">
        <div>
          <dt />
          <dd>{`On ${c.name} now`}</dd>
          <dd>{live ? "We send" : "After Go live"}</dd>
        </div>
        <div>
          <dt>Price a night</dt>
          <dd data-unknown={c.now?.priceMinor == null || undefined}>{c.now?.priceMinor != null ? money(c.now.priceMinor, c.now.currency ?? preview.currency) : `${c.name} does not say. Look at its calendar.`}</dd>
          <dd>{range(prices, (p) => money(String(p), preview.currency))}</dd>
        </div>
        <div>
          <dt>Shortest stay</dt>
          <dd data-unknown={c.now?.minStay == null || undefined}>{c.now?.minStay != null ? nights(c.now.minStay) : `${c.name} does not say.`}</dd>
          <dd>{range([...stays].sort((a, b) => a - b), nights)}</dd>
        </div>
        <div>
          <dt>{`Closed, of the next ${n} nights`}</dt>
          <dd data-unknown={!c.closedNow || undefined}>{c.closedNow ? c.closedNow.length : "Not known, there is no calendar link."}</dd>
          <dd>{n - open.length}</dd>
        </div>
      </dl>
      {opening.length > 0 && !live && (
        <div className="ch-banner is-warn" role="alert">
          <span>
            <strong>{`${nights(opening.length)} closed on ${c.name} now will open for booking`}</strong>, from {opening.slice(0, 5).map((o) => shortDay(o.date)).join(", ")}.
            If they should stay closed, block them in the calendar first.
          </span>
        </div>
      )}
      <details className="ch-nights">
        <summary>{`Night by night, ${n} days`}</summary>
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Night</th>
                <th>{`${c.name} now`}</th>
                <th>{live ? "Price we send" : "Price after"}</th>
                {size !== null && <th>Villas we offer</th>}
                <th>Shortest stay</th>
              </tr>
            </thead>
            <tbody>
              {after.map((night) => (
                <tr key={night.date}>
                  <td>{shortDay(night.date)}</td>
                  <td>{c.closedNow ? (closedNow.has(night.date) ? "Closed" : "Open") : "Not known"}</td>
                  <td>
                    {!night.free ? "Taken" : night.closed ? "Closed" : night.priceMinor ? money(night.priceMinor, preview.currency) : "No price"}
                  </td>
                  {size !== null && <td>{`${night.closed ? 0 : night.units} of ${size}`}</td>}
                  <td>{nights(night.minStay)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
