import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { formatDate } from "@/lib/utils";
import type { EnvelopeListItem } from "@/lib/development/server/esign/envelope-service";
import { ENVELOPE_STATUS_LABEL } from "@/lib/esign/envelope-pure";
import { EsignSendForm, RevokeEnvelopeButton } from "./esign-send-client";

const TONE: Record<string, "ok" | "warn" | "danger" | "gold" | "info" | "amber" | "soft"> = {
  sent: "gold",
  viewed: "gold",
  otp_verified: "amber",
  signed: "ok",
  revoked: "soft",
  superseded: "danger",
  expired: "soft",
};

export function EsignPanel({
  contractGroupId,
  envelopes,
  defaultName,
  defaultEmail,
  canSend,
  canEdit,
}: {
  contractGroupId: string;
  envelopes: EnvelopeListItem[];
  defaultName: string;
  defaultEmail: string;
  canSend: boolean;
  canEdit: boolean;
}) {
  const hasLive = envelopes.some((e) => ["sent", "viewed", "otp_verified"].includes(e.status));
  const base = `/development-os/contracts/${contractGroupId}/esign`;
  return (
    <section>
      <div className="flex items-baseline justify-between mb-3">
        <span className="label">E-signature · {envelopes.length}</span>
        <span className="text-[11px] text-ink-3 max-w-md text-right">
          Electronic signature with audit evidence (document fingerprint, emailed one-time code, IP, timestamps). Not a
          certified (PSrE) digital signature.
        </span>
      </div>
      <div className="card px-5 py-4 flex flex-col gap-4">
        {canSend && canEdit ? (
          <EsignSendForm
            contractGroupId={contractGroupId}
            defaultName={defaultName}
            defaultEmail={defaultEmail}
            hasLive={hasLive}
          />
        ) : (
          <p className="text-sm text-ink-3">
            {canEdit
              ? "This contract is no longer in a state that can be sent for signature."
              : "You do not have permission to send contracts for signature."}
          </p>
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
                    {canEdit && ["sent", "viewed", "otp_verified"].includes(e.status) && (
                      <RevokeEnvelopeButton envelopeId={e.id} contractGroupId={contractGroupId} />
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
