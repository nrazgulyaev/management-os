import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { formatDate } from "@/lib/utils";
import type { EnvelopeListItem } from "@/lib/development/server/esign/envelope-service";
import { ENVELOPE_STATUS_LABEL } from "@/lib/esign/envelope-pure";
import { InvestorEsignSendForm, RevokeInvestorEnvelopeButton } from "./investor-esign-client";

const TONE: Record<string, "ok" | "warn" | "danger" | "gold" | "info" | "amber" | "soft"> = {
  sent: "gold",
  viewed: "gold",
  otp_verified: "amber",
  signed: "ok",
  revoked: "soft",
  superseded: "danger",
  expired: "soft",
};

/** Dev OS: send an investor's subscription / commitment document for e-signature. */
export function InvestorEsignPanel({
  commitmentId,
  envelopes,
  defaultName,
  defaultEmail,
  canSend,
  blockedReason,
}: {
  commitmentId: string;
  envelopes: EnvelopeListItem[];
  defaultName: string;
  defaultEmail: string;
  canSend: boolean;
  /** Why sending is unavailable (already signed / not active / KYC), shown instead of the form. */
  blockedReason: string | null;
}) {
  const hasLive = envelopes.some((e) => ["sent", "viewed", "otp_verified"].includes(e.status));
  const base = `/development-os/commitments/${commitmentId}/esign`;
  return (
    <section>
      <div className="flex items-baseline justify-between mb-3">
        <span className="label">Subscription agreement · e-signature · {envelopes.length}</span>
        <span className="text-[11px] text-ink-3 max-w-md text-right">
          Electronic signature with audit evidence (document fingerprint, one-time code, IP, timestamps). Not a
          certified (PSrE) digital signature.
        </span>
      </div>
      <div className="card px-5 py-4 flex flex-col gap-4">
        {canSend ? (
          <InvestorEsignSendForm
            commitmentId={commitmentId}
            defaultName={defaultName}
            defaultEmail={defaultEmail}
            hasLive={hasLive}
          />
        ) : (
          <p className="text-sm text-ink-3">{blockedReason ?? "This commitment cannot be sent for signature."}</p>
        )}
        {envelopes.length === 0 ? (
          <p className="text-sm text-ink-3">No signing requests yet.</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Signer</th>
                <th>Status</th>
                <th>Sent</th>
                <th>Signed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {envelopes.map((e) => (
                <tr key={e.id}>
                  <td className="row-title">
                    {e.signerName}
                    <span className="block text-[11px] text-ink-3 font-normal">{e.signerEmail}</span>
                  </td>
                  <td>
                    <HandoffBadge tone={TONE[e.status] ?? "soft"}>{ENVELOPE_STATUS_LABEL[e.status] ?? e.status}</HandoffBadge>
                  </td>
                  <td className="font-mono text-xs text-ink-3">{formatDate(e.sentAt, "short")}</td>
                  <td className="font-mono text-xs text-ink-3">{e.signedAt ? formatDate(e.signedAt, "short") : "—"}</td>
                  <td className="text-right whitespace-nowrap">
                    <Link href={`${base}/${e.id}`} className="btn btn-dark btn-sm mr-2">
                      Evidence
                    </Link>
                    {["sent", "viewed", "otp_verified"].includes(e.status) && (
                      <RevokeInvestorEnvelopeButton envelopeId={e.id} commitmentId={commitmentId} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
