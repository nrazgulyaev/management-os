import { humanize, showDate } from "@/lib/display";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireOrgId } from "@/features/auth/require-org";
import { getEvidence } from "@/lib/development/server/esign/envelope-service";
import { ENVELOPE_STATUS_LABEL } from "@/lib/esign/envelope-pure";
import type { ContractSnapshot } from "@/lib/esign/envelope-pure";
import { PrintButton } from "./print-button";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = { title: "Signature evidence · Development OS" };
export const dynamic = "force-dynamic";

const usd = (minor: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(BigInt(minor)) / 100);
const ts = (d: Date | null | undefined) => (d ? `${d.toISOString().replace("T", " ").slice(0, 19)} UTC` : "—");

const EVENT_LABEL: Record<string, string> = {
  sent: "Envelope created and document frozen",
  link_emailed: "Signing link delivered",
  viewed: "Signer opened the link",
  otp_sent: "One-time code sent",
  otp_failed: "One-time code check failed",
  otp_verified: "One-time code verified",
  signed: "Signed",
  revoked: "Revoked",
  voided: "Voided (contract changed)",
  refused: "Step refused",
};

export default async function EvidencePage({ params }: { params: Promise<{ id: string; envelopeId: string }> }) {
  const { id, envelopeId } = await params;
  notFoundUnlessUuid(id);
  notFoundUnlessUuid(envelopeId);
  const orgId = await requireOrgId();
  const ev = await getEvidence(orgId, envelopeId);
  // The envelope must belong to the contract in the URL (and to this org).
  if (!ev || ev.envelope.contractGroupId !== id) notFound();
  const e = ev.envelope;
  const s = e.documentSnapshot as ContractSnapshot;

  return (
    <DevelopmentShell>
      <header className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href={`/development-os/contracts/${id}`}>Contract</Link>
            <span>/</span>
            <span>Signature evidence</span>
          </div>
          <h1>
            Signature evidence <em>· {s.unitCode}</em>
          </h1>
        </div>
        <div className="actions">
          <HandoffBadge tone={ev.status === "signed" ? "ok" : "soft"}>{ENVELOPE_STATUS_LABEL[ev.status] ?? ev.status}</HandoffBadge>
          <PrintButton />
          <Link href={`/development-os/contracts/${id}`} className="btn btn-dark btn-sm">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Back
          </Link>
        </div>
      </header>

      <div className="rounded-md border border-line-soft bg-muted/30 px-4 py-2.5 text-sm text-ink-2">
        This is an <b>electronic signature with audit evidence</b>: the signer proved control of the email address with a
        one-time code and typed their name. It is <b>not</b> a certified (PSrE) digital signature and has not been
        verified by a third-party provider.
      </div>

      <section className="card px-5 py-4 flex flex-col gap-3 text-sm">
        <div className="label">Document</div>
        <div className="text-ink">{e.documentTitle}</div>
        <div className="text-ink-2">
          Buyer {s.buyerName} · Unit {s.unitCode} · {s.projectName} · Total {usd(s.totalUsdMinor)} · Contract date {showDate(s.contractDate)}
        </div>
        <div className="text-[11px] text-ink-3 break-all">
          Fingerprint of the signed terms: <span className="font-mono">{e.documentHash}</span>
        </div>
        <div className="text-[11px]">
          {ev.documentUnchanged ? (
            <span className="text-ok">The contract terms in the system today still match this fingerprint.</span>
          ) : (
            <span className="text-danger">
              The contract terms have changed since this was sent (current fingerprint {ev.currentHash ?? "unavailable"}).
            </span>
          )}
        </div>
        <table className="data">
          <thead><tr><th>#</th><th>Part</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {s.parts.map((p) => (
              <tr key={p.sequence}><td className="font-mono text-xs text-ink-3">{p.sequence}</td><td>{p.componentName}</td><td className="num">{usd(p.amountUsdMinor)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-sm">
        <div className="label md:col-span-2">Signer</div>
        <div><span className="text-ink-3">Expected name:</span> {e.signerName}</div>
        <div><span className="text-ink-3">Email (code delivered here):</span> {e.signerEmail}</div>
        <div><span className="text-ink-3">Typed signature:</span> {e.typedName ?? "—"}</div>
        <div><span className="text-ink-3">Provider:</span> {humanize(e.provider)}{e.providerRef ? ` (${e.providerRef})` : ""}</div>
        <div><span className="text-ink-3">Sent:</span> {ts(e.sentAt)}</div>
        <div><span className="text-ink-3">First viewed:</span> {ts(e.firstViewedAt)}</div>
        <div><span className="text-ink-3">Code verified:</span> {ts(e.otpVerifiedAt)}</div>
        <div><span className="text-ink-3">Signed:</span> {ts(e.signedAt)}</div>
        <div><span className="text-ink-3">Signing IP:</span> {e.signedIp ?? "—"}</div>
        <div className="break-all"><span className="text-ink-3">Signing user agent:</span> {e.signedUserAgent ?? "—"}</div>
        {e.voidedReason && <div className="md:col-span-2 text-danger">Closed: {humanize(e.voidedReason)}</div>}
        {e.consentText && (
          <div className="md:col-span-2 text-xs text-ink-2"><span className="text-ink-3">Consent text shown:</span> {e.consentText}</div>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="px-5 pt-4 label">Event trail</div>
        <table className="data">
          <thead><tr><th>Time</th><th>Event</th><th>IP</th><th>Detail</th></tr></thead>
          <tbody>
            {ev.events.map((x) => (
              <tr key={x.id}>
                <td className="font-mono text-xs text-ink-3 whitespace-nowrap">{ts(x.createdAt)}</td>
                <td>{EVENT_LABEL[x.eventType] ?? x.eventType}</td>
                <td className="font-mono text-xs">{x.ipAddress ?? "—"}</td>
                <td className="text-[11px] text-ink-3 break-all">{x.detail ? JSON.stringify(x.detail) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </DevelopmentShell>
  );
}
