/**
 * Partner API — Management OS settings.
 *
 * Docs + key management for /api/partner/v1 (availability, quotes, booking
 * inquiries). Keys need the explicit scopes partner:read / partner:inquiry
 * (`*` does not grant them). Key management needs `integrations.write`.
 */

import { humanize, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listApiKeysForOrg } from "@/lib/development/server/api/api-key-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { ApiKeyModalForm } from "@/components/development/platform/api-key-modal-form";
import { ApiKeyRevokeButton } from "@/components/development/platform/api-key-row-actions";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { INQUIRY_HOLD_MINUTES, MAX_AVAILABILITY_DAYS, MAX_STAY_NIGHTS } from "@/lib/partner-api/pure";

export const metadata: Metadata = { title: "Partner API · Settings" };
export const dynamic = "force-dynamic";

const ENDPOINTS: Array<{ method: string; path: string; scope: string; what: string }> = [
  { method: "GET", path: "/villas", scope: "partner:read", what: "Bookable villas of your organization: id, name, area, bedrooms, max guests, photo URLs, currency." },
  { method: "GET", path: "/availability?villa_id&from&to", scope: "partner:read", what: `Nightly availability from the same calendar the app uses (bookings, blocks, owner stays, holds). Range capped at ${MAX_AVAILABILITY_DAYS} days.` },
  { method: "GET", path: "/quote?villa_id&check_in&check_out&guests", scope: "partner:read", what: `Price from the same pricing rules as direct booking. A quote, not a booking. Up to ${MAX_STAY_NIGHTS} nights; amounts in minor units (/100).` },
  { method: "POST", path: "/inquiries", scope: "partner:inquiry", what: `Creates an inquiry: an expiring calendar hold (${INQUIRY_HOLD_MINUTES} min) plus a request in the direct-booking inbox. Requires an Idempotency-Key header. No payment, nothing confirmed.` },
  { method: "GET", path: "/inquiries/{id}", scope: "partner:inquiry or partner:read", what: "Status of an inquiry of your organization: pending, approved, converted, declined, cancelled or expired." },
];

const ERRORS = ["unauthorized (401)", "forbidden (403, missing scope)", "rate_limited (429, see Retry-After)", "invalid_request (400)", "villa_not_found / inquiry_not_found (404)", "not_available (409)", "idempotency_key_reuse (422)", "idempotency_in_progress (409)"];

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

  return (
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/settings">Settings</Link> / <span>Partner API</span>
          </div>
          <h1>Partner API</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Let agents and booking partners check availability, get price quotes and send booking inquiries.
            Inquiries are holds that expire on their own; you confirm or decline them in the direct-booking inbox.
            No payments are taken through this API.
          </p>
        </div>
        {canManage ? (
          <div className="right">
            <ApiKeyModalForm />
          </div>
        ) : null}
      </div>

      <Card padding="default">
        <h2 className="section-title">Endpoints</h2>
        <p className="text-[13px] text-ink-3 mb-3">
          Base URL <code className="mono text-xs">{base}</code>. Send <code className="mono text-xs">Authorization: Bearer &lt;key&gt;</code>.
          Create a key with the scope <code className="mono text-xs">partner:read</code> and/or <code className="mono text-xs">partner:inquiry</code>
          (the <code className="mono text-xs">*</code> scope does not include them). Machine-readable summary:{" "}
          <a className="underline" href="/api/partner/v1/openapi">/api/partner/v1/openapi</a>.
        </p>
        <table className="data">
          <thead>
            <tr><th scope="col">Method</th><th scope="col">Path</th><th scope="col">Scope</th><th scope="col">What it does</th></tr>
          </thead>
          <tbody>
            {ENDPOINTS.map((e) => (
              <tr key={e.method + e.path}>
                <td className="mono text-xs">{humanize(e.method)}</td>
                <td className="mono text-xs">{e.path}</td>
                <td className="mono text-xs">{humanize(e.scope)}</td>
                <td className="text-xs text-ink-2">{e.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card padding="default">
        <h2 className="section-title">Example</h2>
        <pre className="mono text-xs overflow-x-auto whitespace-pre-wrap">{`curl "${base}/quote?villa_id=<id>&check_in=2027-03-01&check_out=2027-03-05&guests=2" \\
  -H "Authorization: Bearer $KEY"

curl -X POST "${base}/inquiries" \\
  -H "Authorization: Bearer $KEY" -H "Idempotency-Key: $(uuidgen)" -H "Content-Type: application/json" \\
  -d '{"villa_id":"<id>","check_in":"2027-03-01","check_out":"2027-03-05","guests":2,
       "guest":{"first_name":"Ana","email":"ana@example.com"},"partner_reference":"PARTNER-123"}'`}</pre>
        <p className="text-[13px] text-ink-3 mt-3">
          Errors are JSON: <code className="mono text-xs">{`{"error":{"code","message"},"request_id"}`}</code>. Codes: {ERRORS.join(", ")}.
          Keys are rate limited per minute/hour/day (set when the key is created); every call is logged.
        </p>
      </Card>

      <div>
        <h2 className="section-title">{partnerKeys.length} partner keys</h2>
        {!canManage ? (
          <Card padding="default">
            <EmptyState title="Admins only" description="Ask a director or operations manager to create a partner key." />
          </Card>
        ) : partnerKeys.length === 0 ? (
          <Card padding="default">
            <EmptyState title="No partner keys yet" description="Use “Generate API key” and tick partner:read and/or partner:inquiry." />
          </Card>
        ) : (
          <Card padding="none" overflowHidden>
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Label</th><th scope="col">Last 4</th><th scope="col">Scopes</th>
                  <th scope="col" className="num">Rate / min</th><th scope="col">Last used</th><th scope="col">Status</th>
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {partnerKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="row-title">{k.keyLabel}</td>
                    <td className="mono text-xs">…{k.keyLast4}</td>
                    <td className="text-xs text-ink-3">{(k.scopes ?? []).join(", ")}</td>
                    <td className="num mono text-xs">{k.rateLimitPerMinute}</td>
                    <td className="text-xs text-ink-3">
                      {k.lastUsedAt ? showMoment(k.lastUsedAt) : "never"}
                    </td>
                    <td><HandoffBadge tone={k.isActive ? "ok" : "soft"}>{k.isActive ? "active" : "revoked"}</HandoffBadge></td>
                    <td className="text-right">{k.isActive ? <ApiKeyRevokeButton keyId={k.id} /> : <span className="text-xs text-ink-3">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </div>
  );
}
