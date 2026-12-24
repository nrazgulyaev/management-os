import { showDate } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { SignerFlow } from "@/components/esign/signer-flow";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { resolveBuyerEnvelopeRef } from "@/lib/buyer-portal/esign";
import { viewByToken } from "@/lib/development/server/esign/envelope-service";
import { isInvestorSnapshot } from "@/lib/esign/envelope-pure";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { formatMoneyMinor } from "@/lib/money";

export const metadata: Metadata = { title: "Sign contract · Buyer Portal" };
export const dynamic = "force-dynamic";

/**
 * Portal-initiated signing ceremony. The envelope must be one of the session
 * buyer's own (contact / email match inside their org). The buyer still has to
 * pass the one-time-code check and type their name before anything is signed.
 */
export default async function PortalEsignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  const ref = await resolveBuyerEnvelopeRef(session.buyerId, id);
  if (!ref) notFound();

  const res = await viewByToken(ref, await readRequestCtx());
  return (
    <BuyerShell buyerName={session.displayName} buyerCode={session.buyerCode}>
      <Link href="/buyer-portal/contract" className="text-xs text-ink-secondary hover:underline">
        Back to contract
      </Link>
      {!res.ok ? (
        <div className="rounded-lg border border-line-soft bg-surface p-6 text-sm text-ink-secondary">
          <h2 className="font-display text-lg text-ink mb-1">Cannot sign this document</h2>
          {res.error}
        </div>
      ) : (
        (() => {
          const v = res.view;
          if (isInvestorSnapshot(v.snapshot)) notFound();
          const s = v.snapshot as Exclude<typeof v.snapshot, { kind: "investor_commitment" }>;
          const usd = (minor: string) => formatMoneyMinor(BigInt(minor), "USD");
          return (
            <>
              <h1 className="portal-title">{v.documentTitle}</h1>
              <section className="rounded-lg border border-line-soft bg-surface p-5 space-y-3">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                  <div><dt className="text-xs text-ink-tertiary">Buyer</dt><dd className="text-ink">{s.buyerName}</dd></div>
                  <div><dt className="text-xs text-ink-tertiary">Unit</dt><dd className="text-ink">{s.unitCode}</dd></div>
                  <div><dt className="text-xs text-ink-tertiary">Contract date</dt><dd className="text-ink">{showDate(s.contractDate)}</dd></div>
                  <div><dt className="text-xs text-ink-tertiary">Total value</dt><dd className="text-ink">{usd(s.totalUsdMinor)}</dd></div>
                </dl>
                <table className="w-full text-sm">
                  <tbody>
                    {s.parts.map((p) => (
                      <tr key={p.sequence} className="border-t border-line-soft">
                        <td className="py-2 text-ink-tertiary">{p.sequence}</td>
                        <td className="text-ink">{p.componentName}</td>
                        <td className="text-right font-mono text-ink">{usd(p.amountUsdMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-xs text-ink-tertiary break-all">
                  Document fingerprint: <span className="font-mono">{v.documentHash}</span>. Terms are frozen
                  when sent; if the contract changes afterwards this request is withdrawn.
                </p>
              </section>
              <div className="space-y-4">
                <SignerFlow
                  mode={{ kind: "portal", envelopeId: id }}
                  channels={v.otpChannels}
                  status={v.status}
                  signedAt={v.signedAt ? v.signedAt.toISOString() : null}
                  emailMasked={v.signerEmailMasked}
                  expectedName={v.expectedName}
                  otpSent={v.otpSent}
                  otpVerified={v.otpVerified}
                  consentText={v.consentText}
                  expiresAt={v.expiresAt.toISOString()}
                  otpTtlMinutes={v.otpTtlMinutes}
                />
              </div>
            </>
          );
        })()
      )}
    </BuyerShell>
  );
}
