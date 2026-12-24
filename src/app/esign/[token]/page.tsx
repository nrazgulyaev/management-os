import { showDate } from "@/lib/display";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { viewByToken } from "@/lib/development/server/esign/envelope-service";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { SignerFlow } from "@/components/esign/signer-flow";
import { InvestorCommitmentSummary } from "@/components/esign/investor-summary";
import { isInvestorSnapshot } from "@/lib/esign/envelope-pure";

/**
 * Public, token-gated signing page. Shows ONLY the one envelope the secret link
 * belongs to. The token is random, hashed at rest and expires; signing is single
 * use. Electronic signature with audit evidence — not a certified (PSrE) digital
 * signature.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Review and sign",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const usd = (minor: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(BigInt(minor)) / 100);

export default async function EsignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const res = await viewByToken(token, await readRequestCtx());
  if (!res.ok && res.code === "not_found") notFound();

  if (!res.ok) {
    return (
      <main className="min-h-screen bg-canvas flex items-center justify-center px-5 py-16">
        <div className="max-w-md w-full rounded-2xl border border-line-soft bg-surface p-8 flex flex-col gap-3">
          <h1 className="text-xl font-semibold text-ink">Cannot sign this document</h1>
          <p className="text-ink-2 text-sm">{res.error}</p>
        </div>
      </main>
    );
  }
  const v = res.view;
  const s = v.snapshot;
  const inv = isInvestorSnapshot(s) ? s : null;
  const k = inv ? null : (s as Exclude<typeof s, { kind: "investor_commitment" }>);

  return (
    <main className="min-h-screen bg-canvas px-5 py-10">
      <div className="mx-auto max-w-2xl flex flex-col gap-5">
        <div className="text-xs uppercase tracking-[0.18em] text-ink-3">{inv ? (inv.projectName ?? "Multi-project") : k!.projectName}</div>
        <h1 className="text-2xl font-semibold text-ink">{v.documentTitle}</h1>

        {inv ? (
          <InvestorCommitmentSummary s={inv} fingerprint={v.documentHash} />
        ) : k ? (
        <section className="rounded-2xl border border-line-soft bg-surface p-6 flex flex-col gap-4">
          <h2 className="text-sm font-semibold text-ink">Contract summary</h2>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div><dt className="text-ink-3">Buyer</dt><dd className="text-ink">{k.buyerName}</dd></div>
            <div><dt className="text-ink-3">Unit</dt><dd className="text-ink">{k.unitCode}</dd></div>
            <div><dt className="text-ink-3">Contract date</dt><dd className="text-ink">{showDate(k.contractDate)}</dd></div>
            <div><dt className="text-ink-3">Total value</dt><dd className="text-ink">{usd(k.totalUsdMinor)}</dd></div>
          </dl>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-ink-3"><th className="py-1 font-normal">#</th><th className="font-normal">Part</th><th className="text-right font-normal">Amount</th></tr>
            </thead>
            <tbody>
              {k.parts.map((p) => (
                <tr key={p.sequence} className="border-t border-line-soft">
                  <td className="py-2 text-ink-3">{p.sequence}</td>
                  <td className="text-ink">{p.componentName}</td>
                  <td className="text-right text-ink tabular-nums">{usd(p.amountUsdMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-ink-3 break-all">
            Document fingerprint: <span className="font-mono">{v.documentHash}</span>
          </p>
          <p className="text-xs text-ink-3">
            This summary lists the terms frozen when the document was sent. If the contract is changed afterwards, the
            link stops working and you will need a new one.
          </p>
        </section>
        ) : null}

        <SignerFlow
          mode={{ kind: "token", token }}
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
          docNoun={inv ? "commitment" : "contract"}
        />
      </div>
    </main>
  );
}
