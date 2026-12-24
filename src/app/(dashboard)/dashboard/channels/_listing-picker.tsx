"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  choosePlatformListingAction,
  listPlatformListingsAction,
  prepareVillaForChannelsAction,
  startChannelConnectionAction,
} from "@/features/channels/delivery-actions";
import type { PlatformListing, SalesChannel } from "@/lib/channel-manager/delivery/transport";

export interface ListingPickerProps {
  villaId: string;
  villaName: string;
  channel: SalesChannel;
  channelName: string;
  connect: "sign_in" | "property_id";
  /** Back from the platform's sign-in page: the listings can be read right away. */
  signedInConnectionId?: string;
}

/**
 * Sign in or give the property number, see what the platform has, say which of it
 * is this villa. Nothing on the platform changes here.
 */
export function ListingPicker({ villaId, villaName, channel, channelName, connect, signedInConnectionId }: ListingPickerProps) {
  const router = useRouter();
  const [connectionId, setConnectionId] = React.useState(signedInConnectionId ?? "");
  const [listings, setListings] = React.useState<PlatformListing[] | null>(null);
  const [number, setNumber] = React.useState("");
  const [listingId, setListingId] = React.useState("");
  const [rateId, setRateId] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const listing = listings?.find((l) => l.id === listingId);

  async function attempt(label: string, work: () => Promise<string | void>) {
    setBusy(label);
    setError(null);
    const problem = await work().catch(() => "That did not work. Check your connection and try again.");
    if (problem) setError(problem);
    setBusy(null);
  }

  const read = React.useCallback(async (id: string) => {
    const r = await listPlatformListingsAction(id);
    if (!r.ok) return r.error;
    setListings(r.listings);
  }, []);

  React.useEffect(() => {
    if (signedInConnectionId) void attempt("Reading listings…", () => read(signedInConnectionId));
  }, [signedInConnectionId, read]);

  const start = () =>
    attempt(connect === "sign_in" ? "Opening sign-in…" : "Checking the number…", async () => {
      const prepared = await prepareVillaForChannelsAction(villaId);
      if (!prepared.ok) return prepared.error;
      const r = await startChannelConnectionAction({ villaId, channel, platformPropertyId: number || undefined });
      if (!r.ok) return r.error;
      if (r.signInUrl) {
        window.location.assign(r.signInUrl);
        return;
      }
      setConnectionId(r.connectionId);
      setListings(r.listings ?? []);
    });

  const choose = () =>
    attempt("Saving…", async () => {
      const r = await choosePlatformListingAction({
        connectionId,
        listingId,
        rateId: rateId || undefined,
        platformPropertyId: connect === "property_id" ? number.trim() : undefined,
      });
      if (!r.ok) return r.error;
      router.push(`/dashboard/channels/connect/${villaId}`);
    });

  return (
    <div className="ch-picker">
      {listings === null && !signedInConnectionId && (
        connect === "sign_in" ? (
          <>
            <p className="cw-help">
              You will sign in on {channelName} with the account that holds the listing of <strong>{villaName}</strong>, then come back here. Nothing on{" "}
              {channelName} changes yet.
            </p>
            <button type="button" className="btn btn-accent" onClick={start} disabled={!!busy}>
              {busy ?? `Sign in at ${channelName}`}
            </button>
          </>
        ) : (
          <form
            className="ch-picker"
            onSubmit={(e) => {
              e.preventDefault();
              void start();
            }}
          >
            <label className="field">
              <span className="field-label">Property number at {channelName}</span>
              <input className="input" value={number} onChange={(e) => setNumber(e.target.value)} inputMode="numeric" maxLength={60} />
              <span className="cw-help">
                The number of your property in the {channelName} extranet. Allow the connection there first if {channelName} asks for it.
              </span>
            </label>
            <button type="submit" className="btn btn-accent" disabled={!!busy || !number.trim()}>
              {busy ?? "Show what is there"}
            </button>
          </form>
        )
      )}

      {listings === null && signedInConnectionId && busy && <p className="cw-help" role="status">{busy}</p>}
      {listings === null && signedInConnectionId && !busy && (
        <button type="button" className="btn btn-secondary" onClick={() => attempt("Reading listings…", () => read(signedInConnectionId))}>
          Read listings again
        </button>
      )}

      {listings !== null && listings.length === 0 && (
        <p className="cw-help">
          {channelName} shows no listing here. Check that the listing exists and is published in this {connect === "sign_in" ? "account" : "property"}, then try again.
        </p>
      )}

      {listings !== null && listings.length > 0 && (
        <>
          <fieldset className="ch-options">
            <legend className="field-label">Which one is {villaName}?</legend>
            {listings.map((l) => (
              <label key={l.id} className="ch-option">
                <input
                  type="radio"
                  name="listing"
                  checked={listingId === l.id}
                  onChange={() => {
                    setListingId(l.id);
                    setRateId(l.rates.length === 1 ? l.rates[0].id : "");
                  }}
                />
                <span>
                  {l.title}
                  <span className="ch-sub">No. {l.id}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {listing && listing.rates.length > 1 && (
            <label className="field">
              <span className="field-label">Which rate on {channelName}?</span>
              <select className="select" value={rateId} onChange={(e) => setRateId(e.target.value)}>
                <option value="">Choose…</option>
                {listing.rates.map((r) => (
                  <option key={r.id} value={r.id}>{r.title}</option>
                ))}
              </select>
            </label>
          )}
          <button type="button" className="btn btn-accent" onClick={choose} disabled={!!busy || !listing || (listing.rates.length > 0 && !rateId)}>
            {busy ?? "Use this one and compare"}
          </button>
        </>
      )}

      {error && (
        <div role="alert" className="ch-banner is-warn">
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
