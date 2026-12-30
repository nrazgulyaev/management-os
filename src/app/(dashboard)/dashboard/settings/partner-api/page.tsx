/**
 * Access for booking partners: keys, what a key opens, and a page of help for
 * their developer. The API itself lives at /api/partner/v1; keys need the
 * partner:read / partner:inquiry rights and `integrations.write` to manage.
 */

import type { Metadata } from "next";
import { headers } from "next/headers";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { CloseKeyButton } from "@/components/integrations/close-key-button";
import { CopyLine } from "@/components/ui/copy-line";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listApiKeysForOrg } from "@/lib/development/server/api/api-key-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { showDate } from "@/lib/display";
import { INQUIRY_HOLD_MINUTES, MAX_AVAILABILITY_DAYS, MAX_STAY_NIGHTS } from "@/lib/partner-api/pure";
import { NewPartnerKey } from "./_new-key";

export const metadata: Metadata = { title: "Booking partners · Settings" };
export const dynamic = "force-dynamic";

const ENDPOINTS: { call: string; what: string }[] = [
  { call: "GET /villas", what: "Villas that can be booked: name, area, bedrooms, most guests, photos, currency." },
  { call: "GET /availability?villa_id&from&to", what: `Free and taken nights from the same calendar you use, up to ${MAX_AVAILABILITY_DAYS} days.` },
  { call: "GET /quote?villa_id&check_in&check_out&guests", what: `The price by your price rules, up to ${MAX_STAY_NIGHTS} nights. Amounts are in cents.` },
  { call: "POST /inquiries", what: `A request: holds the nights for ${INQUIRY_HOLD_MINUTES} minutes and lands in your booking requests. Needs an Idempotency-Key header.` },
  { call: "GET /inquiries/{id}", what: "What became of the request: pending, approved, converted, declined, cancelled or expired." },
];

const ERRORS = "unauthorized 401, forbidden 403, rate_limited 429, invalid_request 400, villa_not_found and inquiry_not_found 404, not_available 409, idempotency_key_reuse 422, idempotency_in_progress 409";

export default async function PartnerApiPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const canManage = hasPermission(ctx, "integrations.write");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "app.arconique.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const base = `${proto}://${host}/api/partner/v1`;

  const keys = canManage
    ? await safeQuery("settings-partner-api.keys", listApiKeysForOrg(orgId), [] as Awaited<ReturnType<typeof listApiKeysForOrg>>)
    : [];
  const partnerKeys = keys.filter((k) => (k.scopes ?? []).some((s) => s.startsWith("partner:")));

  const example = `curl "${base}/quote?villa_id=<id>&check_in=2027-03-01&check_out=2027-03-05&guests=2" \\
  -H "Authorization: Bearer $KEY"

curl -X POST "${base}/inquiries" \\
  -H "Authorization: Bearer $KEY" -H "Idempotency-Key: $(uuidgen)" -H "Content-Type: application/json" \\
  -d '{"villa_id":"<id>","check_in":"2027-03-01","check_out":"2027-03-05","guests":2,
       "guest":{"first_name":"Ana","email":"ana@example.com"},"partner_reference":"PARTNER-123"}'`;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/settings", label: "Settings" }}
        title="Booking partners"
        lead="An agent's own system can check free nights, see your price and send a request. You still say yes to every booking, and no money goes through here."
        actions={canManage ? <NewPartnerKey /> : undefined}
      />
      <WorkCard title="Partners with a key" count={partnerKeys.length || undefined}>
        {!canManage ? (
          <p className="case-none">Ask a director or an operations manager: they give keys to partners.</p>
        ) : partnerKeys.length === 0 ? (
          <p className="case-none">No partner has access yet. Give a key to the first one and send them the address below.</p>
        ) : (
          <ul className="stays access">
            {partnerKeys.map((k) => (
              <li key={k.id} data-past={k.isActive ? undefined : true}>
                <div className="who">
                  <b>{k.keyLabel}</b>
                  <small>key ends in {k.keyLast4}</small>
                </div>
                <div className="when">
                  <b>{(k.scopes ?? []).includes("partner:inquiry") ? "Looks and sends requests" : "Only looks"}</b>
                  <small>
                    {k.lastUsedAt ? `last used ${showDate(k.lastUsedAt)}` : "not used yet"}, up to {k.rateLimitPerMinute} questions a minute
                  </small>
                </div>
                <StateDot tone={k.isActive ? "ok" : "quiet"}>{k.isActive ? "Open" : "Closed"}</StateDot>
                {k.isActive ? <CloseKeyButton kind="key" id={k.id} name={k.keyLabel} /> : <span />}
              </li>
            ))}
          </ul>
        )}
      </WorkCard>

      <WorkCard title="For the partner's developer">
        <p className="case-none">
          Send them this address and the key. Every call carries <code>Authorization: Bearer</code> and the key. The full description for programs is at <a href="/api/partner/v1/openapi">this link</a>.
        </p>
        <CopyLine value={base} label="Address for the partner" />
        <dl className="calls">
          {ENDPOINTS.map((e) => (
            <div key={e.call}>
              <dt>
                <code>{e.call}</code>
              </dt>
              <dd>{e.what}</dd>
            </div>
          ))}
        </dl>
        <details className="rules-gone">
          <summary>Example and errors</summary>
          <pre className="set-code">{example}</pre>
          <p className="case-none">
            An error comes as <code>{`{"error":{"code","message"},"request_id"}`}</code>. Codes: {ERRORS}.
          </p>
        </details>
      </WorkCard>
    </div>
  );
}
