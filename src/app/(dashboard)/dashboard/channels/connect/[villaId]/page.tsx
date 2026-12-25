import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Eye } from "lucide-react";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getGoLivePreview, getVillaMessages, type GoLivePreview } from "@/features/channels/delivery-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { formatMoneyMinor } from "@/lib/money";
import { ConnectVillaWizardButton } from "../../_connect-wizard";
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
    return <Forbidden title="Channels are restricted" reason="Ask an administrator for the channels.read permission." />;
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
    <div className="page-header mb-0">
      <div className="left">
        <div className="crumb">
          <Link href="/dashboard/channels">Channels</Link> / <span>Compare and go live</span>
        </div>
        <h1>{villa?.name ?? "Villa"}</h1>
        {villa && status && (
          <div className="mt-2">
            <VillaStateBadge state={villa.state} companyStopped={status.companyStopped} />
          </div>
        )}
      </div>
      {canWrite && villa && villa.state !== "not_prepared" && (
        <div className="actions">
          <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} triggerClassName="btn btn-secondary btn-sm" triggerLabel="Add a platform" />
        </div>
      )}
    </div>
  );

  if (!status || !villa || preview === "failed") {
    return (
      <div className="ch-screen">
        {header}
        <div className="ch-banner is-warn" role="alert">
          <span>The comparison could not be read. Nothing was switched on. Reload the page to try again.</span>
        </div>
      </div>
    );
  }
  if (!preview) {
    return (
      <div className="ch-screen">
        {header}
        <div className="card card-pad mt-4">
          <p className="text-[14px] text-ink-2 mb-3">
            {status.connected ? "This villa is not set up for a direct connection yet." : "Direct connection is not connected yet. Ask your administrator."}
          </p>
          {canWrite && status.connected && (
            <ConnectVillaWizardButton villas={wizardVillas} channels={wizardChannels} direct={direct} triggerClassName="btn btn-accent" triggerLabel="Connect villa" />
          )}
        </div>
      </div>
    );
  }

  const rows = preview.channels.map((c) => ({ ...c, row: villa.channels.find((x) => x.connectionId === c.connectionId) }));
  const toSwitch = rows.filter((c) => c.listingTitle && c.row && c.row.state !== "live");
  const waiting = toSwitch.length > 0;

  return (
    <div className="ch-screen">
      {header}
      <DeliveryBanner status={status} canWrite={canWrite} />

      {villa.state === "observing" && (
        <div className="ch-banner is-info">
          <Eye aria-hidden className="w-6 h-6 shrink-0" />
          <div>
            <strong>Observation.</strong>
            <p>Arconique works out what it would send and sends nothing. The platforms stay as they are until you press Go live.</p>
          </div>
        </div>
      )}

      {preview.problems.length > 0 && waiting && (
        <section className="card card-pad mt-4" aria-labelledby="todo-heading">
          <h2 id="todo-heading" className="mb-2">To do before going live</h2>
          <ul className="ch-todo">
            {preview.problems.map((p) => (
              <li key={p}>
                <span>{p}</span>
                <Fix problem={p} isAdmin={direct.isAdmin} villaId={villaId} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {messages && direct.isAdmin && (
        <section className="card card-pad mt-4" aria-label="Guest messages">
          <div className="ch-row">
            <div className="ch-label">
              <h2>Messages</h2>
              <span className="ch-sub">{messages.on ? "On: guest messages and reviews come into the inbox." : "Off: answer guests on the platforms."}</span>
            </div>
            <MessagesSwitch villaId={villaId} villaName={villa.name} on={messages.on} />
          </div>
        </section>
      )}

      {rows.length === 0 && (
        <div className="card card-pad mt-4">
          <p className="text-[14px] text-ink-2">No platform added yet. Press Add a platform.</p>
        </div>
      )}

      {rows.map((c) => (
        <section key={c.connectionId} className="card card-pad mt-4" aria-label={c.name}>
          <div className="ch-row">
            <div className="ch-label">
              <h2>{c.name}</h2>
              <span className="ch-sub">{c.listingTitle ? `Listing: ${c.listingTitle}` : "No listing chosen yet"}</span>
            </div>
            {c.row && <ChannelStateBadge channel={c.row} />}
            {canWrite && c.row?.state === "choose" && (
              <ConnectVillaWizardButton
                villas={wizardVillas}
                channels={wizardChannels}
                direct={direct}
                preset={{ villaId, channel: c.channel }}
                triggerClassName="btn btn-secondary btn-sm"
                triggerLabel="Choose listing"
              />
            )}
          </div>
          <Compare channel={c} preview={preview} live={c.row?.state === "live"} />
        </section>
      ))}

      {waiting && canWrite && (
        <div className="ch-golive">
          <GoLiveButton villaId={villaId} villaName={villa.name} platforms={toSwitch.map((c) => c.name)} disabled={preview.problems.length > 0} />
          {preview.problems.length > 0 && <span className="ch-sub">Finish the list above first.</span>}
        </div>
      )}
      {waiting && !canWrite && <p className="ch-sub mt-4">Only people who may change channels can go live.</p>}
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
  return href ? <Link href={href} className="underline">{label}</Link> : null;
}

/** "On the platform now" beside "after switching on", with what could not be read said plainly. */
function Compare({ channel: c, preview, live }: { channel: GoLivePreview["channels"][number]; preview: GoLivePreview; live: boolean }) {
  const after = preview.nights.map((n) => ({ date: n.date, free: n.free, ...n.after[c.channel] }));
  const open = after.filter((n) => n.free && !n.closed);
  const prices = open.flatMap((n) => (n.priceMinor === null ? [] : [BigInt(n.priceMinor)])).sort((a, b) => (a < b ? -1 : 1));
  const stays = open.map((n) => n.minStay);
  const range = <T,>(list: T[], show: (v: T) => string) =>
    list.length === 0 ? "—" : show(list[0]) === show(list[list.length - 1]) ? show(list[0]) : `${show(list[0])} to ${show(list[list.length - 1])}`;
  const closedNow = new Set(c.closedNow ?? []);
  const opening = open.filter((n) => closedNow.has(n.date));
  const n = preview.nights.length;

  return (
    <>
      <div className="ch-compare">
        <div>
          <h3 className="field-label">On {c.name} now</h3>
          <dl className="ch-counts">
            <dt>Price</dt>
            <dd>
              {c.now?.priceMinor != null
                ? `${money(c.now.priceMinor, c.now.currency ?? preview.currency)} usual nightly price`
                : `${c.name} does not tell us. ${live ? "Look at its calendar to check." : "Look at its calendar before going live."}`}
            </dd>
            <dt>Minimum stay</dt>
            <dd>{c.now?.minStay != null ? `${c.now.minStay} night(s)` : `Not told. Check on ${c.name}.`}</dd>
            <dt>Closed nights</dt>
            <dd>
              {c.closedNow
                ? `${c.closedNow.length} of the next ${n}, from its calendar link`
                : `Unknown: there is no calendar link. Check the calendar on ${c.name}.`}
            </dd>
          </dl>
        </div>
        <div>
          <h3 className="field-label">{live ? "Sent from Arconique" : "After switching on"}</h3>
          <dl className="ch-counts">
            <dt>Price</dt>
            <dd>{range(prices, (p) => money(String(p), preview.currency))} a night</dd>
            <dt>Minimum stay</dt>
            <dd>{range([...stays].sort((a, b) => a - b), String)} night(s)</dd>
            <dt>Closed nights</dt>
            <dd>{n - open.length} of the next {n}</dd>
          </dl>
        </div>
      </div>
      {opening.length > 0 && !live && (
        <div className="ch-banner is-warn" role="alert">
          <span>
            <strong>{opening.length} night(s) closed on {c.name} today will open for booking</strong> (first: {opening.slice(0, 5).map((o) => shortDay(o.date)).join(", ")}).
            If they should stay closed, block them in the calendar first.
          </span>
        </div>
      )}
      <details className="ch-nights">
        <summary>Night by night, next {n} days</summary>
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Night</th>
                <th>Now there</th>
                <th>{live ? "Here: price" : "After: price"}</th>
                <th>{live ? "Here: min" : "After: min"}</th>
              </tr>
            </thead>
            <tbody>
              {after.map((night) => (
                <tr key={night.date}>
                  <td>{shortDay(night.date)}</td>
                  <td>{c.closedNow ? (closedNow.has(night.date) ? "Closed" : "Open") : "?"}</td>
                  <td>
                    {!night.free ? "Closed (taken)" : night.closed ? "Closed" : night.priceMinor ? money(night.priceMinor, preview.currency) : "—"}
                  </td>
                  <td>{night.minStay}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
